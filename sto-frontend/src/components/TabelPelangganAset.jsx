/**
 * ============================================================================
 * KOMPONEN: TabelPelangganAset (Data Pelanggan & Aset Terpasang Riil STO)
 * ============================================================================
 * Direktori pelanggan & aset terpasang 100% dari data riil tabel tugas, odp,
 * dan permohonan di Supabase tanpa data billing/dummy sintetis.
 * Tetap mendukung mode sensor PDP untuk privasi nama dan nomor kontak.
 * ============================================================================
 */

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Search,
  Eye,
  EyeOff,
  MapPin,
  Barcode,
  Download,
  X,
  CheckCircle2,
  Phone,
  Home,
  Copy,
  Clock,
  Users,
  Radio,
  Wrench
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useTheme } from '../context/ThemeContext';
import { parseTaskDetails } from '../utils/taskFormatter';

// Helper pembersih alamat & sanitasi string pengujian
const cleanAddressOnly = (rawAddr, customerName) => {
  if (!rawAddr) return '-';

  let addr = String(rawAddr).trim();

  // 1. Bersihkan prefix sampah dev seperti "11111) - "
  addr = addr.replace(/^[a-zA-Z0-9_\-\s.]+[\)\]]\s*[-–:]*\s*/g, '');

  // 2. Bersihkan tag kurung dev seperti (new), (baru), [test], (catatan...)
  addr = addr.replace(/\((?:new|baru|ont|modem|psb|tiket terbit.*?|catatan.*?)\)/gi, ' ');
  addr = addr.replace(/\[(?:new|baru|ont|modem|psb|test|tiket terbit.*?|catatan.*?|)\]/gi, ' ');

  // 3. Bersihkan angka kurung residu
  addr = addr.replace(/\s*\(\s*\d+\s*\)/g, ' ');

  // 4. Ekstrak alamat bersih lewat parseTaskDetails
  const cust = parseTaskDetails({ lokasi: addr, pelanggan_nama: customerName });
  let cleaned = cust.address || addr;

  cleaned = cleaned
    .replace(/^[a-zA-Z0-9_\-\s.]+[\)\]]\s*[-–:]*\s*/g, '')
    .replace(/\b(?:new|baru|ont)\b/gi, '')
    .replace(/tiket terbit\s*[-–]?\s*[^,;()]*[)\]]?/gi, '')
    .replace(/\s*\(\s*\d+\s*\)/g, ' ')
    .replace(/\(\s*\)/g, '')
    .replace(/\[\s*\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  while (cleaned.endsWith('(') || cleaned.endsWith('[') || cleaned.endsWith('-') || cleaned.endsWith('|') || cleaned.endsWith(',') || cleaned.endsWith('.')) {
    cleaned = cleaned.slice(0, -1).trim();
  }
  while (cleaned.startsWith('(') || cleaned.startsWith(')') || cleaned.startsWith('-') || cleaned.startsWith('|') || cleaned.startsWith(',') || cleaned.startsWith('.')) {
    cleaned = cleaned.slice(1).trim();
  }

  if (!cleaned.includes('(') && cleaned.endsWith(')')) {
    cleaned = cleaned.slice(0, -1).trim();
  }

  return cleaned || 'Payakumbuh';
};

// Helper pembersih catatan/patokan agar bersih dari residu pengujian
const cleanPatokanOnly = (patokan) => {
  if (!patokan) return null;
  const p = String(patokan).trim();
  if (/tiket terbit|penanganan teknisi|^new$|^baru$|^ont$|^test$|undefined|null/i.test(p)) {
    return null;
  }
  const cleaned = p
    .replace(/\((?:new|baru|ont|modem|tiket terbit.*?)\)/gi, '')
    .replace(/^[a-zA-Z0-9_\-\s.]+[\)\]]\s*[-–:]*\s*/g, '')
    .replace(/\s*\(\s*\d+\s*\)/g, ' ')
    .replace(/^\(+|\)+$/g, '')
    .trim();

  if (!cleaned || /^\d+$/.test(cleaned) || !/[a-zA-Z]/.test(cleaned)) {
    return null;
  }

  return cleaned || null;
};

