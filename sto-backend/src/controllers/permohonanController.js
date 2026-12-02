const supabase = require('../config/supabaseClient');
const { successResponse, errorResponse } = require('../utils/responseHelper');
const telegramService = require('../services/telegramService');

// 1. Ambil semua permohonan (dengan detail barang & relasi tugas)
exports.getAllPermohonan = async (req, res) => {
  const { data, error } = await supabase
    .from('permohonan')
    .select(`
      *,
      detail_permohonan (
        id,
        barang_id,
        jumlah_minta,
        barang:barang_id ( id, nama_barang, satuan, stok )
      ),
      tugas:tugas_id (
        id,
        jenis_kerja,
        lokasi,
        status,
        teknisi_id,
        teknisi:teknisi_id ( id, nama_lengkap )
      )
    `)
    .order('id', { ascending: false });

  if (error) {
    return errorResponse(res, 500, 'Gagal mengambil data permohonan material', error.message);
  }

  return successResponse(res, 200, 'Data permohonan material berhasil diambil', data, { permohonan: data });
};

// 2. Teknisi ajukan permohonan barang (TRUE BATCH: 1 baris permohonan untuk 1 atau banyak tiket)
exports.createPermohonan = async (req, res) => {
  const { tugas_id, tugas_ids, barang, catatan, catatan_teknisi } = req.body;

  // Kumpulkan seluruh target tugas ID dari payload (baik single tugas_id maupun array tugas_ids)
  const rawIds = Array.isArray(tugas_ids) && tugas_ids.length > 0 ? tugas_ids : (tugas_id ? [tugas_id] : []);
  const targetTugasIds = Array.from(new Set(rawIds.map((id) => parseInt(id, 10)).filter((n) => !isNaN(n) && n > 0)));

  if (targetTugasIds.length === 0 || !barang || !Array.isArray(barang) || barang.length === 0) {
    return errorResponse(res, 400, 'tugas_id / tugas_ids dan barang wajib diisi');
  }

  const normalizedItems = [];
  for (const item of barang) {
    const barangId = parseInt(item.barang_id, 10);
    const jumlahMinta = parseInt(item.jumlah_minta, 10);
    if (isNaN(barangId) || barangId <= 0 || isNaN(jumlahMinta) || jumlahMinta <= 0) {
      return errorResponse(res, 400, 'Setiap item material wajib memiliki barang_id dan jumlah_minta > 0');
    }
    normalizedItems.push({ barang_id: barangId, jumlah_minta: jumlahMinta });
  }

  // Status Guard: Periksa apakah ada targetTugasIds yang sudah memiliki permohonan aktif ('Pending' atau 'Approved')
  const { data: activeExisting, error: errCheckActive } = await supabase
    .from('permohonan')
    .select('id, tugas_id, tugas_ids, status')
    .in('status', ['Pending', 'Approved']);

  if (errCheckActive) {
    return errorResponse(res, 500, 'Gagal memeriksa status permohonan aktif', errCheckActive.message);
  }

  const blockedTaskIds = new Set();
  (activeExisting || []).forEach((p) => {
    const existingIds = Array.isArray(p.tugas_ids) && p.tugas_ids.length > 0
      ? p.tugas_ids.map(Number)
      : (p.tugas_id ? [Number(p.tugas_id)] : []);
    existingIds.forEach((tid) => {
      if (targetTugasIds.includes(tid)) blockedTaskIds.add(tid);
    });
  });

  if (blockedTaskIds.size > 0) {
    const blockedIds = Array.from(blockedTaskIds).join(', #');
    return errorResponse(res, 400, `Tiket #${blockedIds} sudah memiliki permohonan material yang sedang diproses`);
  }

  const rawCatatan = catatan ?? catatan_teknisi ?? null;
  const cleanCatatan = rawCatatan !== null && String(rawCatatan).trim() ? String(rawCatatan).trim() : null;
  const now = new Date().toISOString();

  // TRUE BATCH: Buat TEPAT 1 baris permohonan tunggal (tugas_id utama + array tugas_ids)
  const { data: createdPermohonan, error: errPermohonan } = await supabase
    .from('permohonan')
    .insert([{
      tugas_id: targetTugasIds[0],
      tugas_ids: targetTugasIds,
      catatan_teknisi: cleanCatatan,
      status: 'Pending',
      waktu_request: now,
    }])
    .select()
    .single();

  if (errPermohonan || !createdPermohonan) {
    return errorResponse(res, 500, 'Gagal membuat permohonan material', errPermohonan?.message);
  }

  // Insert seluruh item barang ke detail_permohonan SATU KALI SAJA untuk permohonan_id tunggal tersebut
  const detailRows = normalizedItems.map((item) => ({
    permohonan_id: createdPermohonan.id,
    barang_id: item.barang_id,
    jumlah_minta: item.jumlah_minta,
  }));

  const { data: detail, error: errDetail } = await supabase
    .from('detail_permohonan')
    .insert(detailRows)
    .select();

  if (errDetail) {
    // Bersihkan header permohonan agar tidak meninggalkan data yatim
    await supabase.from('permohonan').delete().eq('id', createdPermohonan.id);
    return errorResponse(res, 500, 'Gagal menyimpan detail barang', errDetail.message);
  }

  // Update status seluruh tugas terkait menjadi Progress dan tetapkan teknisi_id jika dikirim
  const taskUpdatePayload = { status: 'Progress' };
  if (req.body.teknisi_id) {
    const techId = parseInt(req.body.teknisi_id, 10);
    if (!isNaN(techId) && techId > 0) {
      taskUpdatePayload.teknisi_id = techId;
    }
  }
  await supabase
    .from('tugas')
    .update(taskUpdatePayload)
    .in('id', targetTugasIds);

  // Dispatch Notifikasi Pengajuan Barang Baru ke Telegram Group
  try {
    let bItems = [];
    try {
      const barangIds = normalizedItems.map(b => b.barang_id);
      if (barangIds.length > 0) {
        const { data: fetchedItems } = await supabase.from('barang').select('id, nama_barang, satuan').in('id', barangIds);
        if (Array.isArray(fetchedItems)) bItems = fetchedItems;
      }
    } catch { /* gunakan fallback ID item jika query barang gagal */ }

    const enrichedItems = barang.map(b => {
      const parsedBId = parseInt(b.barang_id, 10);
      const match = bItems.find(x => x.id === parsedBId);
      return {
        barang_id: parsedBId,
        nama_barang: match ? match.nama_barang : (b.nama_barang || `Barang #${b.barang_id}`),
        jumlah_minta: b.jumlah_minta,
        satuan: match ? match.satuan : (b.satuan || 'pcs')
      };
    });

    let tugasList = [];
    let tugasData = { id: targetTugasIds[0] };
    try {
      const { data: tRows } = await supabase
        .from('tugas')
        .select('id, jenis_kerja, lokasi')
        .in('id', targetTugasIds);
      if (Array.isArray(tRows) && tRows.length > 0) {
        tugasList = targetTugasIds
          .map(tid => tRows.find(r => Number(r.id) === tid))
          .filter(Boolean);
        if (tugasList[0]) tugasData = tugasList[0];
      }
    } catch { /* gunakan ID tugas minimal */ }

    const pemohonNama = req.body.teknisi_nama || req.body.nama || 'Teknisi Lapangan';
    const tgMsg = telegramService.templatePermohonanMaterial({
      tugas: tugasData,
      tugasList,
      permohonan: createdPermohonan,
      permohonanIds: [createdPermohonan.id],
      tugasIds: targetTugasIds,
      items: enrichedItems,
      teknisiNama: pemohonNama,
      catatan: cleanCatatan || ''
    });

    const tgResult = await telegramService.kirimKeGrup(tgMsg);
    if (tgResult && tgResult.ok === false) {
      console.error('[TelegramBot Error]:', tgResult.description || tgResult.error);
    }
  } catch (tgErr) {
    console.error('[TelegramBot Error]:', tgErr.message);
  }

  return successResponse(res, 201, `Permohonan untuk ${targetTugasIds.length} tiket berhasil diajukan`, {
    permohonan: createdPermohonan,
    permohonanList: [createdPermohonan],
    detail,
  });
};

