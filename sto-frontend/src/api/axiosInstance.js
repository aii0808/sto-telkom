import axios from 'axios';

const ENV_API_URL = import.meta.env.VITE_API_URL ? String(import.meta.env.VITE_API_URL).trim() : '';

/**
 * Deteksi cepat apakah Backend Express tersedia untuk host saat ini.
 * Jika berjalan di produksi HTTPS (mis. Vercel) tanpa VITE_API_URL (atau masih mengarah ke localhost),
 * lewati panggilan localhost secara instan (0ms) agar langsung menggunakan jalur Supabase tanpa delay timeout.
 */
export const isBackendConfigured = () => {
  if (typeof window === 'undefined') return Boolean(ENV_API_URL);
  const isHttpsProd = window.location.protocol === 'https:';
  if (isHttpsProd) {
    if (!ENV_API_URL) return false;
    if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(ENV_API_URL)) return false;
  }
  return true;
};

const api = axios.create({
  baseURL: ENV_API_URL || 'http://localhost:5000/api',
  timeout: 10000,
  headers: {
    'Content-Type': 'application/json',
  }
});

// Request Interceptor: Short-circuit 0ms jika backend tidak dikonfigurasi + sisipkan Bearer token sesi
api.interceptors.request.use(
  (config) => {
    if (!isBackendConfigured()) {
      const offlineErr = new Error('Backend Express tidak dikonfigurasi untuk host produksi (langsung Supabase).');
      offlineErr.code = 'BACKEND_SKIPPED';
      return Promise.reject(offlineErr);
    }
    try {
      const raw = sessionStorage.getItem('sto_active_user');
      const user = raw ? JSON.parse(raw) : null;
      if (user && user.token) {
        config.headers.Authorization = `Bearer ${user.token}`;
      }
    } catch {}
    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

// Response Interceptor: Handle 401 session invalidation & connectivity
api.interceptors.response.use(
  (response) => {
    return response;
  },
  (error) => {
    if (error?.code === 'BACKEND_SKIPPED') {
      return Promise.reject(error);
    }
    if (!error.response) {
      console.warn('[Axios API] Server backend offline / tidak merespons. Menggunakan jalur fallback Supabase.');
    } else if (error.response.status === 401) {
      const reqUrl = String(error.config?.url || '');
      const isPublicAuthCall =
        reqUrl.includes('/auth/login') ||
        reqUrl.includes('/auth/register') ||
        reqUrl.includes('/auth/magic-login');
      if (!isPublicAuthCall && typeof window !== 'undefined') {
        try {
          sessionStorage.removeItem('sto_active_user');
          window.dispatchEvent(new Event('sto_auth_invalid'));
        } catch {}
      }
    }
    return Promise.reject(error);
  }
);

export default api;