import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { getCheckins, getLastSeen, markResponsesSeen } from '../utils/api';
import { onlyCheckins, computeStreak, latestCoachThread, moreCoachParts, streakLabel } from '../utils/checkinKinds';
import { getUnreadMessageCount } from '../utils/chat';
import { useCoachProfile } from '../utils/coach';
import NavBar from '../components/NavBar';
import Footer from '../components/Footer';
import Avatar from '../components/Avatar';
import { VideoIcon, MicIcon, CheckIcon, ArrowIcon } from '../components/LineIcons';

// Start page (v25, Oliver 04.12.): greeting, ONE card «From Oliver» with the
// coach's newest word (tap = the whole thread in History), ONE status line
// «Checked in today ✓ · 3-day streak». The old streak card, the big
// «Checked in today» box and «Last check-in» are gone (History has them).

const DAILY_QUOTES = [
  { text: "The most common form of despair is not being who you are.", author: "Søren Kierkegaard" },
  { text: "Knowing yourself is the beginning of all wisdom.", author: "Aristotle" },
  { text: "The privilege of a lifetime is to become who you truly are.", author: "Carl Jung" },
  { text: "We do not need magic to transform our world. We carry all the power we need inside ourselves already.", author: "J.K. Rowling" },
  { text: "Your task is not to seek for love, but merely to seek and find all the barriers within yourself that you have built against it.", author: "Rumi" },
  { text: "The only way to make sense out of change is to plunge into it, move with it, and join the dance.", author: "Alan Watts" },
  { text: "Until you make the unconscious conscious, it will direct your life and you will call it fate.", author: "Carl Jung" },
  { text: "Be — don't try to become.", author: "Osho" },
  { text: "What lies behind us and what lies before us are tiny matters compared to what lies within us.", author: "Ralph Waldo Emerson" },
  { text: "In every walk with nature, one receives far more than he seeks.", author: "John Muir" },
  { text: "The earth has music for those who listen.", author: "William Shakespeare" },
  { text: "Look deep into nature, and then you will understand everything better.", author: "Albert Einstein" },
  { text: "Vulnerability is not winning or losing; it's having the courage to show up and be seen when we have no control over the outcome.", author: "Brené Brown" },
  { text: "The wound is the place where the Light enters you.", author: "Rumi" },
  { text: "A man who dares to waste one hour of time has not discovered the value of life.", author: "Charles Darwin" },
];

function getDailyQuote() {
  const today = new Date();
  const dayOfYear = Math.floor((today - new Date(today.getFullYear(), 0, 0)) / 86400000);
  return DAILY_QUOTES[dayOfYear % DAILY_QUOTES.length];
}

