import wishlistRoute from "./wishlist.route.js";

export { ensureWishlistIndexes, getWishlistsCollection } from "./wishlist.model.js";
export type { WishlistDocument } from "./wishlist.model.js";
export {
  WishlistError,
  getWishlist,
  addProductToWishlist,
  removeProductFromWishlist,
  clearWishlist,
} from "./wishlist.service.js";
export type { WishlistView, WishlistItemView } from "./wishlist.service.js";

/**
 * Wishlist feature module — the single entry point mounted by
 * `src/route/index.ts` at `/api/v1/wishlist`
 * (GET/`DELETE /` plus save/remove per product for the signed-in
 * customer).
 */
export default wishlistRoute;
