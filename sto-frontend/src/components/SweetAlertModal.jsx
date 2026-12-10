import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Trash2, HelpCircle, CheckCircle2, X, ShieldAlert } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';

/**
 * SweetAlertModal: Modal Konfirmasi & Prompt Modern (Pengganti window.confirm / window.prompt)
 * Mendukung mode 'confirm' dan 'prompt', tema Dark/Light, dan pintasan keyboard (Escape / Enter).
 */
export default function SweetAlertModal({ config, onResolve }) {
  const { isDark } = useTheme();
  const [inputValue, setInputValue] = useState('');
  const inputRef = useRef(null);

  useEffect(() => {
    if (!config) return;
    setInputValue(config.defaultValue ?? '');
    if (config.mode === 'prompt') {
      setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [config]);

  useEffect(() => {
    if (!config) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        onResolve(config.mode === 'prompt' ? null : false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [config, onResolve]);

  if (!config) return null;

  const variant = config.variant || 'danger'; // 'danger' | 'warning' | 'info' | 'success'
  const isPrompt = config.mode === 'prompt';

  const variantMap = {
    danger: {
      ring: 'bg-rose-500/15 border-rose-500/40 text-rose-500',
      glow: 'shadow-rose-950/50',
      confirmBtn: 'bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-500 hover:to-red-500 text-white shadow-lg shadow-rose-900/40',
      Icon: Trash2
    },
    warning: {
      ring: 'bg-amber-500/15 border-amber-500/40 text-amber-500',
      glow: 'shadow-amber-950/50',
      confirmBtn: 'bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-500 hover:to-orange-500 text-white shadow-lg shadow-amber-900/40',
      Icon: AlertTriangle
    },
    info: {
      ring: 'bg-blue-500/15 border-blue-500/40 text-blue-500',
      glow: 'shadow-blue-950/50',
      confirmBtn: 'bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white shadow-lg shadow-blue-900/40',
      Icon: HelpCircle
    },
    success: {
      ring: 'bg-emerald-500/15 border-emerald-500/40 text-emerald-500',
      glow: 'shadow-emerald-950/50',
      confirmBtn: 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white shadow-lg shadow-emerald-900/40',
      Icon: CheckCircle2
    }
  };

  const style = variantMap[variant] || variantMap.danger;
  const IconComp = config.icon === 'shield' ? ShieldAlert : style.Icon;

  const handleConfirm = (e) => {
    e?.preventDefault();
    if (isPrompt) {
      onResolve(inputValue);
    } else {
      onResolve(true);
    }
  };

  const handleCancel = () => {
    onResolve(isPrompt ? null : false);
  };

  const modal = (
    <div
      className="fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md animate-in fade-in duration-150"
      onClick={handleCancel}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-md rounded-3xl border p-6 shadow-2xl animate-in zoom-in-95 duration-200 relative ${
          isDark
            ? `bg-slate-900/95 border-slate-700/80 text-white ${style.glow}`
            : 'bg-white border-slate-200 text-slate-900 shadow-slate-300/60'
        }`}
      >
        <button
          type="button"
          onClick={handleCancel}
          aria-label="Tutup dialog"
          className={`absolute top-4 right-4 p-1.5 rounded-xl transition cursor-pointer ${
            isDark ? 'text-slate-400 hover:text-white hover:bg-slate-800' : 'text-slate-400 hover:text-slate-800 hover:bg-slate-100'
          }`}
        >
          <X className="w-4 h-4" />
        </button>

        <form onSubmit={handleConfirm} className="flex flex-col items-center text-center space-y-4">
          {/* Animated Icon Badge */}
          <div className={`w-16 h-16 rounded-2xl border-2 flex items-center justify-center shadow-inner ${style.ring}`}>
            <IconComp className="w-8 h-8" />
          </div>

          <div className="space-y-1.5 w-full">
            <h3 className={`text-base sm:text-lg font-black tracking-tight ${isDark ? 'text-white' : 'text-slate-900'}`}>
              {config.title || (isPrompt ? 'Masukkan Informasi' : 'Konfirmasi Tindakan')}
            </h3>
            {config.message && (
              <p className={`text-xs leading-relaxed whitespace-pre-line ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
                {config.message}
              </p>
            )}
          </div>

          {isPrompt && (
            <div className="w-full text-left">
              {config.inputLabel && (
                <label className={`block text-[11px] font-bold mb-1.5 ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                  {config.inputLabel}
                </label>
              )}
              <textarea
                ref={inputRef}
                rows={3}
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                placeholder={config.placeholder || 'Tuliskan catatan di sini...'}
                className={`w-full p-3 rounded-2xl border text-xs outline-none transition resize-none ${
                  isDark
                    ? 'bg-slate-950 border-slate-700 text-white focus:border-rose-500 focus:ring-2 focus:ring-rose-500/20'
                    : 'bg-slate-50 border-slate-300 text-slate-900 focus:border-rose-500 focus:ring-2 focus:ring-rose-500/20'
                }`}
              />
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5 w-full pt-2">
            <button
              type="button"
              onClick={handleCancel}
              className={`py-2.5 px-4 rounded-2xl text-xs font-bold border transition cursor-pointer active:scale-95 ${
                isDark
                  ? 'bg-slate-800/80 hover:bg-slate-800 border-slate-700 text-slate-300'
                  : 'bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-700'
              }`}
            >
              {config.cancelText || 'Batal'}
            </button>
            <button
              type="submit"
              className={`py-2.5 px-4 rounded-2xl text-xs font-extrabold transition cursor-pointer active:scale-95 ${style.confirmBtn}`}
            >
              {config.confirmText || (isPrompt ? 'Kirim' : 'Ya, Lanjutkan')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );

  if (typeof document !== 'undefined') {
    return createPortal(modal, document.body);
  }
  return modal;
}
