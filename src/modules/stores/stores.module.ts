import storesRoute from "./stores.route.js";

export {
  ensureStoreIndexes,
  findStoreById,
  findStoreBySlug,
  getStoresCollection,
} from "./stores.model.js";
export type { StoreDocument, StoreSummary } from "./stores.model.js";
export {
  StoreError,
  adoptLegacyDataForSingleStore,
  getMyStore,
  getPublicStore,
  resolveOrCreateManagerStore,
  updateMyStore,
} from "./stores.service.js";

/**
 * Stores feature module — the single entry point mounted by
 * `src/route/index.ts` at `/api/v1/stores`
 * (GET/PATCH `/mine` for the manager, GET `/:idOrSlug` for the public shop).
 */
export default storesRoute;
