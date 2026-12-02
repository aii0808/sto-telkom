import React, { useEffect, useId, useRef, useState, useCallback } from 'react';
import { Html5Qrcode, Html5QrcodeScannerState, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import {
  Camera,
  RefreshCw,
  SwitchCamera,
  AlertTriangle,
  CheckCircle2,
  X,
  Loader2,
  ScanBarcode
} from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';

// Format barcode 1D dus perangkat ONT (ZTE/Huawei/FiberHome) + QR Code
const SUPPORTED_BARCODE_FORMATS = [
  Html5QrcodeSupportedFormats.CODE_128,
  Html5QrcodeSupportedFormats.CODE_39,
  Html5QrcodeSupportedFormats.EAN_13,
  Html5QrcodeSupportedFormats.EAN_8,
  Html5QrcodeSupportedFormats.UPC_A,
  Html5QrcodeSupportedFormats.ITF,
  Html5QrcodeSupportedFormats.CODABAR,
  Html5QrcodeSupportedFormats.QR_CODE
];

const SUPPORTED_FORMAT_LABELS = [
  'Code 128',
  'Code 39',
  'EAN-13/8',
  'UPC-A',
  'ITF',
  'Codabar',
  'QR Code'
];

function formatCameraError(err) {
  const raw = typeof err === 'string'
    ? err
    : `${err?.name || ''} ${err?.message || ''}`.trim();
  const lower = raw.toLowerCase();

  if (lower.includes('notallowederror') || lower.includes('permission denied') || lower.includes('permissiondismissed')) {
    return 'Izin akses kamera ditolak oleh browser. Aktifkan izin kamera pada ikon gembok di bilah alamat, lalu klik "Coba Lagi".';
  }
  if (lower.includes('notfounderror') || lower.includes('devicesnotfound') || lower.includes('requested device not found') || lower.includes('no camera')) {
    return 'Kamera atau webcam tidak terdeteksi pada perangkat ini. Anda tetap dapat mengetik SN manual atau memakai USB Barcode Scanner di bawah.';
  }
  if (lower.includes('notreadableerror') || lower.includes('trackstarterror') || lower.includes('could not start video') || lower.includes('device in use')) {
    return 'Kamera sedang digunakan oleh aplikasi atau tab lain. Tutup aplikasi lain yang memakai kamera, lalu klik "Coba Lagi".';
  }
  if (lower.includes('secure context') || lower.includes('only secure origins') || lower.includes('https')) {
    return 'Akses kamera hanya diizinkan pada koneksi HTTPS atau localhost. Gunakan input manual / USB Barcode Scanner di bawah.';
  }
  if (lower.includes('overconstrainederror')) {
    return 'Konfigurasi kamera tidak kompatibel dengan perangkat ini. Klik "Coba Lagi" atau pilih kamera lain.';
  }
  return raw
    ? `Kamera gagal diaktifkan (${raw.slice(0, 140)}). Gunakan input manual SN di bawah.`
    : 'Kamera gagal diaktifkan. Gunakan input manual SN di bawah.';
}

async function stopScannerSafely(scanner, containerId) {
  if (scanner) {
    try {
      const state = typeof scanner.getState === 'function' ? scanner.getState() : null;
      if (
        scanner.isScanning ||
        state === Html5QrcodeScannerState.SCANNING ||
        state === Html5QrcodeScannerState.PAUSED
      ) {
        await scanner.stop();
      }
    } catch {
      // Abaikan jika instance memang belum mulai atau sudah berhenti
    }
    try {
      scanner.clear();
    } catch {
      // Abaikan jika elemen DOM sudah tidak ada
    }
  }

  // Pengaman ekstra: pastikan track kamera pada elemen video ikut dimatikan agar lampu webcam mati seketika
  if (containerId && typeof document !== 'undefined') {
    const container = document.getElementById(containerId);
    const videoEl = container?.querySelector('video');
    const stream = videoEl?.srcObject;
    if (stream && typeof stream.getTracks === 'function') {
      stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore
        }
      });
    }
    if (videoEl) {
      videoEl.srcObject = null;
    }
  }
}

