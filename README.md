# Boardiators

*Board + gladiators.* A turn-based, peer-to-peer arena game for the browser, with up to 4 players on a 20×20 board. There is no backend and no build step.

## Run it

```bash
npm run dev:https     # https://localhost:8443  (or: node dev-server.mjs --https)
npm run dev           # http://localhost:8080   (plain HTTP still works)
npm test              # rules tests
```

- **Offline / dev:** open `https://localhost:8443/?local` in up to 4 tabs of the same browser. No internet needed.
- **Internet play:** *Create room*, then share the code or the invite link.

### HTTPS

On first run with `--https`, the dev server creates a **self-signed certificate** in `certs/` using OpenSSL. Git for Windows already includes OpenSSL.

- Your browser will show a "connection is not private" warning once. Click **Advanced → Proceed**.
- The certificate covers `localhost`, `127.0.0.1` and your LAN IPs, so phones and other PCs on your Wi-Fi can use the `https://192.168.x.x:8443` address it prints. If your IP changes, delete `certs/` and restart.

**No warning at all (trusted cert):** install [mkcert](https://github.com/FiloSottile/mkcert) (`winget install FiloSottile.mkcert`), then:

```bash
mkcert -install
mkcert -key-file certs/key.pem -cert-file certs/cert.pem localhost 127.0.0.1 192.168.0.15
```

The server uses whatever is in `certs/`. Other devices will still warn unless you install mkcert's root CA on them too.

**For real deployment:** GitHub Pages, Netlify and Cloudflare Pages all give you HTTPS automatically with a trusted certificate. That is the recommended way to share the game. `certs/` is git-ignored and the dev server refuses to serve it.

## Rules

Each player starts in a corner with **3 health**, and everyone can see everyone's health. On your turn you do **one** of: move, Bow, Spear, Horse or Heal. Raising, lowering or re-aiming the **Shield** is free and doesn't use up your turn.

Hitting someone deals 1 damage, and they **respawn on the empty tile farthest from all other players**. At 0 health they're out. The last gladiator standing wins.

| Action | What it does |
|---|---|
| 👣 **Move** | To any tile up to 2 away (you can step over others). Landing on an enemy hits them and you take their tile. |
| 🛡️ **Shield** | Face one of 8 directions. Attacks from that direction can't hurt you. While it's up you can only move 1 tile and can't use Horse. Free action. |
| 🏹 **Bow** | Pick a direction. The arrow flies across the whole board and hits the first gladiator in its path. Not allowed on your first turn. |
| 🔱 **Spear** | Hit an enemy up to 3 tiles away in a straight or diagonal line. The first piece in a line stops the spear. |
| 🐎 **Horse** | Charge up to 6 tiles in a straight line, jumping over anything. Only the landing tile is hit. |
| ❤️ **Heal** | Uses this turn and your next one, then gives +1 health (max 3). Getting hit cancels it. |

"From that direction" means the 8-way direction from the defender toward the attacker. A shield facing ↗ blocks anything coming from up-right, at any distance. You can't move or charge onto an enemy whose shield faces you, and an arrow that hits a shield is stopped.

All the numbers (board size, ranges, health) are in `RULES` at the top of `src/game.js`.

## Architecture

```
src/
  game.js     Pure rules: reduce(state, action, senderId) → { state } | { error }
              + target helpers (moveTargets, spearTargets, …) used by both UI and validation
  fsm.js      Small finite state machine (app screens)
  session.js  Protocol: authoritative host ↔ clients
  net.js      Transport: PeerJS/WebRTC (p2p) or BroadcastChannel (local)
  app.js      App state machine + skill selection + DOM rendering
```

**App flow:** `menu → connecting → lobby → game → (lobby | menu | error)`
**Game phase:** `lobby → playing → over → lobby`

**Networking:** the room creator's browser is the server. Clients send *intents* such as `{type:'spear', to:[8,8]}`. The host validates them with `reduce()` and broadcasts the new state. The UI highlights tiles using the same target functions the host uses to validate, so it can never offer a move the host would reject.

### Known limitations

- The room ends when the host leaves. Host migration is possible later, since every client already has the full state.
- The host could cheat. That's fine among friends.
- About 10–20% of connections on strict networks need a TURN relay (`config.iceServers` in PeerJS).
- The free public PeerJS server is fine for prototyping. Run your own (`npx peerjs --port 9000`) for production.

## Turn-based now, real-time later

Keep `reduce()` pure and deterministic, with no `Math.random()` or `Date.now()` inside. That keeps every option open: simultaneous turns ("WeGo"), a fixed-tick real-time loop that broadcasts snapshots, or Doom-style lockstep.
