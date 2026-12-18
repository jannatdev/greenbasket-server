import { MongoClient, type Db } from "mongodb";
import { env } from "./env.js";

const client = new MongoClient(env.DATABASE_URL);

/**
 * Application database name. Kept identical to the database used by
 * Better Auth (`lib/auth.ts` in the client) so every collection lives
 * in the same place.
 */
const DB_NAME = "green_basket";

const connectDB = async (): Promise<void> => {
  try {
    await client.connect();
    console.log("MongoDB connected successfully");
  } catch (error) {
    console.error("MongoDB connection failed:", error);
    throw error;
  }
};

/** Returns the application database handle (call after connectDB()). */
export const getDb = (): Db => client.db(DB_NAME);

export default connectDB;
// Call this only when your application terminates
