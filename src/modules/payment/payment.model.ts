import { ObjectId, type Collection } from "mongodb";

import { getDb } from "../../config/db.js";

export type PaymentStatus =
  | "pending"
  | "paid"
  | "failed"
  | "cancelled";

/**
 * A payment record always references the order it pays for. Records are
 * created when the order/session is created (`pending`) and only the
 * server flips them to `paid` after Stripe confirms the money arrived
 * (webhook or verified checkout session).
 */
export interface IPayment {
  _id?: ObjectId;
  orderId: ObjectId;
  /** Better Auth user id when the customer was signed in. */
  userId?: string | null;
  /** Stripe Checkout Session id (absent for cash on delivery). */
  sessionId?: string | null;
  /** Stripe PaymentIntent id - doubles as the public transaction id. */
  paymentIntent?: string | null;
  customerEmail?: string | null;
  /** Payable amount in dollars (same value as the order total). */
  amount: number;
  currency: string;
  status: PaymentStatus;
  paymentMethod: "stripe" | "cod";
  paymentDate?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const COLLECTION_NAME = "payments";

/** Handle to the `payments` collection of the `green_basket` database. */
export const getPaymentsCollection = (): Collection<IPayment> =>
  getDb().collection<IPayment>(COLLECTION_NAME);

/** Creates the indexes used by payment lookups (idempotent). */
export const ensurePaymentIndexes = async (): Promise<void> => {
  await getPaymentsCollection().createIndexes([
    { key: { orderId: 1 } },
    { key: { sessionId: 1 }, sparse: true },
    { key: { status: 1 } },
    { key: { createdAt: -1 } },
  ]);
};
