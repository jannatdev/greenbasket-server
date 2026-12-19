import ordersRoute from "./orders.route.js";

export { ensureOrderIndexes, getOrdersCollection } from "./orders.model.js";
export type {
  OrderDocument,
  OrderItem,
  OrderPaymentMethod,
  OrderPaymentStatus,
  OrderStatus,
} from "./orders.model.js";
export {
  OrderError,
  DELIVERY_CHARGE,
  FREE_DELIVERY_THRESHOLD,
  attachStripeSession,
  computeTotals,
  createOrder,
  getOrderById,
  markOrderPaid,
  markOrderPaymentOutcome,
  recalculateOrder,
  updateOrderPricing,
} from "./orders.service.js";
export type { PricingTotals } from "./orders.service.js";

/**
 * Orders feature module - the single entry point mounted by
 * `src/route/index.ts` at `/api/v1/orders`
 * (POST to place an order, GET /:id to read one).
 */
export default ordersRoute;
