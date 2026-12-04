import { AxiosError, AxiosHeaders, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios';

import { handle, MockHttpError } from './server';

/** Strip this prefix so routes read like the design's endpoint tables. */
const API_PREFIX = /^\/api\/v2(?=\/|$)/;

/** Enough latency that loading states are visible, little enough not to annoy. */
const LATENCY_MS = 180;

function resolvePath(config: InternalAxiosRequestConfig): { path: string; query: URLSearchParams } {
  const base = config.baseURL ?? '';
  const raw = config.url ?? '';
  const full = /^https?:\/\//.test(raw) ? new URL(raw).pathname + new URL(raw).search : `${base}${raw}`;
  const [pathPart, search = ''] = full.split('?');
  const query = new URLSearchParams(search);
  // `params` (used by the studies lookup) on top of any inline query.
  for (const [k, v] of Object.entries((config.params ?? {}) as Record<string, unknown>)) {
    if (v !== undefined && v !== null && v !== '') query.set(k, String(v));
  }
  return { path: pathPart.replace(API_PREFIX, '') || '/', query };
}

/**
 * axios adapter that answers from the in-browser mock instead of the network.
 * Identity comes from the same `x-user` / `x-role-id` headers the dev server
 * reads, so the role switcher drives the mock exactly as it drives a backend.
 */
export const mockAdapter: AxiosAdapter = async (config) => {
  const headers = AxiosHeaders.from(config.headers as AxiosHeaders);
  const { path, query } = resolvePath(config);
  let body: Record<string, unknown> = {};
  if (typeof config.data === 'string' && config.data) {
    try {
      body = JSON.parse(config.data) as Record<string, unknown>;
    } catch {
      body = {};
    }
  } else if (config.data && typeof config.data === 'object') {
    body = config.data as Record<string, unknown>;
  }

  await new Promise((r) => setTimeout(r, LATENCY_MS));

  const request = {
    method: (config.method ?? 'get').toUpperCase(),
    path,
    query,
    body,
    user: {
      userName: String(headers.get('x-user') ?? 'anonymous'),
      roleId: Number(headers.get('x-role-id') ?? 0),
    },
  };

  try {
    const res = handle(request);
    // Round-trip so the app never holds a reference into the mock's tables.
    const data = JSON.parse(JSON.stringify(res.data ?? null));
    return { data, status: res.status, statusText: 'OK', headers: {}, config, request: {} };
  } catch (err) {
    const status = err instanceof MockHttpError ? err.status : 500;
    const data = err instanceof MockHttpError
      ? err.body
      : { code: 'INDX000', description: (err as Error)?.message ?? 'mock failure', locked: false };
    if (!(err instanceof MockHttpError)) console.error('[mock api]', err);
    const response = { data, status, statusText: String(status), headers: {}, config, request: {} };
    throw new AxiosError(`Request failed with status code ${status}`, AxiosError.ERR_BAD_RESPONSE, config, {}, response);
  }
};
