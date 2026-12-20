import type { Collection, ObjectId } from "mongodb";

import { getDb } from "../../config/db.js";

/**
 * Shape of a document stored in the `stores` collection.
 * One store belongs to exactly one store manager (`managerId` is the
 * Better Auth user id of the signed-in manager).
 */
export interface StoreDocument {
  _id?: ObjectId;
  storeName: string;
  /** URL-friendly unique version of `storeName`, e.g. "fresh-basket". */
  slug: string;
  description: string;
  address: string;
  phone?: string;
  /** Manager's Better Auth user id (hex string). */
  managerId: string;
  /** Public shop cover/logo image URL (ImgBB or local upload). */
  image?: string;
  /**
   * When false the store is paused: no new orders are accepted for it,
   * but existing products stay listed (matches the My Store page copy).
   */
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/** Store fields embedded in product/order responses (never `managerId`). */
export interface StoreSummary {
  _id: ObjectId;
  storeName: string;
  slug?: string;
  description?: string;
  address?: string;
  image?: string;
  isActive?: boolean;
}

/** A stored store document — `_id` is always present once persisted. */
export type StoreRecord = StoreDocument & { _id: ObjectId };

const COLLECTION_NAME = "stores";

/** Handle to the `stores` collection of the `green_basket` database. */
export const getStoresCollection = (): Collection<StoreDocument> =>
  getDb().collection<StoreDocument>(COLLECTION_NAME);

/** Creates the indexes used by store lookups (idempotent). */
export const ensureStoreIndexes = async (): Promise<void> => {
  await getStoresCollection().createIndexes([
    { key: { slug: 1 }, unique: true },
    { key: { managerId: 1 } },
  ]);
};

/** Projection returned to the public shop (hides owner-only fields). */
const PUBLIC_PROJECTION = {
  managerId: 0,
  createdAt: 0,
  updatedAt: 0,
} as const;

/** Fetches a store by its MongoDB id, or `null`. */
export const findStoreById = async (id: ObjectId): Promise<StoreRecord | null> =>
  getStoresCollection().findOne({ _id: id }, { projection: PUBLIC_PROJECTION });

/** Fetches a store by its URL slug, or `null`. */
export const findStoreBySlug = async (slug: string): Promise<StoreRecord | null> =>
  getStoresCollection().findOne({ slug }, { projection: PUBLIC_PROJECTION });

/** Fetches the store owned by a manager, or `null`. */
export const findStoreByManagerId = async (
  managerId: string,
): Promise<StoreRecord | null> =>
  getStoresCollection().findOne({ managerId });
