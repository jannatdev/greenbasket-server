import { ObjectId, type Filter, type UpdateFilter } from "mongodb";

import {
  PRODUCT_CATEGORIES,
  PRODUCT_UNITS,
  findStoreById,
  getProductsCollection,
  type ProductDocument,
  type StoreSummary,
} from "./products.model.js";
import {
  findStoreBySlug,
  getStoresCollection,
} from "../stores/stores.model.js";

/** Error carrying the HTTP status the controller should respond with. */
export class ProductError extends Error {
  constructor(
    message: string,
    public readonly statusCode = 400,
  ) {
    super(message);
    this.name = "ProductError";
  }
}

/** Normalised, validated fields ready to be inserted. */
interface ValidatedProduct {
  name: string;
  description: string;
  category: string;
  unit: string;
  price: number;
  discountPrice?: number;
  stock: number;
  isAvailable: boolean;
  image: string;
}

const toNumber = (value: unknown): number =>
  typeof value === "number" || typeof value === "string" ? Number(value) : NaN;

/** Lowercase, hyphenated slug: "Fresh Tomatoes!" -> "fresh-tomatoes". */
const slugify = (value: string): string =>
  value
    .toLowerCase()
    .trim()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** Validates the request body and returns the fields to persist. */
const validate = (body: unknown): ValidatedProduct => {
  const input = (
    typeof body === "object" && body !== null ? body : {}
  ) as Record<string, unknown>;
  const errors: string[] = [];

  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name) {
    errors.push("Product name is required.");
  } else if (name.length < 2) {
    errors.push("Product name must be at least 2 characters.");
  } else if (name.length > 200) {
    errors.push("Product name must be 200 characters or fewer.");
  }

  const description =
    typeof input.description === "string" ? input.description.trim() : "";
  if (description.length > 2000) {
    errors.push("Description must be 2000 characters or fewer.");
  }

  const category = typeof input.category === "string" ? input.category : "";
  if (!(PRODUCT_CATEGORIES as readonly string[]).includes(category)) {
    errors.push("Please choose a valid category.");
  }

  const unit = typeof input.unit === "string" ? input.unit : "";
  if (!(PRODUCT_UNITS as readonly string[]).includes(unit)) {
    errors.push("Please choose a valid unit.");
  }

  const price = toNumber(input.price);
  if (!Number.isFinite(price) || price <= 0) {
    errors.push("Price must be a number greater than 0.");
  }

  let discountPrice: number | undefined;
  if (
    input.discountPrice !== undefined &&
    input.discountPrice !== null &&
    input.discountPrice !== ""
  ) {
    const discount = toNumber(input.discountPrice);
    if (!Number.isFinite(discount) || discount <= 0) {
      errors.push("Discount price must be a number greater than 0.");
    } else if (Number.isFinite(price) && discount >= price) {
      errors.push("Discount price must be less than the regular price.");
    } else {
      discountPrice = discount;
    }
  }

  const stock = toNumber(input.stock);
  if (!Number.isInteger(stock) || stock < 0) {
    errors.push("Stock must be a whole number of 0 or more.");
  }

  if (errors.length > 0) throw new ProductError(errors.join(" "));

  const validated: ValidatedProduct = {
    name,
    description,
    category,
    unit,
    price,
    stock,
    isAvailable:
      typeof input.isAvailable === "boolean" ? input.isAvailable : true,
    image: typeof input.image === "string" ? input.image.trim() : "",
  };
  if (discountPrice !== undefined) validated.discountPrice = discountPrice;
  return validated;
};

/**
 * Creates a product with a unique slug derived from its name.
 * The store comes from the authenticated manager's session — a
 * `storeId` in the request body is never trusted.
 * Used by POST /api/v1/products.
 */
