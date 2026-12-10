const supabase = require('../config/supabaseClient');
const { successResponse, errorResponse } = require('../utils/responseHelper');
const telegramService = require('../services/telegramService');

// 1. Ambil semua barang di inventaris gudang
exports.getAllBarang = async (req, res) => {
  const { data, error } = await supabase
    .from('barang')
    .select('*')
    .order('nama_barang', { ascending: true });

  if (error) {
    return errorResponse(res, 500, 'Gagal mengambil data barang dari database', error.message);
  }

  // Single Source of Truth: Jika tabel kosong ([]), kembalikan [] apa adanya tanpa fallback mock data
  const barangList = Array.isArray(data) ? data : [];
  return successResponse(res, 200, 'Data barang berhasil diambil', barangList, { barang: barangList });
};

// 2. Tambah master barang baru ke gudang (CRUD Create dengan Akumulasi Stok jika Nama Barang Sama)
exports.createBarang = async (req, res) => {
  const { nama_barang, stok, satuan } = req.body;

  if (!nama_barang || stok === undefined || !satuan) {
    return errorResponse(res, 400, 'Nama barang, stok, dan satuan wajib diisi');
  }

  const parsedStok = parseInt(stok, 10);
  if (isNaN(parsedStok) || parsedStok < 0) {
    return errorResponse(res, 400, 'Stok harus berupa angka bilangan bulat non-negatif');
  }

  const cleanName = String(nama_barang).trim();

  // 1. Cek apakah barang dengan nama yang sama persis sudah ada di database (Case-Insensitive)
  const { data: existingList } = await supabase
    .from('barang')
    .select('*')
    .ilike('nama_barang', cleanName);

  if (existingList && existingList.length > 0) {
    const existing = existingList[0];
    const newStok = (Number(existing.stok) || 0) + parsedStok;

    const { data: updated, error: updateErr } = await supabase
      .from('barang')
      .update({ stok: newStok, satuan: String(satuan).trim() || existing.satuan })
      .eq('id', existing.id)
      .select()
      .single();

    if (updateErr) {
      return errorResponse(res, 500, 'Gagal memperbarui stok barang yang sudah ada', updateErr.message);
    }

    try {
      await telegramService.kirimKeGrup(`📦 <b>PENAMBAHAN STOK GUDANG</b>\nBarang: ${telegramService.esc(updated.nama_barang)}\nTambahan: +${parsedStok} ${telegramService.esc(updated.satuan)}\nTotal Stok: ${updated.stok} ${telegramService.esc(updated.satuan)}\nPetugas: Petugas Gudang`);
    } catch (tgErr) {
      console.warn('[Telegram Stock Update Notice]', tgErr.message);
    }

    return successResponse(res, 200, `Stok barang '${updated.nama_barang}' berhasil ditambah (+${parsedStok})`, updated, { barang: updated });
  }

  // 2. Jika barang benar-benar baru, buat baris baru di Supabase
  const insertPayload = {
    nama_barang: cleanName,
    stok: parsedStok,
    satuan: String(satuan).trim()
  };

  const { data, error } = await supabase
    .from('barang')
    .insert([insertPayload])
    .select()
    .single();

  if (error) {
    return errorResponse(res, 500, 'Gagal menambahkan barang baru', error.message);
  }

  // Broadcast notifikasi penambahan inventaris barang baru ke Telegram Group
  try {
    await telegramService.kirimKeGrup(`📦 <b>PENGAJUAN BARANG BARU</b>\nBarang: ${telegramService.esc(data.nama_barang)} (${data.stok} ${telegramService.esc(data.satuan)})\nPemohon: Petugas Gudang`);
  } catch (tgErr) {
    console.warn('[Telegram New Item Notice]', tgErr.message);
  }

  return successResponse(res, 201, 'Barang baru berhasil ditambahkan ke inventaris gudang', data, { barang: data });
};

