const express = require('express');
const cors = require('cors');

const authRoutes = require('./routes/authRoutes');
const tugasRoutes = require('./routes/tugasRoutes');
const permohonanRoutes = require('./routes/permohonanRoutes');
const laporanRoutes = require('./routes/laporanRoutes');
const barangRoutes = require('./routes/barangRoutes');
const odpRoutes = require('./routes/odpRoutes');
const telegramRoutes = require('./routes/telegramRoutes');
const trackingRoutes = require('./routes/trackingRoutes');
const userRoutes = require('./routes/userRoutes');

const app = express();
app.disable('x-powered-by');

// 1. Security Headers (Anti Clickjacking, MIME-Sniffing, Referrer Leak)
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(self)');
  next();
});

// 2. CORS Allowlist (Vercel production + localhost dev + env CORS_ORIGINS)
const defaultAllowedOrigins = [
  'https://sto-telkom.vercel.app',
  'http://localhost:5173',
  'http://localhost:4173',
  'http://127.0.0.1:5173'
];
const envOrigins = String(process.env.CORS_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const allowedOrigins = new Set([...defaultAllowedOrigins, ...envOrigins]);

app.use(cors({
  origin: (origin, callback) => {
    // Izinkan request server-to-server (tanpa Origin) atau origin terdaftar / preview Vercel
    if (!origin || allowedOrigins.has(origin) || /^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(origin)) {
      return callback(null, true);
    }
    return callback(new Error('Origin tidak diizinkan oleh kebijakan CORS STO.'));
  },
  credentials: true
}));

// 3. Lightweight In-Memory Rate Limiter untuk Endpoint Autentikasi (Anti Brute-Force)
const authRateMap = new Map();
const authRateLimiter = (req, res, next) => {
  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
  const now = Date.now();
  const windowMs = 60 * 1000; // 1 menit
  const maxAttempts = 20;

  const entry = authRateMap.get(ip);
  if (!entry || now > entry.resetAt) {
    authRateMap.set(ip, { count: 1, resetAt: now + windowMs });
    return next();
  }
  entry.count += 1;
  if (entry.count > maxAttempts) {
    return res.status(429).json({
      success: false,
      status: 'error',
      message: 'Terlalu banyak percobaan autentikasi. Coba lagi dalam 1 menit.'
    });
  }
  return next();
};

// Bersihkan entri rate limiter kadaluarsa berkala agar tidak memakan RAM
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of authRateMap.entries()) {
    if (now > v.resetAt) authRateMap.delete(k);
  }
}, 5 * 60 * 1000).unref();

// 4. JSON Parser (limit 15mb untuk foto bukti BASTP terkompresi)
app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ limit: '15mb', extended: true }));

// Health Check
app.get('/', (req, res) => {
  res.json({
    status: 'success',
    pesan: 'Server API STO Telkom Akses Payakumbuh Aktif!',
    waktu: new Date().toISOString()
  });
});

// Rute API
app.use('/api/auth', authRateLimiter, authRoutes);
app.use('/api/tugas', tugasRoutes);
app.use('/api/barang', barangRoutes);
app.use('/api/permohonan', permohonanRoutes);
app.use('/api/odp', odpRoutes);
app.use('/api/telegram', telegramRoutes);
app.use('/api/tracking', trackingRoutes);
app.use('/api/laporan', laporanRoutes);
app.use('/api/users', userRoutes);

// Global Error Handler (Mencegah kebocoran stack trace ke client)
app.use((err, req, res, _next) => {
  const statusCode = err?.status || 500;
  return res.status(statusCode).json({
    success: false,
    status: 'error',
    message: err?.message || 'Terjadi kesalahan internal pada server STO.'
  });
});

module.exports = app;