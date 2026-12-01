import { describe, expect, it } from 'vitest';

import { environment } from '../../../environments/environment';
import { getApiPath } from './api-url.utils';

describe('getApiPath', () => {
  const apiUrl = environment.apiUrl.replace(/\/+$/, '');
  const apiOrigin = new URL(apiUrl).origin;

  it('returns the path relative to the API base', () => {
    expect(getApiPath(`${apiUrl}/tickets`))
      .toBe('/tickets');
  });

  it('accepts the exact API base URL', () => {
    expect(getApiPath(apiUrl)).toBe('');
  });

  it('normalizes endpoint casing and trailing slashes', () => {
    expect(getApiPath(`${apiUrl}/Auth/Login/`))
      .toBe('/auth/login');
  });

  it('excludes query parameters and fragments', () => {
    expect(
      getApiPath(`${apiUrl}/tickets/1?view=detail#section`)
    ).toBe('/tickets/1');
  });

  it('rejects an unrelated origin', () => {
    expect(
      getApiPath('https://example.invalid/api/tickets')
    ).toBeNull();
  });

  it('rejects a similar but unrelated API path', () => {
    expect(
      getApiPath(`${apiUrl}-other/tickets`)
    ).toBeNull();
  });

  it('rejects an unrelated path on the same origin', () => {
    expect(
      getApiPath(`${apiOrigin}/assets/config.json`)
    ).toBeNull();
  });

  it('rejects a different protocol', () => {
    const url = new URL(`${apiUrl}/tickets`);

    url.protocol = url.protocol === 'https:'
      ? 'http:'
      : 'https:';

    expect(getApiPath(url.href)).toBeNull();
  });

  it('rejects a different port', () => {
    const url = new URL(`${apiUrl}/tickets`);

    url.port = url.port === '65535'
      ? '65534'
      : '65535';

    expect(getApiPath(url.href)).toBeNull();
  });

  it('rejects relative URLs under the existing URL contract', () => {
    expect(getApiPath('/api/tickets')).toBeNull();
  });

  it('handles an invalid URL without throwing', () => {
    expect(getApiPath('not-a-valid-url')).toBeNull();
  });
});
