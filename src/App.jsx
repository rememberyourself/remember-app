import { useEffect, useState } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './hooks/useAuth';
import Login from './pages/Login';
import ClientDashboard from './pages/ClientDashboard';
import CheckIn from './pages/CheckIn';
import CheckInHistory from './pages/CheckInHistory';
import CoachDashboard from './pages/CoachDashboard';
import ClientDetail from './pages/ClientDetail';
import Profile from './pages/Profile';
import Toolbox from './pages/Toolbox';
import Messages from './pages/Messages';
import { getUnreadResponseCount, getUnreviewedCheckinCount, subscribeToPush } from './utils/api';
import { BellIcon, BellOffIcon, PhoneIcon } from './components/LineIcons';

function ProtectedRoute({ children, role }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="min-h-dvh bg-forest-900 flex items-center justify-center"><div className="animate-pulse text-earth-500">Loading...</div></div>;
  if (!user) return <Navigate to="/login" />;
  if (role && user.role !== role) return <Navigate to="/" />;
  return children;
}

// Push notification setup for ALL users (clients + coaches)
function PushSetup() {
  const { user } = useAuth();
  const [showBanner, setShowBanner] = useState(false);

  useEffect(() => {
    if (!user) return;

    const setupPush = async () => {
      try {
        // Check basic support
        const hasSW = 'serviceWorker' in navigator;
        const hasPush = 'PushManager' in window;
        const hasNotification = 'Notification' in window;
        console.log(`[Push] Support: SW=${hasSW}, Push=${hasPush}, Notification=${hasNotification}`);

        if (!hasSW || !hasPush || !hasNotification) {
          // Show banner anyway — tell user notifications aren't supported
          console.log('[Push] Not fully supported, showing unsupported banner');
          const dismissed = sessionStorage.getItem('push_banner_dismissed');
          if (!dismissed) setShowBanner('unsupported');
          return;
        }

        // Wait for service worker to be fully ready
        console.log('[Push] Waiting for service worker ready...');
        const reg = await navigator.serviceWorker.ready;
        console.log('[Push] Service worker ready, checking subscription...');

        const existing = await reg.pushManager.getSubscription();
        if (existing) {
          console.log('[Push] Existing subscription found, syncing...');
          await subscribeToPush(user.id, existing.toJSON());
          return;
        }

        console.log(`[Push] Permission state: ${Notification.permission}`);

        if (Notification.permission === 'granted') {
          const sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: 'BNHCzvyw21tTRy3VcLueMg4ozN5tW0mUKLRhAmWeaqbvInL1O_RItGId4pzwqPEspeiBHER19wvrcNW83BTNDKU',
          });
          await subscribeToPush(user.id, sub.toJSON());
          console.log(`[Push] Subscribed successfully (${user.role})`);
        } else if (Notification.permission === 'denied') {
          console.log('[Push] Permission denied, showing re-enable banner');
          setShowBanner('denied');
        } else {
          // Permission is 'default' — show opt-in banner
          console.log('[Push] Permission default, showing opt-in banner');
          const dismissed = sessionStorage.getItem('push_banner_dismissed');
          if (!dismissed) setShowBanner('default');
        }
      } catch (e) {
        console.log('[Push] Setup failed:', e.message);
        // Still show banner on error so user knows something's up
        const dismissed = sessionStorage.getItem('push_banner_dismissed');
        if (!dismissed) setShowBanner('default');
      }
    };

    // Small delay to ensure SW registration has started
    const timer = setTimeout(setupPush, 1500);
    return () => clearTimeout(timer);
  }, [user]);

  const handleEnable = async () => {
    try {
      const permission = await Notification.requestPermission();
      if (permission === 'granted') {
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: 'BNHCzvyw21tTRy3VcLueMg4ozN5tW0mUKLRhAmWeaqbvInL1O_RItGId4pzwqPEspeiBHER19wvrcNW83BTNDKU',
        });
        await subscribeToPush(user.id, sub.toJSON());
        console.log(`[Push] Subscribed after user gesture`);
      }
    } catch (e) {
      console.log('[Push] Enable failed:', e.message);
    }
    setShowBanner(false);
  };

  const handleDismiss = () => {
    sessionStorage.setItem('push_banner_dismissed', 'true');
    setShowBanner(false);
  };

  if (!showBanner) return null;

  if (showBanner === 'unsupported') {
    return (
      <div className="fixed top-0 left-0 right-0 z-[200] bg-forest-800 border-b border-earth-600/30 px-4 py-3 flex items-center gap-3 animate-slide-down" style={{ paddingTop: 'max(12px, env(safe-area-inset-top))' }}>
        <PhoneIcon size={22} className="shrink-0 text-gold-500" />
        <p className="text-warm-white text-sm flex-1">Push notifications aren't available on this device. Add app to home screen for the best experience.</p>
        <button onClick={handleDismiss} className="text-earth-600 text-xs">OK</button>
      </div>
    );
  }

  if (showBanner === 'denied') {
    return (
      <div className="fixed top-0 left-0 right-0 z-[200] bg-forest-800 border-b border-red-500/30 px-4 py-3 flex items-center gap-3 animate-slide-down" style={{ paddingTop: 'max(12px, env(safe-area-inset-top))' }}>
        <BellOffIcon size={22} className="shrink-0 text-gold-500" />
        <p className="text-warm-white text-sm flex-1">Notifications are blocked. Enable them in your device Settings → this app.</p>
        <button onClick={handleDismiss} className="text-earth-600 text-xs">OK</button>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[300] bg-black/50 flex items-center justify-center p-4 animate-fade-in">
      <div className="bg-forest-800 rounded-2xl p-6 border border-gold-500/30 max-w-sm w-full text-center animate-slide-up shadow-2xl">
        <div className="mb-4 flex justify-center text-gold-500" data-push-icon><BellIcon size={40} stroke={1.25} /></div>
        <h3 className="text-warm-white text-lg font-medium mb-2">Stay Connected</h3>
        <p className="text-earth-300 text-sm mb-6 leading-relaxed">
          Enable notifications to receive updates from your coach and never miss important messages.
        </p>
        <div className="flex flex-col gap-3">
          <button 
            onClick={handleEnable} 
            className="px-6 py-3 bg-gold-500 hover:bg-gold-400 text-forest-900 rounded-xl text-sm font-semibold transition-colors"
          >
            Enable Notifications
          </button>
          <button 
            onClick={handleDismiss} 
            className="text-earth-500 hover:text-earth-400 text-sm transition-colors"
          >
            Maybe later
          </button>
        </div>
      </div>
    </div>
  );
}

