import type { Collection, ObjectId } from "mongodb";

import { getDb } from "../../config/db.js";

/** One line of a customer's cart (only ids and quantities are stored). */
export interface CartItemDocument {
  productId: ObjectId;
  quantity: number;
}

/**
 * Shape of a document stored in the `carts` collection. Product data
 * (name, price, stock, store) is never snapshotted here — it is joined
 * from the `products` collection on every read, so the cart always
 * reflects current prices and stock.
 */
export interface CartDocument {
  _id?: ObjectId;
  /** Better Auth user id (hex string) — one cart per customer. */
  userId: string;
  items: CartItemDocument[];
  createdAt: Date;
  updatedAt: Date;
}

const COLLECTION_NAME = "carts";

/** Handle to the `carts` collection of the `green_basket` database. */
export const getCartsCollection = (): Collection<CartDocument> =>
  getDb().collection<CartDocument>(COLLECTION_NAME);

/** Creates the indexes used by cart lookups (idempotent). */
export const ensureCartIndexes = async (): Promise<void> => {
  await getCartsCollection().createIndexes([
    // One document per customer — the unique index also guards against
    // two concurrent first-writes creating duplicate carts.
    { key: { userId: 1 }, unique: true },
  ]);
};