// 3. Pimpinan lihat semua permohonan yang masih Pending
exports.getPermohonanPending = async (req, res) => {
  const { data, error } = await supabase
    .from('permohonan')
    .select(`
      *,
      detail_permohonan (
        id,
        barang_id,
        jumlah_minta,
        barang:barang_id ( id, nama_barang, satuan, stok )
      ),
      tugas:tugas_id (
        id,
        jenis_kerja,
        lokasi,
        teknisi_id,
        teknisi:teknisi_id ( id, nama_lengkap )
      )
    `)
    .eq('status', 'Pending')
    .order('id', { ascending: false });

  if (error) {
    return errorResponse(res, 500, 'Gagal mengambil data permohonan pending', error.message);
  }

  return successResponse(res, 200, 'Data permohonan pending berhasil diambil', data, { permohonan: data });
};

// 4. Pimpinan approve permohonan material
exports.approvePermohonan = async (req, res) => {
  const { id } = req.params;
  const rawCatatan = req.body?.catatan ?? req.body?.catatan_pimpinan ?? null;
  const cleanCatatan = rawCatatan !== null && String(rawCatatan).trim() ? String(rawCatatan).trim() : null;

  const parsedId = parseInt(id, 10);
  if (!id || isNaN(parsedId)) {
    return errorResponse(res, 400, 'ID permohonan tidak valid');
  }

  // Validasi: pastikan permohonan ada dan statusnya saat ini adalah 'Pending'
  const { data: existingPermohonan, error: errFindPerm } = await supabase
    .from('permohonan')
    .select('id, status')
    .eq('id', parsedId)
    .single();

  if (errFindPerm || !existingPermohonan) {
    return errorResponse(res, 404, 'Permohonan tidak ditemukan');
  }

  if (existingPermohonan.status !== 'Pending') {
    return errorResponse(res, 400, 'Permohonan sudah disetujui / diproses sebelumnya');
  }

  const updateFields = { status: 'Approved' };
  if (cleanCatatan) updateFields.catatan_pimpinan = cleanCatatan;

  const { data: permohonanUpdated, error: errUpdatePermohonan } = await supabase
    .from('permohonan')
    .update(updateFields)
    .eq('id', parsedId)
    .select()
    .single();

  if (errUpdatePermohonan) {
    return errorResponse(res, 500, 'Gagal update status permohonan', errUpdatePermohonan.message);
  }

  return successResponse(res, 200, 'Permohonan material disetujui pimpinan', permohonanUpdated, {
    permohonan: permohonanUpdated,
  });
};

