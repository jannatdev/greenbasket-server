import paymentRoute from "./payment.route.js";

export { ensurePaymentIndexes, getPaymentsCollection } from "./payment.model.js";
export type { IPayment, PaymentStatus } from "./payment.model.js";
export {
  PaymentError,
  createCheckoutSession,
  handleStripeWebhook,
  verifyCheckoutSession,
} from "./payment.service.js";
export type {
  CheckoutSessionResult,
  PaymentVerificationResult,
} from "./payment.service.js";
export {
  createCheckoutSessionHandler,
  listPaymentsHandler,
  stripeWebhookHandler,
  verifyPaymentHandler,
} from "./payment.controller.js";

/**
 * Payment feature module - the single entry point mounted by
 * `src/route/index.ts` at `/api/v1/payment`
 * (create-checkout-session + verify; the raw-body webhook is mounted
 * separately in `src/app.ts`).
 */
export default paymentRoute;
