import React, { useRef, useState, useEffect, useCallback } from 'react';
import { RotateCcw, Check, PenTool } from 'lucide-react';

export default function DigitalSignaturePad({
  label = 'Tanda Tangan Digital',
  placeholder = 'Goreskan tanda tangan di sini (jari / stylus / mouse)...',
  onSave,
  onChange,
  isDark = true,
  heightClass = 'h-32',
  required = false
}) {
  const notifyChange = onSave || onChange;
  const canvasRef = useRef(null);
  const drawingRef = useRef(false);
  const [hasDrawn, setHasDrawn] = useState(false);

  const setupContext = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const ctx = canvas.getContext('2d');
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // Tinta biru-hitam pekat agar hasil cetak A4 BASTP tajam & profesional
    ctx.strokeStyle = '#0f172a';
    return ctx;
  }, []);

  useEffect(() => {
    setupContext();
  }, [setupContext]);

  const getPoint = (e) => {
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const clientX = e.touches && e.touches.length > 0 ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches && e.touches.length > 0 ? e.touches[0].clientY : e.clientY;
    return {
      x: (clientX - rect.left) * scaleX,
      y: (clientY - rect.top) * scaleY
    };
  };

  const handlePointerDown = (e) => {
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (e.pointerId !== undefined && canvas.setPointerCapture) {
      try { canvas.setPointerCapture(e.pointerId); } catch {}
    }
    const ctx = setupContext();
    if (!ctx) return;
    const { x, y } = getPoint(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + 0.1, y + 0.1);
    ctx.stroke();
    drawingRef.current = true;
    setHasDrawn(true);
  };

  const handlePointerMove = (e) => {
    if (!drawingRef.current) return;
    e.preventDefault();
    const ctx = setupContext();
    if (!ctx) return;
    const { x, y } = getPoint(e);
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const finishStroke = (e) => {
    if (!drawingRef.current) return;
    if (e && e.preventDefault) e.preventDefault();
    drawingRef.current = false;
    if (notifyChange && canvasRef.current) {
      notifyChange(canvasRef.current.toDataURL('image/png'));
    }
  };

  const handleClear = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasDrawn(false);
    if (notifyChange) notifyChange(null);
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className={`flex items-center gap-1.5 font-bold ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
          <PenTool className="w-3.5 h-3.5 text-rose-500 shrink-0" />
          <span>{label}{required ? ' *' : ''}</span>
        </span>
        <div className="flex items-center gap-2 shrink-0">
          {hasDrawn && (
            <span className="text-[10px] text-emerald-500 font-bold flex items-center gap-0.5">
              <Check className="w-3 h-3" /> Tersimpan
            </span>
          )}
          <button
            type="button"
            onClick={handleClear}
            className="text-[10px] font-bold text-rose-400 hover:text-rose-300 flex items-center gap-1 px-2 py-0.5 rounded-lg border border-rose-500/30 bg-rose-500/10 transition cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Hapus</span>
          </button>
        </div>
      </div>

      {/* Area tanda tangan selalu terang agar coretan tinta jelas di HP maupun cetak PDF A4 */}
      <div className={`relative border-2 border-dashed rounded-2xl overflow-hidden bg-white ${
        hasDrawn ? 'border-emerald-500/70' : isDark ? 'border-slate-600' : 'border-slate-300'
      }`}>
        <canvas
          ref={canvasRef}
          width={520}
          height={180}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishStroke}
          onPointerCancel={finishStroke}
          onPointerLeave={finishStroke}
          style={{ touchAction: 'none' }}
          className={`w-full ${heightClass} cursor-crosshair block select-none`}
        />

        {!hasDrawn && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none text-slate-400 text-[11px] italic px-4 text-center">
            {placeholder}
          </div>
        )}
      </div>
    </div>
  );
}