// 5. Pimpinan tolak permohonan material
exports.rejectPermohonan = async (req, res) => {
  const { id } = req.params;
  const rawCatatan = req.body?.catatan ?? req.body?.catatan_pimpinan ?? null;
  const cleanCatatan = rawCatatan !== null && String(rawCatatan).trim() ? String(rawCatatan).trim() : null;

  const parsedId = parseInt(id, 10);
  if (!id || isNaN(parsedId)) {
    return errorResponse(res, 400, 'ID permohonan tidak valid');
  }

  // Status Guard: Pastikan permohonan ada dan belum berstatus Released / Rejected
  const { data: existingPermohonan, error: errFindPerm } = await supabase
    .from('permohonan')
    .select('id, status')
    .eq('id', parsedId)
    .single();

  if (errFindPerm || !existingPermohonan) {
    return errorResponse(res, 404, 'Permohonan tidak ditemukan');
  }

  if (existingPermohonan.status === 'Released') {
    return errorResponse(res, 400, 'Permohonan yang barangnya sudah dirilis tidak dapat ditolak');
  }

  if (existingPermohonan.status === 'Rejected') {
    return errorResponse(res, 400, 'Permohonan ini sudah ditolak sebelumnya');
  }

  const updateFields = { status: 'Rejected' };
  if (cleanCatatan) updateFields.catatan_pimpinan = cleanCatatan;

  const { data: permohonanUpdated, error: errUpdatePermohonan } = await supabase
    .from('permohonan')
    .update(updateFields)
    .eq('id', parsedId)
    .select()
    .single();

  if (errUpdatePermohonan) {
    return errorResponse(res, 500, 'Gagal menolak permohonan', errUpdatePermohonan.message);
  }

  const message = cleanCatatan ? `Permohonan material ditolak: ${cleanCatatan}` : 'Permohonan material ditolak';
  return successResponse(res, 200, message, permohonanUpdated, {
    permohonan: permohonanUpdated,
    catatan: cleanCatatan
  });
};

