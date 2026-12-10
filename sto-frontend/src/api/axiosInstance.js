import axios from 'axios';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || 'http://localhost:5000/api',
  timeout: 15000,
  headers: {
    'Content-Type': 'application/json',
  }
});

// Request Interceptor: Attach Auth Token or Session
api.interceptors.request.use(
  (config) => {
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

// Response Interceptor: Format errors, handle 401 session invalidation & connectivity
api.interceptors.response.use(
  (response) => {
    return response;
  },
  (error) => {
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