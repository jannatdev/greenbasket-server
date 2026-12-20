import { ObjectId } from "mongodb";

import { computeTotals } from "../orders/orders.service.js";
import {
  getProductsCollection,
  type ProductDocument,
} from "../products/products.model.js";
import { getStoresCollection } from "../stores/stores.model.js";
import {
  getCartsCollection,
  type CartDocument,
  type CartItemDocument,
} from "./carts.model.js";

/** Error carrying the HTTP status the controller should respond with. */
export class CartError extends Error {
  constructor(
    message: string,
    public readonly statusCode = 400,
  ) {
    super(message);
    this.name = "CartError";
  }
}

/** Safety caps — mirror the limits enforced by the orders module. */
const MAX_CART_ITEMS = 100;
const MAX_QUANTITY = 999;

/** One cart line as returned by the API (enriched with product data). */
export interface CartItemView {
  productId: string;
  name: string;
  image: string;
  unit: string;
  /** Regular (undiscounted) unit price from the products collection. */
  price: number;
  /** Discounted unit price when the product currently has one. */
  discountPrice?: number;
  quantity: number;
  /** Effective unit price * quantity. */
  subtotal: number;
  /** Remaining stock — the UI must never sell more than this. */
  stock: number;
  isAvailable: boolean;
  storeId: string | null;
  storeName: string | null;
}

/** The customer's cart with server-calculated totals. */
export interface CartView {
  items: CartItemView[];
  /** Sum of every item quantity (not the number of distinct lines). */
  totalCount: number;
  subtotal: number;
  discount: number;
  deliveryCharge: number;
  totalAmount: number;
}

/** An empty cart still reports zeroed totals (no delivery fee). */
const emptyCartView = (): CartView => ({
  items: [],
  totalCount: 0,
  subtotal: 0,
  discount: 0,
  deliveryCharge: 0,
  totalAmount: 0,
});

interface RequestedItem {
  productId: ObjectId;
  quantity: number;
}

/**
 * Validates raw item input. Quantities must be integers between 1 and
 * 999; duplicate product ids are merged by summing (the client may
 * send the same product twice after a merge).
 */
const parseRequestedItems = (raw: unknown): RequestedItem[] => {
  if (!Array.isArray(raw)) {
    throw new CartError("Cart items are missing.");
  }
  if (raw.length > MAX_CART_ITEMS) {
    throw new CartError(`A cart can hold at most ${MAX_CART_ITEMS} products.`);
  }

  const merged = new Map<string, RequestedItem>();
  for (const entry of raw) {
    const item = (
      typeof entry === "object" && entry !== null ? entry : {}
    ) as { productId?: unknown; quantity?: unknown };
    const productId = typeof item.productId === "string" ? item.productId : "";
    const quantity = Number(item.quantity);

    if (!ObjectId.isValid(productId)) {
      throw new CartError("One of the cart items is invalid.");
    }
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
      throw new CartError(
        "Every cart item needs a quantity between 1 and 999.",
      );
    }

    const key = new ObjectId(productId).toHexString();
    const existing = merged.get(key);
    if (existing) {
      existing.quantity += quantity;
    } else {
      merged.set(key, { productId: new ObjectId(productId), quantity });
    }
  }
  return [...merged.values()];
};

/** Loads one product or throws a customer-friendly error. */
const requireProduct = async (productId: ObjectId): Promise<ProductDocument & { _id: ObjectId }> => {
  const product = await getProductsCollection().findOne({ _id: productId });
  if (!product) {
    throw new CartError("One of the products in your cart no longer exists.", 404);
  }
  return product as ProductDocument & { _id: ObjectId };
};

/**
 * Loads the product documents behind a cart and joins store names, so
 * the cart page can show the store and the current stock without
 * extra requests. Products that no longer exist are dropped.
 */
