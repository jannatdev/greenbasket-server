import { getDb } from "../../config/db.js";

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
