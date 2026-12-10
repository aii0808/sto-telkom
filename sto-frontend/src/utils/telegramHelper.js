/**
 * ============================================================================
 * TELEGRAM NOTIFICATION DISPATCHER (Strict Backend Relay via Express API)
 * ============================================================================
 * Seluruh pengiriman pesan Telegram dirutekan ke Backend Express (/api/telegram/send)
 * agar token bot Telegram tetap aman di environment server dan tidak bocor di client bundle.
 * ============================================================================
 */

export const TELEGRAM_SEPARATOR = '━━━━━━━━━━━━━━━━━━━━';
export const TELEGRAM_MAX_LENGTH = 4000;

/**
 * Sanitasi karakter khusus HTML Telegram (&, <, >, ") untuk mencegah
 * error 400 Bad Request: can't parse entities.
 */
export const escTelegramHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/**
 * Pemotongan aman pesan HTML Telegram (maksimal 4000 karakter) tanpa merusak
 * tag HTML yang sedang terbuka.
 */
export const truncateTelegramMessage = (text, maxLength = TELEGRAM_MAX_LENGTH) => {
  const str = String(text ?? '');
  if (str.length <= maxLength) return str;

  const suffix = '\n\n<i>...(Pesan diringkas karena melebihi batas panjang Telegram)</i>';
  const allowedTags = new Set(['b', 'strong', 'i', 'em', 'u', 'ins', 's', 'strike', 'del', 'code', 'pre', 'a', 'blockquote', 'tg-spoiler']);

  const buildTruncated = (limit) => {
    let cut = str.slice(0, Math.max(0, limit)).replace(/<[^>]*$/, '');
    const lastNewline = cut.lastIndexOf('\n');
    if (lastNewline > limit * 0.6) {
      cut = cut.slice(0, lastNewline);
    }

    const stack = [];
    const tagRegex = /<\/?([a-zA-Z0-9-]+)(?:\s[^>]*)?>/g;
    let match;
    while ((match = tagRegex.exec(cut)) !== null) {
      const full = match[0];
      const tag = match[1].toLowerCase();
      if (!allowedTags.has(tag)) continue;
      if (full.startsWith('</')) {
        const idx = stack.lastIndexOf(tag);
        if (idx !== -1) stack.splice(idx, 1);
      } else if (!full.endsWith('/>')) {
        stack.push(tag);
      }
    }

    let closingTags = '';
    for (let i = stack.length - 1; i >= 0; i--) {
      closingTags += `</${stack[i]}>`;
    }

    return `${cut}${closingTags}${suffix}`;
  };

  let limit = Math.max(50, maxLength - suffix.length - 40);
  let result = buildTruncated(limit);
  while (result.length > maxLength && limit > 20) {
    limit -= Math.max(40, result.length - maxLength + 20);
    result = buildTruncated(limit);
  }
  return result.length <= maxLength ? result : result.slice(0, maxLength);
};

/**
 * Format nomor telepon menjadi tautan ramah klik (tel: & WhatsApp) yang sudah di-escape.
 */
export const formatTelegramPhoneLinks = (rawPhone) => {
  const raw = String(rawPhone || '').trim();
  const digits = raw.replace(/[^0-9]/g, '');
  if (!raw || digits.length < 6) {
    return 'Belum terdata';
  }
  let out = `<a href="${escTelegramHtml(`tel:${digits}`)}">${escTelegramHtml(raw)}</a>`;
  if (digits.startsWith('08') || digits.startsWith('628')) {
    const waDigits = digits.startsWith('0') ? `62${digits.slice(1)}` : digits;
    out += ` | <a href="${escTelegramHtml(`https://wa.me/${waDigits}`)}">Chat WA</a>`;
  }
  return out;
};

/**
 * Bangun tautan Google Maps aman dari koordinat GPS atau alamat teks.
 */
