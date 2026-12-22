import type { Collection, ObjectId } from "mongodb";

import { getDb } from "../../config/db.js";

/**
 * Fulfillment status of an order. The store manager moves an order
 * through these states from the Orders page; the payment status
 * (`paymentStatus`) is tracked separately and never changed here.
 */
export type OrderStatus =
  | "pending"
  | "confirmed"
  | "processing"
  | "ready-for-delivery"
  | "out-for-delivery"
  | "delivered"
  | "cancelled";

/** Every status a store manager may set, in workflow order. */
export const ORDER_STATUSES = [
  "pending",
  "confirmed",
  "processing",
  "ready-for-delivery",
  "out-for-delivery",
  "delivered",
  "cancelled",
] as const;

/**
 * Allowed status transitions. An order only moves forward (or is
 * cancelled) — jumping backwards or skipping steps is rejected by the
 * service. `delivered` and `cancelled` are terminal.
 */
export const ORDER_STATUS_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> =
  {
    pending: ["confirmed", "cancelled"],
    confirmed: ["processing", "cancelled"],
    processing: ["ready-for-delivery", "cancelled"],
    "ready-for-delivery": ["out-for-delivery", "cancelled"],
    "out-for-delivery": ["delivered", "cancelled"],
    delivered: [],
    cancelled: [],
  };

/**
 * Payment status of an order. Every order starts as `unpaid`; only the
 * server moves it to `paid` after Stripe confirms the payment
 * (webhook or verified checkout session).
 */
export type OrderPaymentStatus =
  | "unpaid"
  | "paid"
  | "failed"
  | "cancelled";

/** How the customer chose to pay. */
export type OrderPaymentMethod = "cod" | "stripe";

/**
 * One line of an order. Prices are server-side snapshots taken from the
 * `products` collection when the order is created, so later product
 * price changes never rewrite order history.
 */
export interface OrderItem {
  productId: ObjectId;
  /** Store the product belongs to (null when not linked yet). */
  storeId?: ObjectId | null;
  name: string;
  image: string;
  unit: string;
  /** Regular (undiscounted) unit price at purchase time. */
  price: number;
  /** Discounted unit price at purchase time, when the product had one. */
  discountPrice?: number;
  quantity: number;
  /** Effective unit price * quantity (discount price when present). */
  subtotal: number;
}

/** Shape of a document stored in the `orders` collection. */
export interface OrderDocument {
  _id?: ObjectId;
  /** Unique human-readable order number (e.g. "GB-9F2C11AB"). */
  orderNumber?: string;
  /** Better Auth user id (string) when the customer was signed in. */
  userId?: string | null;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  customerNotes?: string;
  /**
   * Store the whole order belongs to: set when every item comes from the
   * same store, `null` for legacy/multi-store carts. The per-item
   * `items[].storeId` snapshot stays authoritative for mixed carts.
   */
  storeId?: ObjectId | null;
  items: OrderItem[];
  /** Sum of regular prices before discount. */
  subtotal: number;
  /** Sum of price reductions granted by product discounts. */
  discount: number;
  deliveryCharge: number;
  /** subtotal - discount + deliveryCharge - the amount actually payable. */
  totalAmount: number;
  /** Always "usd" - matches `CURRENCY` in the client (lib/product-format). */
  currency: string;
  paymentMethod: OrderPaymentMethod;
  paymentStatus: OrderPaymentStatus;
  status: OrderStatus;
  /** True once inventory stock has been atomically reserved for this order. */
  stockReserved?: boolean;
  /** Stripe Checkout Session id once a session has been created. */
  stripeSessionId?: string | null;
  paidAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const COLLECTION_NAME = "orders";

/** Handle to the `orders` collection of the `green_basket` database. */
export const getOrdersCollection = (): Collection<OrderDocument> =>
  getDb().collection<OrderDocument>(COLLECTION_NAME);

/** Creates the indexes used by order lookups (idempotent). */
export const ensureOrderIndexes = async (): Promise<void> => {
  await getOrdersCollection().createIndexes([
    { key: { orderNumber: 1 }, unique: true, sparse: true },
    { key: { createdAt: -1 } },
    { key: { userId: 1, createdAt: -1 } },
    { key: { paymentStatus: 1 } },
    { key: { stripeSessionId: 1 }, sparse: true },
    // Store manager order listing (`GET /orders/store/me`).
    { key: { storeId: 1, createdAt: -1 } },
    { key: { "items.storeId": 1 } },
    // Dashboard aggregations: status facets per store / per item store.
    { key: { storeId: 1, status: 1 } },
    { key: { "items.storeId": 1, status: 1 } },
  ]);
};
