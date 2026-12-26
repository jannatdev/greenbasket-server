import type { Collection, ObjectId } from "mongodb";

import { getDb } from "../../config/db.js";

/**
 * Shape of a document stored in the `wishlists` collection. Like the
 * cart, only ids are stored — product data (name, price, stock, store)
 * is joined from the `products` collection on every read, so a saved
 * product always reflects its current price and stock.
 */
export interface WishlistDocument {
  _id?: ObjectId;
  /** Better Auth user id (ObjectId hex string) — one wishlist per customer. */
  customerId: ObjectId;
  /** Saved product ids. Duplicates are prevented with `$addToSet`. */
  products: ObjectId[];
  createdAt: Date;
  updatedAt: Date;
}

const COLLECTION_NAME = "wishlists";

/** Handle to the `wishlists` collection of the `green_basket` database. */
export const getWishlistsCollection = (): Collection<WishlistDocument> =>
  getDb().collection<WishlistDocument>(COLLECTION_NAME);

/** Creates the indexes used by wishlist lookups (idempotent). */
export const ensureWishlistIndexes = async (): Promise<void> => {
  await getWishlistsCollection().createIndexes([
    // One document per customer — the unique index also guards against
    // two concurrent first-writes creating duplicate wishlists.
    { key: { customerId: 1 }, unique: true },
  ]);
};
