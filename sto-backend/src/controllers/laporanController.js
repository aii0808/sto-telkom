const supabase = require('../config/supabaseClient');
const { successResponse, errorResponse } = require('../utils/responseHelper');

// Ambil semua data laporan audit (tugas yang sudah Done)
exports.getLaporan = async (req, res) => {
  const { data: tugasList, error: errTugas } = await supabase
    .from('tugas')
    .select(`
      id,
      jenis_kerja,
      lokasi,
      status,
      foto_bukti,
      teknisi:teknisi_id ( nama_lengkap ),
      pimpinan:pimpinan_id ( nama_lengkap )
    `)
    .eq('status', 'Done')
    .order('id', { ascending: false });

  if (errTugas) {
    return errorResponse(res, 500, 'Gagal mengambil data laporan', errTugas.message);
  }

  // Ambil seluruh permohonan yang sudah dirilis gudang sekali saja (mendukung single tugas_id & batch tugas_ids)
  const { data: releasedPermohonan, error: errPermohonan } = await supabase
    .from('permohonan')
    .select(`
      id,
      tugas_id,
      tugas_ids,
      status,
      waktu_request,
      detail_permohonan (
        jumlah_minta,
        barang:barang_id ( nama_barang, satuan )
      )
    `)
    .eq('status', 'Released');

  if (errPermohonan) {
    return errorResponse(res, 500, 'Gagal mengambil data material laporan', errPermohonan.message);
  }

  const permohonanList = Array.isArray(releasedPermohonan) ? releasedPermohonan : [];

  // Untuk tiap tugas, cocokan rincian material yang dirilis (single maupun batch tugas_ids)
  const laporanLengkap = (tugasList || []).map((tugas) => {
    const materialTerpakai = permohonanList.filter((p) => {
      const batchIds = Array.isArray(p.tugas_ids) && p.tugas_ids.length > 0
        ? p.tugas_ids.map(Number)
        : (p.tugas_id ? [Number(p.tugas_id)] : []);
      return Number(p.tugas_id) === Number(tugas.id) || batchIds.includes(Number(tugas.id));
    });

    return {
      ...tugas,
      material_terpakai: materialTerpakai,
    };
  });

  return successResponse(res, 200, 'Data laporan audit berhasil diambil', laporanLengkap, {
    laporan: laporanLengkap,
  });
};

// Ambil laporan untuk 1 tugas spesifik (detail audit per tiket)
exports.getLaporanById = async (req, res) => {
  const { id } = req.params;

  const parsedId = parseInt(id, 10);
  if (!id || isNaN(parsedId)) {
    return errorResponse(res, 400, 'ID tugas tidak valid');
  }

  const { data: tugas, error: errTugas } = await supabase
    .from('tugas')
    .select(`
      id,
      jenis_kerja,
      lokasi,
      status,
      foto_bukti,
      teknisi:teknisi_id ( nama_lengkap ),
      pimpinan:pimpinan_id ( nama_lengkap )
    `)
    .eq('id', parsedId)
    .single();

  if (errTugas || !tugas) {
    return errorResponse(res, 404, 'Tugas tidak ditemukan');
  }

  const { data: releasedPermohonan, error: errPermohonan } = await supabase
    .from('permohonan')
    .select(`
      id,
      tugas_id,
      tugas_ids,
      status,
      waktu_request,
      detail_permohonan (
        jumlah_minta,
        barang:barang_id ( nama_barang, satuan )
      )
    `)
    .eq('status', 'Released');

  if (errPermohonan) {
    return errorResponse(res, 500, 'Gagal mengambil data material laporan', errPermohonan.message);
  }

  const materialTerpakai = (releasedPermohonan || []).filter((p) => {
    const batchIds = Array.isArray(p.tugas_ids) && p.tugas_ids.length > 0
      ? p.tugas_ids.map(Number)
      : (p.tugas_id ? [Number(p.tugas_id)] : []);
    return Number(p.tugas_id) === parsedId || batchIds.includes(parsedId);
  });

  const detailData = {
    ...tugas,
    material_terpakai: materialTerpakai,
  };

  return successResponse(res, 200, 'Data laporan detail berhasil diambil', detailData, {
    laporan: detailData,
  });
};