// 6. Gudang rilis barang fisik & potong stok otomatis
exports.releasePermohonan = async (req, res) => {
  const { id } = req.params;

  const parsedId = parseInt(id, 10);
  if (!id || isNaN(parsedId)) {
    return errorResponse(res, 400, 'ID permohonan tidak valid');
  }

  // 1. Validasi status permohonan terlebih dahulu (Idempotency check: cegah double stock deduction)
  const { data: existingPermohonan, error: errFindPerm } = await supabase
    .from('permohonan')
    .select('id, status, tugas_id, tugas_ids')
    .eq('id', parsedId)
    .single();

  if (errFindPerm || !existingPermohonan) {
    return errorResponse(res, 404, 'Permohonan tidak ditemukan');
  }

  if (existingPermohonan.status === 'Released') {
    return errorResponse(res, 400, 'Material untuk permohonan ini sudah pernah dirilis/diserahkan sebelumnya');
  }

  if (existingPermohonan.status === 'Rejected') {
    return errorResponse(res, 400, 'Permohonan material ini telah ditolak oleh Pimpinan dan tidak dapat dirilis');
  }

  // Ambil detail item permohonan
  const { data: detail, error: errDetail } = await supabase
    .from('detail_permohonan')
    .select('barang_id, jumlah_minta')
    .eq('permohonan_id', parsedId);

  if (errDetail) {
    return errorResponse(res, 500, 'Gagal mengambil detail permohonan', errDetail.message);
  }

  if (!detail || detail.length === 0) {
    return errorResponse(res, 404, 'Detail permohonan tidak ditemukan');
  }

  // 2. Cek ketersediaan stok fisik seluruh item sebelum melakukan pemotongan
  const releasedItemsMeta = [];
  for (const item of detail) {
    const qtyMinta = parseInt(item.jumlah_minta, 10);
    if (isNaN(qtyMinta) || qtyMinta <= 0) {
      return errorResponse(res, 400, `Jumlah permintaan tidak valid untuk barang ID ${item.barang_id}`);
    }

    const { data: barang, error: errBarang } = await supabase
      .from('barang')
      .select('stok, nama_barang, satuan')
      .eq('id', item.barang_id)
      .single();

    if (errBarang || !barang) {
      return errorResponse(res, 404, `Barang ID ${item.barang_id} tidak ditemukan di master inventaris`);
    }

    if (Number(barang.stok) < qtyMinta) {
      return errorResponse(
        res,
        400,
        `Stok gudang tidak mencukupi untuk ${barang.nama_barang} (Tersedia: ${barang.stok} ${barang.satuan}, Diminta: ${qtyMinta} ${barang.satuan})`
      );
    }

    releasedItemsMeta.push({
      barang_id: item.barang_id,
      nama_barang: barang.nama_barang,
      jumlah_minta: qtyMinta,
      satuan: barang.satuan
    });
  }

  // 3. Potong stok real di tabel barang secara berurutan
  for (const item of detail) {
    const qtyMinta = parseInt(item.jumlah_minta, 10);
    const { data: barang, error: errGetBarang } = await supabase
      .from('barang')
      .select('stok, nama_barang')
      .eq('id', item.barang_id)
      .single();

    if (errGetBarang || !barang || Number(barang.stok) < qtyMinta) {
      return errorResponse(res, 400, `Gagal memotong stok: stok fisik ${barang?.nama_barang || 'Item #' + item.barang_id} tidak mencukupi`);
    }

    const stokBaru = Math.max(0, Number(barang.stok) - qtyMinta);

    const { error: errUpdateStok } = await supabase
      .from('barang')
      .update({ stok: stokBaru })
      .eq('id', item.barang_id);

    if (errUpdateStok) {
      return errorResponse(res, 500, 'Gagal memotong stok barang di database', errUpdateStok.message);
    }
  }

  // Update status permohonan menjadi Released
  const { data: permohonanUpdated, error: errUpdatePermohonan } = await supabase
    .from('permohonan')
    .update({ status: 'Released' })
    .eq('id', parsedId)
    .select()
    .single();

  if (errUpdatePermohonan) {
    return errorResponse(res, 500, 'Gagal update status rilis permohonan', errUpdatePermohonan.message);
  }

  // FASE 3: Dispatch Notifikasi Rilis Barang & Binding SN ONT (Status: In-Transit) ke Telegram
  try {
    const snOnt = (req.body.sn_ont && String(req.body.sn_ont).trim()) ? String(req.body.sn_ont).trim() : '-';
    const petugasGudang = (req.body.petugas_gudang && String(req.body.petugas_gudang).trim())
      ? String(req.body.petugas_gudang).trim()
      : 'Petugas Gudang STO';

    let tugasData = { id: permohonanUpdated?.tugas_id || existingPermohonan.tugas_id };
    if (permohonanUpdated?.tugas_id) {
      try {
        const { data: tData } = await supabase.from('tugas').select('*').eq('id', permohonanUpdated.tugas_id).single();
        if (tData) tugasData = tData;
      } catch { /* abaikan */ }
    }

    const tgMsg = telegramService.templateRilisBarang({
      tugas: tugasData,
      permohonan: permohonanUpdated,
      items: releasedItemsMeta,
      snOnt,
      petugasGudang
    });
    const tgResult = await telegramService.sendTelegramMessage(tgMsg);
    if (!tgResult.success && !tgResult.disabled) {
      console.error('[TelegramBot Error]: Rilis barang broadcast gagal:', tgResult.details || tgResult.error);
    }
  } catch (tgErr) {
    console.error('[TelegramBot Error]:', tgErr.message);
  }

  return successResponse(res, 200, 'Barang berhasil dirilis & stok gudang otomatis terpotong', permohonanUpdated, {
    permohonan: permohonanUpdated,
  });
};