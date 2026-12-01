import { useEffect, useState } from 'react';
import { authFetch } from './authFetch';

/**
 * Media lives in a private R2 bucket. Nothing in the app may build a media URL
 * itself any more — every read goes through /api/media-url, which checks the
 * caller's token and the database and answers with a short-lived signed URL.
 *
 * The database stores bare object keys ("<uuid>.webm"). Legacy rows may hold a
 * full URL; mediaKeyFromPath() reduces those to the key.
 */

const MAX_KEYS_PER_REQUEST = 60;
// Re-sign this long before a URL dies, so playback never starts on a dead link.
const REFRESH_MARGIN_MS = 120_000;
const RETRY_AFTER_DENIED_MS = 60_000;
const RETRY_AFTER_ERROR_MS = 15_000;

const entries = new Map();   // key -> { url, expiresAt }
const retryAfter = new Map(); // key -> epoch ms
const inflight = new Set();   // keys currently being signed
const subscribers = new Set();

let queued = new Set();
let flushScheduled = false;

export function mediaKeyFromPath(path) {
  if (typeof path !== 'string') return null;
  const trimmed = path.trim();
  if (!trimmed) return null;
  let key = trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      key = decodeURIComponent(new URL(trimmed).pathname);
    } catch {
      return null;
    }
  }
  key = key.replace(/^\/+/, '');
  if (!key || key.length > 256) return null;
  if (key.includes('..') || !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(key)) return null;
  return key;
}

function notify() {
  for (const fn of [...subscribers]) fn();
}

function cached(key) {
  const entry = entries.get(key);
  return entry && entry.expiresAt > Date.now() ? entry : null;
}

function needsSigning(key) {
  if (inflight.has(key)) return false;
  const entry = entries.get(key);
  if (entry && entry.expiresAt - Date.now() > REFRESH_MARGIN_MS) return false;
  const retry = retryAfter.get(key);
  if (retry && retry > Date.now()) return false;
  return true;
}

async function signChunk(chunk) {
  try {
    const res = await authFetch('/api/media-url', { body: { keys: chunk } });
    if (!res.ok) throw new Error(`media-url ${res.status}`);
    const { urls, expiresIn } = await res.json();
    const expiresAt = Date.now() + (Number(expiresIn) || 1800) * 1000;
    for (const key of chunk) {
      if (urls && urls[key]) {
        entries.set(key, { url: urls[key], expiresAt });
        retryAfter.delete(key);
      } else {
        // Not ours to see (or gone). Don't hammer the endpoint for it.
        retryAfter.set(key, Date.now() + RETRY_AFTER_DENIED_MS);
      }
    }
  } catch {
    for (const key of chunk) retryAfter.set(key, Date.now() + RETRY_AFTER_ERROR_MS);
  } finally {
    for (const key of chunk) inflight.delete(key);
  }
}

async function flush() {
  flushScheduled = false;
  const keys = [...queued];
  queued = new Set();
  if (!keys.length) return;

  const chunks = [];
  for (let i = 0; i < keys.length; i += MAX_KEYS_PER_REQUEST) {
    chunks.push(keys.slice(i, i + MAX_KEYS_PER_REQUEST));
  }
  await Promise.all(chunks.map(signChunk));
  notify();
}

function request(keys) {
  let added = false;
  for (const key of keys) {
    if (!needsSigning(key)) continue;
    queued.add(key);
    inflight.add(key);
    added = true;
  }
  if (added && !flushScheduled) {
    flushScheduled = true;
    setTimeout(flush, 0);
  }
}

/** Drop every signed URL — called on sign-out so nothing survives the session. */
export function clearMediaUrlCache() {
  entries.clear();
  retryAfter.clear();
  notify();
}

/**
 * Resolve many media paths at once (one batched request).
 * Returns a lookup function: path -> signed URL, or '' while unresolved.
 */
export function useMediaUrls(paths) {
  const pathList = Array.isArray(paths) ? paths : [paths];
  // Keys never contain a comma (see mediaKeyFromPath), so this string is both
  // the content hash of the list and the list itself.
  const keysCsv = [...new Set(pathList.map(mediaKeyFromPath).filter(Boolean))].join(',');

  const [tick, setTick] = useState(0);

  useEffect(() => {
    const onChange = () => setTick(t => t + 1);
    subscribers.add(onChange);
    return () => { subscribers.delete(onChange); };
  }, []);

  useEffect(() => {
    if (!keysCsv) return undefined;
    const keys = keysCsv.split(',');
    request(keys);

    // Refresh shortly before the earliest URL expires.
    let soonest = Infinity;
    for (const key of keys) {
      const entry = entries.get(key);
      if (entry) soonest = Math.min(soonest, entry.expiresAt);
    }
    if (!Number.isFinite(soonest)) return undefined;
    const delay = Math.max(1000, soonest - Date.now() - REFRESH_MARGIN_MS);
    const timer = setTimeout(() => request(keys), delay);
    return () => clearTimeout(timer);
  }, [keysCsv, tick]);

  return (path) => {
    const key = mediaKeyFromPath(path);
    if (!key) return '';
    const entry = cached(key);
    return entry ? entry.url : '';
  };
}

/** Signed URL for a single media path, or '' while it is being fetched. */
export function useMediaUrl(path) {
  const resolve = useMediaUrls(path ? [path] : []);
  return path ? resolve(path) : '';
}