const enrichItems = async (
  items: CartItemDocument[],
): Promise<CartItemView[]> => {
  if (items.length === 0) return [];

  const products = await getProductsCollection()
    .find({ _id: { $in: items.map((item) => item.productId) } })
    .toArray();

  const byId = new Map<string, ProductDocument & { _id: ObjectId }>();
  for (const product of products) {
    if (product._id) {
      byId.set(product._id.toHexString(), product as ProductDocument & { _id: ObjectId });
    }
  }

  const storeIds = [
    ...new Set(
      products
        .map((product) => product.storeId)
        .filter((id): id is ObjectId => Boolean(id))
        .map((id) => id.toHexString()),
    ),
  ];
  const storeNames = new Map<string, string>();
  if (storeIds.length > 0) {
    const stores = await getStoresCollection()
      .find({ _id: { $in: storeIds.map((id) => new ObjectId(id)) } })
      .project<{ _id: ObjectId; storeName: string }>({ storeName: 1 })
      .toArray();
    for (const store of stores) {
      storeNames.set(store._id.toHexString(), store.storeName);
    }
  }

  const views: CartItemView[] = [];
  for (const item of items) {
    const product = byId.get(item.productId.toHexString());
    if (!product) continue; // product deleted — the line disappears

    const effectivePrice = product.discountPrice ?? product.price;
    const view: CartItemView = {
      productId: product._id.toHexString(),
      name: product.name,
      image: product.image,
      unit: product.unit,
      price: product.price,
      quantity: item.quantity,
      subtotal: Number((effectivePrice * item.quantity).toFixed(2)),
      stock: product.stock,
      isAvailable: product.isAvailable,
      storeId: product.storeId ? product.storeId.toHexString() : null,
      storeName: product.storeId
        ? (storeNames.get(product.storeId.toHexString()) ?? null)
        : null,
    };
    if (product.discountPrice !== undefined) {
      view.discountPrice = product.discountPrice;
    }
    views.push(view);
  }
  return views;
};

/** Builds the full cart view (product join + server-side totals). */
export const buildCartView = async (
  items: CartItemDocument[],
): Promise<CartView> => {
  const views = await enrichItems(items);
  if (views.length === 0) return emptyCartView();

  const totals = computeTotals(views);
  return {
    items: views,
    totalCount: views.reduce((total, item) => total + item.quantity, 0),
    ...totals,
  };
};

/** Reads the raw stored cart for a customer (empty when none exists). */
const readCartItems = async (userId: string): Promise<CartItemDocument[]> => {
  const cart = await getCartsCollection().findOne({ userId });
  return cart?.items ?? [];
};

/**
 * Persists the full item list for a customer. Creates the cart on
 * first write; an empty list on a cart that does not exist is a no-op
 * (never creates empty documents).
 */
const writeCartItems = async (
  userId: string,
  items: CartItemDocument[],
): Promise<void> => {
  const collection = getCartsCollection();
  const existing = await collection.findOne({ userId });
  const now = new Date();

  if (!existing) {
    if (items.length === 0) return;
    await collection.insertOne({ userId, items, createdAt: now, updatedAt: now });
    return;
  }
  await collection.updateOne(
    { userId },
    { $set: { items, updatedAt: now } },
  );
};

/** GET /api/v1/carts — the signed-in customer's cart. */
export const getCart = async (userId: string): Promise<CartView> =>
  buildCartView(await readCartItems(userId));

/**
 * POST /api/v1/carts/items — adds a product (or increments its
 * quantity). Rejects when the product is missing, unavailable or the
 * resulting quantity exceeds the current stock.
 */
