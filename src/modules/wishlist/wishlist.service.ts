import { ObjectId } from "mongodb";

import {
  getProductsCollection,
  type ProductDocument,
} from "../products/products.model.js";
import { getStoresCollection } from "../stores/stores.model.js";
import { getWishlistsCollection } from "./wishlist.model.js";

/** Error carrying the HTTP status the controller should respond with. */
export class WishlistError extends Error {
  constructor(
    message: string,
    public readonly statusCode = 400,
  ) {
    super(message);
    this.name = "WishlistError";
  }
}

/** Safety cap — mirrors the limits enforced by the carts module. */
const MAX_WISHLIST_ITEMS = 100;

/** One saved product as returned by the API (enriched with product data). */
export interface WishlistItemView {
  productId: string;
  name: string;
  image: string;
  /** Category slug, e.g. "fruits". */
  category: string;
  unit: string;
  /** Regular (undiscounted) unit price from the products collection. */
  price: number;
  /** Discounted unit price when the product currently has one. */
  discountPrice?: number;
  /** Remaining stock — the UI must never sell more than this. */
  stock: number;
  isAvailable: boolean;
  storeId: string | null;
  storeName: string | null;
}

/** The customer's wishlist with populated product information. */
export interface WishlistView {
  items: WishlistItemView[];
  /** Number of saved products (distinct, existing products). */
  count: number;
}

/** An empty wishlist reports zero items. */
const emptyWishlistView = (): WishlistView => ({ items: [], count: 0 });

/**
 * Loads the product documents behind a wishlist and joins store names,
 * so the wishlist page can show the store, category and current stock
 * without extra requests. Products that no longer exist are dropped
 * (their ids are pruned from the stored document, best effort).
 */
const enrichItems = async (
  customerId: ObjectId,
  productIds: ObjectId[],
): Promise<WishlistItemView[]> => {
  if (productIds.length === 0) return [];

  const products = await getProductsCollection()
    .find({ _id: { $in: productIds } })
    .toArray();

  const byId = new Map<string, ProductDocument & { _id: ObjectId }>();
  for (const product of products) {
    if (product._id) {
      byId.set(
        product._id.toHexString(),
        product as ProductDocument & { _id: ObjectId },
      );
    }
  }

  // Products deleted since they were saved: drop them from the view
  // and prune their ids so the stored document never goes stale.
  const missing = productIds.filter((id) => !byId.has(id.toHexString()));
  if (missing.length > 0) {
    void (async () => {
      for (const id of missing) {
        await getWishlistsCollection().updateOne(
          { customerId },
          { $pull: { products: id } },
        );
      }
    })().catch(() => undefined); // best-effort cleanup — never fails a read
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

  const views: WishlistItemView[] = [];
  for (const productId of productIds) {
    const key = productId.toHexString();
    const product = byId.get(key);
    if (!product) continue; // deleted product — the entry disappears

    const view: WishlistItemView = {
      productId: key,
      name: product.name,
      image: product.image,
      category: product.category,
      unit: product.unit,
      price: product.price,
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

/** Reads the raw stored wishlist for a customer (empty when none exists). */
const readWishlistProducts = async (
  customerId: ObjectId,
): Promise<ObjectId[]> => {
  const wishlist = await getWishlistsCollection().findOne({ customerId });
  if (!wishlist?.products) return [];
  // Defensive dedupe: `$addToSet` prevents duplicates, but legacy or
  // manually edited documents must still read back as unique entries.
  const seen = new Set<string>();
  const unique: ObjectId[] = [];
  for (const id of wishlist.products) {
    const key = id.toHexString();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(id);
  }
  return unique;
};

/** Builds the full wishlist view (product join + store names). */
const buildWishlistView = async (
  customerId: ObjectId,
  productIds: ObjectId[],
): Promise<WishlistView> => {
  const items = await enrichItems(customerId, productIds);
  return { items, count: items.length };
};

/** GET /api/v1/wishlist — the signed-in customer's wishlist. */
export const getWishlist = async (customerId: ObjectId): Promise<WishlistView> =>
  buildWishlistView(customerId, await readWishlistProducts(customerId));

/** Validates a raw route/body product id into an ObjectId. */
const parseProductId = (productIdInput: unknown): ObjectId => {
  const productId =
    typeof productIdInput === "string" && ObjectId.isValid(productIdInput)
      ? new ObjectId(productIdInput)
      : null;
  if (!productId) {
    throw new WishlistError("A valid product id is required.");
  }
  return productId;
};

/** True when MongoDB rejected an insert because of the unique index. */
const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  (error as { code?: unknown }).code === 11000;

/**
 * POST /api/v1/wishlist/:productId — saves a product. Verifies the
 * product exists first, and uses `$addToSet` so a product can never be
 * saved twice (adding an already-saved product is an idempotent no-op,
 * not an error).
 */
export const addProductToWishlist = async (
  customerId: ObjectId,
  productIdInput: unknown,
): Promise<WishlistView> => {
  const productId = parseProductId(productIdInput);

  const product = await getProductsCollection().findOne(
    { _id: productId },
    { projection: { _id: 1 } },
  );
  if (!product) {
    throw new WishlistError("This product no longer exists.", 404);
  }

  const collection = getWishlistsCollection();
  const existing = await collection.findOne({ customerId });
  if (existing && existing.products.length >= MAX_WISHLIST_ITEMS) {
    const alreadySaved = existing.products.some((id) =>
      id.equals(productId),
    );
    if (!alreadySaved) {
      throw new WishlistError(
        `Your wishlist can hold at most ${MAX_WISHLIST_ITEMS} products.`,
      );
    }
  }

  const now = new Date();
  try {
    await collection.updateOne(
      { customerId },
      {
        $addToSet: { products: productId },
        $set: { updatedAt: now },
        $setOnInsert: { createdAt: now },
      },
      { upsert: true },
    );
  } catch (error) {
    // Two concurrent first-writes raced the unique `customerId` index:
    // the loser retries once as a plain update on the winner's document.
    if (!isDuplicateKeyError(error)) throw error;
    await collection.updateOne(
      { customerId },
      {
        $addToSet: { products: productId },
        $set: { updatedAt: now },
      },
    );
  }

  return buildWishlistView(customerId, await readWishlistProducts(customerId));
};

/**
 * DELETE /api/v1/wishlist/:productId — removes one product. Removing a
 * product that is already gone (or an empty wishlist) is a no-op, never
 * an error, so the heart toggle stays idempotent.
 */
export const removeProductFromWishlist = async (
  customerId: ObjectId,
  productIdInput: unknown,
): Promise<WishlistView> => {
  const productId = parseProductId(productIdInput);

  await getWishlistsCollection().updateOne(
    { customerId },
    { $pull: { products: productId }, $set: { updatedAt: new Date() } },
  );

  return buildWishlistView(customerId, await readWishlistProducts(customerId));
};

/**
 * DELETE /api/v1/wishlist — clears the whole wishlist. Clearing an
 * already-empty wishlist is a no-op.
 */
export const clearWishlist = async (
  customerId: ObjectId,
): Promise<WishlistView> => {
  await getWishlistsCollection().deleteOne({ customerId });
  return emptyWishlistView();
};
