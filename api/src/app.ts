import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { authRoute } from "./modules/auth/auth.routes.js";
import { productRoute } from "./modules/products/product.routes.js";
import { globalErrorHandler } from "./middlewares/error-handler/globalErrorHandler.js";
import { httpLogger } from "./middlewares/http-logger/httpLogger.js";
import { AppError } from "./middlewares/app-errors/app.errors.js";
import helmet from "helmet";
import { generalLimiter } from "./middlewares/rate-limit/rateLimiters.js";
import { pool } from "./db.js";
import { env } from "./config/envSchema.js";
import { orderRoute } from "./modules/orders/order.routes.js";

const app = express();

// PHASE 3: FIRST middleware. Gives every request an id + `req.log`.
// Order matters: anything registered before this would run without a request id.
app.use(httpLogger);

app.disable("x-powered-by"); // don't advertise "Express" to scanners

// MIDDLEWARE ORDER MATTERS: each request passes through these top to bottom.

// Security headers (X-Content-Type-Options, HSTS, frame protection ...). One line, many protections.
app.use(helmet());

// CORS: which BROWSER origins may call us.
//  - A single explicit origin instead of "*": the wildcard is forbidden together with cookies,
//    and would let any website talk to the API with the user's session.
//  - credentials: true lets the browser send/receive our httpOnly login cookie cross-origin.
// (In development the Vite proxy makes requests same-origin, so CORS isn't even exercised;
//  this is the safety net for when the web app is served from another origin.)
app.use(cors({ origin: env.CORS_ORIGIN, credentials: true }));

// Parses JSON bodies into req.body. The size cap stops someone sending a 500 MB body to eat memory.
app.use(express.json({ limit: "100kb" }));

// Parses the Cookie header into req.cookies (needed by requireAuth to read the login cookie).
// Without it, req.cookies is undefined and every protected route answers 401.
app.use(cookieParser());

// Liveness/readiness probe for humans, load balancers and orchestrators. Kept OUTSIDE /api/v1
// because infrastructure expects a stable URL that never changes with API versions.
// REGISTERED BEFORE generalLimiter ON PURPOSE: a load balancer pings this every few seconds from ONE IP.
// IF IT CAME AFTER THE LIMITER: the pings would use up the 100-per-15-minutes allowance, /health would start answering 429,
//      and the orchestrator would decide the app is down and restart it.
app.get("/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ status: "ok", db: "up" });
  } catch (err) {
    req.log.error({ err }, "Health check failed: database is unreachable");
    res.status(503).json({ status: "error", db: "down" });
  }
});

app.use(generalLimiter);

// API Routes

app.use("/api/v1/auth", authRoute);

// Must stay ABOVE the 404 catch-all below. IF IT CAME AFTER: every /api/v1/products URL would answer ROUTE_NOT_FOUND.
app.use("/api/v1/products", productRoute);

// Same rule as above: it must stay ABOVE the 404 catch-all. IF IT CAME AFTER: every /api/v1/orders URL would answer ROUTE_NOT_FOUND.
app.use("/api/v1/orders", orderRoute);

// Unknown route -> a proper JSON 404 through the SAME error pipeline.
// WHY: without it Express sends its default HTML "Cannot POST /x" page, which has no stable code, no requestId,
//      and bypasses our logging. It also exercises the NOT_FOUND kind.
// It must come AFTER all real routes (otherwise it would swallow them) and BEFORE the error handler.
app.use((req, _res, next) => {
  next(AppError.notFound("ROUTE_NOT_FOUND", `Route ${req.method} ${req.path} not found`));
});

// Error handler MUST be last: Express only forwards errors to handlers registered after the code that failed.
// IF REGISTERED EARLIER: it would never see errors from the routes below it.
app.use(globalErrorHandler);

export default app;
