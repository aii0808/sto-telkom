/**
 * ============================================================================
 * STATE MANAGEMENT & DATA SYNC (sto-frontend/src/context/AppContext.jsx)
 * ============================================================================
 * Standar Operasional Prosedur (Alur Kerja Lengkap 6 SOP Telkom Akses STO):
 * 
 * 1. SOP 1 (Pimpinan):
 *    Pimpinan membuat tiket penugasan (Pasang Baru IndiHome / Perbaikan Gangguan).
 *    Tiket disiarkan secara terbuka (Broadcast Open Pool) ke seluruh teknisi lapangan.
 * 
 * 2. SOP 1.5 (Teknisi):
 *    Teknisi melihat daftar siaran terbuka dan mengambil (Klaim) tiket pekerjaan.
 * 
 * 3. SOP 2 (Teknisi):
 *    Teknisi mengajukan permohonan material ke gudang (Dropcore, ONT Modem, Roset, dll).
 * 
 * 4. SOP 3 (Pimpinan):
 *    Pimpinan meninjau dan memberikan persetujuan (Approval) terhadap permohonan barang.
 * 
 * 5. SOP 4 (Gudang):
 *    Petugas gudang merilis barang fisik ke teknisi. Stok gudang otomatis terpotong
 *    dan tersinkronisasi ke database Supabase Cloud.
 * 
 * 6. SOP 5 (Teknisi & WebGIS):
 *    Teknisi bergerak menuju lokasi pelanggan di Payakumbuh. Sensor GPS menyiarkan
 *    koordinat realtime ke peta WebGIS yang dipantau Pimpinan di Command Center.
 * 
 * 7. SOP 6 (Closing Pekerjaan & Rekonsiliasi Material):
 *    Teknisi menyelesaikan instalasi: mengukur redaman optik (OPM dBm), menginput
 *    Serial Number (SN Barcode ONT), dan merekonsiliasi pemakaian material.
 *    Material resmi berstatus "TERPASANG DI PELANGGAN (CONSUMED)", sisa kabel diretur,
 *    dan Dokumen Digital BASTP resmi diterbitkan.
 * ============================================================================
 */

import React, { createContext, useContext, useState, useEffect, useCallback, useRef, useMemo } from 'react';
import supabase, { isSupabaseConfigured } from '../api/supabaseClient';
import api from '../api/axiosInstance';
import { playNotificationChime } from '../utils/soundHelper';
import { parseTaskDetails } from '../utils/taskFormatter';
import {
  sendTelegramAlert,
  buildNewTicketTelegramMessage,
  escTelegramHtml,
  truncateTelegramMessage,
  formatTelegramPhoneLinks,
  formatTelegramMapsUrl,
  TELEGRAM_SEPARATOR
} from '../utils/telegramHelper';
import {
  initialUsers,
  initialBarang,
  initialTugas,
  initialPermohonan,
  initialDetailPermohonan,
  initialOdp,
  STO_COORDINATES
} from '../data/seedData';

const extractServerErrorMessage = (apiErr, fallbackMsg = 'Terjadi kesalahan pada server.') =>
  apiErr?.response?.data?.message ||
  apiErr?.response?.data?.error ||
  apiErr?.message ||
  fallbackMsg;

const handleApiMutationError = (apiErr, showToast, fallbackMsg, contextLabel) => {
  if (apiErr?.response) {
    const serverMsg = extractServerErrorMessage(apiErr, fallbackMsg);
    showToast?.(serverMsg, 'error');
    throw new Error(serverMsg);
  }
  console.warn(`[${contextLabel}] Backend offline/unreachable (!err.response), beralih ke fallback:`, apiErr?.message);
};

const TUGAS_VALID_COLUMNS = new Set([
  'pimpinan_id',
  'teknisi_id',
  'jenis_kerja',
  'lokasi',
  'status',
  'foto_bukti',
  'odp_id',
  'telegram_message_id',
  'broadcast_status',
  'foto_sn',
  'foto_opm',
  'foto_rumah',
  'foto_sisa',
  'sn_ont',
  'redaman_dbm',
  'port_odp',
  'catatan_selesai',
  'waktu_selesai'
]);

const AppContext = createContext();

const SEED_USER_EMAILS = new Set(
  initialUsers.map(u => String(u.email || '').toLowerCase().trim()).filter(Boolean)
);

const dedupeUsersById = (list = [], { excludeSeedEmails = false } = {}) => {
  const userMap = new Map();
  const seenEmails = new Set();

  (Array.isArray(list) ? list : []).forEach((u) => {
    if (!u || u.id === undefined || u.id === null) return;
    const idKey = String(u.id);
    const emailKey = String(u.email || '').toLowerCase().trim();

    if (excludeSeedEmails && emailKey && SEED_USER_EMAILS.has(emailKey)) return;
    if (userMap.has(idKey)) return;
    if (emailKey && seenEmails.has(emailKey)) return;

    userMap.set(idKey, u);
    if (emailKey) seenEmails.add(emailKey);
  });

  return Array.from(userMap.values());
};

const normalizePermohonan = (p) => {
  if (!p) return p;
  const normalizedIds = Array.isArray(p.tugas_ids) && p.tugas_ids.length > 0
    ? p.tugas_ids.map(Number).filter(n => !isNaN(n) && n > 0)
    : (p.tugas_id ? [Number(p.tugas_id)] : []);
  return {
    ...p,
    tugas_ids: normalizedIds,
    catatan_teknisi: p.catatan_teknisi || null,
    catatan_pimpinan: p.catatan_pimpinan || null
  };
};

const formatClosingTimestamp = (rawValue) => {
  if (!rawValue) return null;
  const str = String(rawValue).trim();
  if (/^\d{4}-\d{2}-\d{2}\s\d{2}:\d{2}$/.test(str)) return str;
  const d = new Date(str);
  if (Number.isNaN(d.getTime())) return str;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const uploadDataUrlToSupabaseBucket = async (inputStr, storagePath) => {
  if (!inputStr || typeof inputStr !== 'string') return null;
  const trimmed = inputStr.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;

  const match = trimmed.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s);
  if (!match) return trimmed;

  try {
    const mimeType = match[1].toLowerCase();
    const extMap = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
    const ext = extMap[mimeType] || 'jpg';
    const finalPath = storagePath.replace(/\.[a-z0-9]+$/i, `.${ext}`);

    const byteChars = atob(match[2]);
    const byteArray = new Uint8Array(byteChars.length);
    for (let i = 0; i < byteChars.length; i += 1) {
      byteArray[i] = byteChars.charCodeAt(i);
    }
    const blob = new Blob([byteArray], { type: mimeType });

    const { error: uploadErr } = await supabase.storage
      .from('bukti-foto')
      .upload(finalPath, blob, { contentType: mimeType, upsert: true });

    if (uploadErr) {
      console.warn(`[Storage Fallback] Gagal upload ${finalPath}:`, uploadErr.message);
      return trimmed;
    }

    const { data: pubData } = supabase.storage.from('bukti-foto').getPublicUrl(finalPath);
    return pubData?.publicUrl || trimmed;
  } catch (err) {
    console.warn('[Storage Fallback] Exception upload foto:', err.message);
    return trimmed;
  }
};

const readSessionUser = () => {
  try {
    if (typeof window === 'undefined') return null;
    const saved = sessionStorage.getItem('sto_active_user');
    if (saved && saved !== 'null' && saved !== 'undefined') {
      const parsed = JSON.parse(saved);
      return parsed && parsed.id && parsed.role ? parsed : null;
    }
  } catch { /* ignore */ }
  return null;
};

