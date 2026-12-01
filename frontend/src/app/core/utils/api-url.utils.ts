import { environment } from '../../../environments/environment';

const API_URL = new URL(environment.apiUrl);

const API_PATH = API_URL.pathname.replace(/\/+$/, '');

export function getApiPath(url: string): string | null {
  try {
    const requestUrl = new URL(url);

    if (!belongsToApi(requestUrl)) {
      return null;
    }

    return requestUrl.pathname
      .slice(API_PATH.length)
      .replace(/\/+$/, '')
      .toLowerCase();

  } catch {
    return null;
  }
}

function belongsToApi(requestUrl: URL): boolean {
  return requestUrl.origin === API_URL.origin
    && (
      requestUrl.pathname === API_PATH ||
      requestUrl.pathname.startsWith(`${API_PATH}/`)
    );
}