export const addItemToCart = async (
  userId: string,
  productIdInput: unknown,
  quantityInput: unknown,
): Promise<CartView> => {
  const productId =
    typeof productIdInput === "string" && ObjectId.isValid(productIdInput)
      ? new ObjectId(productIdInput)
      : null;
  if (!productId) throw new CartError("A valid product id is required.");

  const quantity = Number(quantityInput);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
    throw new CartError("Quantity must be between 1 and 999.");
  }

  const product = await requireProduct(productId);
  if (!product.isAvailable) {
    throw new CartError(`"${product.name}" is no longer available.`);
  }

  const items = await readCartItems(userId);
  const key = productId.toHexString();
  const existing = items.find((item) => item.productId.toHexString() === key);
  const nextQuantity = (existing?.quantity ?? 0) + quantity;
  if (nextQuantity > product.stock) {
    throw new CartError(
      `Only ${product.stock} unit(s) of "${product.name}" are in stock.`,
    );
  }

  const next: CartItemDocument[] = existing
    ? items.map((item) =>
        item.productId.toHexString() === key
          ? { productId, quantity: nextQuantity }
          : item,
      )
    : [...items, { productId, quantity: nextQuantity }];

  if (next.length > MAX_CART_ITEMS) {
    throw new CartError(`A cart can hold at most ${MAX_CART_ITEMS} products.`);
  }

  await writeCartItems(userId, next);
  return buildCartView(next);
};

/**
 * PATCH /api/v1/carts/items/:productId — sets an item's quantity
 * (minimum 1, never above the current stock).
 */
export const updateCartItemQuantity = async (
  userId: string,
  productIdInput: unknown,
  quantityInput: unknown,
): Promise<CartView> => {
  const productId =
    typeof productIdInput === "string" && ObjectId.isValid(productIdInput)
      ? new ObjectId(productIdInput)
      : null;
  if (!productId) throw new CartError("A valid product id is required.");

  const quantity = Number(quantityInput);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
    throw new CartError("Quantity must be between 1 and 999.");
  }

  const product = await requireProduct(productId);
  if (!product.isAvailable) {
    throw new CartError(`"${product.name}" is no longer available.`);
  }
  if (quantity > product.stock) {
    throw new CartError(
      `Only ${product.stock} unit(s) of "${product.name}" are in stock.`,
    );
  }

  const items = await readCartItems(userId);
  const key = productId.toHexString();
  if (!items.some((item) => item.productId.toHexString() === key)) {
    throw new CartError("This product is not in your cart.", 404);
  }

  const next = items.map((item) =>
    item.productId.toHexString() === key ? { productId, quantity } : item,
  );
  await writeCartItems(userId, next);
  return buildCartView(next);
};

/**
 * DELETE /api/v1/carts/items/:productId — removes one line. Removing a
 * product that is already gone is a no-op, never an error.
 */
export const removeCartItem = async (
  userId: string,
  productIdInput: unknown,
): Promise<CartView> => {
  const productId =
    typeof productIdInput === "string" && ObjectId.isValid(productIdInput)
      ? productIdInput
      : null;
  if (!productId) throw new CartError("A valid product id is required.");

  const items = await readCartItems(userId);
  const next = items.filter(
    (item) => item.productId.toHexString() !== productId,
  );
  await writeCartItems(userId, next);
  return buildCartView(next);
};

/**
 * PUT /api/v1/carts — replaces the whole cart (used to reconcile after
 * sign-in and after an order removes its lines). Lenient by design:
 * unknown products are dropped and quantities are clamped to the
 * current stock, so a stale local cart can never poison the database.
 */
export const replaceCartItems = async (
  userId: string,
  rawItems: unknown,
): Promise<CartView> => {
  const requested = parseRequestedItems(rawItems);

  const products = await getProductsCollection()
    .find({ _id: { $in: requested.map((item) => item.productId) } })
    .toArray();
  const byId = new Map<string, (typeof products)[number]>();
  for (const product of products) {
    if (product._id) byId.set(product._id.toHexString(), product);
  }

  const next: CartItemDocument[] = [];
  for (const item of requested) {
    const product = byId.get(item.productId.toHexString());
    if (!product) continue; // deleted product — drop the line
    const quantity = Math.min(item.quantity, product.stock);
    if (quantity < 1) continue; // out of stock — drop the line
    next.push({ productId: item.productId, quantity });
  }

  await writeCartItems(userId, next);
  return buildCartView(next);
};