function formatWhen(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// What the card shows of the newest coach part: the words, or a line icon
// with «Video message» / «Voice message». Playing happens in the thread.
function CoachPreview({ latest }) {
  const media = latest.mediaPath && (latest.type === 'video' || latest.type === 'audio');
  return (
    <div className="space-y-1.5" data-coach-preview={media ? latest.type : 'text'}>
      {media && (
        <p className="flex items-center gap-2 text-earth-200 text-sm">
          <span className="text-gold-500">{latest.type === 'video' ? <VideoIcon size={18} /> : <MicIcon size={18} />}</span>
          {latest.type === 'video' ? 'Video message' : 'Voice message'}
        </p>
      )}
      {latest.text && (
        <p className="text-earth-200 text-sm leading-relaxed line-clamp-3">"{latest.text}"</p>
      )}
    </div>
  );
}

export default function ClientDashboard() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const coach = useCoachProfile();
  const [checkins, setCheckins] = useState([]);
  const [streak, setStreak] = useState(0);
  const [lastSeen, setLastSeen] = useState(null);
  // Unread chat messages from the coach (v23) — a slim row that opens the chat.
  const [unreadMessages, setUnreadMessages] = useState(0);
  // The coach part we already marked seen locally. Keeps the red dot from
  // coming back when loadData() runs before the last_seen write committed;
  // sessionStorage survives SPA navigation.
  const [seenTs, setSeenTs] = useState(() => sessionStorage.getItem('seen_response_ts'));

  const loadData = () => {
    getUnreadMessageCount({ sender: 'coach' }).then(setUnreadMessages).catch(() => {});
    getLastSeen(user.id).then(setLastSeen).catch(() => {});
    getCheckins(user.id).then(data => {
      // Only real check-ins count for the streak and "checked in today"
      // (getCheckins already leaves the v22 messages out).
      const real = onlyCheckins(data);
      setCheckins(real);
      setStreak(computeStreak(real));
    }).catch(() => {});
  };

  // Auto-refresh: poll every 20s + refresh on visibility change + focus + app resume (iOS PWA)
  useEffect(() => {
    const interval = setInterval(loadData, 20000);
    const handleVisibility = () => { if (document.visibilityState === 'visible') loadData(); };
    loadData();
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', loadData);
    window.addEventListener('app-resume', loadData);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', loadData);
      window.removeEventListener('app-resume', loadData);
    };
  }, [user.id]);

  const thread = latestCoachThread(checkins);
  const latestTs = thread?.latest.timestamp || null;
  const isNew = !!(latestTs
    && (!lastSeen || new Date(latestTs) > new Date(lastSeen))
    && latestTs !== seenTs);
  const more = thread ? moreCoachParts(thread.others) : '';

  // Tap on the card: mark seen, then open the whole thread in History.
  const openThread = useCallback(() => {
    if (!thread) return;
    if (isNew) {
      setSeenTs(latestTs);
      sessionStorage.setItem('seen_response_ts', latestTs);
      markResponsesSeen(user.id).catch(() => {});
    }
    navigate(`/history?thread=${thread.checkin.id}`);
  }, [thread, isNew, latestTs, user.id, navigate]);

  const today = new Date().toISOString().split('T')[0];
  const checkedInToday = checkins.some(c => c.date === today);
  const streakText = streakLabel(streak);

  return (
    <div className="min-h-dvh bg-forest-900 pb-36 pt-16 pwa-safe-top">
      <NavBar />
      <div className="max-w-lg mx-auto px-4 py-6">
        {/* Greeting */}
        <div className="animate-fade-in mb-8">
          <h1 className="text-2xl font-light text-warm-white mb-1">
            Welcome back, <span className="text-gold-500">{user.name?.split(' ')[0]}</span>
          </h1>
          <p className="text-earth-500 text-sm mb-4">
            {new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
          </p>
          {(() => { const q = getDailyQuote(); return (
            <div className="py-2">
              <p className="text-gold-500 text-base font-medium leading-relaxed italic">"{q.text}"</p>
              <p className="text-warm-white text-sm mt-2 not-italic">— {q.author}</p>
            </div>
          ); })()}
        </div>

        {/* New chat messages (v23) */}
        {unreadMessages > 0 && (
          <button onClick={() => navigate('/messages')} data-unread-messages
            className="w-full mb-4 flex items-center gap-3 px-4 py-3 rounded-2xl bg-forest-800 border border-gold-500/30 hover:border-gold-500/50 text-left transition-colors">
            <span className="relative">
              <img src="/icons/messages.png" alt="" className="w-8 h-8" />
              <span className="absolute -top-1 -right-1 w-3 h-3 bg-red-500 rounded-full border-2 border-forest-800" />
            </span>
            <span className="flex-1 text-warm-white text-sm">
              {unreadMessages === 1 ? '1 new message' : `${unreadMessages} new messages`} from Oliver
            </span>
            <span className="text-gold-500"><ArrowIcon size={16} /></span>
          </button>
        )}

        {/* From Oliver — the coach's newest word, tap opens the whole thread */}
        {thread && (
          <button type="button" onClick={openThread} data-coach-card data-new={isNew ? '1' : '0'}
            className={`animate-slide-up stagger-1 opacity-0 w-full text-left mb-4 bg-forest-800 rounded-2xl p-5 border transition-colors ${
              isNew ? 'border-gold-500/50 hover:border-gold-500/70' : 'border-forest-700/50 hover:border-gold-500/30'
            }`}>
            <div className="flex items-center gap-3 mb-3">
              <span className="relative shrink-0">
                <Avatar name={coach.name || 'Oliver'} avatar={coach.avatar} size="md" />
                {isNew && <span className="absolute -top-0.5 -right-0.5 w-3 h-3 bg-red-500 rounded-full border-2 border-forest-800" data-coach-new />}
              </span>
              <div className="flex-1 min-w-0">
                <p className="text-warm-white text-sm font-medium">From Oliver</p>
                <p className="text-earth-500 text-xs">{formatWhen(latestTs)}</p>
              </div>
            </div>
            <CoachPreview latest={thread.latest} />
            <div className="mt-3 flex items-center justify-between gap-3 text-xs">
              <span className="text-earth-400" data-coach-more>{more}</span>
              <span className="text-gold-500 inline-flex items-center gap-1 shrink-0">
                Open conversation <ArrowIcon size={14} />
              </span>
            </div>
          </button>
        )}

        {/* One status line: checked in today + streak */}
        <div data-status-line
          className={`animate-slide-up ${thread ? 'stagger-2' : 'stagger-1'} opacity-0 flex items-center gap-3 px-4 py-3 rounded-2xl bg-forest-800/60 border border-forest-700/50 mb-6`}>
          {checkedInToday ? (
            <p className="flex-1 flex items-center gap-2 text-sm text-warm-white">
              <span>Checked in today</span>
              <span className="text-gold-500"><CheckIcon size={18} /></span>
              {streakText && <span className="text-earth-500 whitespace-nowrap">· {streakText}</span>}
            </p>
          ) : (
            <>
              <p className="flex-1 text-sm text-earth-300">
                Not checked in yet today
                {streakText && <span className="text-earth-500 whitespace-nowrap"> · {streakText}</span>}
              </p>
              <button type="button" onClick={() => navigate('/checkin')} data-checkin-now
                className="shrink-0 h-9 px-4 rounded-full border-[1.25px] border-gold-500/55 text-gold-500 text-sm font-medium hover:border-gold-500 hover:text-gold-400 transition-colors">
                Check in
              </button>
            </>
          )}
        </div>

        <Footer />
      </div>
    </div>
  );
}
