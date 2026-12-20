import type { Request, Response } from "express";

import { OrderError } from "../orders/orders.service.js";
import {
  PaymentError,
  createCheckoutSession,
  handleStripeWebhook,
  listPayments,
  verifyCheckoutSession,
} from "./payment.service.js";

/** Responds with a consistent JSON error payload. */
const sendError = (res: Response, error: unknown): void => {
  const statusCode =
    error instanceof PaymentError || error instanceof OrderError
      ? error.statusCode
      : 500;
  const message =
    error instanceof Error ? error.message : "Something went wrong.";
  res.status(statusCode).json({ success: false, message });
};

/**
 * POST /api/v1/payment/create-checkout-session
 * Body: { orderId } -> { data: { sessionId, checkoutUrl } }
 */
export const createCheckoutSessionHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const orderId = (req.body as { orderId?: unknown } | undefined)?.orderId;
    const { sessionId, checkoutUrl } = await createCheckoutSession(
      orderId,
      req.auth!.id,
    );
    res.status(201).json({
      success: true,
      message: "Checkout session created successfully",
      data: { sessionId, checkoutUrl },
    });
  } catch (error) {
    sendError(res, error);
  }
};

/**
 * POST /api/v1/payment/verify
 * Body: { sessionId } -> server-side Stripe confirmation of the payment.
 */
export const verifyPaymentHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const sessionId = (req.body as { sessionId?: unknown } | undefined)
      ?.sessionId;
    const data = await verifyCheckoutSession(sessionId, req.auth!.id);
    res.status(200).json({
      success: true,
      message: data.message,
      data,
    });
  } catch (error) {
    sendError(res, error);
  }
};

/**
 * GET /api/v1/payment
 * Newest-first payment records (admin Transactions page).
 */
export const listPaymentsHandler = async (
  _req: Request,
  res: Response,
): Promise<void> => {
  try {
    const payments = await listPayments();
    res.status(200).json({ success: true, data: payments });
  } catch (error) {
    sendError(res, error);
  }
};

/**
 * POST /api/v1/payment/webhook
 *
 * Mounted with `express.raw()` in `src/app.ts` (before the JSON parser)
 * because Stripe verifies the signature over the exact raw bytes.
 */
export const stripeWebhookHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const signature = req.headers["stripe-signature"];
    if (typeof signature !== "string") {
      res.status(400).json({
        success: false,
        message: "Missing Stripe-Signature header.",
      });
      return;
    }

    const rawBody = Buffer.isBuffer(req.body)
      ? req.body
      : Buffer.from(typeof req.body === "string" ? req.body : "");

    const result = await handleStripeWebhook(rawBody, signature);
    res.status(200).json({ success: true, ...result });
  } catch (error) {
    sendError(res, error);
  }
};
