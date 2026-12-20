import { ObjectId, type Document } from "mongodb";

import { getDb } from "../../config/db.js";
import type { PaymentStatus } from "../payment/payment.model.js";

/** Error carrying the HTTP status the controller should respond with. */
export class AdminError extends Error {
  constructor(
    message: string,
    public readonly statusCode = 400,
  ) {
    super(message);
    this.name = "AdminError";
  }
}

const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export interface AdminManagerItem {
  id: string;
  name: string;
  email: string;
  image: string | null;
  isActive: boolean;
  storeId: string | null;
  storeName: string | null;
  storeSlug: string | null;
  createdAt: string | null;
}

export interface ManagerListFilters {
  search?: string;
  status?: "all" | "active" | "inactive";
}

interface RawManagerRow {
  _id: ObjectId;
  name?: string;
  email?: string;
  image?: string | null;
  isActive?: boolean;
  store?: {
    _id?: ObjectId;
    storeName?: string;
    slug?: string;
  } | null;
  createdAt?: Date | string | null;
}

const toManagerItem = (row: RawManagerRow): AdminManagerItem => ({
  id: row._id.toHexString(),
  name: row.name ?? "",
  email: row.email ?? "",
  image: row.image ?? null,
  isActive: row.isActive !== false,
  storeId: row.store?._id ? row.store._id.toHexString() : null,
  storeName: row.store?.storeName ?? null,
  storeSlug: row.store?.slug ?? null,
  createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : null,
});

const buildManagerPipeline = (match: Document): Document[] => [
  { $match: match },
  {
    $addFields: {
      managerIdStr: { $toString: "$_id" },
      storeObjId: {
        $convert: {
          input: "$storeId",
          to: "objectId",
          onError: null,
          onNull: null,
        },
      },
    },
  },
  {
    $lookup: {
      from: "stores",
      let: { sid: "$storeObjId", mid: "$managerIdStr" },
      pipeline: [
        {
          $match: {
            $expr: {
              $or: [
                {
                  $and: [
                    { $ne: ["$$sid", null] },
                    { $eq: ["$_id", "$$sid"] },
                  ],
                },
                { $eq: ["$managerId", "$$mid"] },
              ],
            },
          },
        },
        { $project: { storeName: 1, slug: 1 } },
        { $limit: 1 },
      ],
      as: "storeDocs",
    },
  },
  {
    $project: {
      name: 1,
      email: 1,
      image: 1,
      isActive: 1,
      createdAt: 1,
      store: { $arrayElemAt: ["$storeDocs", 0] },
    },
  },
  { $sort: { createdAt: -1, _id: -1 } },
];

/**
 * GET /api/v1/admin/managers
 * Retrieves all registered Store Managers joined with their assigned store.
 */
export const listStoreManagers = async (
  filters: ManagerListFilters = {},
): Promise<AdminManagerItem[]> => {
  const match: Document = { role: "store-manager" };

  if (filters.status === "active") {
    match.isActive = { $ne: false };
  } else if (filters.status === "inactive") {
    match.isActive = false;
  }

  if (filters.search) {
    const pattern = escapeRegex(filters.search);
    match.$or = [
      { name: { $regex: pattern, $options: "i" } },
      { email: { $regex: pattern, $options: "i" } },
    ];
  }

  const rows = await getDb()
    .collection("user")
    .aggregate<RawManagerRow>(buildManagerPipeline(match))
    .toArray();

  return rows.map(toManagerItem);
};

/**
 * PATCH /api/v1/admin/managers/:id/status
 * Activates or deactivates a Store Manager account.
 * Rejects customers, admins, and invalid ids.
 */
export const updateManagerStatus = async (
  managerId: string,
  isActiveInput: unknown,
): Promise<AdminManagerItem> => {
  if (!ObjectId.isValid(managerId)) {
    throw new AdminError("Invalid manager id.", 400);
  }
  if (typeof isActiveInput !== "boolean") {
    throw new AdminError("Account status (`isActive`) must be a boolean.", 400);
  }

  const _id = new ObjectId(managerId);
  const users = getDb().collection<{
    _id: ObjectId;
    role?: string;
    isActive?: boolean;
  }>("user");

  const existing = await users.findOne({ _id });
  if (!existing) {
    throw new AdminError("Store manager not found.", 404);
  }
  if (existing.role !== "store-manager") {
    throw new AdminError(
      "Only store manager accounts can be updated from this endpoint.",
      403,
    );
  }

  await users.updateOne(
    { _id, role: "store-manager" },
    { $set: { isActive: isActiveInput, updatedAt: new Date() } },
  );

  const [updated] = await getDb()
    .collection("user")
    .aggregate<RawManagerRow>(buildManagerPipeline({ _id }))
    .toArray();

  if (!updated) {
    throw new AdminError("Store manager not found.", 404);
  }

  return toManagerItem(updated);
};

export interface AdminTransactionItem {
  id: string;
  transactionId: string;
  orderId: string;
  orderNumber: string;
  customerName: string;
  customerEmail: string;
  amount: number;
  currency: string;
  status: PaymentStatus;
  paymentMethod: "stripe" | "cod";
  paymentDate: string;
}

