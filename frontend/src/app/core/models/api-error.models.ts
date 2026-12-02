export type ServerValidationErrors = Readonly<
  Record<string, readonly string[]>
>;

export interface ApiProblemDetails {
  readonly type?: string;
  readonly title?: string;
  readonly status?: number;
  readonly detail?: string;
  readonly instance?: string;
  readonly traceId?: string;
  readonly errors?: ServerValidationErrors;
}

export interface ParsedApiError {
  readonly status: number | null;
  readonly message: string;
  readonly traceId: string | null;
  readonly fieldErrors: ServerValidationErrors;
}

export interface ErrorNotification {
  readonly message: string;
  readonly traceId: string | null;
}
