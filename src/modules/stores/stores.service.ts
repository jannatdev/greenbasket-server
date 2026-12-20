import { ObjectId } from "mongodb";

import { getDb } from "../../config/db.js";
import type { AuthUser } from "../../middlewares/auth.js";
import {
  findStoreById,
  findStoreByManagerId,
  findStoreBySlug,
  getStoresCollection,
  type StoreDocument,
} from "./stores.model.js";

/** Error carrying the HTTP status the controller should respond with. */
export class StoreError extends Error {
  constructor(
    message: string,
    public readonly statusCode = 400,
  ) {
    super(message);
    this.name = "StoreError";
  }
}

/** Lowercase, hyphenated slug: "Fresh Basket!" -> "fresh-basket". */
const slugify = (value: string): string =>
  value
    .toLowerCase()
    .trim()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** Picks a URL-unique slug (appends -2, -3, ... when taken). */
const uniqueSlug = async (base: string): Promise<string> => {
  const collection = getStoresCollection();
  const root = base || "store";
  let slug = root;
  let attempt = 1;
  while (await collection.findOne({ slug }, { projection: { _id: 1 } })) {
    attempt += 1;
    slug = `${root}-${attempt}`;
  }
  return slug;
};

/** Writes `users.storeId` so later requests skip the store lookup. */
const assignStoreToUser = async (
  userId: string,
  storeId: ObjectId,
): Promise<void> => {
  if (!ObjectId.isValid(userId)) return;
  await getDb()
    .collection("user")
    .updateOne(
      { _id: new ObjectId(userId) },
      { $set: { storeId } },
    );
};

/**
 * Links pre-existing (store-less) products, orders and manager accounts
 * to a store. Only the very first store in the database receives the
 * legacy data — every document without a store predates the stores
 * module and therefore belongs to it. Returns the number of products
 * and orders relinked (used for the startup log).
 */
export const adoptLegacyStoreData = async (
  store: StoreDocument & { _id: ObjectId },
): Promise<{ products: number; orders: number }> => {
  const products = await getDb()
    .collection("products")
    .updateMany(
      { $or: [{ storeId: { $exists: false } }, { storeId: null }] },
      { $set: { storeId: store._id, updatedAt: new Date() } },
    );

  // Top-level storeId for the order plus the per-item snapshot, so the
  // manager's `$or` query matches either representation. Both passes only
  // touch orders that are still store-less; `$[]` needs no arrayFilters.
  const orders = await getDb()
    .collection("orders")
    .updateMany(
      {
        $and: [
          { $or: [{ storeId: { $exists: false } }, { storeId: null }] },
          { "items.storeId": null },
        ],
      },
      { $set: { "items.$[].storeId": store._id, updatedAt: new Date() } },
    );
  await getDb()
    .collection("orders")
    .updateMany(
      { $or: [{ storeId: { $exists: false } }, { storeId: null }] },
      { $set: { storeId: store._id, updatedAt: new Date() } },
    );

  // Every store manager without a store is the owner of this (first) store.
  await getDb()
    .collection("user")
    .updateMany(
      { role: "store-manager", $or: [{ storeId: { $exists: false } }, { storeId: null }] },
      { $set: { storeId: store._id } },
    );

  return { products: products.modifiedCount, orders: orders.modifiedCount };
};

/**
 * Startup safety net: when the database holds exactly one store, every
 * still-unlinked product/order belongs to it. Runs after index creation
 * and never throws into the server bootstrap.
 */
export const adoptLegacyDataForSingleStore = async (): Promise<void> => {
  const collection = getStoresCollection();
  if ((await collection.countDocuments({})) !== 1) return;
  const store = await collection.findOne({});
  if (!store || !store._id) return;
  const { products, orders } = await adoptLegacyStoreData(store);
  if (products || orders) {
    console.log(
      `[stores] linked ${products} product(s) and ${orders} order(s) to "${store.storeName}"`,
    );
  }
};

/**
 * Returns the store owned by the signed-in manager, creating it on the
 * first visit. Every manager has exactly one store, so the My Store page
 * works even before any store document existed in the database.
 */
export const resolveOrCreateManagerStore = async (
  auth: AuthUser,
): Promise<StoreDocument & { _id: ObjectId }> => {
  const collection = getStoresCollection();

  // 1. `users.storeId` written by an earlier request.
  if (auth.storeId && ObjectId.isValid(auth.storeId)) {
    const store = await collection.findOne({ _id: new ObjectId(auth.storeId) });
    if (store && store._id) return store;
  }

  // 2. A store already owned by this manager (e.g. adopted legacy data).
  const existing = await findStoreByManagerId(auth.id);
  if (existing && existing._id) {
    await assignStoreToUser(auth.id, existing._id);
    return existing as StoreDocument & { _id: ObjectId };
  }

  // 3. First store in the database also absorbs the legacy catalogue so
  //    the manager's existing products/orders show up immediately.
  const isFirstStore = (await collection.countDocuments({})) === 0;

  const now = new Date();
  const storeName = auth.name?.trim() ? `${auth.name.trim()}'s Store` : "My Store";
  const document: StoreDocument = {
    storeName,
    slug: await uniqueSlug(slugify(storeName)),
    description: "",
    address: "",
    managerId: auth.id,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };

  const result = await collection.insertOne(document);
  const store = { ...document, _id: result.insertedId };

  await assignStoreToUser(auth.id, store._id);
  if (isFirstStore) await adoptLegacyStoreData(store);

  return store;
};

