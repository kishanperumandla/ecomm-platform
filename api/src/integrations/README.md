# integrations/ (placeholder)

One sub-folder per EXTERNAL system we call: `payments/`, `email/`, ... Nothing is implemented yet.

## The rule

The code that talks to an external system is the ONLY code that knows that system's errors. It translates them into
`AppError` at its boundary. Services, controllers and the global error handler never see Stripe/SMTP/axios errors.

## Planned shape (per system)

    integrations/payments/
      payments.gateway.ts      # interface the app depends on: charge(), refund() ... (returns domain results)
      stripe.gateway.ts        # implementation; wraps the SDK; swapping provider = one new file
      stripe.errors.ts         # mapStripeError(err): provider codes + transport -> AppError

## Translating an error (same order as utils/pgErrors.ts + utils/transportErrors.ts)

1. Already an `AppError`: pass through.
2. Provider answered with a coded error: map by provider code.
   - user's problem (card declined, insufficient funds): `unprocessable` (a `PAYMENT_REQUIRED` 402 kind can be added)
   - our problem (bad API key, malformed request): `internal`, loud alert, never show provider text
   - provider's problem (their 5xx, rate limit): `badGateway` / `serviceUnavailable`
3. Transport failure (no answer): unwrap the SDK wrapper first (`err.cause`, StripeConnectionError ...), then reuse
   `isNetworkError` from `utils/errors.ts` (shared by every adapter).
   - timeout -> `gatewayTimeout`; refused/reset/DNS -> `serviceUnavailable`
   - PAYMENTS: a timed-out charge has an UNKNOWN outcome. Never blindly retry: use idempotency keys and reconcile via
     webhook / fetching the payment status.
4. Anything else (TypeError ...) is OUR bug: return undefined / rethrow so it becomes a logged 500.

Always keep the original error as `cause` (logged, never sent to the client) and use FIXED client-safe messages.
