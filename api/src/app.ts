import express from "express";
import cors from "cors";
import { authRoute } from "./modules/auth/auth.routes.js";
import { globalErrorHanlder } from "./middlewares/error-handler/globalErrorHanlder.js";
import { httpLogger } from "./middlewares/http-logger/httpLogger.js";
import { AppError } from "./middlewares/app-errors/app.errors.js";

const app = express();

// PHASE 3: FIRST middleware. Gives every request an id + `req.log`.
// Order matters: anything registered before this would run without a request id.
app.use(httpLogger);

app.use(express.json());
// app.use(cors());

app.use("/api/v1/auth", authRoute);

// Unknown route -> a proper JSON 404 through the SAME error pipeline.
// WHY: without it Express sends its default HTML "Cannot POST /x" page, which has no stable code, no requestId,
//      and bypasses our logging. It also exercises the NOT_FOUND kind.
// It must come AFTER all real routes (otherwise it would swallow them) and BEFORE the error handler.
app.use((req, _res, next) => {
  next(AppError.notFound("ROUTE_NOT_FOUND", `Route ${req.method} ${req.path} not found`));
});

// Error handler MUST be last: Express only forwards errors to handlers registered after the code that failed.
// IF REGISTERED EARLIER: it would never see errors from the routes below it.
app.use(globalErrorHanlder);

export default app;