// Helper format ODP & Port riil (mengembalikan null bila belum ada terminasi ODP)
const getOdpPortLabel = (odpRef, portOdp, odpList = []) => {
  let odpCode = null;
  if (odpRef !== null && odpRef !== undefined && String(odpRef).trim() !== '' && String(odpRef).trim() !== '-') {
    const raw = String(odpRef).trim();
    const matched = (odpList || []).find(
      o => String(o.id) === raw || (o.kode_odp && o.kode_odp.toLowerCase() === raw.toLowerCase())
    );
    odpCode = matched?.kode_odp || (/^\d+$/.test(raw) ? `ODP #${raw}` : raw);
  }

  const rawPort = portOdp !== null && portOdp !== undefined && String(portOdp).trim() !== '' && String(portOdp).trim() !== '-'
    ? String(portOdp).trim().replace(/^port\s*/i, '')
    : null;
  const formattedPort = rawPort ? (rawPort.length === 1 ? rawPort.padStart(2, '0') : rawPort) : null;

  if (!odpCode && !formattedPort) return null;
  if (odpCode && formattedPort) return `${odpCode} • Port ${formattedPort}`;
  if (odpCode) return odpCode;
  return `Port ${formattedPort}`;
};

export default function TabelPelangganAset({ isGudangView = false, onNavigateToWebGis = null }) {
  const { isDark } = useTheme();
  const { pelanggan = [], users = [], currentUser, showToast, odp = [] } = useApp();

  const isPimpinan = currentUser?.role === 'pimpinan';
  const isGudang = currentUser?.role === 'gudang' || isGudangView;
  const [privacyPreview, setPrivacyPreview] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selectedPelanggan, setSelectedPelanggan] = useState(null);

  // HANYA role Pimpinan (tanpa preview sensor) yang melihat nama & kontak tanpa sensor PDP
  const isPrivileged = isPimpinan && !privacyPreview && !isGudang;

  // Masking nama: "Auzan Pratama" -> "A***n P*****a"
  const maskName = useCallback((name) => {
    if (isPrivileged || !name) return name;
    return String(name).split(' ').map(w => {
      if (w.length <= 2) return w[0] + '*';
      return w[0] + '*'.repeat(Math.max(1, w.length - 2)) + w[w.length - 1];
    }).join(' ');
  }, [isPrivileged]);

  // Masking telepon: "0812-3456-7890" -> "0812-****-7890"
  const maskPhone = useCallback((phone) => {
    if (isPrivileged || !phone || phone === '-') return phone;
    const clean = String(phone).replace(/[^0-9]/g, '');
    if (clean.length < 8) return '08**-****';
    return clean.slice(0, 4) + '-****-' + clean.slice(-4);
  }, [isPrivileged]);

  // Deduplikasi ketat per tugas_id agar 0 duplikat React key
  const uniquePelangganList = useMemo(() => {
    const map = new Map();
    (pelanggan || []).forEach((item) => {
      if (!item) return;
      const tid = item.tugas_id ?? item.id;
      if (tid === undefined || tid === null) return;
      const key = String(tid);
      if (!map.has(key)) {
        map.set(key, { ...item, tugas_id: tid });
      }
    });
    return Array.from(map.values());
  }, [pelanggan]);

  // Lookup nama teknisi pelaksana riil dari users
  const resolveTeknisiName = useCallback((teknisiId) => {
    if (teknisiId === null || teknisiId === undefined || teknisiId === '' || Number(teknisiId) === 0 || Number(teknisiId) === 99) {
      return 'Open Pool / Belum Ditugaskan';
    }
    const matched = (users || []).find(u => String(u.id) === String(teknisiId));
    return matched?.nama_lengkap || `Teknisi #${teknisiId}`;
  }, [users]);

  // Filter daftar pelanggan & aset riil
  const filteredPelanggan = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return uniquePelangganList.filter((p) => {
      const odpLabel = getOdpPortLabel(p.odp_terhubung || p.odp_id, p.port_odp, odp) || '';
      const matchSearch =
        !q ||
        String(p.tugas_id || '').toLowerCase().includes(q) ||
        String(p.referensi_tiket || '').toLowerCase().includes(q) ||
        String(p.nama || '').toLowerCase().includes(q) ||
        String(p.no_telp || '').toLowerCase().includes(q) ||
        String(p.sn_ont || '').toLowerCase().includes(q) ||
        String(p.model_ont || '').toLowerCase().includes(q) ||
        String(p.alamat || '').toLowerCase().includes(q) ||
        String(p.jenis_kerja || '').toLowerCase().includes(q) ||
        odpLabel.toLowerCase().includes(q);

      const kategori = p.status_kategori || 'waiting';
      const matchStatus = statusFilter === 'all' ? true : kategori === statusFilter;

      return matchSearch && matchStatus;
    });
  }, [uniquePelangganList, odp, searchQuery, statusFilter]);

  // KPI operasional riil dari data tugas
  const { totalCount, doneCount, inProgressOrWaitingCount } = useMemo(() => {
    let done = 0;
    let activeOrWaiting = 0;
    uniquePelangganList.forEach((p) => {
      if (p.status_kategori === 'done') done += 1;
      else activeOrWaiting += 1;
    });
    return {
      totalCount: uniquePelangganList.length,
      doneCount: done,
      inProgressOrWaitingCount: activeOrWaiting
    };
  }, [uniquePelangganList]);

  const canPinItemToWebGis = useCallback((item) => {
    if (!item || typeof onNavigateToWebGis !== 'function') return false;
    return Boolean((item.has_valid_odp && item.odp_id) || (item.has_valid_coords && item.tugas_id));
  }, [onNavigateToWebGis]);

  const handleExportCSV = useCallback(() => {
    const headers = [
      'Referensi Tiket',
      'Nama Pelanggan',
      'No HP',
      'Jenis Pekerjaan',
      'Status Layanan',
      'Alamat & Patokan',
      'ODP & Port',
      'SN ONT',
      'Perangkat CPE',
      'Redaman OPM (dBm)',
      'Koordinat GPS'
    ];
    const rows = filteredPelanggan.map((p) => {
      const cleanAddr = cleanAddressOnly(p.alamat, p.nama);
      const validPatokan = cleanPatokanOnly(p.patokan);
      const fullAddr = validPatokan ? `${cleanAddr} [${validPatokan}]` : cleanAddr;
      const odpText = getOdpPortLabel(p.odp_terhubung || p.odp_id, p.port_odp, odp) || 'Menunggu Terminasi ODP';
      const coordText = p.has_valid_coords && p.latitude != null && p.longitude != null
        ? `${p.latitude}, ${p.longitude}`
        : '-';
      return [
        `"Tiket #${p.tugas_id}"`,
        `"${(isPrivileged ? p.nama : maskName(p.nama)).replace(/"/g, '""')}"`,
        `"${isPrivileged ? p.no_telp : maskPhone(p.no_telp)}"`,
        `"${String(p.jenis_kerja || '-').replace(/"/g, '""')}"`,
        `"${String(p.status_label || '-').replace(/"/g, '""')}"`,
        `"${fullAddr.replace(/"/g, '""')}"`,
        `"${odpText.replace(/"/g, '""')}"`,
        `"${p.sn_ont || '-'}"`,
        `"${String(p.model_ont || 'Belum Terpasang').replace(/"/g, '""')}"`,
        `"${p.redaman_dbm ? `${p.redaman_dbm} dBm` : '-'}"`,
        `"${coordText}"`
      ];
    });

    const csvContent = '\uFEFF' + [headers.join(';'), ...rows.map(r => r.join(';'))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `Data_Pelanggan_Aset_Terpasang_STO_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }, [filteredPelanggan, isPrivileged, maskName, maskPhone, odp]);

  // Listener event eksternal dari tombol header Command Center Pimpinan
  useEffect(() => {
    const handleExternalExport = () => handleExportCSV();
    window.addEventListener('sto:export-pelanggan', handleExternalExport);
    return () => window.removeEventListener('sto:export-pelanggan', handleExternalExport);
  }, [handleExportCSV]);

  const getStatusBadgeClasses = (kategori) => {
    if (kategori === 'done') {
      return {
        wrap: 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30',
        dot: 'bg-emerald-400'
      };
    }
    if (kategori === 'progress') {
      return {
        wrap: 'bg-blue-500/15 text-blue-400 border border-blue-500/30',
        dot: 'bg-blue-400'
      };
    }
    return {
      wrap: 'bg-amber-500/15 text-amber-400 border border-amber-500/30',
      dot: 'bg-amber-400'
    };
  };

  return (
    <div className="space-y-4 sm:space-y-5 animate-in fade-in duration-200">
      {/* Subheader Ringkas */}
      <div className={`p-3.5 sm:p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
        isDark ? 'bg-slate-900/50 border-slate-800' : 'bg-white border-slate-200 shadow-xs'
      }`}>
        <div>
          <h2 className={`text-sm font-extrabold ${isDark ? 'text-white' : 'text-slate-900'}`}>
            Data Pelanggan &amp; Aset Terpasang
          </h2>
          <p className="text-[11px] text-slate-400 mt-0.5">
            Direktori pelanggan riil dan perangkat CPE terpasang yang diturunkan langsung dari tiket pekerjaan lapangan STO Payakumbuh.
          </p>
        </div>
        <span className="text-[10px] font-mono px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 self-start sm:self-center shrink-0">
          Sumber: Live Tiket &amp; ODP
        </span>
      </div>

      {/* 3 KPI Summary Cards (Metrik Operasional Riil) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-3.5">
        <div className={`p-4 rounded-2xl border ${isDark ? 'bg-slate-900/60 border-slate-800' : 'bg-white border-slate-200 shadow-sm'}`}>
          <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
            <span>Total Pelanggan Terdata</span>
            <Users className="w-4 h-4 text-cyan-400" />
          </div>
          <div className="text-2xl font-black text-cyan-400">{totalCount}</div>
        </div>

        <div className={`p-4 rounded-2xl border ${isDark ? 'bg-slate-900/60 border-slate-800' : 'bg-white border-slate-200 shadow-sm'}`}>
          <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
            <span>Aset Terpasang (Selesai)</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-2xl font-black text-emerald-400">{doneCount}</div>
        </div>

        <div className={`p-4 rounded-2xl border ${isDark ? 'bg-slate-900/60 border-slate-800' : 'bg-white border-slate-200 shadow-sm'}`}>
          <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
            <span>Dalam Pengerjaan / Menunggu</span>
            <Clock className="w-4 h-4 text-amber-400" />
          </div>
          <div className="text-2xl font-black text-amber-400">{inProgressOrWaitingCount}</div>
        </div>
      </div>

      {/* Control Bar: Pencarian, Filter Dropdown, Sensor PDP, & Export CSV */}
      <div className={`p-3 sm:p-3.5 rounded-2xl border ${isDark ? 'bg-slate-950/60 border-slate-800' : 'bg-white border-slate-200 shadow-sm'} flex flex-col md:flex-row items-stretch md:items-center justify-between gap-2.5 sm:gap-3`}>
        <div className="relative flex-1 min-w-0">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            placeholder="Cari no. tiket, nama pelanggan, SN ONT, alamat, atau ODP..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-800 text-slate-900 dark:text-slate-200 placeholder-slate-400 dark:placeholder-slate-500 rounded-lg text-xs md:text-sm focus:outline-none focus:border-rose-500 font-mono transition"
          />
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="w-full sm:w-auto bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-800 text-slate-900 dark:text-slate-200 rounded-lg px-3 py-2 text-xs md:text-sm focus:outline-none focus:border-rose-500 cursor-pointer"
          >
            <option value="all">Semua Status</option>
            <option value="done">Terpasang / Selesai</option>
            <option value="progress">Dalam Pengerjaan</option>
            <option value="waiting">Menunggu</option>
          </select>

          {isPimpinan && !isGudang && (
            <button
              type="button"
              onClick={() => {
                setPrivacyPreview(!privacyPreview);
                showToast(
                  privacyPreview
                    ? 'Mode Pimpinan Aktif: Data nama & kontak tampil bersih.'
                    : 'Mode Sensor PDP Aktif: Data pribadi disamarkan (***).',
                  'info'
                );
              }}
              className={`w-full sm:w-auto px-3 py-2 rounded-lg text-xs font-bold border transition flex items-center justify-center gap-1.5 cursor-pointer shrink-0 ${
                privacyPreview
                  ? 'bg-amber-500/20 text-amber-400 border-amber-500/40'
                  : 'bg-slate-900 text-slate-300 hover:text-white border-slate-800'
              }`}
              title="Toggle Sensor Privasi Data Pribadi (UU PDP)"
            >
              {privacyPreview ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span>{privacyPreview ? 'Sensor Aktif' : 'Sensor PDP'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleExportCSV}
            className="w-full sm:w-auto px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs md:text-sm flex items-center justify-center gap-1.5 shadow-md shadow-emerald-950/40 transition cursor-pointer active:scale-95 shrink-0"
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {/* 1. Tampilan Mobile (< md) */}
      <div className="block md:hidden space-y-3 w-full min-w-0">
        {filteredPelanggan.length === 0 ? (
          <div className={`p-8 text-center text-xs rounded-2xl border ${isDark ? 'bg-slate-900/40 border-slate-800 text-slate-500' : 'bg-white border-slate-200 text-slate-500'} italic`}>
            Belum ada data pelanggan &amp; aset terpasang yang sesuai filter.
          </div>
        ) : (
          filteredPelanggan.map((item) => {
            const cleanAddr = cleanAddressOnly(item.alamat, item.nama);
            const validPatokan = cleanPatokanOnly(item.patokan);
            const odpText = getOdpPortLabel(item.odp_terhubung || item.odp_id, item.port_odp, odp);
            const badgeStyle = getStatusBadgeClasses(item.status_kategori);
            const canPin = canPinItemToWebGis(item);

            return (
              <div
                key={`aset-mobile-tugas-${item.tugas_id}`}
                className={`p-4 rounded-2xl border transition ${
                  isDark ? 'bg-slate-900/70 border-slate-800 shadow-sm' : 'bg-white border-slate-200 shadow-sm'
                }`}
              >
                {/* Header Card: Referensi Tiket & Badge Status */}
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-800/60">
                  <div className="flex items-center gap-1.5 font-mono font-bold text-xs text-slate-200">
                    <span className="text-cyan-400">Tiket #{item.tugas_id}</span>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(`Tiket #${item.tugas_id}`);
                        showToast(`Referensi Tiket #${item.tugas_id} disalin!`, 'info');
                      }}
                      className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-200 transition cursor-pointer"
                      title="Salin Referensi Tiket"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold whitespace-nowrap inline-flex items-center gap-1 shrink-0 ${badgeStyle.wrap}`}>
                    <span className={`w-1.5 h-1.5 rounded-full ${badgeStyle.dot}`} />
                    {item.status_label}
                  </span>
                </div>

                {/* Identitas Pelanggan & Jenis Kerja */}
                <div className="py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className={`font-bold text-sm ${isDark ? 'text-white' : 'text-slate-900'} min-w-0 break-words`}>
                      {isPrivileged ? item.nama : maskName(item.nama)}
                    </div>
                    <span className="text-[10px] px-2 py-0.5 rounded bg-slate-800/80 text-slate-300 font-medium shrink-0">
                      {item.jenis_kerja}
                    </span>
                  </div>
                  <div className="text-xs text-slate-400 font-mono flex items-center gap-1 mt-1">
                    <Phone className="w-3 h-3 text-slate-500 shrink-0" />
                    <span>{isPrivileged ? item.no_telp : maskPhone(item.no_telp)}</span>
                    {!isPrivileged && item.no_telp !== '-' && (
                      <span className="text-[9px] px-1 rounded bg-slate-800 text-slate-500 font-mono ml-1">
                        PDP
                      </span>
                    )}
                  </div>
                </div>

                {/* Alamat & ODP Riil */}
                <div className="py-2.5 border-t border-slate-800/60 space-y-1 text-xs">
                  <div className={`font-medium ${isDark ? 'text-slate-200' : 'text-slate-800'} leading-relaxed break-words`}>
                    {cleanAddr}
                  </div>
                  {validPatokan && !cleanAddr.toLowerCase().includes(validPatokan.toLowerCase()) && (
                    <div className="text-slate-400 text-xs">
                      Catatan: {validPatokan}
                    </div>
                  )}
                  <div className={`text-[11px] font-mono font-semibold flex items-center gap-1 pt-0.5 ${
                    odpText ? 'text-amber-400' : 'text-slate-500 italic font-sans font-normal'
                  }`}>
                    <MapPin className={`w-3.5 h-3.5 shrink-0 ${odpText ? 'text-amber-500' : 'text-slate-500'}`} />
                    <span>{odpText || 'Menunggu Terminasi ODP'}</span>
                  </div>
                </div>

                {/* Perangkat CPE Riil */}
                <div className="py-2.5 border-t border-slate-800/60 text-xs">
                  {item.sn_ont ? (
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center gap-1.5 font-mono text-xs text-purple-300 font-bold">
                        <Barcode className="w-3.5 h-3.5 shrink-0 text-purple-400" />
                        <span>SN: {item.sn_ont}</span>
                      </div>
                      {item.model_ont && (
                        <div className="text-[11px] text-slate-400">{item.model_ont}</div>
                      )}
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-800/80 text-slate-300 border border-slate-700 shrink-0">
                        Belum Terpasang / Tanpa ONT
                      </span>
                      {item.model_ont && (
                        <span className="text-[11px] text-slate-400 truncate">{item.model_ont}</span>
                      )}
                    </div>
                  )}
                </div>

                {/* Aksi Card */}
                <div className="pt-2.5 border-t border-slate-800/60 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={!canPin}
                    onClick={() => canPin && onNavigateToWebGis(item)}
                    className={`px-3 py-2 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 transition ${
                      canPin
                        ? 'border-blue-500/40 bg-blue-600/15 hover:bg-blue-600/25 text-blue-400 cursor-pointer'
                        : 'border-slate-800 bg-slate-900/40 text-slate-600 cursor-not-allowed'
                    }`}
                    title={canPin ? 'Fokuskan lokasi ODP/Tiket di Peta WebGIS' : 'Koordinat atau ODP belum tersedia'}
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    <span>Pin Lokasi</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedPelanggan(item)}
                    className="px-3.5 py-2 rounded-xl border border-slate-700 bg-slate-800/80 hover:bg-slate-700 text-slate-200 font-bold text-xs inline-flex items-center justify-center gap-1 transition cursor-pointer"
                  >
                    Detail
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* 2. Tampilan Desktop Table (>= md) */}
      <div className="hidden md:block overflow-x-auto w-full rounded-3xl border border-slate-200 dark:border-slate-800">
        <table className={`table-fixed w-full border-collapse text-left text-xs ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
          <thead className={`${isDark ? 'bg-slate-950/80 text-slate-400 border-slate-800' : 'bg-slate-100 text-slate-600 border-slate-200'} uppercase text-[10px] tracking-wider border-b`}>
            <tr>
              <th className="w-[24%] px-3 py-3">Pelanggan &amp; Tiket</th>
              <th className="w-[17%] px-3 py-3 whitespace-nowrap">Status Layanan</th>
              <th className="w-[27%] px-3 py-3">Alamat &amp; ODP</th>
              <th className="w-[18%] px-3 py-3">Perangkat CPE</th>
              <th className="w-[14%] px-3 py-3 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className={`divide-y ${isDark ? 'divide-slate-800/60' : 'divide-slate-200'}`}>
            {filteredPelanggan.length === 0 ? (
              <tr>
                <td colSpan={5} className="text-center py-8 text-slate-500 italic">
                  Belum ada data pelanggan &amp; aset terpasang yang sesuai filter.
                </td>
              </tr>
            ) : (
              filteredPelanggan.map((item) => {
                const cleanAddr = cleanAddressOnly(item.alamat, item.nama);
                const validPatokan = cleanPatokanOnly(item.patokan);
                const odpText = getOdpPortLabel(item.odp_terhubung || item.odp_id, item.port_odp, odp);
                const badgeStyle = getStatusBadgeClasses(item.status_kategori);
                const canPin = canPinItemToWebGis(item);

                return (
                  <tr
                    key={`aset-tugas-${item.tugas_id}`}
                    className={`transition ${isDark ? 'hover:bg-slate-800/40' : 'hover:bg-slate-50'}`}
                  >
                    {/* Kolom 1: Pelanggan & Tiket */}
                    <td className="w-[24%] px-3 py-3">
                      <div className="flex items-center gap-1.5 font-mono text-xs">
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(`Tiket #${item.tugas_id}`);
                            showToast(`Referensi Tiket #${item.tugas_id} disalin!`, 'info');
                          }}
                          className="p-0.5 rounded hover:bg-slate-800 text-slate-500 hover:text-slate-300 transition cursor-pointer shrink-0"
                          title="Salin Referensi Tiket"
                        >
                          <Copy className="w-3 h-3" />
                        </button>
                        <span className="font-semibold text-cyan-400">Tiket #{item.tugas_id}</span>
                        {!isPrivileged && (
                          <span className="text-[10px] px-1 bg-slate-800 text-slate-400 rounded font-mono">
                            PDP
                          </span>
                        )}
                      </div>
                      <div className={`truncate text-xs font-semibold mt-0.5 ${isDark ? 'text-white' : 'text-slate-900'}`} title={isPrivileged ? item.nama : undefined}>
                        {isPrivileged ? item.nama : maskName(item.nama)}
                      </div>
                      <div className="text-[11px] font-mono text-slate-400 truncate mt-0.5">
                        {isPrivileged ? item.no_telp : maskPhone(item.no_telp)}
                      </div>
                    </td>

                    {/* Kolom 2: Status Layanan Riil */}
                    <td className="w-[17%] px-3 py-3">
                      <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap inline-flex items-center gap-1 ${badgeStyle.wrap}`}>
                        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${badgeStyle.dot}`} />
                        {item.status_label}
                      </span>
                      <div className="text-[10px] text-slate-400 mt-1 truncate" title={item.jenis_kerja}>
                        {item.jenis_kerja}
                      </div>
                    </td>

                    {/* Kolom 3: Alamat & ODP */}
                    <td className="w-[27%] px-3 py-3">
                      <span
                        className={`truncate block max-w-full text-xs font-medium ${isDark ? 'text-slate-200' : 'text-slate-800'}`}
                        title={`${cleanAddr}${validPatokan ? ` (${validPatokan})` : ''}`}
                      >
                        {cleanAddr}
                      </span>
                      <div className={`text-[11px] font-semibold flex items-center gap-1 mt-0.5 truncate ${
                        odpText ? 'font-mono text-amber-400' : 'text-slate-500 italic font-normal'
                      }`}>
                        <MapPin className={`w-3 h-3 shrink-0 ${odpText ? 'text-amber-500' : 'text-slate-500'}`} />
                        <span className="truncate">{odpText || 'Menunggu Terminasi ODP'}</span>
                      </div>
                    </td>

                    {/* Kolom 4: Perangkat CPE Riil */}
                    <td className="w-[18%] px-3 py-3">
                      {item.sn_ont ? (
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-1 font-mono text-xs text-purple-300 font-semibold truncate">
                            <Barcode className="w-3 h-3 shrink-0 text-purple-400" />
                            <span className="truncate" title={item.sn_ont}>{item.sn_ont}</span>
                          </div>
                          {item.model_ont && (
                            <div className="text-[11px] text-slate-400 truncate" title={item.model_ont}>
                              {item.model_ont}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="space-y-0.5">
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-slate-800/80 text-slate-300 border border-slate-700 whitespace-nowrap">
                            Belum Terpasang / Tanpa ONT
                          </span>
                          {item.model_ont && (
                            <div className="text-[11px] text-slate-400 truncate" title={item.model_ont}>
                              {item.model_ont}
                            </div>
                          )}
                        </div>
                      )}
                    </td>

                    {/* Kolom 5: Aksi */}
                    <td className="w-[14%] px-3 py-3 text-right whitespace-nowrap">
                      <div className="flex items-center justify-end gap-1.5 flex-nowrap">
                        <button
                          type="button"
                          disabled={!canPin}
                          onClick={() => canPin && onNavigateToWebGis(item)}
                          className={`p-1.5 rounded border transition shrink-0 ${
                            canPin
                              ? 'bg-blue-600/15 border-blue-500/40 text-blue-400 hover:bg-blue-600/25 cursor-pointer'
                              : 'bg-slate-900/40 border-slate-800 text-slate-600 cursor-not-allowed'
                          }`}
                          title={canPin ? 'Pin Lokasi ke WebGIS' : 'Koordinat atau ODP belum tersedia'}
                        >
                          <MapPin className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedPelanggan(item)}
                          className="px-2.5 py-1 text-xs bg-slate-900 border border-slate-800 text-slate-300 hover:bg-slate-800 rounded cursor-pointer whitespace-nowrap shrink-0 transition font-medium"
                        >
                          Detail
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* MODAL DETAIL DATA PELANGGAN & ASET TERPASANG */}
      {selectedPelanggan && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in">
          <div className={`w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-3xl p-6 border shadow-2xl relative ${
            isDark ? 'bg-slate-900 border-slate-800 text-white' : 'bg-white border-slate-200 text-slate-900'
          }`}>
            <div className="flex items-center justify-between pb-3 border-b border-slate-800 mb-4">
              <div className="flex items-center gap-2">
                <Home className="w-5 h-5 text-rose-500" />
                <h3 className="font-bold text-sm">Detail Pelanggan &amp; Aset Terpasang</h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPelanggan(null)}
                className="p-1 rounded-lg hover:bg-slate-800 text-slate-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              {/* Foto Dokumentasi Riil (Hanya jika ada dari closing) */}
              {(selectedPelanggan.foto_rumah || selectedPelanggan.foto_sn || selectedPelanggan.foto_opm) && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {[
                    { url: selectedPelanggan.foto_rumah, label: 'Foto Rumah / Pelanggan' },
                    { url: selectedPelanggan.foto_sn, label: 'Foto SN ONT' },
                    { url: selectedPelanggan.foto_opm, label: 'Foto Redaman OPM' }
                  ].filter(f => Boolean(f.url)).map((foto, idx) => (
                    <div key={idx} className="relative h-32 rounded-2xl overflow-hidden border border-slate-700 bg-slate-950">
                      <img src={foto.url} alt={foto.label} className="w-full h-full object-cover" />
                      <div className="absolute bottom-1.5 left-1.5 px-2 py-0.5 rounded bg-black/75 text-[10px] text-slate-200 font-semibold">
                        {foto.label}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-2xl bg-slate-950/60 border border-slate-800">
                <div>
                  <span className="text-slate-400 text-[10px]">Referensi Tiket &amp; Pekerjaan:</span>
                  <div className="font-mono font-bold text-cyan-400">
                    Tiket #{selectedPelanggan.tugas_id} <span className="text-slate-300 font-sans">({selectedPelanggan.jenis_kerja})</span>
                  </div>
                </div>
                <div>
                  <span className="text-slate-400 text-[10px]">Status Pekerjaan / Layanan:</span>
                  <div className="font-bold text-slate-100">{selectedPelanggan.status_label}</div>
                </div>
                <div>
                  <span className="text-slate-400 text-[10px]">Nama Pelanggan:</span>
                  <div className="font-bold">{isPrivileged ? selectedPelanggan.nama : maskName(selectedPelanggan.nama)}</div>
                </div>
                <div>
                  <span className="text-slate-400 text-[10px]">Kontak Pelanggan:</span>
                  <div className="font-mono">{isPrivileged ? selectedPelanggan.no_telp : maskPhone(selectedPelanggan.no_telp)}</div>
                </div>
                <div>
                  <span className="text-slate-400 text-[10px]">Teknisi Pelaksana:</span>
                  <div className="font-semibold flex items-center gap-1">
                    <Wrench className="w-3 h-3 text-slate-400" />
                    <span>{resolveTeknisiName(selectedPelanggan.teknisi_id)}</span>
                  </div>
                </div>
                <div>
                  <span className="text-slate-400 text-[10px]">Waktu Selesai:</span>
                  <div className="font-mono">{selectedPelanggan.waktu_selesai || '-'}</div>
                </div>
                <div>
                  <span className="text-slate-400 text-[10px]">Serial Number (SN) ONT:</span>
                  <div className="font-mono font-bold text-purple-300">{selectedPelanggan.sn_ont || '-'}</div>
                </div>
                <div>
                  <span className="text-slate-400 text-[10px]">Perangkat CPE:</span>
                  <div className="font-semibold">{selectedPelanggan.model_ont || 'Belum Terpasang / Tanpa ONT'}</div>
                </div>
                <div>
                  <span className="text-slate-400 text-[10px]">Titik ODP &amp; Port:</span>
                  <div className="font-mono text-amber-400">
                    {getOdpPortLabel(selectedPelanggan.odp_terhubung || selectedPelanggan.odp_id, selectedPelanggan.port_odp, odp) || 'Menunggu Terminasi ODP'}
                  </div>
                </div>
                <div>
                  <span className="text-slate-400 text-[10px]">Redaman OPM:</span>
                  <div className="font-mono font-bold flex items-center gap-1 text-emerald-400">
                    <Radio className="w-3 h-3" />
                    <span>{selectedPelanggan.redaman_dbm ? `${selectedPelanggan.redaman_dbm} dBm` : '-'}</span>
                  </div>
                </div>
              </div>

              <div className="p-3.5 rounded-2xl bg-slate-950/40 border border-slate-800 text-[11px] space-y-1">
                <div><strong>Alamat Fisik:</strong> {cleanAddressOnly(selectedPelanggan.alamat, selectedPelanggan.nama)}</div>
                {cleanPatokanOnly(selectedPelanggan.patokan) && (
                  <div className="text-slate-400 text-xs">
                    <strong>Catatan Alamat:</strong> {cleanPatokanOnly(selectedPelanggan.patokan)}
                  </div>
                )}
                {selectedPelanggan.has_valid_coords && selectedPelanggan.latitude != null && selectedPelanggan.longitude != null && (
                  <div className="text-slate-400 font-mono text-[10px]">
                    Koordinat: {Number(selectedPelanggan.latitude).toFixed(5)}, {Number(selectedPelanggan.longitude).toFixed(5)}
                  </div>
                )}
              </div>

              {selectedPelanggan.catatan_selesai && (
                <div className="p-3 rounded-2xl bg-emerald-950/20 border border-emerald-500/30 text-[11px] text-emerald-300">
                  <strong>Catatan Closing Teknisi:</strong> {selectedPelanggan.catatan_selesai}
                </div>
              )}
            </div>

            <div className="mt-4 pt-3 border-t border-slate-800 flex items-center justify-end gap-2">
              {canPinItemToWebGis(selectedPelanggan) && (
                <button
                  type="button"
                  onClick={() => {
                    const target = selectedPelanggan;
                    setSelectedPelanggan(null);
                    onNavigateToWebGis(target);
                  }}
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  <span>Pin Lokasi ke WebGIS</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedPelanggan(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
