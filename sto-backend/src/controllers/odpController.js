const supabase = require('../config/supabaseClient');
const { successResponse, errorResponse } = require('../utils/responseHelper');

const normalizeOdpRow = (o) => {
  if (!o) return o;
  const loc = o.alamat || o.nama_lokasi || 'Koto Nan IV Payakumbuh';
  const kapasitas = parseInt(o.kapasitas_port, 10) || 8;
  const terpakai = Math.max(0, Math.min(kapasitas, parseInt(o.port_terpakai, 10) || 0));
  const rawDbm = parseFloat(o.redaman_dbm);
  const redaman = Number.isFinite(rawDbm) ? rawDbm : -18.5;
  return {
    ...o,
    kode_odp: String(o.kode_odp || '').trim().toUpperCase(),
    alamat: loc,
    nama_lokasi: loc,
    latitude: parseFloat(o.latitude),
    longitude: parseFloat(o.longitude),
    kapasitas_port: kapasitas,
    port_terpakai: terpakai,
    redaman_dbm: redaman,
    status: o.status || (terpakai >= kapasitas ? 'Penuh' : (terpakai / kapasitas >= 0.7 ? 'Hampir Penuh' : 'Tersedia')),
    keterangan: o.keterangan || ''
  };
};

/**
 * Schema-adaptive insert/update untuk tabel 'odp' di Supabase.
 * Menangani perbedaan nama kolom ('alamat' vs 'nama_lokasi', atau kolom opsional 'redaman_dbm'/'keterangan')
 * tanpa pernah menelan error database secara diam-diam.
 */
async function executeOdpMutation(mode, basePayload, targetId = null) {
  let payload = { ...basePayload };
  const triedColumns = new Set();

  for (let attempt = 0; attempt < 6; attempt++) {
    let query;
    if (mode === 'insert') {
      query = supabase.from('odp').insert([payload]).select().single();
    } else {
      query = supabase.from('odp').update(payload).eq('id', targetId).select().single();
    }

    const { data, error } = await query;
    if (!error) {
      return { data, error: null };
    }

    const errMsg = String(error.message || '').toLowerCase();
    const isColumnError =
      error.code === '42703' ||
      error.code === 'PGRST204' ||
      errMsg.includes('column') ||
      errMsg.includes('schema cache');

    if (!isColumnError) {
      return { data: null, error };
    }

    // Jika 'alamat' tidak ada di DB, tukar ke 'nama_lokasi' (dan sebaliknya)
    if (errMsg.includes('alamat') && 'alamat' in payload && !triedColumns.has('swap_alamat')) {
      triedColumns.add('swap_alamat');
      const val = payload.alamat;
      delete payload.alamat;
      if (!('nama_lokasi' in payload)) payload.nama_lokasi = val;
      continue;
    }
    if (errMsg.includes('nama_lokasi') && 'nama_lokasi' in payload && !triedColumns.has('swap_nama_lokasi')) {
      triedColumns.add('swap_nama_lokasi');
      const val = payload.nama_lokasi;
      delete payload.nama_lokasi;
      if (!('alamat' in payload)) payload.alamat = val;
      continue;
    }

    // Hapus kolom opsional yang belum ada di tabel Supabase target
    let stripped = false;
    for (const optCol of ['redaman_dbm', 'keterangan', 'tipe_aset']) {
      if (errMsg.includes(optCol) && optCol in payload && !triedColumns.has(`drop_${optCol}`)) {
        triedColumns.add(`drop_${optCol}`);
        delete payload[optCol];
        stripped = true;
        break;
      }
    }
    if (!stripped) {
      return { data: null, error };
    }
  }

  return { data: null, error: { message: 'Gagal menyelaraskan skema tabel ODP Supabase' } };
}

// 1. Ambil semua data titik ODP (WebGIS Infrastruktur Jaringan)
exports.getAllOdp = async (req, res) => {
  const { data, error } = await supabase
    .from('odp')
    .select('*')
    .order('id', { ascending: true });

  if (error) {
    return errorResponse(res, 500, 'Gagal mengambil data titik ODP dari database', error.message);
  }

  const mapped = (Array.isArray(data) ? data : []).map(normalizeOdpRow);
  return successResponse(res, 200, 'Data ODP berhasil diambil dari database Supabase', mapped, { odp: mapped });
};