export const formatTelegramMapsUrl = (latitude, longitude, address = '') => {
  const latNum = Number(latitude);
  const lngNum = Number(longitude);
  if (
    latitude !== null &&
    latitude !== undefined &&
    latitude !== '' &&
    longitude !== null &&
    longitude !== undefined &&
    longitude !== '' &&
    Number.isFinite(latNum) &&
    Number.isFinite(lngNum)
  ) {
    return `https://www.google.com/maps?q=${encodeURIComponent(`${latNum},${lngNum}`)}`;
  }
  const cleanAddr = String(address || '').trim();
  if (cleanAddr && cleanAddr !== '-' && cleanAddr !== 'Alamat belum terdata') {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(cleanAddr)}`;
  }
  return '';
};

export const isOpenPoolTechnician = (teknisiId, teknisiNama = '') => {
  const cleanName = String(teknisiNama || '').trim().toLowerCase();
  if (cleanName.includes('siaga pool')) return true;
  if (teknisiId === null || teknisiId === undefined || teknisiId === '') return true;
  const parsedId = Number(teknisiId);
  return Number.isNaN(parsedId) || parsedId === 0 || parsedId === 99;
};

/**
 * Bangun template pesan Telegram SPK Tiket Baru dengan deteksi otomatis Open Pool vs Penugasan Langsung.
 */
export const buildNewTicketTelegramMessage = ({
  tugas = {},
  odpKode = 'Titik ODP Belum Ditentukan',
  teknisiId = null,
  teknisiNama = '',
  latitude = null,
  longitude = null,
  address = '',
  portalUrl = 'https://sto-telkom.vercel.app'
}) => {
  const isOpenPool = isOpenPoolTechnician(teknisiId ?? tugas.teknisi_id, teknisiNama);
  const cleanAddress = address || tugas.lokasi || 'Alamat belum terdata';
  const mapsUrl = formatTelegramMapsUrl(latitude, longitude, cleanAddress);
  const kontakHtml = formatTelegramPhoneLinks(tugas.pelanggan_telp);

  const headerLine = isOpenPool
    ? `🚨 <b>[TELKOM AKSES STO PAYAKUMBUH — SPK BARU]</b>`
    : `📌 <b>[TELKOM AKSES STO PAYAKUMBUH — PENUGASAN LANGSUNG]</b>`;

  const statusLine = isOpenPool
    ? `📊 <b>Status:</b> <code>OPEN POOL — Menunggu Klaim Teknisi</code>`
    : `👷 <b>Teknisi Ditugaskan:</b> ${escTelegramHtml(teknisiNama || 'Teknisi Lapangan')}\n📊 <b>Status:</b> <code>ASSIGNED — Menunggu Pengerjaan</code>`;

  return truncateTelegramMessage([
    headerLine,
    TELEGRAM_SEPARATOR,
    `📋 <b>Tiket:</b> #${escTelegramHtml(tugas.id)} • <b>${escTelegramHtml(tugas.jenis_kerja || 'Penugasan Lapangan')}</b>`,
    `🔌 <b>ODP Target:</b> <code>${escTelegramHtml(odpKode)}</code>`,
    `👤 <b>Pelanggan:</b> ${escTelegramHtml(tugas.pelanggan_nama || 'Pelanggan Belum Terdata')}`,
    `📞 <b>Kontak:</b> ${kontakHtml}`,
    `📍 <b>Alamat:</b> ${escTelegramHtml(cleanAddress)}${mapsUrl ? ` (<a href="${escTelegramHtml(mapsUrl)}">Buka Maps</a>)` : ''}`,
    tugas.keterangan ? `📝 <b>Instruksi NOC:</b> ${escTelegramHtml(tugas.keterangan)}` : null,
    statusLine,
    `⏱️ <b>Target SLA:</b> &lt; 3 Jam (Prioritas Operasional)`,
    TELEGRAM_SEPARATOR,
    `👉 <a href="${escTelegramHtml(portalUrl)}">Buka Detail Tiket di Portal</a>`
  ].filter(Boolean).join('\n'));
};

export const sendTelegramAlert = async (text, options = {}) => {
  if (!text) return false;
  const safeText = truncateTelegramMessage(text);
  const envUrl = import.meta.env.VITE_API_URL;
  // Lewati panggilan localhost saat berjalan di produksi HTTPS tanpa VITE_API_URL agar tidak menambah latensi timeout
  if (!envUrl && typeof window !== 'undefined' && window.location.protocol === 'https:') {
    return false;
  }
  const apiBase = (envUrl || 'http://localhost:5000/api').replace(/\/+$/, '');

  const headers = { 'Content-Type': 'application/json' };
  try {
    const raw = sessionStorage.getItem('sto_active_user');
    const user = raw ? JSON.parse(raw) : null;
    if (user?.token) {
      headers.Authorization = `Bearer ${user.token}`;
    }
  } catch { /* abaikan */ }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);

    const res = await fetch(`${apiBase}/telegram/send`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        text: safeText,
        options: {
          disable_web_page_preview: true,
          ...options
        }
      }),
      signal: controller.signal
    });
    clearTimeout(timer);

    if (res.ok) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
};

export default sendTelegramAlert;
