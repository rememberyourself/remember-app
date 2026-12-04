import { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import {
  getMessages, sendMessage, markMessagesRead, subscribeToChat, uploadChatFile,
  audioUploadType, checkChatFile, PAGE_SIZE,
} from '../utils/chat';
import { CHAT_ACCEPT, CHAT_MAX_AUDIO_MS, CHAT_MAX_TEXT, formatBytes, formatDuration, isImageExt, extOf } from '../../api/_lib/chatRules.mjs';
import { startRecording } from '../utils/recordMedia';
import { compressImage } from '../utils/imageCompress';
import { useMediaUrl } from '../utils/mediaUrl';
import AudioPlayer from './AudioPlayer';
import Avatar from './Avatar';

/**
 * The chat (v23): one continuous conversation between a client and the coach,
 * laid out like WhatsApp — own bubbles right, newest at the bottom, the input
 * fixed at the bottom above the navigation, opened scrolled to the end.
 * Text, voice messages and attachments (photo, PDF, Office). No video.
 * v24: English on both sides, line icons instead of emoji in the input.
 *
 * The same component serves both sides: `me` is 'client' or 'coach'. The big
 * header names the person on the other side, so nobody writes to the wrong
 * account (04.12.: a message to «Test» was looked for on the «JJ» phone).
 * v26: the coach page has its own client header + tabs (sticky), so it passes
 * `showHeader={false}` — a second head with the same name was just in the way.
 */

// One English set for both sides (v24: the coach side was German).
const TEXT = {
  placeholder: 'Message', today: 'Today', yesterday: 'Yesterday', earlier: 'Earlier messages',
  empty: (n) => `No messages yet. Write to ${n}.`, newBelow: '↓ New message', failed: 'Not sent · tap to retry',
  recording: 'Recording', attach: 'Attach file', voice: 'Record voice message', send: 'Send',
  cancelRec: 'Cancel recording', sendRec: 'Send voice message',
  sending: 'Sending', loadError: 'Could not load messages.', locale: 'en-GB', open: 'Open',
};

// ---------------------------------------------------------------- icons
// Line icons in the app's style (v24, variant B): 24 grid, round ends,
// currentColor. No emoji — iOS paints those in its own colours.

function Icon({ size = 24, stroke = 1.5, children, className = '' }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={stroke}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className={className}>
      {children}
    </svg>
  );
}

const PlusIcon = (p) => <Icon {...p}><path d="M12 6.5 V17.5" /><path d="M6.5 12 H17.5" /></Icon>;
const MicIcon = (p) => (
  <Icon {...p}>
    <rect x="9.25" y="4" width="5.5" height="10" rx="2.75" />
    <path d="M6.25 11.25 A5.75 5.75 0 0 0 17.75 11.25" /><path d="M12 17 V20" /><path d="M9 20 H15" />
  </Icon>
);
const PlaneIcon = (p) => <Icon {...p}><path d="M20.5 3.5 L10.5 13.5" /><path d="M20.5 3.5 L14 20.5 L10.5 13.5 L3.5 10 Z" /></Icon>;
const CloseIcon = (p) => <Icon {...p}><path d="M7.5 7.5 L16.5 16.5" /><path d="M16.5 7.5 L7.5 16.5" /></Icon>;
const ClipIcon = (p) => (
  <Icon {...p}>
    <path transform="rotate(45 12 11.5)" d="M10 8 V15 A2 2 0 0 0 14 15 V5.5 A3.5 3.5 0 0 0 7 5.5 V16 A5 5 0 0 0 17 16 V9" />
  </Icon>
);

const RING_BTN = 'shrink-0 w-11 h-11 rounded-full border-[1.25px] border-gold-500/55 text-gold-500 flex items-center justify-center hover:border-gold-500 hover:text-gold-400 transition-colors';
const SEND_BTN = 'shrink-0 w-11 h-11 rounded-full bg-gold-500 text-forest-900 flex items-center justify-center hover:bg-gold-400 transition-colors';

const POLL_MS = 10000;

function nearBottom() {
  const doc = document.documentElement;
  return window.innerHeight + window.scrollY >= doc.scrollHeight - 160;
}

