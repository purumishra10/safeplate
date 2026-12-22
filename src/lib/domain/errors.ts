export type ErrorCode =
  | "ALLERGEN_BLOCKED"
  | "DIET_VIOLATION"
  | "RESTAURANT_CLOSED"
  | "CART_CONFLICT"
  | "BUDGET_EXCEEDED"
  | "CONFIRMATION_INVALID"
  | "HIGH_VALUE_CONFIRMATION_REQUIRED"
  | "NOT_CANCELLABLE"
  | "NOT_FOUND"
  | "VALIDATION"
  | "UNAUTHORIZED"
  | "RATE_LIMITED";

export interface ErrorEnvelope {
  error: {
    code: ErrorCode;
    message: string;
    details?: unknown;
  };
}

export class DomainError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: unknown;

  constructor(
    code: ErrorCode,
    message: string,
    status = 400,
    details?: unknown
  ) {
    super(message);
    this.name = "DomainError";
    this.code = code;
    this.status = status;
    this.details = details;
  }

  toEnvelope(): ErrorEnvelope {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.details !== undefined ? { details: this.details } : {}),
      },
    };
  }
}

export function errorEnvelope(
  code: ErrorCode,
  message: string,
  details?: unknown
): ErrorEnvelope {
  return {
    error: {
      code,
      message,
      ...(details !== undefined ? { details } : {}),
    },
  };
}
