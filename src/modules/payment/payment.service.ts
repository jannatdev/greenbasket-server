import { ObjectId } from "mongodb";
import type Stripe from "stripe";

import { env } from "../../config/env.js";
import {
  getAllowedPaymentMethodTypes,
  getStripe,
  getWebhookSecret,
} from "../../config/stripe.js";
import {
  OrderError,
  attachStripeSession,
  getOrderById,
  markOrderPaid,
  markOrderPaymentOutcome,
  recalculateOrder,
  releaseOrderStock,
  reserveOrderStock,
  updateOrderPricing,
} from "../orders/orders.service.js";
import { getOrdersCollection, type OrderDocument } from "../orders/orders.model.js";
import {
  getPaymentsCollection,
  type IPayment,
  type PaymentStatus,
} from "./payment.model.js";

/** Error carrying the HTTP status the controller should respond with. */
export class PaymentError extends Error {
  constructor(
    message: string,
    public readonly statusCode = 400,
  ) {
    super(message);
    this.name = "PaymentError";
  }
}

/** Money in integer cents - Stripe's smallest unit amount. */
const toCents = (value: number): number => Math.round(value * 100);

/** Stripe Checkout Session ids always look like `cs_...`. */
const isSessionId = (value: unknown): value is string =>
  typeof value === "string" && value.startsWith("cs_") && value.length > 4;

/** Payload returned to the client after creating a session. */
export interface CheckoutSessionResult {
  sessionId: string;
  checkoutUrl: string;
}

/**
 * POST /api/v1/payment/create-checkout-session
 *
 * Recalculates the payable amount from current MongoDB product prices
 * (never from frontend data), stores it on the order, then creates a
 * Stripe Checkout Session for exactly that amount and records the
 * pending payment.
 */
export const createCheckoutSession = async (
  orderIdInput: unknown,
  customerId?: string,
): Promise<CheckoutSessionResult> => {
  const orderId =
    typeof orderIdInput === "string" && ObjectId.isValid(orderIdInput)
      ? new ObjectId(orderIdInput)
      : null;
  if (!orderId) {
    throw new PaymentError("A valid order id is required.");
  }

  // Order lookups reuse the orders module error statuses (404 etc).
  const order = await getOrderById(orderId.toHexString());
  if (customerId && (!order.userId || order.userId !== customerId)) {
    // 404 (not 403) so customers cannot probe other customers' order ids.
    throw new PaymentError("Order not found.", 404);
  }

  if (order.paymentStatus === "paid") {
    throw new PaymentError("This order has already been paid.", 409);
  }
  if (order.status === "cancelled") {
    throw new PaymentError("This order has been cancelled.", 409);
  }
  if (order.paymentMethod !== "stripe") {
    throw new PaymentError(
      "This order was placed with cash on delivery.",
      409,
    );
  }

  // Authoritative amount: re-read every product and recompute totals so
  // the charged price always reflects the database, not the browser.
  const { items, totals } = await recalculateOrder(order);
  const amountChanged =
    totals.totalAmount !== order.totalAmount ||
    totals.subtotal !== order.subtotal ||
    totals.discount !== order.discount ||
    totals.deliveryCharge !== order.deliveryCharge;
  if (amountChanged) {
    await updateOrderPricing(orderId, items, totals);
  }

  const stripe = getStripe();
  const allowedPaymentMethods = getAllowedPaymentMethodTypes();
  const lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = items.map(
    (item) => ({
      quantity: item.quantity,
      price_data: {
        currency: order.currency,
        unit_amount: toCents(item.discountPrice ?? item.price),
        product_data: { name: item.name },
      },
    }),
  );
  if (totals.deliveryCharge > 0) {
    lineItems.push({
      quantity: 1,
      price_data: {
        currency: order.currency,
        unit_amount: toCents(totals.deliveryCharge),
        product_data: { name: "Delivery charge" },
      },
    });
  }

  // If an earlier expired session released stock, reserve it again before
  // creating a fresh Stripe checkout session.
  let reReservedStock = false;
  if (!order.stockReserved) {
    await reserveOrderStock(items);
    await getOrdersCollection().updateOne(
      { _id: orderId },
      { $set: { stockReserved: true, updatedAt: new Date() } },
    );
    reReservedStock = true;
  }

  const orderHex = orderId.toHexString();
  let session: Stripe.Checkout.Session;
  try {
    session = await stripe.checkout.sessions.create(
      {
        mode: "payment",
        // Stripe-hosted Checkout page (the current API's default ui_mode,
        // stated explicitly so the integration does not depend on it).
        ui_mode: "hosted_page",
        // Button wording for payment-mode sessions: "Pay $X".
        submit_type: "pay",
        line_items: lineItems,
        // Omitted unless STRIPE_ALLOWED_PAYMENT_METHODS is set: Stripe then
        // offers every method enabled in the Stripe Dashboard.
        ...(allowedPaymentMethods
          ? { allowed_payment_method_types: allowedPaymentMethods }
          : {}),
        client_reference_id: orderHex,
        metadata: {
          orderId: orderHex,
          ...(order.userId ? { userId: order.userId } : {}),
        },
        success_url: `${env.APP_BASE_URL}/payment/success?session_id={CHECKOUT_SESSION_ID}&order_id=${orderHex}`,
        cancel_url: `${env.APP_BASE_URL}/payment/cancel?order_id=${orderHex}`,
      },
      // Stripe idempotency: a double click, a retry after a dropped
      // response, or a repeated request for the same order + amount
      // returns the original session instead of creating a second one.
      { idempotencyKey: `gb_checkout_${orderHex}_${totals.totalAmount}` },
    );
  } catch (error) {
    if (reReservedStock) {
      await releaseOrderStock(orderId);
    }
    // Surface Stripe's own reason (invalid key, declined configuration…)
    // instead of a bare 500.
    const message =
      error instanceof Error && error.message
        ? error.message
        : "Stripe rejected the request.";
    throw new PaymentError(`Stripe could not start the checkout. ${message}`, 502);
  }

  if (!session.url) {
    throw new PaymentError(
      "Stripe did not return a checkout URL. Please try again.",
      500,
    );
  }

  // Remember the session on the order and open a pending payment record.
  await attachStripeSession(orderId, session.id);
  await upsertPendingPayment(order, session.id, totals.totalAmount);

  return { sessionId: session.id, checkoutUrl: session.url };
};

