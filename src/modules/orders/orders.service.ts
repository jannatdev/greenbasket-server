import { ObjectId, type Filter } from "mongodb";

import {
  ORDER_STATUS_TRANSITIONS,
  getOrdersCollection,
  type OrderDocument,
  type OrderItem,
  type OrderPaymentMethod,
  type OrderStatus,
} from "./orders.model.js";
import { getProductsCollection, type ProductDocument } from "../products/products.model.js";

/** Error carrying the HTTP status the controller should respond with. */
export class OrderError extends Error {
  constructor(
    message: string,
    public readonly statusCode = 400,
  ) {
    super(message);
    this.name = "OrderError";
  }
}

/*
 * Pricing rules - MUST stay in sync with `lib/checkout-pricing.ts` in the
 * client, which renders the same preview numbers on the checkout page.
 * The server values are authoritative: the final payable amount is always
 * calculated here from product prices stored in MongoDB, never from
 * frontend data.
 */
/** Flat delivery fee in USD. */
export const DELIVERY_CHARGE = 5;
/** Orders whose goods total reaches this value get free delivery. */
export const FREE_DELIVERY_THRESHOLD = 50;

/** Money is handled in integer cents to avoid floating point drift. */
const toCents = (value: number): number => Math.round(value * 100);
const toDollars = (cents: number): number => cents / 100;

export interface PricingTotals {
  subtotal: number;
  discount: number;
  deliveryCharge: number;
  totalAmount: number;
}

/**
 * Computes the payable totals for a set of priced items.
 * `subtotal` uses regular prices, `discount` is the sum of reductions,
 * delivery is free once the goods total reaches the threshold.
 */
export const computeTotals = (
  items: Array<Pick<OrderItem, "price" | "discountPrice" | "quantity">>,
): PricingTotals => {
  let subtotalCents = 0;
  let payableCents = 0;

  for (const item of items) {
    const regularCents = toCents(item.price) * item.quantity;
    const effectiveCents =
      toCents(item.discountPrice ?? item.price) * item.quantity;
    subtotalCents += regularCents;
    payableCents += effectiveCents;
  }

  const discountCents = subtotalCents - payableCents;
  const deliveryCents =
    payableCents >= FREE_DELIVERY_THRESHOLD * 100 ? 0 : DELIVERY_CHARGE * 100;

  return {
    subtotal: toDollars(subtotalCents),
    discount: toDollars(discountCents),
    deliveryCharge: toDollars(deliveryCents),
    totalAmount: toDollars(payableCents + deliveryCents),
  };
};

/** Raw checkout payload accepted by POST /api/v1/orders. */
interface CreateOrderInput {
  userId?: string;
  customer: {
    name?: unknown;
    phone?: unknown;
    address?: unknown;
    notes?: unknown;
  };
  items?: unknown;
  paymentMethod?: unknown;
}

interface ValidatedOrder {
  userId: string | null;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  customerNotes: string;
  requestedItems: Array<{ productId: ObjectId; quantity: number }>;
  paymentMethod: OrderPaymentMethod;
}

