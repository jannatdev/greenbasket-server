import express, { Application, NextFunction, Request, Response } from 'express';
import cors from 'cors';

import router from './route/index.js';

const app:Application = express();
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));


app.get('/', (req:Request, res:Response) => {
  res.status(200).json({
    success: true,
    message: 'Express TypeScript API is running',
  });
});

// API routes — e.g. POST /api/v1/upload/profile
app.use('/api/v1', router);

export default app;