// 3. Update data master barang (CRUD Update)
exports.updateBarang = async (req, res) => {
  const { id } = req.params;
  const { nama_barang, stok, satuan } = req.body;

  const parsedId = parseInt(id, 10);
  if (isNaN(parsedId) || parsedId <= 0) {
    return errorResponse(res, 400, 'ID barang tidak valid');
  }

  const updatePayload = {};
  if (nama_barang !== undefined) updatePayload.nama_barang = String(nama_barang).trim();
  if (stok !== undefined) {
    const parsedStok = parseInt(stok, 10);
    if (isNaN(parsedStok) || parsedStok < 0) {
      return errorResponse(res, 400, 'Stok harus berupa angka non-negatif');
    }
    updatePayload.stok = parsedStok;
  }
  if (satuan !== undefined) updatePayload.satuan = String(satuan).trim();

  if (Object.keys(updatePayload).length === 0) {
    return errorResponse(res, 400, 'Tidak ada data barang yang diperbarui');
  }

  const { data, error } = await supabase
    .from('barang')
    .update(updatePayload)
    .eq('id', parsedId)
    .select()
    .single();

  if (error) {
    return errorResponse(res, 500, 'Gagal memperbarui data barang', error.message);
  }

  return successResponse(res, 200, 'Data barang berhasil diperbarui', data, { barang: data });
};

// 4. Tambah stok masuk / restock pengadaan material
exports.tambahStok = async (req, res) => {
  const { id } = req.params;
  const { jumlah_tambah } = req.body;

  const parsedId = parseInt(id, 10);
  const parsedJumlah = parseInt(jumlah_tambah, 10);

  if (isNaN(parsedId) || parsedId <= 0) {
    return errorResponse(res, 400, 'ID barang tidak valid');
  }

  if (isNaN(parsedJumlah) || parsedJumlah <= 0) {
    return errorResponse(res, 400, 'Jumlah penambahan stok harus lebih dari 0');
  }

  // Ambil stok saat ini
  const { data: currentItem, error: errGet } = await supabase
    .from('barang')
    .select('stok, nama_barang, satuan')
    .eq('id', parsedId)
    .single();

  if (errGet || !currentItem) {
    return errorResponse(res, 404, 'Barang tidak ditemukan di inventaris');
  }

  const stokBaru = Number(currentItem.stok) + parsedJumlah;

  const { data, error } = await supabase
    .from('barang')
    .update({ stok: stokBaru })
    .eq('id', parsedId)
    .select()
    .single();

  if (error) {
    return errorResponse(res, 500, 'Gagal menambah stok barang', error.message);
  }

  return successResponse(res, 200, `Stok ${currentItem.nama_barang} berhasil ditambah +${parsedJumlah} ${currentItem.satuan}`, data, { barang: data });
};

// 5. Hapus master barang dari gudang (CRUD Delete)
exports.deleteBarang = async (req, res) => {
  const { id } = req.params;
  const parsedId = parseInt(id, 10);

  if (isNaN(parsedId) || parsedId <= 0) {
    return errorResponse(res, 400, 'ID barang tidak valid');
  }

  const { data, error } = await supabase
    .from('barang')
    .delete()
    .eq('id', parsedId)
    .select();

  if (error) {
    return errorResponse(res, 500, 'Gagal menghapus barang', error.message);
  }

  return successResponse(res, 200, 'Barang berhasil dihapus dari inventaris gudang', data);
};

// ============================================================================
// PELACAKAN SERIAL NUMBER (SN) ONT REALTIME VIA SUPABASE (TABEL ont_serials)
// ============================================================================

