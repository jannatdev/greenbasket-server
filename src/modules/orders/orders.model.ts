import type { Collection, ObjectId } from "mongodb";

import { getDb } from "../../config/db.js";

/**
 * Fulfillment status of an order. Matches the statuses already shown in
 * the dashboard order tables (`lib/dashboard-nav` / orders pages).
 */
export type OrderStatus = "pending" | "processing" | "delivered" | "cancelled";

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
  /** Better Auth user id (string) when the customer was signed in. */
  userId?: string | null;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  customerNotes?: string;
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
    { key: { createdAt: -1 } },
    { key: { userId: 1, createdAt: -1 } },
    { key: { paymentStatus: 1 } },
    { key: { stripeSessionId: 1 }, sparse: true },
  ]);
};
