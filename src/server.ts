
import app from "./app.js";
import { Request, Response } from "express";
import { env } from "./config/env.js";
import connectDB from "./config/db.js";
import { ensureProductIndexes } from "./modules/products/products.module.js";
import { ensureOrderIndexes } from "./modules/orders/orders.module.js";
import { ensurePaymentIndexes } from "./modules/payment/payment.module.js";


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