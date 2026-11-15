import express from "express";
import cors from "cors";
import { authRoute } from "./modules/auth/auth.routes.js";
import { globalErrorHanlder } from "./middlewares/error-handler/globalErrorHanlder.js";

const app = express();
app.use(express.json());
// app.use(cors());

app.use("/api/v1/auth", authRoute);

app.use(globalErrorHanlder);

export default app;