// Global app resume handler for iOS PWA — fixes data refresh on app launch from homescreen
function AppResumeHandler() {
  useEffect(() => {
    let backgroundTimestamp = null;
    let isFirstLoad = true;

    const handlePageShow = (event) => {
      console.log('[AppResume] pageshow event', { persisted: event.persisted, isFirstLoad });
      // Always dispatch on pageshow for iOS PWA (even without persisted flag)
      if (event.persisted || !isFirstLoad) {
        console.log('[AppResume] pageshow detected app resume, dispatching event');
        setTimeout(() => {
          window.dispatchEvent(new CustomEvent('app-resume', { detail: { source: 'pageshow' } }));
        }, 100);
      }
      isFirstLoad = false;
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        backgroundTimestamp = Date.now();
        console.log('[AppResume] App going to background');
      } else if (document.visibilityState === 'visible') {
        const timeDiff = backgroundTimestamp ? Date.now() - backgroundTimestamp : 0;
        console.log(`[AppResume] App visible after ${Math.round(timeDiff / 1000)}s in background`);
        
        // More aggressive force refresh - any background time > 30s
        if (timeDiff > 30000) {
          setTimeout(() => {
            console.log('[AppResume] Dispatching app-resume due to significant background time');
            window.dispatchEvent(new CustomEvent('app-resume', { detail: { source: 'visibilitychange', backgroundTime: timeDiff } }));
          }, 100);
        }
        backgroundTimestamp = null;
      }
    };

    // Also listen for focus/blur for additional reliability
    const handleFocus = () => {
      console.log('[AppResume] Window focus detected');
      if (!isFirstLoad) {
        setTimeout(() => {
          window.dispatchEvent(new CustomEvent('app-resume', { detail: { source: 'focus' } }));
        }, 100);
      }
    };

    window.addEventListener('pageshow', handlePageShow);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleFocus);
    
    return () => {
      window.removeEventListener('pageshow', handlePageShow);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleFocus);
    };
  }, []);

  return null;
}