export const createProduct = async (
  body: unknown,
  storeId?: ObjectId | null,
): Promise<ProductDocument> => {
  const data = validate(body);
  const collection = getProductsCollection();

  const baseSlug = slugify(data.name) || "product";
  let slug = baseSlug;
  let attempt = 1;
  while (await collection.findOne({ slug }, { projection: { _id: 1 } })) {
    attempt += 1;
    if (attempt > 10) {
      slug = `${baseSlug}-${Date.now()}`;
      break;
    }
    slug = `${baseSlug}-${attempt}`;
  }

  const now = new Date();
  const document: ProductDocument = {
    ...data,
    ...(storeId ? { storeId } : {}),
    slug,
    createdAt: now,
    updatedAt: now,
  };
  const result = await collection.insertOne(document);

  return { ...document, _id: result.insertedId };
};

/**
 * Loads a product and checks it belongs to the manager's own store.
 * Malformed ids are rejected (400); unknown ids and products owned by
 * another store both read as 404 — the same convention as the orders
 * service, so one manager can never probe another store's ids.
 */
const findOwnedProduct = async (
  id: string,
  storeId: ObjectId | null | undefined,
): Promise<ProductDocument & { _id: ObjectId }> => {
  if (!ObjectId.isValid(id)) {
    throw new ProductError("Invalid product id.", 400);
  }
  if (!storeId) {
    throw new ProductError("Product not found.", 404);
  }

  const product = await getProductsCollection().findOne({
    _id: new ObjectId(id),
  });
  if (!product || !product._id) {
    throw new ProductError("Product not found.", 404);
  }
  if (!product.storeId || !product.storeId.equals(storeId)) {
    throw new ProductError("Product not found.", 404);
  }

  return product as ProductDocument & { _id: ObjectId };
};

/**
 * Picks a slug that is unique across the collection, skipping `exclude`
 * (the document being saved, so a rename keeps its own slug available).
 */
const uniqueSlugFor = async (
  name: string,
  excludeId?: ObjectId,
): Promise<string> => {
  const collection = getProductsCollection();
  const baseSlug = slugify(name) || "product";
  let slug = baseSlug;
  let attempt = 1;

  const taken = (candidate: string): Promise<unknown> =>
    collection.findOne(
      {
        slug: candidate,
        ...(excludeId ? { _id: { $ne: excludeId } } : {}),
      },
      { projection: { _id: 1 } },
    );

  while (await taken(slug)) {
    attempt += 1;
    if (attempt > 10) return `${baseSlug}-${Date.now()}`;
    slug = `${baseSlug}-${attempt}`;
  }
  return slug;
};

/**
 * PATCH /api/v1/products/:id — replaces the editable fields of a product
 * in the manager's own store. The payload goes through the same
 * validation as a create, so an edit can never weaken the rules. A
 * cleared discount is removed from the document (`$unset`), not left
 * behind with a stale value.
 * Throws `ProductError` when the id is invalid (400) or the product is
 * unknown or belongs to another store (404).
 */
export const updateProduct = async (
  id: string,
  body: unknown,
  storeId: ObjectId | null | undefined,
): Promise<ProductWithStore> => {
  const existing = await findOwnedProduct(id, storeId);
  const data = validate(body);

  // Keep the public URL stable unless the name actually changed.
  const slug =
    data.name === existing.name
      ? existing.slug
      : await uniqueSlugFor(data.name, existing._id);

  const update: UpdateFilter<ProductDocument> = {
    $set: {
      name: data.name,
      description: data.description,
      category: data.category,
      unit: data.unit,
      price: data.price,
      stock: data.stock,
      isAvailable: data.isAvailable,
      image: data.image,
      slug,
      updatedAt: new Date(),
      ...(data.discountPrice !== undefined
        ? { discountPrice: data.discountPrice }
        : {}),
    },
  };
  // `validate` omits the field when it was cleared — drop the old value.
  if (data.discountPrice === undefined) {
    update.$unset = { discountPrice: "" };
  }

  await getProductsCollection().updateOne({ _id: existing._id }, update);

  // Re-read so the response carries the joined store like GET does.
  return getProductById(existing._id.toHexString());
};

/**
 * DELETE /api/v1/products/:id — removes a product from the manager's
 * own store (the server re-checks ownership; the client's claim is
 * never trusted).
 * Throws `ProductError` when the id is invalid (400) or the product is
 * unknown or belongs to another store (404).
 */