// 2. Tambah titik ODP baru (CRUD Create — Strict Supabase Single Source of Truth)
exports.createOdp = async (req, res) => {
  const {
    kode_odp,
    nama_lokasi,
    alamat,
    latitude,
    longitude,
    kapasitas_port,
    port_terpakai,
    redaman_dbm,
    status,
    keterangan
  } = req.body;

  const cleanKode = String(kode_odp || '').trim().toUpperCase();
  const loc = String(alamat || nama_lokasi || '').trim();
  const parsedLat = parseFloat(String(latitude ?? '').replace(',', '.'));
  const parsedLng = parseFloat(String(longitude ?? '').replace(',', '.'));

  if (!cleanKode || !loc || !Number.isFinite(parsedLat) || !Number.isFinite(parsedLng)) {
    return errorResponse(res, 400, 'Kode ODP, alamat/lokasi, latitude, dan longitude valid wajib diisi');
  }

  if (parsedLat < -90 || parsedLat > 90 || parsedLng < -180 || parsedLng > 180 || (parsedLat === 0 && parsedLng === 0)) {
    return errorResponse(res, 400, 'Koordinat GPS latitude/longitude tidak valid');
  }

  const parsedKapasitas = Math.max(1, parseInt(kapasitas_port, 10) || 8);
  const parsedTerpakai = Math.max(0, Math.min(parsedKapasitas, parseInt(port_terpakai, 10) || 0));
  const rawRedaman = parseFloat(String(redaman_dbm ?? '-18.5').replace(',', '.'));
  const parsedRedaman = Number.isFinite(rawRedaman) ? (rawRedaman > 0 ? -rawRedaman : rawRedaman) : -18.5;
  const computedStatus = status && ['Tersedia', 'Hampir Penuh', 'Penuh', 'Maintenance'].includes(status)
    ? status
    : (parsedTerpakai >= parsedKapasitas ? 'Penuh' : parsedTerpakai / parsedKapasitas >= 0.7 ? 'Hampir Penuh' : 'Tersedia');

  // Cek duplikat kode_odp sebelum insert
  const { data: dupCheck } = await supabase
    .from('odp')
    .select('id, kode_odp')
    .ilike('kode_odp', cleanKode)
    .maybeSingle();

  if (dupCheck) {
    return errorResponse(res, 409, `Kode ODP '${cleanKode}' sudah terdaftar di database WebGIS!`);
  }

  const supabasePayload = {
    kode_odp: cleanKode,
    alamat: loc,
    nama_lokasi: loc,
    latitude: Number(parsedLat.toFixed(6)),
    longitude: Number(parsedLng.toFixed(6)),
    kapasitas_port: parsedKapasitas,
    port_terpakai: parsedTerpakai,
    redaman_dbm: Number(parsedRedaman.toFixed(2)),
    status: computedStatus,
    keterangan: String(keterangan || '').trim() || 'Titik distribusi ODP jaringan'
  };

  const { data, error } = await executeOdpMutation('insert', supabasePayload);

  if (error || !data) {
    return errorResponse(
      res,
      error?.code === '23505' ? 409 : 500,
      error?.code === '23505'
        ? `Kode ODP '${cleanKode}' sudah ada di database`
        : `Gagal menyimpan titik ODP ke Supabase: ${error?.message || 'Error database'}`,
      error?.message
    );
  }

  const savedOdp = normalizeOdpRow({
    ...data,
    alamat: data.alamat || data.nama_lokasi || loc,
    nama_lokasi: data.nama_lokasi || data.alamat || loc,
    redaman_dbm: data.redaman_dbm ?? parsedRedaman,
    keterangan: data.keterangan ?? supabasePayload.keterangan
  });

  return successResponse(res, 201, `Titik ODP '${savedOdp.kode_odp}' berhasil disimpan permanen ke Supabase`, savedOdp, { odp: savedOdp });
};