/** Creates or refreshes the pending Stripe payment record for an order. */
const upsertPendingPayment = async (
  order: OrderDocument,
  sessionId: string,
  amount: number,
): Promise<void> => {
  const now = new Date();
  await getPaymentsCollection().updateOne(
    { orderId: order._id!, paymentMethod: "stripe" },
    {
      $set: {
        sessionId,
        amount,
        currency: order.currency,
        status: "pending",
        userId: order.userId ?? null,
        updatedAt: now,
      },
      $setOnInsert: { createdAt: now },
    },
    { upsert: true },
  );
};

/** What the verification endpoint reports back to the client. */
export interface PaymentVerificationResult {
  verified: boolean;
  /** State of the Stripe session as seen by the server. */
  status: "paid" | "pending" | "failed" | "cancelled";
  message: string;
  orderId: string;
  paymentId: string | null;
  transactionId: string | null;
  amount: number;
  currency: string;
  /** Payment status stored on the order after this verification. */
  orderPaymentStatus: string;
  /** Fulfillment status stored on the order. */
  orderStatus: string;
  /** Products purchased - the client removes exactly these from the cart. */
  items: Array<{ productId: string; quantity: number }>;
}

/** Extracts the PaymentIntent id from a checkout session. */
const paymentIntentIdOf = (
  session: Stripe.Checkout.Session,
): string | null => {
  const intent = session.payment_intent;
  if (!intent) return null;
  return typeof intent === "string" ? intent : intent.id;
};

/**
 * Applies a confirmed Stripe payment to the database exactly once.
 * Both the webhook and the success-page verification call this, so
 * duplicate confirmations are harmless.
 */