export const deleteProduct = async (
  id: string,
  storeId: ObjectId | null | undefined,
): Promise<void> => {
  const existing = await findOwnedProduct(id, storeId);
  const result = await getProductsCollection().deleteOne({
    _id: existing._id,
  });
  if (result.deletedCount === 0) {
    throw new ProductError("Product not found.", 404);
  }
};

/** A product document as returned by the API, with its store when linked. */
export interface ProductWithStore extends ProductDocument {
  store?: StoreSummary;
}

/**
 * Fetches a single product by its MongoDB id, embedding its store
 * (`store`) when the product belongs to one.
 * Used by GET /api/v1/products/:id.
 */
export const getProductById = async (
  id: string,
): Promise<ProductWithStore> => {
  if (!ObjectId.isValid(id)) {
    throw new ProductError("Invalid product id.", 400);
  }

  const product = await getProductsCollection().findOne({
    _id: new ObjectId(id),
  });

  if (!product) {
    throw new ProductError("Product not found.", 404);
  }

  if (!product.storeId) return product;

  const store = await findStoreById(product.storeId);
  return store ? { ...product, store } : product;
};

export interface ProductFilters {
  category?: string;
  search?: string;
  /** Public shop: restrict to one store, given as an id or slug. */
  store?: string;
  /**
   * Manager dashboard: restrict to the manager's own store.
   * `storeId: null` (no store yet) yields an empty list, and the
   * availability filter is skipped so paused products stay visible.
   */
  storeId?: ObjectId | null;
  mine?: boolean;
}

/**
 * Attaches the store summary (`store`) to every product that has one.
 * Unknown store ids are skipped instead of failing the whole listing.
 */
const attachStores = async (
  products: ProductDocument[],
): Promise<ProductWithStore[]> => {
  const storeIds = [
    ...new Set(
      products
        .map((product) => product.storeId)
        .filter((id): id is ObjectId => Boolean(id))
        .map((id) => id.toHexString()),
    ),
  ];
  if (storeIds.length === 0) return products;

  const stores = await getStoresCollection()
    .find(
      { _id: { $in: storeIds.map((id) => new ObjectId(id)) } },
      { projection: { managerId: 0, createdAt: 0, updatedAt: 0 } },
    )
    .toArray();
  const byId = new Map(stores.map((store) => [store._id.toHexString(), store]));

  return products.map((product) => {
    const store = product.storeId
      ? byId.get(product.storeId.toHexString())
      : undefined;
    return store ? { ...product, store } : product;
  });
};

/**
 * Lists products, newest first. Optional category slug, name search and
 * store scoping:
 * - public (`GET /api/v1/products`): only products that are currently
 *   available for sale; `?store=<idOrSlug>` narrows to one store's shop;
 * - manager (`?mine=1`): the caller's own store, including products the
 *   manager has toggled off, so they can be managed.
 * Used by GET /api/v1/products.
 */
export const getProducts = async (
  filters: ProductFilters = {},
): Promise<ProductWithStore[]> => {
  const query: Filter<ProductDocument> = {};

  if (filters.mine) {
    // No store yet -> nothing to list (the store is created by
    // GET /stores/mine or the first product save).
    if (!filters.storeId) return [];
    query.storeId = filters.storeId;
  } else {
    query.isAvailable = true;
    if (filters.store) {
      const value = filters.store.trim();
      const store = ObjectId.isValid(value)
        ? await findStoreById(new ObjectId(value))
        : await findStoreBySlug(slugify(value));
      // Unknown store: empty list (the shop page renders its own
      // "store not found" state from GET /stores/:idOrSlug).
      if (!store || !store._id) return [];
      query.storeId = store._id;
    }
  }

  if (filters.category) query.category = filters.category;
  if (filters.search) {
    // Escape regex metacharacters so user input is matched literally.
    const escaped = filters.search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    query.name = { $regex: escaped, $options: "i" };
  }

  const products = await getProductsCollection()
    .find(query)
    .sort({ createdAt: -1 })
    .toArray();

  return attachStores(products);
};
