import { ObjectId } from "mongodb";

import { getDb } from "../../config/db.js";
import { env } from "../../config/env.js";
import type { OrderStatus } from "../orders/orders.model.js";

export interface DashboardOverviewStats {
  totalCustomers: number;
  totalStoreManagers: number;
  totalStores: number;
  totalProducts: number;
  totalOrders: number;
  pendingOrders: number;
  deliveredOrders: number;
  totalRevenue: number;
}

interface CountBucket {
  count?: number;
}

interface UserFacetResult {
  customers: CountBucket[];
  managers: CountBucket[];
}

interface OrderFacetResult {
  total: CountBucket[];
  pending: CountBucket[];
  delivered: CountBucket[];
}

interface RevenueResult {
  totalRevenue?: number;
}

const firstCount = (buckets: CountBucket[] | undefined): number =>
  buckets?.[0]?.count ?? 0;

/**
 * Computes all Admin Overview statistics directly in MongoDB using
 * aggregation pipelines (`$match`, `$group`, `$count`, `$facet`, `$sum`,
 * `$project`). Empty collections safely return `0`.
 *
 * Revenue is summed strictly from `payments` documents where
 * `status === "paid"`, deduplicated by `paymentIntent` (falling back to
 * `orderId` then `_id`) so duplicate confirmations can never inflate
 * platform revenue.
 */
export const getDashboardOverview = async (): Promise<DashboardOverviewStats> => {
  const db = getDb();

  const [
    userFacetRows,
    storeCountRows,
    productCountRows,
    orderFacetRows,
    revenueRows,
  ] = await Promise.all([
    db
      .collection("user")
      .aggregate<UserFacetResult>([
        {
          $facet: {
            customers: [
              { $match: { role: "normal-user" } },
              { $count: "count" },
            ],
            managers: [
              { $match: { role: "store-manager" } },
              { $count: "count" },
            ],
          },
        },
      ])
      .toArray(),
    db
      .collection("stores")
      .aggregate<CountBucket>([{ $count: "count" }])
      .toArray(),
    db
      .collection("products")
      .aggregate<CountBucket>([{ $count: "count" }])
      .toArray(),
    db
      .collection("orders")
      .aggregate<OrderFacetResult>([
        {
          $facet: {
            total: [{ $count: "count" }],
            pending: [
              { $match: { status: "pending" } },
              { $count: "count" },
            ],
            delivered: [
              { $match: { status: "delivered" } },
              { $count: "count" },
            ],
          },
        },
      ])
      .toArray(),
    db
      .collection("payments")
      .aggregate<RevenueResult>([
        { $match: { status: "paid" } },
        { $sort: { paymentDate: -1, updatedAt: -1, createdAt: -1 } },
        {
          $group: {
            _id: {
              $ifNull: [
                "$paymentIntent",
                { $ifNull: ["$orderId", "$_id"] },
              ],
            },
            amount: { $first: "$amount" },
          },
        },
        {
          $group: {
            _id: null,
            totalRevenue: { $sum: { $ifNull: ["$amount", 0] } },
          },
        },
        {
          $project: {
            _id: 0,
            totalRevenue: { $round: ["$totalRevenue", 2] },
          },
        },
      ])
      .toArray(),
  ]);

  const userFacet = userFacetRows[0];
  const orderFacet = orderFacetRows[0];

  return {
    totalCustomers: firstCount(userFacet?.customers),
    totalStoreManagers: firstCount(userFacet?.managers),
    totalStores: firstCount(storeCountRows),
    totalProducts: firstCount(productCountRows),
    totalOrders: firstCount(orderFacet?.total),
    pendingOrders: firstCount(orderFacet?.pending),
    deliveredOrders: firstCount(orderFacet?.delivered),
    totalRevenue: revenueRows[0]?.totalRevenue ?? 0,
  };
};

/* ------------------------------------------------------------------ *
 * Store Manager overview
 * ------------------------------------------------------------------ */

/** Statistics shown on the store manager's overview page. */
export interface ManagerOverviewStats {
  totalProducts: number;
  availableProducts: number;
  lowStockProducts: number;
  outOfStockProducts: number;
  totalOrders: number;
  pendingOrders: number;
  completedOrders: number;
  totalSales: number;
}

