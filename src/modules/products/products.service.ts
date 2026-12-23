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
 * Picks a slug derived from `baseSlug` that no other product uses
 * (`excludeId` keeps the product being updated out of its own check).
 */
const uniqueSlugFor = async (
  baseSlug: string,
  excludeId?: ObjectId,
): Promise<string> => {
  const collection = getProductsCollection();
  const taken = (slug: string) =>
    collection.findOne(
      { slug, ...(excludeId ? { _id: { $ne: excludeId } } : {}) },
      { projection: { _id: 1 } },
    );

  let slug = baseSlug;
  let attempt = 1;
  while (await taken(slug)) {
    attempt += 1;
    if (attempt > 10) {
      slug = `${baseSlug}-${Date.now()}`;
      break;
    }
    slug = `${baseSlug}-${attempt}`;
  }
  return slug;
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
  const slug = await uniqueSlugFor(slugify(data.name) || "product");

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

/**
 * Loads a product by id and enforces that it belongs to the manager's
 * own store, so a manager can never touch another store's catalogue.
 * Used by PATCH / DELETE /api/v1/products/:id.
 */
const findOwnedProduct = async (
  id: string,
  storeId?: ObjectId | null,
): Promise<ProductDocument> => {
  if (!ObjectId.isValid(id)) {
    throw new ProductError("Invalid product id.", 400);
  }

  const product = await getProductsCollection().findOne({
    _id: new ObjectId(id),
  });
  if (!product) {
    throw new ProductError("Product not found.", 404);
  }
  if (!storeId || !product.storeId || !product.storeId.equals(storeId)) {
    throw new ProductError(
      "You can only manage products that belong to your own store.",
      403,
    );
  }
  return product;
};

/**
 * Updates a product the signed-in manager owns with the full validated
 * payload (the edit form always submits every field). The slug is only
 * regenerated when the name actually changed, and `createdAt` is kept.
 * Used by PATCH /api/v1/products/:id.
 */
export const updateProduct = async (
  id: string,
  body: unknown,
  storeId?: ObjectId | null,
): Promise<ProductDocument> => {
  const existing = await findOwnedProduct(id, storeId);
  const data = validate(body);
  const collection = getProductsCollection();

  const slug =
    slugify(data.name) === slugify(existing.name)
      ? existing.slug
      : await uniqueSlugFor(slugify(data.name) || "product", existing._id);

  const now = new Date();
  const update: UpdateFilter<ProductDocument> = {
    $set: { ...data, slug, updatedAt: now },
  };
  // An omitted discount clears the previous sale price.
  if (data.discountPrice === undefined) {
    update.$unset = { discountPrice: "" };
  }

  await collection.updateOne({ _id: existing._id }, update);

  const updated: ProductDocument = { ...existing, ...data, slug, updatedAt: now };
  // Mirror the $unset: the response must not keep a cleared discount.
  if (data.discountPrice === undefined) delete updated.discountPrice;
  return updated;
};

/**
 * Deletes a product the signed-in manager owns.
 * Used by DELETE /api/v1/products/:id.
 */
export const deleteProduct = async (
  id: string,
  storeId?: ObjectId | null,
): Promise<string> => {
  const existing = await findOwnedProduct(id, storeId);
  await getProductsCollection().deleteOne({ _id: existing._id });
  return existing.name;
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
