export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    public message: string,
    public readonly details?: unknown,
    public options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "AppError";
  }

  // Bad Request or Invalid 400 errors
  static badRequest(code: string, message: string) {
    return new AppError(400, code, message);
  }

  //Not Found , 404 errors
  static notFound(code: string, message: string) {
    return new AppError(404, code, message);
  }

  // Not Unauthorised, 401 errors
  static unAuthorised(code: string, message: string) {
    return new AppError(401, code, message);
  }

  // Duplicate errors , 409 Erros
  static conflict(code: string, message: string, details?: unknown) {
    return new AppError(409, code, message, details);
  }
}
