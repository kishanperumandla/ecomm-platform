// `import type`: CookieOptions and Response are only types, and `verbatimModuleSyntax` requires the `type` keyword.
import type { CookieOptions, Response } from "express";
// IF NODE_ENV WERE READ FROM process.env DIRECTLY: it would be an unvalidated string, and a typo like "prod" would quietly
// turn secure cookies off.
import { env } from "../../config/envSchema.js";

// The cookie's name lives in ONE place. The login code sets it, and the middleware in 4.5 will read it by the same name.
// IF THE NAME WERE TYPED IN BOTH PLACES: one typo and every logged-in user looks logged out, with no error to point at it.
export const AUTH_COOKIE_NAME = "access_token";

const isProduction = env.NODE_ENV === "production";

// Turns "15m" into milliseconds, so the cookie lives exactly as long as the token inside it.
// IF THE COOKIE USED ITS OWN HARD-CODED LIFETIME: they would drift apart. A cookie that outlives its token sends a dead
//      token on every request (pointless 401s). A cookie that dies first logs the user out earlier than expected.
const UNIT_MS = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 } as const;

function durationToMs(duration: string): number {
  // Same pattern envSchema already enforces, so this cannot fail for a value that started the server.
  const match = /^(\d+)([smhd])$/.exec(duration);
  // With `noUncheckedIndexedAccess`, match[1] and match[2] are `string | undefined`; this check also satisfies TypeScript.
  // IF IT WERE SKIPPED: the code would not compile, and a bad format would produce NaN (a cookie with no lifetime).
  if (!match || !match[1] || !match[2]) {
    throw new Error(`Invalid duration: ${duration}`);
  }
  return Number(match[1]) * UNIT_MS[match[2] as keyof typeof UNIT_MS];
}

// The options shared by set AND clear. They are defined once because clearing a cookie only works if these match.
// IF CLEAR USED DIFFERENT OPTIONS (e.g. another `path`): the browser treats it as a DIFFERENT cookie, ignores the
//      deletion, and the user stays logged in after "logout".
const baseOptions: CookieOptions = {
  // JavaScript on the page cannot read the cookie. This is the whole reason we use a cookie.
  // IF MISSING: any XSS bug can run `document.cookie` and steal the login.
  httpOnly: true,

  // Only send over HTTPS. True only in production, because locally you use plain http://localhost and a secure cookie
  // would be dropped by the browser, so login would "succeed" but the next request would have no cookie.
  // IF FALSE IN PRODUCTION: the token would travel in plain text on public Wi-Fi.
  secure: isProduction,

  // The browser does NOT attach the cookie to requests started by OTHER websites (such as a hidden form POST), but it
  // does when the user clicks a normal link to your site. This blocks the common cross-site attack (CSRF).
  // IF "none": any website could make your user's browser send authenticated requests to your API.
  // IF "strict": it would also drop the cookie when someone arrives from an email link, so they'd look logged out.
  sameSite: "lax",

  // The cookie is sent for every path of the API. IF MISSING: the browser picks a path from the request URL, so a cookie
  // set by /api/v1/auth/login might not be sent to /api/v1/orders.
  path: "/",
};

// Attach the token as a cookie on the login response.
export function setAuthCookie(res: Response, token: string): void {
  // `maxAge` is in milliseconds. IF MISSING: it becomes a "session cookie" that lasts until the browser closes, even
  // though the token inside expired long ago.
  res.cookie(AUTH_COOKIE_NAME, token, { ...baseOptions, maxAge: durationToMs(env.JWT_EXPIRES_IN) });
}

// Remove the cookie on logout.
// We pass the same baseOptions so the browser matches the SAME cookie. No `maxAge` here, since Express sets the cookie
// to expire immediately.
// IF THIS FUNCTION DID NOT EXIST: "logout" would do nothing and the cookie would stay until it expires on its own.
export function clearAuthCookie(res: Response): void {
  res.clearCookie(AUTH_COOKIE_NAME, baseOptions);
}