function scrollToBottom() {
  window.scrollTo(0, document.documentElement.scrollHeight);
}

function dayKey(iso) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function dayLabel(iso, t) {
  const d = new Date(iso);
  const now = new Date();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (dayKey(iso) === dayKey(now.toISOString())) return t.today;
  if (dayKey(iso) === dayKey(yesterday.toISOString())) return t.yesterday;
  const opts = { weekday: 'short', day: 'numeric', month: 'short' };
  if (d.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
  return d.toLocaleDateString(t.locale, opts);
}

function timeLabel(iso, t) {
  return new Date(iso).toLocaleTimeString(t.locale, { hour: '2-digit', minute: '2-digit', hour12: false });
}

function mergeById(prev, incoming) {
  const map = new Map(prev.map(m => [m.id, m]));
  for (const m of incoming) map.set(m.id, m);
  return [...map.values()].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
}

// ---------------------------------------------------------------- bubbles

function ChatImage({ mediaKey, alt, onLoad }) {
  const url = useMediaUrl(mediaKey);
  if (!url) return <div className="w-48 h-36 rounded-lg bg-forest-800/60 animate-pulse" />;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="block">
      <img src={url} alt={alt || ''} onLoad={onLoad} data-chat-image
        className="block max-w-full max-h-72 rounded-lg object-contain" />
    </a>
  );
}

function ChatFile({ m, t }) {
  const url = useMediaUrl(m.mediaPath);
  const ext = extOf(m.mediaName || m.mediaPath);
  const card = (
    <span className="flex items-center gap-3 min-w-[200px]">
      {ext === 'pdf'
        ? <img src="/icons/pdf-icon.png" alt="" className="w-8 h-8 shrink-0" />
        : <span className="w-8 h-8 shrink-0 rounded-md bg-forest-800/70 text-earth-300 text-[10px] font-semibold uppercase flex items-center justify-center">{ext || 'file'}</span>}
      <span className="min-w-0 flex-1">
        <span className="block text-warm-white text-sm truncate">{m.mediaName || 'Attachment'}</span>
        <span className="block text-earth-500 text-xs">{m.mediaSize ? formatBytes(m.mediaSize) : ''}{url ? ` · ${t.open}` : ''}</span>
      </span>
    </span>
  );
  return url
    ? <a href={url} target="_blank" rel="noopener noreferrer" data-chat-file className="block py-1">{card}</a>
    : <span className="block py-1 opacity-70">{card}</span>;
}

