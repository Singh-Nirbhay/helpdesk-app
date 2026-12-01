import { HttpErrorResponse } from '@angular/common/http';

import type {
  ParsedApiError,
  ServerValidationErrors
} from '../models/api-error.models';

export function parseApiError(error: unknown): ParsedApiError {
  if (!(error instanceof HttpErrorResponse)) {
    return {
      status: null,
      message: 'An unexpected error occurred.',
      traceId: null,
      fieldErrors: {}
    };
  }

  const status = error.status;
  const responseBody: unknown = error.error;

  const body = isRecord(responseBody)
    ? responseBody
    : {};

  return {
    status,
    message: resolveErrorMessage(status, body),
    traceId: isClientErrorStatus(status) || isServerErrorStatus(status)
      ? readNonEmptyString(body['traceId'])
      : null,
    fieldErrors: status === 400
      ? parseFieldErrors(body['errors'])
      : {}
  };
}

export function isGlobalHttpError(error: unknown): boolean {
  return error instanceof HttpErrorResponse
    && (
      error.status === 0 ||
      isServerErrorStatus(error.status)
    );
}

function resolveErrorMessage(
  status: number,
  body: Record<string, unknown>
): string {
  if (status === 0) {
    return 'Unable to connect to the server. Check your connection and try again.';
  }

  if (isServerErrorStatus(status)) {
    return 'An unexpected server error occurred. Please try again or contact support.';
  }

  if (isClientErrorStatus(status)) {
    const publicMessage =
      readNonEmptyString(body['detail']) ??
      readNonEmptyString(body['title']);

    if (publicMessage !== null) {
      return publicMessage;
    }
  }

  return getFallbackMessage(status);
}

function getFallbackMessage(status: number): string {
  switch (status) {
    case 400:
      return 'The request contains invalid information.';

    case 401:
      return 'Authentication is required.';

    case 403:
      return 'You do not have permission to perform this operation.';

    case 404:
      return 'The requested resource could not be found.';

    case 409:
      return 'The resource has changed. Reload it before trying again.';

    case 429:
      return 'Too many requests. Please try again later.';

    default:
      return 'The request could not be completed.';
  }
}

function parseFieldErrors(
  value: unknown
): ServerValidationErrors {
  if (!isRecord(value)) {
    return {};
  }

  const entries: Array<[string, readonly string[]]> = [];

  for (const [field, rawMessages] of Object.entries(value)) {
    const messages = parseErrorMessages(rawMessages);

    if (messages.length > 0) {
      entries.push([field, messages]);
    }
  }

  return Object.fromEntries(entries);
}

function parseErrorMessages(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const messages = value
    .map(readNonEmptyString)
    .filter((message): message is string => message !== null);

  return [...new Set(messages)];
}

function isRecord(
  value: unknown
): value is Record<string, unknown> {
  return typeof value === 'object'
    && value !== null
    && !Array.isArray(value);
}

function readNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();

  return trimmed.length > 0 ? trimmed : null;
}

function isClientErrorStatus(status: number): boolean {
  return status >= 400 && status <= 499;
}

function isServerErrorStatus(status: number): boolean {
  return status >= 500 && status <= 599;
}