export default function BarcodeScannerCamera({
  onScanSuccess,
  onClose,
  scanCooldownMs = 1800,
  lastCaptureInfo = null
}) {
  const { isDark } = useTheme();
  const rawReactId = useId();
  const readerElementId = `sto-barcode-reader-${rawReactId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const [cameras, setCameras] = useState([]);
  const [selectedCameraId, setSelectedCameraId] = useState(null);
  const [activeCameraId, setActiveCameraId] = useState(null);
  const [activeCameraLabel, setActiveCameraLabel] = useState('Mencari kamera...');
  const [status, setStatus] = useState('initializing'); // 'initializing' | 'scanning' | 'error'
  const [errorMessage, setErrorMessage] = useState('');
  const [retryToken, setRetryToken] = useState(0);

  const onScanSuccessRef = useRef(onScanSuccess);
  useEffect(() => {
    onScanSuccessRef.current = onScanSuccess;
  }, [onScanSuccess]);

  const scannerRef = useRef(null);
  const lifecycleQueueRef = useRef(Promise.resolve());
  const lastScanRef = useRef({ code: '', timestamp: 0 });

  useEffect(() => {
    let isCancelled = false;

    const startCameraLifecycle = async () => {
      if (typeof window === 'undefined' || !navigator?.mediaDevices?.getUserMedia) {
        if (!isCancelled) {
          setStatus('error');
          setErrorMessage(
            !window?.isSecureContext
              ? 'Akses kamera browser memerlukan HTTPS atau localhost. Gunakan input manual SN / USB Barcode Scanner di bawah.'
              : 'Browser Anda tidak mendukung akses kamera MediaDevices. Gunakan input manual SN / USB Barcode Scanner di bawah.'
          );
        }
        return;
      }

      if (!window.isSecureContext) {
        if (!isCancelled) {
          setStatus('error');
          setErrorMessage('Akses kamera memerlukan koneksi HTTPS atau localhost. Anda tetap dapat menginput SN manual / USB Barcode Scanner di bawah.');
        }
        return;
      }

      if (!isCancelled) {
        setStatus('initializing');
        setErrorMessage('');
        // Beri satu frame agar kontainer preview ter-render dengan dimensi non-nol sebelum Html5Qrcode membaca clientWidth
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }

      // Hentikan instance sebelumnya secara aman bila masih aktif
      if (scannerRef.current) {
        const previous = scannerRef.current;
        scannerRef.current = null;
        await stopScannerSafely(previous, readerElementId);
      }

      if (isCancelled) return;

      let availableCameras = [];
      try {
        availableCameras = await Html5Qrcode.getCameras();
      } catch (err) {
        if (!isCancelled) {
          setStatus('error');
          setErrorMessage(formatCameraError(err));
        }
        return;
      }

      if (isCancelled) return;

      if (!Array.isArray(availableCameras) || availableCameras.length === 0) {
        setCameras([]);
        setStatus('error');
        setErrorMessage('Tidak ada kamera atau webcam yang tersedia pada perangkat ini. Gunakan input manual SN / USB Barcode Scanner di bawah.');
        return;
      }

      setCameras(availableCameras);

      const containerEl = document.getElementById(readerElementId);
      if (!containerEl) return;

      const html5QrCode = new Html5Qrcode(readerElementId, {
        formatsToSupport: SUPPORTED_BARCODE_FORMATS,
        verbose: false,
        useBarCodeDetectorIfSupported: true
      });
      scannerRef.current = html5QrCode;

      const scanConfig = {
        fps: 10,
        disableFlip: false,
        qrbox: (viewfinderWidth, viewfinderHeight) => {
          const safeW = Math.max(60, viewfinderWidth - 16);
          const safeH = Math.max(60, viewfinderHeight - 16);
          const targetW = Math.max(120, Math.min(Math.floor(viewfinderWidth * 0.86), 340));
          const targetH = Math.max(70, Math.min(Math.floor(viewfinderHeight * 0.48), 160));
          return {
            width: Math.max(50, Math.min(targetW, safeW)),
            height: Math.max(50, Math.min(targetH, safeH))
          };
        }
      };

      const handleDecoded = (decodedText, decodedResult) => {
        if (isCancelled) return;
        const normalized = String(decodedText || '').trim().toUpperCase();
        if (!normalized) return;

        const now = Date.now();
        if (
          normalized === lastScanRef.current.code &&
          now - lastScanRef.current.timestamp < scanCooldownMs
        ) {
          return;
        }

        lastScanRef.current = { code: normalized, timestamp: now };
        if (typeof onScanSuccessRef.current === 'function') {
          onScanSuccessRef.current(normalized, decodedResult);
        }
      };

      // Tentukan urutan target kamera: environment lebih dulu kecuali user memilih ID kamera spesifik
      const rearCandidate = availableCameras.find((cam) =>
        /back|rear|belakang|environment/i.test(cam.label || '')
      );
      const fallbackCamera = rearCandidate || availableCameras[0];

      const targets = selectedCameraId && availableCameras.some((c) => c.id === selectedCameraId)
        ? [selectedCameraId]
        : [
            { facingMode: 'environment' },
            ...(fallbackCamera?.id ? [fallbackCamera.id] : [])
          ];

      let started = false;
      let lastStartError = null;

      for (const target of targets) {
        if (isCancelled) break;
        try {
          await html5QrCode.start(target, scanConfig, handleDecoded, () => {});
          started = true;
          break;
        } catch (err) {
          lastStartError = err;
          await stopScannerSafely(html5QrCode, readerElementId);
        }
      }

      if (isCancelled) {
        scannerRef.current = null;
        await stopScannerSafely(html5QrCode, readerElementId);
        return;
      }

      if (started) {
        let resolvedId = selectedCameraId || fallbackCamera?.id || null;
        let resolvedLabel = fallbackCamera?.label || 'Kamera Aktif';
        try {
          const settings = html5QrCode.getRunningTrackSettings?.();
          if (settings?.deviceId) {
            resolvedId = settings.deviceId;
            const matchedCam = availableCameras.find((c) => c.id === settings.deviceId);
            if (matchedCam?.label) {
              resolvedLabel = matchedCam.label;
            }
          } else if (selectedCameraId) {
            const matchedCam = availableCameras.find((c) => c.id === selectedCameraId);
            if (matchedCam?.label) {
              resolvedLabel = matchedCam.label;
            }
          }
        } catch {
          // Gunakan label fallback jika metadata track tidak tersedia
        }

        setActiveCameraId(resolvedId);
        setActiveCameraLabel(resolvedLabel);
        setStatus('scanning');
      } else {
        scannerRef.current = null;
        setStatus('error');
        setErrorMessage(formatCameraError(lastStartError));
      }
    };

    lifecycleQueueRef.current = lifecycleQueueRef.current
      .then(() => startCameraLifecycle())
      .catch(() => {});

    return () => {
      isCancelled = true;
      const cleanup = async () => {
        const instance = scannerRef.current;
        scannerRef.current = null;
        await stopScannerSafely(instance, readerElementId);
      };
      lifecycleQueueRef.current = lifecycleQueueRef.current
        .then(() => cleanup())
        .catch(() => {});
    };
  }, [readerElementId, selectedCameraId, retryToken, scanCooldownMs]);

  const handleSwitchCamera = useCallback(() => {
    if (cameras.length <= 1) return;
    const currentId = selectedCameraId || activeCameraId;
    const currentIndex = currentId
      ? cameras.findIndex((c) => c.id === currentId)
      : 0;
    const safeIndex = currentIndex >= 0 ? currentIndex : 0;
    const nextIndex = (safeIndex + 1) % cameras.length;
    setSelectedCameraId(cameras[nextIndex].id);
  }, [cameras, selectedCameraId, activeCameraId]);

  const handleRetry = useCallback(() => {
    setStatus('initializing');
    setErrorMessage('');
    setRetryToken((prev) => prev + 1);
  }, []);

  return (
    <div
      className={`rounded-2xl border p-3.5 sm:p-4 space-y-3 ${
        isDark
          ? 'bg-slate-950/90 border-purple-500/40 text-slate-200'
          : 'bg-slate-950 border-purple-500/40 text-slate-200'
      }`}
    >
      {/* Header Kontrol Kamera */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-800">
        <div className="flex items-center gap-2 min-w-0">
          <span className="relative flex h-2.5 w-2.5 shrink-0">
            {status === 'scanning' && (
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
            )}
            <span
              className={`relative inline-flex rounded-full h-2.5 w-2.5 ${
                status === 'scanning'
                  ? 'bg-emerald-400'
                  : status === 'error'
                  ? 'bg-rose-500'
                  : 'bg-amber-400'
              }`}
            />
          </span>
          <div className="min-w-0">
            <div className="text-[11px] font-bold text-white truncate flex items-center gap-1.5">
              <Camera className="w-3.5 h-3.5 text-purple-400 shrink-0" />
              <span>
                {status === 'scanning'
                  ? `Scanner Aktif (${activeCameraLabel})`
                  : status === 'error'
                  ? 'Kamera Tidak Tersedia'
                  : 'Menghubungkan Kamera...'}
              </span>
            </div>
            <div className="text-[10px] text-slate-400">
              Arahkan barcode 1D / QR pada dus modem ke dalam bingkai pemindai
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {cameras.length > 1 && (
            <>
              <label htmlFor={`${readerElementId}-cam-select`} className="sr-only">
                Pilih kamera
              </label>
              <select
                id={`${readerElementId}-cam-select`}
                value={selectedCameraId || activeCameraId || cameras[0]?.id || ''}
                onChange={(e) => setSelectedCameraId(e.target.value)}
                className="hidden sm:block max-w-[160px] px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-[10px] text-slate-200 focus:outline-none focus:border-purple-400 cursor-pointer"
              >
                {cameras.map((cam, idx) => (
                  <option key={cam.id} value={cam.id}>
                    {cam.label || `Kamera ${idx + 1}`}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleSwitchCamera}
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] font-bold inline-flex items-center gap-1 transition cursor-pointer"
                title="Ganti kamera berikutnya"
              >
                <SwitchCamera className="w-3.5 h-3.5 text-purple-400" />
                <span>Ganti Kamera</span>
              </button>
            </>
          )}

          {typeof onClose === 'function' && (
            <button
              type="button"
              onClick={onClose}
              className="px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 text-[11px] font-bold inline-flex items-center gap-1 transition cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>Tutup Kamera</span>
            </button>
          )}
        </div>
      </div>

      {/* Area Preview Video html5-qrcode */}
      <div className="relative w-full max-w-md mx-auto">
        <div
          id={readerElementId}
          className={`w-full rounded-xl overflow-hidden bg-slate-900 border ${
            status === 'error'
              ? 'hidden'
              : status === 'scanning'
              ? 'border-purple-500/50 min-h-[230px] sm:min-h-[260px]'
              : 'border-slate-800 min-h-[220px]'
          } [&_video]:!w-full [&_video]:!max-h-72 [&_video]:!object-cover [&_video]:rounded-xl`}
        />

        {status === 'initializing' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-xl bg-slate-950/85 border border-slate-800 p-4 text-center">
            <Loader2 className="w-6 h-6 text-purple-400 animate-spin" />
            <p className="text-xs font-semibold text-slate-200">
              Membuka kamera &amp; inisialisasi dekoder barcode...
            </p>
            <p className="text-[10px] text-slate-400">
              Jika muncul prompt izin browser, pilih &quot;Izinkan / Allow&quot;.
            </p>
          </div>
        )}

        {status === 'error' && (
          <div
            role="alert"
            className="rounded-xl bg-rose-950/30 border border-rose-500/40 p-4 text-center space-y-2.5"
          >
            <div className="inline-flex p-2 rounded-full bg-rose-500/15 text-rose-400">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <p className="text-xs font-bold text-rose-200">
              Kamera Scanner Tidak Dapat Dibuka
            </p>
            <p className="text-[11px] text-slate-300 leading-relaxed">
              {errorMessage}
            </p>
            <button
              type="button"
              onClick={handleRetry}
              className="px-3.5 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-[11px] font-bold inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Coba Lagi</span>
            </button>
          </div>
        )}
      </div>

      {/* Feedback Hasil Scan Terakhir + Format Didukung */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1 text-[10px]">
        <div
          aria-live="polite"
          className="flex items-center gap-1.5 text-slate-300 min-h-[20px]"
        >
          {lastCaptureInfo ? (
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-mono font-bold border ${
                lastCaptureInfo.status === 'added'
                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                  : 'bg-amber-500/15 border-amber-500/30 text-amber-300'
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>
                {lastCaptureInfo.status === 'added'
                  ? `Tersimpan: ${lastCaptureInfo.sn}`
                  : `Duplikat diabaikan: ${lastCaptureInfo.sn}`}
              </span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-slate-400">
              <ScanBarcode className="w-3.5 h-3.5 text-purple-400 shrink-0" />
              <span>Siap memindai otomatis (jeda anti-dobel {(scanCooldownMs / 1000).toFixed(1)} dtk)</span>
            </span>
          )}
        </div>

        <div className="text-slate-400 font-mono truncate" title={SUPPORTED_FORMAT_LABELS.join(', ')}>
          Format: {SUPPORTED_FORMAT_LABELS.join(' · ')}
        </div>
      </div>
    </div>
  );
}
