import React, { useState, useMemo, useRef, useEffect, useCallback, useId } from 'react';
import {
  PlusCircle,
  PackageCheck,
  Barcode,
  Camera,
  X
} from 'lucide-react';
import api from '../api/axiosInstance';
import { useApp } from '../context/AppContext';
import { useTheme } from '../context/ThemeContext';
import BarcodeScannerCamera from './gudang/BarcodeScannerCamera';

// Beep konfirmasi Web Audio API saat barcode valid tertangkap kamera (tanpa ketergantungan file eksternal)
function playScanBeep() {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(1046.5, ctx.currentTime); // C6 nada konfirmasi scanner
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.11);
    oscillator.connect(gain);
    gain.connect(ctx.destination);
    oscillator.start();
    oscillator.stop(ctx.currentTime + 0.12);
    oscillator.onended = () => {
      try {
        ctx.close();
      } catch {
        // ignore
      }
    };
  } catch {
    // Abaikan jika browser memblokir autoplay audio sebelum interaksi
  }
}

// Preset material logistik standar Telkom Akses
const DEFAULT_PRESETS = [
  { name: 'Modem ONT ZTE F670L Dual Band', unit: 'unit', kategori: 'Perangkat Aktif' },
  { name: 'Modem ONT Huawei HG8245H5', unit: 'unit', kategori: 'Perangkat Aktif' },
  { name: 'Kabel FO Dropcore 1-Core 150M', unit: 'roll', kategori: 'Kabel & Serat Optik' },
  { name: 'Kabel Sling Baja Penggantung FO', unit: 'roll', kategori: 'Kabel & Serat Optik' },
  { name: 'Roset Fiber Optic 1-Core', unit: 'pcs', kategori: 'Perangkat Pasif' },
  { name: 'Patch Cord SC-UPC 2M', unit: 'pcs', kategori: 'Perangkat Pasif' },
  { name: 'Splitter PLC 1:8 SC/UPC', unit: 'pcs', kategori: 'Perangkat Pasif' },
  { name: 'Protection Sleeve 60mm', unit: 'pcs', kategori: 'Aksesoris' }
];