// 6. Ambil semua serial number ONT dari Supabase (tanpa data dummy memori)
exports.getAllSerialNumbers = async (req, res) => {
  const { status, sn } = req.query;

  let query = supabase
    .from('ont_serials')
    .select('*')
    .order('id', { ascending: false });

  if (status && status !== 'all') {
    query = query.ilike('status', String(status).trim());
  }
  if (sn) {
    query = query.ilike('sn', `%${String(sn).trim()}%`);
  }

  const { data, error } = await query;
  if (error) {
    // Jika tabel ont_serials belum dimigrasi, kembalikan array kosong (JANGAN pernah kembalikan data dummy!)
    if (error.code === '42P01' || /ont_serials/i.test(String(error.message || ''))) {
      return successResponse(res, 200, 'Belum ada data Serial Number ONT terdaftar', [], {
        seri: [],
        total: 0,
        di_gudang: 0,
        in_transit: 0,
        terpasang: 0
      });
    }
    return errorResponse(res, 500, 'Gagal mengambil daftar Serial Number ONT', error.message);
  }

  const result = Array.isArray(data) ? data : [];
  return successResponse(res, 200, 'Daftar Serial Number ONT berhasil diambil', result, {
    seri: result,
    total: result.length,
    di_gudang: result.filter(s => s.status === 'Di Gudang' || s.status === 'Tersedia').length,
    in_transit: result.filter(s => s.status === 'In-Transit' || s.status === 'Dibawa Teknisi' || s.status === 'Di Perjalanan').length,
    terpasang: result.filter(s => s.status === 'Terpasang').length
  });
};

// 7. Registrasi Serial Number Baru saat barang masuk / restock di Gudang
exports.registerSerialNumbers = async (req, res) => {
  const { model, serial_numbers, barang_id } = req.body;

  if (!serial_numbers || !Array.isArray(serial_numbers) || serial_numbers.length === 0) {
    return errorResponse(res, 400, 'Daftar serial_numbers wajib diisi (berupa array)');
  }

  const modelName = String(model || 'Modem ONT Gudang STO').trim();
  const cleanSns = Array.from(
    new Set(
      serial_numbers
        .map((snRaw) => String(snRaw || '').trim().toUpperCase())
        .filter(Boolean)
    )
  );

  if (cleanSns.length === 0) {
    return errorResponse(res, 400, 'Tidak ada Serial Number valid yang diberikan');
  }

  const rowsToUpsert = cleanSns.map((cleanSn) => ({
    sn: cleanSn,
    barang_id: barang_id ? Number(barang_id) : null,
    model: modelName,
    status: 'Di Gudang',
    lokasi: 'Rak Logistik Sentral STO Payakumbuh',
    tugas_id: null
  }));

  const { data, error } = await supabase
    .from('ont_serials')
    .upsert(rowsToUpsert, { onConflict: 'sn', ignoreDuplicates: true })
    .select();

  if (error) {
    return errorResponse(res, 500, 'Gagal mendaftarkan Serial Number ONT ke database', error.message);
  }

  const added = Array.isArray(data) ? data : [];
  return successResponse(res, 201, `${added.length} Serial Number ONT berhasil didaftarkan ke Gudang`, added, {
    added_count: added.length,
    items: added
  });
};

// 8. Update status Serial Number (saat rilis barang / closing tiket)
exports.updateSerialNumberStatus = async (req, res) => {
  const { sn } = req.params;
  const { status, lokasi, tugas_id, pelanggan, bastp_no, teknisi } = req.body;

  const cleanSn = String(sn || '').trim().toUpperCase();
  if (!cleanSn) {
    return errorResponse(res, 400, 'Serial Number tidak valid');
  }

  const updatePayload = { updated_at: new Date().toISOString() };
  if (status) updatePayload.status = String(status).trim();
  if (lokasi) updatePayload.lokasi = String(lokasi).trim();
  if (tugas_id !== undefined) updatePayload.tugas_id = tugas_id ? Number(tugas_id) : null;
  if (pelanggan) updatePayload.pelanggan = String(pelanggan).trim();
  if (bastp_no) updatePayload.bastp_no = String(bastp_no).trim();
  if (teknisi) updatePayload.teknisi = String(teknisi).trim();

  const { data, error } = await supabase
    .from('ont_serials')
    .update(updatePayload)
    .eq('sn', cleanSn)
    .select()
    .single();

  if (error || !data) {
    return errorResponse(res, 404, `Serial Number ${cleanSn} tidak ditemukan atau gagal diperbarui`, error?.message);
  }

  return successResponse(res, 200, `Status SN ${cleanSn} berhasil diperbarui menjadi ${data.status}`, data);
};