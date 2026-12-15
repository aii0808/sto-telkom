/**
 * ============================================================================
 * KOMPONEN: WebGISMap (Peta Geospasial Infrastruktur Jaringan STO Telkom Akses)
 * ============================================================================
 * Standar WebGIS Resmi Pemetaan Infrastruktur Fiber Optic Payakumbuh:
 * 1. Peta terpusat di Kantor STO Telkom Akses Payakumbuh (Koto Nan IV).
 * 2. Menampilkan sebaran titik ODP (Optical Distribution Point) Telkom Akses.
 * 3. Indikator kapasitas port ODP (Tersedia, Hampir Penuh, Penuh, Maintenance).
 * 4. PENGELOMPOKAN (GROUPING) TITIK ODP BERDASARKAN WILAYAH KERJA & STATUS.
 * 5. CRUD LENGKAP ODP OLEH PIMPINAN (Tambah via Pinpoint/Form, Edit, Hapus)
 *    tersinkronisasi langsung ke tabel 'odp' di Supabase Cloud.
 * 6. Bebas dari kabel distribusi, murni fokus pada aset titik ODP lapangan.
 * ============================================================================
 */

import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import '../leaflet-setup';
import L from 'leaflet';
import 'leaflet.markercluster';
import 'leaflet.markercluster/dist/MarkerCluster.css';
import 'leaflet.markercluster/dist/MarkerCluster.Default.css';
import { useApp } from '../context/AppContext';
import { useTheme } from '../context/ThemeContext';
import { parseTaskDetails } from '../utils/taskFormatter';
import {
  Layers,
  Check,
  MapPin,
  Plus,
  Filter,
  X,
  Edit2,
  Trash2,
  FolderTree,
  ChevronRight,
  ChevronLeft,
  ChevronDown,
  Compass,
  Maximize2,
  Minimize2,
  Network,
  Crosshair,
  User,
  Radio,
  Wrench
} from 'lucide-react';

// Konfigurasi jenis pekerjaan, warna, bentuk penanda, dan badge
export function getTaskTypeConfig(jenisKerja = '') {
  const str = (jenisKerja || '').toLowerCase();

  if (str.includes('pasang baru') || str.includes('psb')) {
    return {
      type: 'Pasang Baru',
      code: 'PSB',
      badgeText: 'PASANG BARU',
      badgeBg: 'bg-sky-500/20 text-sky-400 border-sky-500/30',
      shapeClass: 'marker-shape-diamond',
      bgColor: '#0284c7',
      borderColor: '#7dd3fc',
      bgTw: 'bg-sky-600',
      borderTw: 'border-sky-300',
      textColor: 'text-sky-400',
      lineColor: '#0284c7'
    };
  }

  if (str.includes('kabel putus') || str.includes('cut') || str.includes('fo cut')) {
    return {
      type: 'Kabel Putus',
      code: 'CUT',
      badgeText: 'KABEL PUTUS',
      badgeBg: 'bg-purple-500/20 text-purple-400 border-purple-500/30',
      shapeClass: 'marker-shape-octagon',
      bgColor: '#9333ea',
      borderColor: '#d8b4fe',
      bgTw: 'bg-purple-600',
      borderTw: 'border-purple-300',
      textColor: 'text-purple-400',
      lineColor: '#9333ea'
    };
  }

  if (str.includes('gangguan') || str.includes('los') || str.includes('repair')) {
    return {
      type: 'Gangguan',
      code: 'LOS',
      badgeText: 'GANGGUAN (LOS)',
      badgeBg: 'bg-rose-500/20 text-rose-400 border-rose-500/30',
      shapeClass: 'marker-shape-triangle',
      bgColor: '#e11d48',
      borderColor: '#fca5a5',
      bgTw: 'bg-rose-600',
      borderTw: 'border-rose-300',
      textColor: 'text-rose-400',
      lineColor: '#e11d48'
    };
  }

  if (str.includes('perbaikan') || str.includes('maintenance')) {
    return {
      type: 'Perbaikan',
      code: 'PBK',
      badgeText: 'PERBAIKAN',
      badgeBg: 'bg-amber-500/20 text-amber-400 border-amber-500/30',
      shapeClass: 'marker-shape-squircle',
      bgColor: '#d97706',
      borderColor: '#fde68a',
      bgTw: 'bg-amber-500',
      borderTw: 'border-amber-300',
      textColor: 'text-amber-400',
      lineColor: '#d97706'
    };
  }

  if (str.includes('odp') || str.includes('splitter')) {
    return {
      type: 'ODP',
      code: 'ODP',
      badgeText: 'ODP / SPLITTER',
      badgeBg: 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30',
      shapeClass: 'marker-shape-squircle',
      bgColor: '#059669',
      borderColor: '#6ee7b7',
      bgTw: 'bg-emerald-600',
      borderTw: 'border-emerald-300',
      textColor: 'text-emerald-400',
      lineColor: '#059669'
    };
  }

  return {
    type: 'Siaga',
    code: 'SBY',
    badgeText: 'SIAGA STO',
    badgeBg: 'bg-slate-700/40 text-slate-400 border-slate-600/40',
    shapeClass: 'rounded-full',
    bgColor: '#475569',
    borderColor: '#94a3b8',
    bgTw: 'bg-slate-700',
    borderTw: 'border-slate-400',
    textColor: 'text-slate-300',
    lineColor: '#64748b'
  };
}

// Layer Peta Resmi (Google Satellite Hybrid, Esri Satellite + Street Label, Carto Voyager, Carto Dark, Esri Topo)
const MAP_LAYERS = {
  satellite: {
    id: 'satellite',
    name: 'Satelit Hybrid',
    desc: 'Citra Satelit & Street Label Jalan (Google Hybrid)',
    url: 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
    attribution: '&copy; Google Maps Satelit & Label',
    maxZoom: 20
  },
  satellite_street_label: {
    id: 'satellite_street_label',
    name: 'Satelit + Street Label HD',
    desc: 'Citra Satelit Esri + Street Label Jalan Transparan',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    labelUrl: 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
    attribution: '&copy; Esri & OpenStreetMap',
    maxZoom: 19
  },
  street: {
    id: 'street',
    name: 'Street View',
    desc: 'Peta Jalan & Bangunan Jelas (Carto Voyager)',
    url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
    attribution: '&copy; CARTO &copy; OpenStreetMap',
    maxZoom: 19
  },
  osm: {
    id: 'osm',
    name: 'OpenStreetMap',
    desc: 'Peta Jalan Lengkap (OSM)',
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; OpenStreetMap contributors',
    maxZoom: 19
  },
  dark: {
    id: 'dark',
    name: 'Dark Matter',
    desc: 'Mode Gelap Kontras Tinggi (Carto Dark)',
    url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
    attribution: '&copy; CARTO &copy; OpenStreetMap',
    maxZoom: 19
  },
  topo: {
    id: 'topo',
    name: 'Topografi',
    desc: 'Kontur Wilayah & Ketinggian (Esri Topo)',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri &mdash; Topo Map',
    maxZoom: 18
  }
};

// Koordinat presisi Kantor Sentral STO Telkom Payakumbuh
const DEFAULT_STO_LAT = -0.22850173785448868;
const DEFAULT_STO_LNG = 100.62448065434566;

// Helper sanitasi HTML ketat untuk mencegah Stored XSS & rusak akibat karakter kutip (', ", <, >) di Leaflet popup/tooltip
function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Helper validasi koordinat GPS aman (-90 s/d 90 dan -180 s/d 180, bukan 0,0)
export function isValidCoord(lat, lng) {
  const pLat = parseFloat(String(lat).replace(',', '.'));
  const pLng = parseFloat(String(lng).replace(',', '.'));
  return (
    !isNaN(pLat) &&
    !isNaN(pLng) &&
    pLat >= -90 &&
    pLat <= 90 &&
    pLng >= -180 &&
    pLng <= 180 &&
    (pLat !== 0 || pLng !== 0)
  );
}

// Helper konversi string koordinat (koma -> titik, presisi 6 digit float aman)
export function parseGpsCoord(val, fallback = 0) {
  if (val === null || val === undefined || val === '') return fallback;
  const str = String(val).replace(',', '.').trim();
  const num = parseFloat(str);
  return isNaN(num) ? fallback : Number(num.toFixed(6));
}

// Helper menentukan zona wilayah ODP
function getOdpWilayah(point) {
  const loc = (point.alamat || point.nama_lokasi || '').toLowerCase();
  if (loc.includes('koto nan iv') || loc.includes('soekarno')) return 'Koto Nan IV (Sentral STO)';
  if (loc.includes('balai nan duo')) return 'Balai Nan Duo (Payakumbuh Barat)';
  if (loc.includes('sudirman') || loc.includes('labuh basilang')) return 'Labuh Basilang & Ruko';
  if (loc.includes('pasar ibuh') || loc.includes('pasar')) return 'Sentra Pasar Ibuh';
  if (loc.includes('benteng') || loc.includes('payolansek')) return 'Simpang Benteng / Payolansek';
  if (loc.includes('tiakar') || loc.includes('timur')) return 'Kelurahan Tiakar (Payakumbuh Timur)';
  return 'Wilayah Payakumbuh Lainnya';
}

// Defensive Leaflet layer guards (cegah TypeError: Cannot use 'in' operator to search for '_leaflet_id' in undefined)
const isValidLeafletLayer = (layer) => Boolean(layer && typeof layer === 'object');

const safeHasLayer = (container, layer) => {
  if (!container || !isValidLeafletLayer(layer) || typeof container.hasLayer !== 'function') {
    return false;
  }
  try {
    return container.hasLayer(layer);
  } catch {
    return false;
  }
};

const safeAddLayer = (container, layer) => {
  if (!container || !isValidLeafletLayer(layer) || typeof container.addLayer !== 'function') {
    return;
  }
  try {
    if (typeof container.hasLayer !== 'function' || !container.hasLayer(layer)) {
      container.addLayer(layer);
    }
  } catch (err) {
    console.warn('[WebGIS] safeAddLayer notice:', err?.message);
  }
};

const safeRemoveLayer = (container, layer) => {
  if (!container || !isValidLeafletLayer(layer) || typeof container.removeLayer !== 'function') {
    return;
  }
  try {
    if (typeof container.hasLayer !== 'function' || container.hasLayer(layer)) {
      container.removeLayer(layer);
    }
  } catch (err) {
    console.warn('[WebGIS] safeRemoveLayer notice:', err?.message);
  }
};

const safeClearLayers = (group) => {
  if (!group || typeof group !== 'object' || typeof group.clearLayers !== 'function') {
    return;
  }
  try {
    group.clearLayers();
  } catch (err) {
    console.warn('[WebGIS] safeClearLayers notice:', err?.message);
  }
};

