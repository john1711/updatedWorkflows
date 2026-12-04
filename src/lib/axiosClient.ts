import axios from 'axios';
import { mockAdapter } from '@/mock/adapter';
import { currentIdentity } from '@/store/identityStore';

/** Relative by default, so the Vite proxy / nginx decides where /api/v2 lives. */
const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL as string) || '/api/v2';

/**
 * True when every call is answered by the in-browser mock (src/mock) rather
 * than a backend. `.env` leaves it false, so calls go through the Vite proxy
 * to the v2 API (C:/work/updatedWorkflowsAPI); set `VITE_USE_MOCK=true` to
 * work without one.
 */
export const USE_MOCK = import.meta.env.VITE_USE_MOCK === 'true';

const axiosClient = axios.create({ baseURL: API_BASE_URL, ...(USE_MOCK ? { adapter: mockAdapter } : {}) });

// Dev-server auth. Replace this interceptor with the shared bearer-token one
// when the app moves into icorev5; see src/store/identityStore.ts.
axiosClient.interceptors.request.use((config) => {
  const identity = currentIdentity();
  config.headers.set('x-role-id', String(identity.roleId));
  config.headers.set('x-user', identity.userName);
  return config;
});

/**
 * Serialises `filters` as the deepObject style the records endpoint declares:
 * `?filters[image_modality]=CT&filters[status]=Selected,QC%20Failed`.
 * Axios' default serialiser emits `filters%5Bx%5D` only for nested plain
 * objects and drops undefined/null, which is exactly what we want elsewhere.
 */
export function buildQuery(params: Record<string, unknown>): string {
  const search = new URLSearchParams();
  const append = (key: string, value: unknown) => {
    if (value === undefined || value === null || value === '') return;
    search.append(key, String(value));
  };
  for (const [key, value] of Object.entries(params)) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [inner, innerValue] of Object.entries(value as Record<string, unknown>)) {
        append(`${key}[${inner}]`, innerValue);
      }
    } else if (Array.isArray(value)) {
      append(key, value.join(','));
    } else {
      append(key, value);
    }
  }
  const qs = search.toString();
  return qs ? `?${qs}` : '';
}

export default axiosClient;
