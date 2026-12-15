const supabase = require('../config/supabaseClient');
const { successResponse, errorResponse } = require('../utils/responseHelper');
const telegramService = require('../services/telegramService');
const odpController = require('./odpController');
const { uploadBase64ToStorage } = require('../utils/storageHelper');

// 1. Ambil semua tugas (dukung filter status)
exports.getAllTugas = async (req, res) => {
  const { status, teknisi_id } = req.query;

  let query = supabase
    .from('tugas')
    .select(`
      *,
      pimpinan:pimpinan_id ( id, nama_lengkap, email ),
      teknisi:teknisi_id ( id, nama_lengkap, email )
    `)
    .order('id', { ascending: false });

  if (status) {
    query = query.eq('status', status);
  }

  if (teknisi_id) {
    query = query.eq('teknisi_id', parseInt(teknisi_id, 10));
  }

  const { data, error } = await query;

  if (error) {
    return errorResponse(res, 500, 'Gagal mengambil data tiket tugas', error.message);
  }

  return successResponse(res, 200, 'Daftar tiket tugas berhasil diambil', data, { tugas: data });
};

// 2. Pimpinan membuat tugas baru untuk teknisi (Sekali Klik Dual Broadcast: Supabase & Telegram)
exports.createTugas = async (req, res) => {
  const {
    pimpinan_id,
    teknisi_id,
    jenis_kerja,
    lokasi,
    pelanggan_nama,
    pelanggan_telp,
    keterangan,
    catatan,
    status,
    odp_id,
    odp_kode
  } = req.body;

  // validasi input dasar
  if (!pimpinan_id || !jenis_kerja || !lokasi) {
    return errorResponse(res, 400, 'Pimpinan ID, jenis pekerjaan, dan lokasi wajib diisi');
  }

  const parsedPimpinanId = parseInt(pimpinan_id, 10);
  const rawTeknisiStr = String(teknisi_id ?? '').toLowerCase().trim();
  const parsedRawTeknisiId = parseInt(teknisi_id, 10);
  const isOpenPoolInput =
    teknisi_id === undefined ||
    teknisi_id === null ||
    rawTeknisiStr === '' ||
    rawTeknisiStr === 'null' ||
    rawTeknisiStr.includes('siaga pool') ||
    Number.isNaN(parsedRawTeknisiId) ||
    parsedRawTeknisiId === 0 ||
    parsedRawTeknisiId === 99;

  let resolvedTeknisiId = isOpenPoolInput ? null : parsedRawTeknisiId;
  let resolvedTechName = null;

  if (resolvedTeknisiId) {
    try {
      const { data: techUser } = await supabase
        .from('users')
        .select('id, nama_lengkap')
        .eq('id', resolvedTeknisiId)
        .single();
      if (techUser) {
        if (String(techUser.nama_lengkap || '').toLowerCase().includes('siaga pool')) {
          resolvedTeknisiId = null;
        } else {
          resolvedTechName = techUser.nama_lengkap;
        }
      }
    } catch { /* ignore */ }
  }

  const parsedTeknisiId = resolvedTeknisiId;
  const parsedOdpId = odp_id ? parseInt(odp_id, 10) : null;

  // Validasi Realtime Port ODP untuk Pasang Baru (PSB): cegah penggunaan ODP yang sudah penuh
  const isPsb = /pasang\s*baru|\bpsb\b/i.test(String(jenis_kerja || ''));
  if (isPsb && (parsedOdpId || odp_kode)) {
    try {
      let odpQuery = supabase.from('odp').select('id, kode_odp, kapasitas_port, port_terpakai, status');
      if (parsedOdpId && !isNaN(parsedOdpId)) {
        odpQuery = odpQuery.eq('id', parsedOdpId);
      } else if (odp_kode) {
        odpQuery = odpQuery.ilike('kode_odp', String(odp_kode).trim());
      }
      const { data: targetOdpRow } = await odpQuery.maybeSingle();
      if (targetOdpRow) {
        const cap = parseInt(targetOdpRow.kapasitas_port, 10) || 8;
        const used = parseInt(targetOdpRow.port_terpakai, 10) || 0;
        if (used >= cap || String(targetOdpRow.status || '').toLowerCase() === 'penuh') {
          return errorResponse(
            res,
            409,
            `ODP ${targetOdpRow.kode_odp} sudah PENUH (${used}/${cap} port terpakai). Tidak dapat menerbitkan tiket Pasang Baru (PSB) pada ODP penuh!`
          );
        }
      }
    } catch (odpCheckErr) {
      console.warn('[createTugas] ODP port check notice:', odpCheckErr.message);
    }
  }

  // Format informasi tambahan pelanggan & catatan ke dalam kolom lokasi sesuai skema tabel tugas
  const extraInfo = [];
  if (pelanggan_nama) extraInfo.push(`Pelanggan: ${pelanggan_nama}`);
  if (pelanggan_telp) extraInfo.push(`Telp: ${pelanggan_telp}`);
  const note = keterangan || catatan;
  if (note) extraInfo.push(`Catatan: ${note}`);

  const fullLokasi = extraInfo.length > 0
    ? `${lokasi} (${extraInfo.join(' | ')})`
    : lokasi;

  const createdIso = new Date().toISOString();
  const insertPayload = {
    pimpinan_id: parsedPimpinanId,
    teknisi_id: parsedTeknisiId, // null untuk tiket Open Pool
    jenis_kerja,
    lokasi: fullLokasi,
    status: status || 'menunggu',
    broadcast_status: 'sent',
    created_at: createdIso
  };

  if (parsedOdpId && !isNaN(parsedOdpId)) {
    insertPayload.odp_id = parsedOdpId;
  }

  let { data, error } = await supabase
    .from('tugas')
    .insert([insertPayload])
    .select()
    .single();

  // Fallback jika kolom created_at belum ada pada skema lama
  if (error && error.message && error.message.toLowerCase().includes('created_at')) {
    delete insertPayload.created_at;
    const retry = await supabase.from('tugas').insert([insertPayload]).select().single();
    data = retry.data;
    error = retry.error;
  }

  // Fallback jika database eksternal lama masih memiliki constraint NOT NULL pada teknisi_id
  if (error && error.message && error.message.toLowerCase().includes('not-null')) {
    insertPayload.teknisi_id = parsedTeknisiId || 99;
    const retry = await supabase.from('tugas').insert([insertPayload]).select().single();
    data = retry.data;
    error = retry.error;
  }

  // Fallback jika kolom odp_id belum ada pada view tertentu
  if (error && error.message && error.message.toLowerCase().includes('odp_id')) {
    delete insertPayload.odp_id;
    const retry = await supabase.from('tugas').insert([insertPayload]).select().single();
    data = retry.data;
    error = retry.error;
  }

  if (error || !data) {
    return errorResponse(res, 500, 'Gagal menyimpan data tugas ke Supabase', error?.message);
  }

  if (!data.created_at) {
    data.created_at = createdIso;
  }

  // Sinkronisasi best-effort data pelanggan baru ke tabel public.pelanggan di Supabase
  try {
    let odpCodeForPlg = odp_kode || null;
    let plgLat = null;
    let plgLng = null;
    if (parsedOdpId && !isNaN(parsedOdpId)) {
      const { data: odpRowPlg } = await supabase
        .from('odp')
        .select('kode_odp, latitude, longitude')
        .eq('id', parsedOdpId)
        .maybeSingle();
      if (odpRowPlg) {
        odpCodeForPlg = odpCodeForPlg || odpRowPlg.kode_odp;
        plgLat = odpRowPlg.latitude ?? null;
        plgLng = odpRowPlg.longitude ?? null;
      }
    }
    await supabase.from('pelanggan').upsert([{
      id_pelanggan: `PLG-PYK-${String(data.id).padStart(4, '0')}`,
      tugas_id: Number(data.id),
      nama: pelanggan_nama || `Pelanggan Tiket #${data.id}`,
      no_telp: pelanggan_telp || '-',
      alamat: lokasi || '-',
      patokan: note || null,
      latitude: plgLat,
      longitude: plgLng,
      odp_id: odpCodeForPlg,
      status_langganan: 'Dalam Proses',
      updated_at: new Date().toISOString()
    }], { onConflict: 'tugas_id' });
  } catch (plgErr) {
    console.warn('[createTugas] Sync tabel pelanggan notice:', plgErr.message);
  }

  // FASE DUAL BROADCAST: Generate Magic Link Token di auth_tokens & Siarkan ke Telegram
  let magicUrl = '';
  let token = '';
  try {
    const crypto = require('crypto');
    token = crypto.randomBytes(24).toString('hex');
    const expiredAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const assignedUserId = parsedTeknisiId || null;

    if (assignedUserId) {
      await supabase.from('auth_tokens').insert([{
        token,
        user_id: assignedUserId,
        tugas_id: data.id,
        expired_at: expiredAt,
        is_used: false
      }]);
    }

    const baseUrl = (process.env.APP_FRONTEND_URL || 'https://sto-telkom.vercel.app').replace(/\/+$/, '');
    magicUrl = baseUrl;

    let odp = odp_kode || null;
    if (!odp && parsedOdpId && !isNaN(parsedOdpId)) {
      try {
        const { data: odpRow } = await supabase
          .from('odp')
          .select('kode_odp')
          .eq('id', parsedOdpId)
          .single();
        if (odpRow?.kode_odp) odp = odpRow.kode_odp;
      } catch { /* abaikan lookup jika odp_id tidak ditemukan */ }
    }
    odp = odp || 'Titik ODP Belum Ditentukan';

    const isPoolTask = !parsedTeknisiId || parsedTeknisiId === 0 || parsedTeknisiId === 99;
    const techName = resolvedTechName;
    const isDirectAssigned = !isPoolTask && Boolean(techName);

    const pesanTiket = telegramService.templateTiketBaru({
      tugas: {
        ...data,
        lokasi,
        pelanggan_nama: pelanggan_nama || null,
        pelanggan_telp: pelanggan_telp || null,
        keterangan: note || null,
        odp_kode: odp
      },
      baseUrl,
      magicUrl,
      mode: isDirectAssigned ? 'assigned' : 'open',
      teknisiNama: isDirectAssigned ? techName : null
    });

    const inlineKeyboard = !isDirectAssigned
      ? telegramService.buildInlineKeyboardTiket({ tugas: data, magicUrl })
      : {
          inline_keyboard: [
            [
              { text: '🔍 BUKA DETAIL TIKET', url: magicUrl }
            ]
          ]
        };

    // FASE DUAL BROADCAST: Siarkan ke Telegram secara asinkron (non-blocking) agar response API super cepat (<200ms)
    telegramService.kirimKeGrup(pesanTiket, {
      reply_markup: inlineKeyboard
    }).then(async (tgResult) => {
      if (tgResult && tgResult.ok === false) {
        console.error('[TelegramBot Error]:', tgResult.description || tgResult.error);
      }
      if (tgResult && tgResult.result?.message_id) {
        try {
          await supabase.from('tugas').update({
            telegram_message_id: String(tgResult.result.message_id)
          }).eq('id', data.id);
        } catch (dbUpdErr) {
          console.error('[TelegramBot Error]: Gagal simpan telegram_message_id:', dbUpdErr.message);
        }
      }
    }).catch((tgErr) => {
      console.error('[TelegramBot Error]:', tgErr.message);
    });
  } catch (tgErr) {
    console.error('[TelegramBot Error]:', tgErr.message);
  }

  return successResponse(res, 201, 'Tugas berhasil diterbitkan & disiarkan ke Telegram!', {
    ...data,
    magic_url: magicUrl,
    magic_token: token
  }, { tugas: data });
};

