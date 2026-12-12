import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Wrench,
  FilePlus2,
  Package,
  CheckCircle2,
  Printer,
  Sun,
  Moon,
  LogOut,
  RefreshCw,
  Download
} from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import { useApp } from '../../context/AppContext';
import ModalLogoutConfirm from '../ModalLogoutConfirm';
import logoTelkom from '../../assets/logoTelkom.png';

export function TeknisiTopBar({ user, activeTabTitle, activeTasksCount = 0 }) {
  const { isDark, toggleTheme } = useTheme();
  const { isOnline, syncStatus, refreshData, logout } = useApp();
  const navigate = useNavigate();

  const [showLogoutModal, setShowLogoutModal] = useState(false);
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Tangkap event install PWA (Android Chrome / Edge) agar tombol Install muncul otomatis
  useEffect(() => {
    const handleBeforeInstall = (e) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };
    const handleInstalled = () => setDeferredPrompt(null);

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  const handleInstallPwa = async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    try {
      await deferredPrompt.userChoice;
    } catch {}
    setDeferredPrompt(null);
  };

  const handleManualRefresh = async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    try {
      await refreshData(false);
    } finally {
      setTimeout(() => setIsRefreshing(false), 500);
    }
  };

  const handleConfirmLogout = () => {
    setShowLogoutModal(false);
    logout();
    navigate('/login', { replace: true });
  };

  const firstName = String(user?.nama_lengkap || 'Teknisi').trim().split(/\s+/)[0];

  return (
    <>
      <header
        className={`no-print sticky top-0 z-40 border-b backdrop-blur-xl transition-colors ${
          isDark
            ? 'bg-[#0a0f1d]/90 border-slate-800/80 text-white'
            : 'bg-white/90 border-slate-200 text-slate-900 shadow-xs'
        }`}
        style={{ paddingTop: 'env(safe-area-inset-top)' }}
      >
        <div className="max-w-3xl mx-auto px-3.5 sm:px-5 h-14 flex items-center justify-between gap-2">
          {/* Brand + Identitas Teknisi */}
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-gradient-to-br from-rose-600/20 to-rose-900/20 border border-rose-500/30 flex items-center justify-center p-1.5 shrink-0">
              <img src={logoTelkom} alt="STO" className="w-full h-full object-contain" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-black tracking-tight truncate">
                  {activeTabTitle || 'Portal Teknisi'}
                </span>
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    !isOnline
                      ? 'bg-amber-500'
                      : syncStatus === 'syncing'
                      ? 'bg-sky-400 animate-pulse'
                      : 'bg-emerald-500'
                  }`}
                  title={!isOnline ? 'Offline' : syncStatus === 'syncing' ? 'Menyinkronkan...' : 'Realtime Terhubung'}
                />
              </div>
              <div className={`text-[10px] font-semibold truncate ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                {firstName} &bull; {activeTasksCount} Tiket Aktif
              </div>
            </div>
          </div>

          {/* Quick Actions (Install PWA, Sync, Theme, Logout) */}
          <div className="flex items-center gap-1.5 shrink-0">
            {deferredPrompt && (
              <button
                type="button"
                onClick={handleInstallPwa}
                className="px-2.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-[10px] flex items-center gap-1 shadow-md shadow-rose-950/40 cursor-pointer"
                title="Install Aplikasi ke Layar Utama"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Install</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleManualRefresh}
              className={`p-2 rounded-xl border transition cursor-pointer ${
                isDark
                  ? 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white hover:border-slate-700'
                  : 'bg-slate-100 border-slate-200 text-slate-600 hover:text-slate-900'
              }`}
              title="Sinkronkan Data Realtime"
              aria-label="Sinkronkan Data"
            >
              <RefreshCw className={`w-4 h-4 ${isRefreshing || syncStatus === 'syncing' ? 'animate-spin text-sky-400' : ''}`} />
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              className={`p-2 rounded-xl border transition cursor-pointer ${
                isDark
                  ? 'bg-slate-900 border-slate-800 text-amber-400 hover:border-slate-700'
                  : 'bg-slate-100 border-slate-200 text-slate-700'
              }`}
              title={isDark ? 'Mode Terang' : 'Mode Gelap'}
              aria-label="Ganti Tema"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => setShowLogoutModal(true)}
              className={`p-2 rounded-xl border transition cursor-pointer ${
                isDark
                  ? 'bg-rose-950/40 border-rose-500/30 text-rose-400 hover:bg-rose-600 hover:text-white'
                  : 'bg-rose-50 border-rose-200 text-rose-600 hover:bg-rose-600 hover:text-white'
              }`}
              title="Keluar"
              aria-label="Keluar"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <ModalLogoutConfirm
        isOpen={showLogoutModal}
        onClose={() => setShowLogoutModal(false)}
        onConfirm={handleConfirmLogout}
      />
    </>
  );
}

