import { MongoClient } from "mongodb";
import { env } from "./env.js";

const client = new MongoClient(env.DATABASE_URL);

const connectDB = async (): Promise<void> => {
  try {
    await client.connect();
    console.log("MongoDB connected successfully");
  } catch (error) {
    console.error("MongoDB connection failed:", error);
    throw error;
  }
};

export default connectDB;
// Call this only when your application terminates