// 3. Edit / Perbarui Tiket Penugasan (CRUD Update)
exports.updateTugas = async (req, res) => {
  const { id } = req.params;
  const { jenis_kerja, lokasi, status, teknisi_id, foto_bukti } = req.body;

  const parsedId = parseInt(id, 10);
  if (isNaN(parsedId) || parsedId <= 0) {
    return errorResponse(res, 400, 'ID tugas tidak valid');
  }

  // 1. Ambil status tiket saat ini di database
  const { data: existingTugas, error: errFind } = await supabase
    .from('tugas')
    .select('id, status, teknisi_id')
    .eq('id', parsedId)
    .single();

  if (errFind || !existingTugas) {
    return errorResponse(res, 404, 'Tiket tugas tidak ditemukan');
  }

  const isDoneStatus = (st) => {
    const s = String(st || '').toLowerCase().trim();
    return s === 'done' || s === 'closed' || s === 'selesai';
  };

  // Validasi Idempotency: Tiket yang sudah Done/Closed tidak dapat diubah statusnya menjadi progress atau open kembali
  if (isDoneStatus(existingTugas.status)) {
    if (status !== undefined && !isDoneStatus(status)) {
      return errorResponse(res, 400, 'Tiket yang sudah selesai (Done/Closed) tidak dapat diubah kembali ke status aktif');
    }
  }

  const updatePayload = {};
  if (jenis_kerja !== undefined) updatePayload.jenis_kerja = jenis_kerja;
  if (lokasi !== undefined) updatePayload.lokasi = lokasi;
  if (status !== undefined) updatePayload.status = status;
  if (teknisi_id !== undefined) updatePayload.teknisi_id = teknisi_id ? parseInt(teknisi_id, 10) : null;
  if (foto_bukti !== undefined) updatePayload.foto_bukti = foto_bukti;

  if (Object.keys(updatePayload).length === 0) {
    return errorResponse(res, 400, 'Tidak ada data tugas yang diperbarui');
  }

  const { data, error } = await supabase
    .from('tugas')
    .update(updatePayload)
    .eq('id', parsedId)
    .select()
    .single();

  if (error) {
    return errorResponse(res, 500, 'Gagal memperbarui tiket tugas', error.message);
  }

  return successResponse(res, 200, 'Tiket tugas berhasil diperbarui', data, { tugas: data });
};