export interface TransactionListResult {
  items: AdminTransactionItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface TransactionListFilters {
  status?: string;
  search?: string;
  page?: number;
  limit?: number;
}

interface RawTransactionRow {
  _id: ObjectId;
  transactionId?: string | null;
  orderId?: ObjectId | null;
  orderNumber?: string | null;
  customerName?: string | null;
  customerEmail?: string | null;
  amount?: number;
  currency?: string;
  status?: PaymentStatus;
  paymentMethod?: "stripe" | "cod";
  displayDate?: Date | string | null;
}

interface TransactionFacetResult {
  items: RawTransactionRow[];
  total: Array<{ count?: number }>;
}

/**
 * Maps query status values onto the `payments.status` enum.
 * Accepts `"unpaid"` as an alias for `"pending"` so callers can filter
 * using either wording against the real payment collection.
 */
const normalizeTransactionStatus = (
  raw: string | undefined,
): PaymentStatus | null => {
  if (!raw) return null;
  const value = raw.trim().toLowerCase();
  if (!value || value === "all") return null;
  if (value === "unpaid") return "pending";
  if (
    value === "paid" ||
    value === "pending" ||
    value === "failed" ||
    value === "cancelled"
  ) {
    return value;
  }
  throw new AdminError(
    "Invalid payment status filter. Use paid, unpaid, pending, failed, or cancelled.",
    400,
  );
};

/**
 * GET /api/v1/admin/transactions
 * Retrieves paginated transactions via MongoDB Aggregation Pipeline with
 * `$lookup` against `orders` and `user`, server-side status filtering,
 * and search by transaction ID, order number, or customer info.
 */
export const listAdminTransactions = async (
  filters: TransactionListFilters = {},
): Promise<TransactionListResult> => {
  const statusFilter = normalizeTransactionStatus(filters.status);
  const page = Math.max(1, Math.floor(filters.page ?? 1));
  const limit = Math.min(50, Math.max(1, Math.floor(filters.limit ?? 10)));
  const skip = (page - 1) * limit;

  const pipeline: Document[] = [];

  if (statusFilter) {
    pipeline.push({ $match: { status: statusFilter } });
  }

  pipeline.push(
    {
      $lookup: {
        from: "orders",
        localField: "orderId",
        foreignField: "_id",
        as: "orderDocs",
      },
    },
    {
      $addFields: {
        orderDoc: { $arrayElemAt: ["$orderDocs", 0] },
      },
    },
    {
      $addFields: {
        customerObjId: {
          $convert: {
            input: { $ifNull: ["$userId", "$orderDoc.userId"] },
            to: "objectId",
            onError: null,
            onNull: null,
          },
        },
        orderIdStr: {
          $cond: [
            { $ne: ["$orderId", null] },
            { $toString: "$orderId" },
            "",
          ],
        },
      },
    },
    {
      $lookup: {
        from: "user",
        localField: "customerObjId",
        foreignField: "_id",
        pipeline: [{ $project: { name: 1, email: 1 } }],
        as: "userDocs",
      },
    },
    {
      $addFields: {
        userDoc: { $arrayElemAt: ["$userDocs", 0] },
      },
    },
    {
      $addFields: {
        transactionId: {
          $ifNull: [
            "$paymentIntent",
            { $ifNull: ["$sessionId", { $toString: "$_id" }] },
          ],
        },
        orderNumber: {
          $ifNull: [
            "$orderDoc.orderNumber",
            {
              $cond: [
                { $gte: [{ $strLenCP: "$orderIdStr" }, 8] },
                {
                  $concat: [
                    "GB-",
                    {
                      $toUpper: {
                        $substrCP: [
                          "$orderIdStr",
                          { $subtract: [{ $strLenCP: "$orderIdStr" }, 8] },
                          8,
                        ],
                      },
                    },
                  ],
                },
                "GB-UNKNOWN",
              ],
            },
          ],
        },
        customerName: {
          $ifNull: [
            "$userDoc.name",
            { $ifNull: ["$orderDoc.customerName", "Unknown customer"] },
          ],
        },
        customerEmail: {
          $ifNull: [
            "$userDoc.email",
            { $ifNull: ["$customerEmail", ""] },
          ],
        },
        displayDate: { $ifNull: ["$paymentDate", "$createdAt"] },
      },
    },
  );

  if (filters.search) {
    const pattern = escapeRegex(filters.search);
    pipeline.push({
      $match: {
        $or: [
          { transactionId: { $regex: pattern, $options: "i" } },
          { orderNumber: { $regex: pattern, $options: "i" } },
          { orderIdStr: { $regex: pattern, $options: "i" } },
          { customerName: { $regex: pattern, $options: "i" } },
          { customerEmail: { $regex: pattern, $options: "i" } },
        ],
      },
    });
  }

  pipeline.push(
    { $sort: { displayDate: -1, _id: -1 } },
    {
      $facet: {
        items: [
          { $skip: skip },
          { $limit: limit },
          {
            $project: {
              transactionId: 1,
              orderId: 1,
              orderNumber: 1,
              customerName: 1,
              customerEmail: 1,
              amount: 1,
              currency: 1,
              status: 1,
              paymentMethod: 1,
              displayDate: 1,
            },
          },
        ],
        total: [{ $count: "count" }],
      },
    },
  );

  const [facet] = await getDb()
    .collection("payments")
    .aggregate<TransactionFacetResult>(pipeline)
    .toArray();

  const total = facet?.total?.[0]?.count ?? 0;
  const items: AdminTransactionItem[] = (facet?.items ?? []).map((row) => ({
    id: row._id.toHexString(),
    transactionId: row.transactionId ?? row._id.toHexString(),
    orderId: row.orderId ? row.orderId.toHexString() : "",
    orderNumber: row.orderNumber ?? "—",
    customerName: row.customerName ?? "Unknown customer",
    customerEmail: row.customerEmail ?? "",
    amount: row.amount ?? 0,
    currency: row.currency ?? "usd",
    status: row.status ?? "pending",
    paymentMethod: row.paymentMethod ?? "stripe",
    paymentDate: row.displayDate
      ? new Date(row.displayDate).toISOString()
      : new Date().toISOString(),
  }));

  return {
    items,
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
};
