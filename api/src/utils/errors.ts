export function isPgError(err: unknown, errorCoder: string) {
  return (
    err instanceof Error && err !== null && "code" in err && typeof err.code === "string" && errorCoder === err.code
  );
}