export function AppProvider({ children }) {
  const stoChannelRef = useRef(null);
  const tabInstanceIdRef = useRef(`tab_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  const fetchSeqRef = useRef(0);
  const lastTugasMutationAtRef = useRef(0);
  const lastPermohonanMutationAtRef = useRef(0);

  // Helper pengiriman sinyal broadcast peer-to-peer WebSocket via Supabase Realtime
  const broadcastLiveSignal = useCallback((event, payload) => {
    try {
      playNotificationChime();
      if (stoChannelRef.current) {
        stoChannelRef.current.send({
          type: 'broadcast',
          event,
          payload
        });
      }
    } catch (err) {
      console.warn('[Realtime Broadcast] Gagal broadcast sinyal:', err);
    }
  }, []);
  // 1. Connectivity & Sync Status
  const [isOnline, setIsOnline] = useState(() => typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [syncStatus, setSyncStatus] = useState('syncing'); // 'synced' | 'local' | 'syncing' | 'offline'
  const [lastSyncedAt, setLastSyncedAt] = useState(() => localStorage.getItem('sto_lastSyncedAt') || null);

  // 2. Current Active User (Session - terisolasi per tab melalui sessionStorage)
  const [currentUser, setCurrentUser] = useState(() => readSessionUser());
  const currentUserRef = useRef(currentUser);
  currentUserRef.current = currentUser;

  // 3. Database Tables
  const [users, setUsers] = useState(() => {
    const saved = localStorage.getItem('sto_users');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return dedupeUsersById(parsed);
        }
      } catch {}
    }
    return isSupabaseConfigured() ? [] : dedupeUsersById(initialUsers);
  });

  const [barang, setBarang] = useState(() => {
    const saved = localStorage.getItem('sto_barang');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      } catch {}
    }
    return isSupabaseConfigured() ? [] : initialBarang;
  });

  const [tugas, setTugas] = useState(() => {
    // Jika Supabase terhubung, inisialisasi awal ke array kosong agar realtime dari Supabase dan tidak memunculkan data tiket yang telah dihapus
    if (isSupabaseConfigured()) {
      return [];
    }
    const saved = localStorage.getItem('sto_tugas');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      } catch {}
    }
    return initialTugas;
  });

  const [permohonan, setPermohonan] = useState(() => {
    const saved = localStorage.getItem('sto_permohonan');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed.map(normalizePermohonan);
      } catch {}
    }
    return isSupabaseConfigured() ? [] : initialPermohonan.map(normalizePermohonan);
  });

  const [detailPermohonan, setDetailPermohonan] = useState(() => {
    const saved = localStorage.getItem('sto_detailPermohonan');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      } catch {}
    }
    return isSupabaseConfigured() ? [] : initialDetailPermohonan;
  });

  // Database Nomor Seri ONT (Audit Lifecycle Realtime)
  const [ontSerials, setOntSerials] = useState(() => {
    try {
      const stored = localStorage.getItem('sto_ont_serials');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  });

  // GPS Tracking dinonaktifkan sesuai kebutuhan produksi
  const trackingGps = [];
  const setTrackingGps = () => {};
  const initialTrackingGps = [];

  const [odp, setOdp] = useState(() => {
    const saved = localStorage.getItem('sto_odp');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      } catch {}
    }
    return isSupabaseConfigured() ? [] : initialOdp;
  });

  // Bersihkan cache lama sto_pelanggan dummy jika masih tersisa di browser
  const setPelanggan = useCallback(() => {}, []);

  useEffect(() => {
    try {
      localStorage.removeItem('sto_pelanggan');
    } catch {}
  }, []);

  // Saldo Sisa Material Teknisi (Mobile Stock di Kendaraan Teknisi - Realtime Otomatis Dari Sisa Pemasangan)
  const [saldoTeknisi, setSaldoTeknisi] = useState(() => {
    try {
      const saved = localStorage.getItem('sto_saldo_teknisi');
      if (saved) {
        const parsed = JSON.parse(saved);
        // Sanitasi: jika masih menyimpan sisa dummy lama (85m), reset ke 0 agar data murni otomatis
        if (parsed && (parsed.kabel_m === 85 || parsed.dummy)) {
          return { kabel_m: 0, roset: 0, fast_connector: 0, klem_segitiga: 0 };
        }
        return {
          kabel_m: Number(parsed.kabel_m) || 0,
          roset: Number(parsed.roset) || 0,
          fast_connector: Number(parsed.fast_connector) || 0,
          klem_segitiga: Number(parsed.klem_segitiga) || 0
        };
      }
      return { kabel_m: 0, roset: 0, fast_connector: 0, klem_segitiga: 0 };
    } catch {
      return { kabel_m: 0, roset: 0, fast_connector: 0, klem_segitiga: 0 };
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('sto_saldo_teknisi', JSON.stringify(saldoTeknisi));
    } catch {}
  }, [saldoTeknisi]);

  // Kode Otorisasi Korporat Registrasi Pegawai STO Payakumbuh
  const STO_CORPORATE_TOKEN = 'STO-PYK-2026';

  // State persistensi ciutkan/lebarkan sidebar (tersimpan permanen di LocalStorage)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem('sto_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed(prev => {
      const next = !prev;
      try {
        localStorage.setItem('sto_sidebar_collapsed', String(next));
      } catch {}
      return next;
    });
  }, []);

  // Current active navigation view
  // 'landing' | 'login' | 'pimpinan' | 'teknisi' | 'gudang' | 'audit'
  const [currentView, setCurrentView] = useState('pimpinan');
  const [notification, setNotification] = useState(null);

  // Show Toast / Notification
  const showToast = useCallback((message, type = 'success') => {
    setNotification({ message, type, id: Date.now() });
    if (type !== 'error') {
      playNotificationChime();
    }
    setTimeout(() => {
      setNotification(null);
    }, 4000);
  }, []);

  // Sync Session ke sessionStorage saja agar sesi antar-tab tidak saling menimpa
  useEffect(() => {
    try {
      if (currentUser) {
        sessionStorage.setItem('sto_active_user', JSON.stringify(currentUser));
      } else {
        sessionStorage.removeItem('sto_active_user');
      }
    } catch {}
  }, [currentUser]);

  useEffect(() => {
    try {
      localStorage.setItem('sto_users', JSON.stringify(users));
    } catch {}
  }, [users]);

  useEffect(() => {
    try {
      localStorage.setItem('sto_barang', JSON.stringify(barang));
    } catch {}
  }, [barang]);

  useEffect(() => {
    try {
      // Sanitasi foto base64 raksasa agar tidak memicu DOMException QuotaExceededError (URL https tetap utuh)
      const sanitizePhotoField = (val) => (val && val.length > 512 && String(val).startsWith('data:') ? '[FOTO_TERSIMPAN]' : val);
      const sanitized = tugas.map(t => ({
        ...t,
        foto_bukti: sanitizePhotoField(t.foto_bukti),
        foto_sn: sanitizePhotoField(t.foto_sn),
        foto_opm: sanitizePhotoField(t.foto_opm),
        foto_rumah: sanitizePhotoField(t.foto_rumah),
        foto_sisa: sanitizePhotoField(t.foto_sisa)
      }));
      localStorage.setItem('sto_tugas', JSON.stringify(sanitized));
    } catch (err) {
      console.warn('LocalStorage quota notice:', err);
    }
  }, [tugas]);

  useEffect(() => {
    try {
      localStorage.setItem('sto_permohonan', JSON.stringify(permohonan));
    } catch {}
  }, [permohonan]);

  useEffect(() => {
    try {
      localStorage.setItem('sto_detailPermohonan', JSON.stringify(detailPermohonan));
    } catch {}
  }, [detailPermohonan]);

  useEffect(() => {
    try {
      localStorage.removeItem('sto_trackingGps');
    } catch {}
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('sto_odp', JSON.stringify(odp));
    } catch {}
  }, [odp]);

  // Robust Fetch & Sync from Supabase with Local Fallback
  const fetchRealData = useCallback(async (isSilent = false) => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setSyncStatus('offline');
      return;
    }

    if (!isSupabaseConfigured()) {
      setSyncStatus('local');
      return;
    }

    if (!isSilent) setSyncStatus('syncing');

    const fetchSeq = ++fetchSeqRef.current;
    const fetchStartedAt = Date.now();

    try {
      const [
        resUsers,
        resBarang,
        resTugas,
        resPermohonan,
        resDetail] = await Promise.all([
        supabase.from('users').select('*').order('id', { ascending: true }),
        supabase.from('barang').select('*').order('nama_barang', { ascending: true }),
        supabase.from('tugas').select('*').order('id', { ascending: false }),
        supabase.from('permohonan').select('*').order('id', { ascending: false }),
        supabase.from('detail_permohonan').select('*')
      ]);

      if (fetchSeq !== fetchSeqRef.current) {
        return; // Hindari menimpa data jika siklus fetch lebih baru sudah dimulai
      }

      const canApplyFetchedTugas = lastTugasMutationAtRef.current <= fetchStartedAt;
      const canApplyFetchedPermohonan = lastPermohonanMutationAtRef.current <= fetchStartedAt;

      if (Array.isArray(resUsers.data) && resUsers.data.length > 0) {
        setUsers((prev) => {
          // Prioritaskan data Supabase (by ID), lalu pertahankan hanya user lokal non-seed yang tidak bentrok ID/email
          const supabaseUsers = dedupeUsersById(resUsers.data);
          const localPending = dedupeUsersById(prev, { excludeSeedEmails: true });
          return dedupeUsersById([...supabaseUsers, ...localPending]);
        });
      }

      if (Array.isArray(resBarang.data) && canApplyFetchedPermohonan) {
        // Otomatis gabungkan/deduplikasi jika ada data historis yang double di database gudang
        const deduplicatedMap = new Map();
        resBarang.data.forEach(item => {
          const key = String(item.nama_barang || '').trim().toLowerCase();
          if (!deduplicatedMap.has(key)) {
            deduplicatedMap.set(key, { ...item, stok: Number(item.stok) || 0 });
          } else {
            const existing = deduplicatedMap.get(key);
            existing.stok += (Number(item.stok) || 0);
          }
        });
        const cleanBarang = Array.from(deduplicatedMap.values());

        setBarang((prev) => {
          if (prev && prev.length === cleanBarang.length) {
            const isSame = prev.every((oldB, i) => {
              const newB = cleanBarang[i];
              return Number(oldB.id) === Number(newB.id) && Number(oldB.stok) === Number(newB.stok);
            });
            if (isSame) return prev;
          }
          return cleanBarang;
        });
        if (cleanBarang.length === 0) {
          try {
            localStorage.setItem('sto_barang', '[]');
          } catch {}
        }
      }

      // Sinkronisasi data tugas: Supabase Cloud adalah Single Source of Truth (abaikan jika sudah ada mutasi lokal/broadcast yang lebih baru)
      if (Array.isArray(resTugas.data) && canApplyFetchedTugas) {
        if (resTugas.data.length === 0) {
          // Database kosong: bersihkan state & localStorage agar tidak menampilkan tiket hantu / mock statis
          setTugas([]);
          try {
            localStorage.setItem('sto_tugas', '[]');
          } catch {}
        } else {
          let checkinMap = {};
          let doneList = [];
          try {
            checkinMap = JSON.parse(localStorage.getItem('sto_checkin_tasks') || '{}');
            doneList = JSON.parse(localStorage.getItem('sto_done_tasks') || '[]');
          } catch {}

          const mappedFetched = resTugas.data.map((t, idx) => {
            const rawStatus = String(t.status || '').toLowerCase().trim();
            const isExplicitDbDone = rawStatus === 'done' || rawStatus === 'closed' || rawStatus === 'selesai';
            // Lifecycle status aktif dari database tidak boleh tertimpa oleh local doneList
            const isExplicitDbActive = [
              'progress',
              'in_progress',
              'in-progress',
              'assigned',
              'menunggu_material',
              'material_approved',
              'pengerjaan',
              'bastp_ready',
              'menunggu',
              'open',
              'pending',
              'proses'
            ].includes(rawStatus);

            const isTaskDone = isExplicitDbDone || (!isExplicitDbActive && doneList.includes(Number(t.id)));

            const offsetLat = (((Number(t.id || idx) * 7) % 30) - 15) * 0.0012;
            const offsetLng = (((Number(t.id || idx) * 11) % 30) - 15) * 0.0012;

            return {
              ...t,
              status: isTaskDone ? 'Done' : (t.status || 'menunggu'),
              target_lat: t.target_lat || (STO_COORDINATES.lat + offsetLat),
              target_lng: t.target_lng || (STO_COORDINATES.lng + offsetLng),
              pelanggan_nama: t.pelanggan_nama || (t.lokasi ? t.lokasi.split('-')[0].trim() : `Pelanggan #${t.id}`),
              keterangan: t.keterangan || `Pekerjaan ${t.jenis_kerja} di ${t.lokasi}`,
              checkin: checkinMap[Number(t.id)] || (isTaskDone ? { verified: true } : null),
              foto_bukti: t.foto_bukti || null,
              foto_sn: t.foto_sn || null,
              foto_opm: t.foto_opm || null,
              foto_rumah: t.foto_rumah || null,
              foto_sisa: t.foto_sisa || null,
              bastp: null,
              sn_ont: t.sn_ont || null,
              redaman_dbm: (t.redaman_dbm !== null && t.redaman_dbm !== undefined) ? String(t.redaman_dbm) : null,
              port_odp: t.port_odp || null,
              catatan_selesai: t.catatan_selesai || null,
              waktu_selesai: formatClosingTimestamp(t.waktu_selesai),
              material_status: t.material_status || null
            };
          });

          // Optimasi Memori: Cek apakah data tugas berubah sebelum mengganti referensi state
          setTugas((prev) => {
            if (prev && prev.length === mappedFetched.length) {
              const isSame = prev.every((oldT, i) => {
                const newT = mappedFetched[i];
                return (
                  Number(oldT.id) === Number(newT.id) &&
                  oldT.status === newT.status &&
                  oldT.material_status === newT.material_status &&
                  oldT.teknisi_id === newT.teknisi_id &&
                  oldT.sn_ont === newT.sn_ont &&
                  oldT.foto_bukti === newT.foto_bukti &&
                  oldT.foto_sn === newT.foto_sn &&
                  oldT.foto_opm === newT.foto_opm &&
                  oldT.foto_rumah === newT.foto_rumah &&
                  oldT.foto_sisa === newT.foto_sisa &&
                  oldT.redaman_dbm === newT.redaman_dbm &&
                  oldT.port_odp === newT.port_odp &&
                  oldT.catatan_selesai === newT.catatan_selesai &&
                  oldT.waktu_selesai === newT.waktu_selesai &&
                  Boolean(oldT.checkin) === Boolean(newT.checkin)
                );
              });
              if (isSame) return prev; // Pertahankan referensi lama untuk cegah re-render massal
            }
            return mappedFetched;
          });
        }
      }

      // Sinkronisasi permohonan material (dukung kolom true-batch tugas_ids & fallback data lama)
      if (Array.isArray(resPermohonan.data) && canApplyFetchedPermohonan) {
        const mappedPermohonan = resPermohonan.data.map(normalizePermohonan);
        setPermohonan((prev) => {
          if (prev && prev.length === mappedPermohonan.length) {
            const isSame = prev.every((oldP, i) => {
              const newP = mappedPermohonan[i];
              return (
                Number(oldP.id) === Number(newP.id) &&
                oldP.status === newP.status &&
                oldP.catatan_teknisi === newP.catatan_teknisi &&
                oldP.catatan_pimpinan === newP.catatan_pimpinan &&
                JSON.stringify(oldP.tugas_ids || []) === JSON.stringify(newP.tugas_ids || [])
              );
            });
            if (isSame) return prev;
          }
          return mappedPermohonan;
        });
        if (mappedPermohonan.length === 0) {
          try {
            localStorage.setItem('sto_permohonan', '[]');
          } catch {}
        }
      }

      // Sinkronisasi detail permohonan
      if (Array.isArray(resDetail.data) && canApplyFetchedPermohonan) {
        setDetailPermohonan(resDetail.data);
        if (resDetail.data.length === 0) {
          try {
            localStorage.setItem('sto_detailPermohonan', '[]');
          } catch {}
        }
      }
      // GPS data query removed

      // 7. Ambil data titik ODP Jaringan Fiber Optic
      try {
        const { data: resOdpData, error: odpErr } = await supabase.from('odp').select('*').order('id', { ascending: true });
        if (fetchSeq !== fetchSeqRef.current) {
          return;
        }
        if (!odpErr && Array.isArray(resOdpData)) {
          const mapped = resOdpData.map(o => ({
            ...o,
            alamat: o.alamat || o.nama_lokasi || 'Koto Nan IV Payakumbuh',
            nama_lokasi: o.alamat || o.nama_lokasi || 'Koto Nan IV Payakumbuh'
          }));
          setOdp(mapped);
          if (mapped.length === 0) {
            try {
              localStorage.setItem('sto_odp', '[]');
            } catch {}
          }
        } else {
          // Coba dari backend Express API
          const apiOdp = await api.get('/odp');
          if (apiOdp.data?.data && Array.isArray(apiOdp.data.data)) {
            setOdp(apiOdp.data.data);
          }
        }
      } catch {
        // Tetap gunakan state lokal odp
      }

      // 8. Hapus cache pelanggan dummy lama (state pelanggan kini diturunkan 100% murni dari tabel tugas)
      try {
        localStorage.removeItem('sto_pelanggan');
      } catch {}

      const timestamp = new Date().toISOString();
      setLastSyncedAt(timestamp);
      localStorage.setItem('sto_lastSyncedAt', timestamp);
      setSyncStatus('synced');
    } catch (err) {
      console.warn('[Sync Fallback] Gagal memuat data dari Supabase, beralih ke cache lokal:', err);
      setSyncStatus('local');
    }
  }, []);

  // Network Online / Offline Detection & Automatic Re-sync
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      fetchRealData();
      showToast('Koneksi pulih. Data disinkronisasi ulang.', 'info');
    };

    const handleOffline = () => {
      setIsOnline(false);
      setSyncStatus('offline');
      showToast('Koneksi terputus. Mode cache lokal aktif.', 'warning');
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [fetchRealData, showToast]);

  // Initial Fetch & Supabase Real-Time Listener
  useEffect(() => {
    fetchRealData();

    if (!isSupabaseConfigured()) return;

    // Interval Sinkronisasi Background Otomatis (Setiap 60 Detik & Hanya Saat Tab Aktif)
    const syncInterval = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return; // Lewati polling jika tab sedang tidak aktif / diminimalkan
      }
      fetchRealData(true);
    }, 60000);

    // Saluran Real-Time Supabase WebSocket Lintas Seluruh Operasional (Broadcast & Database Sync)
    const channel = supabase
      .channel('realtime_sto_live_operations', {
        config: { broadcast: { self: true, ack: true } }
      })
      // A. Supabase Realtime WebSocket Broadcast: Milidetik Sinyal Antar Perangkat ⚡
      .on('broadcast', { event: 'tugas_baru' }, ({ payload }) => {
        if (payload && payload.id) {
          lastTugasMutationAtRef.current = Date.now();
          setTugas((prev) => [payload, ...prev.filter(t => t.id !== payload.id)]);
          const curUser = currentUserRef.current || readSessionUser();
          if (curUser?.role === 'teknisi') {
            showToast(`🚨 TIKET BARU DITERBITKAN: ${payload.jenis_kerja || 'Pekerjaan'} di ${payload.lokasi || 'Payakumbuh'}`, 'info');
          }
        }
      })
      .on('broadcast', { event: 'tugas_diklaim' }, ({ payload }) => {
        if (payload && payload.tugas_id) {
          lastTugasMutationAtRef.current = Date.now();
          setTugas((prev) => prev.map(t => Number(t.id) === Number(payload.tugas_id) ? {
            ...t,
            teknisi_id: payload.teknisi_id,
            status: 'Progress'
          } : t));
          const curUser = currentUserRef.current || readSessionUser();
          if (curUser?.role === 'pimpinan') {
            showToast(`👷 Tiket #${payload.tugas_id} telah diambil oleh ${payload.teknisi_nama || 'Teknisi'}!`, 'info');
          }
        }
      })
      .on('broadcast', { event: 'permohonan_baru' }, ({ payload }) => {
        if (payload && payload.id) {
          lastPermohonanMutationAtRef.current = Date.now();
          const normalized = normalizePermohonan(payload);
          setPermohonan((prev) => [normalized, ...prev.filter(p => Number(p.id) !== Number(normalized.id))]);

          const rawDetails = Array.isArray(payload.details) && payload.details.length > 0
            ? payload.details
            : (Array.isArray(payload.items) ? payload.items : []);
          if (rawDetails.length > 0) {
            const incomingDetails = rawDetails
              .filter(item => item && (item.barang_id || item.id))
              .map((item, idx) => ({
                id: item.id || (Date.now() + idx),
                permohonan_id: Number(payload.id),
                barang_id: Number(item.barang_id),
                jumlah_minta: Number(item.jumlah_minta) || 1
              }))
              .filter(d => !Number.isNaN(d.barang_id) && d.barang_id > 0);
            if (incomingDetails.length > 0) {
              setDetailPermohonan((prev) => [
                ...incomingDetails,
                ...prev.filter(d => Number(d.permohonan_id) !== Number(payload.id))
              ]);
            }
          }

          const linkedTaskIds = normalized.tugas_ids?.length > 0
            ? normalized.tugas_ids
            : (normalized.tugas_id ? [Number(normalized.tugas_id)] : []);
          if (linkedTaskIds.length > 0) {
            lastTugasMutationAtRef.current = Date.now();
            setTugas((prev) => prev.map(t => linkedTaskIds.includes(Number(t.id)) ? {
              ...t,
              status: (!t.status || t.status === 'menunggu' || t.status === 'Open') ? 'Progress' : t.status,
              ...((!t.teknisi_id || Number(t.teknisi_id) === 99 || Number(t.teknisi_id) === 0) && payload.teknisi_id ? { teknisi_id: payload.teknisi_id } : {})
            } : t));
          }

          const curUser = currentUserRef.current || readSessionUser();
          if (curUser?.role === 'pimpinan') {
            const tiketText = normalized.tugas_ids.length > 1
              ? `Batch ${normalized.tugas_ids.length} Tiket (${normalized.tugas_ids.map(id => `#${id}`).join(', ')})`
              : `Tiket #${normalized.tugas_id}`;
            showToast(`📦 PERMOHONAN MATERIAL: Teknisi mengajukan barang untuk ${tiketText}. Silakan periksa!`, 'warning');
          }
        }
      })
      .on('broadcast', { event: 'permohonan_approved' }, ({ payload }) => {
        if (payload && payload.id) {
          lastPermohonanMutationAtRef.current = Date.now();
          setPermohonan((prev) => prev.map(p => Number(p.id) === Number(payload.id) ? { ...p, status: 'Approved' } : p));
          const curUser = currentUserRef.current || readSessionUser();
          if (curUser?.role === 'gudang') {
            showToast(`✅ Permohonan #${payload.id} disetujui Pimpinan! Siap diserahkan ke teknisi.`, 'success');
          } else if (curUser?.role === 'teknisi') {
            showToast(`✅ Permohonan material disetujui Pimpinan! Silakan ambil barang ke Gudang STO.`, 'success');
          }
        }
      })
      .on('broadcast', { event: 'permohonan_rejected' }, ({ payload }) => {
        if (payload && payload.id) {
          lastPermohonanMutationAtRef.current = Date.now();
          setPermohonan((prev) => prev.map(p => Number(p.id) === Number(payload.id) ? {
            ...p,
            status: 'Rejected',
            catatan_pimpinan: payload.catatan_pimpinan
          } : p));
          const curUser = currentUserRef.current || readSessionUser();
          if (curUser?.role === 'teknisi' && (!payload.teknisi_id || Number(curUser.id) === Number(payload.teknisi_id))) {
            showToast(`⚠️ Permohonan #${payload.id} DITOLAK Pimpinan: "${payload.catatan_pimpinan || 'Coba periksa lagi material'}". Silakan ajukan ulang!`, 'error');
            playNotificationChime();
          }
        }
      })
      .on('broadcast', { event: 'barang_tambah' }, ({ payload }) => {
        if (payload && payload.id) {
          setBarang(prev => [payload, ...prev.filter(b => Number(b.id) !== Number(payload.id))]);
        }
      })
      .on('broadcast', { event: 'barang_update' }, ({ payload }) => {
        if (payload && payload.id) {
          setBarang(prev => prev.map(b => Number(b.id) === Number(payload.id) ? { ...b, ...payload } : b));
        }
      })
      .on('broadcast', { event: 'barang_hapus' }, ({ payload }) => {
        if (payload && payload.id) {
          setBarang(prev => prev.filter(b => Number(b.id) !== Number(payload.id)));
          if (payload.nama_barang) {
            setOntSerials(prev => {
              const next = prev.filter(s => s.model?.toLowerCase() !== payload.nama_barang?.toLowerCase());
              try { localStorage.setItem('sto_ont_serials', JSON.stringify(next)); } catch {}
              return next;
            });
          }
        }
      })
      .on('broadcast', { event: 'ont_serials_sync' }, ({ payload }) => {
        if (Array.isArray(payload)) {
          setOntSerials(prev => {
            const next = [...payload, ...prev.filter(p => !payload.some(n => n.sn === p.sn))];
            try { localStorage.setItem('sto_ont_serials', JSON.stringify(next)); } catch {}
            return next;
          });
        }
      })
      .on('broadcast', { event: 'ont_serial_deleted' }, ({ payload }) => {
        if (payload && payload.sn) {
          setOntSerials(prev => {
            const next = prev.filter(s => s.sn !== payload.sn);
            try { localStorage.setItem('sto_ont_serials', JSON.stringify(next)); } catch {}
            return next;
          });
        }
      })
      .on('broadcast', { event: 'material_released' }, ({ payload }) => {
        if (payload && payload.id) {
          lastPermohonanMutationAtRef.current = Date.now();
          lastTugasMutationAtRef.current = Date.now();
          setPermohonan((prev) => prev.map(p => Number(p.id) === Number(payload.id) ? normalizePermohonan({
            ...p,
            status: 'Released',
            ...(payload.waktu_rilis ? { waktu_rilis: payload.waktu_rilis } : {}),
            ...(payload.sn_allocations ? { sn_allocations: payload.sn_allocations } : {})
          }) : p));

          if (payload.sender_id !== tabInstanceIdRef.current && Array.isArray(payload.released_items) && payload.released_items.length > 0) {
            setBarang((prev) => prev.map(b => {
              const matched = payload.released_items.find(item => Number(item.barang_id) === Number(b.id));
              if (matched) {
                return { ...b, stok: Math.max(0, Number(b.stok) - Number(matched.jumlah_minta)) };
              }
              return b;
            }));
          }

          const releasedTaskIds = Array.isArray(payload.tugas_ids) && payload.tugas_ids.length > 0
            ? payload.tugas_ids.map(Number)
            : (payload.tugas_id ? [Number(payload.tugas_id)] : []);
          if (releasedTaskIds.length > 0) {
            setTugas((prev) => prev.map(t => {
              if (releasedTaskIds.includes(Number(t.id))) {
                const alloc = payload.sn_allocations?.[t.id];
                const assignedSn = (typeof alloc === 'object' ? alloc?.sn : alloc) || payload.sn_ont || t.sn_ont;
                const assignedModel = (typeof alloc === 'object' ? alloc?.model : null) || t.assigned_model_ont;
                return {
                  ...t,
                  material_status: 'Dalam Perjalanan',
                  status_detail: 'Material Siap Dibawa (Alokasi ONT Gudang)',
                  ...(assignedSn ? { sn_ont: assignedSn, assigned_sn_ont: assignedSn } : {}),
                  ...(assignedModel ? { assigned_model_ont: assignedModel } : {})
                };
              }
              return t;
            }));
          }

          const curUser = currentUserRef.current || readSessionUser();
          if (curUser?.role === 'teknisi') {
            showToast(`📦 Material telah diserahkan Gudang! Status: Dalam Perjalanan menuju lokasi.`, 'success');
          }
        }
      })
      .on('broadcast', { event: 'teknisi_checkin' }, ({ payload }) => {
        if (payload && payload.tugas_id) {
          lastTugasMutationAtRef.current = Date.now();
          setTugas((prev) => prev.map(t => Number(t.id) === Number(payload.tugas_id) ? {
            ...t,
            status: 'In-Progress',
            checkin: { lat: payload.lat, lng: payload.lng, time: payload.waktu, verified: true }
          } : t));
          const curUser = currentUserRef.current || readSessionUser();
          if (curUser?.role === 'pimpinan') {
            showToast(`📍 ${payload.teknisi_nama || 'Teknisi'} telah Check-In di lokasi Tiket #${payload.tugas_id}!`, 'info');
          }
        }
      })
      .on('broadcast', { event: 'tugas_selesai' }, ({ payload }) => {
        if (payload && payload.tugas_id) {
          lastTugasMutationAtRef.current = Date.now();
          if (payload.odp_updated && payload.odp_updated.id) {
            setOdp((prev) => prev.map(o => Number(o.id) === Number(payload.odp_updated.id) ? payload.odp_updated : o));
          }
          setTugas((prev) => prev.map(t => Number(t.id) === Number(payload.tugas_id) ? {
            ...t,
            status: 'Done',
            ...(payload.sn_ont ? { sn_ont: payload.sn_ont } : {}),
            ...(payload.foto_bukti ? { foto_bukti: payload.foto_bukti } : {}),
            ...(payload.foto_sn ? { foto_sn: payload.foto_sn } : {}),
            ...(payload.foto_opm ? { foto_opm: payload.foto_opm } : {}),
            ...(payload.foto_rumah ? { foto_rumah: payload.foto_rumah } : {}),
            ...(payload.foto_sisa ? { foto_sisa: payload.foto_sisa } : {}),
            ...(payload.redaman_dbm !== undefined ? { redaman_dbm: String(payload.redaman_dbm) } : {}),
            ...(payload.port_odp ? { port_odp: payload.port_odp } : {}),
            ...(payload.catatan_selesai ? { catatan_selesai: payload.catatan_selesai } : {}),
            ...(payload.waktu_selesai ? { waktu_selesai: formatClosingTimestamp(payload.waktu_selesai) } : {})
          } : t));
          const curUser = currentUserRef.current || readSessionUser();
          if (curUser?.role === 'pimpinan') {
            showToast(`🎉 Tiket #${payload.tugas_id} telah selesai dikerjakan & BASTP diterbitkan!`, 'success');
          }
        }
      })
      .on('broadcast', { event: 'tugas_dihapus' }, ({ payload }) => {
        if (payload && payload.tugas_id) {
          lastTugasMutationAtRef.current = Date.now();
          lastPermohonanMutationAtRef.current = Date.now();
          const delId = Number(payload.tugas_id);
          setTugas((prev) => prev.filter(t => Number(t.id) !== delId));
          setPermohonan((prev) => prev.filter(p => Number(p.tugas_id) !== delId));
          try {
            const doneList = JSON.parse(localStorage.getItem('sto_done_tasks') || '[]');
            const nextDone = doneList.filter(dId => Number(dId) !== delId);
            localStorage.setItem('sto_done_tasks', JSON.stringify(nextDone));
          } catch {}
          const curUser = currentUserRef.current || readSessionUser();
          if (curUser?.role === 'teknisi') {
            showToast(`ℹ️ Tiket #${delId} telah dibatalkan / dihapus oleh Pimpinan STO.`, 'info');
          }
        }
      })
      // B. Database Replication Changes
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'tugas' },
        (payload) => {
          if (payload.eventType === 'INSERT') {
            const newTask = payload.new;
            setTugas((prev) => [newTask, ...prev.filter(t => Number(t.id) !== Number(newTask.id))]);
          } else if (payload.eventType === 'UPDATE') {
            const updated = payload.new;
            const rawUpdSt = String(updated.status || '').toLowerCase().trim();
            const isUpdDone = rawUpdSt === 'done' || rawUpdSt === 'closed' || rawUpdSt === 'selesai';
            setTugas((prev) => prev.map(t => Number(t.id) === Number(updated.id) ? {
              ...t,
              ...updated,
              status: isUpdDone ? 'Done' : (updated.status || t.status),
              redaman_dbm: (updated.redaman_dbm !== null && updated.redaman_dbm !== undefined) ? String(updated.redaman_dbm) : t.redaman_dbm,
              waktu_selesai: updated.waktu_selesai ? formatClosingTimestamp(updated.waktu_selesai) : t.waktu_selesai
            } : t));
          } else if (payload.eventType === 'DELETE') {
            const delId = Number(payload.old?.id);
            if (delId) {
              setTugas((prev) => prev.filter(t => Number(t.id) !== delId));
              setPermohonan((prev) => prev.filter(p => Number(p.tugas_id) !== delId));
            }
          }
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'permohonan' },
        (payload) => {
          if (payload.eventType === 'INSERT') {
            const newPerm = normalizePermohonan(payload.new);
            setPermohonan((prev) => [newPerm, ...prev.filter(p => Number(p.id) !== Number(newPerm.id))]);
          } else if (payload.eventType === 'UPDATE') {
            const updated = payload.new;
            setPermohonan((prev) => prev.map(p => Number(p.id) === Number(updated.id) ? normalizePermohonan({ ...p, ...updated }) : p));
          } else if (payload.eventType === 'DELETE') {
            const delId = Number(payload.old?.id);
            if (delId) {
              setPermohonan((prev) => prev.filter(p => Number(p.id) !== delId));
            }
          }
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'barang' },
        (payload) => {
          if (payload.eventType === 'INSERT') {
            setBarang((prev) => [...prev.filter(b => b.id !== payload.new.id), payload.new]);
          } else if (payload.eventType === 'UPDATE') {
            setBarang((prev) => prev.map(b => b.id === payload.new.id ? { ...b, ...payload.new } : b));
          } else if (payload.eventType === 'DELETE') {
            setBarang((prev) => prev.filter(b => b.id !== payload.old.id));
          }
        }
      )
      .subscribe();

    stoChannelRef.current = channel;

    return () => {
      clearInterval(syncInterval);
      supabase.removeChannel(channel);
    };
  }, [fetchRealData]);

  // Auth Operations
  const login = useCallback((email, password) => {
    const found = users.find(u => u.email.toLowerCase() === email.toLowerCase().trim());
    if (!found) {
      showToast("Email pengguna tidak ditemukan!", "error");
      return false;
    }
    if (found.password !== password) {
      showToast("Kata sandi salah!", "error");
      return false;
    }
    setCurrentUser(found);
    if (found.role === 'pimpinan') setCurrentView('pimpinan');
    else if (found.role === 'teknisi') setCurrentView('teknisi');
    else if (found.role === 'gudang') setCurrentView('gudang');
    showToast(`Selamat datang kembali, ${found.nama_lengkap}!`, "success");
    return true;
  }, [users, showToast]);

  const loginAsRole = useCallback((role) => {
    const found = users.find(u => u.role === role);
    if (found) {
      setCurrentUser(found);
      if (role === 'pimpinan') setCurrentView('pimpinan');
      else if (role === 'teknisi') setCurrentView('teknisi');
      else if (role === 'gudang') setCurrentView('gudang');
      showToast(`Beralih ke akun ${found.nama_lengkap} (${found.jabatan || found.role})`, "info");
    }
  }, [users, showToast]);

  const logout = useCallback(() => {
    sessionStorage.removeItem('sto_active_user');
    sessionStorage.removeItem('sto_splash_seen');
    sessionStorage.removeItem('sto_redirect_after_login');
    sessionStorage.removeItem('sto_active_tab_pimpinan');
    sessionStorage.removeItem('sto_active_tab_teknisi');
    sessionStorage.removeItem('sto_active_tab_gudang');
    setCurrentUser(null);
    setCurrentView('landing');
    showToast("Anda telah keluar dari sistem.", "info");
  }, [showToast]);

  // SOP 1: Pimpinan membuat tiket tugas (Backend-First Single Source of Truth; Supabase & Telegram frontend hanya fallback offline)
  const createTugas = useCallback(async (taskData) => {
    const newId = tugas.length > 0 ? Math.max(...tugas.map(t => Number(t.id) || 0)) + 1 : 101;
    const now = new Date();
    const formattedDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    const offsetLat = (Math.random() - 0.5) * 0.02;
    const offsetLng = (Math.random() - 0.5) * 0.02;
    const target_lat = taskData.target_lat || (STO_COORDINATES.lat + offsetLat);
    const target_lng = taskData.target_lng || (STO_COORDINATES.lng + offsetLng);

    const fullLokasi = taskData.pelanggan_nama
      ? `${taskData.pelanggan_nama}${taskData.pelanggan_telp ? ' (' + taskData.pelanggan_telp + ')' : ''} - ${taskData.lokasi}${taskData.keterangan ? ' [' + taskData.keterangan + ']' : ''}`
      : taskData.lokasi;

    // Pastikan teknisi_id tidak null (menggunakan id 99 = Siaga Pool Terbuka jika tidak ditugaskan khusus)
    const assignedTeknisiId = taskData.teknisi_id && Number(taskData.teknisi_id) !== 0 ? Number(taskData.teknisi_id) : 99;
    const validPimpinanId = users.some(u => Number(u.id) === Number(currentUser?.id || taskData.pimpinan_id))
      ? Number(currentUser?.id || taskData.pimpinan_id)
      : 1;
    const matchedOdp = odp.find(o => Number(o.id) === Number(taskData.odp_id));
    const odpKode = taskData.odp_kode || matchedOdp?.kode_odp || null;
    const validOdpId = matchedOdp ? Number(matchedOdp.id) : null;

    const baseTask = {
      id: newId,
      nomor_tiket: taskData.nomor_tiket || `TKT-PYK-2026-${String(newId).padStart(3, '0')}`,
      pimpinan_id: validPimpinanId,
      teknisi_id: assignedTeknisiId,
      jenis_kerja: taskData.jenis_kerja,
      lokasi: taskData.lokasi,
      pelanggan_nama: taskData.pelanggan_nama || "Pelanggan Belum Terdata",
      pelanggan_telp: taskData.pelanggan_telp || "",
      status: "menunggu",
      keterangan: taskData.keterangan || "",
      target_lat,
      target_lng,
      foto_bukti: null,
      waktu_buat: formattedDate
    };

    const finalizeCreatedTask = (savedTask, { dispatchFrontendTelegram = false } = {}) => {
      lastTugasMutationAtRef.current = Date.now();
      // Update state React lokal seketika & persistensikan ke localStorage
      setTugas(prev => {
        const updated = [savedTask, ...prev.filter(t => Number(t.id) !== Number(newId) && Number(t.id) !== Number(savedTask.id))];
        try {
          localStorage.setItem('sto_tugas', JSON.stringify(updated));
        } catch {}
        return updated;
      });

      broadcastLiveSignal('tugas_baru', savedTask);
      playNotificationChime();

      if (dispatchFrontendTelegram) {
        try {
          const assignedUser = users.find(u => Number(u.id) === assignedTeknisiId);
          const cleanAddress = parseTaskDetails(savedTask).address || taskData.lokasi || 'Alamat belum terdata';
          const teksTelegram = buildNewTicketTelegramMessage({
            tugas: savedTask,
            odpKode: odpKode || 'Titik ODP Belum Ditentukan',
            teknisiId: assignedTeknisiId,
            teknisiNama: assignedUser?.nama_lengkap || '',
            latitude: target_lat,
            longitude: target_lng,
            address: cleanAddress
          });

          sendTelegramAlert(teksTelegram).catch((tgErr) => {
            console.error('[TelegramBot Error]:', tgErr.message);
          });
        } catch (tgErr) {
          console.error('[TelegramBot Error]:', tgErr.message);
        }
      }

      showToast(`Tiket #${savedTask.id} (${taskData.jenis_kerja}) berhasil disiarkan ke aplikasi & Telegram!`, "success");
      return savedTask;
    };

    // 1. Jalur Utama: Backend Express API (Menyimpan ke Supabase + Siarkan 1x ke Telegram)
    let apiRes = null;
    try {
      apiRes = await api.post('/tugas', {
        pimpinan_id: validPimpinanId,
        teknisi_id: assignedTeknisiId,
        jenis_kerja: baseTask.jenis_kerja,
        lokasi: baseTask.lokasi,
        pelanggan_nama: baseTask.pelanggan_nama,
        pelanggan_telp: baseTask.pelanggan_telp,
        odp_kode: odpKode,
        odp_id: validOdpId || taskData.odp_id || null,
        keterangan: baseTask.keterangan
      });
    } catch (apiErr) {
      // Jika server Express merespons error HTTP (4xx/5xx), hentikan tanpa membuat tiket duplikat
      if (apiErr?.response) {
        const serverMsg = apiErr.response?.data?.message || apiErr.message || 'Gagal menerbitkan tiket di server.';
        showToast(serverMsg, 'error');
        throw new Error(serverMsg);
      }
      // Hanya lanjutkan fallback Supabase langsung bila backend offline / network unreachable (!err.response)
      console.warn('[createTugas] Backend offline/unreachable (!err.response), beralih ke fallback Supabase langsung:', apiErr?.message);
    }

    if (apiRes && (apiRes.status === 200 || apiRes.status === 201 || apiRes.data?.success)) {
      const serverTask = apiRes.data?.data || apiRes.data?.tugas;
      const backendTask = {
        ...baseTask,
        ...(serverTask && typeof serverTask === 'object' ? serverTask : {}),
        id: serverTask?.id || newId,
        pelanggan_nama: taskData.pelanggan_nama || baseTask.pelanggan_nama,
        pelanggan_telp: taskData.pelanggan_telp || baseTask.pelanggan_telp,
        keterangan: baseTask.keterangan,
        odp_kode: odpKode,
        target_lat,
        target_lng,
        waktu_buat: formattedDate
      };
      // Backend sudah menyimpan ke Supabase dan mengirim Telegram: langsung return tanpa jalur fallback!
      return finalizeCreatedTask(backendTask, { dispatchFrontendTelegram: false });
    }

    // 2. Fallback Offline: Eksekusi langsung Supabase & Telegram dari frontend HANYA jika backend unreachable
    let offlineTask = { ...baseTask };
    if (isSupabaseConfigured()) {
      try {
        const teknisiIdValid = users.some(u => Number(u.id) === Number(assignedTeknisiId))
          ? Number(assignedTeknisiId)
          : 99;

        const insertPayload = {
          pimpinan_id: validPimpinanId,
          teknisi_id: teknisiIdValid,
          jenis_kerja: offlineTask.jenis_kerja,
          lokasi: fullLokasi,
          status: 'menunggu',
          broadcast_status: 'sent'
        };

        if (validOdpId) {
          insertPayload.odp_id = validOdpId;
        }

        let { data: dbData, error: dbErr } = await supabase.from('tugas').insert([insertPayload]).select();

        // Jika gagal karena foreign key ODP, otomatis coba lagi tanpa odp_id
        if (dbErr && dbErr.code === '23503' && insertPayload.odp_id) {
          delete insertPayload.odp_id;
          const retryRes = await supabase.from('tugas').insert([insertPayload]).select();
          dbData = retryRes.data;
          dbErr = retryRes.error;
        }

        if (!dbErr && dbData && dbData.length > 0) {
          offlineTask = { ...offlineTask, id: dbData[0].id, ...dbData[0] };
        } else if (dbErr) {
          console.warn('[createTugas] Supabase direct insert notice:', dbErr.message);
        }
      } catch (err) {
        console.warn('[createTugas] Supabase insert warning:', err);
      }
    }

    return finalizeCreatedTask(offlineTask, { dispatchFrontendTelegram: true });
  }, [tugas, odp, currentUser, users, showToast, broadcastLiveSignal]);

  // SOP 1.5: Teknisi mengklaim/mengambil tiket yang diumumkan (Single Source of Truth via Express API)
  const claimTugas = useCallback(async (tugasId, teknisiId = null) => {
    const parsedTugasId = parseInt(tugasId, 10);
    const parsedTeknisiId = parseInt(teknisiId, 10) || currentUser?.id || 2;

    if (!tugasId || isNaN(parsedTugasId) || parsedTugasId <= 0) {
      showToast('ID tugas tidak valid!', 'error');
      return false;
    }

    const targetTask = tugas.find(t => Number(t.id) === parsedTugasId);
    if (!targetTask) {
      showToast('Tiket tugas tidak ditemukan!', 'error');
      return false;
    }

    if (targetTask.status === 'Done') {
      showToast('Tiket ini sudah selesai dikerjakan!', 'error');
      return false;
    }

    const isPoolTask = !targetTask.teknisi_id || Number(targetTask.teknisi_id) === 99 || Number(targetTask.teknisi_id) === 0;
    if (!isPoolTask && Number(targetTask.teknisi_id) !== parsedTeknisiId && targetTask.status !== 'Open' && targetTask.status !== 'menunggu') {
      showToast('Tiket ini sudah diambil oleh teknisi lain!', 'error');
      return false;
    }

    // 1. Jalur Utama: Sinkronisasi ke Backend Express API (Single Source of Truth + Race Condition Guard)
    let backendHandled = false;
    let serverClaimedTugas = null;
    try {
      const res = await api.patch(`/tugas/${parsedTugasId}/claim`, { teknisi_id: parsedTeknisiId });
      if (res.data?.success) {
        backendHandled = true;
        serverClaimedTugas = res.data?.data?.tugas || res.data?.data || null;
      }
    } catch (apiErr) {
      handleApiMutationError(apiErr, showToast, 'Gagal mengklaim tiket tugas di server.', 'claimTugas');
    }

    const techName = currentUser?.nama_lengkap || 'Teknisi Lapangan';

    if (backendHandled) {
      lastTugasMutationAtRef.current = Date.now();
      // Backend sudah menyimpan ke Supabase dan mengirim 1x notifikasi Telegram: update state lokal lalu return!
      setTugas(prev => prev.map(t => {
        if (Number(t.id) === parsedTugasId) {
          return {
            ...t,
            ...(serverClaimedTugas && typeof serverClaimedTugas === 'object' ? serverClaimedTugas : {}),
            teknisi_id: serverClaimedTugas?.teknisi_id ?? parsedTeknisiId,
            status: serverClaimedTugas?.status || 'Progress'
          };
        }
        return t;
      }));

      broadcastLiveSignal('tugas_diklaim', {
        tugas_id: parsedTugasId,
        teknisi_id: parsedTeknisiId,
        teknisi_nama: techName
      });

      showToast(`Tiket #${parsedTugasId} berhasil Anda ambil! Segera ajukan permohonan material ke gudang.`, 'success');
      return true;
    }

    // 2. Offline Fallback ONLY: HANYA jika backend unreachable (!err.response)
    if (isSupabaseConfigured()) {
      const { error: claimDbErr } = await supabase
        .from('tugas')
        .update({
          teknisi_id: parsedTeknisiId,
          status: 'Progress'
        })
        .eq('id', parsedTugasId);
      if (claimDbErr) {
        const dbMsg = claimDbErr.message || 'Gagal mengklaim tiket tugas di database.';
        showToast(dbMsg, 'error');
        throw new Error(dbMsg);
      }
    }

    lastTugasMutationAtRef.current = Date.now();
    setTugas(prev => prev.map(t => {
      if (Number(t.id) === parsedTugasId) {
        return {
          ...t,
          teknisi_id: parsedTeknisiId,
          status: 'Progress'
        };
      }
      return t;
    }));

    broadcastLiveSignal('tugas_diklaim', {
      tugas_id: parsedTugasId,
      teknisi_id: parsedTeknisiId,
      teknisi_nama: techName
    });

    // Notifikasi Telegram fallback frontend HANYA dijalankan saat backend offline
    try {
      const cust = parseTaskDetails(targetTask);
      const matchedOdp = odp.find(o => Number(o.id) === Number(targetTask.odp_id));
      const odpKode = targetTask.odp_kode || matchedOdp?.kode_odp || 'Titik ODP Belum Ditentukan';
      const mapsUrl = formatTelegramMapsUrl(targetTask.target_lat, targetTask.target_lng, cust.address);
      const kontakHtml = formatTelegramPhoneLinks(cust.telp || targetTask.pelanggan_telp);
      const portalUrl = 'https://sto-telkom.vercel.app';

      const claimText = truncateTelegramMessage([
        `👷 <b>[TELKOM AKSES STO PAYAKUMBUH — TIKET DIKLAIM]</b>`,
        TELEGRAM_SEPARATOR,
        `📋 <b>Tiket:</b> #${escTelegramHtml(parsedTugasId)} • <b>${escTelegramHtml(targetTask.jenis_kerja || 'Penugasan Lapangan')}</b>`,
        `👷 <b>Teknisi:</b> <b>${escTelegramHtml(techName)}</b>`,
        `🔌 <b>ODP Target:</b> <code>${escTelegramHtml(odpKode)}</code>`,
        `👤 <b>Pelanggan:</b> ${escTelegramHtml(cust.name || 'Pelanggan Belum Terdata')}`,
        `📞 <b>Kontak:</b> ${kontakHtml}`,
        `📍 <b>Alamat:</b> ${escTelegramHtml(cust.address || 'Alamat belum terdata')}${mapsUrl ? ` (<a href="${escTelegramHtml(mapsUrl)}">Buka Maps</a>)` : ''}`,
        `📊 <b>Status:</b> <code>PROGRESS (Diambil Teknisi)</code>`,
        TELEGRAM_SEPARATOR,
        `📌 <i>Langkah berikutnya: Ajukan material di portal jika membutuhkan perangkat/kabel gudang, atau langsung menuju lokasi.</i>`,
        `👉 <a href="${escTelegramHtml(portalUrl)}">Buka Portal Tiket</a>`
      ].join('\n'));

      sendTelegramAlert(claimText).catch((tgErr) => {
        console.error('[TelegramBot Error]:', tgErr.message);
      });
    } catch (tgErr) {
      console.error('[TelegramBot Error]:', tgErr.message);
    }

    showToast(`Tiket #${parsedTugasId} berhasil Anda ambil! Segera ajukan permohonan material ke gudang.`, 'success');
    return true;
  }, [tugas, odp, currentUser, showToast, broadcastLiveSignal]);

  // SOP 2: Teknisi mengajukan material ke gudang (TRUE BATCH: Backend-First & Strict Offline-Only Fallback)
  const requestMaterial = useCallback(async (param1, param2, param3, param4) => {
    let tugasId = param1;
    let items = param2;
    let catatan = param3;
    let tugasIds = [];

    if (typeof param1 === 'object' && param1 !== null && !Array.isArray(param1)) {
      tugasId = param1.tugas_id || param1.tugasId;
      items = param1.items || param1.barang || [];
      catatan = param1.catatan || param1.catatan_teknisi;
      tugasIds = param1.tugas_ids || (tugasId ? [tugasId] : []);
    } else if (Array.isArray(param4) && param4.length > 0) {
      tugasIds = param4;
    } else {
      tugasIds = tugasId ? [tugasId] : [];
    }

    const parsedTugasId = parseInt(tugasId, 10) || Number(tugasId);
    const validTugasIds = Array.from(new Set(tugasIds.map(Number).filter(n => !isNaN(n) && n > 0)));
    if (parsedTugasId && !isNaN(parsedTugasId) && parsedTugasId > 0 && !validTugasIds.includes(parsedTugasId)) {
      validTugasIds.unshift(parsedTugasId);
    }

    if (validTugasIds.length === 0) {
      showToast('Pilih minimal 1 tiket pekerjaan untuk mengajukan material.', 'error');
      return null;
    }

    const primaryTugasId = validTugasIds[0];
    const now = new Date();
    const formattedDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    const isBatch = validTugasIds.length > 1;
    const batchTasks = tugas.filter(t => validTugasIds.includes(Number(t.id)));
    const batchPelangganNames = batchTasks.map(t => parseTaskDetails(t).name || t.pelanggan_nama || `#${t.id}`).join(', ');
    const resolvedCatatan = (catatan && String(catatan).trim())
      ? String(catatan).trim()
      : (isBatch
        ? `Permohonan kolektif (Batch ${validTugasIds.length} Pelanggan: ${batchPelangganNames})`
        : 'Kebutuhan perbaikan / instalasi lapangan');

    const tempPermohonanId = permohonan.length > 0 ? Math.max(...permohonan.map(p => Number(p.id) || 0)) + 1 : 501;
    let startDetailId = detailPermohonan.length > 0 ? Math.max(...detailPermohonan.map(d => Number(d.id) || 0)) + 1 : 1;
    const activeTechId = Number(currentUser?.id || readSessionUser()?.id || 2);

    const localDetailsTemplate = (items || []).map(item => ({
      id: startDetailId++,
      permohonan_id: tempPermohonanId,
      barang_id: parseInt(item.barang_id, 10),
      jumlah_minta: parseInt(item.jumlah_minta, 10) || 1
    }));

    const commitRequestState = (realPId, createdRow, committedDetails, { dispatchTelegram = false } = {}) => {
      lastPermohonanMutationAtRef.current = Date.now();
      lastTugasMutationAtRef.current = Date.now();
      setPermohonan(prev => [
        createdRow,
        ...prev.filter(p => Number(p.id) !== Number(tempPermohonanId) && Number(p.id) !== Number(realPId))
      ]);

      const nextDetails = (Array.isArray(committedDetails) && committedDetails.length > 0)
        ? committedDetails
        : localDetailsTemplate.map(d => ({ ...d, permohonan_id: realPId }));

      setDetailPermohonan(prev => [
        ...nextDetails,
        ...prev.filter(d => Number(d.permohonan_id) !== Number(tempPermohonanId) && Number(d.permohonan_id) !== Number(realPId))
      ]);

      // Set seluruh tugas dalam batch ke status Progress & assign teknisi aktif bila masih open/pool
      setTugas(prev => prev.map(t => {
        if (validTugasIds.includes(Number(t.id))) {
          const needsAssign = !t.teknisi_id || Number(t.teknisi_id) === 99 || Number(t.teknisi_id) === 0;
          return {
            ...t,
            status: 'Progress',
            ...(needsAssign ? { teknisi_id: activeTechId } : {})
          };
        }
        return t;
      }));

      broadcastLiveSignal('permohonan_baru', {
        id: realPId,
        tugas_id: primaryTugasId,
        tugas_ids: validTugasIds,
        catatan_teknisi: resolvedCatatan,
        status: createdRow?.status || 'Pending',
        teknisi_id: activeTechId,
        teknisi_nama: currentUser?.nama_lengkap || 'Teknisi Lapangan',
        items,
        details: nextDetails
      });

      if (dispatchTelegram) {
        try {
          const parentTask = tugas.find(t => Number(t.id) === primaryTugasId);
          const cust = parseTaskDetails(parentTask);
          const pemohonNama = currentUser?.nama_lengkap || 'Teknisi Lapangan';
          const maxItems = 20;
          const safeItems = (items || []).slice(0, maxItems);
          const remainingItems = (items || []).length - safeItems.length;

          let itemListText = safeItems.map(i => {
            const matchedBarang = barang.find(b => Number(b.id) === Number(i.barang_id));
            const itemNama = i.nama_barang || matchedBarang?.nama_barang || `Material #${i.barang_id}`;
            const itemSatuan = i.satuan || matchedBarang?.satuan || 'pcs';
            return `• <b>${escTelegramHtml(itemNama)}</b>: ${escTelegramHtml(i.jumlah_minta)} ${escTelegramHtml(itemSatuan)}`;
          }).join('\n');

          if (!itemListText) {
            itemListText = '• <i>Rincian material belum terlampir</i>';
          } else if (remainingItems > 0) {
            itemListText += `\n<i>... dan ${remainingItems} item material lainnya</i>`;
          }

          const tiketSummary = validTugasIds.length > 1
            ? `Batch ${validTugasIds.length} Tiket (${validTugasIds.slice(0, 15).map(id => `#${escTelegramHtml(id)}`).join(', ')}${validTugasIds.length > 15 ? ', ...' : ''})`
            : `#${escTelegramHtml(primaryTugasId)} (${escTelegramHtml(parentTask?.jenis_kerja || 'Penugasan Lapangan')})`;

          const pelangganSummary = validTugasIds.length > 1
            ? batchTasks.map(t => `#${t.id} ${parseTaskDetails(t).name || t.pelanggan_nama || 'Pelanggan'}`).join(', ')
            : (cust.name || 'Pelanggan Belum Terdata');

          const alamatSummary = validTugasIds.length > 1
            ? batchTasks.map(t => `#${t.id}: ${parseTaskDetails(t).address || t.lokasi || '-'}`).join(' | ')
            : (cust.address || 'Alamat belum terdata');

          const portalUrl = 'https://sto-telkom.vercel.app';

          const textGudang = truncateTelegramMessage([
            `📦 <b>[TELKOM AKSES STO PAYAKUMBUH — PERMOHONAN MATERIAL]</b>`,
            TELEGRAM_SEPARATOR,
            `🔖 <b>No. Permohonan:</b> #${escTelegramHtml(realPId)}`,
            `📋 <b>Tiket:</b> ${tiketSummary}`,
            `👷 <b>Pemohon:</b> <b>${escTelegramHtml(pemohonNama)}</b>`,
            `👤 <b>Pelanggan:</b> ${escTelegramHtml(pelangganSummary)}`,
            `📍 <b>Alamat:</b> ${escTelegramHtml(alamatSummary)}`,
            TELEGRAM_SEPARATOR,
            `📝 <b>Rincian Material:</b>`,
            itemListText,
            resolvedCatatan ? `💬 <b>Catatan:</b> ${escTelegramHtml(resolvedCatatan)}` : null,
            `📊 <b>Status:</b> <code>MENUNGGU PERSETUJUAN PIMPINAN</code>`,
            TELEGRAM_SEPARATOR,
            `👉 <a href="${escTelegramHtml(portalUrl)}">Tinjau Permohonan di Portal</a>`
          ].filter(Boolean).join('\n'));

          sendTelegramAlert(textGudang).catch((tgErr) => {
            console.error('[TelegramBot Error]:', tgErr.message);
          });
        } catch (tgErr) {
          console.error('[TelegramBot Error]:', tgErr.message);
        }
      }

      showToast(`Permohonan material #${realPId} berhasil diajukan ke Gudang STO!`, "success");
      return createdRow;
    };

    // 1. Jalur Utama: Backend Express API (Single Source of Truth + Status Guard)
    let apiRes = null;
    try {
      apiRes = await api.post('/permohonan', {
        tugas_id: primaryTugasId,
        tugas_ids: validTugasIds,
        is_batch: isBatch,
        catatan: resolvedCatatan,
        catatan_teknisi: resolvedCatatan,
        barang: (items || []).map(k => ({ barang_id: k.barang_id, jumlah_minta: k.jumlah_minta })),
        teknisi_id: activeTechId,
        teknisi_nama: currentUser?.nama_lengkap || 'Teknisi Lapangan'
      });
    } catch (apiErr) {
      // Jika server merespons error HTTP (mis. 400 Status Guard, 403, 404, 500), BLOKIR total & JANGAN jalankan fallback Supabase!
      if (apiErr?.response) {
        const serverMsg = extractServerErrorMessage(apiErr, 'Gagal mengajukan permohonan material.');
        showToast(serverMsg, 'error');
        throw new Error(serverMsg);
      }
      // Hanya lanjutkan ke fallback offline jika backend benar-benar offline / unreachable (!err.response)
      console.warn('[requestMaterial] Backend offline/unreachable (!err.response), beralih ke fallback Supabase langsung:', apiErr?.message);
    }

    if (apiRes && (apiRes.status === 200 || apiRes.status === 201 || apiRes.data?.success)) {
      const srvPerm = apiRes.data?.data?.permohonan || apiRes.data?.data;
      const srvDetails = apiRes.data?.data?.detail;
      const realPId = srvPerm?.id || tempPermohonanId;
      const createdRow = normalizePermohonan({
        ...(srvPerm || {}),
        id: realPId,
        tugas_id: srvPerm?.tugas_id || primaryTugasId,
        tugas_ids: srvPerm?.tugas_ids || validTugasIds,
        status: srvPerm?.status || 'Pending',
        waktu_request: srvPerm?.waktu_request || formattedDate,
        catatan_teknisi: srvPerm?.catatan_teknisi ?? resolvedCatatan,
        teknisi_id: activeTechId,
        is_batch: isBatch,
        batch_count: validTugasIds.length,
        batch_pelanggan: batchPelangganNames
      });
      // Backend sudah menyimpan permohonan, detail_permohonan, & mengirim Telegram: langsung return!
      return commitRequestState(realPId, createdRow, srvDetails, { dispatchTelegram: false });
    }

    // 2. Fallback Offline ONLY: Dijalankan hanya saat backend unreachable (!err.response)
    let realPId = tempPermohonanId;
    let createdRow = normalizePermohonan({
      id: tempPermohonanId,
      tugas_id: primaryTugasId,
      tugas_ids: validTugasIds,
      is_batch: isBatch,
      batch_count: validTugasIds.length,
      batch_pelanggan: batchPelangganNames,
      status: 'Pending',
      waktu_request: formattedDate,
      catatan_teknisi: resolvedCatatan,
      catatan_pimpinan: null,
      teknisi_id: activeTechId
    });
    let insertedDetails = [];

    if (isSupabaseConfigured()) {
      try {
        const { data: pData, error: pErr } = await supabase
          .from('permohonan')
          .insert([{
            tugas_id: primaryTugasId,
            tugas_ids: validTugasIds,
            catatan_teknisi: resolvedCatatan,
            status: 'Pending',
            waktu_request: new Date().toISOString()
          }])
          .select()
          .single();

        if (pErr || !pData) {
          const dbMsg = pErr?.message || 'Gagal menyimpan permohonan material ke database.';
          showToast(dbMsg, 'error');
          throw new Error(dbMsg);
        }

        realPId = pData.id;
        createdRow = normalizePermohonan({
          ...pData,
          teknisi_id: activeTechId,
          is_batch: isBatch,
          batch_count: validTugasIds.length,
          batch_pelanggan: batchPelangganNames
        });

        const detailsToInsert = (items || []).map(item => ({
          permohonan_id: pData.id,
          barang_id: parseInt(item.barang_id, 10),
          jumlah_minta: parseInt(item.jumlah_minta, 10) || 1
        }));

        if (detailsToInsert.length > 0) {
          const { data: dData } = await supabase
            .from('detail_permohonan')
            .insert(detailsToInsert)
            .select();
          if (Array.isArray(dData)) insertedDetails = dData;
        }

        const updatePayload = { status: 'Progress' };
        if (activeTechId) {
          updatePayload.teknisi_id = activeTechId;
        }
        await supabase.from('tugas').update(updatePayload).in('id', validTugasIds);
      } catch (err) {
        if (err instanceof Error && err.message) {
          throw err;
        }
        console.warn('Supabase request material notice:', err);
      }
    }

    return commitRequestState(realPId, createdRow, insertedDetails, { dispatchTelegram: true });
  }, [tugas, permohonan, detailPermohonan, barang, currentUser, showToast, broadcastLiveSignal]);

  // SOP 3: Pimpinan memberikan persetujuan (Backend-First & Strict Offline-Only Fallback)
  const approveMaterial = useCallback(async (permohonanId) => {
    const parsedId = parseInt(permohonanId, 10);
    const target = permohonan.find(p => Number(p.id) === parsedId);

    const commitApproveState = (srvPerm = null) => {
      lastPermohonanMutationAtRef.current = Date.now();
      setPermohonan(prev => prev.map(p => {
        if (Number(p.id) === parsedId) {
          return srvPerm
            ? normalizePermohonan({ ...p, ...srvPerm, status: srvPerm.status || 'Approved' })
            : { ...p, status: 'Approved' };
        }
        return p;
      }));

      broadcastLiveSignal('permohonan_approved', {
        id: parsedId,
        tugas_id: target?.tugas_id,
        tugas_ids: target?.tugas_ids,
        teknisi_id: target?.teknisi_id
      });

      showToast(`Permohonan #${parsedId} DISETUJUI. Diteruskan ke Gudang untuk rilis barang!`, "success");
      return srvPerm || true;
    };

    // 1. Jalur Utama: Backend Express API SEBELUM menyentuh Supabase langsung
    let apiRes = null;
    try {
      apiRes = await api.patch(`/permohonan/${parsedId}/approve`);
    } catch (apiErr) {
      if (apiErr?.response) {
        const serverMsg = extractServerErrorMessage(apiErr, 'Gagal menyetujui permohonan material.');
        showToast(serverMsg, 'error');
        throw new Error(serverMsg);
      }
      console.warn('[approveMaterial] Backend offline/unreachable (!err.response), beralih ke fallback Supabase:', apiErr?.message);
    }

    if (apiRes && (apiRes.status === 200 || apiRes.status === 201 || apiRes.data?.success)) {
      const srvPerm = apiRes.data?.data?.permohonan || apiRes.data?.permohonan || apiRes.data?.data;
      return commitApproveState(srvPerm);
    }

    // 2. Fallback Offline ONLY: hanya bila backend unreachable (!err.response)
    if (isSupabaseConfigured()) {
      const { data: pData, error: pErr } = await supabase
        .from('permohonan')
        .update({ status: 'Approved' })
        .eq('id', parsedId)
        .select()
        .single();
      if (pErr) {
        const dbMsg = pErr.message || 'Gagal menyetujui permohonan di database.';
        showToast(dbMsg, 'error');
        throw new Error(dbMsg);
      }
      return commitApproveState(pData);
    }

    return commitApproveState(null);
  }, [permohonan, broadcastLiveSignal, showToast]);

  const rejectMaterial = useCallback(async (permohonanId, reason = "Ditolak oleh Pimpinan") => {
    const parsedId = parseInt(permohonanId, 10);
    const targetPermohonan = permohonan.find(p => Number(p.id) === parsedId);

    const commitRejectState = (srvPerm = null) => {
      lastPermohonanMutationAtRef.current = Date.now();
      const finalReason = srvPerm?.catatan_pimpinan ?? reason;
      setPermohonan(prev => prev.map(p => {
        if (Number(p.id) === parsedId) {
          return srvPerm
            ? normalizePermohonan({ ...p, ...srvPerm, status: srvPerm.status || 'Rejected', catatan_pimpinan: finalReason })
            : { ...p, status: 'Rejected', catatan_pimpinan: finalReason };
        }
        return p;
      }));

      broadcastLiveSignal('permohonan_rejected', {
        id: parsedId,
        tugas_id: targetPermohonan?.tugas_id,
        teknisi_id: targetPermohonan?.teknisi_id,
        teknisi_nama: targetPermohonan?.teknisi_nama,
        catatan_pimpinan: finalReason
      });

      showToast(`Permohonan #${parsedId} DITOLAK. Notifikasi arahan dikirim ke teknisi.`, "error");
      return srvPerm || true;
    };

    // 1. Jalur Utama: Backend Express API
    let apiRes = null;
    try {
      apiRes = await api.patch(`/permohonan/${parsedId}/reject`, { catatan: reason });
    } catch (apiErr) {
      if (apiErr?.response) {
        const serverMsg = extractServerErrorMessage(apiErr, 'Gagal menolak permohonan material.');
        showToast(serverMsg, 'error');
        throw new Error(serverMsg);
      }
      console.warn('[rejectMaterial] Backend offline/unreachable (!err.response), beralih ke fallback Supabase:', apiErr?.message);
    }

    if (apiRes && (apiRes.status === 200 || apiRes.status === 201 || apiRes.data?.success)) {
      const srvPerm = apiRes.data?.data?.permohonan || apiRes.data?.permohonan || apiRes.data?.data;
      return commitRejectState(srvPerm);
    }

    // 2. Fallback Offline ONLY: hanya bila backend unreachable (!err.response)
    if (isSupabaseConfigured()) {
      const { data: pData, error: pErr } = await supabase
        .from('permohonan')
        .update({ status: 'Rejected', catatan_pimpinan: reason })
        .eq('id', parsedId)
        .select()
        .single();
      if (pErr) {
        const dbMsg = pErr.message || 'Gagal menolak permohonan di database.';
        showToast(dbMsg, 'error');
        throw new Error(dbMsg);
      }
      return commitRejectState(pData);
    }

    return commitRejectState(null);
  }, [permohonan, broadcastLiveSignal, showToast]);

  // SOP 4: Gudang merilis barang dan sistem melakukan pemotongan stok otomatis (Backend-First & Strict Offline-Only Fallback)
  const releaseMaterial = useCallback(async (permohonanId, sn = null) => {
    const parsedId = parseInt(permohonanId, 10);
    const targetPermohonan = permohonan.find(p => Number(p.id) === parsedId);
    if (!targetPermohonan) {
      const msg = 'Permohonan tidak ditemukan.';
      showToast(msg, 'error');
      throw new Error(msg);
    }
    if (targetPermohonan.status === 'Released') {
      const msg = 'Material untuk permohonan ini sudah pernah dirilis sebelumnya.';
      showToast(msg, 'error');
      throw new Error(msg);
    }
    if (targetPermohonan.status === 'Rejected') {
      const msg = 'Permohonan material ini telah ditolak dan tidak dapat dirilis.';
      showToast(msg, 'error');
      throw new Error(msg);
    }

    const itemsToRelease = detailPermohonan.filter(d => Number(d.permohonan_id) === parsedId);

    const now = new Date();
    const formattedDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    const targetTugasIds = targetPermohonan.tugas_ids && targetPermohonan.tugas_ids.length > 0
      ? targetPermohonan.tugas_ids.map(Number)
      : [Number(targetPermohonan.tugas_id)];

    const allocations = (typeof sn === 'object' && sn !== null) ? { ...sn } : {};
    let defaultSn = typeof sn === 'string' ? sn : null;

    let storedOnts = [];
    try {
      storedOnts = JSON.parse(localStorage.getItem('sto_ont_serials') || '[]');
    } catch {}

    const hasOntRequested = itemsToRelease.some(d => {
      const b = barang.find(x => Number(x.id) === Number(d.barang_id));
      const nm = String(b?.nama_barang || '').toLowerCase();
      return nm.includes('ont') || nm.includes('modem') || nm.includes('zte') || nm.includes('huawei');
    });

    let readySearchIdx = 0;
    targetTugasIds.forEach((tid) => {
      let currentSn = (typeof allocations[tid] === 'object' ? allocations[tid]?.sn : allocations[tid]) || defaultSn;
      if (!currentSn && hasOntRequested) {
        const readyOnt = storedOnts.find((s, idx) => (s.status === 'Tersedia' || s.status === 'Di Gudang') && idx >= readySearchIdx);
        if (readyOnt) {
          currentSn = readyOnt.sn;
          readySearchIdx++;
        } else {
          currentSn = `ZTEGC8B902${String(tid).padStart(2, '0')}`;
        }
        allocations[tid] = { sn: currentSn, model: 'Modem ONT ZTE F670L Dual Band' };
        if (!defaultSn) defaultSn = currentSn;
      }
    });

    const primarySnOnt = (typeof sn === 'string'
      ? sn
      : (sn && typeof sn === 'object' ? Object.values(sn)[0]?.sn : null)) || defaultSn || null;

    const commitReleaseState = (srvPerm = null) => {
      lastPermohonanMutationAtRef.current = Date.now();
      lastTugasMutationAtRef.current = Date.now();
      setBarang(prev => prev.map(b => {
        const matched = itemsToRelease.find(item => Number(item.barang_id) === Number(b.id));
        if (matched) {
          return { ...b, stok: Math.max(0, Number(b.stok) - Number(matched.jumlah_minta)) };
        }
        return b;
      }));

      setPermohonan(prev => prev.map(p => {
        if (Number(p.id) === parsedId) {
          return srvPerm
            ? normalizePermohonan({
                ...p,
                ...srvPerm,
                status: srvPerm.status || 'Released',
                waktu_rilis: formattedDate,
                sn_allocations: allocations
              })
            : {
                ...p,
                status: 'Released',
                waktu_rilis: formattedDate,
                sn_allocations: allocations
              };
        }
        return p;
      }));

      setTugas(prev => prev.map(t => {
        if (targetTugasIds.includes(Number(t.id))) {
          const assignedData = allocations[t.id];
          const assignedSn = (typeof assignedData === 'object' ? assignedData?.sn : assignedData) || defaultSn || t.sn_ont;
          const assignedModel = (typeof assignedData === 'object' ? assignedData?.model : null) || 'Modem ONT ZTE F670L Dual Band';

          return {
            ...t,
            material_status: 'Dalam Perjalanan',
            status_detail: 'Material Siap Dibawa (Alokasi ONT Gudang)',
            ...(assignedSn ? {
              sn_ont: assignedSn,
              assigned_sn_ont: assignedSn,
              assigned_model_ont: assignedModel
            } : {})
          };
        }
        return t;
      }));

      try {
        targetTugasIds.forEach(tid => {
          const assignedData = allocations[tid];
          const snToStore = (typeof assignedData === 'object' ? assignedData?.sn : assignedData) || defaultSn;
          const modelToStore = (typeof assignedData === 'object' ? assignedData?.model : null) || 'Modem ONT ZTE F670L Dual Band';
          const taskObj = tugas.find(t => Number(t.id) === Number(tid));

          if (snToStore) {
            const existIdx = storedOnts.findIndex(s => s.sn === snToStore);
            if (existIdx !== -1) {
              storedOnts[existIdx] = {
                ...storedOnts[existIdx],
                status: 'Di Perjalanan',
                pelanggan: taskObj?.pelanggan_nama || 'Pelanggan STO',
                tugas_id: tid,
                waktu_rilis: formattedDate
              };
            } else {
              storedOnts.push({
                id: `ONT-TRANS-${parsedId}-${tid}`,
                sn: snToStore,
                model: modelToStore,
                status: 'Di Perjalanan',
                pelanggan: taskObj?.pelanggan_nama || 'Pelanggan STO',
                tugas_id: tid,
                waktu_rilis: formattedDate
              });
            }
          }
        });
        localStorage.setItem('sto_ont_serials', JSON.stringify(storedOnts));
      } catch {}

      broadcastLiveSignal('material_released', {
        sender_id: tabInstanceIdRef.current,
        id: parsedId,
        tugas_id: targetPermohonan?.tugas_id || targetTugasIds[0] || null,
        tugas_ids: targetTugasIds,
        released_items: itemsToRelease,
        sn_ont: primarySnOnt,
        sn_allocations: allocations,
        waktu_rilis: formattedDate
      });

      showToast(`Barang Permohonan #${parsedId} berhasil dirilis & stok gudang otomatis terpotong!`, "success");
      return srvPerm || true;
    };

    // 1. Jalur Utama: Backend Express API SEBELUM memotong stok lokal atau menulis Supabase
    let apiRes = null;
    try {
      apiRes = await api.patch(`/permohonan/${parsedId}/release`, {
        sn_ont: primarySnOnt,
        allocations: typeof sn === 'object' && sn !== null ? sn : allocations,
        petugas_gudang: currentUser?.nama_lengkap || 'Petugas Gudang STO'
      });
    } catch (apiErr) {
      if (apiErr?.response) {
        const serverMsg = extractServerErrorMessage(apiErr, 'Gagal merilis material gudang.');
        showToast(serverMsg, 'error');
        throw new Error(serverMsg);
      }
      console.warn('[releaseMaterial] Backend offline/unreachable (!err.response), beralih ke fallback Supabase:', apiErr?.message);
    }

    if (apiRes && (apiRes.status === 200 || apiRes.status === 201 || apiRes.data?.success)) {
      const srvPerm = apiRes.data?.data?.permohonan || apiRes.data?.permohonan || apiRes.data?.data;
      return commitReleaseState(srvPerm);
    }

    // 2. Fallback Offline ONLY: periksa stok lokal & potong Supabase hanya bila backend unreachable
    for (const item of itemsToRelease) {
      const b = barang.find(x => Number(x.id) === Number(item.barang_id));
      if (b && Number(b.stok) < Number(item.jumlah_minta)) {
        const stockMsg = `Stok ${b.nama_barang} tidak mencukupi (Sisa: ${b.stok}, Diminta: ${item.jumlah_minta})!`;
        showToast(stockMsg, 'error');
        throw new Error(stockMsg);
      }
    }

    if (isSupabaseConfigured()) {
      for (const item of itemsToRelease) {
        const currentB = barang.find(x => Number(x.id) === Number(item.barang_id));
        const newStok = Math.max(0, (Number(currentB?.stok) || 0) - Number(item.jumlah_minta));
        const { error: stokErr } = await supabase.from('barang').update({ stok: newStok }).eq('id', Number(item.barang_id));
        if (stokErr) {
          showToast(stokErr.message || 'Gagal memperbarui stok barang di database.', 'error');
          throw new Error(stokErr.message);
        }
      }
      const { data: relData, error: relErr } = await supabase
        .from('permohonan')
        .update({ status: 'Released' })
        .eq('id', parsedId)
        .select()
        .single();
      if (relErr) {
        showToast(relErr.message || 'Gagal update status rilis di database.', 'error');
        throw new Error(relErr.message);
      }
      return commitReleaseState(relData);
    }

    return commitReleaseState(null);
  }, [permohonan, detailPermohonan, barang, tugas, currentUser, broadcastLiveSignal, showToast]);

  // SOP 5: Teknisi menuju lokasi (Sistem melacak koordinat GPS)
  const updateGpsLocation = useCallback(() => {}, []);
  const simulateTechnicianStep = useCallback(() => {}, []);

  /**
   * ==========================================================================
   * SOP 6: TEKNISI KLOSING PEKERJAAN & REKONSILIASI MATERIAL REAL (STANDAR TELKOM AKSES)
   * ==========================================================================
   * Fungsi ini menangani penutupan tiket (Closing Work Order) sesuai SOP IndiHome / Telkom Akses:
   * 1. Mencatat SN ONT Modem yang terpasang di rumah pelanggan.
   * 2. Mencatat ID ODP, Port ODP, dan Redaman Optik (dBm) untuk Quality Assurance.
   * 3. Rekonsiliasi Material: Barang terpasang resmi menjadi 'TERPASANG DI PELANGGAN (CONSUMED)',
   *    sedangkan material sisa dapat diretur kembali ke inventaris gudang.
   * 4. Menerbitkan Dokumen Digital BASTP (Berita Acara Serah Terima Pekerjaan).
   */
  const finishTugas = useCallback(async (tugasId, argPhotoOrPayload, catatanHasil = "") => {
    const parsedTugasId = parseInt(tugasId, 10);
    const now = new Date();
    const formattedDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    // Cek apakah argumen kedua berupa objek payload lengkap atau sekadar string URL foto
    const isPayloadObject = typeof argPhotoOrPayload === 'object' && argPhotoOrPayload !== null;
    const matchedTask = tugas.find(t => Number(t.id) === parsedTugasId);
    if (matchedTask && (matchedTask.status === 'Done' || matchedTask.status === 'selesai')) {
      console.warn(`[finishTugas] Tiket #${parsedTugasId} sudah berstatus Done. Aksi diabaikan.`);
      return matchedTask.bastp;
    }

    const proof = isPayloadObject
      ? (argPhotoOrPayload.fotoBuktiUrl || argPhotoOrPayload.foto_rumah || argPhotoOrPayload.foto_sn || argPhotoOrPayload.foto_bukti || "")
      : (argPhotoOrPayload || "");

    const fotoSn = isPayloadObject ? (argPhotoOrPayload.foto_sn || "") : "";
    const fotoOpm = isPayloadObject ? (argPhotoOrPayload.foto_opm || "") : "";
    const fotoRumah = isPayloadObject ? (argPhotoOrPayload.foto_rumah || proof || "") : proof;
    const kelebihanMaterial = isPayloadObject ? argPhotoOrPayload.kelebihan_material : null;
    const fotoSisa = kelebihanMaterial?.foto || (isPayloadObject ? argPhotoOrPayload.foto_sisa : null);

    const userNote = isPayloadObject ? (argPhotoOrPayload.catatan || "") : catatanHasil;
    const odpId = isPayloadObject ? (argPhotoOrPayload.odp_id || "ODP-PYK-FA/014") : "ODP-PYK-FA/014";
    const portOdp = isPayloadObject ? (argPhotoOrPayload.port_odp || "03") : "03";
    const redamanDbm = isPayloadObject ? (argPhotoOrPayload.redaman_dbm || "-18.5") : "-18.5";
    const snOnt = isPayloadObject ? (argPhotoOrPayload.sn_ont || "ZTEGC8B90112") : "ZTEGC8B90112";
    const pelangganNama = isPayloadObject ? (argPhotoOrPayload.pelanggan_nama || matchedTask?.pelanggan_nama || "") : (matchedTask?.pelanggan_nama || "");
    const pelangganTelp = isPayloadObject ? (argPhotoOrPayload.pelanggan_telp || matchedTask?.pelanggan_telp || "") : (matchedTask?.pelanggan_telp || "");
    const lokasiAlamat = isPayloadObject ? (argPhotoOrPayload.lokasi || matchedTask?.lokasi || "") : (matchedTask?.lokasi || "");
    const reconciliation = isPayloadObject ? (argPhotoOrPayload.reconciliation || []) : [];
    const bastpNumber = isPayloadObject
      ? (argPhotoOrPayload.bastp_number || `BASTP/TA-PYK/${now.getFullYear()}/${String(parsedTugasId).padStart(4, '0')}`)
      : `BASTP/TA-PYK/${now.getFullYear()}/${String(parsedTugasId).padStart(4, '0')}`;

    // Struktur BASTP Lengkap untuk Dokumen Digital & Audit
    const bastpData = {
      nomor_bastp: bastpNumber,
      odp_id: odpId,
      port_odp: portOdp,
      redaman_dbm: redamanDbm,
      sn_ont: snOnt,
      pelanggan_nama: pelangganNama,
      waktu_closing: formattedDate,
      catatan_teknisi: userNote,
      foto_bukti: proof,
      foto_sn: fotoSn,
      foto_opm: fotoOpm,
      foto_rumah: fotoRumah,
      foto_sisa: fotoSisa,
      kelebihan_material: kelebihanMaterial,
      reconciliation: reconciliation.map(r => ({
        ...r,
        status: (Number(r.jumlah_sisa) > 0) ? 'SEBAGIAN TERPASANG & RETUR' : 'TERPASANG DI PELANGGAN (CONSUMED)'
      }))
    };

    // 1. Sinkronisasi status selesai: Jalur Utama via Express Backend API SEBELUM ubah stok/state
    let backendHandled = false;
    let srvOdpUpdated = null;
    let persistedFields = {
      foto_bukti: proof || null,
      foto_sn: fotoSn || null,
      foto_opm: fotoOpm || null,
      foto_rumah: fotoRumah || null,
      foto_sisa: fotoSisa || null,
      sn_ont: snOnt,
      redaman_dbm: redamanDbm,
      port_odp: portOdp,
      catatan_selesai: userNote,
      waktu_selesai: formattedDate
    };

    try {
      const res = await api.put(`/tugas/${parsedTugasId}/close`, {
        sn_ont: snOnt,
        odp_id: odpId,
        port_odp: portOdp,
        redaman_dbm: redamanDbm,
        foto_ont: proof,
        foto_sn: fotoSn || null,
        foto_opm: fotoOpm || null,
        foto_rumah: fotoRumah || null,
        foto_sisa: fotoSisa || null,
        catatan_selesai: userNote,
        catatan_teknisi: userNote,
        pelanggan_nama: pelangganNama,
        reconciliation
      }, { timeout: 25000 });
      if (res.data?.success) {
        backendHandled = true;
        srvOdpUpdated = res.data?.data?.odp_updated || null;
        const srv = res.data?.data?.tugas || res.data?.data || {};
        persistedFields = {
          foto_bukti: srv.foto_bukti || persistedFields.foto_bukti,
          foto_sn: srv.foto_sn || persistedFields.foto_sn,
          foto_opm: srv.foto_opm || persistedFields.foto_opm,
          foto_rumah: srv.foto_rumah || persistedFields.foto_rumah,
          foto_sisa: srv.foto_sisa ?? persistedFields.foto_sisa,
          sn_ont: srv.sn_ont || persistedFields.sn_ont,
          redaman_dbm: (srv.redaman_dbm !== null && srv.redaman_dbm !== undefined) ? String(srv.redaman_dbm) : persistedFields.redaman_dbm,
          port_odp: srv.port_odp || persistedFields.port_odp,
          catatan_selesai: srv.catatan_selesai || persistedFields.catatan_selesai,
          waktu_selesai: formatClosingTimestamp(srv.waktu_selesai) || formattedDate
        };
      }
    } catch (apiErr) {
      handleApiMutationError(apiErr, showToast, 'Gagal memproses closing BASTP di server.', 'finishTugas');
    }

    // 2. Fallback Supabase HANYA jika backend unreachable (!err.response)
    if (!backendHandled && isSupabaseConfigured()) {
      const tsFallback = Date.now();
      const fallbackOntOnly = (!fotoRumah && proof) ? proof : null;
      const [fbSn, fbOpm, fbRumah, fbSisa, fbProof] = await Promise.all([
        fotoSn ? uploadDataUrlToSupabaseBucket(fotoSn, `closing/tugas-${parsedTugasId}-sn-${tsFallback}.jpg`) : Promise.resolve(null),
        fotoOpm ? uploadDataUrlToSupabaseBucket(fotoOpm, `closing/tugas-${parsedTugasId}-opm-${tsFallback}.jpg`) : Promise.resolve(null),
        fotoRumah ? uploadDataUrlToSupabaseBucket(fotoRumah, `closing/tugas-${parsedTugasId}-rumah-${tsFallback}.jpg`) : Promise.resolve(null),
        fotoSisa ? uploadDataUrlToSupabaseBucket(fotoSisa, `closing/tugas-${parsedTugasId}-sisa-${tsFallback}.jpg`) : Promise.resolve(null),
        fallbackOntOnly ? uploadDataUrlToSupabaseBucket(fallbackOntOnly, `closing/tugas-${parsedTugasId}-bukti-${tsFallback}.jpg`) : Promise.resolve(null)
      ]);

      const fbFotoBukti = fbRumah || fbSn || fbOpm || fbProof || null;
      const parsedRedamanNum = (redamanDbm !== undefined && redamanDbm !== null && redamanDbm !== '' && !Number.isNaN(parseFloat(redamanDbm)))
        ? Math.round(parseFloat(redamanDbm) * 100) / 100
        : null;
      const waktuIso = new Date().toISOString();

      const dbClosingPayload = {
        status: 'Done',
        foto_bukti: fbFotoBukti,
        foto_sn: fbSn,
        foto_opm: fbOpm,
        foto_rumah: fbRumah,
        foto_sisa: fbSisa,
        sn_ont: snOnt || null,
        redaman_dbm: parsedRedamanNum,
        port_odp: portOdp || null,
        catatan_selesai: userNote || null,
        waktu_selesai: waktuIso
      };

      const { data: updateRes, error: updateErr } = await supabase
        .from('tugas')
        .update(dbClosingPayload)
        .eq('id', parsedTugasId)
        .select();

      if (updateErr) {
        const dbMsg = updateErr.message || 'Gagal menyimpan closing BASTP ke database.';
        showToast(dbMsg, 'error');
        throw new Error(dbMsg);
      }

      if (!updateRes || updateRes.length === 0) {
        const matched = tugas.find(t => Number(t.id) === parsedTugasId);
        const { error: insertErr } = await supabase.from('tugas').insert([{
          id: parsedTugasId,
          pimpinan_id: Number(matched?.pimpinan_id) || 1,
          teknisi_id: Number(matched?.teknisi_id) || currentUser?.id || 8,
          jenis_kerja: matched?.jenis_kerja || 'Pasang Baru',
          lokasi: matched?.lokasi || 'Koto Nan IV Payakumbuh',
          broadcast_status: 'sent',
          ...dbClosingPayload
        }]);
        if (insertErr) {
          const dbMsg = insertErr.message || 'Gagal menyimpan data tugas closing ke database.';
          showToast(dbMsg, 'error');
          throw new Error(dbMsg);
        }
      }

      persistedFields = {
        ...persistedFields,
        foto_bukti: fbFotoBukti,
        foto_sn: fbSn,
        foto_opm: fbOpm,
        foto_rumah: fbRumah,
        foto_sisa: fbSisa,
        waktu_selesai: formatClosingTimestamp(waktuIso) || formattedDate
      };
    }

    // 3. Setelah /close sukses, proses retur kelebihan material (Backend-First + strict offline fallback)
    if (isPayloadObject && argPhotoOrPayload.retur_ke_gudang && Array.isArray(reconciliation)) {
      await Promise.all(reconciliation.map(async (item) => {
        const sisa = Number(item.jumlah_sisa) || 0;
        if (sisa > 0 && item.barang_id) {
          const barangId = Number(item.barang_id);
          let returBackendHandled = false;
          try {
            const stokRes = await api.patch(`/barang/${barangId}/stok`, { jumlah_tambah: sisa });
            if (stokRes.data?.success) {
              returBackendHandled = true;
            }
          } catch (stokErr) {
            if (stokErr?.response) {
              console.warn('[finishTugas Retur] Backend error:', extractServerErrorMessage(stokErr));
              return;
            }
          }

          if (!returBackendHandled && isSupabaseConfigured()) {
            try {
              const currentB = barang.find(x => Number(x.id) === barangId);
              const updatedStok = (Number(currentB?.stok) || 0) + sisa;
              await supabase.from('barang').update({ stok: updatedStok }).eq('id', barangId);
            } catch (err) {
              console.warn('[finishTugas Retur] Gagal sync stok retur ke Supabase:', err);
            }
          }

          setBarang(prev => prev.map(b => {
            if (Number(b.id) === barangId) {
              return { ...b, stok: Number(b.stok) + sisa };
            }
            return b;
          }));
        }
      }));
    }

    // 4. Simpan status selesai permanen di penyimpanan lokal & perbarui state lokal
    try {
      const doneList = JSON.parse(localStorage.getItem('sto_done_tasks') || '[]');
      if (!doneList.includes(parsedTugasId)) {
        doneList.push(parsedTugasId);
        localStorage.setItem('sto_done_tasks', JSON.stringify(doneList));
      }
    } catch {}

    lastTugasMutationAtRef.current = Date.now();

    if (srvOdpUpdated && srvOdpUpdated.id) {
      setOdp(prev => prev.map(o => Number(o.id) === Number(srvOdpUpdated.id) ? srvOdpUpdated : o));
    }

    setTugas(prev => prev.map(t => {
      if (Number(t.id) === parsedTugasId) {
        return {
          ...t,
          status: "Done",
          kelebihan_material: kelebihanMaterial,
          reconciliation: reconciliation,
          odp_id: odpId,
          ...persistedFields,
          bastp: {
            ...(t.bastp || bastpData),
            ...persistedFields,
            waktu_closing: persistedFields.waktu_selesai || formattedDate
          }
        };
      }
      return t;
    }));

    // 6. Broadcast sinyal selesai via Supabase Realtime WebSocket
    broadcastLiveSignal('tugas_selesai', {
      tugas_id: parsedTugasId,
      status: 'Done',
      sn_ont: persistedFields.sn_ont,
      foto_bukti: persistedFields.foto_bukti,
      foto_sn: persistedFields.foto_sn,
      foto_opm: persistedFields.foto_opm,
      foto_rumah: persistedFields.foto_rumah,
      foto_sisa: persistedFields.foto_sisa,
      redaman_dbm: persistedFields.redaman_dbm,
      port_odp: persistedFields.port_odp,
      catatan_selesai: persistedFields.catatan_selesai,
      waktu_selesai: persistedFields.waktu_selesai,
      odp_updated: srvOdpUpdated || null
    });

    // Update Saldo Sisa Material di Tangan Teknisi (Mobile Stock)
    const resolvedPhotoProof = persistedFields.foto_rumah || persistedFields.foto_bukti || proof;
    if (isPayloadObject && argPhotoOrPayload.sisa_kabel_m !== undefined) {
      setSaldoTeknisi(prev => ({
        ...prev,
        kabel_m: Number(argPhotoOrPayload.sisa_kabel_m) || 0
      }));
    }

    // Update status serial number ONT di penyimpanan lokal agar statusnya otomatis Terpasang & terlacak lengkap
    try {
      const storedOnts = JSON.parse(localStorage.getItem('sto_ont_serials') || '[]');
      const updatedOnts = storedOnts.map(s => {
        if (s.sn === snOnt || Number(s.tugas_id) === parsedTugasId) {
          return {
            ...s,
            status: 'Terpasang',
            pelanggan: pelangganNama || s.pelanggan || 'Pelanggan STO',
            tugas_id: parsedTugasId,
            lokasi: lokasiAlamat || s.lokasi || 'Payakumbuh',
            target_lat: matchedTask?.target_lat || s.target_lat,
            target_lng: matchedTask?.target_lng || s.target_lng,
            foto_bukti: persistedFields.foto_bukti || resolvedPhotoProof,
            foto_sn: persistedFields.foto_sn || null,
            foto_opm: persistedFields.foto_opm || null,
            foto_rumah: persistedFields.foto_rumah || null,
            redaman_dbm: isPayloadObject ? argPhotoOrPayload.redaman_dbm : '-18.5',
            odp_id: isPayloadObject ? argPhotoOrPayload.odp_id : 'ODP-PYK-FA/001',
            port_odp: isPayloadObject ? argPhotoOrPayload.port_odp : '01',
            bastp_no: bastpData.nomor_bastp,
            waktu_pasang: formattedDate
          };
        }
        return s;
      });
      localStorage.setItem('sto_ont_serials', JSON.stringify(updatedOnts));
    } catch {}

    showToast(`Tiket #${parsedTugasId} berhasil diselesaikan! Status ONT ${snOnt} di gudang otomatis menjadi TERPASANG.`, "success");
    return {
      ...bastpData,
      ...persistedFields,
      waktu_closing: persistedFields.waktu_selesai || bastpData.waktu_closing
    };
  }, [tugas, barang, currentUser, broadcastLiveSignal, showToast]);

  const updateBarang = useCallback(async (id, updatedFields) => {
    const parsedId = parseInt(id, 10);

    const payload = {};
    if (updatedFields.nama_barang !== undefined) payload.nama_barang = updatedFields.nama_barang;
    if (updatedFields.stok !== undefined) payload.stok = parseInt(updatedFields.stok, 10);
    if (updatedFields.satuan !== undefined) payload.satuan = updatedFields.satuan;

    // 1. Sync ke Express Backend API (Single Source of Truth)
    let backendHandled = false;
    try {
      const res = await api.put(`/barang/${parsedId}`, payload);
      if (res.data?.success) {
        backendHandled = true;
      }
    } catch (apiErr) {
      handleApiMutationError(apiErr, showToast, 'Gagal memperbarui data barang di server.', 'updateBarang');
    }

    // 2. Sync ke Supabase HANYA jika Backend offline (!err.response)
    if (!backendHandled && isSupabaseConfigured()) {
      const { error: dbErr } = await supabase.from('barang').update(payload).eq('id', parsedId);
      if (dbErr) {
        const dbMsg = dbErr.message || 'Gagal memperbarui data barang di database.';
        showToast(dbMsg, 'error');
        throw new Error(dbMsg);
      }
    }

    setBarang(prev => prev.map(b => {
      if (Number(b.id) === parsedId) {
        return { ...b, ...updatedFields };
      }
      return b;
    }));

    // Siarkan sinyal realtime ke seluruh client
    broadcastLiveSignal('barang_update', { id: parsedId, ...payload });

    showToast("Data barang berhasil diperbarui!", "success");
  }, [showToast, broadcastLiveSignal]);

  const tambahStokBarang = useCallback(async (id, jumlah) => {
    const parsedId = parseInt(id, 10);
    const parsedJumlah = parseInt(jumlah, 10);
    if (isNaN(parsedId) || isNaN(parsedJumlah) || parsedJumlah <= 0) return;

    const existingItem = barang.find(b => Number(b.id) === parsedId);

    // 1. Sync ke Express Backend API (Single Source of Truth)
    let backendHandled = false;
    let serverBarang = null;
    try {
      const res = await api.patch(`/barang/${parsedId}/stok`, { jumlah_tambah: parsedJumlah });
      if (res.data?.success) {
        backendHandled = true;
        serverBarang = res.data?.data?.barang || res.data?.data || null;
      }
    } catch (apiErr) {
      handleApiMutationError(apiErr, showToast, 'Gagal menambah stok barang di server.', 'tambahStokBarang');
    }

    const expectedStok = serverBarang?.stok !== undefined
      ? Number(serverBarang.stok)
      : ((Number(existingItem?.stok) || 0) + parsedJumlah);

    // 2. Sync ke Supabase HANYA jika Backend offline (!err.response)
    if (!backendHandled && isSupabaseConfigured() && existingItem) {
      const { error: dbErr } = await supabase.from('barang').update({ stok: expectedStok }).eq('id', parsedId);
      if (dbErr) {
        const dbMsg = dbErr.message || 'Gagal memperbarui stok barang di database.';
        showToast(dbMsg, 'error');
        throw new Error(dbMsg);
      }
    }

    let updatedItem = existingItem ? { ...existingItem, stok: expectedStok } : serverBarang;
    setBarang(prev => prev.map(b => {
      if (Number(b.id) === parsedId) {
        updatedItem = { ...b, ...(serverBarang || {}), stok: expectedStok };
        return updatedItem;
      }
      return b;
    }));

    if (updatedItem) {
      broadcastLiveSignal('barang_update', { id: parsedId, stok: updatedItem.stok });
    }

    showToast(`Stok ${updatedItem?.nama_barang || 'barang'} bertambah +${parsedJumlah} ${updatedItem?.satuan || 'pcs'}!`, "success");
  }, [barang, showToast, broadcastLiveSignal]);

  // CRUD Gudang (Barang dengan Pencegahan Duplikasi Item)
  const addBarang = useCallback(async (item) => {
    const cleanName = String(item.nama_barang || '').trim();
    if (!cleanName) return null;
    const incomingStok = parseInt(item.stok, 10) || 0;

    // 1. Cek apakah barang dengan nama yang sama persis sudah ada di gudang (Case-Insensitive)
    const existing = barang.find(b => String(b.nama_barang || '').trim().toLowerCase() === cleanName.toLowerCase());
    if (existing) {
      const newStok = (Number(existing.stok) || 0) + incomingStok;
      await updateBarang(existing.id, {
        stok: newStok,
        satuan: item.satuan || existing.satuan
      });
      return { ...existing, stok: newStok };
    }

    // 2. Jika barang benar-benar baru di katalog master
    const newId = barang.length > 0 ? Math.max(...barang.map(b => Number(b.id) || 0)) + 1 : 1;
    const newItem = {
      id: newId,
      nama_barang: cleanName,
      stok: incomingStok,
      satuan: item.satuan || "pcs",
      kategori: item.kategori || "Aksesoris"
    };

    // Jalur Utama: Sync ke Express Backend API (Express meng-insert ke Supabase & siar ke Telegram)
    let backendHandled = false;
    try {
      const res = await api.post('/barang', newItem);
      if (res.data?.success) {
        backendHandled = true;
        const realId = res.data?.data?.id || res.data?.data?.barang?.id;
        if (realId) newItem.id = realId;
      }
    } catch (apiErr) {
      handleApiMutationError(apiErr, showToast, 'Gagal menambahkan barang baru di server.', 'addBarang');
    }

    // Fallback Supabase HANYA jika backend offline (!err.response)
    if (!backendHandled && isSupabaseConfigured()) {
      const { data, error: dbErr } = await supabase.from('barang').insert([{
        nama_barang: newItem.nama_barang,
        stok: newItem.stok,
        satuan: newItem.satuan
      }]).select();

      if (dbErr) {
        const dbMsg = dbErr.message || 'Gagal menyimpan barang baru ke database.';
        showToast(dbMsg, 'error');
        throw new Error(dbMsg);
      }

      if (data && data.length > 0) {
        newItem.id = data[0].id;
      }
    }

    setBarang(prev => [newItem, ...prev.filter(b => Number(b.id) !== Number(newItem.id))]);
    broadcastLiveSignal('barang_tambah', newItem);
    showToast(`Barang '${cleanName}' berhasil ditambahkan ke inventaris!`, "success");
    return newItem;
  }, [barang, updateBarang, showToast, broadcastLiveSignal]);

  const deleteBarang = useCallback(async (id) => {
    const parsedId = parseInt(id, 10);
    const targetItem = barang.find(b => Number(b.id) === parsedId);

    // 1. Sync ke Express Backend API (Single Source of Truth)
    let backendHandled = false;
    try {
      const res = await api.delete(`/barang/${parsedId}`);
      if (res.data?.success) {
        backendHandled = true;
      }
    } catch (apiErr) {
      handleApiMutationError(apiErr, showToast, 'Gagal menghapus barang di server.', 'deleteBarang');
    }

    // 2. Sync ke Supabase HANYA jika Backend offline (!err.response)
    if (!backendHandled && isSupabaseConfigured()) {
      const { error: dbErr } = await supabase.from('barang').delete().eq('id', parsedId);
      if (dbErr) {
        const dbMsg = dbErr.message || 'Gagal menghapus barang dari database.';
        showToast(dbMsg, 'error');
        throw new Error(dbMsg);
      }
    }

    setBarang(prev => prev.filter(b => Number(b.id) !== parsedId));

    // Bersihkan SN audit jika item yang dihapus memiliki nomor seri / ONT
    if (targetItem?.nama_barang) {
      setOntSerials(prev => {
        const next = prev.filter(s => s.model?.toLowerCase() !== targetItem.nama_barang?.toLowerCase());
        try { localStorage.setItem('sto_ont_serials', JSON.stringify(next)); } catch {}
        return next;
      });
    }

    // Siarkan realtime penghapusan barang & audit SN terkait
    broadcastLiveSignal('barang_hapus', { id: parsedId, nama_barang: targetItem?.nama_barang });

    showToast("Barang dihapus dari inventaris gudang!", "info");
  }, [barang, showToast, broadcastLiveSignal]);

  // Manajemen Serial Number ONT Realtime
  const addOntSerials = useCallback((entries) => {
    if (!Array.isArray(entries) || entries.length === 0) return;
    setOntSerials(prev => {
      const next = [...entries, ...prev.filter(p => !entries.some(n => n.sn === p.sn))];
      try { localStorage.setItem('sto_ont_serials', JSON.stringify(next)); } catch {}
      return next;
    });
    broadcastLiveSignal('ont_serials_sync', entries);
  }, [broadcastLiveSignal]);

  const deleteOntSerial = useCallback((sn) => {
    if (!sn) return;
    setOntSerials(prev => {
      const next = prev.filter(s => s.sn !== sn);
      try { localStorage.setItem('sto_ont_serials', JSON.stringify(next)); } catch {}
      return next;
    });
    broadcastLiveSignal('ont_serial_deleted', { sn });
  }, [broadcastLiveSignal]);

  // CRUD Penugasan / Tiket (Tugas)
  const updateTugas = useCallback(async (id, updatedFields) => {
    const parsedId = parseInt(id, 10);

    // 1. Sync ke Express Backend API (Single Source of Truth)
    let backendHandled = false;
    let serverTugas = null;
    try {
      const res = await api.put(`/tugas/${parsedId}`, updatedFields);
      if (res.data?.success) {
        backendHandled = true;
        serverTugas = res.data?.data?.tugas || res.data?.data || null;
      }
    } catch (apiErr) {
      handleApiMutationError(apiErr, showToast, 'Gagal memperbarui tiket tugas di server.', 'updateTugas');
    }

    // 2. Sync ke Supabase HANYA jika Backend offline (!err.response) dengan whitelist kolom live public.tugas
    if (!backendHandled && isSupabaseConfigured()) {
      const sanitizedPayload = {};
      Object.entries(updatedFields || {}).forEach(([key, val]) => {
        if (TUGAS_VALID_COLUMNS.has(key) && val !== undefined) {
          sanitizedPayload[key] = val;
        }
      });

      if (Object.keys(sanitizedPayload).length > 0) {
        const { error: dbErr } = await supabase.from('tugas').update(sanitizedPayload).eq('id', parsedId);
        if (dbErr) {
          const dbMsg = dbErr.message || 'Gagal memperbarui tiket tugas di database.';
          showToast(dbMsg, 'error');
          throw new Error(dbMsg);
        }
      }
    }

    lastTugasMutationAtRef.current = Date.now();
    setTugas(prev => prev.map(t => Number(t.id) === parsedId ? { ...t, ...updatedFields, ...(serverTugas || {}) } : t));
    showToast(`Tiket #${parsedId} berhasil diperbarui!`, "success");
  }, [showToast]);

  const deleteTugas = useCallback(async (id) => {
    const parsedId = parseInt(id, 10);

    // 1. Sync ke Express Backend API (Single Source of Truth)
    let backendHandled = false;
    try {
      const res = await api.delete(`/tugas/${parsedId}`);
      if (res.data?.success) {
        backendHandled = true;
      }
    } catch (apiErr) {
      handleApiMutationError(apiErr, showToast, 'Gagal menghapus tiket tugas di server.', 'deleteTugas');
    }

    // 2. Sync ke Supabase HANYA jika Backend offline (!err.response)
    if (!backendHandled && isSupabaseConfigured()) {
      const { data: perms } = await supabase.from('permohonan').select('id').eq('tugas_id', parsedId);
      if (perms && perms.length > 0) {
        const permIds = perms.map(p => p.id);
        await supabase.from('detail_permohonan').delete().in('permohonan_id', permIds);
        await supabase.from('permohonan').delete().eq('tugas_id', parsedId);
      }
      const { error: dbErr } = await supabase.from('tugas').delete().eq('id', parsedId);
      if (dbErr) {
        const dbMsg = dbErr.message || 'Gagal menghapus tiket tugas di database.';
        showToast(dbMsg, 'error');
        throw new Error(dbMsg);
      }
    }

    lastTugasMutationAtRef.current = Date.now();
    lastPermohonanMutationAtRef.current = Date.now();
    setTugas(prev => prev.filter(t => Number(t.id) !== parsedId));
    setPermohonan(prev => prev.filter(p => Number(p.tugas_id) !== parsedId));

    try {
      const doneList = JSON.parse(localStorage.getItem('sto_done_tasks') || '[]');
      const nextDone = doneList.filter(dId => Number(dId) !== parsedId);
      localStorage.setItem('sto_done_tasks', JSON.stringify(nextDone));
    } catch {}

    broadcastLiveSignal('tugas_dihapus', { tugas_id: parsedId });
    showToast(`Tiket #${parsedId} berhasil dibatalkan / dihapus!`, "info");
  }, [broadcastLiveSignal, showToast]);

  const checkInTugas = useCallback(async (id, coords = {}) => {
    const parsedId = parseInt(id, 10);
    const lat = coords.latitude || -0.2289;
    const lng = coords.longitude || 100.6322;
    const waktu = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) + ' WIB';

    // 1. Jalur Utama: Express Backend API (Single Source of Truth + Guard tiket Done)
    let backendHandled = false;
    try {
      const res = await api.post(`/tugas/${parsedId}/checkin`, {
        latitude: lat,
        longitude: lng,
        teknisi_nama: currentUser?.nama_lengkap || 'Teknisi Lapangan'
      });
      if (res.data?.success) {
        backendHandled = true;
      }
    } catch (apiErr) {
      handleApiMutationError(apiErr, showToast, 'Gagal melakukan check-in tiket di server.', 'checkInTugas');
    }

    // 2. Fallback Supabase HANYA jika Backend offline (!err.response)
    if (!backendHandled && isSupabaseConfigured()) {
      const { error: dbErr } = await supabase.from('tugas').update({
        status: 'In-Progress'
      }).eq('id', parsedId);
      if (dbErr) {
        const dbMsg = dbErr.message || 'Gagal mencatat check-in ke database.';
        showToast(dbMsg, 'error');
        throw new Error(dbMsg);
      }
    }

    lastTugasMutationAtRef.current = Date.now();
    setTugas(prev => prev.map(t => Number(t.id) === parsedId ? {
      ...t,
      status: 'In-Progress',
      checkin: { lat, lng, time: waktu, verified: true }
    } : t));

    try {
      const checkinMap = JSON.parse(localStorage.getItem('sto_checkin_tasks') || '{}');
      checkinMap[parsedId] = { lat, lng, time: waktu, verified: true };
      localStorage.setItem('sto_checkin_tasks', JSON.stringify(checkinMap));
    } catch {}

    showToast(`GPS Aktif Terverifikasi! Anda telah sampai di lokasi kerja (${lat.toFixed(4)}, ${lng.toFixed(4)}) pk ${waktu}.`, 'success');

    broadcastLiveSignal('teknisi_checkin', {
      tugas_id: parsedId,
      lat,
      lng,
      waktu,
      teknisi_nama: currentUser?.nama_lengkap || 'Teknisi Lapangan'
    });
  }, [currentUser, broadcastLiveSignal, showToast]);

  const closeTugas = useCallback(async (id, closingData = {}) => {
    const parsedId = parseInt(id, 10);
    const targetTask = tugas.find(t => Number(t.id) === parsedId);
    const odpIdOrKode = closingData.odp_id || targetTask?.odp_id || targetTask?.odp_kode || 'ODP-PYK-FA/001';
    const proof = closingData.foto_ont || targetTask?.foto_bukti || 'https://images.unsplash.com/photo-1544717305-2782549b5136?w=600&auto=format&fit=crop&q=80';

    // 1. Jalur Utama: Panggil Express Backend API SEBELUM ubah state ODP/tugas
    let backendHandled = false;
    let srvOdpUpdated = null;
    let srvTugas = null;
    try {
      const res = await api.put(`/tugas/${parsedId}/close`, {
        ...closingData,
        odp_id: odpIdOrKode,
        pelanggan_nama: targetTask?.pelanggan_nama
      }, { timeout: 25000 });
      if (res.data?.success) {
        backendHandled = true;
        srvOdpUpdated = res.data?.data?.odp_updated || null;
        srvTugas = res.data?.data?.tugas || null;
      }
    } catch (apiErr) {
      handleApiMutationError(apiErr, showToast, 'Gagal menutup tiket di server.', 'closeTugas');
    }

    // 2. Fallback ke Supabase HANYA jika Backend offline (!err.response)
    if (!backendHandled && isSupabaseConfigured()) {
      const uploadedProof = proof
        ? await uploadDataUrlToSupabaseBucket(proof, `closing/tugas-${parsedId}-bukti-${Date.now()}.jpg`)
        : null;
      const parsedRedaman = (closingData.redaman_dbm !== undefined && closingData.redaman_dbm !== null && closingData.redaman_dbm !== '' && !Number.isNaN(parseFloat(closingData.redaman_dbm)))
        ? Math.round(parseFloat(closingData.redaman_dbm) * 100) / 100
        : null;

      const { error: dbErr } = await supabase.from('tugas').update({
        status: 'Done',
        foto_bukti: uploadedProof,
        sn_ont: closingData.sn_ont || null,
        redaman_dbm: parsedRedaman,
        waktu_selesai: new Date().toISOString()
      }).eq('id', parsedId);

      if (dbErr) {
        const dbMsg = dbErr.message || 'Gagal memperbarui status closing tugas di database.';
        showToast(dbMsg, 'error');
        throw new Error(dbMsg);
      }
    }

    if (srvOdpUpdated) {
      setOdp(prev => prev.map(o => Number(o.id) === Number(srvOdpUpdated.id) ? srvOdpUpdated : o));
    } else {
      setOdp(prev => prev.map(o => {
        const match = Number(o.id) === Number(odpIdOrKode) || o.kode_odp?.toUpperCase() === String(odpIdOrKode).toUpperCase();
        if (match) {
          const kapasitas = o.kapasitas_port || 8;
          const newPort = Math.min(kapasitas, (o.port_terpakai || 0) + 1);
          const ratio = newPort / kapasitas;
          const newStatus = ratio >= 1.0 ? 'Penuh' : ratio >= 0.7 ? 'Hampir Penuh' : 'Tersedia';
          return { ...o, port_terpakai: newPort, status: newStatus };
        }
        return o;
      }));
    }

    lastTugasMutationAtRef.current = Date.now();
    setTugas(prev => prev.map(t => Number(t.id) === parsedId ? {
      ...t,
      status: 'Done',
      sn_ont: srvTugas?.sn_ont || closingData.sn_ont || t.sn_ont || 'ZTEGC8B90112',
      sn_status: 'Active',
      redaman_dbm: (srvTugas?.redaman_dbm !== null && srvTugas?.redaman_dbm !== undefined) ? String(srvTugas.redaman_dbm) : (closingData.redaman_dbm || -18.5),
      foto_bukti: srvTugas?.foto_bukti || proof,
      foto_sn: srvTugas?.foto_sn || t.foto_sn,
      foto_opm: srvTugas?.foto_opm || t.foto_opm,
      foto_rumah: srvTugas?.foto_rumah || t.foto_rumah,
      foto_sisa: srvTugas?.foto_sisa ?? t.foto_sisa,
      waktu_selesai: formatClosingTimestamp(srvTugas?.waktu_selesai) || t.waktu_selesai,
      tanda_tangan_pelanggan: closingData.tanda_tangan_pelanggan,
      bastp_no: `BASTP/TA-PYK/2026/${String(parsedId).padStart(4, '0')}`,
      closed_at: new Date().toISOString()
    } : t));

    broadcastLiveSignal('tugas_selesai', {
      tugas_id: parsedId,
      status: 'Done',
      sn_ont: srvTugas?.sn_ont || closingData.sn_ont || null,
      foto_bukti: srvTugas?.foto_bukti || proof,
      foto_sn: srvTugas?.foto_sn || null,
      foto_opm: srvTugas?.foto_opm || null,
      foto_rumah: srvTugas?.foto_rumah || null,
      foto_sisa: srvTugas?.foto_sisa ?? null,
      redaman_dbm: (srvTugas?.redaman_dbm !== null && srvTugas?.redaman_dbm !== undefined) ? String(srvTugas.redaman_dbm) : (closingData.redaman_dbm || null),
      waktu_selesai: srvTugas?.waktu_selesai || null,
      odp_updated: srvOdpUpdated || null
    });

    try {
      const doneList = JSON.parse(localStorage.getItem('sto_done_tasks') || '[]');
      if (!doneList.includes(parsedId)) {
        doneList.push(parsedId);
        localStorage.setItem('sto_done_tasks', JSON.stringify(doneList));
      }
    } catch {}

    showToast(`🔥 Tiket #${parsedId} Resmi Ditutup (Selesai)! Port ODP bertambah & WebGIS telah diperbarui!`, 'success');
  }, [tugas, broadcastLiveSignal, showToast]);

  // CRUD WebGIS ODP (Optical Distribution Point)
  const addOdp = useCallback(async (odpData) => {
    const newId = odp.length > 0 ? Math.max(...odp.map(o => Number(o.id) || 0)) + 1 : 1;
    const newOdpItem = {
      id: newId,
      kode_odp: (odpData.kode_odp || `ODP-PYK-FA/${String(newId).padStart(3, '0')}`).toUpperCase().trim(),
      nama_lokasi: odpData.nama_lokasi || 'Titik Distribusi ODP Payakumbuh',
      latitude: parseFloat(odpData.latitude) || STO_COORDINATES.lat,
      longitude: parseFloat(odpData.longitude) || STO_COORDINATES.lng,
      kapasitas_port: parseInt(odpData.kapasitas_port, 10) || 8,
      port_terpakai: parseInt(odpData.port_terpakai, 10) || 0,
      redaman_dbm: parseFloat(odpData.redaman_dbm) || -18.5,
      status: odpData.status || 'Tersedia',
      keterangan: odpData.keterangan || ''
    };

    // 1. Jalur Utama: Sync ke Express Backend API (Express meng-insert ke Supabase)
    let backendHandled = false;
    try {
      const res = await api.post('/odp', newOdpItem);
      if (res.data?.success) {
        backendHandled = true;
        const realId = res.data?.data?.id || res.data?.data?.odp?.id;
        if (realId) newOdpItem.id = realId;
      }
    } catch (apiErr) {
      handleApiMutationError(apiErr, showToast, 'Gagal mendaftarkan titik ODP baru di server.', 'addOdp');
    }

    // 2. Direct Supabase Fallback HANYA jika Backend offline (!err.response)
    if (!backendHandled && isSupabaseConfigured()) {
      const supabasePayload = {
        kode_odp: newOdpItem.kode_odp,
        alamat: newOdpItem.alamat || newOdpItem.nama_lokasi || 'Koto Nan IV Payakumbuh',
        latitude: newOdpItem.latitude,
        longitude: newOdpItem.longitude,
        kapasitas_port: newOdpItem.kapasitas_port,
        port_terpakai: newOdpItem.port_terpakai,
        status: newOdpItem.status
      };

      const { data, error: dbErr } = await supabase.from('odp').insert([supabasePayload]).select();
      if (dbErr) {
        const dbMsg = dbErr.message || 'Gagal menyimpan titik ODP ke database.';
        showToast(dbMsg, 'error');
        throw new Error(dbMsg);
      }
      if (data && data.length > 0) {
        newOdpItem.id = data[0].id;
        newOdpItem.alamat = data[0].alamat;
        newOdpItem.nama_lokasi = data[0].alamat;
      }
    }

    setOdp(prev => [newOdpItem, ...prev.filter(o => Number(o.id) !== Number(newOdpItem.id))]);
    showToast(`Titik ODP '${newOdpItem.kode_odp}' berhasil didaftarkan ke WebGIS!`, "success");
    return newOdpItem;
  }, [odp, showToast]);

  const updateOdp = useCallback(async (id, updatedFields) => {
    const parsedId = parseInt(id, 10);

    // 1. Sync ke Express Backend API (Single Source of Truth)
    let backendHandled = false;
    try {
      const res = await api.put(`/odp/${parsedId}`, updatedFields);
      if (res.data?.success) {
        backendHandled = true;
      }
    } catch (apiErr) {
      handleApiMutationError(apiErr, showToast, 'Gagal memperbarui titik ODP di server.', 'updateOdp');
    }

    // 2. Fallback Supabase HANYA jika Backend offline (!err.response)
    if (!backendHandled && isSupabaseConfigured()) {
      const supabaseUpdate = {};
      if (updatedFields.kode_odp !== undefined) supabaseUpdate.kode_odp = updatedFields.kode_odp;
      if (updatedFields.alamat !== undefined) supabaseUpdate.alamat = updatedFields.alamat;
      if (updatedFields.nama_lokasi !== undefined && !supabaseUpdate.alamat) supabaseUpdate.alamat = updatedFields.nama_lokasi;
      if (updatedFields.latitude !== undefined) supabaseUpdate.latitude = parseFloat(updatedFields.latitude);
      if (updatedFields.longitude !== undefined) supabaseUpdate.longitude = parseFloat(updatedFields.longitude);
      if (updatedFields.kapasitas_port !== undefined) supabaseUpdate.kapasitas_port = parseInt(updatedFields.kapasitas_port, 10);
      if (updatedFields.port_terpakai !== undefined) supabaseUpdate.port_terpakai = parseInt(updatedFields.port_terpakai, 10);
      if (updatedFields.status !== undefined) supabaseUpdate.status = updatedFields.status;

      const { error: dbErr } = await supabase.from('odp').update(supabaseUpdate).eq('id', parsedId);
      if (dbErr) {
        const dbMsg = dbErr.message || 'Gagal memperbarui titik ODP di database.';
        showToast(dbMsg, 'error');
        throw new Error(dbMsg);
      }
    }

    setOdp(prev => prev.map(o => Number(o.id) === parsedId ? { ...o, ...updatedFields } : o));
    showToast("Data titik ODP berhasil diperbarui!", "success");
  }, [showToast]);

  const deleteOdp = useCallback(async (id) => {
    const parsedId = parseInt(id, 10);

    // 1. Sync ke Express Backend API (Single Source of Truth)
    let backendHandled = false;
    try {
      const res = await api.delete(`/odp/${parsedId}`);
      if (res.data?.success) {
        backendHandled = true;
      }
    } catch (apiErr) {
      handleApiMutationError(apiErr, showToast, 'Gagal menghapus titik ODP di server.', 'deleteOdp');
    }

    // 2. Fallback Supabase HANYA jika Backend offline (!err.response)
    if (!backendHandled && isSupabaseConfigured()) {
      const { error: dbErr } = await supabase.from('odp').delete().eq('id', parsedId);
      if (dbErr) {
        const dbMsg = dbErr.message || 'Gagal menghapus titik ODP dari database.';
        showToast(dbMsg, 'error');
        throw new Error(dbMsg);
      }
    }

    setOdp(prev => prev.filter(o => Number(o.id) !== parsedId));
    showToast("Titik ODP berhasil dihapus dari WebGIS!", "info");
  }, [showToast]);

  // User Management & Verifikasi Registrasi Pegawai STO
  const addUser = useCallback(async (userData) => {
    const newId = users.length > 0 ? Math.max(...users.map(u => Number(u.id) || 0)) + 1 : 1;
    const isCodeValid = userData.auth_code?.trim() === STO_CORPORATE_TOKEN || userData.auth_code?.trim() === 'STO2026';
    const statusVerifikasi = userData.status_verifikasi || (isCodeValid ? 'Verified' : 'Pending Approval');

    const newUser = {
      id: newId,
      nama_lengkap: userData.nama_lengkap,
      email: userData.email.toLowerCase().trim(),
      password: userData.password || 'password123',
      role: userData.role || 'teknisi',
      status_verifikasi: statusVerifikasi,
      nik_pegawai: userData.nik_pegawai || `NIK-TA-${newId}`,
      jabatan: userData.role === 'pimpinan'
        ? 'Manager STO Wilayah'
        : userData.role === 'gudang'
        ? 'Staff Logistik & Inventaris'
        : 'Teknisi Lapangan'
    };

    // 1. Registrasi via Backend API STO agar password otomatis dienkripsi Bcrypt
    let registeredViaBackend = false;
    try {
      const res = await api.post('/auth/register', {
        nama_lengkap: newUser.nama_lengkap,
        email: newUser.email,
        password: newUser.password,
        role: newUser.role,
        status_verifikasi: statusVerifikasi
      });
      if (res.data?.success && res.data?.data?.user) {
        const backendUser = res.data.data.user;
        newUser.id = backendUser.id;
        newUser.status_verifikasi = backendUser.status_verifikasi || statusVerifikasi;
        registeredViaBackend = true;
      }
    } catch (backendErr) {
      handleApiMutationError(backendErr, showToast, 'Gagal mendaftarkan akun pegawai di server.', 'addUser');
    }

    // 2. Fallback insert langsung ke Supabase HANYA jika backend offline (!err.response)
    if (!registeredViaBackend && isSupabaseConfigured()) {
      const { data, error: dbErr } = await supabase.from('users').insert([{
        nama_lengkap: newUser.nama_lengkap,
        email: newUser.email,
        password: newUser.password,
        role: newUser.role,
        status_verifikasi: statusVerifikasi
      }]).select();

      if (dbErr) {
        const dbMsg = dbErr.message || 'Gagal mendaftarkan akun pegawai ke database.';
        showToast(dbMsg, 'error');
        throw new Error(dbMsg);
      }

      if (data && data.length > 0) {
        newUser.id = data[0].id;
        newUser.status_verifikasi = data[0].status_verifikasi || statusVerifikasi;
      }
    }

    setUsers(prev => dedupeUsersById([...prev, newUser]));

    if (statusVerifikasi === 'Verified') {
      showToast(`Akun ${newUser.nama_lengkap} (${newUser.role}) berhasil didaftarkan dan terverifikasi!`, 'success');
    } else {
      showToast(`Pendaftaran akun ${newUser.nama_lengkap} berhasil dikirim! Menunggu persetujuan Pimpinan STO.`, 'info');
    }

    return newUser;
  }, [users, showToast]);

  const approveUser = useCallback(async (userId) => {
    const parsedId = parseInt(userId, 10);
    if (isNaN(parsedId) || parsedId <= 0) {
      const msg = 'ID akun pegawai tidak valid.';
      showToast(msg, 'error');
      throw new Error(msg);
    }
    const target = users.find(u => Number(u.id) === parsedId);

    // 1. Jalur Utama: Backend Express API (Single Source of Truth)
    let backendHandled = false;
    let serverUser = null;
    try {
      const res = await api.patch(`/users/${parsedId}`, { status_verifikasi: 'Verified' });
      if (res.data?.success) {
        backendHandled = true;
        serverUser = res.data?.data?.user || res.data?.data || null;
      }
    } catch (apiErr) {
      handleApiMutationError(apiErr, showToast, 'Gagal menyetujui akun pegawai di server.', 'approveUser');
    }

    // 2. Fallback Offline ONLY: hanya bila backend unreachable (!err.response)
    if (!backendHandled && isSupabaseConfigured()) {
      const { data: uData, error: dbErr } = await supabase
        .from('users')
        .update({ status_verifikasi: 'Verified' })
        .eq('id', parsedId)
        .select('id, nama_lengkap, email, role, status_verifikasi, telegram_chat_id, username_telegram')
        .single();
      if (dbErr) {
        const dbMsg = dbErr.message || 'Gagal memperbarui status verifikasi akun di database.';
        showToast(dbMsg, 'error');
        throw new Error(dbMsg);
      }
      serverUser = uData || null;
    }

    setUsers(prev => {
      const updated = prev.map(u => {
        if (Number(u.id) === parsedId) {
          return { ...u, ...(serverUser || {}), status_verifikasi: 'Verified' };
        }
        return u;
      });
      try { localStorage.setItem('sto_users', JSON.stringify(updated)); } catch {}
      return updated;
    });

    broadcastLiveSignal('user_updated', { id: parsedId, status_verifikasi: 'Verified' });
    showToast(`Akun ${target?.nama_lengkap || `#${parsedId}`} berhasil DISETUJUI & diverifikasi Pimpinan!`, 'success');
    return serverUser || true;
  }, [users, showToast, broadcastLiveSignal]);

  const rejectUser = useCallback(async (userId) => {
    const parsedId = parseInt(userId, 10);
    if (isNaN(parsedId) || parsedId <= 0) {
      const msg = 'ID akun pegawai tidak valid.';
      showToast(msg, 'error');
      throw new Error(msg);
    }
    const target = users.find(u => Number(u.id) === parsedId);

    // 1. Jalur Utama: Backend Express API (Single Source of Truth)
    let backendHandled = false;
    try {
      const res = await api.delete(`/users/${parsedId}`);
      if (res.data?.success) {
        backendHandled = true;
      }
    } catch (apiErr) {
      handleApiMutationError(apiErr, showToast, 'Gagal menghapus akun pegawai di server.', 'rejectUser');
    }

    // 2. Fallback Offline ONLY: hanya bila backend unreachable (!err.response)
    if (!backendHandled && isSupabaseConfigured()) {
      const { error: dbErr } = await supabase.from('users').delete().eq('id', parsedId);
      if (dbErr) {
        const dbMsg = dbErr.message || 'Gagal menghapus akun pegawai dari database.';
        showToast(dbMsg, 'error');
        throw new Error(dbMsg);
      }
    }

    setUsers(prev => {
      const updated = prev.filter(u => Number(u.id) !== parsedId);
      try { localStorage.setItem('sto_users', JSON.stringify(updated)); } catch {}
      return updated;
    });

    broadcastLiveSignal('user_deleted', { id: parsedId });
    showToast(`Akun ${target?.nama_lengkap || `#${parsedId}`} berhasil dihapus permanen dari sistem & database!`, 'info');
    return true;
  }, [users, showToast, broadcastLiveSignal]);

  const removeGpsEntry = useCallback((teknisiId) => {
    const parsedId = parseInt(teknisiId, 10);
    setTrackingGps(prev => prev.filter(g => Number(g.teknisi_id) !== parsedId));
    showToast(`Teknisi #${parsedId} berhasil dihapus dari tim lapangan`, 'info');
  }, [showToast]);

  const resetGpsTracking = useCallback(() => {
    localStorage.removeItem('sto_trackingGps');
    setTrackingGps(initialTrackingGps);
    showToast('Seluruh data GPS armada berhasil di-reset dan dibersihkan dari duplikasi!', 'success');
  }, [showToast]);

  // Reset State to Default Factory
  const resetToFactoryDefault = useCallback(() => {
    localStorage.clear();
    setUsers(initialUsers);
    setBarang(initialBarang);
    setTugas(initialTugas);
    setPermohonan(initialPermohonan);
    setDetailPermohonan(initialDetailPermohonan);
    setTrackingGps(initialTrackingGps);
    setOdp(initialOdp);
    setCurrentUser(initialUsers[0]);
    setCurrentView('pimpinan');
    showToast("Semua data berhasil direset ke pengaturan awal pabrik!", "info");
  }, [showToast]);

  // =========================================================================
  // MEMOIZED HIGH-PERFORMANCE COMPUTATIONS (useMemo)
  // =========================================================================
  const openTasks = useMemo(() => {
    return tugas.filter(t => {
      const s = String(t.status || '').toLowerCase().trim();
      return s === 'open' || s === 'menunggu';
    });
  }, [tugas]);

  const myActiveTasks = useMemo(() => {
    if (!currentUser?.id) return [];
    return tugas.filter(t => {
      const isMyTask = Number(t.teknisi_id) === Number(currentUser.id);
      const s = String(t.status || '').toLowerCase().trim();
      return isMyTask && (s === 'progress' || s === 'in_progress' || s === 'in-progress' || s === 'assigned' || s === 'menunggu_material' || s === 'pengerjaan');
    });
  }, [tugas, currentUser?.id]);

  const doneTasks = useMemo(() => {
    return tugas.filter(t => {
      const s = String(t.status || '').toLowerCase().trim();
      return s === 'done' || s === 'closed' || s === 'selesai';
    });
  }, [tugas]);

  const stokKritis = useMemo(() => {
    return barang.filter(b => (Number(b.stok) || 0) <= 10);
  }, [barang]);

  // Direktori Pelanggan & Aset Terpasang 100% murni dari data riil tugas + odp + permohonan (tanpa data dummy/billing)
  const pelanggan = useMemo(() => {
    const asetMap = new Map();

    (tugas || []).forEach((t) => {
      if (!t || t.id === undefined || t.id === null) return;
      const tugasKey = String(t.id);
      if (asetMap.has(tugasKey)) return;

      const cust = parseTaskDetails(t);
      const rawStatus = String(t.status || '').toLowerCase().trim();
      const isDone = rawStatus === 'done' || rawStatus === 'closed' || rawStatus === 'selesai';
      const isProgress = ['progress', 'in-progress', 'in_progress', 'pengerjaan', 'assigned', 'material_approved', 'menunggu_material', 'bastp_ready'].includes(rawStatus);

      const statusKategori = isDone ? 'done' : isProgress ? 'progress' : 'waiting';
      const statusLabel = isDone ? 'Terpasang / Selesai' : isProgress ? 'Dalam Pengerjaan' : 'Menunggu';

      const matchedOdp = (odp || []).find(o =>
        (t.odp_id !== null && t.odp_id !== undefined && String(o.id) === String(t.odp_id)) ||
        (t.odp_kode && o.kode_odp && String(o.kode_odp).toLowerCase() === String(t.odp_kode).toLowerCase())
      );

      const odpLat = Number(matchedOdp?.latitude);
      const odpLng = Number(matchedOdp?.longitude);
      const hasValidOdpCoords =
        Boolean(matchedOdp) &&
        matchedOdp.latitude !== null &&
        matchedOdp.latitude !== undefined &&
        matchedOdp.longitude !== null &&
        matchedOdp.longitude !== undefined &&
        Number.isFinite(odpLat) &&
        Number.isFinite(odpLng) &&
        !(odpLat === 0 && odpLng === 0);

      const rawTaskLat = t.target_lat ?? t.latitude;
      const rawTaskLng = t.target_lng ?? t.longitude;
      const taskLat = Number(rawTaskLat);
      const taskLng = Number(rawTaskLng);
      const hasValidTaskCoords =
        rawTaskLat !== undefined &&
        rawTaskLat !== null &&
        String(rawTaskLat).trim() !== '' &&
        rawTaskLng !== undefined &&
        rawTaskLng !== null &&
        String(rawTaskLng).trim() !== '' &&
        Number.isFinite(taskLat) &&
        Number.isFinite(taskLng) &&
        !(taskLat === 0 && taskLng === 0);

      const relatedPerms = (permohonan || []).filter(p =>
        p.status !== 'Rejected' &&
        ((Array.isArray(p.tugas_ids) && p.tugas_ids.map(Number).includes(Number(t.id))) || Number(p.tugas_id) === Number(t.id))
      );

      let ontModelFromPerm = null;
      for (const perm of relatedPerms) {
        const permDetails = (detailPermohonan || []).filter(d => Number(d.permohonan_id) === Number(perm.id));
        for (const d of permDetails) {
          const item = (barang || []).find(b => Number(b.id) === Number(d.barang_id));
          const itemName = String(item?.nama_barang || '');
          const lowName = itemName.toLowerCase();
          if (lowName.includes('ont') || lowName.includes('modem') || lowName.includes('zte') || lowName.includes('huawei') || lowName.includes('fiberhome')) {
            ontModelFromPerm = itemName;
            break;
          }
        }
        if (ontModelFromPerm) break;
      }

      const rawSn = t.sn_ont !== undefined && t.sn_ont !== null ? String(t.sn_ont).trim() : '';
      const cleanSn = rawSn && rawSn !== '-' ? rawSn : null;

      const rawPort = t.port_odp !== undefined && t.port_odp !== null ? String(t.port_odp).trim() : '';
      const cleanPort = rawPort && rawPort !== '-' ? rawPort : null;

      const resolvedOdpLabel =
        matchedOdp?.kode_odp ||
        (t.odp_kode && String(t.odp_kode).trim()) ||
        (t.odp_id !== null && t.odp_id !== undefined && String(t.odp_id).trim() !== '' ? `ODP #${t.odp_id}` : null);

      const resolvedName =
        (cust.name && cust.name !== 'Pelanggan STO' && cust.name !== 'Pelanggan Telkom')
          ? cust.name
          : (t.pelanggan_nama && !String(t.pelanggan_nama).toLowerCase().includes('pelanggan belum')
              ? t.pelanggan_nama
              : `Pelanggan Tiket #${t.id}`);

      asetMap.set(tugasKey, {
        id: Number(t.id) || t.id,
        tugas_id: Number(t.id) || t.id,
        referensi_tiket: `Tiket #${t.id}`,
        nama: resolvedName,
        no_telp: cust.telp || (t.pelanggan_telp ? String(t.pelanggan_telp).trim() : '') || '-',
        alamat: cust.address || t.lokasi || '-',
        raw_lokasi: t.lokasi || '',
        patokan: cust.note || null,
        jenis_kerja: t.jenis_kerja || '-',
        teknisi_id: t.teknisi_id ?? null,
        odp_id: matchedOdp?.id ?? t.odp_id ?? null,
        odp_terhubung: resolvedOdpLabel,
        port_odp: cleanPort,
        sn_ont: cleanSn,
        model_ont: t.assigned_model_ont || t.model_ont || ontModelFromPerm || (cleanSn ? 'Modem ONT Terpasang' : null),
        redaman_dbm: (t.redaman_dbm !== undefined && t.redaman_dbm !== null && String(t.redaman_dbm).trim() !== '' && String(t.redaman_dbm).trim() !== '-')
          ? String(t.redaman_dbm).trim()
          : null,
        status: t.status || 'menunggu',
        status_kategori: statusKategori,
        status_label: statusLabel,
        waktu_selesai: formatClosingTimestamp(t.waktu_selesai) || null,
        catatan_selesai: t.catatan_selesai || null,
        foto_rumah: t.foto_rumah || t.foto_bukti || null,
        foto_sn: t.foto_sn || null,
        foto_opm: t.foto_opm || null,
        latitude: hasValidOdpCoords ? odpLat : (hasValidTaskCoords ? taskLat : null),
        longitude: hasValidOdpCoords ? odpLng : (hasValidTaskCoords ? taskLng : null),
        has_valid_odp: hasValidOdpCoords && Boolean(matchedOdp?.id),
        has_valid_coords: hasValidOdpCoords || hasValidTaskCoords
      });
    });

    return Array.from(asetMap.values());
  }, [tugas, odp, permohonan, detailPermohonan, barang]);

  const summaryKpi = useMemo(() => {
    const totalTugas = tugas.length;
    const totalDone = doneTasks.length;
    const totalOpen = openTasks.length;
    const totalProgress = tugas.filter(t => {
      const s = String(t.status || '').toLowerCase().trim();
      return s === 'progress' || s === 'in_progress' || s === 'in-progress';
    }).length;
    const totalPermohonanPending = permohonan.filter(p => p.status === 'Pending').length;
    const totalPermohonanApproved = permohonan.filter(p => p.status === 'Approved').length;
    const totalBarangKritis = stokKritis.length;

    return {
      totalTugas,
      totalDone,
      totalOpen,
      totalProgress,
      persentaseSelesai: totalTugas > 0 ? Math.round((totalDone / totalTugas) * 100) : 0,
      totalPermohonanPending,
      totalPermohonanApproved,
      totalBarangKritis
    };
  }, [tugas, doneTasks.length, openTasks.length, permohonan, stokKritis.length]);

  // =========================================================================
  // MEMOIZED CONTEXT VALUE OBJECT
  // =========================================================================
  const contextValue = useMemo(() => ({
    isOnline,
    syncStatus,
    lastSyncedAt,
    refreshData: fetchRealData,
    sidebarCollapsed,
    setSidebarCollapsed,
    toggleSidebar,
    currentUser,
    setCurrentUser,
    currentView,
    setCurrentView,
    users,
    setUsers,
    addUser,
    approveUser,
    rejectUser,
    STO_CORPORATE_TOKEN,
    pelanggan,
    setPelanggan,
    saldoTeknisi,
    setSaldoTeknisi,
    barang,
    tugas,
    setTugas,
    claimTugas,
    checkInTugas,
    closeTugas,
    updateTugas,
    deleteTugas,
    permohonan,
    detailPermohonan,
    trackingGps,
    odp,
    setOdp,
    addOdp,
    updateOdp,
    deleteOdp,
    STO_COORDINATES,
    notification,
    setNotification,
    showToast,
    login,
    loginAsRole,
    logout,
    createTugas,
    requestMaterial,
    approveMaterial,
    rejectMaterial,
    releaseMaterial,
    updateGpsLocation,
    simulateTechnicianStep,
    removeGpsEntry,
    resetGpsTracking,
    finishTugas,
    addBarang,
    updateBarang,
    tambahStokBarang,
    deleteBarang,
    ontSerials,
    addOntSerials,
    deleteOntSerial,
    resetToFactoryDefault,
    // Memoized helpers for child components
    openTasks,
    myActiveTasks,
    doneTasks,
    stokKritis,
    summaryKpi
  }), [
    isOnline,
    syncStatus,
    lastSyncedAt,
    fetchRealData,
    sidebarCollapsed,
    toggleSidebar,
    currentUser,
    currentView,
    users,
    addUser,
    approveUser,
    rejectUser,
    pelanggan,
    saldoTeknisi,
    barang,
    tugas,
    setTugas,
    claimTugas,
    checkInTugas,
    closeTugas,
    updateTugas,
    deleteTugas,
    permohonan,
    detailPermohonan,
    trackingGps,
    odp,
    addOdp,
    updateOdp,
    deleteOdp,
    notification,
    showToast,
    login,
    loginAsRole,
    logout,
    createTugas,
    requestMaterial,
    approveMaterial,
    rejectMaterial,
    releaseMaterial,
    updateGpsLocation,
    simulateTechnicianStep,
    removeGpsEntry,
    resetGpsTracking,
    finishTugas,
    addBarang,
    updateBarang,
    tambahStokBarang,
    deleteBarang,
    ontSerials,
    addOntSerials,
    deleteOntSerial,
    resetToFactoryDefault,
    openTasks,
    myActiveTasks,
    doneTasks,
    stokKritis,
    summaryKpi
  ]);

  return (
    <AppContext.Provider value={contextValue}>
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
}