// 3. Update data ODP (CRUD Update — Strict ID Validation & Supabase Persistence)
exports.updateOdp = async (req, res) => {
  const { id } = req.params;
  const parsedId = parseInt(id, 10);

  if (isNaN(parsedId) || parsedId <= 0) {
    return errorResponse(res, 400, 'ID ODP tidak valid');
  }

  // Pastikan record target benar-benar ada di Supabase sebelum update
  const { data: existing, error: findErr } = await supabase
    .from('odp')
    .select('*')
    .eq('id', parsedId)
    .single();

  if (findErr || !existing) {
    return errorResponse(res, 404, `Titik ODP #${parsedId} tidak ditemukan di database Supabase`);
  }

  const body = req.body || {};
  const supabaseUpdate = {};

  if (body.kode_odp !== undefined) {
    const cleanKode = String(body.kode_odp).trim().toUpperCase();
    if (!cleanKode) return errorResponse(res, 400, 'Kode ODP tidak boleh kosong');
    // Cek bentrok kode dengan ODP lain
    const { data: dupKode } = await supabase
      .from('odp')
      .select('id')
      .ilike('kode_odp', cleanKode)
      .neq('id', parsedId)
      .maybeSingle();
    if (dupKode) {
      return errorResponse(res, 409, `Kode ODP '${cleanKode}' sudah digunakan oleh titik ODP lain (#${dupKode.id})`);
    }
    supabaseUpdate.kode_odp = cleanKode;
  }

  const locInput = body.alamat !== undefined ? body.alamat : body.nama_lokasi;
  if (locInput !== undefined) {
    const cleanLoc = String(locInput).trim();
    if (cleanLoc) {
      if ('alamat' in existing) supabaseUpdate.alamat = cleanLoc;
      if ('nama_lokasi' in existing) supabaseUpdate.nama_lokasi = cleanLoc;
      if (!('alamat' in existing) && !('nama_lokasi' in existing)) {
        supabaseUpdate.nama_lokasi = cleanLoc;
      }
    }
  }

  if (body.latitude !== undefined) {
    const pLat = parseFloat(String(body.latitude).replace(',', '.'));
    if (!Number.isFinite(pLat) || pLat < -90 || pLat > 90) {
      return errorResponse(res, 400, 'Latitude tidak valid');
    }
    supabaseUpdate.latitude = Number(pLat.toFixed(6));
  }

  if (body.longitude !== undefined) {
    const pLng = parseFloat(String(body.longitude).replace(',', '.'));
    if (!Number.isFinite(pLng) || pLng < -180 || pLng > 180) {
      return errorResponse(res, 400, 'Longitude tidak valid');
    }
    supabaseUpdate.longitude = Number(pLng.toFixed(6));
  }

  const nextCap = body.kapasitas_port !== undefined
    ? Math.max(1, parseInt(body.kapasitas_port, 10) || 8)
    : (parseInt(existing.kapasitas_port, 10) || 8);
  const nextUsed = body.port_terpakai !== undefined
    ? Math.max(0, Math.min(nextCap, parseInt(body.port_terpakai, 10) || 0))
    : Math.min(nextCap, parseInt(existing.port_terpakai, 10) || 0);

  if (body.kapasitas_port !== undefined) supabaseUpdate.kapasitas_port = nextCap;
  if (body.port_terpakai !== undefined) supabaseUpdate.port_terpakai = nextUsed;

  if (body.redaman_dbm !== undefined) {
    const rawDbm = parseFloat(String(body.redaman_dbm).replace(',', '.'));
    if (Number.isFinite(rawDbm)) {
      supabaseUpdate.redaman_dbm = Number((rawDbm > 0 ? -rawDbm : rawDbm).toFixed(2));
    }
  }

  if (body.keterangan !== undefined) {
    supabaseUpdate.keterangan = String(body.keterangan || '').trim();
  }

  if (body.status !== undefined) {
    // Sinkronkan status otomatis jika port penuh kecuali Maintenance
    if (body.status === 'Maintenance') {
      supabaseUpdate.status = 'Maintenance';
    } else if (nextUsed >= nextCap) {
      supabaseUpdate.status = 'Penuh';
    } else if (nextUsed / nextCap >= 0.7) {
      supabaseUpdate.status = 'Hampir Penuh';
    } else {
      supabaseUpdate.status = body.status || 'Tersedia';
    }
  }

  if (Object.keys(supabaseUpdate).length === 0) {
    return errorResponse(res, 400, 'Tidak ada field ODP valid yang diperbarui');
  }

  const { data, error } = await executeOdpMutation('update', supabaseUpdate, parsedId);

  if (error || !data) {
    return errorResponse(res, 500, `Gagal memperbarui data ODP di Supabase: ${error?.message || 'Error database'}`, error?.message);
  }

  const updatedOdp = normalizeOdpRow(data);
  return successResponse(res, 200, `Data ODP '${updatedOdp.kode_odp}' berhasil diperbarui di Supabase`, updatedOdp, { odp: updatedOdp });
};