export default function InputBarangGudang() {
  const { isDark } = useTheme();
  const { barang = [], addBarang, addOntSerials, showToast } = useApp();

  // Daftar gabungan material untuk dropdown gulir (dari database master barang + preset Telkom)
  const availableItems = useMemo(() => {
    const list = [];
    const seen = new Set();

    (barang || []).forEach(b => {
      if (b.nama_barang && !seen.has(b.nama_barang.toLowerCase().trim())) {
        seen.add(b.nama_barang.toLowerCase().trim());
        list.push({
          name: b.nama_barang,
          unit: b.satuan || 'pcs',
          kategori: b.kategori || 'Material'
        });
      }
    });

    DEFAULT_PRESETS.forEach(p => {
      if (!seen.has(p.name.toLowerCase().trim())) {
        seen.add(p.name.toLowerCase().trim());
        list.push(p);
      }
    });

    return list;
  }, [barang]);

  const [selectedItemName, setSelectedItemName] = useState(DEFAULT_PRESETS[0].name);
  const [isRegisterNew, setIsRegisterNew] = useState(false);
  const [newMaterialName, setNewMaterialName] = useState('');
  const [newMaterialKategori, setNewMaterialKategori] = useState('Aksesoris');

  const [form, setForm] = useState({
    nama_barang: DEFAULT_PRESETS[0].name,
    stok: 5,
    satuan: DEFAULT_PRESETS[0].unit
  });

  // State Nomor Seri untuk perangkat ONT/Modem (Opsional)
  const snInputId = useId();
  const snHelpId = `${snInputId}-help`;
  const snInputRef = useRef(null);
  const [inputSn, setInputSn] = useState('');
  const [serialNumbers, setSerialNumbers] = useState([]);
  const serialNumbersRef = useRef(serialNumbers);
  const [isScanningCamera, setIsScanningCamera] = useState(false);
  const [lastCaptureInfo, setLastCaptureInfo] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    serialNumbersRef.current = serialNumbers;
  }, [serialNumbers]);

  // Deteksi barang kategori ONT atau Modem
  const isOntItem = form.nama_barang.toLowerCase().includes('ont') ||
                    form.nama_barang.toLowerCase().includes('modem');

  // Handle perubahan pada dropdown gulir barang
  const handleDropdownChange = (e) => {
    const val = e.target.value;
    if (val === '__REGISTER_NEW__') {
      setIsRegisterNew(true);
      setSelectedItemName('__REGISTER_NEW__');
      setForm(prev => ({ ...prev, nama_barang: newMaterialName, satuan: 'pcs' }));
      serialNumbersRef.current = [];
      setSerialNumbers([]);
      setIsScanningCamera(false);
      setLastCaptureInfo(null);
    } else {
      setIsRegisterNew(false);
      setSelectedItemName(val);
      const matched = availableItems.find(item => item.name === val);
      const nextIsOnt = val.toLowerCase().includes('ont') || val.toLowerCase().includes('modem');
      setForm({
        nama_barang: val,
        stok: nextIsOnt ? (serialNumbers.length > 0 ? serialNumbers.length : 5) : 10,
        satuan: matched ? matched.unit : 'pcs'
      });
      if (!nextIsOnt) {
        serialNumbersRef.current = [];
        setSerialNumbers([]);
        setIsScanningCamera(false);
        setLastCaptureInfo(null);
      }
    }
  };

  // Helper terpusat untuk menambah & mendeduplikasi SN (dari kamera, input manual, maupun USB Barcode Scanner)
  const registerSerialNumbers = useCallback((rawValue, source = 'manual') => {
    const rawStr = String(rawValue || '').trim();
    if (!rawStr) return;

    const parsed = rawStr
      .split(/[\n,;\s]+/)
      .map(s => s.trim().toUpperCase())
      .filter(Boolean);

    const uniqueInput = Array.from(new Set(parsed));
    if (uniqueInput.length === 0) return;

    const currentList = serialNumbersRef.current || [];
    const uniqueNew = uniqueInput.filter(s => !currentList.includes(s));

    if (uniqueNew.length > 0) {
      const updated = [...currentList, ...uniqueNew];
      serialNumbersRef.current = updated;
      setSerialNumbers(updated);
      setForm(prev => ({ ...prev, stok: updated.length }));

      if (source === 'camera') {
        playScanBeep();
        setLastCaptureInfo({ sn: uniqueNew[0], status: 'added', timestamp: Date.now() });
        showToast(`SN ${uniqueNew[0]} berhasil di-scan! (${updated.length} unit)`, 'success');
      } else {
        setInputSn('');
        const skippedCount = uniqueInput.length - uniqueNew.length;
        showToast(
          skippedCount > 0
            ? `${uniqueNew.length} Serial Number dicatat (${skippedCount} duplikat diabaikan).`
            : `${uniqueNew.length} Serial Number Barcode berhasil dicatat!`,
          'success'
        );
      }
    } else {
      const dupSn = uniqueInput[0];
      if (source === 'camera') {
        setLastCaptureInfo({ sn: dupSn, status: 'duplicate', timestamp: Date.now() });
        showToast(`SN ${dupSn} sudah terdaftar dalam daftar!`, 'warning');
      } else {
        showToast(`Nomor seri ${dupSn} sudah terdaftar dalam daftar!`, 'warning');
        if (snInputRef.current && typeof snInputRef.current.select === 'function') {
          snInputRef.current.select();
        }
      }
    }
  }, [showToast]);

  // Tambah SN manual / USB Barcode Scanner fisik
  const handleAddManualSn = useCallback(() => {
    registerSerialNumbers(inputSn, 'manual');
  }, [inputSn, registerSerialNumbers]);

  // Tangkap hasil scan dari kamera Html5Qrcode
  const handleCameraScanSuccess = useCallback((decodedText) => {
    registerSerialNumbers(decodedText, 'camera');
  }, [registerSerialNumbers]);

  const handleRemoveSn = (indexToRemove) => {
    const updated = serialNumbers.filter((_, idx) => idx !== indexToRemove);
    serialNumbersRef.current = updated;
    setSerialNumbers(updated);
    setForm(prev => ({ ...prev, stok: Math.max(1, updated.length) }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isSubmitting) return;

    const finalNama = isRegisterNew ? newMaterialName.trim() : form.nama_barang.trim();
    if (!finalNama) {
      showToast('Harap pilih atau ketik nama material!', 'error');
      return;
    }

    try {
      setIsSubmitting(true);
      const stokCount = isOntItem && serialNumbers.length > 0 ? serialNumbers.length : parseInt(form.stok, 10);
      const newItem = {
        nama_barang: finalNama,
        stok: stokCount,
        satuan: form.satuan || 'pcs',
        kategori: isRegisterNew ? newMaterialKategori : 'Logistik Sentral'
      };

      // 1. Simpan ke database via addBarang AppContext
      await addBarang(newItem);

      // 2. Jika item ONT dan ada serial numbers, simpan ke database serial
      if (isOntItem && serialNumbers.length > 0) {
        try {
          await api.post('/barang/seri', {
            model: finalNama,
            serial_numbers: serialNumbers
          });
        } catch (err) {
          console.warn('[InputBarang] Backend seri notice:', err.message);
        }

        const existingSnStorage = JSON.parse(localStorage.getItem('sto_ont_serials') || '[]');
        const now = new Date().toLocaleString('id-ID');
        const newEntries = serialNumbers.map((sn, idx) => ({
          id: Date.now() + idx,
          sn,
          model: finalNama,
          status: 'Di Gudang',
          lokasi: 'Rak Logistik Sentral STO Payakumbuh',
          tugas_id: null,
          waktu: now
        }));
        localStorage.setItem('sto_ont_serials', JSON.stringify([...newEntries, ...existingSnStorage]));
        if (typeof addOntSerials === 'function') {
          addOntSerials(newEntries);
        }
      }

      showToast(`Material "${finalNama}" (+${stokCount} ${form.satuan}) berhasil disimpan!`, 'success');

      // Reset form ke pilihan default yang sudah tersimpan
      setSelectedItemName(finalNama);
      setIsRegisterNew(false);
      setNewMaterialName('');
      setForm({
        nama_barang: finalNama,
        stok: 5,
        satuan: form.satuan
      });
      serialNumbersRef.current = [];
      setSerialNumbers([]);
      setInputSn('');
      setIsScanningCamera(false);
      setLastCaptureInfo(null);
    } catch (err) {
      console.error('[InputBarangGudang] submit error:', err);
      showToast('Gagal menyimpan material: ' + (err.message || 'Terjadi kesalahan'), 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Form Card */}
      <div className={`p-4 sm:p-6 lg:p-7 rounded-3xl border ${isDark ? 'bg-slate-900/80 border-slate-800' : 'bg-white border-slate-200 shadow-sm'} transition-colors`}>
        <form onSubmit={handleSubmit} className="space-y-5 text-xs">
          
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            
            {/* Dropdown Gulir Saran Nama Material */}
            <div className="space-y-2">
              <label className={`block font-bold mb-1 ${isDark ? 'text-slate-300' : 'text-slate-700'} flex items-center justify-between`}>
                <span>Pilih Material FTTH *</span>
                <span className="text-[10px] font-mono text-emerald-400">Total: {availableItems.length} Material</span>
              </label>

              <select
                value={selectedItemName}
                onChange={handleDropdownChange}
                className={`w-full p-3 rounded-2xl border ${isDark ? 'bg-slate-950 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'} focus:outline-none focus:border-emerald-500 font-bold cursor-pointer text-xs`}
              >
                <optgroup label="📦 Katalog Material Gudang STO:">
                  {availableItems.map(item => (
                    <option key={item.name} value={item.name}>
                      {item.name} ({item.unit})
                    </option>
                  ))}
                </optgroup>
                <option value="__REGISTER_NEW__">
                  ➕ Daftarkan / Registrasi Material Baru Lainnya...
                </option>
              </select>

              {/* Info akumulasi otomatis jika memilih material yang sudah ada */}
              {!isRegisterNew && (
                <div className="flex items-center gap-1.5 text-[10px] text-emerald-500 font-semibold mt-1.5 px-2 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/20">
                  <PackageCheck className="w-3.5 h-3.5 shrink-0 text-emerald-400" />
                  <span>Item sudah ada di katalog master — jumlah masuk otomatis diakumulasikan ke stok yang ada tanpa membuat baris ganda.</span>
                </div>
              )}

              {/* Form Input Baru jika memilih registrasi material baru */}
              {isRegisterNew && (
                <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 space-y-2.5 animate-in fade-in">
                  <div className="text-[11px] font-extrabold text-emerald-400 flex items-center gap-1.5">
                    <PlusCircle className="w-3.5 h-3.5" />
                    <span>Registrasi Nama Material Baru:</span>
                  </div>
                  <input
                    type="text"
                    required
                    placeholder="Ketik nama lengkap material baru..."
                    value={newMaterialName}
                    onChange={e => {
                      const val = e.target.value;
                      setNewMaterialName(val);
                      setForm(prev => ({ ...prev, nama_barang: val }));
                      const lower = val.toLowerCase();
                      if (!lower.includes('ont') && !lower.includes('modem') && isScanningCamera) {
                        setIsScanningCamera(false);
                      }
                    }}
                    className={`w-full p-2.5 rounded-xl border text-xs font-semibold ${isDark ? 'bg-slate-950 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900'} focus:outline-none focus:border-emerald-500`}
                  />
                  <div className="flex items-center gap-2">
                    <label className="text-[10px] text-slate-400">Kategori:</label>
                    <select
                      value={newMaterialKategori}
                      onChange={e => setNewMaterialKategori(e.target.value)}
                      className={`p-1.5 rounded-lg border text-xs font-semibold ${isDark ? 'bg-slate-950 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900'}`}
                    >
                      <option value="Perangkat Aktif">Perangkat Aktif (Modem/ONT)</option>
                      <option value="Kabel & Serat Optik">Kabel & Serat Optik</option>
                      <option value="Perangkat Pasif">Perangkat Pasif (Roset/Splitter)</option>
                      <option value="Aksesoris">Aksesoris / Consumables</option>
                    </select>
                  </div>
                </div>
              )}
            </div>

            {/* Satuan Ukuran */}
            <div>
              <label className={`block font-bold mb-1 ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                Satuan Ukuran *
              </label>
              <select
                value={form.satuan}
                onChange={e => setForm({ ...form, satuan: e.target.value })}
                className={`w-full p-3 rounded-2xl border ${isDark ? 'bg-slate-950 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'} focus:outline-none focus:border-emerald-500 cursor-pointer font-bold text-xs`}
              >
                <option value="unit">Unit</option>
                <option value="pcs">Pcs</option>
                <option value="roll">Roll</option>
                <option value="meter">Meter</option>
              </select>
            </div>
          </div>

          {/* OPSI SCAN BARCODE SERIAL NUMBER (OPSIONAL KHUSUS MODEM/ONT) */}
          {isOntItem && (
            <div className={`p-4 sm:p-5 rounded-2xl border ${isDark ? 'bg-purple-950/20 border-purple-500/30' : 'bg-purple-50/70 border-purple-200'} space-y-3.5 animate-in fade-in`}>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-purple-500/20">
                <div className="flex items-start sm:items-center gap-2.5 min-w-0">
                  <span className="p-1.5 rounded-lg bg-purple-500/20 text-purple-400 border border-purple-500/30 shrink-0 mt-0.5 sm:mt-0">
                    <Barcode className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h4 className="font-extrabold text-xs text-purple-400">
                        Serial Number (SN Barcode) Modem ONT
                      </h4>
                      <span className="px-2 py-0.5 rounded-full text-[10px] bg-purple-500/20 text-purple-300 font-mono">
                        Opsional
                      </span>
                    </div>
                    <p className={`text-[11px] ${isDark ? 'text-slate-400' : 'text-slate-600'} mt-0.5`}>
                      Scan barcode dus modem atau masukkan jumlah stok langsung.
                    </p>
                  </div>
                </div>

                {/* Tombol Scan Kamera */}
                <div className="w-full sm:w-auto shrink-0">
                  <button
                    type="button"
                    aria-expanded={isScanningCamera}
                    onClick={() => setIsScanningCamera(prev => !prev)}
                    className={`w-full sm:w-auto px-3 py-2 rounded-xl border text-[11px] font-bold flex items-center justify-center gap-1.5 transition cursor-pointer active:scale-95 ${
                      isScanningCamera
                        ? 'bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border-rose-500/40'
                        : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
                    }`}
                  >
                    <Camera className={`w-3.5 h-3.5 shrink-0 ${isScanningCamera ? 'text-rose-400' : 'text-purple-400'}`} />
                    <span>{isScanningCamera ? 'Tutup Kamera' : 'Scan Kamera'}</span>
                  </button>
                </div>
              </div>

              {/* Real Camera Barcode & QR Scanner (Html5Qrcode) */}
              {isScanningCamera && (
                <BarcodeScannerCamera
                  onScanSuccess={handleCameraScanSuccess}
                  onClose={() => setIsScanningCamera(false)}
                  lastCaptureInfo={lastCaptureInfo}
                />
              )}

              {/* Input Manual & USB Barcode Scanner */}
              <div className="space-y-1.5">
                <label
                  htmlFor={snInputId}
                  className={`block text-[11px] font-bold ${isDark ? 'text-slate-300' : 'text-slate-700'}`}
                >
                  Input Manual SN / USB Barcode Scanner
                </label>
                <div className="flex flex-col md:flex-row gap-2 w-full">
                  <input
                    id={snInputId}
                    ref={snInputRef}
                    name="serialNumberInput"
                    type="text"
                    placeholder="Scan dengan USB Gun atau ketik SN (pisah spasi / koma, lalu tekan Enter)..."
                    value={inputSn}
                    onChange={e => setInputSn(e.target.value)}
                    onPaste={e => {
                      const pasted = e.clipboardData?.getData('text');
                      if (pasted && /[\r\n]/.test(pasted)) {
                        e.preventDefault();
                        const normalizedPaste = pasted.replace(/[\r\n]+/g, ' ').trim();
                        setInputSn(prev => (prev ? `${prev} ${normalizedPaste}` : normalizedPaste));
                      }
                    }}
                    onKeyDown={e => {
                      if (e.key === 'Enter' && !e.nativeEvent?.isComposing) {
                        e.preventDefault();
                        handleAddManualSn();
                      }
                    }}
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="characters"
                    spellCheck={false}
                    enterKeyHint="done"
                    aria-describedby={snHelpId}
                    className={`w-full md:flex-1 p-2.5 rounded-xl border font-mono text-xs uppercase ${isDark ? 'bg-slate-950 border-purple-500/40 text-white placeholder-slate-500' : 'bg-white border-purple-300 text-slate-900 placeholder-slate-400'}`}
                  />
                  <button
                    type="button"
                    onClick={handleAddManualSn}
                    className="w-full md:w-auto px-5 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs transition cursor-pointer shrink-0 text-center active:scale-95"
                  >
                    Tambah SN
                  </button>
                </div>
                <p id={snHelpId} className={`text-[10px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                  Tekan Enter untuk langsung mencatat SN (kompatibel dengan USB Barcode Gun), atau tempel beberapa SN dipisahkan spasi, koma, maupun baris baru.
                </p>
              </div>

              {/* List of SN registered */}
              {serialNumbers.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold text-purple-400">{serialNumbers.length} Serial Number Terdata:</span>
                    <button
                      type="button"
                      onClick={() => {
                        serialNumbersRef.current = [];
                        setSerialNumbers([]);
                        setLastCaptureInfo(null);
                        setForm(prev => ({ ...prev, stok: 1 }));
                      }}
                      className="text-rose-400 hover:underline cursor-pointer font-bold text-[10px]"
                    >
                      Hapus Semua
                    </button>
                  </div>

                  <div className={`p-2.5 rounded-xl border max-h-32 overflow-y-auto flex flex-wrap gap-1.5 ${isDark ? 'bg-slate-950/80 border-slate-800' : 'bg-white border-slate-200'}`}>
                    {serialNumbers.map((sn, idx) => (
                      <span
                        key={sn}
                        className="px-2 py-0.5 rounded-lg bg-purple-500/15 border border-purple-500/30 text-purple-300 font-mono text-[10px] font-bold flex items-center gap-1"
                      >
                        <Barcode className="w-3 h-3 text-purple-400" />
                        <span>{sn}</span>
                        <button
                          type="button"
                          aria-label={`Hapus SN ${sn}`}
                          onClick={() => handleRemoveSn(idx)}
                          className="text-slate-400 hover:text-rose-400 ml-1 p-0.5 rounded hover:bg-rose-500/20 cursor-pointer inline-flex items-center justify-center"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Jumlah Stok & Tombol Simpan */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
            <div>
              <label className={`block font-bold mb-1 ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                Jumlah Stok Masuk Fisik *
              </label>
              <input
                type="number"
                min="1"
                required
                value={serialNumbers.length > 0 ? serialNumbers.length : form.stok}
                onChange={e => setForm({ ...form, stok: Math.max(1, parseInt(e.target.value, 10) || 1) })}
                className={`w-full p-3 rounded-2xl border ${isDark ? 'bg-slate-950 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'} focus:outline-none focus:border-emerald-500 font-bold text-xs`}
              />
              {isOntItem && serialNumbers.length > 0 && (
                <p className="text-[10px] text-purple-400 mt-1 font-semibold">
                  Kuantitas disesuaikan dengan {serialNumbers.length} Serial Number terdata.
                </p>
              )}
            </div>

            <div className="flex items-end">
              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full py-3.5 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-black text-xs shadow-lg shadow-emerald-950 transition active:scale-98 flex items-center justify-center gap-2 cursor-pointer"
              >
                <PackageCheck className="w-4 h-4" />
                <span>{isSubmitting ? 'Menyimpan...' : 'Simpan Penerimaan Material'}</span>
              </button>
            </div>
          </div>

        </form>
      </div>
    </div>
  );
}