interface ProductFacetResult {
  total: CountBucket[];
  available: CountBucket[];
  lowStock: CountBucket[];
  outOfStock: CountBucket[];
}

interface ManagerOrderFacetResult {
  total: CountBucket[];
  pending: CountBucket[];
  completed: CountBucket[];
}

interface SalesResult {
  totalSales?: number;
}

/** All-zero stats for a manager without an assigned store. */
const EMPTY_MANAGER_STATS: ManagerOverviewStats = {
  totalProducts: 0,
  availableProducts: 0,
  lowStockProducts: 0,
  outOfStockProducts: 0,
  totalOrders: 0,
  pendingOrders: 0,
  completedOrders: 0,
  totalSales: 0,
};

/**
 * Order filter that matches every order containing a product of the
 * manager's store: the top-level `storeId` (single-store orders) or the
 * per-item `items.storeId` snapshot (legacy/multi-store carts).
 * Backed by the `storeId` and `items.storeId` indexes.
 */
const storeOrderMatch = (storeId: ObjectId) => ({
  $or: [{ storeId }, { "items.storeId": storeId }],
});

/**
 * Orders whose money has been realised — used by the "Completed
 * orders" and "Total sales" statistics:
 * - Stripe orders become `paymentStatus: "paid"` at checkout, so a
 *   completed payment counts immediately;
 * - COD orders are never marked `paid` (only the Stripe flow calls
 *   `markOrderPaid`), so `delivered` is their completion signal.
 *
 * Note: the two cards measure different axes and are not meant to sum —
 * a paid-but-not-yet-delivered order is counted as "completed" (money)
 * while still counting as "pending" (fulfillment) if its status is
 * still `pending`.
 */
const COMPLETED_ORDER_MATCH = {
  $or: [{ paymentStatus: "paid" }, { status: "delivered" }],
};

/**
 * Computes every Store Manager Overview statistic directly in MongoDB.
 *
 * - Products: one `$facet` over the manager's store products
 *   (`$match` + `$count` per bucket). "Low stock" means
 *   `0 < stock <= LOW_STOCK_THRESHOLD` so it never overlaps the
 *   out-of-stock bucket (`stock <= 0`).
 * - Orders: one `$facet` over the store's orders. Every branch groups
 *   by `_id` before `$count`, so an order that matches both sides of
 *   the `$or` is counted exactly once.
 * - Sales: `$unwind` the items of the store's *completed* orders
 *   (`paymentStatus: "paid"` or `status: "delivered"`), keep only the
 *   lines that belong to this store, then `$group` + `$sum` the
 *   subtotals — revenue is attributed per store, never platform-wide,
 *   and the delivery charge is excluded (it is a platform fee, not a
 *   product sale).
 *
 * Empty collections and managers without a store safely return `0`.
 */
