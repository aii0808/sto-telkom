const crypto = require('crypto');

const SESSION_TTL_SECONDS = 60 * 60 * 12; // 12 jam

function getSigningSecret() {
  const secret =
    process.env.JWT_SECRET ||
    process.env.AUTH_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_KEY;

  if (!secret || secret === 'placeholder-anon-key') {
    // Fallback deterministic per-process secret jika env belum di-set saat dev lokal
    return crypto.createHash('sha256').update('sto-pyk-local-fallback-key').digest('hex');
  }
  return crypto.createHash('sha256').update(`sto-auth-v1:${secret}`).digest('hex');
}

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function base64UrlDecode(str) {
  const normalized = String(str).replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64').toString('utf8');
}

function signSessionToken(user) {
  if (!user || !user.id || !user.role) {
    throw new Error('Data user tidak lengkap untuk pembuatan token sesi');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      sub: user.id,
      role: String(user.role).toLowerCase().trim(),
      email: user.email || '',
      nama_lengkap: user.nama_lengkap || '',
      iat: nowSec,
      exp: nowSec + SESSION_TTL_SECONDS,
    })
  );

  const signature = base64UrlEncode(
    crypto.createHmac('sha256', getSigningSecret()).update(`${header}.${payload}`).digest()
  );

  return `${header}.${payload}.${signature}`;
}

function verifySessionToken(token) {
  if (!token || typeof token !== 'string') {
    return { valid: false, reason: 'Token kosong' };
  }

  const parts = token.trim().split('.');
  if (parts.length !== 3) {
    return { valid: false, reason: 'Format token tidak valid' };
  }

  const [header, payload, signature] = parts;
  const expectedSig = base64UrlEncode(
    crypto.createHmac('sha256', getSigningSecret()).update(`${header}.${payload}`).digest()
  );

  const sigBuf = Buffer.from(signature, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return { valid: false, reason: 'Signature token tidak valid' };
  }

  try {
    const decoded = JSON.parse(base64UrlDecode(payload));
    const nowSec = Math.floor(Date.now() / 1000);
    if (!decoded.sub || !decoded.role) {
      return { valid: false, reason: 'Payload token tidak lengkap' };
    }
    if (decoded.exp && nowSec > decoded.exp) {
      return { valid: false, reason: 'Sesi login telah kedaluwarsa' };
    }
    return { valid: true, payload: decoded };
  } catch {
    return { valid: false, reason: 'Payload token korup' };
  }
}

module.exports = {
  signSessionToken,
  verifySessionToken,
};