/** Fields accepted by PATCH /api/v1/stores/mine. */
interface UpdateStoreInput {
  storeName?: unknown;
  description?: unknown;
  address?: unknown;
  phone?: unknown;
  image?: unknown;
  isActive?: unknown;
}

/** Validates the My Store form and returns the fields to persist. */
const validateUpdate = (body: unknown): Partial<StoreDocument> => {
  const input = (
    typeof body === "object" && body !== null ? body : {}
  ) as UpdateStoreInput;
  const errors: string[] = [];
  const patch: Partial<StoreDocument> = {};

  if (input.storeName !== undefined) {
    const storeName =
      typeof input.storeName === "string" ? input.storeName.trim() : "";
    if (!storeName) {
      errors.push("Store name is required.");
    } else if (storeName.length < 2) {
      errors.push("Store name must be at least 2 characters.");
    } else if (storeName.length > 120) {
      errors.push("Store name must be 120 characters or fewer.");
    } else {
      patch.storeName = storeName;
    }
  }

  if (input.description !== undefined) {
    const description =
      typeof input.description === "string" ? input.description.trim() : "";
    if (description.length > 2000) {
      errors.push("Description must be 2000 characters or fewer.");
    } else {
      patch.description = description;
    }
  }

  if (input.address !== undefined) {
    const address =
      typeof input.address === "string" ? input.address.trim() : "";
    if (address.length > 500) {
      errors.push("Address must be 500 characters or fewer.");
    } else {
      patch.address = address;
    }
  }

  if (input.phone !== undefined && input.phone !== null && input.phone !== "") {
    const phone = typeof input.phone === "string" ? input.phone.trim() : "";
    if (phone && !/^[+\d][\d\s()-]{5,24}$/.test(phone)) {
      errors.push("Enter a valid contact number.");
    } else {
      patch.phone = phone;
    }
  } else if (input.phone === "" || input.phone === null) {
    patch.phone = "";
  }

  if (input.image !== undefined) {
    const image = typeof input.image === "string" ? input.image.trim() : "";
    if (image && !/^https?:\/\/\S+$/i.test(image)) {
      errors.push("Image must be a valid URL.");
    } else if (image.length > 500) {
      errors.push("Image URL must be 500 characters or fewer.");
    } else {
      patch.image = image;
    }
  }

  if (input.isActive !== undefined) {
    if (typeof input.isActive !== "boolean") {
      errors.push("Invalid store status.");
    } else {
      patch.isActive = input.isActive;
    }
  }

  if (errors.length > 0) throw new StoreError(errors.join(" "));
  if (Object.keys(patch).length === 0) {
    throw new StoreError("Nothing to update.", 400);
  }
  return patch;
};

/** GET /api/v1/stores/mine — the signed-in manager's own store. */
export const getMyStore = async (
  auth: AuthUser,
): Promise<StoreDocument & { _id: ObjectId }> =>
  resolveOrCreateManagerStore(auth);

/**
 * PATCH /api/v1/stores/mine — updates the manager's own store.
 * Only the authenticated manager's store is ever written; the client
 * cannot target another store because the id comes from the session.
 */
export const updateMyStore = async (
  auth: AuthUser,
  body: unknown,
): Promise<StoreDocument & { _id: ObjectId }> => {
  const store = await resolveOrCreateManagerStore(auth);
  const patch = validateUpdate(body);

  const now = new Date();
  // Renaming regenerates the slug unless the URL already matches, so
  // shared shop links stay stable across ordinary edits.
  if (patch.storeName && slugify(patch.storeName) !== store.slug) {
    patch.slug = await uniqueSlug(slugify(patch.storeName));
  }

  const collection = getStoresCollection();
  await collection.updateOne(
    { _id: store._id },
    { $set: { ...patch, updatedAt: now } },
  );

  return { ...store, ...patch, updatedAt: now };
};

/**
 * GET /api/v1/stores/:idOrSlug — public store profile for the shop page.
 * Accepts a MongoDB id or a slug; throws 404 when neither matches.
 */
export const getPublicStore = async (
  idOrSlug: string,
): Promise<StoreDocument & { _id: ObjectId }> => {
  const value = idOrSlug.trim();
  if (!value) throw new StoreError("Store not found.", 404);

  const store = ObjectId.isValid(value)
    ? await findStoreById(new ObjectId(value))
    : await findStoreBySlug(slugify(value));

  if (!store || !store._id) throw new StoreError("Store not found.", 404);
  return store as StoreDocument & { _id: ObjectId };
};