const finalizePaidSession = async (
  session: Stripe.Checkout.Session,
  orderId: ObjectId,
): Promise<void> => {
  await markOrderPaid(orderId, session.id);

  const now = new Date();
  await getPaymentsCollection().updateOne(
    { orderId, paymentMethod: "stripe" },
    {
      $set: {
        status: "paid",
        sessionId: session.id,
        paymentIntent: paymentIntentIdOf(session),
        paymentDate: now,
        ...(session.amount_total
          ? { amount: session.amount_total / 100 }
          : {}),
        updatedAt: now,
      },
      $setOnInsert: {
        createdAt: now,
        currency: session.currency ?? "usd",
        userId: session.metadata?.userId ?? null,
        paymentMethod: "stripe",
      },
    },
    { upsert: true },
  );
};

/**
 * POST /api/v1/payment/verify
 *
 * The success page never trusts its own redirect: it asks the backend,
 * which retrieves the session straight from Stripe and only reports
 * `verified: true` when Stripe says the money was captured.
 */
export const verifyCheckoutSession = async (
  sessionIdInput: unknown,
  customerId?: string,
): Promise<PaymentVerificationResult> => {
  if (!isSessionId(sessionIdInput)) {
    throw new PaymentError("A valid Stripe session id is required.");
  }

  const stripe = getStripe();
  let session: Stripe.Checkout.Session;
  try {
    session = await stripe.checkout.sessions.retrieve(sessionIdInput, {
      expand: ["payment_intent"],
    });
  } catch {
    throw new PaymentError("Stripe checkout session not found.", 404);
  }

  const orderIdHex = session.metadata?.orderId ?? session.client_reference_id;
  if (!orderIdHex || !ObjectId.isValid(orderIdHex)) {
    throw new PaymentError(
      "This checkout session is not linked to a GreenBasket order.",
      400,
    );
  }
  const orderId = new ObjectId(orderIdHex);
  const existingOrder = await getOrderById(orderIdHex);
  if (
    customerId &&
    (!existingOrder.userId || existingOrder.userId !== customerId)
  ) {
    throw new PaymentError("Order not found.", 404);
  }

  let status: PaymentVerificationResult["status"] = "pending";
  let message = "Payment is still being processed.";

  if (session.payment_status === "paid") {
    await finalizePaidSession(session, orderId);
    status = "paid";
    message = "Payment confirmed by Stripe.";
  } else if (session.status === "expired") {
    await markOrderPaymentOutcome(orderId, "cancelled");
    await markPaymentOutcome(orderId, "cancelled");
    await releaseOrderStock(orderId);
    status = "cancelled";
    message = "The checkout session expired before payment completed.";
  } else if (session.status === "complete") {
    // Complete but not paid: an asynchronous method (e.g. bank transfer)
    // that has not settled yet - the order stays unpaid.
    status = "pending";
    message = "Payment received but not yet confirmed by Stripe.";
  }

  // Re-read the order so the response reflects the stored state.
  const refreshed = await getOrderById(orderIdHex);
  const payment = await getPaymentsCollection().findOne(
    { orderId, paymentMethod: "stripe" },
    { sort: { updatedAt: -1 } },
  );

  return {
    verified: status === "paid",
    status,
    message,
    orderId: orderIdHex,
    paymentId: payment?._id?.toHexString() ?? null,
    transactionId: payment?.paymentIntent ?? paymentIntentIdOf(session),
    amount: refreshed.totalAmount,
    currency: refreshed.currency,
    orderPaymentStatus: refreshed.paymentStatus,
    orderStatus: refreshed.status,
    items: refreshed.items.map((item) => ({
      productId: item.productId.toHexString(),
      quantity: item.quantity,
    })),
  };
};

/** Records a non-paid outcome on the payment row (idempotent). */
const markPaymentOutcome = async (
  orderId: ObjectId,
  status: Extract<PaymentStatus, "failed" | "cancelled">,
): Promise<void> => {
  await getPaymentsCollection().updateOne(
    { orderId, paymentMethod: "stripe", status: { $ne: "paid" } },
    { $set: { status, updatedAt: new Date() } },
  );
};

/**
 * POST /api/v1/payment/webhook
 *
 * Authoritative payment confirmation. Stripe signs every payload; the
 * signature is verified against STRIPE_WEBHOOK_SECRET before anything
 * is trusted. Safe to receive the same event more than once.
 */
