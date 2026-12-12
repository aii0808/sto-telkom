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

// 4. Pimpinan approve permohonan material (Dengan Validasi Ketat Ketersediaan Stok Gudang)
exports.approvePermohonan = async (req, res) => {
  const { id } = req.params;
  const rawCatatan = req.body?.catatan ?? req.body?.catatan_pimpinan ?? null;
  const cleanCatatan = rawCatatan !== null && String(rawCatatan).trim() ? String(rawCatatan).trim() : null;

  const parsedId = parseInt(id, 10);
  if (!id || isNaN(parsedId)) {
    return errorResponse(res, 400, 'ID permohonan tidak valid');
  }

  // Validasi 1: pastikan permohonan ada dan statusnya saat ini adalah 'Pending'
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

  // Validasi 2: Cek stok fisik gudang (dikurangi reservasi permohonan lain yang sudah Approved namun belum Released)
  const { data: reqDetails, error: errReqDetails } = await supabase
    .from('detail_permohonan')
    .select('barang_id, jumlah_minta')
    .eq('permohonan_id', parsedId);

  if (errReqDetails) {
    return errorResponse(res, 500, 'Gagal memeriksa detail material permohonan', errReqDetails.message);
  }

  if (!reqDetails || reqDetails.length === 0) {
    return errorResponse(res, 400, 'Permohonan tidak memiliki rincian item material');
  }

  // Agregasi permintaan per barang_id
  const requestedMap = new Map();
  for (const row of reqDetails) {
    const bId = parseInt(row.barang_id, 10);
    const qty = parseInt(row.jumlah_minta, 10) || 0;
    if (bId > 0 && qty > 0) {
      requestedMap.set(bId, (requestedMap.get(bId) || 0) + qty);
    }
  }

  // Hitung total stok yang sudah di-reserve oleh permohonan lain berstatus 'Approved'
  const reservedMap = new Map();
  try {
    const { data: otherApproved } = await supabase
      .from('permohonan')
      .select('id')
      .eq('status', 'Approved')
      .neq('id', parsedId);

    if (Array.isArray(otherApproved) && otherApproved.length > 0) {
      const otherIds = otherApproved.map(p => p.id);
      const { data: otherDetails } = await supabase
        .from('detail_permohonan')
        .select('barang_id, jumlah_minta')
        .in('permohonan_id', otherIds);
      (otherDetails || []).forEach(d => {
        const bId = parseInt(d.barang_id, 10);
        const qty = parseInt(d.jumlah_minta, 10) || 0;
        if (bId > 0 && qty > 0) {
          reservedMap.set(bId, (reservedMap.get(bId) || 0) + qty);
        }
      });
    }
  } catch (resvErr) {
    console.warn('[approvePermohonan] Reserved stock lookup notice:', resvErr.message);
  }

  const targetBarangIds = Array.from(requestedMap.keys());
  const { data: barangRows, error: errBarang } = await supabase
    .from('barang')
    .select('id, nama_barang, stok, satuan')
    .in('id', targetBarangIds);

  if (errBarang) {
    return errorResponse(res, 500, 'Gagal memverifikasi stok gudang di database', errBarang.message);
  }

  const shortages = [];
  for (const [bId, qtyMinta] of requestedMap.entries()) {
    const item = (barangRows || []).find(b => Number(b.id) === bId);
    if (!item) {
      shortages.push(`Material #${bId} tidak ditemukan di inventaris gudang`);
      continue;
    }
    const physicalStock = Number(item.stok) || 0;
    const reservedStock = reservedMap.get(bId) || 0;
    const availableStock = Math.max(0, physicalStock - reservedStock);
    if (availableStock < qtyMinta) {
      shortages.push(
        `${item.nama_barang} (Diminta: ${qtyMinta} ${item.satuan}, Tersedia: ${availableStock} ${item.satuan}${reservedStock > 0 ? `, Dipesan permohonan lain: ${reservedStock}` : ''})`
      );
    }
  }

  if (shortages.length > 0) {
    return errorResponse(
      res,
      400,
      `Persetujuan DITOLAK: Stok gudang tidak mencukupi! ${shortages.join('; ')}`
    );
  }

  const updateFields = { status: 'Approved' };
  if (cleanCatatan) updateFields.catatan_pimpinan = cleanCatatan;

  // Atomic CAS: hanya update jika masih 'Pending'
  const { data: permohonanUpdated, error: errUpdatePermohonan } = await supabase
    .from('permohonan')
    .update(updateFields)
    .eq('id', parsedId)
    .eq('status', 'Pending')
    .select()
    .single();

  if (errUpdatePermohonan || !permohonanUpdated) {
    return errorResponse(res, 409, 'Permohonan sudah diproses oleh sesi lain atau gagal diperbarui', errUpdatePermohonan?.message);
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

// 6. Gudang rilis barang fisik & potong stok otomatis (Atomik, Idempotent, Anti-Double Deduction)
exports.releasePermohonan = async (req, res) => {
  const { id } = req.params;

  const parsedId = parseInt(id, 10);
  if (!id || isNaN(parsedId)) {
    return errorResponse(res, 400, 'ID permohonan tidak valid');
  }

  // 1. Validasi status permohonan terlebih dahulu (HANYA 'Approved' yang boleh dirilis)
  const { data: existingPermohonan, error: errFindPerm } = await supabase
    .from('permohonan')
    .select('id, status, tugas_id, tugas_ids')
    .eq('id', parsedId)
    .single();

  if (errFindPerm || !existingPermohonan) {
    return errorResponse(res, 404, 'Permohonan tidak ditemukan');
  }

  if (existingPermohonan.status === 'Released') {
    return errorResponse(res, 409, 'Material untuk permohonan ini sudah pernah dirilis/diserahkan sebelumnya');
  }

  if (existingPermohonan.status === 'Rejected') {
    return errorResponse(res, 400, 'Permohonan material ini telah ditolak oleh Pimpinan dan tidak dapat dirilis');
  }

  if (existingPermohonan.status !== 'Approved') {
    return errorResponse(res, 400, 'Permohonan material belum mendapatkan persetujuan (Approved) dari Pimpinan');
  }

  // Ambil detail item permohonan & agregasi per barang_id (cegah baris duplikat memotong stok ganda)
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

  const aggregatedMap = new Map();
  for (const row of detail) {
    const bId = parseInt(row.barang_id, 10);
    const qty = parseInt(row.jumlah_minta, 10);
    if (isNaN(bId) || bId <= 0 || isNaN(qty) || qty <= 0) {
      return errorResponse(res, 400, `Jumlah permintaan tidak valid untuk barang ID ${row.barang_id}`);
    }
    aggregatedMap.set(bId, (aggregatedMap.get(bId) || 0) + qty);
  }

  // 2. Atomic Claim Lock: Ubah status 'Approved' -> 'Released' SEBELUM memotong stok agar klik ganda / race condition TIDAK PERNAH memotong stok 2x
  const { data: lockedPermohonan, error: errLock } = await supabase
    .from('permohonan')
    .update({ status: 'Released' })
    .eq('id', parsedId)
    .eq('status', 'Approved')
    .select()
    .single();

  if (errLock || !lockedPermohonan) {
    return errorResponse(res, 409, 'Permohonan ini sedang/sudah diproses oleh sesi lain (Double-deduction dicegah)');
  }

  // Helper rollback status permohonan + stok bila terjadi kegagalan di tengah transaksi
  const deductedLog = [];
  const rollbackRelease = async () => {
    for (const entry of deductedLog) {
      try {
        await supabase.from('barang').update({ stok: entry.prevStok }).eq('id', entry.barangId);
      } catch (rbErr) {
        console.error('[releasePermohonan Rollback] Gagal kembalikan stok barang:', entry.barangId, rbErr.message);
      }
    }
    try {
      await supabase.from('permohonan').update({ status: 'Approved' }).eq('id', parsedId);
    } catch (rbPermErr) {
      console.error('[releasePermohonan Rollback] Gagal kembalikan status permohonan:', rbPermErr.message);
    }
  };

  // 3. Cek ketersediaan stok fisik seluruh item & potong stok tepat 1x per barang_id
  const releasedItemsMeta = [];
  const updatedBarangList = [];

  for (const [barangId, qtyMinta] of aggregatedMap.entries()) {
    const { data: barangRow, error: errBarang } = await supabase
      .from('barang')
      .select('id, stok, nama_barang, satuan')
      .eq('id', barangId)
      .single();

    if (errBarang || !barangRow) {
      await rollbackRelease();
      return errorResponse(res, 404, `Barang ID ${barangId} tidak ditemukan di master inventaris`);
    }

    const currentStok = Number(barangRow.stok) || 0;
    if (currentStok < qtyMinta) {
      await rollbackRelease();
      return errorResponse(
        res,
        400,
        `Stok gudang tidak mencukupi untuk ${barangRow.nama_barang} (Tersedia: ${currentStok} ${barangRow.satuan}, Diminta: ${qtyMinta} ${barangRow.satuan})`
      );
    }

    const stokBaru = Math.max(0, currentStok - qtyMinta);
    const { data: updatedItem, error: errUpdateStok } = await supabase
      .from('barang')
      .update({ stok: stokBaru })
      .eq('id', barangId)
      .eq('stok', currentStok) // Optimistic lock cegah race condition stok
      .select('id, nama_barang, stok, satuan')
      .single();

    if (errUpdateStok || !updatedItem) {
      await rollbackRelease();
      return errorResponse(res, 409, `Stok ${barangRow.nama_barang} berubah secara bersamaan, silakan ulangi rilis`, errUpdateStok?.message);
    }

    deductedLog.push({ barangId, prevStok: currentStok, newStok: stokBaru });
    updatedBarangList.push(updatedItem);
    releasedItemsMeta.push({
      barang_id: barangId,
      nama_barang: barangRow.nama_barang,
      jumlah_minta: qtyMinta,
      satuan: barangRow.satuan
    });
  }

  // 4. Persistensikan Alokasi SN ONT Gudang langsung ke baris tabel 'tugas' agar BASTP & Teknisi otomatis mendapatkan SN ONT asli dari gudang!
  const targetTugasIds = Array.isArray(existingPermohonan.tugas_ids) && existingPermohonan.tugas_ids.length > 0
    ? existingPermohonan.tugas_ids.map(Number).filter(n => !isNaN(n) && n > 0)
    : (existingPermohonan.tugas_id ? [Number(existingPermohonan.tugas_id)] : []);

  const allocationsBody = (req.body?.allocations && typeof req.body.allocations === 'object') ? req.body.allocations : {};
  const fallbackSn = (req.body?.sn_ont && String(req.body.sn_ont).trim()) ? String(req.body.sn_ont).trim().toUpperCase() : null;

  const persistedAllocations = {};
  for (const tid of targetTugasIds) {
    const rawAlloc = allocationsBody[tid] || allocationsBody[String(tid)];
    const allocatedSn = (typeof rawAlloc === 'object' ? rawAlloc?.sn : rawAlloc) || (targetTugasIds.length === 1 ? fallbackSn : null);
    if (allocatedSn && String(allocatedSn).trim() && String(allocatedSn).trim() !== '-') {
      const cleanSn = String(allocatedSn).trim().toUpperCase();
      const allocModel = (typeof rawAlloc === 'object' ? rawAlloc?.model : null) || 'Modem ONT Gudang STO';
      persistedAllocations[tid] = { sn: cleanSn, model: allocModel };
      try {
        await supabase
          .from('tugas')
          .update({ sn_ont: cleanSn })
          .eq('id', tid);
        await supabase
          .from('ont_serials')
          .upsert([{
            sn: cleanSn,
            model: allocModel,
            status: 'Di Perjalanan',
            tugas_id: tid,
            updated_at: new Date().toISOString()
          }], { onConflict: 'sn' });
      } catch (snErr) {
        console.warn(`[releasePermohonan] Gagal simpan sn_ont pada tugas #${tid}:`, snErr.message);
      }
    }
  }
  if (Object.keys(persistedAllocations).length > 0) {
    try {
      await supabase.from('permohonan').update({ sn_allocations: persistedAllocations }).eq('id', parsedId);
    } catch { /* abaikan jika kolom belum dimigrasi */ }
  }

  const permohonanUpdated = lockedPermohonan;

  // FASE 3: Dispatch Notifikasi Rilis Barang & Binding SN ONT (Status: In-Transit) ke Telegram
  try {
    const snSummaryList = targetTugasIds
      .map(tid => {
        const rawAlloc = allocationsBody[tid] || allocationsBody[String(tid)];
        const s = (typeof rawAlloc === 'object' ? rawAlloc?.sn : rawAlloc);
        return s ? `#${tid}:${s}` : null;
      })
      .filter(Boolean);
    const snOnt = snSummaryList.length > 0 ? snSummaryList.join(', ') : (fallbackSn || '-');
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

  return successResponse(res, 200, 'Barang berhasil dirilis & stok gudang otomatis terpotong (tepat 1x)', {
    permohonan: permohonanUpdated,
    updated_barang: updatedBarangList,
    sn_allocations: allocationsBody
  }, {
    permohonan: permohonanUpdated,
    updated_barang: updatedBarangList
  });
};