export const getManagerOverview = async (
  storeIdHex: string | null,
): Promise<ManagerOverviewStats> => {
  if (!storeIdHex || !ObjectId.isValid(storeIdHex)) return { ...EMPTY_MANAGER_STATS };

  const storeId = new ObjectId(storeIdHex);
  const db = getDb();
  const threshold = env.LOW_STOCK_THRESHOLD;

  const [productFacetRows, orderFacetRows, salesRows] = await Promise.all([
    db
      .collection("products")
      .aggregate<ProductFacetResult>([
        { $match: { storeId } },
        {
          $facet: {
            total: [{ $count: "count" }],
            available: [
              { $match: { isAvailable: true, stock: { $gt: 0 } } },
              { $count: "count" },
            ],
            lowStock: [
              { $match: { stock: { $gt: 0, $lte: threshold } } },
              { $count: "count" },
            ],
            outOfStock: [
              { $match: { stock: { $lte: 0 } } },
              { $count: "count" },
            ],
          },
        },
      ])
      .toArray(),
    db
      .collection("orders")
      .aggregate<ManagerOrderFacetResult>([
        { $match: storeOrderMatch(storeId) },
        {
          $facet: {
            total: [{ $group: { _id: "$_id" } }, { $count: "count" }],
            pending: [
              { $match: { status: "pending" } },
              { $group: { _id: "$_id" } },
              { $count: "count" },
            ],
            completed: [
              { $match: COMPLETED_ORDER_MATCH },
              { $group: { _id: "$_id" } },
              { $count: "count" },
            ],
          },
        },
      ])
      .toArray(),
    db
      .collection("orders")
      .aggregate<SalesResult>([
        {
          $match: {
            // Two independent `$or`s must be combined with `$and`:
            // orders of this store whose payment was realised.
            $and: [storeOrderMatch(storeId), COMPLETED_ORDER_MATCH],
          },
        },
        { $unwind: "$items" },
        {
          $match: {
            $or: [
              { "items.storeId": storeId },
              // Legacy items without a store snapshot still belong to
              // the store when the whole order does.
              { storeId, "items.storeId": null },
            ],
          },
        },
        {
          $group: {
            _id: null,
            totalSales: { $sum: { $ifNull: ["$items.subtotal", 0] } },
          },
        },
        {
          $project: {
            _id: 0,
            totalSales: { $round: ["$totalSales", 2] },
          },
        },
      ])
      .toArray(),
  ]);

  const productFacet = productFacetRows[0];
  const orderFacet = orderFacetRows[0];

  return {
    totalProducts: firstCount(productFacet?.total),
    availableProducts: firstCount(productFacet?.available),
    lowStockProducts: firstCount(productFacet?.lowStock),
    outOfStockProducts: firstCount(productFacet?.outOfStock),
    totalOrders: firstCount(orderFacet?.total),
    pendingOrders: firstCount(orderFacet?.pending),
    completedOrders: firstCount(orderFacet?.completed),
    totalSales: salesRows[0]?.totalSales ?? 0,
  };
};

/* ------------------------------------------------------------------ *
 * Customer overview
 * ------------------------------------------------------------------ */

/** Order statistics shown on the customer's overview page. */
export interface CustomerOverviewStats {
  totalOrders: number;
  pendingOrders: number;
  completedOrders: number;
  cancelledOrders: number;
}

interface CustomerOrderFacetResult {
  total: CountBucket[];
  pending: CountBucket[];
  completed: CountBucket[];
  cancelled: CountBucket[];
}

/**
 * Computes the signed-in customer's order statistics in a single
 * `$facet` pipeline. The `$match` on `userId` runs first (indexed by
 * `{ userId, createdAt }`) so every facet only ever counts that one
 * customer's orders. "Completed" means paid or delivered (see
 * `COMPLETED_ORDER_MATCH`). Empty histories safely return `0`.
 */
export const getCustomerOverview = async (
  userId: string,
): Promise<CustomerOverviewStats> => {
  const rows = await getDb()
    .collection("orders")
    .aggregate<CustomerOrderFacetResult>([
      { $match: { userId } },
      {
        $facet: {
          total: [{ $count: "count" }],
          pending: [
            { $match: { status: "pending" } },
            { $count: "count" },
          ],
          completed: [
            { $match: COMPLETED_ORDER_MATCH },
            { $count: "count" },
          ],
          cancelled: [
            { $match: { status: "cancelled" } },
            { $count: "count" },
          ],
        },
      },
    ])
    .toArray();

  const facet = rows[0];

  return {
    totalOrders: firstCount(facet?.total),
    pendingOrders: firstCount(facet?.pending),
    completedOrders: firstCount(facet?.completed),
    cancelledOrders: firstCount(facet?.cancelled),
  };
};

/* ------------------------------------------------------------------ *
 * Recent orders (customer + store manager)
 * ------------------------------------------------------------------ */

/** One row of the "Recent orders" table on either overview page. */
export interface RecentOrderSummary {
  id: string;
  orderNumber: string;
  status: OrderStatus;
  paymentStatus: string;
  totalAmount: number;
  /** Number of distinct product lines in the order. */
  itemCount: number;
  /** Total units across every line. */
  quantity: number;
  /** Manager table only. */
  customerName?: string;
  /** Customer table only (joined from `stores`). */
  storeName: string | null;
  createdAt: Date;
}

