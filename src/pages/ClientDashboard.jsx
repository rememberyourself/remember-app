import { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { getCheckins, getProfile, getLatestCoachResponse, submitReply, markResponsesSeen } from '../utils/api';
import { onlyCheckins, computeStreak } from '../utils/checkinKinds';
import { getUnreadMessageCount } from '../utils/chat';
import VideoPlayer from '../components/VideoPlayer';
import MessageComposer from '../components/MessageComposer';
import ComposeButtons from '../components/ComposeButtons';
import NavBar from '../components/NavBar';
import Footer from '../components/Footer';
import AudioPlayer from '../components/AudioPlayer';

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

export default function ClientDashboard() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [checkins, setCheckins] = useState([]);
  const [streak, setStreak] = useState(0);
  const [customPractices, setCustomPractices] = useState([]);
  const [latestResponse, setLatestResponse] = useState(null);
  const [hasNewResponse, setHasNewResponse] = useState(false);
  // Reply composer type (video | audio | text), null = the three buttons.
  const [replyType, setReplyType] = useState(null);
  const [showSeenResponse, setShowSeenResponse] = useState(false);
  // Unread chat messages from the coach (v23) — a slim row that opens the chat.
  const [unreadMessages, setUnreadMessages] = useState(0);
  // Track which response timestamp we've already marked as seen locally.
  // Prevents the red dot from reappearing due to a race condition where
  // loadData() re-runs before the Supabase last_seen update has committed.
  // sessionStorage backup survives SPA navigation (ref dies on unmount).
  const seenResponseTimestampRef = useRef(null);

  // Mark a response as seen: update DB + local tracking ref + sessionStorage backup
  const handleMarkSeen = useCallback(async () => {
    if (hasNewResponse) {
      const responseTimestamp = latestResponse?.coachResponse?.timestamp;
      seenResponseTimestampRef.current = responseTimestamp;
      // sessionStorage survives SPA navigation; ref does not
      if (responseTimestamp) {
        sessionStorage.setItem('seen_response_ts', responseTimestamp);
      }
      setHasNewResponse(false);
      const success = await markResponsesSeen(user.id);
      if (!success) {
        console.error('[ClientDashboard] markResponsesSeen DB write failed — sessionStorage backup still active');
      }
    }
  }, [hasNewResponse, latestResponse, user.id]);

  const loadData = () => {
    getUnreadMessageCount({ sender: 'coach' }).then(setUnreadMessages).catch(() => {});
    getProfile(user.id).then(p => setCustomPractices(p.customPractices || [])).catch(() => {});
    getLatestCoachResponse(user.id).then(data => {
      setLatestResponse(data);
      const responseTimestamp = data?.coachResponse?.timestamp;
      // If we already marked this specific response as seen locally (via seenResponseTimestampRef
      // or sessionStorage backup which survives SPA navigation), keep hasNewResponse=false
      // even if DB hasn't committed yet (race condition fix).
      const isNew = data?.hasNewResponse
        && responseTimestamp !== seenResponseTimestampRef.current
        && responseTimestamp !== sessionStorage.getItem('seen_response_ts');
      setHasNewResponse(!!isNew);
    }).catch(() => {});
    getCheckins(user.id).then(data => {
      // Only real check-ins count for the streak, "checked in today" and
      // "last check-in" (getCheckins already leaves the v22 messages out).
      const real = onlyCheckins(data);
      setCheckins(real);
      setStreak(computeStreak(real));
    }).catch(() => {});
  };

  useEffect(() => { loadData(); }, [user.id]);

  // Auto-refresh: poll every 20s + refresh on visibility change + focus + app resume (iOS PWA)
  // Improved force-reload detection for better data freshness
  useEffect(() => {
    // More frequent polling for better responsiveness
    const interval = setInterval(() => {
      console.log('[ClientDashboard] Scheduled refresh');
      loadData();
    }, 20000);
    
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        console.log('[ClientDashboard] App visible, force refreshing data');
        loadData();
      }
    };
    
    const handleFocus = () => {
      console.log('[ClientDashboard] App focused, force refreshing data');
      loadData();
    };
    
    const handleAppResume = () => {
      console.log('[ClientDashboard] app-resume event, force refreshing data');
      loadData();
    };
    
    // Force immediate refresh on mount
    loadData();
    
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('app-resume', handleAppResume);
    
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('app-resume', handleAppResume);
    };
  }, [user.id]);

  const today = new Date().toISOString().split('T')[0];
  const checkedInToday = checkins.some(c => c.date === today);
  const lastCheckin = checkins[0];

  // Reply to the coach: three direct buttons (v22), one tap opens the mode.
  const replyComposer = latestResponse && (replyType ? (
    <MessageComposer
      key={`${latestResponse.id}_${replyType}`}
      initialType={replyType}
      title="Reply to your coach"
      icon="/icons/reply2-flipped.png"
      placeholder="Your reply..."
      tone="muted"
      failText="Failed to send reply."
      onSend={({ type, text, mediaPath }) => submitReply(latestResponse.id, { from: 'client', type, text, mediaPath })}
      onSubmitted={() => { setReplyType(null); loadData(); }}
      onCancel={() => setReplyType(null)}
    />
  ) : (
    <div className="mt-3">
      <p className="text-earth-500 text-xs mb-2 flex items-center gap-1.5">
        <img src="/icons/reply2-flipped.png" alt="" className="w-5 h-5" /> Reply to your coach
      </p>
      <ComposeButtons tone="muted" onPick={setReplyType} />
    </div>
  ));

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
            className="w-full mb-6 flex items-center gap-3 px-4 py-3 rounded-2xl bg-forest-800 border border-gold-500/30 hover:border-gold-500/50 text-left transition-colors">
            <span className="relative">
              <img src="/icons/messages.png" alt="" className="w-8 h-8" />
              <span className="absolute -top-1 -right-1 w-3 h-3 bg-red-500 rounded-full border-2 border-forest-800" />
            </span>
            <span className="flex-1 text-warm-white text-sm">
              {unreadMessages === 1 ? '1 new message' : `${unreadMessages} new messages`} from Oliver
            </span>
            <span className="text-gold-500 text-sm">→</span>
          </button>
        )}

        {/* Latest Coach Response */}
        {latestResponse?.coachResponse && hasNewResponse && (
          /* NEW response — prominent card with gold border, red dot */
          <div className="animate-slide-up stagger-1 opacity-0 mb-6" onClick={handleMarkSeen}>
            <div className="bg-forest-800 rounded-2xl p-5 border-2 border-gold-500/30 relative overflow-hidden">
              {/* Gold accent bar */}
              <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-gold-500/60 via-gold-500 to-gold-500/60" />
              
              <div className="flex items-center gap-2 mb-3">
                <div className="relative">
                  <img src="/icons/coach-response.png" alt="Coach" className="w-10 h-10" />
                  <span className="absolute -top-1 -right-1 w-3 h-3 bg-red-500 rounded-full border-2 border-forest-800 animate-pulse" />
                </div>
                <div>
                  <h3 className="text-warm-white font-medium text-sm">New response from your coach!</h3>
                  <p className="text-earth-500 text-xs">
                    {latestResponse.coachResponse.timestamp
                      ? new Date(latestResponse.coachResponse.timestamp).toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
                      : new Date(latestResponse.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
                    }
                  </p>
                </div>
              </div>

              {/* Response content */}
              <div className="bg-forest-700/40 rounded-xl p-4 border border-gold-500/10">
                {latestResponse.coachResponse.text && (
                  <p className="text-earth-200 text-sm leading-relaxed">"{latestResponse.coachResponse.text}"</p>
                )}
                {latestResponse.coachResponse.mediaPath && latestResponse.coachResponse.type === 'video' && (
                  <VideoPlayer 
                    mediaKey={latestResponse.coachResponse.mediaPath} 
                    className="mt-2"
                    onEnded={() => {
                      console.log('[ClientDashboard] Video ended, marking responses as seen');
                      handleMarkSeen();
                    }}
                  />
                )}
                {latestResponse.coachResponse.mediaPath && latestResponse.coachResponse.type === 'audio' && (
                  <AudioPlayer mediaKey={latestResponse.coachResponse.mediaPath} className="mt-2" />
                )}
              </div>

              {/* Reply button */}
              {replyComposer}
            </div>
          </div>
        )}

        {latestResponse?.coachResponse && !hasNewResponse && (
          /* SEEN response — collapsed minimal row, expandable */
          <div className="animate-slide-up stagger-1 opacity-0 mb-6">
            <div className="bg-forest-800 rounded-2xl border border-forest-700/30 overflow-hidden">
              {/* Collapsed header row */}
              <button
                onClick={() => setShowSeenResponse(prev => !prev)}
                className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-forest-700/30 transition-colors"
              >
                <img src="/icons/coach-response.png" alt="Coach" className="w-8 h-8 opacity-40" />
                <div className="flex-1 min-w-0">
                  <span className="text-earth-500 text-sm">Latest coach response</span>
                  <span className="text-earth-700 text-xs mx-1.5">·</span>
                  <span className="text-earth-700 text-xs">
                    {latestResponse.coachResponse.timestamp
                      ? new Date(latestResponse.coachResponse.timestamp).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
                      : new Date(latestResponse.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
                    }
                  </span>
                </div>
                <span className={`text-earth-600 text-xs transition-transform duration-200 ${showSeenResponse ? 'rotate-180' : ''}`}>▼</span>
              </button>

              {/* Expanded content */}
              {showSeenResponse && (
                <div className="px-5 pb-5 pt-3 border-t border-forest-700/30">
                  <div className="bg-forest-700/40 rounded-xl p-4 border border-forest-600/20">
                    {latestResponse.coachResponse.text && (
                      <p className="text-earth-300 text-sm leading-relaxed">"{latestResponse.coachResponse.text}"</p>
                    )}
                    {latestResponse.coachResponse.mediaPath && latestResponse.coachResponse.type === 'video' && (
                      <VideoPlayer
                        mediaKey={latestResponse.coachResponse.mediaPath}
                        className="mt-2"
                      />
                    )}
                    {latestResponse.coachResponse.mediaPath && latestResponse.coachResponse.type === 'audio' && (
                      <AudioPlayer mediaKey={latestResponse.coachResponse.mediaPath} className="mt-2" />
                    )}
                  </div>
                  {replyComposer}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Streak Card */}
        <div className={`animate-slide-up ${latestResponse?.coachResponse ? 'stagger-2' : 'stagger-1'} opacity-0 bg-forest-800 rounded-2xl p-6 mb-6 border border-forest-700/50`}>
          <div className="flex items-center justify-between">
            <div>
              <p className="text-earth-500 text-xs uppercase tracking-wider mb-1">Current Streak</p>
              <p className="text-4xl font-light text-gold-500">{streak} <span className="text-lg text-earth-500">{streak === 1 ? 'day' : 'days'}</span></p>
            </div>
            <img src="/icons/streak-flame.png" alt="Streak" className="w-14 h-14 opacity-90" />
          </div>
        </div>

        {/* Check-in CTA */}
        <div className={`animate-slide-up ${latestResponse?.coachResponse ? 'stagger-3' : 'stagger-2'} opacity-0`}>
          {checkedInToday ? (
            <div className="bg-forest-700/50 rounded-2xl p-6 mb-6 border border-forest-500/30 text-center">
              <img src="/icons/checkmark.png" alt="Done" className="w-10 h-10 mx-auto mb-3" />
              <h3 className="text-warm-white font-medium mb-1">Checked in today</h3>
              <p className="text-earth-500 text-sm">Great work. Keep showing up.</p>
            </div>
          ) : (
            <button
              onClick={() => navigate('/checkin')}
              className="w-full bg-gradient-to-r from-forest-700 to-forest-600 hover:from-forest-600 hover:to-forest-500 rounded-2xl p-6 mb-6 border border-forest-500/30 text-left transition-all duration-300 group animate-pulse-glow"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-warm-white font-medium mb-1">Daily Check-in</h3>
                  <p className="text-earth-400 text-sm">Take a moment to reflect</p>
                </div>
                <img src="/icons/checkin2.png" alt="" className="w-10 h-10 group-hover:scale-110 transition-transform" />
              </div>
            </button>
          )}
        </div>

        {/* Recent check-in */}
        {lastCheckin && (
          <div className={`animate-slide-up ${latestResponse?.coachResponse ? 'stagger-4' : 'stagger-3'} opacity-0 bg-forest-800 rounded-2xl p-6 border border-forest-700/50`}>
            <h3 className="text-earth-400 text-xs uppercase tracking-wider mb-4">Last Check-in</h3>
            <div className="grid grid-cols-5 gap-2 mb-4">
              {[
                { icon: '/icons/heart.png', label: 'Heart', value: lastCheckin.ratings?.heart },
                { icon: '/icons/mind.png', label: 'Mind', value: lastCheckin.ratings?.mind },
                { icon: '/icons/presence.png', label: 'Presence', value: lastCheckin.ratings?.presence },
                { icon: '/icons/energy.png', label: 'Energy', value: lastCheckin.ratings?.energy },
                { icon: '/icons/connection2.png', label: 'Connection', value: lastCheckin.ratings?.connection },
              ].map((r, i) => (
                <div key={i} className="text-center">
                  <img src={r.icon} alt={r.label} className="w-8 h-8 mx-auto mb-1" />
                  <div className="text-warm-white font-medium text-lg">{r.value || '-'}</div>
                </div>
              ))}
            </div>
            <div className="flex gap-2 flex-wrap">
              {lastCheckin.practices?.meditation && <span className="bg-forest-700 text-earth-400 text-sm px-3 py-1.5 rounded-full inline-flex items-center gap-1.5"><img src="/icons/meditation.png" alt="" className="w-5 h-5" /> Meditation</span>}
              {lastCheckin.practices?.breathwork && <span className="bg-forest-700 text-earth-400 text-sm px-3 py-1.5 rounded-full inline-flex items-center gap-1.5"><img src="/icons/breathwork.png" alt="" className="w-5 h-5" /> Breathwork</span>}
              {lastCheckin.practices?.exercise && <span className="bg-forest-700 text-earth-400 text-sm px-3 py-1.5 rounded-full inline-flex items-center gap-1.5"><img src="/icons/exercise.png" alt="" className="w-5 h-5" /> Exercise</span>}
              {lastCheckin.practices?.nature && <span className="bg-forest-700 text-earth-400 text-sm px-3 py-1.5 rounded-full inline-flex items-center gap-1.5"><img src="/icons/nature.png" alt="" className="w-5 h-5" /> Nature</span>}
              {customPractices.filter(p => lastCheckin.practices?.[`custom_${p}`]).map(p => (
                <span key={p} className="bg-forest-700 text-earth-400 text-sm px-3 py-1.5 rounded-full inline-flex items-center gap-1.5"><img src="/icons/diamond.png" alt="" className="w-5 h-5" /> {p}</span>
              ))}
            </div>
            {/* Coach Response on latest check-in */}
            {lastCheckin?.coachResponse && (
              <div className="mt-4 bg-forest-700/40 rounded-xl p-3 border border-gold-500/15">
                <div className="flex items-center gap-2 mb-1">
                  <img src="/icons/coach-response.png" alt="" className="w-7 h-7" />
                  <span className="text-gold-500 text-xs font-medium">Coach Response</span>
                </div>
                {lastCheckin.coachResponse.text && (
                  <p className="text-earth-300 text-sm italic">"{lastCheckin.coachResponse.text}"</p>
                )}
                {lastCheckin.coachResponse.mediaPath && lastCheckin.coachResponse.type === 'video' && (
                  <VideoPlayer 
                    mediaKey={lastCheckin.coachResponse.mediaPath} 
                    className="mt-2"
                    onEnded={() => {
                      console.log('[ClientDashboard] Last checkin video ended, marking responses as seen');
                      handleMarkSeen();
                    }}
                  />
                )}
                {lastCheckin.coachResponse.mediaPath && lastCheckin.coachResponse.type === 'audio' && (
                  <AudioPlayer mediaKey={lastCheckin.coachResponse.mediaPath} className="mt-2" />
                )}
              </div>
            )}
            <button
              onClick={() => navigate('/history')}
              className="mt-4 text-gold-500 text-sm hover:text-gold-400 transition-colors flex items-center gap-2"
            >
              View full history →
              {hasNewResponse && (
                <span className="w-2.5 h-2.5 bg-red-500 rounded-full animate-pulse" />
              )}
            </button>
          </div>
        )}

        <Footer />
      </div>
    </div>
  );
}
