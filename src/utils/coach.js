import { useEffect, useState } from 'react';
import { authFetch } from './authFetch';

/**
 * The coach as the client sees him (v25): name + profile picture key from
 * /api/coach-profile. Loaded once per app start and kept in sessionStorage,
 * so the chat header and the start page don't ask again on every visit.
 * Without a picture (or offline) the Avatar falls back to the initial.
 */

const STORE_KEY = 'remember_coach_profile';
const FALLBACK = { name: 'Oliver', avatar: null };
let pending = null;

function stored() {
  try {
    const raw = sessionStorage.getItem(STORE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function loadCoachProfile() {
  if (!pending) {
    pending = authFetch('/api/coach-profile', { method: 'GET' })
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        const profile = { name: data?.name || FALLBACK.name, avatar: data?.avatar || null };
        try { sessionStorage.setItem(STORE_KEY, JSON.stringify(profile)); } catch { /* private mode */ }
        return profile;
      })
      .catch(() => { pending = null; return stored() || FALLBACK; });
  }
  return pending;
}

export function useCoachProfile() {
  const [profile, setProfile] = useState(() => stored() || FALLBACK);
  useEffect(() => {
    let alive = true;
    loadCoachProfile().then(p => { if (alive) setProfile(p); });
    return () => { alive = false; };
  }, []);
  return profile;
}
