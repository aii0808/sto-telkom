// oxlint-disable no-unused-vars
/**
 * ============================================================================
 * KOMPONEN: ModalBASTP (Berita Acara Serah Terima Pekerjaan & Rekonsiliasi Material)
 * ============================================================================
 * Standar Resmi PT Telkom Akses (Persero) - STO Koto Nan IV Payakumbuh
 * Aturan Pencetakan (Print SOP):
 * 1. Jika penugasan untuk 1 Pelanggan:
 *    Tepat dicetak 1 HALAMAN A4 (1 Lembar / Bukan 3 Rangkap).
 * 2. Jika penugasan borongan kolektif (Batch N Pelanggan):
 *    Dicetak N lembar BASTP (1 lembar penuh per masing-masing pelanggan).
 * ============================================================================
 */

import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTheme } from '../context/ThemeContext';
import { useApp } from '../context/AppContext';
import { parseTaskDetails } from '../utils/taskFormatter';
import logoTelkom from '../assets/logoTelkom.png';
import DigitalSignaturePad from './DigitalSignaturePad';
import {
  Printer,
  X,
  CheckCircle2,
  AlertTriangle,
  Camera,
  Radio,
  Barcode,
  Calendar,
  User,
  MapPin,
  ShieldCheck,
  Package,
  Layers,
  Phone,
  FileText,
  Clock,
  Stamp,
  Loader2
} from 'lucide-react';

