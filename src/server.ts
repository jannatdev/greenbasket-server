
import app from "./app.js";
import { Request, Response } from "express";
import { env } from "./config/env.js";
import connectDB from "./config/db.js";
import { ensureProductIndexes } from "./modules/products/products.module.js";
import { ensureOrderIndexes } from "./modules/orders/orders.module.js";
import { ensurePaymentIndexes } from "./modules/payment/payment.module.js";
import { ensureCartIndexes } from "./modules/carts/carts.module.js";
import { ensureWishlistIndexes } from "./modules/wishlist/wishlist.module.js";
import {
  adoptLegacyDataForSingleStore,
  ensureStoreIndexes,
} from "./modules/stores/stores.module.js";


app.get('/', (req:Request, res:Response) => {
  res.send('Hello World!')
})

const startServer = async (): Promise<void> => {
  try {
    await connectDB();
    try {
      await ensureProductIndexes();
      await ensureOrderIndexes();
      await ensurePaymentIndexes();
      await ensureCartIndexes();
      await ensureWishlistIndexes();
      await ensureStoreIndexes();
      // Link pre-existing store-less products/orders when exactly one
      // store exists (single-store database from before the stores module).
      await adoptLegacyDataForSingleStore();
    } catch (error) {
      // Index creation must never block startup (e.g. duplicate slugs
      // in existing data) — log and continue serving requests.
      console.warn("Could not ensure product indexes:", error);
    }
    app.listen(env.PORT, () => {
      console.log(`Server running on port ${env.PORT}`);
    });
  } catch (error) {
    console.error("Application startup failed:", error);
    process.exit(1);
  }
};
startServer();