// Badge updater for both client and coach PWA (app open). While the app is
// closed, the badge is set by the Service Worker push handler (sw.js) from the
// server-computed count in the push payload — works on iOS 16.4+ installed PWAs.
function BadgeUpdater() {
  const { user } = useAuth();

  useEffect(() => {
    if (!user) return;

    const updateBadge = async () => {
      try {
        let count = 0;
        if (user.role === 'client') {
          count = await getUnreadResponseCount(user.id);
        } else if (user.role === 'coach') {
          count = await getUnreviewedCheckinCount();
        }
        console.log(`[Badge] ${user.role} unread count: ${count}`);
        if ('setAppBadge' in navigator) {
          if (count > 0) {
            await navigator.setAppBadge(count);
          } else {
            await navigator.clearAppBadge();
          }
        }
        
        // Also send to service worker for cross-tab sync
        if ('serviceWorker' in navigator) {
          navigator.serviceWorker.ready.then(registration => {
            registration.active?.postMessage({
              type: 'SET_BADGE',
              count: count
            });
          }).catch(() => {});
        }
      } catch (e) {
        console.log(`[Badge] Error:`, e.message);
      }
    };

    updateBadge();
    // Poll every 20s for more responsive badge updates
    const interval = setInterval(updateBadge, 20000);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        console.log('[Badge] App visible, force updating badge');
        updateBadge();
      }
    };
    const handleFocus = () => {
      console.log('[Badge] App focused, force updating badge');
      updateBadge();
    };
    
    // Better Service Worker message handling
    const handleSWMessage = (event) => {
      if (event.data?.type === 'PUSH_RECEIVED') {
        console.log('[Badge] Push received from SW, updating badge...');
        // Small delay to ensure push notification is processed
        setTimeout(updateBadge, 500);
      }
    };

    // App resume handler for PWA homescreen launches
    const handleAppResume = () => {
      console.log('[Badge] App resumed, force updating badge');
      setTimeout(updateBadge, 300);
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('app-resume', handleAppResume);
    // The chat marked messages read — update the icon right away.
    window.addEventListener('remember-badge-refresh', updateBadge);
    
    // More robust SW message listener
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleSWMessage);
      // Also listen on the registration
      navigator.serviceWorker.ready.then(registration => {
        if (registration.active) {
          registration.active.addEventListener('message', handleSWMessage);
        }
      }).catch(() => {});
    }

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('app-resume', handleAppResume);
      window.removeEventListener('remember-badge-refresh', updateBadge);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', handleSWMessage);
      }
    };
  }, [user]);

  return null;
}

function AppRoutes() {
  const { user, loading } = useAuth();

  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/" element={
        loading ? <div className="min-h-dvh bg-forest-900" /> :
        user ? (
          user.role === 'coach' ? <Navigate to="/coach" /> : <Navigate to="/dashboard" />
        ) : <Navigate to="/login" />
      } />
      <Route path="/dashboard" element={
        <ProtectedRoute role="client"><ClientDashboard /></ProtectedRoute>
      } />
      <Route path="/checkin" element={
        <ProtectedRoute role="client"><CheckIn /></ProtectedRoute>
      } />
      <Route path="/messages" element={
        <ProtectedRoute role="client"><Messages /></ProtectedRoute>
      } />
      <Route path="/history" element={
        <ProtectedRoute role="client"><CheckInHistory /></ProtectedRoute>
      } />
      <Route path="/coach" element={
        <ProtectedRoute role="coach"><CoachDashboard /></ProtectedRoute>
      } />
      <Route path="/coach/client/:id" element={
        <ProtectedRoute role="coach"><ClientDetail /></ProtectedRoute>
      } />
      <Route path="/toolbox" element={
        <ProtectedRoute role="client"><Toolbox /></ProtectedRoute>
      } />
      <Route path="/profile" element={
        <ProtectedRoute><Profile /></ProtectedRoute>
      } />
    </Routes>
  );
}

console.log('[Remember] v26 loaded');

export default function App() {
  return (
    <AuthProvider>
      <AppResumeHandler />
      <PushSetup />
      <BadgeUpdater />
      <div className="min-h-dvh bg-forest-900">
        <AppRoutes />
      </div>
    </AuthProvider>
  );
}