export function TeknisiBottomNav({
  activeTab,
  onTabChange,
  activeTasksCount = 0,
  openTasksCount = 0,
  rejectedCount = 0,
  approvedCount = 0
}) {
  const { isDark } = useTheme();

  const navItems = [
    {
      id: 'tiket',
      label: 'Tiket',
      icon: Wrench,
      badge: activeTasksCount > 0 ? activeTasksCount : openTasksCount > 0 ? openTasksCount : 0,
      badgeTone: activeTasksCount > 0 ? 'bg-blue-500 text-white' : 'bg-amber-500 text-slate-950'
    },
    {
      id: 'surat-permohonan',
      label: 'Material',
      icon: FilePlus2,
      badge: rejectedCount,
      badgeTone: 'bg-rose-600 text-white animate-pulse'
    },
    {
      id: 'status-approval',
      label: 'Gudang',
      icon: Package,
      badge: approvedCount,
      badgeTone: 'bg-emerald-500 text-slate-950'
    },
    {
      id: 'pengerjaan',
      label: 'BASTP',
      icon: CheckCircle2,
      badge: 0,
      badgeTone: ''
    },
    {
      id: 'cetak-surat',
      label: 'Surat',
      icon: Printer,
      badge: 0,
      badgeTone: ''
    }
  ];

  return (
    <nav
      aria-label="Navigasi Teknisi"
      className="no-print fixed bottom-0 inset-x-0 z-40 pointer-events-none"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      <div className="max-w-xl mx-auto sm:px-4 sm:pb-3 pointer-events-auto">
        <div
          className={`grid grid-cols-5 items-center border-t sm:border sm:rounded-3xl backdrop-blur-2xl shadow-2xl transition-colors ${
            isDark
              ? 'bg-slate-950/92 border-slate-800/90 shadow-black/70'
              : 'bg-white/95 border-slate-200/90 shadow-slate-400/30'
          }`}
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onTabChange(item.id)}
                className={`relative flex flex-col items-center justify-center py-2.5 px-1 transition-all cursor-pointer select-none ${
                  isActive
                    ? isDark
                      ? 'text-rose-400'
                      : 'text-rose-600'
                    : isDark
                    ? 'text-slate-400 hover:text-slate-200'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                {/* Indikator garis aktif di bagian atas tab */}
                {isActive && (
                  <span className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-0.5 rounded-full bg-rose-500" />
                )}

                <div
                  className={`relative p-1.5 rounded-2xl transition-all ${
                    isActive
                      ? isDark
                        ? 'bg-rose-500/15 scale-105'
                        : 'bg-rose-50 scale-105'
                      : ''
                  }`}
                >
                  <Icon className="w-5 h-5" strokeWidth={isActive ? 2.4 : 1.9} />
                  {item.badge > 0 && (
                    <span
                      className={`absolute -top-1 -right-1.5 min-w-[16px] h-4 px-1 rounded-full text-[9px] font-black flex items-center justify-center shadow ${item.badgeTone}`}
                    >
                      {item.badge > 99 ? '99+' : item.badge}
                    </span>
                  )}
                </div>

                <span
                  className={`text-[10px] mt-0.5 leading-none tracking-tight ${
                    isActive ? 'font-extrabold' : 'font-semibold'
                  }`}
                >
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </nav>
  );
}
