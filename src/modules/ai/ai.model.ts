/**
 * Shared types for the AI grocery assistant module. The backend follows
 * Model → Service → Controller → Route: request/response shapes live
 * here so the service and the controller agree on one contract.
 *
 * Response contract of `POST /api/v1/ai/chat` (additive extension of
 * the original shape — `data.reply` is unchanged, `data.recommendations`
 * was added):
 *
 *   { success, message, data: { reply, recommendations } }
 */

/** Who authored a chat message. */
export type ChatRole = "user" | "assistant";

/** One earlier turn the client sends back as conversation context. */
export interface ChatHistoryEntry {
  role: ChatRole;
  content: string;
}

/**
 * A catalogue product returned as a recommendation card. Every field is
 * read from MongoDB on the server — ids, prices and stock always come
 * from the database, never from the model. Serialized to the same shape
 * the client's `Product` type expects (`lib/types.ts`).
 */
export interface RecommendedProduct {
  _id: string;
  /** Store the product belongs to (optional until linked to one). */
  storeId?: string;
  /** Present when the product is linked to a store. */
  store?: { _id: string; storeName: string };
  name: string;
  slug: string;
  /** Category slug, e.g. "fruits". */
  category: string;
  description: string;
  image: string;
  /** Sale unit slug, e.g. "kg". */
  unit: string;
  price: number;
  /** Sale price when the product currently has one. */
  discountPrice?: number;
  stock: number;
  isAvailable: boolean;
  createdAt: string;
  updatedAt: string;
}

/** `data` payload of a successful `POST /api/v1/ai/chat` response. */
export interface ChatReply {
  /** Plain-text answer (the recommendation marker line is stripped). */
  reply: string;
  /**
   * DB-verified products the answer refers to — capped at
   * `MAX_RECOMMENDATIONS` and filtered to available items only.
   * Empty when the answer recommends nothing concrete.
   */
  recommendations: RecommendedProduct[];
}
