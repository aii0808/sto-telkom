const supabase = require('../config/supabaseClient');

const DEFAULT_BUCKET = 'bukti-foto';

const MIME_TO_EXT = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

/**
 * Mengunggah gambar Base64 Data URL ke Supabase Storage dan mengembalikan Public URL.
 * Jika input sudah berupa URL http/https, kembalikan langsung tanpa upload ulang.
 * Jika upload ke Storage gagal, catat warning dan fallback aman ke input awal.
 */
async function uploadBase64ToStorage(base64Str, storagePath, bucket = DEFAULT_BUCKET) {
  if (!base64Str || typeof base64Str !== 'string') {
    return null;
  }

  const trimmed = base64Str.trim();
  if (!trimmed) {
    return null;
  }

  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }

  const match = trimmed.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s);
  if (!match) {
    return trimmed;
  }

  const mimeType = match[1].toLowerCase();
  const base64Data = match[2];
  const ext = MIME_TO_EXT[mimeType] || 'jpg';
  const finalPath = storagePath.replace(/\.[a-z0-9]+$/i, `.${ext}`);

  try {
    const buffer = Buffer.from(base64Data, 'base64');
    if (!buffer || buffer.length === 0) {
      return null;
    }

    const { error: uploadErr } = await supabase.storage
      .from(bucket)
      .upload(finalPath, buffer, {
        contentType: mimeType,
        upsert: true,
      });

    if (uploadErr) {
      console.warn(`[StorageHelper] Gagal upload ke ${bucket}/${finalPath}: ${uploadErr.message}`);
      return trimmed;
    }

    const { data: publicUrlData } = supabase.storage
      .from(bucket)
      .getPublicUrl(finalPath);

    return publicUrlData?.publicUrl || trimmed;
  } catch (err) {
    console.warn(`[StorageHelper] Exception upload ${bucket}/${finalPath}: ${err.message}`);
    return trimmed;
  }
}

module.exports = {
  uploadBase64ToStorage,
};
