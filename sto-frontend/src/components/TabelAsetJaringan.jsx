import React, { useState, useEffect } from 'react';
import {
  Radio,
  Search,
  PlusCircle,
  Download,
  Edit2,
  Trash2,
  MapPin
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useTheme } from '../context/ThemeContext';

export default function TabelAsetJaringan({ onNavigateToWebGis, hideHeader = false }) {
  const { isDark } = useTheme();
  const { odp, addOdp, updateOdp, deleteOdp, showToast, showConfirm } = useApp();

  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState('all'); // 'all' | 'ODP' | 'Tiang FO' | 'ODC'
  const [filterStatus, setFilterStatus] = useState('all'); // 'all' | 'Tersedia' | 'Hampir Penuh' | 'Penuh' | 'Maintenance'
  const [filterKapasitas, setFilterKapasitas] = useState('all'); // 'all' | '8' | '16' | '24'

  // Modal State
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingItem, setEditingItem] = useState(null);

  const [form, setForm] = useState({
    kode_odp: '',
    tipe_aset: 'ODP',
    nama_lokasi: '',
    latitude: -0.228502,
    longitude: 100.624481,
    kapasitas_port: 8,
    port_terpakai: 0,
    redaman_dbm: -18.5,
    status: 'Tersedia',
    keterangan: ''
  });

  // Filtered Assets
  const filteredAssets = odp.filter(item => {
    const matchSearch =
      (item.kode_odp || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (item.nama_lokasi || '').toLowerCase().includes(searchQuery.toLowerCase());

    const itemType = item.tipe_aset || (item.kode_odp?.startsWith('TIANG') ? 'Tiang FO' : item.kode_odp?.startsWith('ODC') ? 'ODC' : 'ODP');
    const matchType = filterType === 'all' || itemType === filterType;
    const matchStatus = filterStatus === 'all' || item.status === filterStatus;
    const matchKapasitas = filterKapasitas === 'all' || String(item.kapasitas_port) === filterKapasitas;

    return matchSearch && matchType && matchStatus && matchKapasitas;
  });

  const handleOpenAdd = () => {
    const nextNumber = odp.length + 1;
    setForm({
      kode_odp: `ODP-PYK-FA/${String(nextNumber).padStart(3, '0')}`,
      tipe_aset: 'ODP',
      nama_lokasi: 'Jl. Soekarno Hatta, Koto Nan IV',
      latitude: -0.228502,
      longitude: 100.624481,
      kapasitas_port: 8,
      port_terpakai: 0,
      redaman_dbm: -18.50,
      status: 'Tersedia',
      keterangan: 'Distribusi fiber optic baru'
    });
    setEditingItem(null);
    setShowAddModal(true);
  };

  useEffect(() => {
    const handleExternalAdd = () => handleOpenAdd();
    const handleExternalExport = () => handleExportCsv();
    window.addEventListener('sto:open-add-odp', handleExternalAdd);
    window.addEventListener('sto:export-odp', handleExternalExport);
    return () => {
      window.removeEventListener('sto:open-add-odp', handleExternalAdd);
      window.removeEventListener('sto:export-odp', handleExternalExport);
    };
  }, [odp]);

  const handleOpenEdit = (item) => {
    setEditingItem(item);
    setForm({
      kode_odp: item.kode_odp || '',
      tipe_aset: item.tipe_aset || (item.kode_odp?.startsWith('TIANG') ? 'Tiang FO' : 'ODP'),
      nama_lokasi: item.nama_lokasi || '',
      latitude: item.latitude || -0.228502,
      longitude: item.longitude || 100.624481,
      kapasitas_port: item.kapasitas_port || 8,
      port_terpakai: item.port_terpakai || 0,
      redaman_dbm: item.redaman_dbm || -18.5,
      status: item.status || 'Tersedia',
      keterangan: item.keterangan || ''
    });
    setShowAddModal(true);
  };

  const [isSaving, setIsSaving] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isSaving) return;
    if (!form.kode_odp.trim() || !form.nama_lokasi.trim()) {
      showToast('Kode aset dan nama lokasi wajib diisi!', 'warning');
      return;
    }

    setIsSaving(true);
    try {
      const payload = {
        ...form,
        kode_odp: form.kode_odp.trim().toUpperCase(),
        alamat: form.nama_lokasi.trim(),
        nama_lokasi: form.nama_lokasi.trim(),
        latitude: parseFloat(String(form.latitude).replace(',', '.')),
        longitude: parseFloat(String(form.longitude).replace(',', '.')),
        kapasitas_port: parseInt(form.kapasitas_port, 10) || 8,
        port_terpakai: parseInt(form.port_terpakai, 10) || 0,
        redaman_dbm: parseFloat(String(form.redaman_dbm).replace(',', '.')) || -18.5
      };

      if (editingItem) {
        await updateOdp(editingItem.id, payload);
      } else {
        await addOdp(payload);
      }

      setShowAddModal(false);
      setEditingItem(null);
    } catch {
      // Error toast sudah ditampilkan oleh AppContext
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (item) => {
    const confirmed = await showConfirm({
      title: 'Hapus Aset Jaringan Permanen?',
      message: `Apakah Anda yakin ingin menghapus aset "${item.kode_odp}" (${item.nama_lokasi || item.alamat || 'Payakumbuh'}) dari database Supabase?`,
      confirmText: 'Ya, Hapus Permanen',
      cancelText: 'Batal',
      variant: 'danger'
    });
    if (confirmed) {
      try {
        await deleteOdp(item.id);
      } catch {}
    }
  };

  // Export to Excel / CSV
  const handleExportCsv = () => {
    const headers = [
      'ID',
      'Kode Aset',
      'Tipe Aset',
      'Nama Lokasi / Jalan',
      'Latitude',
      'Longitude',
      'Kapasitas Port',
      'Port Terpakai',
      'Rasio Okupansi (%)',
      'Redaman Optik (dBm)',
      'Status WebGIS',
      'Keterangan'
    ];

    const rows = filteredAssets.map(item => {
      const type = item.tipe_aset || (item.kode_odp?.startsWith('TIANG') ? 'Tiang FO' : item.kode_odp?.startsWith('ODC') ? 'ODC' : 'ODP');
      const ratio = item.kapasitas_port ? ((item.port_terpakai / item.kapasitas_port) * 100).toFixed(1) : '0';
      return [
        item.id,
        `"${item.kode_odp || ''}"`,
        `"${type}"`,
        `"${item.nama_lokasi || ''}"`,
        item.latitude,
        item.longitude,
        item.kapasitas_port,
        item.port_terpakai,
        `"${ratio}%"`,
        item.redaman_dbm,
        `"${item.status}"`,
        `"${item.keterangan || ''}"`
      ];
    });

    const csvContent = 'data:text/csv;charset=utf-8,\uFEFF' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `Aset_Jaringan_ODP_Tiang_STO_Payakumbuh_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast('Laporan aset ODP/Tiang berhasil diexport ke CSV / Excel!', 'success');
  };

  return (
    <div className="space-y-5 animate-in fade-in duration-200">
      
      {/* Header Banner */}
      {!hideHeader && (
        <div className={`p-4 sm:p-5 rounded-2xl border ${isDark ? 'bg-slate-950/70 border-slate-800/80 backdrop-blur-xl shadow-lg' : 'bg-white border-slate-200 shadow-sm'} flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors`}>
          <div>
            <h2 className={`text-xl sm:text-2xl font-black ${isDark ? 'text-white' : 'text-slate-900'} tracking-tight`}>
              Inventarisasi Aset Jaringan
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportCsv}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-md transition cursor-pointer active:scale-95 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Data</span>
            </button>

            <button
              type="button"
              onClick={handleOpenAdd}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs shadow-lg shadow-emerald-950 transition cursor-pointer active:scale-95 whitespace-nowrap"
            >
              <PlusCircle className="w-4 h-4" />
              <span>Tambah ODP</span>
            </button>
          </div>
        </div>
      )}

      {/* Toolbar Filter & Pencarian */}
      <div className={`p-3.5 sm:p-4 rounded-2xl border ${isDark ? 'bg-slate-950/70 border-slate-800/80 backdrop-blur-xl' : 'bg-white border-slate-200 shadow-sm'} space-y-3`}>
        <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
          
          {/* Input Pencarian */}
          <div className="relative flex-1 w-full">
            <Search className={`w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 ${isDark ? 'text-slate-400' : 'text-slate-500'}`} />
            <input
              type="text"
              placeholder="Cari kode ODP, tiang, nama lokasi, atau jalan..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className={`w-full pl-9 pr-3 py-2 rounded-xl border text-xs focus:outline-none focus:border-rose-500 ${
                isDark ? 'bg-slate-900/90 border-slate-700/80 text-white placeholder-slate-400' : 'bg-slate-50 border-slate-300 text-slate-900 placeholder-slate-400'
              }`}
            />
          </div>

          {/* Group Filter (Desktop sejajar rapi, Mobile grid 3 kolom) */}
          <div className="grid grid-cols-3 gap-2 md:flex md:items-center text-xs">
            
            {/* Filter Tipe Aset */}
            <select
              value={filterType}
              onChange={(e) => setFilterType(e.target.value)}
              className={`w-full md:w-auto p-2 rounded-xl border text-xs font-semibold focus:outline-none cursor-pointer ${
                isDark ? 'bg-slate-900/90 border-slate-700/80 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'
              }`}
            >
              <option value="all">Semua Tipe</option>
              <option value="ODP">ODP</option>
              <option value="Tiang FO">Tiang FO</option>
              <option value="ODC">ODC</option>
            </select>

            {/* Filter Status */}
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className={`w-full md:w-auto p-2 rounded-xl border text-xs font-semibold focus:outline-none cursor-pointer ${
                isDark ? 'bg-slate-900/90 border-slate-700/80 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'
              }`}
            >
              <option value="all">Semua Status</option>
              <option value="Tersedia">🟢 Tersedia</option>
              <option value="Hampir Penuh">🟡 Hampir Penuh</option>
              <option value="Penuh">🔴 Penuh</option>
              <option value="Maintenance">🔧 Maintenance</option>
            </select>

            {/* Filter Kapasitas */}
            <select
              value={filterKapasitas}
              onChange={(e) => setFilterKapasitas(e.target.value)}
              className={`w-full md:w-auto p-2 rounded-xl border text-xs font-semibold focus:outline-none cursor-pointer ${
                isDark ? 'bg-slate-900/90 border-slate-700/80 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'
              }`}
            >
              <option value="all">Semua Port</option>
              <option value="8">8 Port</option>
              <option value="16">16 Port</option>
              <option value="24">24 Port</option>
            </select>

          </div>

        </div>
      </div>

      {/* Tampilan Desktop: Tabel Master Aset (hidden di mobile, tampil di md:block) */}
      <div className={`hidden md:block rounded-2xl border overflow-hidden shadow-xl ${isDark ? 'bg-slate-950/70 border-slate-800/80 backdrop-blur-xl' : 'bg-white border-slate-200'}`}>
        <div className="overflow-x-auto">
          <table className={`w-full text-left text-xs ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
            <thead className={`${isDark ? 'bg-slate-950 text-slate-400 border-slate-800' : 'bg-slate-100 text-slate-600 border-slate-200'} uppercase text-[10px] tracking-wider border-b`}>
              <tr>
                <th className="px-4 py-3 whitespace-nowrap min-w-[150px]">Kode Aset</th>
                <th className="px-4 py-3 whitespace-nowrap">Tipe</th>
                <th className="px-4 py-3">Lokasi / Patokan</th>
                <th className="px-4 py-3 text-center whitespace-nowrap">Koordinat GPS</th>
                <th className="px-4 py-3 text-center whitespace-nowrap">Port Terpakai</th>
                <th className="px-4 py-3 text-center whitespace-nowrap">Redaman (OPM)</th>
                <th className="px-4 py-3 text-center whitespace-nowrap">Status Okupansi</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">Aksi</th>
              </tr>
            </thead>
            <tbody className={`divide-y ${isDark ? 'divide-slate-800/60' : 'divide-slate-200'}`}>
              {filteredAssets.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-8 text-center text-slate-400">
                    Tidak ditemukan aset jaringan yang sesuai dengan filter.
                  </td>
                </tr>
              ) : (
                filteredAssets.map(item => {
                  const type = item.tipe_aset || (item.kode_odp?.startsWith('TIANG') ? 'Tiang FO' : item.kode_odp?.startsWith('ODC') ? 'ODC' : 'ODP');
                  const ratio = item.kapasitas_port ? (item.port_terpakai / item.kapasitas_port) : 0;
                  const ratioPercent = (ratio * 100).toFixed(0);

                  const statusClass = item.status === 'Penuh'
                    ? 'bg-rose-500/20 text-rose-400 border-rose-500/30'
                    : item.status === 'Hampir Penuh'
                    ? 'bg-amber-500/20 text-amber-400 border-amber-500/30'
                    : item.status === 'Maintenance'
                    ? 'bg-purple-500/20 text-purple-400 border-purple-500/30'
                    : 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30';

                  const rawDbm = item.redaman_dbm;
                  const hasDbm = rawDbm !== null && rawDbm !== undefined && rawDbm !== '';
                  const dbmVal = hasDbm ? Number(rawDbm) : 18.5;
                  const dbmMag = !isNaN(dbmVal) && dbmVal !== 0 ? Math.abs(dbmVal) : 18.5;
                  const formattedDbm = `-${dbmMag.toFixed(1)} dBm`;
                  const isBadDbm = dbmMag > 24;

                  return (
                    <tr key={item.id} className={`${isDark ? 'hover:bg-slate-800/40' : 'hover:bg-slate-50'} transition`}>
                      <td className="px-4 py-3 whitespace-nowrap min-w-[150px]">
                        <div className="font-mono font-bold text-cyan-400 text-xs">
                          {item.kode_odp}
                        </div>
                        <span className="text-[10px] text-slate-400 font-mono">ID #{item.id}</span>
                      </td>

                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-800 border border-slate-700 text-slate-300">
                          {type}
                        </span>
                      </td>

                      <td className="px-4 py-3">
                        <div className={`font-semibold ${isDark ? 'text-white' : 'text-slate-900'} max-w-xs truncate`}>
                          {item.nama_lokasi}
                        </div>
                        {item.keterangan && (
                          <div className="text-[10px] text-slate-400 truncate max-w-xs">{item.keterangan}</div>
                        )}
                      </td>

                      <td className="px-4 py-3 text-center font-mono text-[11px] text-slate-400 whitespace-nowrap">
                        {Number(item.latitude).toFixed(6)}, {Number(item.longitude).toFixed(6)}
                      </td>

                      <td className="px-4 py-3 text-center whitespace-nowrap">
                        <div className="flex flex-col items-center gap-1">
                          <span className="font-mono font-bold text-xs">
                            {item.port_terpakai} / {item.kapasitas_port} Port
                          </span>
                          <div className="w-20 bg-slate-800 h-1.5 rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                ratio >= 1.0 ? 'bg-rose-500' : ratio >= 0.7 ? 'bg-amber-500' : 'bg-emerald-500'
                              }`}
                              style={{ width: `${Math.min(100, ratioPercent)}%` }}
                            />
                          </div>
                        </div>
                      </td>

                      <td className="px-4 py-3 text-center font-mono font-bold text-xs whitespace-nowrap">
                        <span className={isBadDbm ? 'text-rose-400' : 'text-emerald-400'}>
                          {formattedDbm}
                        </span>
                      </td>

                      <td className="px-4 py-3 text-center whitespace-nowrap">
                        <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border whitespace-nowrap ${statusClass}`}>
                          {item.status}
                        </span>
                      </td>

                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1.5">
                          {onNavigateToWebGis && (
                            <button
                              type="button"
                              onClick={() => onNavigateToWebGis(item)}
                              className="p-1.5 min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg bg-blue-600/20 hover:bg-blue-600/40 text-blue-400 border border-blue-500/30 transition cursor-pointer active:scale-95"
                              title="Lihat Titik di Peta WebGIS"
                            >
                              <MapPin className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(item)}
                            className="p-1.5 min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-400 border border-slate-700 transition cursor-pointer active:scale-95"
                            title="Edit Data Aset"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(item)}
                            className="p-1.5 min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg bg-rose-950/40 hover:bg-rose-900/60 text-rose-400 border border-rose-500/30 transition cursor-pointer active:scale-95"
                            title="Hapus Aset"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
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
      </div>

      {/* Tampilan Mobile: Card-based List (block md:hidden) */}
      <div className="block md:hidden space-y-3">
        {filteredAssets.length === 0 ? (
          <div className={`p-8 text-center rounded-2xl border ${
            isDark ? 'bg-slate-950/70 border-slate-800/80 text-slate-400' : 'bg-white border-slate-200 text-slate-500 shadow-sm'
          }`}>
            Tidak ditemukan aset jaringan yang sesuai dengan filter.
          </div>
        ) : (
          filteredAssets.map(item => {
            const type = item.tipe_aset || (item.kode_odp?.startsWith('TIANG') ? 'Tiang FO' : item.kode_odp?.startsWith('ODC') ? 'ODC' : 'ODP');
            const ratio = item.kapasitas_port ? (item.port_terpakai / item.kapasitas_port) : 0;
            const ratioPercent = (ratio * 100).toFixed(0);

            const statusClass = item.status === 'Penuh'
              ? 'bg-rose-500/20 text-rose-400 border-rose-500/30'
              : item.status === 'Hampir Penuh'
              ? 'bg-amber-500/20 text-amber-400 border-amber-500/30'
              : item.status === 'Maintenance'
              ? 'bg-purple-500/20 text-purple-400 border-purple-500/30'
              : 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30';

            const rawDbm = item.redaman_dbm;
            const hasDbm = rawDbm !== null && rawDbm !== undefined && rawDbm !== '';
            const dbmVal = hasDbm ? Number(rawDbm) : 18.5;
            const dbmMag = !isNaN(dbmVal) && dbmVal !== 0 ? Math.abs(dbmVal) : 18.5;
            const formattedDbm = `-${dbmMag.toFixed(1)} dBm`;
            const isBadDbm = dbmMag > 24;

            return (
              <div
                key={item.id}
                className={`p-3.5 sm:p-4 rounded-xl border backdrop-blur-xl space-y-2.5 ${
                  isDark
                    ? 'bg-slate-950/70 border-slate-800/80 shadow-lg'
                    : 'bg-white border-slate-200 shadow-sm'
                }`}
              >
                {/* Header Kartu: Kode Aset, Badge Tipe, Badge Status Okupansi */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="font-mono font-bold text-rose-500 text-xs truncate">
                      {item.kode_odp}
                    </span>
                    <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold border shrink-0 ${
                      isDark
                        ? 'bg-slate-800 border-slate-700 text-slate-300'
                        : 'bg-slate-100 border-slate-200 text-slate-700'
                    }`}>
                      {type}
                    </span>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-[9px] font-bold border whitespace-nowrap shrink-0 ${statusClass}`}>
                    {item.status}
                  </span>
                </div>

                {/* Lokasi & Koordinat */}
                <div className="space-y-0.5">
                  <div className={`text-xs font-semibold flex items-start gap-1.5 ${
                    isDark ? 'text-slate-100' : 'text-slate-900'
                  }`}>
                    <MapPin className="w-3.5 h-3.5 text-rose-500 shrink-0 mt-0.5" />
                    <span className="leading-snug">{item.nama_lokasi}</span>
                  </div>
                  <div className={`text-[10px] font-mono pl-5 ${
                    isDark ? 'text-slate-400' : 'text-slate-500'
                  }`}>
                    GPS: {item.latitude?.toFixed(4)}, {item.longitude?.toFixed(4)}
                  </div>
                </div>

                {/* Metrik Grid (2 Kolom) */}
                <div className={`grid grid-cols-2 gap-2 p-2 rounded-xl border text-[11px] ${
                  isDark ? 'bg-slate-900/60 border-white/5' : 'bg-slate-50 border-slate-200'
                }`}>
                  {/* Kolom 1: Okupansi Port */}
                  <div className="space-y-1">
                    <div className={`text-[10px] flex items-center justify-between ${
                      isDark ? 'text-slate-400' : 'text-slate-500'
                    }`}>
                      <span>Okupansi Port:</span>
                      <span className={`font-mono font-bold ${
                        isDark ? 'text-slate-200' : 'text-slate-800'
                      }`}>
                        {item.port_terpakai} / {item.kapasitas_port} Port
                      </span>
                    </div>
                    <div className={`w-full h-1.5 rounded-full overflow-hidden ${
                      isDark ? 'bg-slate-800' : 'bg-slate-200'
                    }`}>
                      <div
                        className={`h-full rounded-full ${
                          ratio >= 1.0 ? 'bg-rose-500' : ratio >= 0.7 ? 'bg-amber-500' : 'bg-emerald-500'
                        }`}
                        style={{ width: `${Math.min(100, ratioPercent)}%` }}
                      />
                    </div>
                  </div>

                  {/* Kolom 2: Redaman Optik */}
                  <div className="flex flex-col justify-center items-end">
                    <span className={`text-[10px] mb-0.5 ${
                      isDark ? 'text-slate-400' : 'text-slate-500'
                    }`}>Redaman Optik:</span>
                    <span className={`px-2 py-0.5 rounded-md font-mono text-[10px] font-bold border ${
                      isBadDbm ? 'bg-rose-500/20 text-rose-400 border-rose-500/30' : 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30'
                    }`}>
                      {formattedDbm}
                    </span>
                  </div>
                </div>

                {/* Footer Kartu: 3 Tombol Aksi Horizontal */}
                <div className={`grid ${onNavigateToWebGis ? 'grid-cols-3' : 'grid-cols-2'} gap-2 pt-2 border-t text-xs font-bold ${
                  isDark ? 'border-white/5' : 'border-slate-100'
                }`}>
                  {onNavigateToWebGis && (
                    <button
                      type="button"
                      onClick={() => onNavigateToWebGis(item)}
                      className={`min-h-[38px] px-2 py-1.5 rounded-xl border flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 transition ${
                        isDark
                          ? 'bg-blue-600/20 hover:bg-blue-600/30 text-blue-400 border-blue-500/30'
                          : 'bg-blue-50 hover:bg-blue-100 text-blue-600 border-blue-200'
                      }`}
                    >
                      <MapPin className="w-3.5 h-3.5" />
                      <span>Peta</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleOpenEdit(item)}
                    className={`min-h-[38px] px-2 py-1.5 rounded-xl border flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 transition ${
                      isDark
                        ? 'bg-amber-600/20 hover:bg-amber-600/30 text-amber-400 border-amber-500/30'
                        : 'bg-amber-50 hover:bg-amber-100 text-amber-600 border-amber-200'
                    }`}
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                    <span>Edit</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(item)}
                    className={`min-h-[38px] px-2 py-1.5 rounded-xl border flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 transition ${
                      isDark
                        ? 'bg-rose-600/20 hover:bg-rose-600/30 text-rose-400 border-rose-500/30'
                        : 'bg-rose-50 hover:bg-rose-100 text-rose-600 border-rose-200'
                    }`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Hapus</span>
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Modal Tambah / Edit Aset */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in overflow-y-auto">
          <div className={`${isDark ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-white border-slate-300 text-slate-900'} border w-full max-w-lg rounded-3xl shadow-2xl p-6 my-4 space-y-4 text-xs transition-colors`}>
            
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <span className="p-2 rounded-2xl bg-emerald-600/20 text-emerald-400 border border-emerald-500/30">
                  <Radio className="w-4 h-4" />
                </span>
                <div>
                  <h3 className="text-sm font-extrabold">
                    {editingItem ? `Edit Aset: ${editingItem.kode_odp}` : 'Registrasi Titik Aset Jaringan Baru'}
                  </h3>
                  <p className="text-[10px] text-slate-400">Sinkron otomatis ke data inventaris &amp; Peta WebGIS</p>
                </div>
              </div>
              <button
                onClick={() => setShowAddModal(false)}
                className="text-slate-400 hover:text-white text-base cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold mb-1 text-slate-300">Tipe Aset *</label>
                  <select
                    value={form.tipe_aset}
                    onChange={(e) => setForm({ ...form, tipe_aset: e.target.value })}
                    className={`w-full p-2.5 rounded-xl border ${isDark ? 'bg-slate-950 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'} focus:outline-none focus:border-emerald-500`}
                  >
                    <option value="ODP">ODP (Optical Distribution Point)</option>
                    <option value="Tiang FO">Tiang FO Tumpu / Tarik</option>
                    <option value="ODC">ODC (Optical Distribution Cabinet)</option>
                  </select>
                </div>

                <div>
                  <label className="block font-bold mb-1 text-slate-300">Kode / Nama Aset *</label>
                  <input
                    type="text"
                    required
                    placeholder="Contoh: ODP-SBT-05"
                    value={form.kode_odp}
                    onChange={(e) => setForm({ ...form, kode_odp: e.target.value })}
                    className={`w-full p-2.5 rounded-xl border ${isDark ? 'bg-slate-950 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'} font-mono uppercase font-bold focus:outline-none focus:border-emerald-500`}
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold mb-1 text-slate-300">Nama Lokasi / Patokan Jalan *</label>
                <input
                  type="text"
                  required
                  placeholder="Contoh: Jl. Simpang Benteng No. 14, Payakumbuh"
                  value={form.nama_lokasi}
                  onChange={(e) => setForm({ ...form, nama_lokasi: e.target.value })}
                  className={`w-full p-2.5 rounded-xl border ${isDark ? 'bg-slate-950 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'} focus:outline-none focus:border-emerald-500`}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold mb-1 text-slate-300">Latitude (Garis Lintang)</label>
                  <input
                    type="number"
                    step="any"
                    required
                    value={form.latitude}
                    onChange={(e) => setForm({ ...form, latitude: parseFloat(e.target.value) })}
                    className={`w-full p-2.5 rounded-xl border ${isDark ? 'bg-slate-950 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'} font-mono`}
                  />
                </div>

                <div>
                  <label className="block font-bold mb-1 text-slate-300">Longitude (Garis Bujur)</label>
                  <input
                    type="number"
                    step="any"
                    required
                    value={form.longitude}
                    onChange={(e) => setForm({ ...form, longitude: parseFloat(e.target.value) })}
                    className={`w-full p-2.5 rounded-xl border ${isDark ? 'bg-slate-950 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'} font-mono`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold mb-1 text-slate-300">Kapasitas Port</label>
                  <select
                    value={form.kapasitas_port}
                    onChange={(e) => setForm({ ...form, kapasitas_port: parseInt(e.target.value, 10) })}
                    className={`w-full p-2.5 rounded-xl border ${isDark ? 'bg-slate-950 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'}`}
                  >
                    <option value="8">8 Port</option>
                    <option value="16">16 Port</option>
                    <option value="24">24 Port</option>
                    <option value="0">0 (Tiang)</option>
                  </select>
                </div>

                <div>
                  <label className="block font-bold mb-1 text-slate-300">Port Terpakai</label>
                  <input
                    type="number"
                    min="0"
                    max={form.kapasitas_port}
                    value={form.port_terpakai}
                    onChange={(e) => setForm({ ...form, port_terpakai: parseInt(e.target.value, 10) || 0 })}
                    className={`w-full p-2.5 rounded-xl border ${isDark ? 'bg-slate-950 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'} font-mono font-bold`}
                  />
                </div>

                <div>
                  <label className="block font-bold mb-1 text-slate-300">Redaman dBm</label>
                  <input
                    type="number"
                    step="0.01"
                    value={form.redaman_dbm}
                    onChange={(e) => setForm({ ...form, redaman_dbm: parseFloat(e.target.value) || -18.5 })}
                    className={`w-full p-2.5 rounded-xl border ${isDark ? 'bg-slate-950 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'} font-mono`}
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold mb-1 text-slate-300">Status Titik</label>
                <select
                  value={form.status}
                  onChange={(e) => setForm({ ...form, status: e.target.value })}
                  className={`w-full p-2.5 rounded-xl border ${isDark ? 'bg-slate-950 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'}`}
                >
                  <option value="Tersedia">🟢 Tersedia (Port Masih Ada)</option>
                  <option value="Hampir Penuh">🟡 Hampir Penuh (&ge; 70%)</option>
                  <option value="Penuh">🔴 Penuh (100% Terisi)</option>
                  <option value="Maintenance">🔧 Maintenance / Perbaikan Redaman</option>
                </select>
              </div>

              <div>
                <label className="block font-bold mb-1 text-slate-300">Keterangan / Catatan Teknis</label>
                <input
                  type="text"
                  placeholder="Contoh: Tiang distribusi utama jalur komplek"
                  value={form.keterangan}
                  onChange={(e) => setForm({ ...form, keterangan: e.target.value })}
                  className={`w-full p-2.5 rounded-xl border ${isDark ? 'bg-slate-950 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'}`}
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className={`px-4 py-2.5 rounded-xl ${isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-200 text-slate-700'} font-semibold text-xs cursor-pointer`}
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs transition shadow-lg shadow-emerald-950 active:scale-95 cursor-pointer"
                >
                  {editingItem ? 'Simpan Perubahan Aset' : 'Daftarkan Titik Aset'}
                </button>
              </div>
            </form>

          </div>
        </div>
      )}

    </div>
  );
}