export const handleStripeWebhook = async (
  rawBody: Buffer,
  signature: string,
): Promise<{ received: boolean; handled: string | null }> => {
  const stripe = getStripe();

  const secret = getWebhookSecret();
  if (!secret) {
    // Answered with 503 (see PaymentError.statusCode) so the dashboard
    // shows exactly what is missing instead of a generic failure.
    throw new PaymentError(
      "Stripe webhook is not configured. Set STRIPE_WEBHOOK_SECRET in the server .env file " +
        "(locally: `stripe listen --forward-to localhost:8000/api/v1/payment/webhook`).",
      503,
    );
  }

  let event: Stripe.Event;
  try {
    // Async signature verification - the current Stripe recommendation
    // for frameworks that read the body asynchronously.
    event = await stripe.webhooks.constructEventAsync(
      rawBody,
      signature,
      secret,
    );
  } catch {
    throw new PaymentError("Invalid Stripe webhook signature.", 400);
  }

  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object as Stripe.Checkout.Session;
      if (session.payment_status === "paid") {
        const orderIdHex = session.metadata?.orderId ?? session.client_reference_id;
        if (orderIdHex && ObjectId.isValid(orderIdHex)) {
          await finalizePaidSession(session, new ObjectId(orderIdHex));
        }
      }
      return { received: true, handled: event.type };
    }
    // Asynchronous methods (e.g. bank transfer) settle after
    // `checkout.session.completed` - confirm the order when they do.
    case "checkout.session.async_payment_succeeded": {
      const session = event.data.object as Stripe.Checkout.Session;
      const orderIdHex = session.metadata?.orderId ?? session.client_reference_id;
      if (orderIdHex && ObjectId.isValid(orderIdHex)) {
        await finalizePaidSession(session, new ObjectId(orderIdHex));
      }
      return { received: true, handled: event.type };
    }
    case "checkout.session.async_payment_failed": {
      const session = event.data.object as Stripe.Checkout.Session;
      const orderIdHex = session.metadata?.orderId ?? session.client_reference_id;
      if (orderIdHex && ObjectId.isValid(orderIdHex)) {
        const orderId = new ObjectId(orderIdHex);
        await markOrderPaymentOutcome(orderId, "failed");
        await markPaymentOutcome(orderId, "failed");
      }
      return { received: true, handled: event.type };
    }
    case "checkout.session.expired": {
      const session = event.data.object as Stripe.Checkout.Session;
      const orderIdHex = session.metadata?.orderId ?? session.client_reference_id;
      if (orderIdHex && ObjectId.isValid(orderIdHex)) {
        const orderId = new ObjectId(orderIdHex);
        await markOrderPaymentOutcome(orderId, "cancelled");
        await markPaymentOutcome(orderId, "cancelled");
        await releaseOrderStock(orderId);
      }
      return { received: true, handled: event.type };
    }
    default:
      // Events we do not act on must still return 200 so Stripe stops retrying.
      return { received: true, handled: null };
  }
};

/**
 * One row of the admin Transactions table. Payments are only written for
 * Stripe checkouts, so this is the money trail of the marketplace.
 */
export interface PaymentListItem {
  id: string;
  orderId: string;
  amount: number;
  currency: string;
  status: PaymentStatus;
  method: "stripe" | "cod";
  /** Stripe PaymentIntent id - shown as the public transaction id. */
  transactionId: string | null;
  createdAt: string;
}

/**
 * GET /api/v1/payment
 *
 * Newest-first list of payment records for the admin Transactions page.
 */
export const listPayments = async (): Promise<PaymentListItem[]> => {
  const payments = await getPaymentsCollection()
    .find({})
    .sort({ createdAt: -1 })
    .limit(200)
    .toArray();

  return payments.map((payment) => ({
    id:
      payment.paymentIntent ??
      payment.sessionId ??
      payment._id?.toHexString() ??
      "",
    orderId: payment.orderId.toHexString(),
    amount: payment.amount,
    currency: payment.currency,
    status: payment.status,
    method: payment.paymentMethod,
    transactionId: payment.paymentIntent ?? null,
    createdAt: (payment.paymentDate ?? payment.createdAt).toISOString(),
  }));
};

/** Re-exported so controllers can normalise orders-module errors. */
export { OrderError };
