import type { ErrorCode } from "./types.js";

/**
 * Typed application error carrying an ARD standard error code (Appendix B)
 * and the HTTP status it maps to. Thrown by handlers and translated to the
 * ARD error envelope by the central error middleware in app.ts.
 */
export class ApiException extends Error {
  readonly status: number;
  readonly errorCode: ErrorCode;

  constructor(status: number, errorCode: ErrorCode, message: string) {
    super(message);
    this.name = "ApiException";
    this.status = status;
    this.errorCode = errorCode;
  }
}

export const badRequest = (message: string) =>
  new ApiException(400, "INVALID_ARGUMENT", message);

export const notFound = (message: string) =>
  new ApiException(404, "NOT_FOUND", message);
