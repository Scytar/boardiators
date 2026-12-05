// Where the game server lives.
//
//   • Playing from the server itself (`node server/index.js`, a Docker/Fly/Render
//     deployment serving the game files too): nothing to configure — the page
//     talks to the server it came from.
//   • Page on GitHub Pages, server elsewhere: set GAME_SERVER below to the
//     server's WebSocket address, e.g. 'wss://boardiators.fly.dev/ws'.
//   • To try another server without editing anything: open the page with
//     ?server=wss://host/ws  (remembered in this browser; ?server= clears it).

export const GAME_SERVER = '';

const safe = (fn) => {
  try {
    return fn();
  } catch {
    return null;
  }
};

export function serverUrl(loc = globalThis.location) {
  const q = new URLSearchParams(loc.search).get('server');
  if (q !== null) safe(() => (q ? localStorage.setItem('bd-server', q) : localStorage.removeItem('bd-server')));
  const chosen = q || safe(() => localStorage.getItem('bd-server')) || GAME_SERVER;
  if (chosen) return chosen;
  if (/^https?:$/.test(loc.protocol) && !/\.github\.io$/.test(loc.hostname)) return `${loc.protocol === 'https:' ? 'wss' : 'ws'}://${loc.host}/ws`;
  return ''; // nothing configured (e.g. GitHub Pages without GAME_SERVER)
}