/** Validates the request body (never trusts prices - they are not sent). */
const validate = (body: unknown): ValidatedOrder => {
  const input = (
    typeof body === "object" && body !== null ? body : {}
  ) as CreateOrderInput;
  const errors: string[] = [];

  const customer =
    typeof input.customer === "object" && input.customer !== null
      ? input.customer
      : {};

  const customerName = typeof customer.name === "string" ? customer.name.trim() : "";
  if (!customerName) {
    errors.push("Customer name is required.");
  } else if (customerName.length < 2) {
    errors.push("Customer name must be at least 2 characters.");
  } else if (customerName.length > 120) {
    errors.push("Customer name must be 120 characters or fewer.");
  }

  const customerPhone =
    typeof customer.phone === "string" ? customer.phone.trim() : "";
  if (!customerPhone) {
    errors.push("Contact number is required.");
  } else if (!/^[+\d][\d\s()-]{6,24}$/.test(customerPhone)) {
    errors.push("Enter a valid contact number.");
  }

  const customerAddress =
    typeof customer.address === "string" ? customer.address.trim() : "";
  if (!customerAddress) {
    errors.push("Delivery address is required.");
  } else if (customerAddress.length < 5) {
    errors.push("Delivery address must be at least 5 characters.");
  } else if (customerAddress.length > 500) {
    errors.push("Delivery address must be 500 characters or fewer.");
  }

  const customerNotes =
    typeof customer.notes === "string" ? customer.notes.trim() : "";
  if (customerNotes.length > 300) {
    errors.push("Delivery notes must be 300 characters or fewer.");
  }

  const paymentMethod = input.paymentMethod;
  if (paymentMethod !== "cod" && paymentMethod !== "stripe") {
    errors.push("Please choose a valid payment method.");
  }

  // The frontend only sends product ids and quantities - prices always
  // come from MongoDB (see computeTotals / buildOrderItems).
  const rawItems = Array.isArray(input.items) ? input.items : [];
  const merged = new Map<string, { productId: ObjectId; quantity: number }>();
  for (const raw of rawItems) {
    const entry = (
      typeof raw === "object" && raw !== null ? raw : {}
    ) as { productId?: unknown; quantity?: unknown };
    const productId = typeof entry.productId === "string" ? entry.productId : "";
    const quantity = Number(entry.quantity);

    if (!ObjectId.isValid(productId)) {
      errors.push("One of the cart items is invalid.");
      continue;
    }
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 999) {
      errors.push("Every cart item needs a quantity between 1 and 999.");
      continue;
    }

    const key = new ObjectId(productId).toHexString();
    const existing = merged.get(key);
    if (existing) {
      existing.quantity += quantity;
    } else {
      merged.set(key, { productId: new ObjectId(productId), quantity });
    }
  }
  if (merged.size === 0) {
    errors.push("Your cart is empty.");
  }

  let userId: string | null = null;
  if (typeof input.userId === "string" && input.userId.trim()) {
    if (ObjectId.isValid(input.userId.trim())) {
      userId = input.userId.trim();
    } else {
      errors.push("Invalid user session.");
    }
  }

  if (errors.length > 0) throw new OrderError(errors.join(" "));

  return {
    userId,
    customerName,
    customerPhone,
    customerAddress,
    customerNotes,
    requestedItems: [...merged.values()],
    paymentMethod: paymentMethod as OrderPaymentMethod,
  };
};

/**
 * Loads every requested product from MongoDB and builds the server-side
 * item snapshots plus the payable totals. Throws when a product is
 * missing, unavailable or out of stock.
 *
 * This is the single source of truth for order amounts: the frontend
 * never sends prices.
 */
export const buildOrderItems = async (
  requested: Array<{ productId: ObjectId; quantity: number }>,
): Promise<{ items: OrderItem[]; totals: PricingTotals }> => {
  const products = await getProductsCollection()
    .find({ _id: { $in: requested.map((entry) => entry.productId) } })
    .toArray();

  // Keyed by hex string: two ObjectId instances holding the same value are
  // still different Map keys, so a reference lookup would always miss.
  const byId = new Map<string, ProductDocument & { _id: ObjectId }>();
  for (const product of products) {
    if (product._id) {
      byId.set(product._id.toHexString(), product as ProductDocument & { _id: ObjectId });
    }
  }
  const items: OrderItem[] = [];

  for (const entry of requested) {
    const product = byId.get(entry.productId.toHexString());
    if (!product) {
      throw new OrderError("One of the products in your cart no longer exists.", 404);
    }
    if (!product.isAvailable) {
      throw new OrderError(`"${product.name}" is no longer available.`);
    }
    if (product.stock < entry.quantity) {
      throw new OrderError(
        `Only ${product.stock} unit(s) of "${product.name}" are in stock.`,
      );
    }

    const effectivePrice = product.discountPrice ?? product.price;
    const item: OrderItem = {
      productId: product._id,
      storeId: product.storeId ?? null,
      name: product.name,
      image: product.image,
      unit: product.unit,
      price: product.price,
      quantity: entry.quantity,
      subtotal: Number((effectivePrice * entry.quantity).toFixed(2)),
    };
    if (product.discountPrice !== undefined) {
      item.discountPrice = product.discountPrice;
    }
    items.push(item);
  }

  return { items, totals: computeTotals(items) };
};