// 4. Hapus / Batalkan Tiket Penugasan (CRUD Delete)
exports.deleteTugas = async (req, res) => {
  const { id } = req.params;
  const parsedId = parseInt(id, 10);

  if (isNaN(parsedId) || parsedId <= 0) {
    return errorResponse(res, 400, 'ID tugas tidak valid');
  }

  // Bersihkan ketergantungan relasi (permohonan & detail) agar penghapusan di Supabase tidak terkendala foreign key
  try {
    const { data: perms } = await supabase.from('permohonan').select('id').eq('tugas_id', parsedId);
    if (perms && perms.length > 0) {
      const permIds = perms.map(p => p.id);
      await supabase.from('detail_permohonan').delete().in('permohonan_id', permIds);
      await supabase.from('permohonan').delete().eq('tugas_id', parsedId);
    }
  } catch (cascadeErr) {
    console.info('[deleteTugas] Cascade notice:', cascadeErr.message);
  }

  const { data, error } = await supabase
    .from('tugas')
    .delete()
    .eq('id', parsedId)
    .select();

  if (error) {
    return errorResponse(res, 500, 'Gagal menghapus tiket tugas', error.message);
  }

  return successResponse(res, 200, 'Tiket tugas berhasil dihapus', data);
};

// 5. Teknisi mengklaim/mengambil tugas dari pool terbuka
exports.claimTugas = async (req, res) => {
  const { id } = req.params;
  const { teknisi_id } = req.body;

  const parsedId = parseInt(id, 10);
  if (!id || isNaN(parsedId) || parsedId <= 0) {
    return errorResponse(res, 400, 'ID tugas tidak valid');
  }

  const parsedTeknisiId = parseInt(teknisi_id, 10);
  if (!teknisi_id || isNaN(parsedTeknisiId) || parsedTeknisiId <= 0 || parsedTeknisiId === 99) {
    return errorResponse(res, 400, 'Teknisi ID wajib disertakan dan harus berupa akun teknisi valid');
  }

  const isOpenPoolValue = (val) => {
    if (val === null || val === undefined || val === '') return true;
    const str = String(val).toLowerCase().trim();
    if (str === '' || str === 'null' || str.includes('siaga pool')) return true;
    const num = Number(val);
    return Number.isNaN(num) || num === 0 || num === 99;
  };

  const isDoneStatus = (st) => {
    const s = String(st || '').toLowerCase().trim();
    return s === 'done' || s === 'closed' || s === 'selesai';
  };

  const isProgressStatus = (st) => {
    const s = String(st || '').toLowerCase().trim();
    return s === 'progress' || s === 'in-progress' || s === 'in_progress' || s === 'pengerjaan';
  };

  // 1. Ambil data tiket tugas saat ini
  const { data: existingTugas, error: errFind } = await supabase
    .from('tugas')
    .select('*')
    .eq('id', parsedId)
    .single();

  if (errFind || !existingTugas) {
    return errorResponse(res, 404, 'Tugas tidak ditemukan');
  }

  // Validasi 1: Jangan izinkan klaim tiket yang sudah selesai dikerjakan
  if (isDoneStatus(existingTugas.status)) {
    return errorResponse(res, 400, 'Tugas sudah selesai dikerjakan (Done) dan tidak dapat diklaim kembali');
  }

  // Idempotency: Jika teknisi asli yang sama mengirim request klaim ulang untuk tiketnya sendiri
  if (!isOpenPoolValue(existingTugas.teknisi_id) && Number(existingTugas.teknisi_id) === parsedTeknisiId) {
    return successResponse(res, 200, 'Tiket sudah Anda klaim sebelumnya', existingTugas, { tugas: existingTugas });
  }

  // Validasi 2: Tiket masih tersedia di Open Pool jika teknisi_id adalah null/0/99 dan status belum Progress/Done/Selesai
  const rawStatus = String(existingTugas.status || '').toLowerCase().trim();
  const isAvailableStatus = rawStatus === '' || rawStatus === 'menunggu' || rawStatus === 'open' || rawStatus === 'open pool' || rawStatus === 'pending';
  const hasRealTechnician = !isOpenPoolValue(existingTugas.teknisi_id);

  if (hasRealTechnician || isProgressStatus(existingTugas.status) || !isAvailableStatus) {
    return errorResponse(res, 409, 'Tiket ini sudah diklaim oleh teknisi lain atau sedang dalam proses pengerjaan');
  }

  // 2. Cegah Race Condition via Atomic Compare-And-Swap (CAS):
  // Update HANYA jika teknisi_id & status masih sama dengan state Open Pool yang dibaca (null, 0, atau 99)
  let claimQuery = supabase
    .from('tugas')
    .update({
      teknisi_id: parsedTeknisiId,
      status: 'Progress',
    })
    .eq('id', parsedId);

  if (existingTugas.teknisi_id === null || existingTugas.teknisi_id === undefined) {
    claimQuery = claimQuery.is('teknisi_id', null);
  } else {
    claimQuery = claimQuery.eq('teknisi_id', existingTugas.teknisi_id);
  }

  if (existingTugas.status !== null && existingTugas.status !== undefined) {
    claimQuery = claimQuery.eq('status', existingTugas.status);
  }

  const { data, error } = await claimQuery.select().single();

  if (error || !data) {
    return errorResponse(res, 409, 'Tiket gagal diklaim karena baru saja diambil oleh teknisi lain (Race condition dicegah)');
  }

  // Dual Broadcast update klaim ke Telegram Grup & instruksikan teknisi
  try {
    let techName = 'Teknisi Lapangan';
    const { data: uData } = await supabase
      .from('users')
      .select('nama_lengkap')
      .eq('id', parsedTeknisiId)
      .single();
    if (uData && uData.nama_lengkap) techName = uData.nama_lengkap;

    let odpKode = existingTugas.odp_kode || null;
    if (!odpKode && existingTugas.odp_id) {
      try {
        const { data: odpRow } = await supabase.from('odp').select('kode_odp').eq('id', existingTugas.odp_id).single();
        if (odpRow?.kode_odp) odpKode = odpRow.kode_odp;
      } catch { /* abaikan */ }
    }

    const baseUrl = (process.env.APP_FRONTEND_URL || 'https://sto-telkom.vercel.app').replace(/\/+$/, '');
    const magicLink = baseUrl;
    const broadcastClaim = telegramService.templateKlaimTiket({
      tugas: {
        ...existingTugas,
        id: parsedId,
        odp_kode: odpKode || 'Titik ODP Belum Ditentukan'
      },
      teknisiNama: techName,
      magicLink,
      baseUrl
    });

    const tgResult = await telegramService.kirimKeGrup(broadcastClaim, {
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: '📦 AJUKAN MATERIAL / BUKA TIKET',
              url: magicLink
            }
          ]
        ]
      }
    });
    if (tgResult && tgResult.ok === false) {
      console.error('[TelegramBot Error]:', tgResult.description || tgResult.error);
    }
  } catch (tgClaimErr) {
    console.error('[TelegramBot Error]:', tgClaimErr.message);
  }

  return successResponse(res, 200, 'Tugas berhasil diambil oleh teknisi', data, { tugas: data });
};

