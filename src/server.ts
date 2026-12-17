
import app from "./app.js";
import { Request, Response } from "express";
import { env } from "./config/env.js";
import connectDB from "./config/db.js";


app.get('/', (req:Request, res:Response) => {
  res.send('Hello World!')
})

const startServer = async (): Promise<void> => {
  try {
    await connectDB();
    app.listen(env.PORT, () => {
      console.log(`Server running on port ${env.PORT}`);
    });
  } catch (error) {
    console.error("Application startup failed:", error);
    process.exit(1);
  }
};
startServer();