/**
 * Creates an order in MongoDB with `paymentStatus: "unpaid"`.
 * Used by POST /api/v1/orders - the only place order totals are produced.
 */
export const createOrder = async (body: unknown): Promise<OrderDocument> => {
  const data = validate(body);
  const { items, totals } = await buildOrderItems(data.requestedItems);

  const now = new Date();

  // One store per order when every item came from the same store —
  // lets the manager query orders with a single indexed field.
  const storeKeys = [
    ...new Set(
      items
        .map((item) => item.storeId)
        .filter((id): id is ObjectId => Boolean(id))
        .map((id) => id.toHexString()),
    ),
  ];

  const document: OrderDocument = {
    userId: data.userId,
    customerName: data.customerName,
    customerPhone: data.customerPhone,
    customerAddress: data.customerAddress,
    items,
    ...(storeKeys.length === 1 ? { storeId: new ObjectId(storeKeys[0]) } : {}),
    ...totals,
    currency: "usd",
    paymentMethod: data.paymentMethod,
    paymentStatus: "unpaid",
    status: "pending",
    stripeSessionId: null,
    paidAt: null,
    createdAt: now,
    updatedAt: now,
  };
  if (data.customerNotes) document.customerNotes = data.customerNotes;

  const result = await getOrdersCollection().insertOne(document);
  return { ...document, _id: result.insertedId };
};

/** Fetches one order by id. Throws 404 when it does not exist. */
export const getOrderById = async (id: string): Promise<OrderDocument> => {
  if (!ObjectId.isValid(id)) {
    throw new OrderError("Invalid order id.", 400);
  }

  const order = await getOrdersCollection().findOne({
    _id: new ObjectId(id),
  });
  if (!order) throw new OrderError("Order not found.", 404);
  return order;
};

/**
 * Re-reads the order's products and recomputes the payable amount from
 * current database prices. Used before creating a Stripe session so the
 * charged amount is always backend-calculated, even if a price changed
 * after the order was placed.
 */
export const recalculateOrder = async (
  order: OrderDocument,
): Promise<{ items: OrderItem[]; totals: PricingTotals }> =>
  buildOrderItems(
    order.items.map((item) => ({
      productId: item.productId,
      quantity: item.quantity,
    })),
  );

/** Persists freshly recalculated items/totals when the amount changed. */
export const updateOrderPricing = async (
  orderId: ObjectId,
  items: OrderItem[],
  totals: PricingTotals,
): Promise<void> => {
  await getOrdersCollection().updateOne(
    { _id: orderId },
    { $set: { items, ...totals, updatedAt: new Date() } },
  );
};

/** Stores the Stripe Checkout Session id on the order. */
export const attachStripeSession = async (
  orderId: ObjectId,
  sessionId: string,
): Promise<void> => {
  await getOrdersCollection().updateOne(
    { _id: orderId },
    { $set: { stripeSessionId: sessionId, updatedAt: new Date() } },
  );
};

/**
 * Marks an order as paid. Idempotent: an order that is already paid is
 * never rewritten, so webhook + success-page verification can both run.
 * Returns true when this call performed the transition.
 */
export const markOrderPaid = async (
  orderId: ObjectId,
  stripeSessionId?: string | null,
): Promise<boolean> => {
  const now = new Date();
  const result = await getOrdersCollection().updateOne(
    { _id: orderId, paymentStatus: { $ne: "paid" } },
    {
      $set: {
        paymentStatus: "paid",
        paidAt: now,
        updatedAt: now,
        ...(stripeSessionId ? { stripeSessionId } : {}),
      },
    },
  );
  return result.modifiedCount > 0;
};