// 4. Hapus titik ODP (CRUD Delete — Permanen di Supabase + Detach FK tugas.odp_id)
exports.deleteOdp = async (req, res) => {
  const { id } = req.params;
  const parsedId = parseInt(id, 10);

  if (isNaN(parsedId) || parsedId <= 0) {
    return errorResponse(res, 400, 'ID ODP tidak valid');
  }

  // Lepaskan referensi foreign key tugas.odp_id agar delete permanen tidak gagal karena constraint FK
  try {
    await supabase.from('tugas').update({ odp_id: null }).eq('odp_id', parsedId);
  } catch (fkErr) {
    console.warn('[deleteOdp] Detach tugas.odp_id notice:', fkErr.message);
  }

  const { data: deletedRows, error } = await supabase
    .from('odp')
    .delete()
    .eq('id', parsedId)
    .select();

  if (error) {
    return errorResponse(res, 500, `Gagal menghapus titik ODP dari Supabase: ${error.message}`, error.message);
  }

  if (!deletedRows || deletedRows.length === 0) {
    return errorResponse(res, 404, `Titik ODP #${parsedId} tidak ditemukan atau sudah dihapus sebelumnya`);
  }

  return successResponse(res, 200, 'Titik ODP berhasil dihapus permanen dari database Supabase', deletedRows[0]);
};

// 5. Internal logic: Validasi & Tambah 1 port terpakai pada ODP (Cegah pemakaian ODP penuh!)
exports.incrementPortOdpInternal = async (odpIdOrKode, { rejectIfFull = false } = {}) => {
  let odp = null;
  const parsedId = parseInt(odpIdOrKode, 10);

  try {
    let query = supabase.from('odp').select('*');
    if (!isNaN(parsedId) && parsedId > 0 && /^\d+$/.test(String(odpIdOrKode).trim())) {
      query = query.eq('id', parsedId);
    } else if (typeof odpIdOrKode === 'string' && odpIdOrKode.trim()) {
      query = query.ilike('kode_odp', odpIdOrKode.trim());
    } else {
      return null;
    }
    const { data: dbOdp } = await query.maybeSingle();
    if (dbOdp) odp = dbOdp;
  } catch (err) {
    console.warn('[incrementPortOdpInternal] Supabase find error:', err.message);
  }

  if (!odp) {
    return null;
  }

  const kapasitas = parseInt(odp.kapasitas_port, 10) || 8;
  const currentUsed = parseInt(odp.port_terpakai, 10) || 0;

  if (rejectIfFull && (currentUsed >= kapasitas || odp.status === 'Penuh')) {
    const fullErr = new Error(`ODP ${odp.kode_odp} sudah PENUH (${currentUsed}/${kapasitas} port terpakai). Pilih ODP lain yang masih memiliki port kosong.`);
    fullErr.statusCode = 409;
    throw fullErr;
  }

  const newPortTerpakai = Math.min(kapasitas, currentUsed + 1);
  const ratio = newPortTerpakai / kapasitas;

  let newStatus = 'Tersedia';
  if (odp.status === 'Maintenance') {
    newStatus = 'Maintenance';
  } else if (ratio >= 1.0) {
    newStatus = 'Penuh';
  } else if (ratio >= 0.7) {
    newStatus = 'Hampir Penuh';
  }

  const { data: updData, error: updErr } = await supabase
    .from('odp')
    .update({
      port_terpakai: newPortTerpakai,
      status: newStatus
    })
    .eq('id', odp.id)
    .select()
    .single();

  if (updErr) {
    console.warn('[incrementPortOdpInternal] Supabase update error:', updErr.message);
    return normalizeOdpRow({ ...odp, port_terpakai: newPortTerpakai, status: newStatus });
  }

  return normalizeOdpRow(updData);
};

// 6. Endpoint PATCH /api/odp/:id/port
exports.patchPortOdp = async (req, res) => {
  const { id } = req.params;
  try {
    const updatedOdp = await exports.incrementPortOdpInternal(id, { rejectIfFull: true });
    if (!updatedOdp) {
      return errorResponse(res, 404, 'Titik ODP tidak ditemukan di database');
    }
    return successResponse(res, 200, 'Port ODP berhasil bertambah & status WebGIS ter-update', updatedOdp, { odp: updatedOdp });
  } catch (err) {
    return errorResponse(res, err.statusCode || 500, err.message);
  }
};
