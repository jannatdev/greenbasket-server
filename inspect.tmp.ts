import connectDB, { getDb } from "./src/config/db.js";

const main = async () => {
  await connectDB();
  const db = getDb();

  console.log(
    "ORDERS:",
    await db
      .collection("orders")
      .find(
        {},
        { projection: { orderNumber: 1, status: 1, paymentStatus: 1, totalAmount: 1, storeId: 1, createdAt: 1 } },
      )
      .toArray(),
  );
  console.log(
    "PAYMENTS:",
    await db
      .collection("payments")
      .find({}, { projection: { orderId: 1, amount: 1, status: 1, paymentIntent: 1 } })
      .toArray(),
  );

  process.exit(0);
};

main().catch((error) => {
  console.error("FAILED:", error);
  process.exit(1);
});