export default function WebGISMap({
  selectedOdpId = null,
  onSelectOdp = () => {},
  selectedTugasId = null,
  onSelectTugas = () => {},
  odpToEdit = null,
  onClearEditOdp = () => {},
  onEditOdp = null
}) {
  const mapRef = useRef(null);
  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const currentTileLayerRef = useRef(null);
  const currentLabelLayerRef = useRef(null);
  const layerGroupRef = useRef(null);
  const clusterGroupRef = useRef(null);
  const odpMarkersRef = useRef({});
  const taskMarkersRef = useRef({});
  const stoMarkerRef = useRef(null);
  const tempMarkerRef = useRef(null);
  const pendingMoveEndRef = useRef(null);
  const focusedOdpIdRef = useRef(null);
  const onSelectOdpRef = useRef(onSelectOdp);
  const onSelectTugasRef = useRef(onSelectTugas);
  onSelectOdpRef.current = onSelectOdp;
  onSelectTugasRef.current = onSelectTugas;

  const { isDark } = useTheme();
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isClusterMode, setIsClusterMode] = useState(true);
  const [markersReadyVersion, setMarkersReadyVersion] = useState(0);

  const {
    odp = [],
    tugas = [],
    users = [],
    STO_COORDINATES,
    addOdp,
    updateOdp,
    deleteOdp,
    currentUser,
    showToast,
    showConfirm
  } = useApp();

  const isPimpinan = currentUser?.role === 'pimpinan';

  // Armada Teknisi Lapangan (100% Sinkron Realtime dengan Status & Lokasi Tugas di Dashboard Pimpinan)
  const fieldTechs = useMemo(() => {
    const stoLat = isValidCoord(STO_COORDINATES?.lat, STO_COORDINATES?.lng) ? STO_COORDINATES.lat : DEFAULT_STO_LAT;
    const stoLng = isValidCoord(STO_COORDINATES?.lat, STO_COORDINATES?.lng) ? STO_COORDINATES.lng : DEFAULT_STO_LNG;
    const isActiveStatus = (st) => ['progress', 'in_progress', 'in-progress', 'assigned', 'pengerjaan'].includes(String(st || '').toLowerCase().trim());

    const uniqueTechs = [];
    const seenIds = new Set();
    (users || []).forEach(u => {
      if (
        u &&
        u.id != null &&
        u.role === 'teknisi' &&
        Number(u.id) !== 99 &&
        !String(u.nama_lengkap || '').toLowerCase().includes('pool') &&
        !seenIds.has(String(u.id))
      ) {
        seenIds.add(String(u.id));
        uniqueTechs.push(u);
      }
    });

    return uniqueTechs.map((tech, idx) => {
      const activeTask = (tugas || []).find(
        t => Number(t.teknisi_id) === Number(tech.id) && isActiveStatus(t.status)
      );

      if (activeTask) {
        const cust = parseTaskDetails(activeTask);
        const linkedOdp = (odp || []).find(
          o =>
            (activeTask.odp_id != null && String(o.id) === String(activeTask.odp_id)) ||
            (activeTask.odp_kode && o.kode_odp && String(o.kode_odp).toUpperCase() === String(activeTask.odp_kode).toUpperCase())
        );

        let lat = null;
        let lng = null;
        let gpsLabel = `Bertugas • Tiket #${activeTask.id}`;

        if (activeTask.checkin?.verified && isValidCoord(activeTask.checkin.lat, activeTask.checkin.lng)) {
          lat = parseFloat(activeTask.checkin.lat);
          lng = parseFloat(activeTask.checkin.lng);
          gpsLabel = `Check-In Lokasi • Tiket #${activeTask.id}`;
        } else if (linkedOdp && isValidCoord(linkedOdp.latitude, linkedOdp.longitude)) {
          lat = parseFloat(linkedOdp.latitude);
          lng = parseFloat(linkedOdp.longitude);
        } else if (isValidCoord(activeTask.target_lat ?? activeTask.latitude, activeTask.target_lng ?? activeTask.longitude)) {
          lat = parseFloat(activeTask.target_lat ?? activeTask.latitude);
          lng = parseFloat(activeTask.target_lng ?? activeTask.longitude);
        } else {
          lat = stoLat;
          lng = stoLng;
        }

        return {
          ...tech,
          lat,
          lng,
          isActive: true,
          taskId: activeTask.id,
          status: gpsLabel,
          lokasi_tugas: cust.address || activeTask.lokasi || 'Payakumbuh'
        };
      }

      // Teknisi Siaga di Posko: posisikan tepat di Sentral STO dengan offset mikro agar pin tidak saling menumpuk
      const angle = (idx * 2 * Math.PI) / Math.max(1, uniqueTechs.length);
      const jitter = uniqueTechs.length > 1 ? 0.00018 : 0;
      return {
        ...tech,
        lat: Number((stoLat + Math.sin(angle) * jitter).toFixed(6)),
        lng: Number((stoLng + Math.cos(angle) * jitter).toFixed(6)),
        isActive: false,
        taskId: null,
        status: 'Siaga di Posko STO',
        lokasi_tugas: STO_COORDINATES?.alamat || 'Kantor Sentral STO Payakumbuh, Koto Nan IV'
      };
    });
  }, [users, tugas, odp, STO_COORDINATES]);

  const [activeLayerId, setActiveLayerId] = useState(() => {
    return localStorage.getItem('sto_selected_map_layer') || 'satellite';
  });
  const [showLayerPicker, setShowLayerPicker] = useState(false);

  // Filter & Grouping State
  const [odpStatusFilter, setOdpStatusFilter] = useState('all'); // 'all' | 'Tersedia' | 'Penuh' | 'Maintenance'
  const [showOdpPoints, setShowOdpPoints] = useState(true);
  const [showTasks, setShowTasks] = useState(true);
  const [showGroupDrawer, setShowGroupDrawer] = useState(false);
  const [currentZoom, setCurrentZoom] = useState(14);

  // Unified Add ODP Method Selection Modal
  const [showAddMethodModal, setShowAddMethodModal] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState({
    'Koto Nan IV (Sentral STO)': true,
    'Balai Nan Duo (Payakumbuh Barat)': true,
    'Labuh Basilang & Ruko': true,
    'Sentra Pasar Ibuh': true,
    'Simpang Benteng / Payolansek': true,
    'Kelurahan Tiakar (Payakumbuh Timur)': true,
    'Wilayah Payakumbuh Lainnya': true
  });

  // Pinpoint Mode & Modal Tambah
  const [isPinpointMode, setIsPinpointMode] = useState(false);
  const [pinpointCoords, setPinpointCoords] = useState({ lat: null, lng: null });
  const [showPinpointModal, setShowPinpointModal] = useState(false);
  const [isSubmittingOdp, setIsSubmittingOdp] = useState(false);
  const [isGeocodingPin, setIsGeocodingPin] = useState(false);
  const [pinpointError, setPinpointError] = useState('');
  const [pinpointForm, setPinpointForm] = useState({
    kode_odp: '',
    alamat: '',
    kapasitas_port: 8,
    port_terpakai: 0,
    redaman_dbm: '-18.5',
    status: 'Tersedia'
  });

  // Modal Edit ODP & Mode Reposisi Titik ODP
  const [editingOdp, setEditingOdp] = useState(null);
  const [editError, setEditError] = useState('');
  const [showEditModal, setShowEditModal] = useState(false);
  const [repositioningOdp, setRepositioningOdp] = useState(null);
  const odpListRef = useRef(odp);
  odpListRef.current = odp;

  // Helper tutup modal edit ODP & bersihkan referensi parent
  const handleCloseEditModal = useCallback(() => {
    setShowEditModal(false);
    setEditingOdp(null);
    setEditError('');
    if (typeof onClearEditOdp === 'function') {
      onClearEditOdp();
    }
  }, [onClearEditOdp]);

  // Sinkronisasi prop odpToEdit dari parent (WebGISTracking) ke modal edit ODP (hanya saat odpToEdit berubah)
  useEffect(() => {
    if (odpToEdit) {
      const target = typeof odpToEdit === 'object'
        ? odpToEdit
        : (odpListRef.current || []).find(o => Number(o.id) === Number(odpToEdit));
      if (target) {
        setEditError('');
        setEditingOdp({ ...target });
        setShowEditModal(true);
      }
    }
  }, [odpToEdit]);

  // Handler aman untuk aksi Edit / Pindah Lokasi / Hapus ODP dari popup Leaflet (DOM event listener, bebas inline onclick & bebas XSS)
  const handlePopupEditOdpRef = useRef(null);
  const handlePopupRepositionOdpRef = useRef(null);
  const handlePopupDeleteOdpRef = useRef(null);

  handlePopupEditOdpRef.current = (point) => {
    if (!point) return;
    const freshPoint = (odpListRef.current || []).find(o => Number(o.id) === Number(point.id)) || point;
    setEditError('');
    setEditingOdp({ ...freshPoint });
    setShowEditModal(true);
    if (typeof onEditOdp === 'function') {
      onEditOdp(freshPoint);
    }
  };

  handlePopupRepositionOdpRef.current = (point) => {
    if (!point) return;
    const freshPoint = (odpListRef.current || []).find(o => Number(o.id) === Number(point.id)) || point;
    setIsPinpointMode(false);
    setRepositioningOdp(freshPoint);
    showToast(`📍 Mode Pindah Lokasi "${freshPoint.kode_odp}": Klik titik baru di peta!`, 'info');
  };

  handlePopupDeleteOdpRef.current = async (point) => {
    if (!point) return;
    const confirmed = await showConfirm({
      title: 'Hapus Titik ODP Permanen?',
      message: `Titik ODP "${point.kode_odp}" (${point.alamat || point.nama_lokasi || 'Payakumbuh'}) akan dihapus permanen dari peta WebGIS & database Supabase.`,
      confirmText: 'Ya, Hapus Permanen',
      cancelText: 'Batal',
      variant: 'danger'
    });
    if (confirmed) {
      try {
        await deleteOdp(point.id);
        if (editingOdp && Number(editingOdp.id) === Number(point.id)) {
          handleCloseEditModal();
        }
      } catch {
        // Toast error sudah ditangani di AppContext
      }
    }
  };

  // Kelompokkan ODP berdasarkan Wilayah
  const groupedOdps = useMemo(() => {
    const groups = {};
    odp.forEach(point => {
      if (odpStatusFilter !== 'all' && point.status !== odpStatusFilter) return;
      const wilayah = getOdpWilayah(point);
      if (!groups[wilayah]) {
        groups[wilayah] = [];
      }
      groups[wilayah].push(point);
    });
    return groups;
  }, [odp, odpStatusFilter]);

  // Apply Tile Layer
  const applyTileLayer = useCallback((map, layerKey) => {
    if (!map || typeof map.addLayer !== 'function') return;
    const config = MAP_LAYERS[layerKey] || MAP_LAYERS.satellite;

    if (currentTileLayerRef.current) {
      safeRemoveLayer(map, currentTileLayerRef.current);
      currentTileLayerRef.current = null;
    }
    if (currentLabelLayerRef.current) {
      safeRemoveLayer(map, currentLabelLayerRef.current);
      currentLabelLayerRef.current = null;
    }

    const tileLayer = L.tileLayer(config.url, {
      maxZoom: config.maxZoom || 19,
      subdomains: 'abcd',
      attribution: config.attribution,
      keepBuffer: 8,
      updateWhenIdle: true,
      updateWhenZooming: false,
      crossOrigin: true
    });
    safeAddLayer(map, tileLayer);

    currentTileLayerRef.current = tileLayer;

    // Tambahkan lapisan Street Label transparan jika layer memilikinya
    if (config.labelUrl) {
      const labelLayer = L.tileLayer(config.labelUrl, {
        maxZoom: config.maxZoom || 19,
        subdomains: 'abcd',
        keepBuffer: 8,
        updateWhenIdle: true,
        crossOrigin: true,
        zIndex: 650
      });
      safeAddLayer(map, labelLayer);
      currentLabelLayerRef.current = labelLayer;
    }
  }, []);

  // Inisialisasi Peta Leaflet (Aman dari "Map container is already initialized" & Memory Leak)
  useEffect(() => {
    if (!mapRef.current) return;

    // Bersihkan instance lama jika ada (cegah "Map container is already initialized")
    if (mapInstanceRef.current) {
      mapInstanceRef.current.off();
      mapInstanceRef.current.remove();
      mapInstanceRef.current = null;
    }

    // Bersihkan ID internal Leaflet dari DOM container jika tersisa
    if (mapRef.current._leaflet_id) {
      delete mapRef.current._leaflet_id;
    }

    const initialLayer = localStorage.getItem('sto_selected_map_layer') || 'satellite';

    const safeCenterLat = isValidCoord(STO_COORDINATES?.lat, STO_COORDINATES?.lng) ? STO_COORDINATES.lat : DEFAULT_STO_LAT;
    const safeCenterLng = isValidCoord(STO_COORDINATES?.lat, STO_COORDINATES?.lng) ? STO_COORDINATES.lng : DEFAULT_STO_LNG;

    const map = L.map(mapRef.current, {
      center: [safeCenterLat, safeCenterLng],
      zoom: 15,
      preferCanvas: true, // Optimasi performa render canvas untuk puluhan/ratusan marker ODP & vector
      zoomControl: false,
      scrollWheelZoom: true, // Zoom responsif dengan scroll/mouse wheel
      doubleClickZoom: true, // Zoom dengan double-click
      touchZoom: true, // Zoom dengan pinch layar sentuh / touchpad
      boxZoom: true,
      keyboard: true,
      attributionControl: false
    });

    // Listener perubahan level zoom untuk dynamic tooltip visibility (Cegah overlap di zoom overview)
    map.on('zoomend', () => {
      if (mapInstanceRef.current) {
        setCurrentZoom(mapInstanceRef.current.getZoom());
      }
    });

    applyTileLayer(map, initialLayer);

    L.control.zoom({ position: 'bottomright' }).addTo(map);

    const layerGroup = L.layerGroup().addTo(map);
    layerGroupRef.current = layerGroup;
    mapInstanceRef.current = map;

    // Percepat load tampilan peta & cegah lag/blank grey tiles
    const resizeTimer = setTimeout(() => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.invalidateSize();
      }
    }, 150);

    return () => {
      clearTimeout(resizeTimer);
      const activeMap = mapInstanceRef.current;
      if (activeMap) {
        if (pendingMoveEndRef.current) {
          activeMap.off('moveend', pendingMoveEndRef.current);
          pendingMoveEndRef.current = null;
        }
        activeMap.off();
      }
      if (clusterGroupRef.current) {
        safeClearLayers(clusterGroupRef.current);
        safeRemoveLayer(layerGroupRef.current || activeMap, clusterGroupRef.current);
        clusterGroupRef.current = null;
      }
      if (tempMarkerRef.current) {
        safeRemoveLayer(activeMap, tempMarkerRef.current);
        tempMarkerRef.current = null;
      }
      if (currentLabelLayerRef.current) {
        safeRemoveLayer(activeMap, currentLabelLayerRef.current);
        currentLabelLayerRef.current = null;
      }
      if (currentTileLayerRef.current) {
        safeRemoveLayer(activeMap, currentTileLayerRef.current);
        currentTileLayerRef.current = null;
      }
      if (layerGroupRef.current) {
        safeClearLayers(layerGroupRef.current);
        safeRemoveLayer(activeMap, layerGroupRef.current);
        layerGroupRef.current = null;
      }
      odpMarkersRef.current = {};
      taskMarkersRef.current = {};
      if (activeMap) {
        try {
          activeMap.remove();
        } catch (err) {
          console.warn('[WebGIS] map remove notice:', err?.message);
        }
        mapInstanceRef.current = null;
      }
      if (mapRef.current && '_leaflet_id' in mapRef.current) {
        delete mapRef.current._leaflet_id;
      }
    };
  }, [STO_COORDINATES, applyTileLayer]);

  // Ganti Base Layer
  const switchBaseLayer = useCallback((layerId) => {
    if (!mapInstanceRef.current) return;
    setActiveLayerId(layerId);
    localStorage.setItem('sto_selected_map_layer', layerId);
    applyTileLayer(mapInstanceRef.current, layerId);
    setShowLayerPicker(false);
  }, [applyTileLayer]);

  // Handler Fullscreen Peta (Mendukung Fullscreen API Native & CSS Fallback)
  const toggleFullscreen = useCallback(() => {
    const container = mapContainerRef.current;
    if (!container) return;

    if (!document.fullscreenElement) {
      if (container.requestFullscreen) {
        container.requestFullscreen().catch(() => {
          setIsFullscreen(prev => !prev);
        });
      } else {
        setIsFullscreen(prev => !prev);
      }
    } else {
      if (document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
      setIsFullscreen(false);
    }
  }, []);

  // Sinkronisasi status Fullscreen dan kalkulasi ulang ukuran canvas peta
  useEffect(() => {
    const handleFsChange = () => {
      const isFs = Boolean(document.fullscreenElement);
      setIsFullscreen(isFs);
      setTimeout(() => {
        if (mapInstanceRef.current) {
          mapInstanceRef.current.invalidateSize();
        }
      }, 150);
    };

    document.addEventListener('fullscreenchange', handleFsChange);
    document.addEventListener('webkitfullscreenchange', handleFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
      document.removeEventListener('webkitfullscreenchange', handleFsChange);
    };
  }, []);

  // Helper buka modal manual tanpa klik peta (Selalu format 6 digit desimal bertitik)
  // Generator kode ODP dijamin unik (mencegah bentrok UNIQUE constraint meski ada ODP yang pernah dihapus)
  const getNextUniqueOdpCode = useCallback(() => {
    const existingCodes = new Set(
      (odp || []).map(o => String(o.kode_odp || '').toUpperCase().trim())
    );
    let maxNum = 0;
    (odp || []).forEach(o => {
      const m = String(o.kode_odp || '').match(/(\d+)\s*$/);
      if (m) {
        const n = parseInt(m[1], 10);
        if (!Number.isNaN(n) && n > maxNum) maxNum = n;
      }
    });
    let candidateNum = Math.max(maxNum + 1, (odp || []).length + 1);
    let candidate = `ODP-PYK-FA/${String(candidateNum).padStart(3, '0')}`;
    while (existingCodes.has(candidate)) {
      candidateNum += 1;
      candidate = `ODP-PYK-FA/${String(candidateNum).padStart(3, '0')}`;
    }
    return candidate;
  }, [odp]);

  // Reverse Geocoding Presisi via OpenStreetMap Nominatim (mendeteksi nama jalan, kelurahan, kecamatan otomatis)
  const fetchReverseGeocodeAddress = useCallback(async (latNum, lngNum) => {
    if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) return '';
    setIsGeocodingPin(true);
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      const res = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(latNum)}&lon=${encodeURIComponent(lngNum)}&zoom=18&addressdetails=1&accept-language=id`,
        {
          headers: { Accept: 'application/json' },
          signal: controller.signal
        }
      );
      clearTimeout(timer);
      if (!res.ok) return '';
      const data = await res.json();
      const a = data?.address || {};
      const parts = [
        a.road || a.pedestrian || a.footway || a.neighbourhood || a.hamlet || data?.name,
        a.village || a.suburb || a.city_district,
        a.town || a.city || a.county || 'Payakumbuh'
      ]
        .map(v => String(v || '').trim())
        .filter(Boolean);
      const uniqueParts = Array.from(new Set(parts));
      return uniqueParts.length > 0 ? uniqueParts.join(', ') : (data?.display_name?.split(',').slice(0, 3).join(', ') || '');
    } catch {
      return '';
    } finally {
      setIsGeocodingPin(false);
    }
  }, []);

  const handleOpenManualModal = useCallback(() => {
    const rawLat = STO_COORDINATES?.lat || DEFAULT_STO_LAT;
    const rawLng = STO_COORDINATES?.lng || DEFAULT_STO_LNG;
    const safeLat = parseGpsCoord(rawLat, DEFAULT_STO_LAT);
    const safeLng = parseGpsCoord(rawLng, DEFAULT_STO_LNG);

    if (tempMarkerRef.current && mapInstanceRef.current) {
      safeRemoveLayer(mapInstanceRef.current, tempMarkerRef.current);
      tempMarkerRef.current = null;
    }

    setPinpointError('');
    setPinpointCoords({ lat: safeLat.toFixed(6), lng: safeLng.toFixed(6) });
    setPinpointForm({
      kode_odp: getNextUniqueOdpCode(),
      alamat: '',
      kapasitas_port: 8,
      port_terpakai: 0,
      redaman_dbm: '-18.5',
      status: 'Tersedia'
    });
    setIsPinpointMode(false);
    setShowPinpointModal(true);

    fetchReverseGeocodeAddress(safeLat, safeLng).then((resolved) => {
      if (resolved) {
        setPinpointForm(prev => (!prev.alamat ? { ...prev, alamat: resolved } : prev));
      }
    });
  }, [getNextUniqueOdpCode, fetchReverseGeocodeAddress, STO_COORDINATES]);

  // Helper tutup modal pinpoint & bersihkan temporary marker
  const handleClosePinpointModal = useCallback(() => {
    setShowPinpointModal(false);
    setPinpointError('');
    if (tempMarkerRef.current && mapInstanceRef.current) {
      safeRemoveLayer(mapInstanceRef.current, tempMarkerRef.current);
      tempMarkerRef.current = null;
    }
  }, []);

  // Update koordinat pinpoint sekaligus memperbarui posisi temporary marker (Sanitasi koma -> titik)
  const updatePinpointCoords = useCallback((newCoords) => {
    const latStr = String(newCoords.lat ?? '').replace(',', '.');
    const lngStr = String(newCoords.lng ?? '').replace(',', '.');
    setPinpointCoords({ lat: latStr, lng: lngStr });

    const numLat = parseFloat(latStr);
    const numLng = parseFloat(lngStr);
    if (tempMarkerRef.current && isValidCoord(numLat, numLng)) {
      tempMarkerRef.current.setLatLng([numLat, numLng]);
      if (mapInstanceRef.current) {
        mapInstanceRef.current.panTo([numLat, numLng], { animate: true, duration: 0.5 });
      }
    }
  }, []);

  // Event listener untuk tombol Tambah ODP dari Header Utama Pimpinan (Buka Dialog Pemilihan Metode)
  useEffect(() => {
    const handleHeaderAddOdp = () => {
      setShowAddMethodModal(true);
    };
    window.addEventListener('sto:open-add-odp', handleHeaderAddOdp);
    return () => window.removeEventListener('sto:open-add-odp', handleHeaderAddOdp);
  }, []);

  // Shortcut keyboard ESC untuk membatalkan mode pinpoint atau pindah lokasi ODP
  useEffect(() => {
    if (!isPinpointMode && !repositioningOdp) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (isPinpointMode) {
          setIsPinpointMode(false);
          if (tempMarkerRef.current && mapInstanceRef.current) {
            safeRemoveLayer(mapInstanceRef.current, tempMarkerRef.current);
            tempMarkerRef.current = null;
          }
          showToast('Mode Pinpoint dibatalkan', 'info');
        }
        if (repositioningOdp) {
          setRepositioningOdp(null);
          showToast('Mode Pindah Lokasi ODP dibatalkan', 'info');
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isPinpointMode, repositioningOdp, showToast]);

  // Efek Mode Pindah Lokasi ODP (klik peta untuk memperbarui koordinat ODP terpilih)
  useEffect(() => {
    const map = mapInstanceRef.current;
    const container = mapRef.current;
    if (!map || !container || !repositioningOdp) return;

    container.style.cursor = 'crosshair';
    const handleRepositionClick = (e) => {
      const { lat, lng } = e.latlng;
      const latFixed = Number(lat.toFixed(6));
      const lngFixed = Number(lng.toFixed(6));
      const targetOdp = repositioningOdp;
      setRepositioningOdp(null);
      container.style.cursor = '';

      setEditError('');
      setEditingOdp({
        ...targetOdp,
        latitude: latFixed.toFixed(6),
        longitude: lngFixed.toFixed(6)
      });
      setShowEditModal(true);

      fetchReverseGeocodeAddress(latFixed, lngFixed).then((addr) => {
        if (addr) {
          setEditingOdp(prev => (prev && Number(prev.id) === Number(targetOdp.id) ? { ...prev, alamat: addr, nama_lokasi: addr } : prev));
        }
      });
      showToast(`Koordinat baru "${targetOdp.kode_odp}" dipilih (${latFixed.toFixed(6)}, ${lngFixed.toFixed(6)}). Klik Simpan Perubahan ODP.`, 'success');
    };

    map.on('click', handleRepositionClick);
    return () => {
      map.off('click', handleRepositionClick);
      if (container && !isPinpointMode) container.style.cursor = '';
    };
  }, [repositioningOdp, isPinpointMode, fetchReverseGeocodeAddress, showToast]);

  // Efek Mode Pinpoint: Crosshair & Tangkap Koordinat Klik Peta
  useEffect(() => {
    const map = mapInstanceRef.current;
    const container = mapRef.current;
    if (!map || !container) return;

    if (isPinpointMode) {
      container.style.cursor = 'crosshair';

      const handleMapPinpointClick = (e) => {
        const { lat, lng } = e.latlng;
        const latFixed = Number(lat.toFixed(6));
        const lngFixed = Number(lng.toFixed(6));

        // Hapus temporary preview marker lama jika ada
        if (tempMarkerRef.current && map) {
          safeRemoveLayer(map, tempMarkerRef.current);
          tempMarkerRef.current = null;
        }

        // Tampilkan Temporary Preview Pin pada titik yang baru saja diklik
        const tempIcon = L.divIcon({
          className: 'temporary-odp-pin',
          html: `
            <div class="flex flex-col items-center pointer-events-none" style="transform: translate(-50%, -100%);">
              <div class="px-2 py-0.5 rounded-full bg-amber-500 text-slate-950 font-black text-[9px] shadow-lg whitespace-nowrap mb-1 flex items-center gap-1 border border-white">
                <span>📍 Titik Baru</span>
              </div>
              <div class="w-6 h-6 rounded-full bg-amber-500 border-2 border-white shadow-2xl flex items-center justify-center ring-4 ring-amber-400/40">
                <div class="w-2 h-2 rounded-full bg-slate-950"></div>
              </div>
            </div>
          `,
          iconSize: [28, 44],
          iconAnchor: [14, 44]
        });

        const tempMarker = L.marker([latFixed, lngFixed], {
          icon: tempIcon,
          draggable: true,
          zIndexOffset: 1000
        });
        tempMarker.on('dragend', () => {
          const pos = tempMarker.getLatLng();
          const dLat = Number(pos.lat.toFixed(6));
          const dLng = Number(pos.lng.toFixed(6));
          setPinpointCoords({ lat: dLat.toFixed(6), lng: dLng.toFixed(6) });
          fetchReverseGeocodeAddress(dLat, dLng).then((addr) => {
            if (addr) setPinpointForm(prev => ({ ...prev, alamat: addr }));
          });
        });
        safeAddLayer(map, tempMarker);

        tempMarkerRef.current = tempMarker;

        setPinpointError('');
        setPinpointCoords({ lat: latFixed.toFixed(6), lng: lngFixed.toFixed(6) });
        setPinpointForm({
          kode_odp: getNextUniqueOdpCode(),
          alamat: '',
          kapasitas_port: 8,
          port_terpakai: 0,
          redaman_dbm: '-18.5',
          status: 'Tersedia'
        });

        setIsPinpointMode(false);
        setShowPinpointModal(true);
        if (container) container.style.cursor = '';

        // Otomatis deteksi nama jalan, kelurahan & kecamatan dari koordinat Leaflet yang diklik
        fetchReverseGeocodeAddress(latFixed, lngFixed).then((resolved) => {
          if (resolved) {
            setPinpointForm(prev => (!prev.alamat ? { ...prev, alamat: resolved } : prev));
          } else {
            setPinpointForm(prev => (!prev.alamat ? { ...prev, alamat: `Koordinat ${latFixed.toFixed(5)}, ${lngFixed.toFixed(5)} Payakumbuh` } : prev));
          }
        });
      };

      map.on('click', handleMapPinpointClick);
      return () => {
        map.off('click', handleMapPinpointClick);
        if (container) container.style.cursor = '';
      };
    } else {
      if (container) container.style.cursor = '';
    }
  }, [isPinpointMode, getNextUniqueOdpCode, fetchReverseGeocodeAddress]);

  // Handler simpan ODP baru dari pinpoint / modal
  const handleSavePinpointOdp = async (e) => {
    e.preventDefault();
    setPinpointError('');
    const cleanKode = String(pinpointForm.kode_odp || '').toUpperCase().trim();
    const cleanAlamat = String(pinpointForm.alamat || '').trim();
    if (!cleanKode || !cleanAlamat) {
      const msg = 'Kode ODP dan Nama Wilayah / Alamat wajib diisi!';
      setPinpointError(msg);
      showToast(msg, 'warning');
      return;
    }

    const dupLocal = (odp || []).find(o => String(o.kode_odp || '').toUpperCase().trim() === cleanKode);
    if (dupLocal) {
      const msg = `Kode ODP "${cleanKode}" sudah terdaftar di sistem! Gunakan kode unik lain.`;
      setPinpointError(msg);
      showToast(msg, 'error');
      return;
    }

    const safeLat = parseGpsCoord(pinpointCoords.lat, NaN);
    const safeLng = parseGpsCoord(pinpointCoords.lng, NaN);
    if (!isValidCoord(safeLat, safeLng)) {
      const msg = 'Koordinat Latitude / Longitude tidak valid!';
      setPinpointError(msg);
      showToast(msg, 'error');
      return;
    }

    setIsSubmittingOdp(true);
    try {
      const rawDbm = parseFloat(String(pinpointForm.redaman_dbm).replace(',', '.')) || -18.5;
      const safeDbm = rawDbm > 0 ? -rawDbm : rawDbm;

      const payload = {
        kode_odp: cleanKode,
        alamat: cleanAlamat,
        nama_lokasi: cleanAlamat,
        latitude: Number(safeLat.toFixed(6)),
        longitude: Number(safeLng.toFixed(6)),
        kapasitas_port: parseInt(pinpointForm.kapasitas_port, 10) || 8,
        port_terpakai: parseInt(pinpointForm.port_terpakai, 10) || 0,
        redaman_dbm: Number(safeDbm.toFixed(1)),
        status: pinpointForm.status || 'Tersedia'
      };

      await addOdp(payload);
      handleClosePinpointModal();

      if (mapInstanceRef.current && isValidCoord(safeLat, safeLng)) {
        mapInstanceRef.current.flyTo([safeLat, safeLng], 17, {
          duration: 1.2
        });
      }
    } catch (err) {
      const errMsg = err?.message || 'Gagal menyimpan titik ODP ke database Supabase.';
      setPinpointError(errMsg);
      console.warn('[WebGIS] addOdp error:', errMsg);
    } finally {
      setIsSubmittingOdp(false);
    }
  };

  // Handler Update ODP
  const handleSaveEditOdp = async (e) => {
    e.preventDefault();
    if (!editingOdp || isSubmittingOdp) return;

    setEditError('');
    const cleanKode = String(editingOdp.kode_odp || '').toUpperCase().trim();
    const cleanAlamat = String(editingOdp.alamat || editingOdp.nama_lokasi || '').trim();
    if (!cleanKode || !cleanAlamat) {
      const msg = 'Kode ODP dan Alamat/Lokasi Tiang wajib diisi!';
      setEditError(msg);
      showToast(msg, 'warning');
      return;
    }

    const safeLat = parseGpsCoord(editingOdp.latitude, NaN);
    const safeLng = parseGpsCoord(editingOdp.longitude, NaN);
    if (!isValidCoord(safeLat, safeLng)) {
      const msg = 'Koordinat Latitude / Longitude tidak valid!';
      setEditError(msg);
      showToast(msg, 'error');
      return;
    }

    setIsSubmittingOdp(true);
    try {
      const rawDbm = parseFloat(String(editingOdp.redaman_dbm).replace(',', '.')) || -18.5;
      const safeDbm = rawDbm > 0 ? -rawDbm : rawDbm;

      await updateOdp(editingOdp.id, {
        kode_odp: cleanKode,
        alamat: cleanAlamat,
        nama_lokasi: cleanAlamat,
        latitude: safeLat,
        longitude: safeLng,
        kapasitas_port: parseInt(editingOdp.kapasitas_port, 10) || 8,
        port_terpakai: parseInt(editingOdp.port_terpakai, 10) || 0,
        redaman_dbm: Number(safeDbm.toFixed(2)),
        status: editingOdp.status
      });

      handleCloseEditModal();
      if (mapInstanceRef.current && isValidCoord(safeLat, safeLng)) {
        mapInstanceRef.current.flyTo([safeLat, safeLng], 17, { animate: true, duration: 0.9 });
      }
    } catch (err) {
      const msg = err?.message || 'Gagal memperbarui data titik ODP di database.';
      setEditError(msg);
      console.warn('[WebGIS] updateOdp error:', msg);
    } finally {
      setIsSubmittingOdp(false);
    }
  };

  // Helper fokus ke marker ODP secara aman (cegah error zoomToShowLayer & pastikan flyTo + popup tetap jalan saat marker/cluster baru mount)
  const focusOdpMarkerSafely = useCallback((marker, targetLatLng = null, targetId = null) => {
    const map = mapInstanceRef.current;
    if (!map) return false;

    if (pendingMoveEndRef.current) {
      map.off('moveend', pendingMoveEndRef.current);
      pendingMoveEndRef.current = null;
    }

    let resolvedLatLng = targetLatLng;
    if (!resolvedLatLng && isValidLeafletLayer(marker) && typeof marker.getLatLng === 'function') {
      resolvedLatLng = marker.getLatLng();
    }
    if (!resolvedLatLng && targetId != null) {
      const odpRecord = (odp || []).find(o => String(o.id) === String(targetId));
      if (odpRecord) {
        const fLat = parseFloat(odpRecord.latitude);
        const fLng = parseFloat(odpRecord.longitude);
        if (isValidCoord(fLat, fLng)) {
          resolvedLatLng = [fLat, fLng];
        }
      }
    }

    const cg = clusterGroupRef.current;
    const canZoomCluster = Boolean(
      isValidLeafletLayer(marker) &&
      cg &&
      cg._map &&
      safeHasLayer(cg, marker) &&
      typeof cg.zoomToShowLayer === 'function' &&
      (marker._icon || marker.__parent)
    );

    if (canZoomCluster) {
      try {
        cg.zoomToShowLayer(marker, () => {
          const activeMap = mapInstanceRef.current;
          if (!activeMap) return;
          const liveMarker = (targetId != null && odpMarkersRef.current[targetId]) || marker;
          if (isValidLeafletLayer(liveMarker) && safeHasLayer(activeMap, liveMarker)) {
            try {
              liveMarker.openPopup();
            } catch {}
          }
        });
        return true;
      } catch (err) {
        console.warn('[WebGIS] zoomToShowLayer fallback:', err?.message);
      }
    }

    // Fallback: bila marker belum masuk cluster / belum visible, tetapi koordinat valid dan peta siap -> flyTo(18) + buka popup setelah moveend
    if (resolvedLatLng) {
      const handleMoveEndOpenPopup = () => {
        const activeMap = mapInstanceRef.current;
        pendingMoveEndRef.current = null;
        if (!activeMap) return;
        activeMap.off('moveend', handleMoveEndOpenPopup);

        const liveMarker = (targetId != null && odpMarkersRef.current[targetId]) || marker;
        if (isValidLeafletLayer(liveMarker) && safeHasLayer(activeMap, liveMarker)) {
          try {
            liveMarker.openPopup();
          } catch {}
          return;
        }

        const liveCg = clusterGroupRef.current;
        if (
          isValidLeafletLayer(liveMarker) &&
          liveCg &&
          liveCg._map &&
          safeHasLayer(liveCg, liveMarker) &&
          typeof liveCg.zoomToShowLayer === 'function' &&
          (liveMarker._icon || liveMarker.__parent)
        ) {
          try {
            liveCg.zoomToShowLayer(liveMarker, () => {
              if (mapInstanceRef.current && safeHasLayer(mapInstanceRef.current, liveMarker)) {
                try {
                  liveMarker.openPopup();
                } catch {}
              }
            });
          } catch {}
        }
      };

      if (isValidLeafletLayer(marker) && safeHasLayer(map, marker)) {
        map.flyTo(resolvedLatLng, 18, { animate: true, duration: 0.8 });
        try {
          marker.openPopup();
        } catch {}
      } else {
        pendingMoveEndRef.current = handleMoveEndOpenPopup;
        map.on('moveend', handleMoveEndOpenPopup);
        map.flyTo(resolvedLatLng, 18, { animate: true, duration: 0.8 });
      }
      return true;
    }

    return false;
  }, [odp]);

  // Fly to ODP dari drawer / list dengan validasi koordinat aman
  const flyToOdp = (point) => {
    if (mapInstanceRef.current && point) {
      const lat = parseFloat(point.latitude);
      const lng = parseFloat(point.longitude);
      if (isValidCoord(lat, lng)) {
        focusedOdpIdRef.current = null;
        onSelectOdpRef.current?.(point.id);
        const marker = odpMarkersRef.current[point.id];
        const didFocus = focusOdpMarkerSafely(marker, [lat, lng], point.id);
        if (didFocus) {
          focusedOdpIdRef.current = String(point.id);
        }
      } else {
        showToast('Koordinat titik ODP tidak valid!', 'warning');
      }
    }
  };

  // Render Penanda Titik ODP & Sentral STO
  useEffect(() => {
    const map = mapInstanceRef.current;
    const layerGroup = layerGroupRef.current;
    if (!map || !layerGroup) return;

    if (clusterGroupRef.current) {
      safeClearLayers(clusterGroupRef.current);
      safeRemoveLayer(layerGroup, clusterGroupRef.current);
      clusterGroupRef.current = null;
    }
    safeClearLayers(layerGroup);
    odpMarkersRef.current = {};
    taskMarkersRef.current = {};
    const popupPanOptions = {
      autoPanPaddingTopLeft: [16, 76],
      autoPanPaddingBottomRight: [56, 60]
    };

    // 1. PENANDA KANTOR PUSAT STO TELKOM PAYAKUMBUH (Koordinat Presisi -0.228502, 100.624481)
    const stoLat = isValidCoord(STO_COORDINATES?.lat, STO_COORDINATES?.lng) ? STO_COORDINATES.lat : DEFAULT_STO_LAT;
    const stoLng = isValidCoord(STO_COORDINATES?.lat, STO_COORDINATES?.lng) ? STO_COORDINATES.lng : DEFAULT_STO_LNG;

    const stoIcon = L.divIcon({
      className: 'custom-sto-icon',
      html: `
        <div class="flex flex-col items-center cursor-pointer transition-transform hover:scale-110" style="transform: translate(-50%, -100%);">
          <!-- Pin Berlatar Merah-Putih Khas Kantor Sentral STO Telkom -->
          <div class="w-11 h-11 rounded-2xl bg-white border-2 border-rose-600 shadow-2xl flex items-center justify-center p-1.5 ring-4 ring-rose-500/30">
            <div class="w-full h-full rounded-xl bg-gradient-to-tr from-rose-700 to-rose-600 flex items-center justify-center shadow-inner">
              <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="text-white">
                <path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"/>
                <path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2"/>
                <path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2"/>
                <path d="M10 6h4"/>
                <path d="M10 10h4"/>
                <path d="M10 14h4"/>
                <path d="M10 18h4"/>
              </svg>
            </div>
          </div>
          <div class="w-2.5 h-2.5 rotate-45 -mt-1.5 border-r-2 border-b-2 border-rose-600 bg-white"></div>
        </div>
      `,
      iconSize: [44, 48],
      iconAnchor: [22, 48]
    });

    const stoMarker = L.marker([stoLat, stoLng], { icon: stoIcon })
      .bindTooltip(`
        <div class="px-2.5 py-0.5 rounded-full bg-white text-rose-700 font-extrabold text-[10px] border-2 border-rose-600 shadow-xl whitespace-nowrap flex items-center gap-1.5">
          <span class="w-2 h-2 rounded-full bg-rose-600"></span>
          <span>KANTOR SENTRAL STO TELKOM</span>
        </div>
      `, {
        direction: 'top',
        offset: [0, -44],
        permanent: false,
        opacity: 1,
        className: 'odp-leaflet-tooltip'
      })
      .bindPopup(`
        <div class="p-3 text-xs min-w-[240px] text-slate-800 dark:text-slate-100">
          <div class="font-extrabold text-rose-600 text-sm flex items-center gap-1.5 pb-1 border-b border-slate-200 dark:border-slate-700">
            <span>●</span> ${STO_COORDINATES?.name || 'Sentral STO Payakumbuh'}
          </div>
          <p class="text-slate-600 dark:text-slate-300 mt-2 leading-relaxed text-[11px]">${STO_COORDINATES?.alamat || 'Jl. Soekarno Hatta No. 12, Koto Nan IV'}</p>
          <div class="mt-2 text-[10px] text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-800 p-2 rounded-xl space-y-1">
            <div>Pusat Sentral Jaringan &amp; Distribusi Logistik Telkom Akses Payakumbuh</div>
            <div class="font-mono text-[10px] text-rose-600 dark:text-rose-400 font-bold">GPS: ${stoLat.toFixed(6)}, ${stoLng.toFixed(6)}</div>
          </div>
        </div>
      `, popupPanOptions);
    stoMarkerRef.current = stoMarker;
    safeAddLayer(layerGroup, stoMarker);

    // 2. PENANDA TITIK-TITIK ODP (DENGAN DUKUNGAN LEAFLET MARKERCLUSTER)
    if (showOdpPoints && Array.isArray(odp)) {
      // Inisialisasi wadah penampung ODP (Cluster Group atau Layer Group Biasa)
      let odpContainer = layerGroup;
      if (isClusterMode && typeof L.markerClusterGroup === 'function') {
        const clusterGroup = L.markerClusterGroup({
          showCoverageOnHover: false,
          maxClusterRadius: 45,
          spiderfyOnMaxZoom: true,
          zoomToBoundsOnClick: true,
          disableClusteringAtZoom: 17,
          iconCreateFunction: (cluster) => {
            const count = cluster.getChildCount();
            return L.divIcon({
              html: `
                <div class="flex items-center justify-center w-9 h-9 rounded-full bg-cyan-600 text-white font-black text-xs shadow-2xl ring-4 ring-cyan-500/40 border-2 border-white transition-transform hover:scale-110">
                  <span>${count}</span>
                </div>
              `,
              className: 'custom-cluster-marker',
              iconSize: [36, 36],
              iconAnchor: [18, 18]
            });
          }
        });
        clusterGroupRef.current = clusterGroup;
        safeAddLayer(layerGroup, clusterGroup);
        odpContainer = clusterGroup;
      }

      odp.forEach(point => {
        if (!point || point.id === undefined || point.id === null) return;
        const lat = parseFloat(point.latitude);
        const lng = parseFloat(point.longitude);
        if (!isValidCoord(lat, lng)) return;

        if (odpStatusFilter !== 'all' && point.status !== odpStatusFilter) {
          return;
        }

        const totalPort = Number(point.kapasitas_port) || 8;
        const usedPort = Number(point.port_terpakai) || 0;
        const availablePort = Math.max(0, totalPort - usedPort);
        const percentUsed = Math.min(100, Math.round((usedPort / totalPort) * 100));

        // Status visual color (Konsisten 100% dengan Legenda)
        let statusBg = '#10b981'; // Emerald 500 (Tersedia)
        let statusBadge = 'bg-emerald-500';
        let statusText = 'TERSEDIA';

        if (point.status === 'Maintenance' || Number(point.redaman_dbm) <= -24) {
          statusBg = '#e11d48'; // Rose 600
          statusBadge = 'bg-rose-600';
          statusText = 'MAINTENANCE';
        } else if (availablePort === 0 || point.status === 'Penuh') {
          statusBg = '#e11d48'; // Rose 600 (Port Penuh)
          statusBadge = 'bg-rose-600';
          statusText = 'PORT PENUH';
        } else if (availablePort <= 2 || percentUsed >= 70) {
          statusBg = '#f59e0b'; // Amber 500 (Hampir Penuh)
          statusBadge = 'bg-amber-500';
          statusText = 'HAMPIR PENUH';
        }

        const odpIcon = L.divIcon({
          className: 'custom-odp-icon',
          html: `
            <div id="odp-marker-node-${point.id}" class="odp-marker-node flex flex-col items-center cursor-pointer transition-transform hover:scale-125" style="transform: translate(-50%, -100%);">
              <div class="w-8 h-8 rounded-xl border-2 border-white flex items-center justify-center shadow-xl text-white font-black text-xs" style="background-color: ${statusBg};">
                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="text-white">
                  <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/>
                  <polyline points="3.27 6.96 12 12.01 20.73 6.96"/>
                  <line x1="12" y1="22.08" x2="12" y2="12"/>
                </svg>
              </div>
              <div class="w-2 h-2 rotate-45 -mt-1 border-r-2 border-b-2 border-white" style="background-color: ${statusBg};"></div>
            </div>
          `,
          iconSize: [32, 36],
          iconAnchor: [16, 36]
        });

        const address = point.alamat || point.nama_lokasi || 'Koto Nan IV Payakumbuh';
        const safeKodeOdp = escapeHtml(point.kode_odp);
        const safeWilayah = escapeHtml(getOdpWilayah(point));
        const safeAddress = escapeHtml(address);
        const safePointId = escapeHtml(point.id);
        const rawOdpDbm = point.redaman_dbm != null ? Number(point.redaman_dbm) : 18.5;
        const odpDbmMag = !isNaN(rawOdpDbm) && rawOdpDbm !== 0 ? Math.abs(rawOdpDbm) : 18.5;
        const formattedOdpDbm = `-${odpDbmMag.toFixed(1)} dBm`;

        const pimpinanActions = isPimpinan ? `
          <div class="pt-2.5 mt-2 border-t border-slate-200 dark:border-slate-700 grid grid-cols-3 gap-1.5">
            <button type="button" data-webgis-action="edit-odp" class="px-2 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold text-[10px] flex items-center justify-center gap-1 cursor-pointer shadow-xs">
              ✏️ Edit
            </button>
            <button type="button" data-webgis-action="reposition-odp" class="px-2 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-[10px] flex items-center justify-center gap-1 cursor-pointer shadow-xs">
              📍 Pindah
            </button>
            <button type="button" data-webgis-action="delete-odp" class="px-2 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-[10px] flex items-center justify-center gap-1 cursor-pointer shadow-xs">
              🗑️ Hapus
            </button>
          </div>
        ` : '';

        const odpMarker = L.marker([lat, lng], { icon: odpIcon })
          .bindTooltip(`
            <div class="px-2 py-0.5 rounded-full ${statusBadge} text-white font-extrabold text-[9px] shadow-lg whitespace-nowrap flex items-center gap-1 border border-white/60">
              <span>${safeKodeOdp}</span>
              <span class="bg-black/30 px-1 rounded text-[8px]">${usedPort}/${totalPort}</span>
            </div>
          `, {
            direction: 'top',
            offset: [0, -32],
            permanent: false,
            opacity: 1,
            className: 'odp-leaflet-tooltip'
          })
          .bindPopup(`
            <div class="p-3 text-xs min-w-[260px] text-slate-800 dark:text-slate-100" data-odp-id="${safePointId}">
              <div class="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-700">
                <div>
                  <span class="font-black text-sm text-blue-600 dark:text-blue-400">${safeKodeOdp}</span>
                  <div class="text-[10px] text-slate-400 font-mono">${safeWilayah}</div>
                </div>
                <span class="px-2 py-0.5 rounded-full text-[9px] font-bold text-white ${statusBadge}">
                  ${statusText}
                </span>
              </div>

              <div class="mt-2.5 space-y-1.5 text-[11px]">
                <div>
                  <span class="text-slate-400 text-[10px]">Alamat / Lokasi Tiang:</span>
                  <div class="font-semibold text-slate-700 dark:text-slate-200">${safeAddress}</div>
                </div>

                <div class="pt-1.5 border-t border-slate-100 dark:border-slate-800">
                  <div class="flex items-center justify-between text-[10px]">
                    <span class="text-slate-400">Okupansi Port:</span>
                    <strong>${usedPort} dari ${totalPort} Port Terpakai (${availablePort} Kosong)</strong>
                  </div>
                  <div class="w-full bg-slate-200 dark:bg-slate-700 h-2 rounded-full overflow-hidden mt-1">
                    <div class="h-full rounded-full transition-all" style="width: ${percentUsed}%; background-color: ${statusBg};"></div>
                  </div>
                </div>

                <div class="flex items-center justify-between text-[10px] pt-1 border-t border-slate-100 dark:border-slate-800">
                  <span class="text-slate-400">Redaman Optik:</span>
                  <span class="font-mono font-bold ${odpDbmMag > 24 ? 'text-rose-500' : 'text-emerald-500'}">${formattedOdpDbm}</span>
                </div>

                <div class="text-[10px] text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-100 dark:border-slate-800">
                  <strong>Koordinat GPS:</strong> ${lat.toFixed(6)}, ${lng.toFixed(6)}
                </div>

                ${pimpinanActions}
              </div>
            </div>
          `, popupPanOptions);

        // Pasang DOM event listener aman + disableClickPropagation agar klik tombol CRUD di popup selalu responsif (desktop & mobile)
        odpMarker.on('popupopen', (evt) => {
          const popupEl = evt.popup?.getElement?.();
          if (!popupEl) return;
          try {
            L.DomEvent.disableClickPropagation(popupEl);
            L.DomEvent.disableScrollPropagation(popupEl);
          } catch {}
          const editBtn = popupEl.querySelector('[data-webgis-action="edit-odp"]');
          const repositionBtn = popupEl.querySelector('[data-webgis-action="reposition-odp"]');
          const deleteBtn = popupEl.querySelector('[data-webgis-action="delete-odp"]');
          if (editBtn) {
            editBtn.onclick = (clickEv) => {
              L.DomEvent.stop(clickEv);
              odpMarker.closePopup();
              handlePopupEditOdpRef.current?.(point);
            };
          }
          if (repositionBtn) {
            repositionBtn.onclick = (clickEv) => {
              L.DomEvent.stop(clickEv);
              odpMarker.closePopup();
              handlePopupRepositionOdpRef.current?.(point);
            };
          }
          if (deleteBtn) {
            deleteBtn.onclick = (clickEv) => {
              L.DomEvent.stop(clickEv);
              odpMarker.closePopup();
              handlePopupDeleteOdpRef.current?.(point);
            };
          }
        });

        odpMarker.on('click', () => {
          // Tandai sudah difokuskan agar klik langsung pada marker membuka popup mulus tanpa re-flyTo berulang
          focusedOdpIdRef.current = String(point.id);
          onSelectOdpRef.current?.(point.id);
        });

        odpMarkersRef.current[point.id] = odpMarker;
        safeAddLayer(odpContainer, odpMarker);
      });
    }

    // 3. PENANDA TITIK TIKET / TUGAS LAPANGAN
    if (showTasks && Array.isArray(tugas)) {
      tugas.forEach(task => {
        const tLat = parseFloat(task.target_lat ?? task.latitude);
        const tLng = parseFloat(task.target_lng ?? task.longitude);
        if (!isValidCoord(tLat, tLng)) return;

        const config = getTaskTypeConfig(task.jenis_kerja);
        const cust = parseTaskDetails(task);
        const ticketNum = task.nomor_tiket || `TKG-${String(task.id).padStart(4, '0')}`;
        const assignedTech = users.find(u => Number(u.id) === Number(task.teknisi_id))?.nama_lengkap || task.teknisi_nama || 'Belum Ditugaskan';

        const taskIcon = L.divIcon({
          className: 'custom-task-marker',
          html: `
            <div id="task-marker-node-${task.id}" class="task-marker-node flex flex-col items-center cursor-pointer transition-transform hover:scale-125" style="transform: translate(-50%, -100%);">
              <div class="w-8 h-8 rounded-xl border-2 border-white flex items-center justify-center shadow-xl text-white font-black text-xs" style="background-color: ${config.bgColor};">
                <span class="text-[10px] font-bold">${config.code}</span>
              </div>
              <div class="w-2 h-2 rotate-45 -mt-1 border-r-2 border-b-2 border-white" style="background-color: ${config.bgColor};"></div>
            </div>
          `,
          iconSize: [32, 36],
          iconAnchor: [16, 36]
        });

        const safeTicketNum = escapeHtml(ticketNum);
        const safeCustName = escapeHtml(cust.name || ticketNum);
        const safeCustTelp = cust.telp ? ` (${escapeHtml(cust.telp)})` : '';
        const safeCustAddr = escapeHtml(cust.address || task.lokasi);
        const safeAssignedTech = escapeHtml(assignedTech);
        const safeTaskStatus = escapeHtml(task.status || 'Open');

        const taskMarker = L.marker([tLat, tLng], { icon: taskIcon })
          .bindTooltip(`
            <div class="px-2 py-0.5 rounded-full ${config.bgTw} text-white font-extrabold text-[9px] shadow-lg whitespace-nowrap flex items-center gap-1 border border-white/60">
              <span>${config.code}</span>
              <span>${safeCustName}</span>
            </div>
          `, {
            direction: 'top',
            offset: [0, -32],
            permanent: false,
            opacity: 1,
            className: 'odp-leaflet-tooltip'
          })
          .bindPopup(`
            <div class="p-3 text-xs min-w-[250px] text-slate-800 dark:text-slate-100">
              <div class="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-700">
                <div>
                  <span class="font-black text-sm text-blue-600 dark:text-blue-400">#${safeTicketNum}</span>
                  <div class="text-[10px] text-slate-400 font-semibold">${escapeHtml(config.type)}</div>
                </div>
                <span class="px-2 py-0.5 rounded-full text-[9px] font-bold ${config.badgeBg}">
                  ${safeTaskStatus}
                </span>
              </div>

              <div class="mt-2.5 space-y-1.5 text-[11px]">
                <div>
                  <span class="text-slate-400 text-[10px]">Pelanggan:</span>
                  <div class="font-bold text-slate-800 dark:text-slate-100">${safeCustName}${safeCustTelp}</div>
                </div>

                <div>
                  <span class="text-slate-400 text-[10px]">Alamat Pemasangan:</span>
                  <div class="font-semibold text-slate-700 dark:text-slate-200">${safeCustAddr}</div>
                </div>

                <div class="pt-1.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[10px]">
                  <span class="text-slate-400">Teknisi Penanggung Jawab:</span>
                  <span class="font-semibold text-slate-700 dark:text-slate-200">${safeAssignedTech}</span>
                </div>

                <div class="text-[10px] text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-100 dark:border-slate-800">
                  <strong>Koordinat GPS:</strong> ${tLat.toFixed(6)}, ${tLng.toFixed(6)}
                </div>
              </div>
            </div>
          `, popupPanOptions);

        taskMarker.on('click', () => {
          onSelectTugasRef.current?.(task.id);
        });

        taskMarkersRef.current[task.id] = taskMarker;
        safeAddLayer(layerGroup, taskMarker);
      });
    }

    // 4. PENANDA ARMADA TEKNISI LAPANGAN (LIVE GPS REALTIME - CYAN PIN)
    if (showTasks && Array.isArray(fieldTechs)) {
      fieldTechs.forEach(tech => {
        if (!tech || !isValidCoord(tech.lat, tech.lng)) return;
        const safeTechName = escapeHtml(tech.nama_lengkap);
        const safeTechStatus = escapeHtml(tech.status);
        const safeTechLoc = escapeHtml(tech.lokasi_tugas);
        const safeTechEmail = escapeHtml(tech.email || '-');
        const techPinBg = tech.isActive ? 'bg-cyan-500 ring-cyan-400/40' : 'bg-emerald-600 ring-emerald-400/40';
        const techBadgeColor = tech.isActive ? 'bg-cyan-600' : 'bg-emerald-600';
        const techStateBadge = tech.isActive
          ? '<span class="px-2 py-0.5 rounded-full text-[9px] font-bold bg-cyan-500/20 text-cyan-400 border border-cyan-500/30">ON-DUTY</span>'
          : '<span class="px-2 py-0.5 rounded-full text-[9px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">SIAGA POSKO</span>';

        const techIcon = L.divIcon({
          className: 'custom-tech-marker',
          html: `
            <div class="flex flex-col items-center cursor-pointer transition-transform hover:scale-110" style="transform: translate(-50%, -100%);">
              <div class="w-8 h-8 rounded-full ${techPinBg} border-2 border-white shadow-2xl flex items-center justify-center text-white ring-4">
                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/>
                  <circle cx="12" cy="7" r="4"/>
                </svg>
              </div>
              <div class="w-2 h-2 rotate-45 -mt-1 border-r-2 border-b-2 border-white ${tech.isActive ? 'bg-cyan-500' : 'bg-emerald-600'}"></div>
            </div>
          `,
          iconSize: [32, 38],
          iconAnchor: [16, 38]
        });

        const techMarker = L.marker([tech.lat, tech.lng], { icon: techIcon })
          .bindTooltip(`
            <div class="px-2.5 py-0.5 rounded-full ${techBadgeColor} text-white font-extrabold text-[10px] border border-white shadow-xl whitespace-nowrap flex items-center gap-1.5">
              <span class="w-2 h-2 rounded-full bg-white animate-pulse"></span>
              <span>${safeTechName} (${tech.isActive ? 'Bertugas' : 'Siaga STO'})</span>
            </div>
          `, {
            direction: 'top',
            offset: [0, -36],
            permanent: false,
            opacity: 1,
            className: 'odp-leaflet-tooltip'
          })
          .bindPopup(`
            <div class="p-3 text-xs min-w-[240px] text-slate-800 dark:text-slate-100">
              <div class="flex items-center justify-between pb-1.5 border-b border-slate-200 dark:border-slate-700">
                <div class="font-extrabold text-cyan-600 text-sm flex items-center gap-1.5">
                  <span>👷</span> ${safeTechName}
                </div>
                ${techStateBadge}
              </div>
              <div class="mt-2 space-y-1 text-[11px]">
                <div><strong>Status:</strong> ${safeTechStatus}</div>
                <div><strong>Lokasi Saat Ini:</strong> ${safeTechLoc}</div>
                <div><strong>Email:</strong> ${safeTechEmail}</div>
                <div class="text-[10px] text-slate-400 pt-1 font-mono">
                  GPS: ${tech.lat.toFixed(6)}, ${tech.lng.toFixed(6)}
                </div>
              </div>
            </div>
          `, popupPanOptions);

        safeAddLayer(layerGroup, techMarker);
      });
    }

    // Tandai marker & cluster selesai terpasang agar effect fokus pending dapat berjalan aman
    setMarkersReadyVersion(v => v + 1);

    // Cleanup layer group saat effect me-render ulang atau unmount
    return () => {
      if (clusterGroupRef.current) {
        safeClearLayers(clusterGroupRef.current);
        safeRemoveLayer(layerGroupRef.current, clusterGroupRef.current);
        clusterGroupRef.current = null;
      }
      if (layerGroupRef.current) {
        safeClearLayers(layerGroupRef.current);
      }
      odpMarkersRef.current = {};
      taskMarkersRef.current = {};
    };
  }, [odp, tugas, STO_COORDINATES, odpStatusFilter, showOdpPoints, showTasks, isPimpinan, isClusterMode, fieldTechs, users]);

  // Reset tracker bila selectedOdpId berubah atau dihapus
  useEffect(() => {
    if (selectedOdpId == null) {
      focusedOdpIdRef.current = null;
    } else if (focusedOdpIdRef.current !== String(selectedOdpId)) {
      focusedOdpIdRef.current = null;
    }
  }, [selectedOdpId]);

  // Efek Seleksi ODP Ringan: Tunggu map + marker siap (markersReadyVersion > 0) lalu fokus & buka popup
  useEffect(() => {
    if (!selectedOdpId) {
      document.querySelectorAll('.odp-selected-node').forEach(el => {
        el.classList.remove('odp-selected-node', 'scale-125', 'z-50');
      });
      return;
    }

    if (markersReadyVersion === 0 || !mapInstanceRef.current) return;

    const markers = odpMarkersRef.current;
    const targetMarker = markers[selectedOdpId] || markers[Number(selectedOdpId)] || markers[String(selectedOdpId)];

    document.querySelectorAll('.odp-selected-node').forEach(el => {
      el.classList.remove('odp-selected-node', 'scale-125', 'z-50');
    });

    const activeNode = document.getElementById(`odp-marker-node-${selectedOdpId}`);
    if (activeNode) {
      activeNode.classList.add('odp-selected-node', 'scale-125', 'z-50');
    }

    // Cegah re-focus berulang akibat background polling bila ODP yang sama sudah difokuskan
    if (focusedOdpIdRef.current === String(selectedOdpId) && isValidLeafletLayer(targetMarker)) {
      return;
    }

    const didFocus = focusOdpMarkerSafely(targetMarker, null, selectedOdpId);
    if (didFocus && (isValidLeafletLayer(targetMarker) || (odp || []).some(o => String(o.id) === String(selectedOdpId)))) {
      focusedOdpIdRef.current = String(selectedOdpId);
    }
  }, [selectedOdpId, markersReadyVersion, odp, focusOdpMarkerSafely]);

  // Efek Seleksi & Navigasi Tiket di Peta (Reaktivitas Lacak Tiket Pimpinan)
  useEffect(() => {
    if (!selectedTugasId) {
      document.querySelectorAll('.task-selected-node').forEach(el => {
        el.classList.remove('task-selected-node', 'scale-125', 'z-50');
      });
      return;
    }

    // Pastikan layer tugas aktif agar penanda tiket terlihat di peta
    setShowTasks(true);

    if (markersReadyVersion === 0 || !mapInstanceRef.current) return;

    document.querySelectorAll('.task-selected-node').forEach(el => {
      el.classList.remove('task-selected-node', 'scale-125', 'z-50');
    });

    const activeNode = document.getElementById(`task-marker-node-${selectedTugasId}`);
    if (activeNode) {
      activeNode.classList.add('task-selected-node', 'scale-125', 'z-50');
    }

    const marker = taskMarkersRef.current[selectedTugasId] || taskMarkersRef.current[Number(selectedTugasId)];
    const map = mapInstanceRef.current;
    if (isValidLeafletLayer(marker) && map && safeHasLayer(map, marker)) {
      const latlng = typeof marker.getLatLng === 'function' ? marker.getLatLng() : null;
      if (latlng) {
        map.flyTo(latlng, 17, { animate: true, duration: 1.0 });
        try {
          marker.openPopup();
        } catch {}
      }
    } else {
      // Fallback: Cari langsung di daftar tugas jika marker belum termount
      const targetTask = tugas.find(t => Number(t.id) === Number(selectedTugasId));
      if (targetTask && map) {
        const tLat = parseFloat(targetTask.target_lat ?? targetTask.latitude);
        const tLng = parseFloat(targetTask.target_lng ?? targetTask.longitude);
        if (isValidCoord(tLat, tLng)) {
          const openTaskAfterMove = () => {
            const activeMap = mapInstanceRef.current;
            if (!activeMap) return;
            activeMap.off('moveend', openTaskAfterMove);
            const liveTaskMarker = taskMarkersRef.current[selectedTugasId] || taskMarkersRef.current[Number(selectedTugasId)];
            if (isValidLeafletLayer(liveTaskMarker) && safeHasLayer(activeMap, liveTaskMarker)) {
              try {
                liveTaskMarker.openPopup();
              } catch {}
            }
          };
          map.on('moveend', openTaskAfterMove);
          map.flyTo([tLat, tLng], 17, { animate: true, duration: 1.0 });
        }
      }
    }
  }, [selectedTugasId, markersReadyVersion, tugas]);

  // Render Toolbar Kontrol Peta (Dapat digunakan di dalam map untuk desktop & di luar map untuk mobile)
  // Render Toolbar Kontrol Peta (Dikelompokkan rapi, elegan, adaptif Light/Dark Mode)
  const renderToolbarControls = () => (
    <div className="flex items-center gap-1.5 sm:gap-2 flex-nowrap shrink-0">
      {/* 1. Tombol Lapisan Citra Peta / Satelit */}
      <button
        type="button"
        onClick={() => setShowLayerPicker(prev => !prev)}
        className={`h-8 flex items-center gap-1.5 px-2.5 rounded-xl text-xs font-bold border shadow-md transition active:scale-95 cursor-pointer whitespace-nowrap ${
          showLayerPicker
            ? 'bg-rose-600 text-white border-rose-500 shadow-rose-600/20'
            : isDark
            ? 'bg-slate-900/90 hover:bg-slate-800 text-white border-slate-700/80'
            : 'bg-white/95 hover:bg-slate-50 text-slate-800 border-slate-200'
        }`}
        title="Ganti Lapisan Peta / Satelit"
      >
        <Layers className="w-3.5 h-3.5 text-rose-500 shrink-0" />
        <span className="hidden sm:inline">{MAP_LAYERS[activeLayerId]?.name?.replace('Satelit Hybrid', 'Satelit') || 'Peta'}</span>
        <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
      </button>

      {/* 2. Dropdown Filter Status ODP */}
      <div className={`h-8 flex items-center rounded-xl border px-2 text-xs shadow-md ${
        isDark ? 'bg-slate-900/90 border-slate-700/80 text-white' : 'bg-white/95 border-slate-200 text-slate-800'
      }`}>
        <Filter className="w-3.5 h-3.5 mr-1 text-slate-400 shrink-0" />
        <select
          value={odpStatusFilter}
          onChange={(e) => setOdpStatusFilter(e.target.value)}
          className={`text-xs pr-1 py-0.5 focus:outline-none cursor-pointer font-bold border-none ${
            isDark ? 'bg-slate-900 text-white' : 'bg-white text-slate-800'
          }`}
          title="Filter Status ODP"
        >
          <option value="all">Semua Status</option>
          <option value="Tersedia">Tersedia</option>
          <option value="Penuh">Penuh</option>
          <option value="Maintenance">Maintenance</option>
        </select>
      </div>

      {/* 3. Drawer Grouping Wilayah */}
      <button
        type="button"
        onClick={() => setShowGroupDrawer(prev => !prev)}
        className={`h-8 flex items-center gap-1.5 px-2.5 rounded-xl text-xs font-bold border shadow-md transition active:scale-95 cursor-pointer whitespace-nowrap ${
          showGroupDrawer
            ? 'bg-amber-500/20 text-amber-400 border-amber-500/50'
            : isDark
            ? 'bg-slate-900/90 text-slate-300 border-slate-700/80 hover:bg-slate-800'
            : 'bg-white/95 text-slate-700 border-slate-200 hover:bg-slate-50'
        }`}
        title="Buka / Tutup Panel Wilayah ODP"
      >
        <FolderTree className="w-3.5 h-3.5 text-amber-400 shrink-0" />
        <span className="hidden sm:inline">Wilayah</span>
        <span className="px-1.5 py-0.2 rounded-md bg-amber-500/20 text-amber-400 font-mono text-[10px] font-bold">
          {odp.length}
        </span>
      </button>

      {/* 3b. Tombol Pusat Kantor STO Payakumbuh */}
      <button
        type="button"
        onClick={() => {
          const map = mapInstanceRef.current;
          if (!map) return;
          const stoLat = isValidCoord(STO_COORDINATES?.lat, STO_COORDINATES?.lng) ? STO_COORDINATES.lat : DEFAULT_STO_LAT;
          const stoLng = isValidCoord(STO_COORDINATES?.lat, STO_COORDINATES?.lng) ? STO_COORDINATES.lng : DEFAULT_STO_LNG;
          map.flyTo([stoLat, stoLng], 17, { animate: true, duration: 0.9 });
          if (stoMarkerRef.current) {
            setTimeout(() => {
              try { stoMarkerRef.current?.openPopup(); } catch {}
            }, 400);
          }
        }}
        className={`h-8 flex items-center gap-1.5 px-2.5 rounded-xl text-xs font-bold border shadow-md transition active:scale-95 cursor-pointer whitespace-nowrap ${
          isDark
            ? 'bg-slate-900/90 text-rose-400 border-rose-500/40 hover:bg-rose-950/50'
            : 'bg-white/95 text-rose-600 border-rose-200 hover:bg-rose-50'
        }`}
        title="Fokus ke Lokasi Kantor Sentral STO Payakumbuh (-0.228502, 100.624481)"
      >
        <Compass className="w-3.5 h-3.5 text-rose-500 shrink-0" />
        <span className="hidden sm:inline">Kantor STO</span>
      </button>

      {/* 4. Pinpoint & Form Manual untuk Pimpinan */}
      {isPimpinan && (
        <div className={`flex items-center rounded-xl p-0.5 border shadow-md ${
          isDark ? 'bg-slate-900/90 border-slate-700/80' : 'bg-white/95 border-slate-200'
        }`}>
          {/* Tombol Pinpoint */}
          <button
            type="button"
            onClick={() => {
              const nextMode = !isPinpointMode;
              setIsPinpointMode(nextMode);
              if (nextMode) {
                showToast('🎯 Mode Pinpoint: Klik lokasi di peta untuk meletakkan titik ODP', 'info');
              } else {
                if (tempMarkerRef.current && mapInstanceRef.current) {
                  safeRemoveLayer(mapInstanceRef.current, tempMarkerRef.current);
                  tempMarkerRef.current = null;
                }
                showToast('Mode Pinpoint dibatalkan', 'info');
              }
            }}
            className={`h-7 px-2.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap active:scale-95 ${
              isPinpointMode
                ? 'bg-amber-500 text-slate-950 shadow-sm animate-pulse'
                : isDark
                ? 'bg-emerald-600/30 text-emerald-400 border border-emerald-500/40 hover:bg-emerald-600/50'
                : 'bg-emerald-50 text-emerald-700 border border-emerald-300 hover:bg-emerald-100'
            }`}
            title={isPinpointMode ? 'Batalkan Pinpoint (Esc)' : 'Tambah ODP: Klik peta untuk letakkan titik baru'}
          >
            <MapPin className={`w-3.5 h-3.5 shrink-0 ${isPinpointMode ? 'text-slate-950' : 'text-emerald-500'}`} />
            <span className="hidden sm:inline">{isPinpointMode ? 'Batal' : '+ Pinpoint'}</span>
          </button>

          <div className={`w-px h-3.5 mx-0.5 ${isDark ? 'bg-slate-700' : 'bg-slate-200'}`} />

          {/* Tombol Form Manual */}
          <button
            type="button"
            onClick={handleOpenManualModal}
            className={`h-7 px-2 rounded-lg text-xs font-bold transition flex items-center gap-1 cursor-pointer whitespace-nowrap active:scale-95 ${
              isDark
                ? 'text-slate-300 hover:text-white hover:bg-slate-800'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
            title="Input ODP Manual via Formulir"
          >
            <Plus className="w-3.5 h-3.5 text-blue-500 shrink-0" />
            <span className="hidden sm:inline">Manual</span>
          </button>
        </div>
      )}
    </div>
  );

  return (
    <div
      ref={mapContainerRef}
      className={`relative isolate flex flex-col w-full h-full transition-all ${
        isFullscreen ? 'fixed inset-0 z-[500] w-screen h-screen bg-slate-950 p-2 rounded-none' : ''
      }`}
    >
      {/* Kontainer Utama Peta */}
      <div className={`relative isolate w-full h-full min-h-[420px] sm:min-h-[480px] overflow-hidden shadow-lg border border-slate-200 dark:border-slate-800 flex-1 ${
        isFullscreen ? 'rounded-xl' : 'rounded-2xl'
      }`}>
        {/* Map Container */}
        <div ref={mapRef} className="w-full h-full z-10" />

        {/* Floating Indicator Banner Saat Mode Pinpoint atau Pindah Lokasi ODP Aktif */}
        {repositioningOdp && (
          <div className="absolute top-14 left-1/2 -translate-x-1/2 z-[400] bg-blue-600 text-white px-4 py-2 rounded-2xl shadow-2xl border-2 border-white flex items-center gap-2.5">
            <Crosshair className="w-4 h-4 text-white animate-spin" />
            <span className="text-xs font-extrabold tracking-wide whitespace-nowrap">
              📍 Pindah Lokasi {repositioningOdp.kode_odp}: Klik titik baru di peta!
            </span>
            <button
              type="button"
              onClick={() => setRepositioningOdp(null)}
              className="px-2 py-0.5 rounded-lg bg-slate-950 text-white font-bold text-[10px] hover:bg-slate-800 cursor-pointer ml-1"
            >
              Batal (Esc)
            </button>
          </div>
        )}
        {isPinpointMode && (
          <div className="absolute top-14 left-1/2 -translate-x-1/2 z-[400] bg-amber-500 text-slate-950 px-4 py-2 rounded-2xl shadow-2xl border-2 border-white flex items-center gap-2.5 animate-bounce">
            <Crosshair className="w-4 h-4 text-slate-950 animate-spin" />
            <span className="text-xs font-extrabold tracking-wide whitespace-nowrap">
              🎯 Mode Pinpoint Aktif: Klik lokasi mana saja di peta untuk meletakkan titik ODP!
            </span>
            <button
              type="button"
              onClick={() => {
                setIsPinpointMode(false);
                if (tempMarkerRef.current && mapInstanceRef.current) {
                  safeRemoveLayer(mapInstanceRef.current, tempMarkerRef.current);
                  tempMarkerRef.current = null;
                }
              }}
              className="px-2 py-0.5 rounded-lg bg-slate-950 text-white font-bold text-[10px] hover:bg-slate-800 cursor-pointer ml-1"
            >
              Batal (Esc)
            </button>
          </div>
        )}

        {/* Top Floating Control Bar (Bebas tabrakan dengan zoom, rapi & scrollable horizontal jika resolusi sempit) */}
        <div className="flex absolute top-3 left-3 right-14 z-20 items-center pointer-events-none">
          <div className="max-w-full overflow-x-auto no-scrollbar pointer-events-auto">
            {renderToolbarControls()}
          </div>
        </div>

        {/* Dropdown Pemilihan Layer Peta Satelit / Street (Floating tanpa terpotong overflow) */}
        {showLayerPicker && (
          <>
            <div
              className="fixed inset-0 z-[990]"
              onClick={() => setShowLayerPicker(false)}
            />
            <div className={`absolute top-14 left-3 w-64 rounded-2xl border shadow-2xl p-2 text-xs space-y-1 z-[1000] backdrop-blur-xl animate-in fade-in zoom-in-95 pointer-events-auto ${
              isDark ? 'bg-slate-900/95 border-slate-700 text-white shadow-black/60' : 'bg-white/98 border-slate-200 text-slate-800 shadow-2xl'
            }`}>
              <div className={`px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider flex items-center justify-between border-b ${
                isDark ? 'text-slate-400 border-slate-800' : 'text-slate-500 border-slate-100'
              }`}>
                <span>Pilih Tampilan Citra Peta</span>
                <button
                  type="button"
                  onClick={() => setShowLayerPicker(false)}
                  className="p-1 rounded-lg hover:bg-slate-700/40 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="space-y-1 max-h-72 overflow-y-auto">
                {Object.values(MAP_LAYERS).map((layer) => (
                  <button
                    key={layer.id}
                    type="button"
                    onClick={() => {
                      switchBaseLayer(layer.id);
                      setShowLayerPicker(false);
                    }}
                    className={`w-full flex items-center justify-between p-2.5 rounded-xl text-left transition cursor-pointer active:scale-95 ${
                      activeLayerId === layer.id
                        ? 'bg-rose-600 text-white font-bold shadow-md shadow-rose-600/30'
                        : isDark ? 'text-slate-300 hover:bg-slate-800/80' : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <div>
                      <div className="font-semibold text-xs">{layer.name}</div>
                      <div className="text-[10px] opacity-75">{layer.desc}</div>
                    </div>
                    {activeLayerId === layer.id && <Check className="w-4 h-4 shrink-0 text-white" />}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        {/* Kontrol Kanan Atas: Tombol Fullscreen Icon-Only di Pojok Kanan Atas Bebas Tabrakan */}
        <div className="absolute top-3 right-3 z-20">
          <button
            type="button"
            onClick={toggleFullscreen}
            className={`w-8 h-8 rounded-xl flex items-center justify-center shadow-xl transition active:scale-95 cursor-pointer backdrop-blur-md border ${
              isDark
                ? 'bg-slate-900/95 hover:bg-slate-800 text-slate-200 hover:text-white border-slate-700'
                : 'bg-white/95 hover:bg-slate-50 text-slate-700 hover:text-slate-950 border-slate-200'
            }`}
            title={isFullscreen ? 'Keluar Layar Penuh (ESC)' : 'Layar Penuh (Fullscreen)'}
          >
            {isFullscreen ? (
              <Minimize2 className="w-4 h-4 text-emerald-400" />
            ) : (
              <Maximize2 className="w-4 h-4 text-blue-400" />
            )}
          </button>
        </div>

      {/* DRAWER PENGELOMPOKAN (GROUPING) ODP PER WILAYAH */}
      {showGroupDrawer && (
        <div className={`absolute top-14 left-2 right-2 md:right-auto md:left-3 z-35 md:w-80 bottom-12 max-h-[calc(100%-72px)] overflow-y-auto rounded-3xl backdrop-blur-md border shadow-2xl p-4 text-xs space-y-3 animate-in fade-in slide-in-from-left-4 ${
          isDark
            ? 'bg-slate-900/95 border-slate-700 text-white'
            : 'bg-white/95 border-slate-200 text-slate-800 shadow-xl'
        }`}>
          <div className={`flex items-center justify-between pb-2 border-b ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
            <div className="flex items-center gap-2">
              <FolderTree className="w-4 h-4 text-amber-400" />
              <div>
                <h4 className={`font-extrabold text-xs ${isDark ? 'text-white' : 'text-slate-900'}`}>Pengelompokan ODP Wilayah</h4>
                <p className={`text-[10px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{odp.length} Total Titik Terdata</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowGroupDrawer(false)}
              className={`p-1.5 rounded-lg transition cursor-pointer ${
                isDark ? 'text-slate-400 hover:text-white hover:bg-slate-800/80' : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100'
              }`}
              title="Tutup Panel"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="space-y-2">
            {Object.keys(groupedOdps).length === 0 ? (
              <div className="text-center py-4 text-slate-500 text-xs">
                Tidak ada ODP pada filter ini
              </div>
            ) : (
              Object.entries(groupedOdps).map(([wilayah, items]) => {
                const isExpanded = expandedGroups[wilayah] !== false;
                const totalPorts = items.reduce((acc, curr) => acc + (Number(curr.kapasitas_port) || 8), 0);
                const usedPorts = items.reduce((acc, curr) => acc + (Number(curr.port_terpakai) || 0), 0);

                return (
                  <div key={wilayah} className="rounded-2xl border border-slate-800 bg-slate-950/60 overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setExpandedGroups(prev => ({ ...prev, [wilayah]: !isExpanded }))}
                      className="w-full p-2.5 flex items-center justify-between bg-slate-900/80 hover:bg-slate-800/80 transition text-left"
                    >
                      <div className="flex items-center gap-1.5 font-bold text-[11px] text-slate-200">
                        {isExpanded ? <ChevronDown className="w-3.5 h-3.5 text-slate-400" /> : <ChevronRight className="w-3.5 h-3.5 text-slate-400" />}
                        <span>{wilayah}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] font-mono text-emerald-400 font-bold">
                          {usedPorts}/{totalPorts} Port
                        </span>
                        <span className="px-1.5 py-0.2 rounded-md bg-blue-500/20 text-blue-400 text-[10px] font-bold">
                          {items.length}
                        </span>
                      </div>
                    </button>

                    {isExpanded && (
                      <div className="p-2 space-y-1.5 border-t border-slate-800/80 divide-y divide-slate-800/40">
                        {items.map(point => {
                          const used = Number(point.port_terpakai) || 0;
                          const cap = Number(point.kapasitas_port) || 8;
                          const isFull = used >= cap || point.status === 'Penuh';

                          return (
                            <div
                              key={point.id}
                              className="pt-1.5 first:pt-0 flex items-center justify-between hover:bg-slate-900/50 p-1 rounded-lg transition"
                            >
                              <div
                                onClick={() => flyToOdp(point)}
                                className="cursor-pointer flex-1 pr-2"
                              >
                                <div className="flex items-center gap-1.5">
                                  <span className="font-mono font-bold text-amber-400 text-[11px]">{point.kode_odp}</span>
                                  <span className={`px-1.5 py-0.2 rounded text-[8px] font-bold ${isFull ? 'bg-rose-500/20 text-rose-400' : 'bg-emerald-500/20 text-emerald-400'}`}>
                                    {point.status}
                                  </span>
                                </div>
                                <div className="text-[10px] text-slate-400 truncate max-w-[180px]">
                                  {point.alamat || point.nama_lokasi}
                                </div>
                              </div>

                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => flyToOdp(point)}
                                  className="p-1 text-slate-400 hover:text-white rounded"
                                  title="Arahkan Peta ke ODP ini"
                                >
                                  <Compass className="w-3.5 h-3.5 text-blue-400" />
                                </button>
                                {isPimpinan && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingOdp(point);
                                        setShowEditModal(true);
                                      }}
                                      className="p-1 text-slate-400 hover:text-blue-400 rounded"
                                      title="Edit ODP"
                                    >
                                      <Edit2 className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handlePopupDeleteOdpRef.current?.(point)}
                                      className="p-1 text-slate-400 hover:text-rose-400 rounded cursor-pointer"
                                      title="Hapus ODP"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Floating Bottom Control Bar: Layer Cluster, ODP & Tiket (Dipindah ke bawah agar peta lega dan fokus) */}
      <div className={`absolute bottom-3 left-3 z-20 flex items-center p-1 rounded-2xl border shadow-2xl backdrop-blur-md transition-all pointer-events-auto ${
        isDark ? 'bg-slate-900/90 border-slate-700/80 text-white' : 'bg-white/95 border-slate-200 text-slate-800'
      }`}>
        {/* Toggle Cluster */}
        <button
          type="button"
          onClick={() => {
            const next = !isClusterMode;
            setIsClusterMode(next);
            showToast(next ? '🎯 Mode Cluster Aktif' : '📍 Mode Titik Individual Aktif', 'info');
          }}
          className={`h-7 px-3 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer active:scale-95 ${
            isClusterMode
              ? 'bg-cyan-500 text-white shadow-md shadow-cyan-500/30'
              : isDark ? 'text-slate-400 hover:text-slate-200 hover:bg-slate-800' : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
          }`}
          title={isClusterMode ? 'Nonaktifkan Mode Cluster' : 'Aktifkan Mode Cluster'}
        >
          <Network className="w-3.5 h-3.5 shrink-0" />
          <span>Cluster</span>
        </button>

        <div className={`w-px h-4 mx-1 ${isDark ? 'bg-slate-700' : 'bg-slate-200'}`} />

        {/* Toggle ODP */}
        <button
          type="button"
          onClick={() => {
            setShowOdpPoints(prev => {
              const next = !prev;
              showToast(next ? '📍 Titik ODP ditampilkan' : 'Titik ODP disembunyikan', 'info');
              return next;
            });
          }}
          className={`h-7 px-3 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer active:scale-95 ${
            showOdpPoints
              ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/30'
              : isDark ? 'text-slate-400 hover:text-slate-200 hover:bg-slate-800' : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
          }`}
          title={showOdpPoints ? 'Sembunyikan Titik ODP' : 'Tampilkan Titik ODP'}
        >
          <Radio className="w-3.5 h-3.5 shrink-0" />
          <span>ODP</span>
        </button>

        <div className={`w-px h-4 mx-1 ${isDark ? 'bg-slate-700' : 'bg-slate-200'}`} />

        {/* Toggle Tiket & Teknisi */}
        <button
          type="button"
          onClick={() => {
            setShowTasks(prev => {
              const next = !prev;
              showToast(next ? '👷 Layer Tiket & Teknisi ditampilkan' : 'Layer Tiket & Teknisi disembunyikan', 'info');
              return next;
            });
          }}
          className={`h-7 px-3 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer active:scale-95 ${
            showTasks
              ? 'bg-blue-600 text-white shadow-md shadow-blue-600/30'
              : isDark ? 'text-slate-400 hover:text-slate-200 hover:bg-slate-800' : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
          }`}
          title={showTasks ? 'Sembunyikan Layer Tiket' : 'Tampilkan Layer Tiket'}
        >
          <User className="w-3.5 h-3.5 shrink-0" />
          <span>Tiket</span>
        </button>
      </div>
      </div>

      {/* MODAL 0: PILIH METODE TAMBAH ODP (UNIFIED MODAL DARI HEADER UTAMA) */}
      {showAddMethodModal && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm overflow-y-auto animate-in fade-in">
          <div className="w-full max-w-md bg-slate-900 border border-slate-700 text-white rounded-3xl p-6 shadow-2xl relative space-y-5 my-auto animate-in zoom-in-95">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-emerald-600/20 text-emerald-400 border border-emerald-500/30 flex items-center justify-center">
                  <Plus className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-sm text-white">
                    Tambah Titik ODP Baru
                  </h3>
                  <p className="text-[11px] text-slate-400">Pilih metode penentuan koordinat</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAddMethodModal(false)}
                className="text-slate-400 hover:text-white p-1 rounded-lg"
                title="Tutup"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              {/* Opsi 1: Tandai di Peta (Pinpoint) */}
              <button
                type="button"
                onClick={() => {
                  setShowAddMethodModal(false);
                  setIsPinpointMode(true);
                  showToast('🎯 Mode Pinpoint Aktif: Klik lokasi pada peta untuk meletakkan titik ODP', 'info');
                }}
                className="w-full flex items-start gap-3.5 p-4 rounded-2xl bg-slate-800/70 hover:bg-emerald-950/40 border border-slate-700 hover:border-emerald-500/60 transition group text-left cursor-pointer active:scale-[0.98]"
              >
                <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0 group-hover:scale-110 transition border border-emerald-500/30">
                  <MapPin className="w-5 h-5" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between">
                    <h4 className="font-bold text-xs text-white group-hover:text-emerald-300">
                      Tandai di Peta (Pinpoint)
                    </h4>
                    <span className="text-[9px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                      Rekomendasi
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Pilih titik langsung di peta.
                  </p>
                </div>
              </button>

              {/* Opsi 2: Input Manual */}
              <button
                type="button"
                onClick={() => {
                  setShowAddMethodModal(false);
                  handleOpenManualModal();
                }}
                className="w-full flex items-start gap-3.5 p-4 rounded-2xl bg-slate-800/70 hover:bg-blue-950/40 border border-slate-700 hover:border-blue-500/60 transition group text-left cursor-pointer active:scale-[0.98]"
              >
                <div className="w-10 h-10 rounded-xl bg-blue-500/20 text-blue-400 flex items-center justify-center shrink-0 group-hover:scale-110 transition border border-blue-500/30">
                  <Edit2 className="w-5 h-5" />
                </div>
                <div className="flex-1 min-w-0">
                  <h4 className="font-bold text-xs text-white group-hover:text-blue-300">
                    Input Manual
                  </h4>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Isi koordinat &amp; data manual.
                  </p>
                </div>
              </button>
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="button"
                onClick={() => setShowAddMethodModal(false)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold transition cursor-pointer"
              >
                Batal
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* MODAL 1: FORM TAMBAH TITIK ODP BARU (PIMPINAN) */}
      {showPinpointModal && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm overflow-y-auto animate-in fade-in">
          <div className="w-full max-w-lg bg-slate-900 border border-slate-700 text-white rounded-3xl p-6 shadow-2xl relative space-y-4 my-auto animate-in zoom-in-95">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-emerald-600/20 text-emerald-400 border border-emerald-500/30 flex items-center justify-center">
                  <MapPin className="w-5 h-5 text-emerald-400" />
                </div>
                <div>
                  <h3 className="font-extrabold text-sm text-white">
                    Tambah Titik ODP Baru
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={handleClosePinpointModal}
                className="text-slate-400 hover:text-white p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Banner Koordinat + Tombol GPS Presisi */}
            <div className="p-3 rounded-2xl bg-emerald-950/40 border border-emerald-500/40 flex items-center justify-between gap-2 flex-wrap">
              <div>
                <span className="text-[10px] font-bold text-emerald-400 uppercase tracking-wider block">
                  Koordinat Presisi Leaflet (6 Desimal):
                </span>
                <span className="font-mono text-xs font-bold text-white">
                  Lat: {pinpointCoords.lat} | Lng: {pinpointCoords.lng}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!navigator.geolocation) {
                    showToast('GPS tidak didukung browser ini.', 'warning');
                    return;
                  }
                  navigator.geolocation.getCurrentPosition(
                    (pos) => {
                      const gLat = Number(pos.coords.latitude.toFixed(6));
                      const gLng = Number(pos.coords.longitude.toFixed(6));
                      updatePinpointCoords({ lat: gLat.toFixed(6), lng: gLng.toFixed(6) });
                      fetchReverseGeocodeAddress(gLat, gLng).then((addr) => {
                        if (addr) setPinpointForm(prev => ({ ...prev, alamat: addr }));
                      });
                      showToast('Koordinat GPS akurat berhasil diambil!', 'success');
                    },
                    () => showToast('Izin GPS ditolak / tidak tersedia.', 'warning'),
                    { enableHighAccuracy: true, timeout: 8000 }
                  );
                }}
                className="px-2.5 py-1.5 rounded-xl text-[10px] font-bold bg-emerald-500 hover:bg-emerald-400 text-slate-950 flex items-center gap-1 shadow cursor-pointer"
              >
                <Crosshair className="w-3 h-3" />
                <span>GPS Saya</span>
              </button>
            </div>

            {pinpointError && (
              <div className="p-3 rounded-xl bg-rose-950/60 border border-rose-500/50 text-rose-300 text-xs font-semibold">
                {pinpointError}
              </div>
            )}

            <form onSubmit={handleSavePinpointOdp} className="space-y-3.5 text-xs">
              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1">
                  Kode ODP <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="Contoh: ODP-PYK-FA/007"
                  value={pinpointForm.kode_odp}
                  onChange={(e) => {
                    setPinpointError('');
                    setPinpointForm({ ...pinpointForm, kode_odp: e.target.value });
                  }}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white font-mono uppercase focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-[11px] font-bold text-slate-300">
                    Nama Wilayah / Alamat Tiang ODP <span className="text-rose-500">*</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const pLat = parseGpsCoord(pinpointCoords.lat, NaN);
                      const pLng = parseGpsCoord(pinpointCoords.lng, NaN);
                      if (isValidCoord(pLat, pLng)) {
                        fetchReverseGeocodeAddress(pLat, pLng).then((addr) => {
                          if (addr) {
                            setPinpointForm(prev => ({ ...prev, alamat: addr }));
                            showToast('Nama wilayah diperbarui dari koordinat peta!', 'success');
                          }
                        });
                      }
                    }}
                    disabled={isGeocodingPin}
                    className="text-[10px] font-bold text-emerald-400 hover:text-emerald-300 cursor-pointer disabled:opacity-50"
                  >
                    {isGeocodingPin ? 'Mendeteksi wilayah...' : '↻ Deteksi Nama Wilayah'}
                  </button>
                </div>
                <input
                  type="text"
                  required
                  placeholder={isGeocodingPin ? 'Mendeteksi nama jalan & kelurahan...' : 'Jl. / Kelurahan / Kecamatan, Payakumbuh'}
                  value={pinpointForm.alamat}
                  onChange={(e) => {
                    setPinpointError('');
                    setPinpointForm({ ...pinpointForm, alamat: e.target.value });
                  }}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              {/* Grid Koordinat Latitude & Longitude (Aman Format Titik Desimal 6 Digit) */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1">
                    Latitude (Koordinat) <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    placeholder="-0.228502"
                    value={pinpointCoords.lat ?? ''}
                    onChange={(e) => {
                      const cleanVal = e.target.value.replace(',', '.');
                      updatePinpointCoords({ ...pinpointCoords, lat: cleanVal });
                    }}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white font-mono focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1">
                    Longitude (Koordinat) <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    placeholder="100.624481"
                    value={pinpointCoords.lng ?? ''}
                    onChange={(e) => {
                      const cleanVal = e.target.value.replace(',', '.');
                      updatePinpointCoords({ ...pinpointCoords, lng: cleanVal });
                    }}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white font-mono focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {/* Grid Kapasitas Port, Port Terpakai & Redaman Optik */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1">
                    Kapasitas Port
                  </label>
                  <select
                    value={pinpointForm.kapasitas_port}
                    onChange={(e) => setPinpointForm({ ...pinpointForm, kapasitas_port: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white font-semibold focus:outline-none focus:border-emerald-500 cursor-pointer"
                  >
                    <option value="8">8 Port (Splitter 1:8)</option>
                    <option value="16">16 Port (Splitter 1:16)</option>
                    <option value="24">24 Port (Multi-Splitter / Gedung)</option>
                    <option value="32">32 Port (Splitter 1:32)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1">
                    Port Terpakai (Occupied)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max={pinpointForm.kapasitas_port}
                    value={pinpointForm.port_terpakai}
                    onChange={(e) => setPinpointForm({ ...pinpointForm, port_terpakai: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white font-mono focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1">
                    Redaman Optik (dBm)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    placeholder="-18.5"
                    value={pinpointForm.redaman_dbm ?? '-18.5'}
                    onChange={(e) => setPinpointForm({ ...pinpointForm, redaman_dbm: e.target.value.replace(',', '.') })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white font-mono focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <p className="text-[11px] text-slate-400 mt-1">Standar Telkom: -15 s/d -22 dBm (&gt; -24 dBm anomali)</p>

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={handleClosePinpointModal}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold transition cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingOdp}
                  className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold shadow-lg shadow-emerald-950 transition active:scale-95 cursor-pointer flex items-center gap-2"
                >
                  <Check className="w-4 h-4" />
                  <span>{isSubmittingOdp ? 'Menyimpan...' : 'Simpan Titik ODP'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* MODAL 2: FORM EDIT ODP (PIMPINAN) */}
      {showEditModal && editingOdp && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm overflow-y-auto animate-in fade-in">
          <div className="w-full max-w-lg bg-slate-900 border border-slate-700 text-white rounded-3xl p-6 shadow-2xl relative space-y-4 my-auto animate-in zoom-in-95">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-blue-600/20 text-blue-400 border border-blue-500/30 flex items-center justify-center">
                  <Edit2 className="w-5 h-5 text-blue-400" />
                </div>
                <div>
                  <h3 className="font-extrabold text-sm text-white">
                    Edit Data ODP: {editingOdp.kode_odp}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={handleCloseEditModal}
                className="text-slate-400 hover:text-white p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {editError && (
              <div className="p-3 rounded-xl bg-rose-950/60 border border-rose-500/50 text-rose-300 text-xs font-semibold">
                {editError}
              </div>
            )}

            <form onSubmit={handleSaveEditOdp} className="space-y-3.5 text-xs">
              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1">
                  Kode ODP
                </label>
                <input
                  type="text"
                  required
                  value={editingOdp.kode_odp}
                  onChange={(e) => {
                    setEditError('');
                    setEditingOdp({ ...editingOdp, kode_odp: e.target.value });
                  }}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white font-mono uppercase focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-[11px] font-bold text-slate-300">
                    Alamat / Lokasi Tiang
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const pLat = parseGpsCoord(editingOdp.latitude, NaN);
                      const pLng = parseGpsCoord(editingOdp.longitude, NaN);
                      if (isValidCoord(pLat, pLng)) {
                        fetchReverseGeocodeAddress(pLat, pLng).then((addr) => {
                          if (addr) {
                            setEditingOdp(prev => prev ? { ...prev, alamat: addr, nama_lokasi: addr } : prev);
                            showToast('Nama wilayah diperbarui dari koordinat peta!', 'success');
                          }
                        });
                      }
                    }}
                    disabled={isGeocodingPin}
                    className="text-[10px] font-bold text-blue-400 hover:text-blue-300 cursor-pointer disabled:opacity-50"
                  >
                    {isGeocodingPin ? 'Mendeteksi wilayah...' : '↻ Deteksi Nama Wilayah'}
                  </button>
                </div>
                <input
                  type="text"
                  required
                  value={editingOdp.alamat || editingOdp.nama_lokasi || ''}
                  onChange={(e) => {
                    setEditError('');
                    setEditingOdp({ ...editingOdp, alamat: e.target.value, nama_lokasi: e.target.value });
                  }}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1">
                    Latitude (Koordinat) <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={editingOdp.latitude}
                    onChange={(e) => setEditingOdp({ ...editingOdp, latitude: e.target.value.replace(',', '.') })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white font-mono focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1">
                    Longitude (Koordinat) <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={editingOdp.longitude}
                    onChange={(e) => setEditingOdp({ ...editingOdp, longitude: e.target.value.replace(',', '.') })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white font-mono focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1">
                    Kapasitas Port
                  </label>
                  <select
                    value={editingOdp.kapasitas_port}
                    onChange={(e) => setEditingOdp({ ...editingOdp, kapasitas_port: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white font-semibold focus:outline-none focus:border-blue-500 cursor-pointer"
                  >
                    <option value="8">8 Port (Splitter 1:8)</option>
                    <option value="16">16 Port (Splitter 1:16)</option>
                    <option value="24">24 Port (Multi-Splitter / Gedung)</option>
                    <option value="32">32 Port (Splitter 1:32)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1">
                    Port Terpakai
                  </label>
                  <input
                    type="number"
                    min="0"
                    max={editingOdp.kapasitas_port}
                    value={editingOdp.port_terpakai}
                    onChange={(e) => setEditingOdp({ ...editingOdp, port_terpakai: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white font-mono focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1">
                    Redaman (dBm)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    placeholder="-18.5"
                    value={editingOdp.redaman_dbm !== undefined && editingOdp.redaman_dbm !== null ? String(editingOdp.redaman_dbm).replace(',', '.') : '-18.5'}
                    onChange={(e) => setEditingOdp({ ...editingOdp, redaman_dbm: e.target.value.replace(',', '.') })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white font-mono focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1">
                    Status
                  </label>
                  <select
                    value={editingOdp.status}
                    onChange={(e) => setEditingOdp({ ...editingOdp, status: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white focus:outline-none focus:border-blue-500 cursor-pointer"
                  >
                    <option value="Tersedia">Tersedia</option>
                    <option value="Hampir Penuh">Hampir Penuh</option>
                    <option value="Penuh">Penuh</option>
                    <option value="Maintenance">Maintenance</option>
                  </select>
                </div>
              </div>

              <p className="text-[11px] text-slate-400 mt-1">Standar Telkom: -15 s/d -22 dBm (&gt; -24 dBm anomali)</p>

              <div className="pt-2 flex items-center justify-between gap-2 border-t border-slate-800">
                <button
                  type="button"
                  disabled={isSubmittingOdp}
                  onClick={() => handlePopupDeleteOdpRef.current?.(editingOdp)}
                  className="px-3.5 py-2 rounded-xl bg-rose-950/60 hover:bg-rose-600 text-rose-300 hover:text-white border border-rose-500/40 font-bold transition cursor-pointer flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Hapus ODP</span>
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCloseEditModal}
                    className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold transition cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmittingOdp}
                    className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white font-bold shadow-lg shadow-blue-950 transition active:scale-95 cursor-pointer flex items-center gap-2"
                  >
                    <Check className="w-4 h-4" />
                    <span>{isSubmittingOdp ? 'Menyimpan...' : 'Simpan Perubahan ODP'}</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* Leaflet Tooltip & Cluster & Zoom Control Styling */}
      <style>{`
        .leaflet-tooltip.odp-leaflet-tooltip {
          background: transparent !important;
          border: none !important;
          box-shadow: none !important;
          padding: 0 !important;
        }
        .leaflet-tooltip.odp-leaflet-tooltip::before {
          display: none !important;
        }
        .custom-cluster-marker {
          background: transparent !important;
          border: none !important;
        }
        .leaflet-bar {
          border-radius: 12px !important;
          overflow: hidden !important;
          border: 1px solid #334155 !important;
          box-shadow: 0 10px 15px -3px rgba(0, 0, 0, 0.4) !important;
        }
        .leaflet-bar a,
        .leaflet-touch .leaflet-bar a {
          background-color: rgba(15, 23, 42, 0.95) !important;
          color: #e2e8f0 !important;
          border-bottom: 1px solid #1e293b !important;
          width: 32px !important;
          height: 32px !important;
          line-height: 30px !important;
          display: flex !important;
          align-items: center !important;
          justify-content: center !important;
          transition: all 0.15s ease !important;
        }
        .leaflet-bar a:hover,
        .leaflet-touch .leaflet-bar a:hover {
          background-color: #1e293b !important;
          color: #ffffff !important;
        }
      `}</style>

    </div>
  );
}
