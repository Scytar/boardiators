// Verifying a "Sign in with Google" ID token — with node:crypto only.
//
// The browser gets a JWT (RS256) from Google Identity Services and sends it to us.
// We accept it only if: the signature checks out against one of Google's public
// keys (https://www.googleapis.com/oauth2/v3/certs, cached), the issuer is
// Google, the audience is OUR client id, it hasn't expired, and the email is verified.

import { createPublicKey, createVerify } from 'node:crypto';

const CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);
const b64 = (s) => Buffer.from(s, 'base64url');

/** JWKS fetcher with a cache (honours Cache-Control max-age, 1 h fallback). */
export function googleCerts({ url = CERTS_URL, fetchImpl = fetch, now = Date.now } = {}) {
  let keys = null;
  let until = 0;
  return async (force = false) => {
    if (keys && now() < until && !force) return keys;
    const res = await fetchImpl(url);
    if (!res.ok) throw new Error(`Google certs: HTTP ${res.status}`);
    const age = Number(/max-age=(\d+)/.exec(res.headers.get('cache-control') ?? '')?.[1]) || 3600;
    keys = (await res.json()).keys ?? [];
    until = now() + age * 1000;
    return keys;
  };
}

/**
 * @returns {Promise<{sub, email, name, picture}>}  throws Error with a user-safe message when invalid
 */
export async function verifyGoogleIdToken(idToken, { clientId, getCerts = googleCerts(), now = Date.now }) {
  if (!clientId) throw new Error('Google sign-in is not configured on this server');
  const parts = typeof idToken === 'string' && idToken.length < 4096 ? idToken.split('.') : [];
  if (parts.length !== 3) throw new Error('Invalid sign-in token');
  let header;
  let claims;
  try {
    header = JSON.parse(b64(parts[0]).toString());
    claims = JSON.parse(b64(parts[1]).toString());
  } catch {
    throw new Error('Invalid sign-in token');
  }
  if (header.alg !== 'RS256') throw new Error('Invalid sign-in token'); // never trust "none" or HS256

  let jwk = (await getCerts()).find((k) => k.kid === header.kid);
  if (!jwk) jwk = (await getCerts(true)).find((k) => k.kid === header.kid); // keys rotate: look again once
  if (!jwk) throw new Error('Invalid sign-in token');
  const ok = createVerify('RSA-SHA256').update(`${parts[0]}.${parts[1]}`).verify(createPublicKey({ key: jwk, format: 'jwk' }), b64(parts[2]));
  if (!ok) throw new Error('Invalid sign-in token');

  const t = now() / 1000;
  if (!ISSUERS.has(claims.iss)) throw new Error('Invalid sign-in token');
  if (claims.aud !== clientId) throw new Error('This sign-in is for a different app');
  if (!(claims.exp > t - 30) || (claims.iat && claims.iat > t + 300)) throw new Error('Sign-in expired, try again');
  if (!claims.sub || !claims.email || claims.email_verified === false) throw new Error('Your Google email is not verified');
  return { sub: String(claims.sub), email: String(claims.email).slice(0, 200), name: String(claims.name ?? claims.email.split('@')[0]).slice(0, 80), picture: typeof claims.picture === 'string' ? claims.picture.slice(0, 500) : null };
}
