// Your account on the game server: "Sign in with Google" (Google Identity Services),
// the login token we keep in this browser, and your server-side profile.
//
// Playing as a guest keeps working exactly as before (progress in this browser). Signed in,
// your progress lives in the server's database: XP is awarded by the server at the end of
// each match, and the room takes your level and points from there, not from your browser.
//
//   const account = createAccount();
//   await account.init();            // account.available / .user / .profile
//   account.renderButton(el);        // Google's button; calls account.onChange() after signing in
//   account.token                    // goes in the hello message

import { serverUrl } from './server-config.js';

const KEY = 'bd-token';
const GIS_URL = 'https://accounts.google.com/gsi/client';

const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* private mode */ } },
};

/** http(s) base of the game server, derived from its WebSocket address ('' when there is none). */
export function apiBase(ws = serverUrl()) {
  try {
    const u = new URL(ws);
    return `${u.protocol === 'wss:' ? 'https' : 'http'}://${u.host}`;
  } catch {
    return '';
  }
}

let gisLoading = null;
const loadGis = () => (gisLoading ??= new Promise((resolve, reject) => {
  if (globalThis.google?.accounts?.id) return resolve();
  const s = document.createElement('script');
  s.src = GIS_URL;
  s.async = true;
  s.onload = resolve;
  s.onerror = () => { gisLoading = null; reject(new Error('Could not load Google sign-in')); };
  document.head.append(s);
}));

export function createAccount({ base = apiBase() } = {}) {
  const a = {
    available: false, // the server has Google sign-in configured
    features: {}, // feature flags from the server (.env)
    clientId: '',
    user: null,
    profile: null,
    items: [], // what you own (server-side): [{ id, def, rarity, enchants, up, slot }]
    token: store.get(KEY),
    onChange: () => {},
    onError: () => {},
  };

  async function call(method, path, body) {
    const res = await fetch(base + path, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(a.token ? { Authorization: `Bearer ${a.token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error ?? `HTTP ${res.status}`), { status: res.status });
    return data;
  }

  const keep = (r) => {
    if (r.materials) a.materials = r.materials;
    if ('expedition' in r) a.expedition = r.expedition;
    if (r.power) a.power = r.power;
    if (r.campaign) a.campaign = r.campaign;
    if (r.now) a.skew = r.now - Date.now(); // server clock − mine: timers use the server's
  };
  const setSession = (token, user, profile, items = [], extra = {}) => {
    a.token = token;
    a.user = user;
    a.profile = profile;
    a.items = items;
    a.materials = {};
    a.expedition = null;
    a.campaign = {};
    keep(extra);
    store.set(KEY, token);
  };

  /** Asks the server whether sign-in exists and, if we have a token, who we are. Never throws. */
  a.init = async () => {
    if (!base) return a;
    try {
      const cfg = await call('GET', '/api/config');
      a.available = cfg.accounts;
      a.features = cfg.features ?? {};
      a.clientId = cfg.googleClientId;
    } catch {
      return a; // no server reachable: guest
    }
    if (a.token) {
      try {
        const me = await call('GET', '/api/me');
        setSession(a.token, me.user, me.profile, me.items, me);
      } catch (e) {
        if (e.status === 401) setSession(null, null, null); // expired or revoked
      }
    }
    return a;
  };

  a.signInWithCredential = async (credential) => {
    const r = await call('POST', '/auth/google', { credential });
    setSession(r.token, r.user, r.profile, r.items, r);
    a.onChange();
    return r;
  };

  /** Creates an account with a username and password (and signs in). */
  a.signUp = async (username, password) => {
    const r = await call('POST', '/auth/signup', { username, password });
    setSession(r.token, r.user, r.profile, r.items, r);
    a.onChange();
    return r;
  };
  a.logIn = async (username, password) => {
    const r = await call('POST', '/auth/login', { username, password });
    setSession(r.token, r.user, r.profile, r.items, r);
    a.onChange();
    return r;
  };
  /** Attaches a Google account to the signed-in character. */
  a.linkWithCredential = async (credential) => {
    const r = await call('POST', '/api/link/google', { credential });
    a.user = r.user;
    a.onChange();
    return r;
  };
  /** Draws Google's button into `el` to link a Google account to the signed-in character. */
  a.renderLinkButton = async (el) => {
    if (!a.clientId || !a.user || a.user.google) return;
    try {
      await loadGis();
      google.accounts.id.initialize({
        client_id: a.clientId,
        callback: ({ credential }) => a.linkWithCredential(credential).catch((e) => a.onError(e.message)),
      });
      google.accounts.id.renderButton(el, { theme: 'outline', size: 'medium', text: 'continue_with', shape: 'pill' });
    } catch (e) {
      a.onError(e.message);
    }
  };

  /** Draws Google's own button into `el`. */
  a.renderButton = async (el) => {
    if (!a.clientId || a.user) return;
    try {
      await loadGis();
      google.accounts.id.initialize({
        client_id: a.clientId,
        callback: ({ credential }) => a.signInWithCredential(credential).catch((e) => a.onError(e.message)),
      });
      google.accounts.id.renderButton(el, { theme: 'filled_black', size: 'large', text: 'signin_with', shape: 'pill' });
    } catch (e) {
      a.onError(e.message);
    }
  };

  a.signOut = async () => {
    try { await call('POST', '/auth/logout', {}); } catch { /* offline: forget it locally anyway */ }
    globalThis.google?.accounts?.id?.disableAutoSelect?.();
    setSession(null, null, null);
    a.onChange();
  };

  /** Saves how you spent your points (the server checks them against your XP). Returns the server's profile. */
  a.saveProfile = async ({ points, equipment }) => {
    const r = await call('PUT', '/api/profile', { points, equipment });
    a.profile = r.profile;
    return r.profile;
  };

  // Everything with gold or items is decided by the server; these just ask and keep its answer.
  const act = async (path, body) => {
    const r = await call('POST', path, body);
    a.profile = r.profile;
    a.items = r.items;
    keep(r);
    return r;
  };
  /** The server's time now, for countdowns. */
  a.serverNow = () => Date.now() + (a.skew ?? 0);
  a.craft = (def) => act('/api/craft', { def });
  a.enchant = (itemId, enchant) => act('/api/enchant', { itemId, enchant });
  a.startExpedition = (id, hours) => act('/api/expedition/start', { id, hours });
  a.claimExpedition = () => act('/api/expedition/claim', {});
  a.abandonExpedition = () => act('/api/expedition/abandon', {});
  a.equip = (itemId, slot) => act('/api/equip', { itemId, slot });
  a.unequip = (slot) => act('/api/equip', { itemId: null, slot });
  a.buy = (def) => act('/api/buy', { def });
  a.upgrade = (itemId) => act('/api/upgrade', { itemId });
  a.refine = (itemId, fodder) => act('/api/refine', { itemId, fodder });
  a.sell = (itemId) => act('/api/sell', { itemId });
  a.sellMany = (itemIds) => act('/api/sell', { itemIds });

  a.deleteAccount = async () => {
    await call('DELETE', '/api/me');
    setSession(null, null, null);
    a.onChange();
  };

  return a;
}
