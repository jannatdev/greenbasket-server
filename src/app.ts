import express, { Application, NextFunction, Request, Response } from 'express';
import cors from 'cors';

import router from './route/index.js';
import { UPLOAD_DIR } from './route/upload.route.js';
import globalErrorHandler from './middlewares/globalErrorHandler.js';

const app:Application = express();
app.use(
  cors({
    origin: "http://localhost:3000",
  }),
);


app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Uploaded images — POST /api/v1/upload/profile saves them into UPLOAD_DIR
// and returns URLs like http://localhost:8000/uploads/<file>.png

import path from "path";

app.use(
  "/uploads",
  express.static(path.join(process.cwd(), "uploads"))
);



app.get('/', (req:Request, res:Response) => {
  res.status(200).json({
    success: true,
    message: 'Express TypeScript API is running',
  });
});



// API routes — e.g. POST /api/v1/upload/profile
app.use('/api/v1', router);

app.use((err:any,req:Request,res:Response,next:NextFunction)=>{
    res.status(500).json({
        success:false,
        message:err.message || "Internal Server Error"
    })
})

app.use(globalErrorHandler);

export default app;