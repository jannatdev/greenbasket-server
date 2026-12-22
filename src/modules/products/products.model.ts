import type { Collection, ObjectId } from "mongodb";

import { getDb } from "../../config/db.js";

/**
 * Allowed category slugs — must stay in sync with
 * `lib/data/categories.ts` in the client.
 */
export const PRODUCT_CATEGORIES = [
  "vegetables",
  "fruits",
  "dairy-eggs",
  "bakery",
  "meat-fish",
  "beverages",
  "snacks",
  "pantry",
] as const;

/** Allowed sale units — matches the Unit select in the product form. */
export const PRODUCT_UNITS = [
  "kg",
  "g",
  "litre",
  "ml",
  "piece",
  "dozen",
  "pack",
] as const;

/** Shape of a document stored in the `products` collection. */
export interface ProductDocument {
  _id?: ObjectId;
  /** Store the product belongs to (optional until the stores module is live). */
  storeId?: ObjectId;
  name: string;
  /** URL-friendly unique version of `name`, e.g. "fresh-tomatoes". */
  slug: string;
  /** Category slug, e.g. "fruits". */
  category: string;
  description: string;
  /** Uploaded image URL — empty until one is uploaded. */
  image: string;
  /** Sale unit slug, e.g. "kg". */
  unit: string;
  price: number;
  /** Sale price when discounted; must be lower than `price`. */
  discountPrice?: number;
  stock: number;
  isAvailable: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const COLLECTION_NAME = "products";

// The store shape lives in the stores module; re-exported here so
// product code (and its consumers) keep a single import site.
export { findStoreById } from "../stores/stores.model.js";
export type { StoreSummary } from "../stores/stores.model.js";

/** Handle to the `products` collection in the `green_basket` database. */
export const getProductsCollection = (): Collection<ProductDocument> =>
  getDb().collection<ProductDocument>(COLLECTION_NAME);

/** Creates the indexes used by product lookups (idempotent). */
export const ensureProductIndexes = async (): Promise<void> => {
  await getProductsCollection().createIndexes([
    { key: { slug: 1 }, unique: true },
    { key: { category: 1 } },
    { key: { createdAt: -1 } },
    // Store-scoped listings (manager dashboard and per-store shop).
    { key: { storeId: 1, createdAt: -1 } },
    // Manager overview `$facet`: availability/stock buckets per store.
    { key: { storeId: 1, isAvailable: 1, stock: 1 } },
  ]);
};
