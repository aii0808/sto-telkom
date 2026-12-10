import React, { useState, Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { ThemeProvider } from './context/ThemeContext';
import { AppProvider, useApp } from './context/AppContext';
import SplashScreen from './components/SplashScreen';
import Snackbar from './components/Snackbar';
import SweetAlertModal from './components/SweetAlertModal';
import Login from './pages/Login';

// Lazy-load halaman dashboard berat (WebGIS Leaflet, QR Scanner, BASTP) agar initial load secepat kilat
const DashboardPimpinan = lazy(() => import('./pages/DashboardPimpinan'));
const DashboardTeknisi = lazy(() => import('./pages/DashboardTeknisi'));
const GudangDashboard = lazy(() => import('./pages/GudangDashboard'));
const AuditReportPage = lazy(() => import('./pages/AuditReportPage'));
const DetailTiketTelegram = lazy(() => import('./pages/DetailTiketTelegram'));
const MagicLogin = lazy(() => import('./pages/MagicLogin'));

function RouteLoader() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-950 text-slate-300">
      <div className="w-8 h-8 rounded-full border-2 border-rose-500 border-t-transparent animate-spin" />
    </div>
  );
}

// Komponen Pelindung Rute (Wajib sesi terverifikasi + memiliki token sesi)
function ProtectedRoute({ children, allowedRoles }) {
  const { currentUser } = useApp();

  if (!currentUser || !currentUser.id || !currentUser.role || !currentUser.token) {
    return <Navigate to="/login" replace />;
  }

  if (allowedRoles && !allowedRoles.includes(currentUser.role)) {
    if (currentUser.role === 'teknisi') return <Navigate to="/dashboard-teknisi" replace />;
    if (currentUser.role === 'gudang') return <Navigate to="/dashboard-gudang" replace />;
    return <Navigate to="/dashboard-pimpinan" replace />;
  }

  return children;
}

function AppContent() {
  const { notification, setNotification, currentUser, confirmDialog, resolveConfirmDialog } = useApp();
  const [showSplash, setShowSplash] = useState(() => {
    try {
      if (window.location.pathname === '/magic-login') return false;
      const seen = sessionStorage.getItem('sto_splash_seen');
      return !seen;
    } catch {
      return true;
    }
  });

  const handleSplashFinish = () => {
    try {
      sessionStorage.setItem('sto_splash_seen', 'true');
    } catch {}
    setShowSplash(false);
  };

  const handleTriggerSplash = () => {
    setShowSplash(true);
  };

  // Evaluasi sesi aktif terverifikasi agar saat F5/refresh tetap berada di dashboard aktif
  const getAuthenticatedDashboard = () => {
    if (currentUser && currentUser.id && currentUser.role && currentUser.token) {
      if (currentUser.role === 'teknisi') return '/dashboard-teknisi';
      if (currentUser.role === 'gudang') return '/dashboard-gudang';
      if (currentUser.role === 'pimpinan') return '/dashboard-pimpinan';
    }
    return null;
  };

  const activeDashboard = getAuthenticatedDashboard();

  return (
    <>
      {showSplash && (
        <SplashScreen onFinish={handleSplashFinish} duration={1000} />
      )}

      <Suspense fallback={<RouteLoader />}>
        <Routes>
          <Route
            path="/"
            element={
              activeDashboard ? (
                <Navigate to={activeDashboard} replace />
              ) : (
                <Login onTriggerSplash={handleTriggerSplash} />
              )
            }
          />
          <Route
            path="/login"
            element={
              activeDashboard ? (
                <Navigate to={activeDashboard} replace />
              ) : (
                <Login onTriggerSplash={handleTriggerSplash} />
              )
            }
          />
          <Route
            path="/dashboard-pimpinan"
            element={
              <ProtectedRoute allowedRoles={['pimpinan']}>
                <DashboardPimpinan />
              </ProtectedRoute>
            }
          />
          <Route
            path="/dashboard-teknisi"
            element={
              <ProtectedRoute allowedRoles={['teknisi']}>
                <DashboardTeknisi />
              </ProtectedRoute>
            }
          />
          <Route
            path="/dashboard-gudang"
            element={
              <ProtectedRoute allowedRoles={['gudang']}>
                <GudangDashboard />
              </ProtectedRoute>
            }
          />
          <Route
            path="/laporan-audit"
            element={
              <ProtectedRoute allowedRoles={['pimpinan']}>
                <AuditReportPage />
              </ProtectedRoute>
            }
          />
          <Route path="/tiket/:id" element={<DetailTiketTelegram />} />
          <Route path="/magic-login" element={<MagicLogin />} />
          <Route path="*" element={<Navigate to={activeDashboard || "/login"} replace />} />
        </Routes>
      </Suspense>

      <Snackbar
        notification={notification}
        onClose={() => setNotification(null)}
      />

      <SweetAlertModal
        config={confirmDialog}
        onResolve={resolveConfirmDialog}
      />
    </>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <AppProvider>
        <BrowserRouter>
          <AppContent />
        </BrowserRouter>
      </AppProvider>
    </ThemeProvider>
  );
}