// 6. Ambil daftar tugas yang masih terbuka (belum diambil teknisi)
exports.getOpenTugas = async (req, res) => {
  const { data, error } = await supabase
    .from('tugas')
    .select('*')
    .or('teknisi_id.is.null,status.eq.Open,status.eq.menunggu')
    .order('id', { ascending: false });

  if (error) {
    return errorResponse(res, 500, 'Gagal mengambil data tugas terbuka', error.message);
  }

  return successResponse(res, 200, 'Data tugas terbuka berhasil diambil', data, { tugas: data });
};

// 7. Teknisi melihat daftar tugas miliknya
exports.getTugasByTeknisi = async (req, res) => {
  const { id } = req.params;

  const parsedId = parseInt(id, 10);
  if (!id || isNaN(parsedId) || parsedId <= 0) {
    return errorResponse(res, 400, 'ID teknisi tidak valid');
  }

  const { data, error } = await supabase
    .from('tugas')
    .select('*')
    .eq('teknisi_id', parsedId)
    .order('id', { ascending: false });

  if (error) {
    return errorResponse(res, 500, 'Gagal mengambil data tugas', error.message);
  }

  return successResponse(res, 200, 'Data tugas berhasil diambil', data, { tugas: data });
};

// 8. Teknisi upload foto bukti & selesaikan tugas
exports.selesaikanTugas = async (req, res) => {
  const { id } = req.params;

  const parsedId = parseInt(id, 10);
  if (!id || isNaN(parsedId) || parsedId <= 0) {
    return errorResponse(res, 400, 'ID tugas tidak valid');
  }

  let fotoUrl = req.body.foto_bukti || null;

  if (req.file) {
    const rawExt = req.file.originalname ? req.file.originalname.split('.').pop() : 'jpg';
    const ext = (rawExt || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '');
    const fileName = `tugas-${parsedId}-${Date.now()}.${ext}`;

    const { error: errUpload } = await supabase.storage
      .from('bukti-foto')
      .upload(fileName, req.file.buffer, {
        contentType: req.file.mimetype,
      });

    if (!errUpload) {
      const { data: publicUrlData } = supabase.storage
        .from('bukti-foto')
        .getPublicUrl(fileName);
      fotoUrl = publicUrlData ? publicUrlData.publicUrl : '';
    }
  }

  const updateFields = {
    status: 'Done',
  };
  if (fotoUrl) updateFields.foto_bukti = fotoUrl;

  const { data: tugasUpdated, error: errUpdate } = await supabase
    .from('tugas')
    .update(updateFields)
    .eq('id', parsedId)
    .select()
    .single();

  if (errUpdate) {
    return errorResponse(res, 500, 'Gagal update status tugas', errUpdate.message);
  }

  return successResponse(res, 200, 'Tugas berhasil diselesaikan', tugasUpdated, { tugas: tugasUpdated });
};

// 9. Pimpinan lihat semua tugas yang masih aktif
exports.getTugasAktif = async (req, res) => {
  const { data, error } = await supabase
    .from('tugas')
    .select(`
      id,
      jenis_kerja,
      lokasi,
      status,
      teknisi:teknisi_id ( id, nama_lengkap )
    `)
    .neq('status', 'Done')
    .order('id', { ascending: false });

  if (error) {
    return errorResponse(res, 500, 'Gagal mengambil data tugas aktif', error.message);
  }

  return successResponse(res, 200, 'Data tugas aktif berhasil diambil', data, { tugas: data });
};