/** Shape produced by the recent-orders projections. */
interface RecentOrderRow {
  _id: ObjectId;
  orderNumber?: string;
  status?: OrderStatus;
  paymentStatus?: string;
  totalAmount?: number;
  customerName?: string;
  createdAt: Date;
  itemCount?: number;
  quantity?: number;
  storeName?: string | null;
}

/** Default and maximum page sizes accepted by the recent-order routes. */
const DEFAULT_RECENT_LIMIT = 5;
const MAX_RECENT_LIMIT = 20;

/** Clamps a requested limit into `[1, 20]`, defaulting to 5. */
const clampRecentLimit = (limit: number | undefined): number => {
  const value = Math.trunc(Number(limit));
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_RECENT_LIMIT;
  return Math.min(value, MAX_RECENT_LIMIT);
};

/** Shared `$project` fields for the recent-order tables. */
const RECENT_ORDER_PROJECTION = {
  orderNumber: 1,
  status: 1,
  paymentStatus: 1,
  totalAmount: 1,
  createdAt: 1,
  itemCount: { $size: { $ifNull: ["$items", []] } },
  quantity: { $sum: { $ifNull: ["$items.quantity", []] } },
} as const;

/** Normalises a projected row into the API view (fills safe defaults). */
const toRecentOrderView = (row: RecentOrderRow): RecentOrderSummary => ({
  id: row._id.toHexString(),
  orderNumber:
    row.orderNumber ?? `GB-${row._id.toHexString().slice(-8).toUpperCase()}`,
  status: row.status ?? "pending",
  paymentStatus: row.paymentStatus ?? "unpaid",
  totalAmount: row.totalAmount ?? 0,
  itemCount: row.itemCount ?? 0,
  quantity: row.quantity ?? 0,
  ...(row.customerName !== undefined ? { customerName: row.customerName } : {}),
  storeName: row.storeName ?? null,
  createdAt: row.createdAt,
});

/**
 * GET /dashboard/customer/recent-orders — the signed-in customer's
 * latest orders. One pipeline: `$match` (ownership, indexed) →
 * `$sort` → `$limit` → `$lookup` (store name) → `$project`.
 */
export const getRecentCustomerOrders = async (
  userId: string,
  limit?: number,
): Promise<RecentOrderSummary[]> => {
  const rows = await getDb()
    .collection("orders")
    .aggregate<RecentOrderRow>([
      { $match: { userId } },
      { $sort: { createdAt: -1 } },
      { $limit: clampRecentLimit(limit) },
      // Store name for the table; legacy orders may only carry a
      // per-item store, so fall back to the first item's snapshot.
      {
        $addFields: {
          primaryStoreId: {
            $ifNull: ["$storeId", { $first: "$items.storeId" }],
          },
        },
      },
      {
        $lookup: {
          from: "stores",
          localField: "primaryStoreId",
          foreignField: "_id",
          as: "store",
        },
      },
      {
        $unwind: {
          path: "$store",
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $project: {
          ...RECENT_ORDER_PROJECTION,
          storeName: "$store.storeName",
        },
      },
    ])
    .toArray();

  return rows.map(toRecentOrderView);
};

/**
 * GET /dashboard/manager/recent-orders — the latest orders containing
 * products of the manager's store. `$match` (indexed store filter) →
 * `$sort` → `$limit` → `$project`; no `$lookup` is needed because the
 * manager table shows the customer, not the store.
 */
export const getRecentStoreOrders = async (
  storeIdHex: string | null,
  limit?: number,
): Promise<RecentOrderSummary[]> => {
  if (!storeIdHex || !ObjectId.isValid(storeIdHex)) return [];
  const storeId = new ObjectId(storeIdHex);

  const rows = await getDb()
    .collection("orders")
    .aggregate<RecentOrderRow>([
      { $match: storeOrderMatch(storeId) },
      { $sort: { createdAt: -1 } },
      { $limit: clampRecentLimit(limit) },
      {
        $project: {
          ...RECENT_ORDER_PROJECTION,
          customerName: 1,
        },
      },
    ])
    .toArray();

  return rows.map(toRecentOrderView);
};
