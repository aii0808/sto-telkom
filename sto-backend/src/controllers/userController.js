const supabase = require('../config/supabaseClient');
const { successResponse, errorResponse } = require('../utils/responseHelper');

const ALLOWED_STATUS_VERIFIKASI = ['Verified', 'Pending Approval', 'Rejected'];
const ALLOWED_ROLES = ['pimpinan', 'teknisi', 'gudang'];

// 1. Update data atau status verifikasi akun pegawai (PATCH /api/users/:id)
exports.updateUser = async (req, res) => {
  const { id } = req.params;
  const parsedId = parseInt(id, 10);

  if (isNaN(parsedId) || parsedId <= 0) {
    return errorResponse(res, 400, 'ID user tidak valid');
  }

  const { data: existingUser, error: findErr } = await supabase
    .from('users')
    .select('id, nama_lengkap, email, role, status_verifikasi')
    .eq('id', parsedId)
    .single();

  if (findErr || !existingUser) {
    return errorResponse(res, 404, 'Akun pegawai tidak ditemukan di sistem STO');
  }

  const { status_verifikasi, nama_lengkap, role, telegram_chat_id, username_telegram } = req.body || {};
  const updatePayload = {};

  if (status_verifikasi !== undefined) {
    const cleanStatus = String(status_verifikasi).trim();
    if (!ALLOWED_STATUS_VERIFIKASI.includes(cleanStatus)) {
      return errorResponse(res, 400, 'Status verifikasi tidak valid (gunakan Verified, Pending Approval, atau Rejected)');
    }
    updatePayload.status_verifikasi = cleanStatus;
  }

  if (nama_lengkap !== undefined) {
    const cleanName = String(nama_lengkap).trim();
    if (!cleanName) {
      return errorResponse(res, 400, 'Nama lengkap tidak boleh kosong');
    }
    updatePayload.nama_lengkap = cleanName;
  }

  if (role !== undefined) {
    const cleanRole = String(role).toLowerCase().trim();
    if (!ALLOWED_ROLES.includes(cleanRole)) {
      return errorResponse(res, 400, 'Role pegawai tidak valid (pimpinan, teknisi, atau gudang)');
    }
    updatePayload.role = cleanRole;
  }

  if (telegram_chat_id !== undefined) {
    updatePayload.telegram_chat_id = telegram_chat_id ? String(telegram_chat_id).trim() : null;
  }

  if (username_telegram !== undefined) {
    updatePayload.username_telegram = username_telegram ? String(username_telegram).trim() : null;
  }

  if (Object.keys(updatePayload).length === 0) {
    return errorResponse(res, 400, 'Tidak ada field valid yang dikirim untuk diperbarui');
  }

  const { data: updatedUser, error: updateErr } = await supabase
    .from('users')
    .update(updatePayload)
    .eq('id', parsedId)
    .select('id, nama_lengkap, email, role, status_verifikasi, telegram_chat_id, username_telegram')
    .single();

  if (updateErr) {
    return errorResponse(res, 500, 'Gagal memperbarui data akun pegawai', updateErr.message);
  }

  return successResponse(res, 200, 'Data akun pegawai berhasil diperbarui', updatedUser, {
    user: updatedUser,
  });
};

// 2. Tolak pendaftaran atau hapus akun pegawai (DELETE /api/users/:id)
exports.deleteUser = async (req, res) => {
  const { id } = req.params;
  const parsedId = parseInt(id, 10);

  if (isNaN(parsedId) || parsedId <= 0) {
    return errorResponse(res, 400, 'ID user tidak valid');
  }

  const { data: existingUser, error: findErr } = await supabase
    .from('users')
    .select('id, nama_lengkap, role, status_verifikasi')
    .eq('id', parsedId)
    .single();

  if (findErr || !existingUser) {
    return errorResponse(res, 404, 'Akun pegawai tidak ditemukan di sistem STO');
  }

  if (existingUser.role === 'pimpinan' && existingUser.status_verifikasi !== 'Pending Approval') {
    return errorResponse(res, 403, 'Akun pimpinan aktif tidak dapat dihapus melalui endpoint ini');
  }

  const { data: deletedRows, error: deleteErr } = await supabase
    .from('users')
    .delete()
    .eq('id', parsedId)
    .select('id, nama_lengkap, email, role');

  if (deleteErr) {
    if (deleteErr.code === '23503') {
      return errorResponse(
        res,
        409,
        'Akun pegawai tidak dapat dihapus karena masih memiliki riwayat penugasan aktif di database'
      );
    }
    return errorResponse(res, 500, 'Gagal menghapus akun pegawai dari database', deleteErr.message);
  }

  return successResponse(
    res,
    200,
    `Akun ${existingUser.nama_lengkap} berhasil dihapus dari sistem`,
    deletedRows?.[0] || { id: parsedId }
  );
};