// 10. FASE 4: Teknisi Check-In di Lokasi Pelanggan (Catat GPS Satu Kali & Notif Telegram)
exports.checkInTugas = async (req, res) => {
  const { id } = req.params;
  const { latitude, longitude, teknisi_nama } = req.body;
  const parsedId = parseInt(id, 10);

  if (isNaN(parsedId) || parsedId <= 0) {
    return errorResponse(res, 400, 'ID tugas tidak valid');
  }

  const waktuWib = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) + ' WIB';
  const parsedLat = (latitude !== undefined && latitude !== null && latitude !== '' && Number.isFinite(Number(latitude))) ? Number(latitude) : null;
  const parsedLng = (longitude !== undefined && longitude !== null && longitude !== '' && Number.isFinite(Number(longitude))) ? Number(longitude) : null;

  // Ambil detail tugas untuk data notifikasi & validasi status
  let tugasData = { id: parsedId };
  try {
    const { data: tData } = await supabase.from('tugas').select('*').eq('id', parsedId).single();
    if (tData) {
      tugasData = tData;
      const st = String(tData.status || '').toLowerCase().trim();
      if (st === 'done' || st === 'closed' || st === 'selesai') {
        return errorResponse(res, 400, 'Tiket sudah selesai dikerjakan (Done) dan tidak dapat melakukan check-in ulang');
      }
      // Guard kepemilikan tiket (anti-IDOR): teknisi hanya boleh check-in pada tiket miliknya
      if (
        req.user?.role === 'teknisi' &&
        tData.teknisi_id &&
        Number(tData.teknisi_id) !== 99 &&
        Number(tData.teknisi_id) !== Number(req.user.id)
      ) {
        return errorResponse(res, 403, `Akses ditolak. Tiket #${parsedId} sedang ditangani oleh teknisi lain.`);
      }
    }
  } catch (errLookup) {
    console.error('[TelegramBot Error]: Lookup tugas checkIn:', errLookup.message);
  }

  // Simpan status In-Progress ke Supabase
  try {
    await supabase.from('tugas').update({
      status: 'In-Progress'
    }).eq('id', parsedId);
  } catch {
    // Ignore fallback
  }

  let tgResult = { success: false };
  try {
    const msg = telegramService.templateCheckIn({
      tugas: tugasData,
      teknisiNama: teknisi_nama || 'Teknisi Lapangan',
      latitude: parsedLat,
      longitude: parsedLng,
      waktuWib
    });
    tgResult = await telegramService.sendTelegramMessage(msg);
    if (!tgResult.success && !tgResult.disabled) {
      console.error('[TelegramBot Error]: Check-in broadcast gagal:', tgResult.details || tgResult.error);
    }
  } catch (tgErr) {
    console.error('[TelegramBot Error]:', tgErr.message);
  }

  return successResponse(res, 200, 'Teknisi berhasil check-in di lokasi pelanggan', {
    tugas_id: parsedId,
    latitude: parsedLat,
    longitude: parsedLng,
    waktu: waktuWib,
    telegram: tgResult
  });
};

