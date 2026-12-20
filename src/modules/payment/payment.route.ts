import { Router } from "express";

import {
  createCheckoutSessionHandler,
  listPaymentsHandler,
  verifyPaymentHandler,
} from "./payment.controller.js";

const router = Router();

/**
 * GET /api/v1/payment
 * Payment records for the admin Transactions page (newest first).
 */
router.get("/", listPaymentsHandler);

/**
 * POST /api/v1/payment/create-checkout-session
 * Body: { orderId } -> creates the Stripe Checkout Session for that order.
 */
router.post("/create-checkout-session", createCheckoutSessionHandler);

/**
 * POST /api/v1/payment/verify
 * Body: { sessionId } -> confirms the payment against Stripe.
 * (The webhook at POST /api/v1/payment/webhook is registered in app.ts
 * so it can read the raw request body.)
 */
router.post("/verify", verifyPaymentHandler);

export default router;