function Bubble({ m, mine, t, onMediaLoad, onRetry }) {
  const isImage = m.type === 'file' && isImageExt(extOf(m.mediaName || m.mediaPath));
  const status = m.pending ? m.status : (mine ? (m.readAt ? 'read' : 'sent') : null);
  return (
    <div className={`flex ${mine ? 'justify-end' : 'justify-start'}`} data-bubble={mine ? 'mine' : 'theirs'} data-type={m.type}>
      <div
        onClick={m.status === 'failed' ? onRetry : undefined}
        className={`max-w-[82%] rounded-2xl px-3 pt-2 pb-1.5 border ${
          mine
            ? 'bg-gold-500/20 border-gold-500/30 rounded-br-md'
            : 'bg-forest-700 border-forest-600/40 rounded-bl-md'
        } ${m.pending && m.status !== 'failed' ? 'opacity-60' : ''} ${m.status === 'failed' ? 'border-red-500/60 cursor-pointer' : ''}`}
      >
        {m.type === 'text' && (
          <p className="text-warm-white text-[15px] leading-snug whitespace-pre-wrap break-words">{m.body}</p>
        )}
        {m.type === 'audio' && (
          m.mediaPath
            ? <div className="min-w-[220px]"><AudioPlayer mediaKey={m.mediaPath} /></div>
            : <p className="flex items-center gap-1.5 text-earth-300 text-sm min-w-[160px]"><MicIcon size={14} stroke={1.75} className="shrink-0 text-gold-500" />{formatDuration(m.durationMs)}{m.progress ? ` · ${m.progress}%` : ''}</p>
        )}
        {m.type === 'file' && (
          m.mediaPath
            ? (isImage ? <ChatImage mediaKey={m.mediaPath} alt={m.mediaName} onLoad={onMediaLoad} /> : <ChatFile m={m} t={t} />)
            : <p className="flex items-center gap-1.5 text-earth-300 text-sm min-w-[160px]"><ClipIcon size={14} stroke={1.75} className="shrink-0 text-gold-500" /><span className="truncate">{m.mediaName}{m.progress ? ` · ${m.progress}%` : ''}</span></p>
        )}
        <div className="flex items-center justify-end gap-1 mt-0.5">
          {m.status === 'failed' ? (
            <span className="text-red-400 text-[11px]">{t.failed}</span>
          ) : (
            <span className="flex items-center gap-1 text-earth-500 text-[11px]">
              {/* Recorded WebM often reports no duration — show the stored length. */}
              {m.type === 'audio' && m.durationMs ? <><MicIcon size={12} stroke={1.75} /><span>{formatDuration(m.durationMs)}</span><span>·</span></> : null}
              <span>{m.pending ? t.sending : timeLabel(m.createdAt, t)}</span>
            </span>
          )}
          {status === 'sent' && <span className="text-earth-500 text-[11px]" aria-label="sent">✓</span>}
          {status === 'read' && <span className="text-gold-400 text-[11px]" aria-label="read">✓✓</span>}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- composer

function Composer({ t, onSendText, onSendFile, onSendAudio, bottom, onHeight }) {
  const [text, setText] = useState('');
  const [recording, setRecording] = useState(null); // { startedAt }
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState('');
  const boxRef = useRef(null);
  const areaRef = useRef(null);
  const fileRef = useRef(null);
  const recorderRef = useRef(null);
  const cancelRef = useRef(false);

  // Report our height so the list can leave room for us.
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return undefined;
    const report = () => onHeight(el.getBoundingClientRect().height);
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  }, [onHeight]);

  // Textarea grows with the text, up to five lines.
  useLayoutEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 5 * 22 + 18)}px`;
  }, [text, recording]);

  const stopRecording = useCallback((sendIt) => {
    const r = recorderRef.current;
    cancelRef.current = !sendIt;
    setRecording(null);
    if (r && r.state === 'recording') r.stop();
  }, []);

  useEffect(() => {
    if (!recording) return undefined;
    const id = setInterval(() => {
      const ms = Date.now() - recording.startedAt;
      setElapsed(ms);
      // Voice messages stop (and go out) at 10 minutes.
      if (ms >= CHAT_MAX_AUDIO_MS) stopRecording(true);
    }, 250);
    return () => clearInterval(id);
  }, [recording, stopRecording]);

  // Leaving the chat mid-recording throws the recording away and frees the mic.
  useEffect(() => () => {
    const r = recorderRef.current;
    if (r && r.state === 'recording') { cancelRef.current = true; r.stop(); }
  }, []);

  const send = () => {
    const body = text.trim();
    if (!body) return;
    if (body.length > CHAT_MAX_TEXT) { setError(`Max. ${CHAT_MAX_TEXT}`); return; }
    setText('');
    setError('');
    onSendText(body);
    areaRef.current?.focus();
  };

  const startRec = async () => {
    setError('');
    try {
      cancelRef.current = false;
      const startedAt = Date.now();
      recorderRef.current = await startRecording({
        type: 'audio',
        onStop: (blob) => {
          const durationMs = Date.now() - startedAt;
          recorderRef.current = null;
          if (cancelRef.current || !blob.size) return;
          onSendAudio(blob, Math.min(durationMs, CHAT_MAX_AUDIO_MS));
        },
      });
      setElapsed(0);
      setRecording({ startedAt });
    } catch {
      setError('Microphone not available.');
    }
  };

  const pickFile = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const check = checkChatFile({ name: file.name, type: file.type, size: file.size });
    if (!check.ok) { setError(check.error); return; }
    setError('');
    onSendFile(file, check);
  };

  return (
    <div ref={boxRef} data-chat-composer
      className="fixed left-0 right-0 z-[90] bg-forest-900/95 backdrop-blur border-t border-forest-700/50"
      style={{ bottom }}>
      <div className="max-w-lg mx-auto px-3 py-2">
        {error && <p className="text-red-400 text-xs mb-1 px-1" data-chat-error>{error}</p>}
        {recording ? (
          // Icons only, like WhatsApp: red dot + running time, discard, send.
          <div className="flex items-center gap-2" data-chat-recording>
            <button type="button" onClick={() => stopRecording(false)} aria-label={t.cancelRec} data-rec-cancel className={RING_BTN}>
              <CloseIcon />
            </button>
            <span className="flex-1 flex items-center justify-center gap-2 h-11 bg-forest-800 border border-forest-600/50 rounded-2xl">
              <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse" />
              <span className="sr-only">{t.recording}</span>
              <span className="text-warm-white text-[15px] tabular-nums">{formatDuration(elapsed)}</span>
            </span>
            <button type="button" onClick={() => stopRecording(true)} aria-label={t.sendRec} data-rec-send className={SEND_BTN}>
              <PlaneIcon size={22} stroke={1.6} />
            </button>
          </div>
        ) : (
          <div className="flex items-end gap-2">
            <button type="button" onClick={() => fileRef.current?.click()} aria-label={t.attach} data-chat-attach className={RING_BTN}>
              <PlusIcon />
            </button>
            <input ref={fileRef} type="file" accept={CHAT_ACCEPT} className="hidden" onChange={pickFile} data-chat-file-input />
            <textarea
              ref={areaRef}
              rows={1}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={t.placeholder}
              maxLength={CHAT_MAX_TEXT}
              data-chat-input
              className="flex-1 resize-none bg-forest-800 border border-forest-600/50 rounded-2xl px-4 py-2.5 text-warm-white placeholder-earth-700 focus:outline-none focus:border-gold-500/50 text-[16px] leading-snug"
            />
            {text.trim() ? (
              <button type="button" onClick={send} aria-label={t.send} data-chat-send className={SEND_BTN}>
                <PlaneIcon size={22} stroke={1.6} />
              </button>
            ) : (
              <button type="button" onClick={startRec} aria-label={t.voice} data-chat-mic className={RING_BTN}>
                <MicIcon />
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- the chat

export default function ChatView({ clientId, me, partnerName, partnerAvatar, partnerSubtitle, showHeader = true }) {
  const t = TEXT;
  const other = me === 'coach' ? 'client' : 'coach';
  const [messages, setMessages] = useState([]);
  const [pending, setPending] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [newBelow, setNewBelow] = useState(false);
  const [bottom, setBottom] = useState(0);
  const [composerHeight, setComposerHeight] = useState(64);
  const [topOffset, setTopOffset] = useState(0);
  const jobsRef = useRef(new Map());   // tempId -> () => Promise (for retry)
  const scrollIntentRef = useRef(null); // 'bottom' after the next render
  const lastSeenIdRef = useRef(null);
  const markingRef = useRef(false);

  // ---- layout: input above the bottom navigation, or above the keyboard
  useEffect(() => {
    const nav = document.querySelector('[data-bottom-nav]');
    const top = document.querySelector('[data-top-bar]');
    const vv = window.visualViewport;
    const update = () => {
      const keyboard = vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0;
      const navH = nav ? nav.getBoundingClientRect().height : 0;
      setBottom(keyboard > 80 ? keyboard : navH);
      setTopOffset(top ? top.getBoundingClientRect().height : 0);
    };
    update();
    vv?.addEventListener('resize', update);
    vv?.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    if (nav) ro?.observe(nav);
    if (top) ro?.observe(top);
    return () => {
      vv?.removeEventListener('resize', update);
      vv?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      ro?.disconnect();
    };
  }, []);

  // ---- loading
  const refresh = useCallback(async ({ initial = false } = {}) => {
    try {
      const latest = await getMessages(clientId);
      const wasNear = nearBottom();
      setLoadError(false);
      setMessages(prev => {
        const merged = initial ? latest : mergeById(prev, latest);
        const last = merged[merged.length - 1];
        if (initial) {
          scrollIntentRef.current = 'bottom';
        } else if (last && last.id !== lastSeenIdRef.current) {
          if (wasNear || last.sender === me) scrollIntentRef.current = 'bottom';
          else if (last.sender === other) setNewBelow(true);
        }
        lastSeenIdRef.current = last?.id || null;
        return merged;
      });
      if (initial) setHasMore(latest.length === PAGE_SIZE);
      setLoaded(true);
    } catch {
      setLoadError(true);
      setLoaded(true);
    }
  }, [clientId, me, other]);

  // One ChatView per conversation (parents key it by client id), so the first
  // load is simply the initial one.
  useEffect(() => {
    const timer = setTimeout(() => refresh({ initial: true }), 0);
    return () => clearTimeout(timer);
  }, [refresh]);

  // Live: realtime while open, plus polling and resume (iOS drops sockets).
  useEffect(() => {
    const unsubscribe = subscribeToChat(clientId, () => refresh());
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, POLL_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    const onResume = () => refresh();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('app-resume', onResume);
    window.addEventListener('focus', onResume);
    return () => {
      unsubscribe();
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('app-resume', onResume);
      window.removeEventListener('focus', onResume);
    };
  }, [clientId, refresh]);

  // Scroll after the DOM has the new bubbles.
  // (The scroll listener below clears «↓ new message» once we are down.)
  useLayoutEffect(() => {
    if (scrollIntentRef.current === 'bottom') {
      scrollIntentRef.current = null;
      scrollToBottom();
    }
  });

  useEffect(() => {
    const onScroll = () => { if (nearBottom()) setNewBelow(false); };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // ---- read state: the open chat reads the other side's messages
  const unreadFromOther = messages.some(m => m.sender === other && !m.readAt);
  useEffect(() => {
    if (!unreadFromOther || markingRef.current || document.visibilityState !== 'visible') return;
    markingRef.current = true;
    markMessagesRead(clientId)
      .then(() => {
        const now = new Date().toISOString();
        setMessages(prev => prev.map(m => (m.sender === other && !m.readAt ? { ...m, readAt: now } : m)));
      })
      .finally(() => { markingRef.current = false; });
  }, [unreadFromOther, clientId, other]);

  const loadEarlier = async () => {
    const first = messages[0];
    if (!first) return;
    const doc = document.documentElement;
    const before = doc.scrollHeight;
    const older = await getMessages(clientId, { before: first.createdAt });
    setHasMore(older.length === PAGE_SIZE);
    setMessages(prev => mergeById(prev, older));
    // Keep the view where it was.
    requestAnimationFrame(() => window.scrollTo(0, window.scrollY + doc.scrollHeight - before));
  };

  // ---- sending (optimistic: the bubble shows at once, grey until stored)
  const runJob = useCallback(async (tempId) => {
    const job = jobsRef.current.get(tempId);
    if (!job) return;
    setPending(prev => prev.map(p => (p.id === tempId ? { ...p, status: 'sending', progress: 0 } : p)));
    try {
      const stored = await job((progress) =>
        setPending(prev => prev.map(p => (p.id === tempId ? { ...p, progress } : p))));
      jobsRef.current.delete(tempId);
      scrollIntentRef.current = 'bottom';
      setPending(prev => prev.filter(p => p.id !== tempId));
      setMessages(prev => mergeById(prev, [stored]));
      lastSeenIdRef.current = stored.id;
    } catch (e) {
      console.log('[chat] send failed:', e.message);
      setPending(prev => prev.map(p => (p.id === tempId ? { ...p, status: 'failed' } : p)));
    }
  }, []);

  const enqueue = useCallback((preview, job) => {
    const id = `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    jobsRef.current.set(id, job);
    scrollIntentRef.current = 'bottom';
    setPending(prev => [...prev, { ...preview, id, pending: true, status: 'sending', sender: me, createdAt: new Date().toISOString() }]);
    runJob(id);
  }, [me, runJob]);

  const onSendText = (body) => enqueue({ type: 'text', body }, () =>
    sendMessage({ clientId, sender: me, type: 'text', body }));

  const onSendAudio = (blob, durationMs) => enqueue({ type: 'audio', durationMs }, async (progress) => {
    const { ext, mime } = audioUploadType(blob);
    const key = await uploadChatFile(blob, { ext, mime }, progress);
    return sendMessage({ clientId, sender: me, type: 'audio', mediaPath: key, mediaMime: mime, mediaSize: blob.size, durationMs });
  });

  const onSendFile = (file, check) => enqueue({ type: 'file', mediaName: file.name || `photo.${check.ext}` }, async (progress) => {
    let blob = file;
    let { ext, mime } = check;
    let name = (file.name || `photo.${ext}`).slice(-200);
    // Photos are made smaller before they travel (not GIFs: they would stop moving).
    if (isImageExt(ext) && ext !== 'gif') {
      try {
        const small = await compressImage(file, 1600, 0.85);
        if (small && (small.size < file.size || ext === 'heic')) {
          blob = small;
          ext = 'jpg';
          mime = 'image/jpeg';
          name = name.replace(/\.[^.]+$/, '') + '.jpg';
        }
      } catch { /* send the original */ }
    }
    const key = await uploadChatFile(blob, { ext, mime }, progress);
    return sendMessage({ clientId, sender: me, type: 'file', mediaPath: key, mediaMime: mime, mediaName: name, mediaSize: blob.size });
  });

  const onMediaLoad = () => { if (nearBottom()) scrollToBottom(); };

  // ---- render
  const all = [...messages, ...pending];
  const rows = [];
  let lastDay = null;
  for (const m of all) {
    const k = dayKey(m.createdAt);
    if (k !== lastDay) {
      rows.push(
        <div key={`day-${k}`} className="flex justify-center my-3" data-day>
          <span className="text-earth-500 text-[11px] bg-forest-800/80 px-3 py-1 rounded-full">{dayLabel(m.createdAt, t)}</span>
        </div>,
      );
      lastDay = k;
    }
    rows.push(
      <div key={m.id} className="mb-1.5">
        <Bubble m={m} mine={m.sender === me} t={t} onMediaLoad={onMediaLoad} onRetry={() => runJob(m.id)} />
      </div>,
    );
  }

  return (
    <div data-chat={me}>
      {/* Who you are writing with — big, always visible (client side; the
          coach page shows it in its own sticky header with the tabs) */}
      {showHeader && (
      <div className="sticky z-[80] -mx-4 px-4 py-3 mb-2 bg-forest-900/95 backdrop-blur border-b border-forest-700/40"
           style={{ top: topOffset }} data-chat-header>
        <div className="flex items-center gap-3">
          <Avatar name={partnerName} avatar={partnerAvatar} size="lg" />
          <div className="min-w-0">
            <h2 className="text-2xl font-light text-warm-white leading-tight truncate" data-chat-partner>{partnerName}</h2>
            {partnerSubtitle && <p className="text-earth-500 text-xs">{partnerSubtitle}</p>}
          </div>
        </div>
      </div>
      )}

      {hasMore && (
        <div className="flex justify-center mb-2">
          <button onClick={loadEarlier} className="text-gold-500 text-xs px-3 py-1.5 rounded-full bg-forest-800 hover:bg-forest-700">
            {t.earlier}
          </button>
        </div>
      )}

      {loaded && loadError && messages.length === 0 && (
        <p className="text-center text-red-400 text-sm py-8">{t.loadError}</p>
      )}
      {!loaded && <div className="text-center text-earth-500 text-sm py-8 animate-pulse">…</div>}
      {loaded && !loadError && all.length === 0 && (
        <p className="text-center text-earth-500 text-sm py-12" data-chat-empty>{t.empty(partnerName)}</p>
      )}

      <div data-chat-list>{rows}</div>

      {/* Room for the fixed input (and the navigation below it) */}
      <div style={{ height: composerHeight + bottom + 8 }} />

      {newBelow && (
        <button onClick={scrollToBottom} data-chat-new-below
          className="fixed left-1/2 -translate-x-1/2 z-[95] px-4 py-2 rounded-full bg-gold-500 text-forest-900 text-xs font-semibold shadow-lg"
          style={{ bottom: bottom + composerHeight + 12 }}>
          {t.newBelow}
        </button>
      )}

      <Composer t={t} bottom={bottom} onHeight={setComposerHeight}
        onSendText={onSendText} onSendFile={onSendFile} onSendAudio={onSendAudio} />
    </div>
  );
}
