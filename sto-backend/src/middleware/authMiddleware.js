const supabase = require('../config/supabaseClient');
const { verifySessionToken } = require('../utils/authToken');
const { errorResponse } = require('../utils/responseHelper');

/**
 * Middleware Autentikasi:
 * Memvalidasi Bearer token yang ditandatangani server (HMAC-SHA256)
 * dan memastikan akun masih ada serta berstatus Verified di Supabase.
 */
async function verifyAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization || req.headers.Authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

    if (!token) {
      return errorResponse(res, 401, 'Akses ditolak. Silakan login terlebih dahulu.');
    }

    const result = verifySessionToken(token);
    if (!result.valid) {
      return errorResponse(res, 401, result.reason || 'Token sesi tidak valid atau sudah kedaluwarsa.');
    }

    // Validasi user aktual dari database agar role/status tidak bisa dipalsukan
    const { data: dbUser, error } = await supabase
      .from('users')
      .select('id, nama_lengkap, email, role, status_verifikasi, telegram_chat_id, username_telegram')
      .eq('id', result.payload.sub)
      .single();

    if (error || !dbUser) {
      return errorResponse(res, 401, 'Akun sesi tidak ditemukan atau telah dinonaktifkan.');
    }

    const verifStatus = String(dbUser.status_verifikasi || 'Verified').toLowerCase().trim();
    if (verifStatus === 'pending approval' || verifStatus === 'rejected' || verifStatus === 'ditolak') {
      return errorResponse(res, 403, 'Akun Anda belum terverifikasi atau telah ditolak oleh Pimpinan.');
    }

    req.user = {
      id: dbUser.id,
      nama_lengkap: dbUser.nama_lengkap,
      email: dbUser.email,
      role: String(dbUser.role || '').toLowerCase().trim(),
      status_verifikasi: dbUser.status_verifikasi || 'Verified',
      telegram_chat_id: dbUser.telegram_chat_id || null,
      username_telegram: dbUser.username_telegram || null,
    };

    return next();
  } catch (err) {
    return errorResponse(res, 401, 'Gagal memverifikasi sesi login.', err.message);
  }
}

/**
 * Middleware Otorisasi Role:
 * Membatasi endpoint hanya untuk role tertentu (mis. 'pimpinan', 'gudang', 'teknisi').
 */
function requireRole(...allowedRoles) {
  const normalizedAllowed = allowedRoles.map((r) => String(r).toLowerCase().trim());
  return (req, res, next) => {
    if (!req.user || !req.user.role) {
      return errorResponse(res, 401, 'Sesi tidak terautentikasi.');
    }
    if (!normalizedAllowed.includes(req.user.role)) {
      return errorResponse(
        res,
        403,
        `Akses ditolak. Peran "${req.user.role}" tidak memiliki izin untuk aksi ini.`
      );
    }
    return next();
  };
}

module.exports = {
  verifyAuth,
  requireRole,
};
