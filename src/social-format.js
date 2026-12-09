// Small pure helpers for showing friends: presence labels, "last seen" text, win rate.

export const PRESENCE_LABEL = { online: 'Online', lobby: 'In a lobby', playing: 'Playing', offline: 'Offline' };

/** "5 minutes ago", "yesterday", "3 days ago" … for a timestamp in ms. */
export function ago(ms, now = Date.now()) {
  if (!ms) return 'a long time ago';
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'} ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`;
  const d = Math.round(h / 24);
  if (d === 1) return 'yesterday';
  if (d < 60) return `${d} days ago`;
  const mo = Math.round(d / 30);
  return mo < 24 ? `${mo} months ago` : `${Math.round(mo / 12)} years ago`;
}

/** The line under a friend's name: where they are, or when they were last online. */
export function statusLine(presence, lastSeen, now = Date.now()) {
  return presence === 'offline' ? `Offline · last online ${ago(lastSeen, now)}` : PRESENCE_LABEL[presence] ?? presence;
}

export const winRate = (wins, matches) => (matches ? `${Math.round((wins / matches) * 100)}%` : '—');

export const dateOf = (ms) => (ms ? new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—');