// 11. FASE 5: Closing Pekerjaan, Retur Material Atomik & Pembaruan ODP WebGIS (Transaksi Database Berantai)
exports.closeTugas = async (req, res) => {
  const { id } = req.params;
  const {
    redaman_dbm,
    foto_ont,
    foto_bukti,
    foto_sn,
    foto_opm,
    foto_rumah,
    foto_sisa,
    tanda_tangan_pelanggan,
    ttd_teknisi,
    ttd_pelanggan,
    sn_ont,
    port_odp,
    odp_id,
    odp_kode,
    pelanggan_nama,
    catatan_selesai,
    catatan_teknisi,
    catatan,
    reconciliation,
    kelebihan_material,
    retur_ke_gudang
  } = req.body;

  const parsedId = parseInt(id, 10);
  if (isNaN(parsedId) || parsedId <= 0) {
    return errorResponse(res, 400, 'ID tugas tidak valid');
  }

  // Ambil metadata asli tugas dari Supabase + Guard Idempotency (cegah double close / double return / double port increment)
  const { data: existingTugas, error: findErr } = await supabase
    .from('tugas')
    .select('*')
    .eq('id', parsedId)
    .single();

  if (findErr || !existingTugas) {
    return errorResponse(res, 404, `Tiket tugas #${parsedId} tidak ditemukan di database`);
  }

  const prevStatus = String(existingTugas.status || '').toLowerCase().trim();
  if (prevStatus === 'done' || prevStatus === 'closed' || prevStatus === 'selesai') {
    return errorResponse(res, 409, `Tiket #${parsedId} sudah ditutup (Done) sebelumnya. Transaksi duplikat dicegah.`);
  }

  // Guard kepemilikan tiket (anti-IDOR): teknisi hanya boleh closing tiket miliknya sendiri
  if (
    req.user?.role === 'teknisi' &&
    existingTugas.teknisi_id &&
    Number(existingTugas.teknisi_id) !== 99 &&
    Number(existingTugas.teknisi_id) !== Number(req.user.id)
  ) {
    return errorResponse(res, 403, `Akses ditolak. Tiket #${parsedId} bukan milik akun teknisi Anda.`);
  }

  const hasValidRedaman =
    redaman_dbm !== undefined &&
    redaman_dbm !== null &&
    redaman_dbm !== '' &&
    !Number.isNaN(parseFloat(redaman_dbm));
  const redaman = hasValidRedaman ? Math.round(parseFloat(redaman_dbm) * 100) / 100 : null;
  if (redaman !== null && (redaman > 0 || redaman < -45)) {
    return errorResponse(res, 400, `Nilai redaman optik (${redaman} dBm) berada di luar rentang wajar (-45 s.d. 0 dBm).`);
  }
  // Kunci SN ONT resmi yang sudah dialokasikan Gudang pada tiket (anti input ngasal / overwrite saat closing)
  const lockedWarehouseSn = (existingTugas.sn_ont && String(existingTugas.sn_ont).trim() && String(existingTugas.sn_ont).trim() !== '-')
    ? String(existingTugas.sn_ont).trim().toUpperCase()
    : null;
  const sn = lockedWarehouseSn || ((sn_ont && String(sn_ont).trim()) ? String(sn_ont).trim().toUpperCase() : '-');
  const cleanPort = (port_odp !== undefined && port_odp !== null && String(port_odp).trim())
    ? String(port_odp).trim().padStart(2, '0')
    : null;
  const rawCatatan = catatan_selesai ?? catatan_teknisi ?? catatan ?? null;
  const cleanCatatan = (rawCatatan !== null && String(rawCatatan).trim()) ? String(rawCatatan).trim() : null;
  const bastpNo = `BASTP/TA-PYK/${new Date().getFullYear()}/${String(parsedId).padStart(4, '0')}`;

  // Validasi ODP & Port bentrok untuk pekerjaan Pasang Baru (PSB) SEBELUM memutasi database
  const isPsbJob = /pasang\s*baru|\bpsb\b/i.test(String(existingTugas.jenis_kerja || ''));
  const targetOdpRef = odp_id || odp_kode || existingTugas.odp_id || null;
  let resolvedOdpRow = null;

  if (targetOdpRef) {
    try {
      let qOdp = supabase.from('odp').select('*');
      const numOdp = parseInt(targetOdpRef, 10);
      if (!isNaN(numOdp) && /^\d+$/.test(String(targetOdpRef).trim())) {
        qOdp = qOdp.eq('id', numOdp);
      } else {
        qOdp = qOdp.ilike('kode_odp', String(targetOdpRef).trim());
      }
      const { data: oRow } = await qOdp.maybeSingle();
      if (oRow) resolvedOdpRow = oRow;
    } catch { /* ignore */ }
  }

  if (isPsbJob && resolvedOdpRow) {
    const cap = parseInt(resolvedOdpRow.kapasitas_port, 10) || 8;
    const used = parseInt(resolvedOdpRow.port_terpakai, 10) || 0;
    if (used >= cap || String(resolvedOdpRow.status || '').toLowerCase() === 'penuh') {
      return errorResponse(
        res,
        409,
        `ODP ${resolvedOdpRow.kode_odp} sudah PENUH (${used}/${cap} port terpakai)! Tidak dapat melakukan closing Pasang Baru pada ODP penuh.`
      );
    }

    if (cleanPort) {
      const portNum = parseInt(cleanPort, 10);
      if (!isNaN(portNum) && (portNum < 1 || portNum > cap)) {
        return errorResponse(res, 400, `Nomor Port ODP (${cleanPort}) di luar kapasitas ${resolvedOdpRow.kode_odp} (Port 1 s/d ${cap}).`);
      }

      // Cek apakah nomor port yang sama sudah dipakai oleh pelanggan lain di ODP ini
      const { data: conflictTasks } = await supabase
        .from('tugas')
        .select('id, port_odp, status')
        .eq('odp_id', resolvedOdpRow.id)
        .neq('id', parsedId);

      const portOccupied = (conflictTasks || []).some(ct => {
        const st = String(ct.status || '').toLowerCase();
        const isDoneRow = st === 'done' || st === 'closed' || st === 'selesai';
        const ctPort = ct.port_odp ? String(ct.port_odp).trim().padStart(2, '0') : '';
        return isDoneRow && ctPort === cleanPort;
      });

      if (portOccupied) {
        return errorResponse(
          res,
          409,
          `Port ${cleanPort} pada ODP ${resolvedOdpRow.kode_odp} SUDAH TERPAKAI oleh pelanggan lain! Pilih nomor port yang masih kosong.`
        );
      }
    }
  }

  // Validasi & Sanitasi Rekonsiliasi Material & Retur Gudang (Atomik)
  const normalizedRec = Array.isArray(reconciliation)
    ? reconciliation.map(item => {
        const diambil = Math.max(0, parseInt(item.jumlah_diambil, 10) || 0);
        const rawTerpakai = parseInt(item.jumlah_terpakai, 10);
        const terpakai = Number.isNaN(rawTerpakai) ? diambil : Math.max(0, Math.min(diambil, rawTerpakai));
        const sisa = Math.max(0, diambil - terpakai);
        return {
          barang_id: item.barang_id ? parseInt(item.barang_id, 10) : null,
          nama_barang: String(item.nama_barang || 'Material').trim(),
          satuan: String(item.satuan || 'pcs').trim(),
          jumlah_diambil: diambil,
          jumlah_terpakai: terpakai,
          jumlah_sisa: sisa,
          sn: item.sn || null,
          status: sisa > 0 ? 'SEBAGIAN TERPASANG & RETUR' : 'TERPASANG DI PELANGGAN (CONSUMED)'
        };
      })
    : [];

  // Upload masing-masing foto Base64 ke Supabase Storage bucket 'bukti-foto' secara paralel
  const ts = Date.now();
  const fallbackOntInput = (!foto_rumah && (foto_ont || foto_bukti)) ? (foto_ont || foto_bukti) : null;

  const rawTtdPelanggan = ttd_pelanggan || tanda_tangan_pelanggan || null;
  const [urlSn, urlOpm, urlRumah, urlSisa, urlOntFallback, urlTtdTeknisi, urlTtdPelanggan] = await Promise.all([
    foto_sn ? uploadBase64ToStorage(foto_sn, `closing/tugas-${parsedId}-sn-${ts}.jpg`) : Promise.resolve(null),
    foto_opm ? uploadBase64ToStorage(foto_opm, `closing/tugas-${parsedId}-opm-${ts}.jpg`) : Promise.resolve(null),
    foto_rumah ? uploadBase64ToStorage(foto_rumah, `closing/tugas-${parsedId}-rumah-${ts}.jpg`) : Promise.resolve(null),
    foto_sisa ? uploadBase64ToStorage(foto_sisa, `closing/tugas-${parsedId}-sisa-${ts}.jpg`) : Promise.resolve(null),
    fallbackOntInput ? uploadBase64ToStorage(fallbackOntInput, `closing/tugas-${parsedId}-bukti-${ts}.jpg`) : Promise.resolve(null),
    ttd_teknisi ? uploadBase64ToStorage(ttd_teknisi, `closing/tugas-${parsedId}-ttd-teknisi-${ts}.png`) : Promise.resolve(null),
    rawTtdPelanggan ? uploadBase64ToStorage(rawTtdPelanggan, `closing/tugas-${parsedId}-ttd-pelanggan-${ts}.png`) : Promise.resolve(null),
  ]);

  const fotoBuktiFinal = urlRumah || urlSn || urlOpm || urlOntFallback || existingTugas?.foto_bukti || null;
  const waktuSelesaiIso = new Date().toISOString();

  const normalizedKelebihan = kelebihan_material
    ? {
        ada: Boolean(kelebihan_material.ada),
        rincian: String(kelebihan_material.rincian || '').trim(),
        foto: urlSisa || kelebihan_material.foto || null,
        retur_ke_gudang: Boolean(retur_ke_gudang)
      }
    : null;

  // 1. Proses Retur Stok ke Gudang SECARA ATOMIK dengan rollback log jika ada kegagalan
  const returnedBarangList = [];
  const rollbackReturLog = [];
  const shouldReturnStock = Boolean(retur_ke_gudang) && normalizedRec.some(r => r.jumlah_sisa > 0 && r.barang_id);

  const rollbackRetur = async () => {
    for (const entry of rollbackReturLog) {
      try {
        await supabase.from('barang').update({ stok: entry.prevStok }).eq('id', entry.barangId);
      } catch (rbErr) {
        console.error('[closeTugas Rollback] Gagal kembalikan stok retur:', entry.barangId, rbErr.message);
      }
    }
  };

  if (shouldReturnStock) {
    // Agregasi jumlah retur per barang_id
    const returByBarang = new Map();
    normalizedRec.forEach(item => {
      if (item.barang_id && item.jumlah_sisa > 0) {
        returByBarang.set(item.barang_id, (returByBarang.get(item.barang_id) || 0) + item.jumlah_sisa);
      }
    });

    for (const [bId, qtySisa] of returByBarang.entries()) {
      const { data: bRow, error: errB } = await supabase
        .from('barang')
        .select('id, nama_barang, stok, satuan')
        .eq('id', bId)
        .single();

      if (errB || !bRow) {
        await rollbackRetur();
        return errorResponse(res, 404, `Gagal retur atomik: Barang #${bId} tidak ditemukan di gudang`);
      }

      const prevStok = Number(bRow.stok) || 0;
      const newStok = prevStok + qtySisa;

      const { data: updB, error: errUpdB } = await supabase
        .from('barang')
        .update({ stok: newStok })
        .eq('id', bId)
        .eq('stok', prevStok)
        .select('id, nama_barang, stok, satuan')
        .single();

      if (errUpdB || !updB) {
        await rollbackRetur();
        return errorResponse(res, 409, `Gagal retur atomik pada ${bRow.nama_barang}: stok gudang berubah bersamaan, silakan coba lagi`);
      }

      rollbackReturLog.push({ barangId: bId, prevStok, newStok });
      returnedBarangList.push(updB);
    }
  }

  const updatePayload = {
    status: 'Done',
    foto_bukti: fotoBuktiFinal,
    foto_sn: urlSn || existingTugas?.foto_sn || null,
    foto_opm: urlOpm || existingTugas?.foto_opm || null,
    foto_rumah: urlRumah || existingTugas?.foto_rumah || null,
    foto_sisa: foto_sisa === null ? null : (urlSisa || existingTugas?.foto_sisa || null),
    ttd_teknisi: urlTtdTeknisi || existingTugas?.ttd_teknisi || null,
    ttd_pelanggan: urlTtdPelanggan || existingTugas?.ttd_pelanggan || null,
    bastp_approved: false,
    sn_ont: sn !== '-' ? sn : (existingTugas?.sn_ont || null),
    redaman_dbm: redaman !== null ? redaman : (existingTugas?.redaman_dbm ?? null),
    port_odp: cleanPort || existingTugas?.port_odp || null,
    catatan_selesai: cleanCatatan || existingTugas?.catatan_selesai || null,
    waktu_selesai: waktuSelesaiIso,
    ...(resolvedOdpRow?.id ? { odp_id: resolvedOdpRow.id } : {}),
    ...(normalizedRec.length > 0 ? { reconciliation: normalizedRec } : {}),
    ...(normalizedKelebihan ? { kelebihan_material: normalizedKelebihan } : {})
  };

  // 2. Perbarui status tugas menjadi 'Done' (schema-adaptive untuk kolom JSONB opsional)
  let updatedTugas = null;
  try {
    let payloadToTry = { ...updatePayload };
    let updData = null;
    let updErr = null;

    for (let attempt = 0; attempt < 8; attempt++) {
      const resUpd = await supabase
        .from('tugas')
        .update(payloadToTry)
        .eq('id', parsedId)
        .neq('status', 'Done')
        .select()
        .single();

      updData = resUpd.data;
      updErr = resUpd.error;
      if (!updErr) break;

      const msg = String(updErr.message || '').toLowerCase();
      let stripped = false;
      for (const optCol of ['ttd_teknisi', 'ttd_pelanggan', 'bastp_approved', 'reconciliation', 'kelebihan_material', 'odp_id']) {
        if (msg.includes(optCol) && optCol in payloadToTry) {
          delete payloadToTry[optCol];
          stripped = true;
          break;
        }
      }
      if (!stripped) break;
    }

    if (updErr || !updData) {
      await rollbackRetur();
      console.warn('[closeTugas] Supabase update error:', updErr?.message);
      return errorResponse(res, 500, 'Gagal menyimpan dokumentasi closing BASTP ke Supabase (stok retur dibatalkan atomik)', updErr?.message);
    }
    updatedTugas = updData;
  } catch (err) {
    await rollbackRetur();
    console.warn('[closeTugas] Supabase update status notice:', err.message);
    return errorResponse(res, 500, 'Gagal memperbarui data tugas di Supabase', err.message);
  }

  // 3. Eksekusi Pembaruan ODP WebGIS jika pekerjaan PSB dan target ODP tersedia
  let updatedOdp = null;
  if (resolvedOdpRow && isPsbJob) {
    try {
      updatedOdp = await odpController.incrementPortOdpInternal(resolvedOdpRow.id, { rejectIfFull: false });
    } catch (odpErr) {
      console.warn('[closeTugas] ODP port increment notice:', odpErr.message);
    }
  } else if (resolvedOdpRow) {
    updatedOdp = resolvedOdpRow;
  }

  // 3b. Sinkronkan status SN ONT menjadi Terpasang di tabel ont_serials & upsert tabel pelanggan
  if (sn && sn !== '-') {
    try {
      await supabase
        .from('ont_serials')
        .update({
          status: 'Terpasang',
          tugas_id: parsedId,
          pelanggan: pelanggan_nama || existingTugas?.pelanggan_nama || 'Pelanggan STO',
          lokasi: existingTugas?.lokasi || 'Payakumbuh',
          bastp_no: bastpNo,
          updated_at: new Date().toISOString()
        })
        .eq('sn', sn);
    } catch { /* abaikan jika tabel ont_serials belum dimigrasi */ }
  }

  try {
    const pelRow = {
      id_pelanggan: `PLG-PYK-${String(parsedId).padStart(4, '0')}`,
      tugas_id: parsedId,
      nama: pelanggan_nama || existingTugas?.pelanggan_nama || `Pelanggan Tiket #${parsedId}`,
      no_telp: existingTugas?.pelanggan_telp || '-',
      alamat: existingTugas?.lokasi || 'Payakumbuh',
      latitude: updatedOdp?.latitude ?? null,
      longitude: updatedOdp?.longitude ?? null,
      odp_id: updatedOdp?.kode_odp || odp_kode || (resolvedOdpRow?.id ? String(resolvedOdpRow.id) : null),
      port_odp: updatePayload.port_odp,
      sn_ont: sn !== '-' ? sn : null,
      foto_rumah: updatePayload.foto_rumah || updatePayload.foto_bukti || null,
      status_langganan: 'Aktif Terpasang',
      tanggal_pasang: waktuSelesaiIso
    };
    await supabase.from('pelanggan').upsert([pelRow], { onConflict: 'tugas_id' });
  } catch { /* abaikan jika tabel pelanggan belum dimigrasi */ }

  // 4. Dispatch notifikasi ringkasan BASTP digital ke Grup Pimpinan di Telegram
  let tgResult = { success: false };
  try {
    const tgMsg = telegramService.templateClosingBastp({
      tugas: {
        ...(existingTugas || {}),
        ...(updatedTugas || {}),
        id: parsedId,
        pelanggan_nama: pelanggan_nama || existingTugas?.pelanggan_nama || null,
        odp_kode: updatedOdp?.kode_odp || odp_kode || 'Titik ODP Belum Ditentukan'
      },
      odp: updatedOdp,
      redamanDbm: redaman,
      snOnt: sn,
      bastpNo,
      portBaru: updatedOdp?.port_terpakai ?? null,
      kapasitasPort: updatedOdp?.kapasitas_port ?? null,
      statusOdp: updatedOdp?.status ?? null,
      tandaTanganPelanggan: Boolean(tanda_tangan_pelanggan)
    });

    tgResult = await telegramService.sendTelegramMessage(tgMsg);
    if (!tgResult.success && !tgResult.disabled) {
      console.error('[TelegramBot Error]: Closing BASTP broadcast gagal:', tgResult.details || tgResult.error);
    }
  } catch (tgErr) {
    console.error('[TelegramBot Error]:', tgErr.message);
  }

  return successResponse(res, 200, 'Tiket berhasil di-close, retur material & stok gudang sinkron atomik, dan BASTP diterbitkan!', {
    tugas_id: parsedId,
    status: 'Done',
    sn_ont: sn,
    sn_status: sn !== '-' ? 'Active' : null,
    redaman_dbm: redaman,
    port_odp: updatePayload.port_odp,
    catatan_selesai: updatePayload.catatan_selesai,
    waktu_selesai: updatePayload.waktu_selesai,
    foto_bukti: updatePayload.foto_bukti,
    foto_sn: updatePayload.foto_sn,
    foto_opm: updatePayload.foto_opm,
    foto_rumah: updatePayload.foto_rumah,
    foto_sisa: updatePayload.foto_sisa,
    ttd_teknisi: updatePayload.ttd_teknisi,
    ttd_pelanggan: updatePayload.ttd_pelanggan,
    bastp_approved: false,
    reconciliation: normalizedRec,
    kelebihan_material: normalizedKelebihan,
    returned_barang: returnedBarangList,
    tanda_tangan_pelanggan: Boolean(urlTtdPelanggan || tanda_tangan_pelanggan),
    bastp_no: bastpNo,
    odp_updated: updatedOdp,
    tugas: {
      ...updatedTugas,
      ttd_teknisi: updatePayload.ttd_teknisi,
      ttd_pelanggan: updatePayload.ttd_pelanggan,
      bastp_approved: false,
      reconciliation: normalizedRec,
      kelebihan_material: normalizedKelebihan
    },
    telegram: tgResult
  });
};

