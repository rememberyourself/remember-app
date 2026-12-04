import { useEffect, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { getUnreadMessageCount } from '../utils/chat';
import Avatar from './Avatar';

// Unread chat messages from the coach, for the red dot on «Messages» (client).
function useUnreadFromCoach(enabled) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!enabled) return undefined;
    let alive = true;
    const load = () => getUnreadMessageCount({ sender: 'coach' })
      .then(n => { if (alive) setCount(n); })
      .catch(() => {});
    load();
    const interval = setInterval(load, 20000);
    const onVisible = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('app-resume', load);
    window.addEventListener('remember-badge-refresh', load);
    return () => {
      alive = false;
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('app-resume', load);
      window.removeEventListener('remember-badge-refresh', load);
    };
  }, [enabled]);
  return count;
}

export default function NavBar() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const isCoach = user?.role === 'coach';
  const unreadMessages = useUnreadFromCoach(!!user && !isCoach);

  if (!user) return null;

  const clientLinks = [
    { path: '/dashboard', label: 'Home', iconSrc: '/icons/home.png' },
    { path: '/checkin', label: 'Check-in', iconSrc: '/icons/checkin2.png' },
    { path: '/messages', label: 'Messages', iconSrc: '/icons/messages.png', badge: unreadMessages },
    { path: '/history', label: 'History', iconSrc: '/icons/history.png', extraClass: 'scale-125' },
    { path: '/toolbox', label: 'Toolbox', iconSrc: '/icons/toolbox.png', extraClass: 'opacity-75' },
  ];

  const coachLinks = [
    { path: '/coach', label: 'Clients', iconSrc: '/icons/clients.png' },
  ];

  const links = isCoach ? coachLinks : clientLinks;

  return (
    <>
      {/* Top bar */}
      <header data-top-bar className="fixed top-0 left-0 right-0 z-[100] bg-forest-900 border-b border-forest-700/50" style={{ paddingTop: 'env(safe-area-inset-top, 0px)', transform: 'translateZ(0)' }}>
        <div className="max-w-lg mx-auto flex items-center justify-between px-4 py-3">
          <div className="flex items-center gap-2">
            <img src="/app-icon.png" alt="Remember" className="w-14 h-14 rounded-full" />
            <span className="tracking-[0.15em] text-warm-white gold-shimmer heading-brand" style={{ fontSize: '18px' }}>
              Remember
            </span>
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={() => navigate('/profile')}
              className="flex items-center gap-2 hover:opacity-80 transition-opacity"
            >
              <Avatar name={user.name} avatar={user.avatar} size="sm" />
              <span className="text-earth-500 text-xs">{user.name}</span>
            </button>
            <button
              onClick={() => { logout(); navigate('/login'); }}
              className="text-earth-600 hover:text-warm-white text-xs transition-colors"
            >
              Logout
            </button>
          </div>
        </div>
      </header>

      {/* Bottom navigation */}
      <nav data-bottom-nav className="fixed bottom-0 left-0 right-0 z-[100] bg-forest-900 border-t border-forest-700/50 pb-[env(safe-area-inset-bottom)]" style={{ transform: 'translateZ(0)', WebkitTapHighlightColor: 'transparent' }}>
        <div className="max-w-lg mx-auto flex items-center justify-around py-0.5" style={{ pointerEvents: 'auto' }}>
          {links.map(link => (
            <button
              key={link.path}
              onClick={() => {
                // Force navigation even if React Router is stuck
                if (location.pathname !== link.path) {
                  navigate(link.path);
                } else {
                  navigate(0); // Refresh current route
                }
              }}
              data-nav={link.path}
              className={`relative flex flex-col items-center gap-1 ${isCoach ? 'px-4' : 'px-1'} py-1 rounded-lg transition-all ${
                location.pathname === link.path || location.pathname.startsWith(link.path + '/')
                  ? 'text-gold-500'
                  : 'text-earth-600 hover:text-earth-400'
              }`}
            >
              <img src={link.iconSrc} alt={link.label} className={`w-12 h-12 ${link.extraClass || ''}`} />
              {link.badge > 0 && (
                <span data-nav-badge className="absolute top-0.5 right-1 min-w-[18px] h-[18px] px-1 bg-red-500 text-white text-[10px] font-bold rounded-full flex items-center justify-center">
                  {link.badge}
                </span>
              )}
              <span className="text-xs uppercase tracking-wider">{link.label}</span>
            </button>
          ))}
        </div>
      </nav>
    </>
  );
}
