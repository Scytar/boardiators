// The ping badge in the top right corner: how long a round trip to the game server takes.
//
// Pure helpers (so they can be tested): classify a ping, and describe the connection from
// what the session measured (session.rtt, session.jitter, session.lastPongAt).

/** Quality bands by round-trip time in ms: [upper bound, level, word]. */
const BANDS = [[60, 'good', 'Excellent'], [110, 'ok', 'Good'], [180, 'fair', 'Playable'], [300, 'poor', 'Laggy'], [Infinity, 'bad', 'Very laggy']];
/** No answer from the server for this long counts as a stall. */
export const STALL_MS = 3500;

export function pingQuality(ms) {
  const [, level, word] = BANDS.find(([max]) => ms <= max);
  return { level, word };
}

/**
 * @param {{ rtt: number, jitter: number, lastPongAt: number, local?: boolean }} m
 * @param {number} now   the same clock as lastPongAt
 * @returns {{ text: string, level: string, title: string }}  what the badge shows
 */
export function describeConnection(m, now) {
  if (!m.lastPongAt) return { text: '…', level: 'wait', title: 'Measuring the connection…' };
  if (now - m.lastPongAt > STALL_MS) {
    return { text: 'no reply', level: 'bad', title: `No answer from the server for ${Math.round((now - m.lastPongAt) / 1000)} s: your connection may have dropped.` };
  }
  const ms = Math.round(m.rtt);
  const { level, word } = pingQuality(ms);
  const where = m.local ? 'Offline mode: the server runs in this page.' : 'Round trip to the game server.';
  return {
    text: `${ms} ms`,
    level,
    title: `${word}: ${ms} ms ping, jitter ±${Math.round(m.jitter)} ms. ${where} Hits are judged as you saw them for up to 350 ms of ping.`,
  };
}