// 12. Pengesahan BASTP oleh Pimpinan (Menambahkan Tanda Tangan Pimpinan & Stempel Resmi Telkom Akses)
exports.approveBastp = async (req, res) => {
  const parsedId = parseInt(req.params.id, 10);
  if (Number.isNaN(parsedId) || parsedId <= 0) {
    return errorResponse(res, 400, 'ID tugas tidak valid');
  }

  const { data: existingTugas, error: findErr } = await supabase
    .from('tugas')
    .select('*')
    .eq('id', parsedId)
    .single();

  if (findErr || !existingTugas) {
    return errorResponse(res, 404, `Tiket tugas #${parsedId} tidak ditemukan`);
  }

  const st = String(existingTugas.status || '').toLowerCase().trim();
  if (st !== 'done' && st !== 'closed' && st !== 'selesai') {
    return errorResponse(res, 400, 'BASTP hanya dapat disahkan setelah pekerjaan selesai (Done)');
  }

  if (existingTugas.bastp_approved === true) {
    return errorResponse(res, 409, `BASTP Tiket #${parsedId} sudah disahkan sebelumnya dan bersifat final.`);
  }

  const { ttd_pimpinan } = req.body || {};
  if (!ttd_pimpinan || !String(ttd_pimpinan).trim()) {
    return errorResponse(res, 400, 'Tanda tangan digital Pimpinan wajib digoreskan sebelum mengesahkan BASTP');
  }

  const ts = Date.now();
  const urlTtdPimpinan = await uploadBase64ToStorage(ttd_pimpinan, `closing/tugas-${parsedId}-ttd-pimpinan-${ts}.png`);

  const approvedAt = new Date().toISOString();
  const approvedBy = req.user?.nama_lengkap || req.body?.approved_by || 'Robby Permana Putra';

  let payloadToTry = {
    bastp_approved: true,
    bastp_approved_at: approvedAt,
    bastp_approved_by: approvedBy,
    ...(urlTtdPimpinan ? { ttd_pimpinan: urlTtdPimpinan } : {})
  };

  let updData = null;
  let updErr = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    const resUpd = await supabase
      .from('tugas')
      .update(payloadToTry)
      .eq('id', parsedId)
      .select()
      .single();
    updData = resUpd.data;
    updErr = resUpd.error;
    if (!updErr) break;
    const msg = String(updErr.message || '').toLowerCase();
    let stripped = false;
    for (const optCol of ['ttd_pimpinan', 'bastp_approved_by', 'bastp_approved_at', 'bastp_approved']) {
      if (msg.includes(optCol) && optCol in payloadToTry) {
        delete payloadToTry[optCol];
        stripped = true;
        break;
      }
    }
    if (!stripped || Object.keys(payloadToTry).length === 0) break;
  }

  if (updErr && Object.keys(payloadToTry).length > 0) {
    return errorResponse(res, 500, 'Gagal menyimpan pengesahan BASTP ke database', updErr.message);
  }

  const finalPayload = {
    ...(updData || existingTugas),
    bastp_approved: true,
    bastp_approved_at: approvedAt,
    bastp_approved_by: approvedBy,
    ttd_pimpinan: urlTtdPimpinan || updData?.ttd_pimpinan || null
  };

  return successResponse(res, 200, `BASTP Tiket #${parsedId} resmi disahkan oleh ${approvedBy}!`, {
    tugas: finalPayload,
    bastp_approved: true,
    bastp_approved_at: approvedAt,
    bastp_approved_by: approvedBy,
    ttd_pimpinan: finalPayload.ttd_pimpinan
  });
};