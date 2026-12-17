// Feature flags, read from .env (see .env.example) when the server starts. The game server and
// the dev server both use this. A flag is on when its variable is 1 or true; anything else, or no
// .env at all, leaves it off. Variables already set in the environment win over .env.
// Needs Node 21.7 or newer (process.loadEnvFile).
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

// flag name (sent to the client) → the .env variable that turns it on
export const FLAG_VARS = { paperDoll: 'FEATURE_PAPER_DOLL' };

let loaded = false;
function loadEnvOnce() {
  if (loaded) return;
  loaded = true;
  try {
    process.loadEnvFile(join(root, '.env'));
  } catch {
    // no .env (or an old Node): the environment alone decides
  }
}

/** The flags as booleans: { paperDoll: false, ... }. */
export function features() {
  loadEnvOnce();
  const on = (v) => v === '1' || v === 'true';
  return Object.fromEntries(Object.entries(FLAG_VARS).map(([flag, name]) => [flag, on(process.env[name])]));
}
