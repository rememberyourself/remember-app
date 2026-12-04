import { useState, useEffect } from 'react';
import { useAuth } from '../hooks/useAuth';
import { getCheckins, submitReply, markSeen } from '../utils/api';
import { isMessage, onlyCheckins, startedByCoach } from '../utils/checkinKinds';
import NavBar from '../components/NavBar';
import VideoPlayer from '../components/VideoPlayer';
import MessageComposer from '../components/MessageComposer';
import ComposeButtons from '../components/ComposeButtons';
import MessageToCoach from '../components/MessageToCoach';
import Footer from '../components/Footer';
import AudioPlayer from '../components/AudioPlayer';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend } from 'recharts';

function formatDate(dateStr, createdAt) {
  if (createdAt) {
    const d = new Date(createdAt);
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
  const d = new Date(dateStr + 'T12:00:00');
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

const RATING_COLORS = {
  heart: '#ef4444',
  mind: '#8b5cf6',
  presence: '#06b6d4',
  energy: '#f59e0b',
  connection: '#22c55e',
};

const RATING_LABELS = {
  heart: 'Heart',
  mind: 'Mind',
  presence: 'Presence',
  energy: 'Energy',
  connection: 'Connection',
};

const RATING_ICONS = {
  heart: '/icons/heart.png',
  mind: '/icons/mind.png',
  presence: '/icons/presence.png',
  energy: '/icons/energy.png',
  connection: '/icons/connection2.png',
};

const RATING_DETAILS = [
  { key: 'heart', label: 'Heart Connection', icon: '/icons/heart.png', color: '#ef4444' },
  { key: 'mind', label: 'Mind Activity', icon: '/icons/mind.png', color: '#8b5cf6' },
  { key: 'presence', label: 'Presence', icon: '/icons/presence.png', color: '#06b6d4' },
  { key: 'energy', label: 'Energy Level', icon: '/icons/energy.png', color: '#f59e0b' },
  { key: 'connection', label: 'Connection to Others', icon: '/icons/connection2.png', color: '#22c55e' },
];

// ===== Thread Message Display =====
function ThreadMessage({ msg, isCoach }) {
  const borderColor = isCoach ? 'border-l-[#C9A96E]/60' : 'border-l-green-600/60';
  const label = isCoach ? <><img src="/icons/coach-response.png" alt="" className="w-8 h-8 inline" /> Coach</> : <><img src="/icons/client-reply.png" alt="" className="w-10 h-10 inline" /> You</>;
  const labelColor = isCoach ? 'text-gold-500' : 'text-green-400';

  return (
    <div className={`bg-forest-700/40 rounded-xl p-4 border-l-4 ${borderColor} border border-forest-600/20`}>
      <div className="flex items-center gap-2 mb-2">
        <span className={`${labelColor} text-base font-medium`}>{label}</span>
        <span className="text-earth-500 text-sm ml-auto">
          {new Date(msg.timestamp).toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
        </span>
      </div>
      {msg.text && <p className="text-earth-200 text-sm leading-relaxed">"{msg.text}"</p>}
      {msg.mediaPath && msg.type === 'video' && (
        <VideoPlayer mediaKey={msg.mediaPath} className="mt-2" />
      )}
      {msg.mediaPath && msg.type === 'audio' && (
        <AudioPlayer mediaKey={msg.mediaPath} className="mt-2" />
      )}
    </div>
  );
}

// ===== Thread (client side): coach's answer, replies, three write buttons =====
// Same for check-ins and messages. The client can add to a thread once the
// coach has answered (or when the coach wrote first).
function ClientThread({ c, composing, setComposing, onReload }) {
  const replies = c.replies || [];
  if (!c.coachResponse && replies.length === 0) return null;
  // The client answers once the coach has said something in this thread.
  const coachSpoke = !!c.coachResponse || replies.some(r => r.from === 'coach');
  const key = `reply_${c.id}`;
  const openType = composing?.key === key ? composing.type : null;
  return (
    <div className={`space-y-3 ${startedByCoach(c) ? '' : 'mt-4 pt-4 border-t border-gold-500/20'}`}>
      {/* Initial coach response (or the coach's message) */}
      {c.coachResponse && <ThreadMessage msg={{ ...c.coachResponse, from: 'coach' }} isCoach={true} />}

      {/* Replies thread */}
      {replies.map((reply, ri) => (
        <ThreadMessage key={reply.id || ri} msg={reply} isCoach={reply.from === 'coach'} />
      ))}

      {/* Reply: three direct buttons (v22), one tap opens the matching mode */}
      {!coachSpoke ? null : openType ? (
        <MessageComposer
          key={`${key}_${openType}`}
          initialType={openType}
          title="Your Reply"
          icon="/icons/reply2-flipped.png"
          placeholder="Your reply..."
          tone="muted"
          failText="Failed to send reply."
          onSend={({ type, text, mediaPath }) => submitReply(c.id, { from: 'client', type, text, mediaPath })}
          onSubmitted={() => { setComposing(null); onReload(); }}
          onCancel={() => setComposing(null)}
        />
      ) : (
        <ComposeButtons tone="muted" onPick={(type) => setComposing({ key, type })} />
      )}
    </div>
  );
}

export default function CheckInHistory() {
  const { user } = useAuth();
  const [checkins, setCheckins] = useState([]);
  const [view, setView] = useState('list');
  // Open composer: { key: reply_<id>, type: video | audio | text }
  const [composing, setComposing] = useState(null);

  const loadCheckins = () => {
    getCheckins(user.id).then(setCheckins).catch(() => {});
  };

  useEffect(() => {
    loadCheckins();
    // Mark as seen so badge clears
    markSeen(user.id).catch(() => {});
  }, [user.id]);

  // Charts use real check-ins only — messages (v22) have no scales.
  const chartData = [...onlyCheckins(checkins)].reverse().map(c => ({
    date: c.date?.slice(5),
    ...c.ratings
  }));

  return (
    <div className="min-h-dvh bg-forest-900 pb-36 pt-16 pwa-safe-top">
      <NavBar />
      <div className="max-w-lg mx-auto px-4 py-6">
        <div className="flex items-center justify-between mb-6">
          <h1 className="text-xl font-light text-warm-white">Your Journey</h1>
          <div className="flex bg-forest-800 rounded-lg p-1">
            <button onClick={() => setView('chart')}
              className={`px-3 py-1 rounded text-xs transition-colors ${view === 'chart' ? 'bg-forest-700 text-warm-white' : 'text-earth-500'}`}>
              Chart
            </button>
            <button onClick={() => setView('list')}
              className={`px-3 py-1 rounded text-xs transition-colors ${view === 'list' ? 'bg-forest-700 text-warm-white' : 'text-earth-500'}`}>
              List
            </button>
          </div>
        </div>

        {view === 'chart' && chartData.length > 0 && (
          <div className="animate-fade-in space-y-4">
            {/* Overview chart with all 5 lines */}
            <div className="bg-forest-800 rounded-2xl p-4 border border-forest-700/50">
              <h3 className="text-earth-400 text-xs uppercase tracking-wider mb-4">Overview — All Dimensions</h3>
              <ResponsiveContainer width="100%" height={280}>
                <LineChart data={chartData}>
                  <XAxis dataKey="date" stroke="#6b5542" tick={{ fontSize: 10 }} />
                  <YAxis domain={[1, 10]} stroke="#6b5542" tick={{ fontSize: 10 }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#334440',
                      border: '1px solid #445648',
                      borderRadius: '12px',
                      color: '#e4eaee'
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  {Object.entries(RATING_COLORS).map(([key, color]) => (
                    <Line
                      key={key}
                      type="monotone"
                      dataKey={key}
                      stroke={color}
                      name={RATING_LABELS[key]}
                      strokeWidth={2}
                      dot={{ r: 3 }}
                      activeDot={{ r: 5 }}
                    />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </div>

            {/* Individual graphs per dimension */}
            {RATING_DETAILS.map(dim => (
              <div key={dim.key} className="bg-forest-800 rounded-2xl p-4 border border-forest-700/50">
                <div className="flex items-center gap-2 mb-4">
                  <img src={dim.icon} alt={dim.label} className="w-9 h-9" />
                  <h3 className="text-warm-white text-base font-medium">{dim.label}</h3>
                </div>
                <ResponsiveContainer width="100%" height={180}>
                  <LineChart data={chartData}>
                    <XAxis dataKey="date" stroke="#6b5542" tick={{ fontSize: 10 }} />
                    <YAxis domain={[1, 10]} stroke="#6b5542" tick={{ fontSize: 10 }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#334440',
                        border: '1px solid #445648',
                        borderRadius: '12px',
                        color: '#e4eaee'
                      }}
                    />
                    <Line
                      type="monotone"
                      dataKey={dim.key}
                      stroke={dim.color}
                      name={dim.label}
                      strokeWidth={2.5}
                      dot={{ r: 4, fill: dim.color }}
                      activeDot={{ r: 6 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            ))}
          </div>
        )}

        {view === 'list' && (
          <MessageToCoach userId={user.id} onSent={loadCheckins} className="mb-4" />
        )}

        {view === 'list' && (
          <div className="space-y-3">
            {checkins.map((c, i) => isMessage(c) ? (
              <div key={c.id} data-kind="message"
                   className="animate-slide-up bg-forest-800 rounded-xl p-4 border border-forest-600/40 border-l-4 border-l-green-600/50"
                   style={{ animationDelay: `${i * 0.05}s` }}>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-warm-white text-base font-medium">✉️ {startedByCoach(c) ? 'Message from Oliver' : 'Message to Oliver'}</span>
                  <span className="text-earth-500 text-sm">{formatDate(c.date, c.createdAt)}</span>
                </div>
                {!startedByCoach(c) && (
                  <>
                    {c.textNote && <p className="text-earth-200 text-sm leading-relaxed">"{c.textNote}"</p>}
                    {c.mediaPath && c.mediaType === 'video' && <VideoPlayer mediaKey={c.mediaPath} className="mt-2" />}
                    {c.mediaPath && c.mediaType === 'audio' && <AudioPlayer mediaKey={c.mediaPath} className="mt-2" />}
                    {!c.coachResponse && !(c.replies || []).length && <p className="text-earth-600 text-xs mt-3">Sent · Oliver will answer here</p>}
                  </>
                )}
                <ClientThread c={c} composing={composing} setComposing={setComposing} onReload={loadCheckins} />
              </div>
            ) : (
              <div key={c.id} data-kind="checkin" className="animate-slide-up bg-forest-800 rounded-xl p-4 border border-forest-700/50"
                   style={{ animationDelay: `${i * 0.05}s` }}>
                <div className="flex items-center justify-between mb-3">
                  <span className="text-warm-white text-base font-medium">{formatDate(c.date, c.createdAt)}</span>
{/* media type indicator removed */}
                </div>
                <div className="grid grid-cols-5 gap-2 mb-3">
                  {['heart', 'mind', 'presence', 'energy', 'connection'].map(key => (
                    <div key={key} className="text-center">
                      <img src={RATING_ICONS[key]} alt={RATING_LABELS[key]} className="w-9 h-9 mx-auto mb-1" />
                      <div className="text-warm-white font-medium text-sm">{c.ratings?.[key] || '-'}</div>
                    </div>
                  ))}
                </div>
                <div className="flex gap-1.5 flex-wrap">
                  {c.practices?.meditation && <span className="bg-forest-700 text-earth-500 text-xs px-2.5 py-1 rounded-full inline-flex items-center gap-1"><img src="/icons/meditation.png" alt="" className="w-5 h-5" /></span>}
                  {c.practices?.breathwork && <span className="bg-forest-700 text-earth-500 text-xs px-2.5 py-1 rounded-full inline-flex items-center gap-1"><img src="/icons/breathwork.png" alt="" className="w-5 h-5" /></span>}
                  {c.practices?.exercise && <span className="bg-forest-700 text-earth-500 text-xs px-2.5 py-1 rounded-full inline-flex items-center gap-1"><img src="/icons/exercise.png" alt="" className="w-5 h-5" /></span>}
                  {c.practices?.nature && <span className="bg-forest-700 text-earth-500 text-xs px-2.5 py-1 rounded-full inline-flex items-center gap-1"><img src="/icons/nature.png" alt="" className="w-5 h-5" /></span>}
                </div>
                {c.textNote && (
                  <p className="text-earth-400 text-sm mt-2 italic">"{c.textNote}"</p>
                )}
                {c.mediaPath && c.mediaType === 'video' && (
                  <VideoPlayer mediaKey={c.mediaPath} className="mt-3" />
                )}
                {c.mediaPath && c.mediaType === 'audio' && (
                  <AudioPlayer mediaKey={c.mediaPath} className="mt-3" />
                )}
                {/* Conversation Thread */}
                <ClientThread c={c} composing={composing} setComposing={setComposing} onReload={loadCheckins} />
              </div>
            ))}
          </div>
        )}

        {checkins.length === 0 && (
          <div className="text-center py-16">
            <div className="text-4xl mb-4">🌱</div>
            <p className="text-earth-500">No check-ins yet. Start your journey.</p>
          </div>
        )}

        <Footer />
      </div>
    </div>
  );
}
