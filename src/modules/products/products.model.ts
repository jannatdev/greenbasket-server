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

/** Store summary attached to a product response when it is linked to one. */
export interface StoreSummary {
  _id: ObjectId;
  storeName: string;
  description?: string;
  address?: string;
  image?: string;
  isActive?: boolean;
}

/** Shape of the `stores` collection (mirrors `Store` in the client). */
interface StoreDocument {
  _id: ObjectId;
  storeName: string;
  description?: string;
  address?: string;
  image?: string;
  isActive?: boolean;
}

/**
 * Resolves the store a product belongs to. The `stores` collection is
 * written by the stores module (not live yet), so an unknown store simply
 * resolves to `null` instead of failing the product lookup.
 */
export const findStoreById = async (
  id: ObjectId,
): Promise<StoreSummary | null> =>
  getDb()
    .collection<StoreDocument>("stores")
    .findOne({ _id: id }, { projection: { managerId: 0, createdAt: 0 } });

/** Handle to the `products` collection in the `green_basket` database. */
export const getProductsCollection = (): Collection<ProductDocument> =>
  getDb().collection<ProductDocument>(COLLECTION_NAME);

/** Creates the indexes used by product lookups (idempotent). */
export const ensureProductIndexes = async (): Promise<void> => {
  await getProductsCollection().createIndexes([
    { key: { slug: 1 }, unique: true },
    { key: { category: 1 } },
    { key: { createdAt: -1 } },
  ]);
};