/** Keeps the order `unpaid` while a failed/cancelled payment is recorded. */
export const markOrderPaymentOutcome = async (
  orderId: ObjectId,
  status: "failed" | "cancelled",
): Promise<void> => {
  // Never downgrade an order that was already confirmed as paid.
  await getOrdersCollection().updateOne(
    { _id: orderId, paymentStatus: { $ne: "paid" } },
    { $set: { paymentStatus: status, updatedAt: new Date() } },
  );
};

/**
 * Human-readable order number shown in the dashboard: the last 8 hex
 * characters of the MongoDB id (stable for legacy and new orders, no
 * extra schema field required).
 */
export const orderNumber = (order: OrderDocument): string =>
  `GB-${order._id ? order._id.toHexString().slice(-8).toUpperCase() : "????????"}`;

/** An order as returned by the API, with its display order number. */
export interface OrderView extends OrderDocument {
  orderNumber: string;
}

const toView = (order: OrderDocument): OrderView => ({
  ...order,
  orderNumber: orderNumber(order),
});

export interface StoreOrderFilters {
  /** Free-text match against the customer's name or phone. */
  search?: string;
  /** Optional fulfillment status filter. */
  status?: OrderStatus;
}

/**
 * Lists a store's orders, newest first. Matches either the top-level
 * `storeId` or the per-item `items.storeId` snapshot, so legacy orders
 * that were only linked per item still show up.
 * Used by GET /api/v1/orders/store/me.
 */
export const getStoreOrders = async (
  storeId: ObjectId,
  filters: StoreOrderFilters = {},
): Promise<OrderView[]> => {
  const query: Filter<OrderDocument> = {
    $or: [{ storeId }, { "items.storeId": storeId }],
  };

  if (filters.status) query.status = filters.status;
  if (filters.search) {
    // Escape regex metacharacters so user input is matched literally.
    const escaped = filters.search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    query.$and = [
      {
        $or: [
          { customerName: { $regex: escaped, $options: "i" } },
          { customerPhone: { $regex: escaped, $options: "i" } },
        ],
      },
    ];
  }

  const orders = await getOrdersCollection()
    .find(query)
    .sort({ createdAt: -1 })
    .toArray();

  return orders.map(toView);
};

/**
 * Moves an order to a new fulfillment status after validating the
 * transition. Only `status` and `updatedAt` are written — the payment
 * status is owned exclusively by the payment flow and never touched.
 * Throws 404 when the order is not in the manager's store.
 * Used by PATCH /api/v1/orders/:id/status.
 */
export const updateOrderStatus = async (
  orderId: string,
  nextStatus: unknown,
  storeId: ObjectId,
): Promise<OrderView> => {
  if (!ObjectId.isValid(orderId)) {
    throw new OrderError("Invalid order id.", 400);
  }
  if (typeof nextStatus !== "string" || !(nextStatus in ORDER_STATUS_TRANSITIONS)) {
    throw new OrderError(
      `Please choose a valid order status (${Object.keys(ORDER_STATUS_TRANSITIONS).join(", ")}).`,
    );
  }

  const _id = new ObjectId(orderId);
  const order = await getOrdersCollection().findOne({ _id });
  if (!order) throw new OrderError("Order not found.", 404);

  const belongsToStore =
    order.storeId?.equals(storeId) === true ||
    order.items.some((item) => item.storeId?.equals(storeId) === true);
  if (!belongsToStore) {
    // 404 (not 403) so one manager cannot probe other stores' order ids.
    throw new OrderError("Order not found.", 404);
  }

  const status = nextStatus as OrderStatus;
  const current = order.status ?? "pending";

  // Re-selecting the current status is a no-op, not an error.
  if (status === current) return toView(order);

  const allowed = ORDER_STATUS_TRANSITIONS[current] ?? [];
  if (!allowed.includes(status)) {
    throw new OrderError(
      `An order cannot move from "${current}" to "${status}".`,
    );
  }

  await getOrdersCollection().updateOne(
    { _id },
    { $set: { status, updatedAt: new Date() } },
  );

  return toView({ ...order, status, updatedAt: new Date() });
};