export default function ModalBASTP({ task, onClose }) {
  const { isDark } = useTheme();
  const {
    currentUser,
    tugas = [],
    users = [],
    odp = [],
    permohonan = [],
    detailPermohonan = [],
    barang = [],
    approveBastp
  } = useApp();

  const [pimpinanSigs, setPimpinanSigs] = useState({});
  const [approvingId, setApprovingId] = useState(null);
  const [resigningId, setResigningId] = useState(null);

  const isPimpinan = currentUser?.role === 'pimpinan';

  // 1. Deteksi apakah ini penugasan borongan kolektif (Batch Multi-Pelanggan)
  const isBatch = Boolean(
    (Array.isArray(task?.tugas_ids) && task.tugas_ids.length > 1) ||
    (Array.isArray(task?.batch_tasks) && task.batch_tasks.length > 1) ||
    (Array.isArray(task?.pelanggan_list) && task.pelanggan_list.length > 1)
  );

  // 2. Daftar pelanggan yang akan diterbitkan BASTP-nya (selalu resolve data terbaru dari state tugas)
  const customerList = useMemo(() => {
    if (!task) return [];
    const resolveLive = (item) => {
      if (!item || item.id === undefined || item.id === null) return item;
      const live = tugas.find(t => Number(t.id) === Number(item.id));
      return live ? { ...item, ...live, bastp: { ...(item.bastp || {}), ...(live.bastp || {}) } } : item;
    };
    if (isBatch) {
      if (Array.isArray(task.batch_tasks) && task.batch_tasks.length > 0) {
        return task.batch_tasks.map(resolveLive);
      }
      if (Array.isArray(task.tugas_ids) && task.tugas_ids.length > 0) {
        const found = tugas.filter(t => task.tugas_ids.map(Number).includes(Number(t.id)));
        if (found.length > 0) return found;
      }
      if (Array.isArray(task.pelanggan_list) && task.pelanggan_list.length > 0) {
        return task.pelanggan_list.map((cust, idx) => ({
          ...resolveLive(task),
          id: `${task.id}-${idx + 1}`,
          pelanggan_nama: cust.nama || cust.name || cust,
          pelanggan_telp: cust.telp || cust.no_telp || task.pelanggan_telp,
          lokasi: cust.alamat || cust.address || task.lokasi
        }));
      }
    }
    // Single customer (kasus standar: 1 orang saja)
    return [resolveLive(task)];
  }, [task, isBatch, tugas]);

  const handleApproveBastp = async (targetTaskId) => {
    if (!approveBastp || approvingId) return;
    setApprovingId(targetTaskId);
    try {
      await approveBastp(targetTaskId, pimpinanSigs[targetTaskId] || null);
      setResigningId(null);
    } finally {
      setApprovingId(null);
    }
  };

  if (!task) return null;

  // 3. Helper data BASTP per tiket/pelanggan
  const getBastpData = (tItem, idx) => {
    const cust = parseTaskDetails(tItem);
    const existing = tItem.bastp;
    const year = new Date().getFullYear();
    const taskIdClean = String(tItem.id || idx + 1).padStart(4, '0');

    // Lookup Teknisi Pelaksana berdasarkan task.teknisi_id -> array users
    const rawTeknisiId = tItem.teknisi_id ?? task?.teknisi_id;
    const hasTeknisiId =
      rawTeknisiId !== undefined &&
      rawTeknisiId !== null &&
      String(rawTeknisiId).trim() !== '';
    const matchedTeknisi = hasTeknisiId
      ? (users || []).find(u => String(u.id) === String(rawTeknisiId))
      : null;
    const teknisiNama = matchedTeknisi
      ? (matchedTeknisi.nama_lengkap || matchedTeknisi.nama || matchedTeknisi.name)
      : (tItem.teknisi_nama ||
        existing?.teknisi_nama ||
        (hasTeknisiId ? `Teknisi #${rawTeknisiId}` : 'Petugas Lapangan STO'));

    // Lookup Kode ODP resmi berdasarkan task.odp_id -> array odp
    const rawOdpRef = tItem.odp_id ?? existing?.odp_id;
    const hasOdpRef =
      rawOdpRef !== undefined &&
      rawOdpRef !== null &&
      String(rawOdpRef).trim() !== '';
    const matchedOdp = hasOdpRef
      ? (odp || []).find(o =>
          String(o.id) === String(rawOdpRef) ||
          (o.kode_odp && String(o.kode_odp).toLowerCase() === String(tItem.odp_kode || rawOdpRef).toLowerCase()) ||
          (o.nama_odp && String(o.nama_odp).toLowerCase() === String(tItem.odp_kode || rawOdpRef).toLowerCase())
        )
      : null;
    const odpLabel =
      tItem.odp_kode ||
      existing?.odp_kode ||
      matchedOdp?.kode_odp ||
      matchedOdp?.nama_odp ||
      (hasOdpRef
        ? (/^\d+$/.test(String(rawOdpRef).trim())
          ? `ODP #${String(rawOdpRef).trim()}`
          : String(rawOdpRef).trim())
        : null);

    // Sanitasi parameter teknis legacy (tanpa nilai sintetis/dummy)
    const rawPort = tItem.port_odp ?? existing?.port_odp ?? null;
    const portOdp =
      rawPort !== null &&
      rawPort !== undefined &&
      String(rawPort).trim() !== '' &&
      String(rawPort).trim() !== '-'
        ? String(rawPort).trim()
        : null;

    const rawRedaman = tItem.redaman_dbm ?? existing?.redaman_dbm ?? null;
    const redamanDbm =
      rawRedaman !== null &&
      rawRedaman !== undefined &&
      String(rawRedaman).trim() !== '' &&
      String(rawRedaman).trim() !== '-'
        ? String(rawRedaman).trim()
        : null;

    const rawSn = tItem.sn_ont ?? existing?.sn_ont ?? null;
    const snOnt =
      rawSn !== null &&
      rawSn !== undefined &&
      String(rawSn).trim() !== '' &&
      String(rawSn).trim() !== '-'
        ? String(rawSn).trim()
        : null;

    const waktuClosing =
      tItem.waktu_selesai || existing?.waktu_closing || existing?.waktu_selesai || null;

    // Baca cadangan metadata rekonsiliasi & kelebihan material (agar tetap tampil 100% akurat setelah refresh)
    let savedMeta = null;
    try {
      const metaStore = JSON.parse(localStorage.getItem('sto_bastp_meta') || '{}');
      if (metaStore && metaStore[String(tItem.id)]) {
        savedMeta = metaStore[String(tItem.id)];
      }
    } catch { /* ignore */ }

    const resolvedKelebihan =
      tItem.kelebihan_material || existing?.kelebihan_material || savedMeta?.kelebihan_material || null;

    const pimpinanUser =
      (users || []).find(u => u.role === 'pimpinan' && /robby/i.test(String(u.nama_lengkap || ''))) ||
      (users || []).find(u => u.role === 'pimpinan');
    const pimpinanNama = pimpinanUser?.nama_lengkap || 'Robby Permana Putra';

    const ttdTeknisi = tItem.ttd_teknisi || existing?.ttd_teknisi || savedMeta?.ttd_teknisi || null;
    const ttdPelanggan = tItem.ttd_pelanggan || tItem.tanda_tangan_pelanggan || existing?.ttd_pelanggan || savedMeta?.ttd_pelanggan || null;
    const ttdPimpinan = tItem.ttd_pimpinan || existing?.ttd_pimpinan || savedMeta?.ttd_pimpinan || null;
    const bastpApproved = Boolean(tItem.bastp_approved ?? existing?.bastp_approved ?? savedMeta?.bastp_approved ?? false);
    const bastpApprovedAt = tItem.bastp_approved_at || existing?.bastp_approved_at || savedMeta?.bastp_approved_at || null;
    const rawApprovedBy = tItem.bastp_approved_by || existing?.bastp_approved_by || savedMeta?.bastp_approved_by || '';
    const isGenericApprover = !rawApprovedBy || /^(manager|pimpinan)\s+sto/i.test(String(rawApprovedBy).trim());
    const bastpApprovedBy = isGenericApprover ? pimpinanNama : rawApprovedBy;

    return {
      nomor_bastp: existing?.nomor_bastp || `BASTP/TA-PYK/${year}/${taskIdClean}`,
      odp_id: odpLabel,
      odp_label: odpLabel,
      port_odp: portOdp,
      redaman_dbm: redamanDbm,
      sn_ont: snOnt,
      teknisi_nama: teknisiNama,
      pimpinan_nama: pimpinanNama,
      pelanggan_nama: cust.name || tItem.pelanggan_nama || 'Pelanggan Telkom',
      pelanggan_telp: cust.telp || tItem.pelanggan_telp || '-',
      lokasi: cust.address || tItem.lokasi || 'Koto Nan IV, Payakumbuh',
      waktu_closing: waktuClosing,
      catatan_teknisi: tItem.catatan_selesai || tItem.catatan || existing?.catatan_teknisi || null,
      foto_bukti: tItem.foto_bukti || existing?.foto_bukti || null,
      foto_sn: tItem.foto_sn || existing?.foto_sn || tItem.bastp?.foto_sn || null,
      foto_opm: tItem.foto_opm || existing?.foto_opm || tItem.bastp?.foto_opm || null,
      foto_rumah: tItem.foto_rumah || tItem.foto_bukti || existing?.foto_rumah || tItem.bastp?.foto_rumah || null,
      foto_sisa: tItem.foto_sisa || resolvedKelebihan?.foto || existing?.foto_sisa || null,
      ttd_teknisi: ttdTeknisi,
      ttd_pelanggan: ttdPelanggan,
      ttd_pimpinan: ttdPimpinan,
      bastp_approved: bastpApproved,
      bastp_approved_at: bastpApprovedAt,
      bastp_approved_by: bastpApprovedBy,
      kelebihan_material: resolvedKelebihan,
      jenis_kerja: tItem.jenis_kerja || task.jenis_kerja || 'Pasang Baru (PSB)',
      reconciliation: (() => {
        const rawRec = tItem.reconciliation || existing?.reconciliation || savedMeta?.reconciliation;
        const hasLeftover =
          resolvedKelebihan?.ada ||
          (Array.isArray(rawRec) && rawRec.some(item => (Number(item.jumlah_sisa) || 0) > 0)) ||
          false;
        if (Array.isArray(rawRec) && rawRec.length > 0) {
          return rawRec.map(item => {
            if (!hasLeftover) {
              return {
                ...item,
                jumlah_terpakai: item.jumlah_diambil,
                jumlah_sisa: 0
              };
            }
            return item;
          });
        }

        // Lookup permohonan & detail_permohonan riil yang terhubung ke tiket ini
        const numericTaskId = Number(tItem.id);
        if (Number.isNaN(numericTaskId)) return [];

        const linkedPermohonan = (permohonan || []).filter(p => {
          if (!p) return false;
          const st = String(p.status || '').toLowerCase();
          if (st === 'rejected' || st === 'ditolak') return false;
          const matchBatch = Array.isArray(p.tugas_ids) && p.tugas_ids.map(Number).includes(numericTaskId);
          const matchSingle = p.tugas_id !== undefined && p.tugas_id !== null && Number(p.tugas_id) === numericTaskId;
          return matchBatch || matchSingle;
        });

        if (linkedPermohonan.length === 0) {
          return [];
        }

        const aggregatedMap = new Map();
        linkedPermohonan.forEach(p => {
          const isBatchReq = Array.isArray(p.tugas_ids) && p.tugas_ids.length > 1;
          const details = (detailPermohonan || []).filter(d => Number(d.permohonan_id) === Number(p.id));
          details.forEach(d => {
            const qtyMinta = Number(d.jumlah_minta) || 0;
            if (qtyMinta <= 0) return;

            const item = (barang || []).find(b => Number(b.id) === Number(d.barang_id));
            const itemName = item?.nama_barang || d.nama_barang || `Material #${d.barang_id}`;
            const itemSatuan = item?.satuan || d.satuan || 'unit';
            const isOnt = /ont|modem/i.test(itemName);
            const mapKey = String(d.barang_id);

            if (!aggregatedMap.has(mapKey)) {
              aggregatedMap.set(mapKey, {
                barang_id: d.barang_id,
                nama_barang: isBatchReq ? `${itemName} (Batch ${p.tugas_ids.length} Tiket)` : itemName,
                satuan: itemSatuan,
                jumlah_diambil: qtyMinta,
                jumlah_terpakai: qtyMinta,
                jumlah_sisa: 0,
                sn: isOnt ? snOnt : null
              });
            } else {
              const existingRow = aggregatedMap.get(mapKey);
              existingRow.jumlah_diambil += qtyMinta;
              existingRow.jumlah_terpakai += qtyMinta;
            }
          });
        });

        return Array.from(aggregatedMap.values());
      })()
    };
  };

  const handlePrint = () => {
    const originalTitle = document.title;
    document.title = ' ';
    if (typeof document !== 'undefined') {
      document.body.classList.add('bastp-print-mode');
    }
    window.print();
    setTimeout(() => {
      document.title = originalTitle;
      if (typeof document !== 'undefined') {
        document.body.classList.remove('bastp-print-mode');
      }
    }, 1500);
  };

  const modalElement = (
    <div className="modal-bastp-backdrop fixed inset-0 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 z-[9999] overflow-y-auto animate-in fade-in duration-200">
      <div className={`rounded-3xl w-full max-w-4xl border-2 shadow-2xl transition-all max-h-[96vh] flex flex-col ${
        isDark ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-white border-slate-300 text-slate-900'
      }`}>
        
        {/* HEADER MODAL DENGAN TOMBOL PRINT */}
        <div className="no-print flex flex-wrap items-center justify-between p-3.5 sm:p-4 border-b-2 border-slate-200 dark:border-slate-800 shrink-0 gap-3">
          <div className="flex items-center gap-2.5">
            <span className="p-2 rounded-xl bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
              <ShieldCheck className="w-5 h-5" />
            </span>
            <div>
              <h2 className="text-sm sm:text-base font-extrabold flex items-center gap-2">
                <span>Berita Acara Serah Terima Pekerjaan (BASTP)</span>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                  customerList.length > 1
                    ? 'bg-purple-600/20 text-purple-400 border border-purple-500/30'
                    : 'bg-emerald-600/20 text-emerald-400 border border-emerald-500/30'
                }`}>
                  {customerList.length > 1
                    ? `📄 Batch ${customerList.length} Lembar (${customerList.length} Pelanggan)`
                    : '📄 1 Lembar Dokumen (1 Pelanggan)'}
                </span>
              </h2>
              <p className="text-[11px] text-slate-400">
                {customerList.length > 1
                  ? 'Setiap pelanggan dicetak tepat 1 lembar A4 secara terpisah.'
                  : 'Format A4 proporsional: Tepat 1 halaman A4 tanpa rangkap ganda berlebih.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handlePrint}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black text-xs shadow-md transition cursor-pointer active:scale-95"
              title="Cetak dokumen BASTP resmi"
            >
              <Printer className="w-4 h-4" />
              <span>Cetak BASTP ({customerList.length} Lembar)</span>
            </button>
            <button
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* AREA DOKUMEN CETAK BASTP RESMI */}
        <div className="printable-bastp flex-1 overflow-y-auto p-4 sm:p-6 space-y-8 text-xs bg-slate-100 dark:bg-slate-950/60">
          {customerList.map((cTask, cIdx) => {
            const bastp = getBastpData(cTask, cIdx);
            const docPhotoCount = [bastp.foto_sn, bastp.foto_opm, bastp.foto_rumah].filter(Boolean).length;
            const isLegacyPhotoOnly = docPhotoCount === 1 && !bastp.foto_sn && !bastp.foto_opm && Boolean(bastp.foto_rumah);
            const docStatusLabel = docPhotoCount === 3
              ? '3/3 Dokumentasi Fisik Terverifikasi'
              : isLegacyPhotoOnly
              ? '1/3 Dokumentasi Fisik (Data Legacy)'
              : docPhotoCount > 0
              ? `${docPhotoCount}/3 Dokumentasi Fisik Terverifikasi`
              : '0/3 Dokumentasi Fisik Belum Tersedia';

            return (
              <div
                key={cTask.id || cIdx}
                className="bastp-sheet bg-white text-slate-900 border border-slate-300 shadow-md rounded-2xl p-5 sm:p-6 space-y-4"
              >
                {/* KOP SURAT FORMAL TELKOM AKSES */}
                <div className="pb-2 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-xl bg-white flex items-center justify-center p-1 shadow-xs border-2 border-rose-500/40 shrink-0 overflow-hidden">
                      <img src={logoTelkom} alt="Logo Telkom Akses" className="w-full h-full object-contain" />
                    </div>
                    <div>
                      <h1 className="text-sm sm:text-base font-black tracking-wide uppercase text-slate-900 print-text-dark">
                        PT TELKOM AKSES (PERSERO)
                      </h1>
                      <div className="text-[11px] font-bold text-rose-600 uppercase tracking-wide">
                        AREA OPERASIONAL PAYAKUMBUH &bull; WITEL SUMATERA BARAT
                      </div>
                      <div className="text-[10px] font-semibold text-slate-700 print-text-dark">
                        Sentral Telepon Otomatis (STO) Koto Nan IV
                      </div>
                      <p className="text-[9px] text-slate-500 print-text-dark">
                        Jl. Soekarno-Hatta No. 12, Payakumbuh Barat 26224 | Telp: (0752) 92881
                      </p>
                    </div>
                  </div>

                  <div className="text-left sm:text-right font-mono text-[11px] border-l-2 sm:border-l-0 pl-2 sm:pl-0 border-rose-500">
                    <div className="text-[9px] text-slate-500 uppercase font-bold tracking-wider">Nomor BASTP Resmi:</div>
                    <div className="font-black text-xs text-rose-600 print-text-dark">
                      {bastp.nomor_bastp}
                    </div>
                    <div className="text-[10px] text-slate-600 print-text-dark">
                      Closing: <strong>{bastp.waktu_closing || 'Belum tercatat'}</strong>
                    </div>
                    <div className="mt-0.5 flex items-center sm:justify-end gap-1.5 flex-wrap">
                      {bastp.bastp_approved ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[9px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-400">
                          ✓ Disahkan Pimpinan
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[9px] font-bold bg-amber-50 text-amber-700 border border-amber-400">
                          Menunggu Pengesahan Pimpinan
                        </span>
                      )}
                      {customerList.length > 1 && (
                        <span className="inline-block px-2 py-0.5 rounded text-[9px] font-bold bg-purple-500/10 text-purple-700 border border-purple-500/30">
                          Lembar {cIdx + 1} dari {customerList.length}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Garis Pembatas Kop Surat Ganda */}
                <div className="border-b-2 border-rose-600"></div>

                {/* JUDUL DOKUMEN */}
                <div className="text-center py-0.5">
                  <h2 className="text-xs sm:text-sm font-black tracking-wider uppercase underline underline-offset-2 decoration-rose-600 text-slate-900 print-text-dark">
                    BERITA ACARA SERAH TERIMA PEKERJAAN &amp; PEMAKAIAN MATERIAL (BASTP)
                  </h2>
                  <p className="text-[10px] text-slate-500 mt-0.5 print-text-dark">
                    Ref: Tiket #{cTask.id} &bull; Klasifikasi: <strong>{bastp.jenis_kerja}</strong>
                  </p>
                </div>

                {/* GRID DATA PELANGGAN & PARAMETER TEKNIS */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  {/* Box 1: Data Pelanggan */}
                  <div className="p-3 rounded-xl border bg-slate-50 border-slate-200 space-y-1">
                    <div className="font-bold text-[10px] text-slate-600 uppercase tracking-wider flex items-center gap-1.5 border-b pb-1 border-slate-200">
                      <User className="w-3 h-3 text-blue-600" />
                      <span>Identitas Pelanggan &amp; Lokasi:</span>
                    </div>
                    <div className="space-y-1 pt-0.5 text-[11px]">
                      <div className="flex justify-between border-b pb-0.5 border-slate-200">
                        <span className="text-slate-500">Nama Pelanggan:</span>
                        <strong className="text-slate-900 print-text-dark">{bastp.pelanggan_nama}</strong>
                      </div>
                      <div className="flex justify-between border-b pb-0.5 border-slate-200">
                        <span className="text-slate-500">Alamat Lokasi:</span>
                        <span className="text-right max-w-[200px] truncate font-semibold text-slate-800 print-text-dark" title={bastp.lokasi}>
                          {bastp.lokasi}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500">Kontak Telepon:</span>
                        <span className="font-mono font-bold text-slate-800">{bastp.pelanggan_telp}</span>
                      </div>
                    </div>
                  </div>

                  {/* Box 2: Parameter Teknis Quality Assurance */}
                  <div className="p-3 rounded-xl border bg-slate-50 border-slate-200 space-y-1">
                    <div className="font-bold text-[10px] text-slate-600 uppercase tracking-wider flex items-center gap-1.5 border-b pb-1 border-slate-200">
                      <Radio className="w-3 h-3 text-emerald-600" />
                      <span>Parameter Teknis Quality Assurance:</span>
                    </div>
                    <div className="space-y-1 pt-0.5 text-[11px]">
                      <div className="flex justify-between border-b pb-0.5 border-slate-200">
                        <span className="text-slate-500">ODP / Port:</span>
                        {bastp.odp_label || bastp.port_odp ? (
                          <strong className="font-mono text-rose-600">
                            {bastp.odp_label || '-'} {bastp.port_odp ? `(Port ${bastp.port_odp})` : '(Port -)'}
                          </strong>
                        ) : (
                          <span className="text-slate-500 italic">Belum tercatat (Data Legacy)</span>
                        )}
                      </div>
                      <div className="flex justify-between border-b pb-0.5 border-slate-200">
                        <span className="text-slate-500">Redaman Optik (OPM):</span>
                        {bastp.redaman_dbm ? (
                          <strong className="font-mono text-emerald-600 font-bold">
                            {bastp.redaman_dbm} dBm (Lolos QC Telkom)
                          </strong>
                        ) : (
                          <span className="text-slate-500 italic">Belum tercatat (Data Legacy)</span>
                        )}
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500">SN Barcode ONT:</span>
                        {bastp.sn_ont ? (
                          <strong className="font-mono text-purple-600 font-black">{bastp.sn_ont}</strong>
                        ) : (
                          <span className="text-slate-500 italic">Belum tercatat (Data Legacy)</span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* TABEL REKONSILIASI MATERIAL REAL */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-[10px] text-slate-600 uppercase tracking-wider flex items-center gap-1">
                      <Package className="w-3 h-3 text-amber-600" />
                      <span>Rincian Pemakaian Material Riil (Consumed):</span>
                    </span>
                    {bastp.reconciliation && bastp.reconciliation.length > 0 ? (
                      <span className="text-[9px] font-bold px-2 py-0.2 rounded-full bg-emerald-500/15 text-emerald-700 border border-emerald-500/30">
                        Status: Resmi Terpasang di Pelanggan
                      </span>
                    ) : (
                      <span className="text-[9px] font-bold px-2 py-0.2 rounded-full bg-slate-100 text-slate-600 border border-slate-300">
                        Data Material Tidak Tersedia
                      </span>
                    )}
                  </div>

                  <div className="overflow-x-auto rounded-xl border border-slate-300">
                    <table className="w-full text-left text-[11px] border-collapse print-table">
                      <thead>
                        <tr className="border-b bg-slate-100 text-slate-900 border-slate-300 uppercase text-[9px] font-black">
                          <th className="py-1.5 px-2.5 border-r border-slate-300 w-8">No</th>
                          <th className="py-1.5 px-2.5 border-r border-slate-300">Nama Barang / Material</th>
                          <th className="py-1.5 px-2 text-center border-r border-slate-300 w-20">Diambil</th>
                          <th className="py-1.5 px-2 text-center border-r border-slate-300 text-emerald-600 font-black w-24">Terpasang</th>
                          <th className="py-1.5 px-2 text-center border-r border-slate-300 text-amber-600 w-20">Sisa Retur</th>
                          <th className="py-1.5 px-2.5 text-right w-32">Status Logistik</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 text-slate-800">
                        {bastp.reconciliation && bastp.reconciliation.length > 0 ? (
                          bastp.reconciliation.map((m, mIdx) => (
                            <tr key={mIdx}>
                              <td className="py-1 px-2.5 font-mono text-slate-500 border-r border-slate-200 font-bold">{mIdx + 1}</td>
                              <td className="py-1 px-2.5 border-r border-slate-200">
                                <strong className="block text-slate-900 print-text-dark">{m.nama_barang}</strong>
                                {m.sn && (
                                  <span className="text-[9px] font-mono text-purple-600 font-bold">
                                    SN: {m.sn}
                                  </span>
                                )}
                              </td>
                              <td className="py-1 px-2 text-center font-mono border-r border-slate-200">
                                {m.jumlah_diambil} {m.satuan}
                              </td>
                              <td className="py-1 px-2 text-center font-mono font-black text-emerald-600 border-r border-slate-200">
                                {m.jumlah_terpakai} {m.satuan}
                              </td>
                              <td className="py-1 px-2 text-center font-mono font-bold text-amber-600 border-r border-slate-200">
                                {m.jumlah_sisa || 0} {m.satuan}
                              </td>
                              <td className="py-1 px-2.5 text-right">
                                {Number(m.jumlah_sisa) > 0 ? (
                                  <span className="text-[9px] font-bold text-amber-600">
                                    TERPASANG &amp; RETUR
                                  </span>
                                ) : (
                                  <span className="text-[9px] font-bold text-emerald-600">
                                    TERPASANG
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))
                        ) : (
                          <tr>
                            <td colSpan={6} className="py-3 px-3 text-center text-slate-500 italic">
                              Tidak ada pemakaian material gudang / data legacy belum tercatat
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* 3 BUKTI FOTO FISIK (SN ONT, OPM DBM, RUMAH/PELANGGAN) & CATATAN */}
                <div className="p-2 rounded-xl border bg-slate-50 border-slate-200 space-y-1.5">
                  <div className="grid grid-cols-3 gap-2">
                    <div className="space-y-0.5">
                      <div className={`h-28 sm:h-32 print:h-24 w-full rounded-lg overflow-hidden flex items-center justify-center ${
                        bastp.foto_sn
                          ? 'border border-slate-300 bg-slate-50'
                          : 'bg-slate-50 border border-dashed border-slate-300 text-slate-500'
                      }`}>
                        {bastp.foto_sn ? (
                          <img
                            src={bastp.foto_sn}
                            alt="SN Barcode Modem"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="flex flex-col items-center justify-center p-2 text-center text-slate-500">
                            <Barcode className="w-5 h-5 text-purple-600 mb-0.5" />
                            <span className="text-[8px] font-bold text-slate-600">Foto Barcode SN</span>
                            <span className="text-[7px] text-slate-500">Belum diunggah</span>
                          </div>
                        )}
                      </div>
                      <span className={`block text-[8px] font-mono text-center font-bold truncate ${bastp.sn_ont ? 'text-slate-600' : 'text-slate-500'}`}>
                        {bastp.sn_ont ? `SN: ${bastp.sn_ont}` : 'SN: -'}
                      </span>
                    </div>

                    <div className="space-y-0.5">
                      <div className={`h-28 sm:h-32 print:h-24 w-full rounded-lg overflow-hidden flex items-center justify-center ${
                        bastp.foto_opm
                          ? 'border border-slate-300 bg-slate-50'
                          : 'bg-slate-50 border border-dashed border-slate-300 text-slate-500'
                      }`}>
                        {bastp.foto_opm ? (
                          <img
                            src={bastp.foto_opm}
                            alt="Redaman OPM"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="flex flex-col items-center justify-center p-2 text-center text-slate-500">
                            <Radio className="w-5 h-5 text-emerald-600 mb-0.5" />
                            <span className="text-[8px] font-bold text-slate-600">Layar Ukur OPM</span>
                            <span className="text-[7px] text-slate-500">Belum diunggah</span>
                          </div>
                        )}
                      </div>
                      <span className={`block text-[8px] font-mono text-center font-bold ${bastp.redaman_dbm ? 'text-emerald-700' : 'text-slate-500'}`}>
                        {bastp.redaman_dbm ? `OPM: ${bastp.redaman_dbm} dBm` : 'OPM: -'}
                      </span>
                    </div>

                    <div className="space-y-0.5">
                      <div className={`h-28 sm:h-32 print:h-24 w-full rounded-lg overflow-hidden flex items-center justify-center ${
                        bastp.foto_rumah
                          ? 'border border-slate-300 bg-slate-50'
                          : 'bg-slate-50 border border-dashed border-slate-300 text-slate-500'
                      }`}>
                        {bastp.foto_rumah ? (
                          <img
                            src={bastp.foto_rumah}
                            alt="Rumah Pelanggan"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="flex flex-col items-center justify-center p-2 text-center text-slate-500">
                            <Camera className="w-5 h-5 text-sky-600 mb-0.5" />
                            <span className="text-[8px] font-bold text-slate-600">Foto Pelanggan</span>
                            <span className="text-[7px] text-slate-500">Belum diunggah</span>
                          </div>
                        )}
                      </div>
                      <span className="block text-[8px] text-center text-slate-600 font-bold truncate">
                        Rumah &amp; Pelanggan
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[10px] pt-0.5 border-t border-slate-200">
                    <span className={`font-bold flex items-center gap-1 ${
                      docPhotoCount === 3
                        ? 'text-emerald-600'
                        : docPhotoCount > 0
                        ? 'text-amber-600'
                        : 'text-slate-500'
                    }`}>
                      {docPhotoCount === 3 ? (
                        <CheckCircle2 className="w-3 h-3" />
                      ) : (
                        <Camera className="w-3 h-3" />
                      )}
                      <span>{docStatusLabel}</span>
                    </span>
                    <span className="text-slate-500 italic truncate max-w-[220px]" title={bastp.catatan_teknisi || 'Tanpa catatan tambahan'}>
                      {bastp.catatan_teknisi ? `"${bastp.catatan_teknisi}"` : 'Catatan: Data closing legacy (-)'}
                    </span>
                  </div>
                </div>

                {/* DOKUMENTASI MATERIAL BERLEBIH / SISA (JIKA ADA) */}
                {(bastp.kelebihan_material?.ada || (bastp.reconciliation && bastp.reconciliation.some(m => Number(m.jumlah_sisa) > 0))) && (
                  <div className="p-2 rounded-xl border border-amber-300 bg-amber-50/70 text-[10px] space-y-1">
                    <div className="flex items-center justify-between text-amber-900 font-bold">
                      <span className="flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                        <span>Kelebihan / Sisa Material Lapangan (Wajib Retur Sentral STO)</span>
                      </span>
                      <span className="text-[9px] px-2 py-0.2 rounded bg-amber-200/90 text-amber-950 border border-amber-400 font-bold">
                        Status: Retur Logistik
                      </span>
                    </div>
                    <div className="flex items-start gap-2 pt-0.5">
                      {(bastp.foto_sisa || bastp.kelebihan_material?.foto) && (
                        <div className="w-12 h-12 rounded-lg overflow-hidden border border-amber-400 shrink-0 bg-black">
                          <img
                            src={bastp.foto_sisa || bastp.kelebihan_material?.foto}
                            alt="Bukti Fisik Sisa Material"
                            className="w-full h-full object-cover"
                          />
                        </div>
                      )}
                      <div className="flex-1 min-w-0">
                        <p className="text-slate-700 italic text-[10px]">
                          {bastp.kelebihan_material?.rincian || 'Material berlebih siap diserahkan kembali ke Sentral STO.'}
                        </p>
                        <div className="flex flex-wrap gap-1 mt-1">
                          {bastp.reconciliation?.filter(m => Number(m.jumlah_sisa) > 0).map((m, idx) => (
                            <span key={idx} className="px-1.5 py-0.5 rounded bg-white text-slate-800 border border-amber-300 font-mono text-[9px] shadow-xs">
                              {m.nama_barang}: <strong className="text-amber-700">{m.jumlah_sisa} {m.satuan}</strong>
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* KOLOM TANDA TANGAN 3 PIHAK & STEMPEL DIGITAL TELKOM AKSES */}
                <div className="grid grid-cols-3 gap-2.5 pt-2 border-t-2 border-slate-300 text-center text-xs print-text-dark">
                  {/* 1. Pelanggan Penerima */}
                  <div className="p-2 rounded-xl border border-slate-200 bg-slate-50/70 flex flex-col justify-between">
                    <div className="text-[9px] text-slate-600 uppercase font-bold tracking-wider">Pelanggan Penerima</div>
                    <div className="h-16 flex items-center justify-center my-1 relative bg-white rounded-lg border border-dashed border-slate-300 overflow-hidden px-1">
                      {bastp.ttd_pelanggan && bastp.ttd_pelanggan !== '[TTD_TERSIMPAN]' ? (
                        <img
                          src={bastp.ttd_pelanggan}
                          alt="Tanda Tangan Pelanggan"
                          className="max-h-14 max-w-full object-contain"
                        />
                      ) : (
                        <span className="text-[8px] text-slate-400 italic">Belum ada TTD digital</span>
                      )}
                    </div>
                    <div>
                      <div className="font-bold text-[10px] text-slate-900 border-t border-slate-300 pt-0.5 truncate">
                        ( {bastp.pelanggan_nama} )
                      </div>
                      <p className="text-[8px] text-slate-500">Penerima Layanan IndiHome</p>
                    </div>
                  </div>

                  {/* 2. Teknisi Pelaksana */}
                  <div className="p-2 rounded-xl border border-slate-200 bg-slate-50/70 flex flex-col justify-between">
                    <div className="text-[9px] text-slate-600 uppercase font-bold tracking-wider">Teknisi Pelaksana</div>
                    <div className="h-16 flex items-center justify-center my-1 relative bg-white rounded-lg border border-dashed border-slate-300 overflow-hidden px-1">
                      {bastp.ttd_teknisi && bastp.ttd_teknisi !== '[TTD_TERSIMPAN]' ? (
                        <img
                          src={bastp.ttd_teknisi}
                          alt="Tanda Tangan Teknisi"
                          className="max-h-14 max-w-full object-contain"
                        />
                      ) : (
                        <span className="text-[8px] text-slate-400 italic">Belum ada TTD digital</span>
                      )}
                    </div>
                    <div>
                      <div className="font-bold text-[10px] text-rose-700 border-t border-slate-300 pt-0.5 truncate">
                        ( {bastp.teknisi_nama} )
                      </div>
                      <p className="text-[8px] text-slate-500">Unit Provisioning &amp; Maintenance</p>
                    </div>
                  </div>

                  {/* 3. Pimpinan STO — Kosong sebelum disetujui; Stempel Teks "Telkom Akses" + TTD Pimpinan setelah disetujui */}
                  <div className={`p-2 rounded-xl border flex flex-col justify-between ${
                    bastp.bastp_approved
                      ? 'border-rose-300/80 bg-white'
                      : 'border-slate-200 bg-slate-50/70'
                  }`}>
                    <div className="text-[9px] text-slate-600 uppercase font-bold tracking-wider">Pimpinan STO</div>
                    <div className="h-16 flex items-center justify-center my-1 relative bg-white rounded-lg border border-dashed border-slate-300 overflow-hidden px-1">
                      {bastp.bastp_approved ? (
                        <div className="relative w-full h-full flex items-center justify-center">
                          {/* Stempel Karet Korporat Realistis (Khusus Teks "Telkom Akses" tanpa gambar/logo) */}
                          <div
                            className={`select-none pointer-events-none px-2.5 py-1 rounded-full border-2 border-rose-700/70 -rotate-6 mix-blend-multiply flex flex-col items-center justify-center ${
                              bastp.ttd_pimpinan && bastp.ttd_pimpinan !== '[TTD_TERSIMPAN]'
                                ? 'opacity-70 -translate-x-2'
                                : 'opacity-90'
                            }`}
                            style={{ boxShadow: 'inset 0 0 0 1px rgba(190, 18, 60, 0.45)' }}
                          >
                            <span className="text-[10px] font-black tracking-widest uppercase text-rose-700 leading-none">
                              Telkom Akses
                            </span>
                            <span className="text-[6px] font-bold tracking-wider uppercase text-rose-700/85 border-t border-rose-700/50 mt-0.5 pt-0.5 leading-none">
                              STO PAYAKUMBUH
                            </span>
                          </div>
                          {/* Overlay Tanda Tangan Digital Pimpinan (menyilang alami di atas stempel seperti dokumen fisik asli) */}
                          {bastp.ttd_pimpinan && bastp.ttd_pimpinan !== '[TTD_TERSIMPAN]' && (
                            <img
                              src={bastp.ttd_pimpinan}
                              alt="Tanda Tangan Pimpinan STO"
                              className="absolute inset-0 m-auto max-h-14 max-w-[92%] object-contain pointer-events-none z-10 mix-blend-multiply"
                            />
                          )}
                        </div>
                      ) : (
                        <div className="flex flex-col items-center justify-center text-center px-1">
                          <Clock className="w-3.5 h-3.5 text-amber-500 mb-0.5" />
                          <span className="text-[8px] font-semibold text-amber-700 leading-tight">
                            Menunggu Pengesahan Pimpinan
                          </span>
                        </div>
                      )}
                    </div>
                    <div>
                      <div className="font-bold text-[10px] text-slate-900 border-t border-slate-300 pt-0.5 truncate">
                        ( {bastp.bastp_approved ? (bastp.bastp_approved_by || bastp.pimpinan_nama) : bastp.pimpinan_nama} )
                      </div>
                      <p className="text-[8px] text-slate-500">Pimpinan STO Payakumbuh</p>
                    </div>
                  </div>
                </div>

                {/* PANEL PENGESAHAN / UPDATE TTD PIMPINAN (TIDAK IKUT TERCETAK DI PDF) */}
                {isPimpinan && (!bastp.bastp_approved || resigningId === cTask.id) && (
                  <div className="no-print mt-3 p-4 rounded-2xl border-2 border-rose-300 bg-rose-50/70 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="p-1.5 rounded-lg bg-rose-600 text-white shrink-0">
                          <Stamp className="w-4 h-4" />
                        </span>
                        <div>
                          <h4 className="text-xs font-black text-rose-900 uppercase tracking-wide">
                            {bastp.bastp_approved
                              ? 'Perbarui Tanda Tangan Digital Pimpinan STO'
                              : 'Pengesahan BASTP & Pembubuhan Stempel Telkom Akses'}
                          </h4>
                          <p className="text-[11px] text-rose-700">
                            Goreskan tanda tangan digital Anda di bawah — akan ditampilkan menyilang alami bersama stempel resmi <strong>Telkom Akses</strong> atas nama <strong>{bastp.pimpinan_nama}</strong>.
                          </p>
                        </div>
                      </div>
                      {bastp.bastp_approved && (
                        <button
                          type="button"
                          onClick={() => setResigningId(null)}
                          className="text-xs font-bold text-slate-500 hover:text-slate-800 px-2 py-1 rounded-lg cursor-pointer"
                        >
                          Tutup
                        </button>
                      )}
                    </div>

                    <DigitalSignaturePad
                      label={`Tanda Tangan Digital Pimpinan STO (${bastp.pimpinan_nama})`}
                      placeholder="Goreskan tanda tangan Pimpinan di sini..."
                      heightClass="h-28"
                      value={pimpinanSigs[cTask.id] || ''}
                      onChange={(sig) => setPimpinanSigs(prev => ({ ...prev, [cTask.id]: sig }))}
                    />

                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={approvingId === cTask.id}
                        onClick={() => handleApproveBastp(cTask.id)}
                        className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-black text-xs shadow-md flex items-center gap-2 cursor-pointer"
                      >
                        {approvingId === cTask.id ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Menyimpan Pengesahan...</span>
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="w-4 h-4" />
                            <span>
                              {bastp.bastp_approved
                                ? 'Simpan TTD Pimpinan & Stempel Telkom Akses'
                                : 'Setujui & Sahkan BASTP + Stempel Telkom Akses'}
                            </span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}

                {isPimpinan && bastp.bastp_approved && resigningId !== cTask.id && (
                  <div className="no-print mt-2 flex items-center justify-between px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-800">
                    <span className="font-semibold">
                      ✓ BASTP telah disahkan oleh <strong>{bastp.bastp_approved_by || bastp.pimpinan_nama}</strong> dengan stempel Telkom Akses.
                    </span>
                    <button
                      type="button"
                      onClick={() => setResigningId(cTask.id)}
                      className="px-2.5 py-1 rounded-lg bg-white hover:bg-emerald-100 text-emerald-700 border border-emerald-300 font-bold text-[10px] cursor-pointer shrink-0"
                    >
                      {bastp.ttd_pimpinan ? 'Perbarui TTD Pimpinan' : '+ Tambah TTD Pimpinan'}
                    </button>
                  </div>
                )}

              </div>
            );
          })}
        </div>
      </div>
    </div>
  );

  if (typeof document !== 'undefined') {
    return createPortal(modalElement, document.body);
  }
  return modalElement;
}
