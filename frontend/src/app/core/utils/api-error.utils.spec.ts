import { HttpErrorResponse } from '@angular/common/http';

import { describe, expect, it } from 'vitest';

import {
  isGlobalHttpError,
  parseApiError
} from './api-error.utils';

function httpError(
  status: number,
  body: unknown = null
): HttpErrorResponse {
  return new HttpErrorResponse({
    status,
    error: body
  });
}

describe('parseApiError', () => {
  it('parses a validation problem with field errors', () => {
    const error = httpError(400, {
      title: 'One or more validation errors occurred.',
      status: 400,
      traceId: 'trace-123',
      errors: {
        title: ['Title is required.'],
        categoryId: ['Select a valid category.']
      }
    });

    expect(parseApiError(error)).toEqual({
      status: 400,
      message: 'One or more validation errors occurred.',
      traceId: 'trace-123',
      fieldErrors: {
        title: ['Title is required.'],
        categoryId: ['Select a valid category.']
      }
    });
  });

  it('prefers detail over title for a business error', () => {
    const error = httpError(403, {
      title: 'Forbidden',
      detail: 'You cannot update this ticket.'
    });

    const parsed = parseApiError(error);

    expect(parsed.message)
      .toBe('You cannot update this ticket.');

    expect(parsed.fieldErrors).toEqual({});
  });

  it('preserves the invalid-credentials message', () => {
    const error = httpError(401, {
      title: 'Unauthorized',
      detail: 'Invalid email or password.'
    });

    expect(parseApiError(error).message)
      .toBe('Invalid email or password.');
  });

  it('uses the actual HTTP status instead of the body status', () => {
    const error = httpError(500, {
      status: 400,
      detail: 'Private database exception',
      traceId: 'trace-123',
      errors: {
        title: ['Rejected']
      }
    });

    expect(parseApiError(error)).toEqual({
      status: 500,
      message: 'An unexpected server error occurred. Please try again or contact support.',
      traceId: 'trace-123',
      fieldErrors: {}
    });
  });

  it('returns a safe message for a network failure', () => {
    const error = httpError(
      0,
      new ProgressEvent('error')
    );

    expect(parseApiError(error)).toEqual({
      status: 0,
      message: 'Unable to connect to the server. Check your connection and try again.',
      traceId: null,
      fieldErrors: {}
    });
  });

  it.each([
    null,
    '<html>Proxy error</html>',
    'Plain text error',
    [],
    123
  ])('handles malformed response body %#', body => {
    const parsed = parseApiError(
      httpError(400, body)
    );

    expect(parsed).toEqual({
      status: 400,
      message: 'The request contains invalid information.',
      traceId: null,
      fieldErrors: {}
    });
  });

  it('normalizes malformed and duplicate validation messages', () => {
    const error = httpError(400, {
      errors: {
        title: [
          'Title is required.',
          '',
          '   ',
          null,
          123,
          ' Title is required. ',
          'Maximum length exceeded.'
        ],
        categoryId: 'Invalid category',
        description: [null, '']
      }
    });

    expect(parseApiError(error).fieldErrors).toEqual({
      title: [
        'Title is required.',
        'Maximum length exceeded.'
      ]
    });
  });

  it('preserves unmatched validation keys', () => {
    const error = httpError(400, {
      errors: {
        registration: [
          'Registration could not be completed.'
        ],
        rowVersion: [
          'RowVersion is required.'
        ],
        request: [
          'At least one update field must be provided.'
        ]
      }
    });

    expect(parseApiError(error).fieldErrors).toEqual({
      registration: [
        'Registration could not be completed.'
      ],
      rowVersion: [
        'RowVersion is required.'
      ],
      request: [
        'At least one update field must be provided.'
      ]
    });
  });

  it('ignores field errors for non-validation statuses', () => {
    const error = httpError(409, {
      detail: 'The ticket has changed.',
      errors: {
        title: ['Unexpected error']
      }
    });

    expect(parseApiError(error).fieldErrors)
      .toEqual({});
  });

  it('ignores malformed trace IDs and blank messages', () => {
    const error = httpError(400, {
      title: ' ',
      detail: null,
      traceId: 123
    });

    const parsed = parseApiError(error);

    expect(parsed.traceId).toBeNull();

    expect(parsed.message)
      .toBe('The request contains invalid information.');
  });

  it('does not expose ordinary JavaScript exception messages', () => {
    const error = new Error(
      'Private implementation details'
    );

    expect(parseApiError(error)).toEqual({
      status: null,
      message: 'An unexpected error occurred.',
      traceId: null,
      fieldErrors: {}
    });
  });

  it('handles a response-parsing failure with a 2xx status', () => {
    const error = httpError(200, {
      error: 'JSON parsing failure'
    });

    const parsed = parseApiError(error);

    expect(parsed.status).toBe(200);

    expect(parsed.message)
      .toBe('The request could not be completed.');
  });
});

describe('isGlobalHttpError', () => {
  it.each([0, 500, 502, 503, 599])(
    'classifies status %i as globally owned',
    status => {
      expect(isGlobalHttpError(httpError(status)))
        .toBe(true);
    }
  );

  it.each([200, 400, 401, 403, 404, 409, 429])(
    'classifies status %i as non-global',
    status => {
      expect(isGlobalHttpError(httpError(status)))
        .toBe(false);
    }
  );

  it('does not classify JavaScript exceptions as HTTP failures', () => {
    expect(isGlobalHttpError(new Error('Unexpected error')))
      .toBe(false);
  });
});
