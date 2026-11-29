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
| 👣 **Move** (default) | To any tile up to 2 away (you can step over others). Landing on an enemy hits them and you take their tile. |
| 🛡️ **Shield** | Free action. Raising it faces the way you last moved; tap a neighbouring tile or press a direction to re-aim. Tap the button again to lower it. It blocks **one** hit from that direction, then breaks and can't be raised for your next 2 turns (real-time: 2× the cooldown). While it's up you can only move 1 tile and can't use Horse. |
| 🏹 **Bow** | Pick a direction. The arrow flies across the whole board and hits the first gladiator in its path. Not allowed on your first turn. |
| 🔱 **Spear** | Hit an enemy up to 3 tiles away in a straight or diagonal line. The first piece in a line stops the spear. |
| 🐎 **Horse** | Charge up to 6 tiles in a straight line, jumping over anything. Only the landing tile is hit. Usable every other turn. |
| ❤️ **Heal** | Uses this turn only. You get +1 health (max 3) when your next turn starts; getting hit before then cancels it. Then it recharges, longer each time: 5, 7, 10, 14, 19, … turns (the n-th heal costs 4 + n(n+1)/2). |

"From that direction" means the 8-way direction from the defender toward the attacker. A shield facing ↗ blocks anything coming from up-right, at any distance. Attacking into a shield is allowed, and the target shows a dashed steel ring: the hit does no damage, breaks the shield, and the attacker stays where they were (their turn or cooldown is still spent). An arrow that hits a shield stops there.

All the numbers (ranges, health, size limits, cooldown limits) are in `RULES` at the top of `src/game.js`.

## Lobby settings

The host sets these before the game. Changing any of them resets everyone's Ready.

- **Mode:** *Turn-based* (players take turns in order) or *Real-time* (everyone acts at once, each with their own cooldown).
- **One action every X seconds** (real-time only): 1–30 s, in half-second steps.
- **Arena size:** 8×8 up to 40×40.

If someone joins with a name that's already in the room (ignoring upper/lower case), they automatically become e.g. **Ana (1st impostor)**, then **(2nd impostor)**, and so on.

**Chat:** everyone in the room can chat, in the lobby and during the match. In the lobby the chat sits under the player list. In a match, open it with **💬** (next to ⚙) or the **T** key, and close it with **Esc** or ✕. While it's closed, new messages pop up briefly at the top of the screen, and 💬 shows an unread count. Messages are part of the room state, so late joiners see the last 60. Each message is capped at 200 characters, with a short flood guard.

Each player picks one of **10 colours**. A colour someone already has is locked (it shows their initial) until they switch to another one.

The other players press **I'm ready**. The host can start once everyone is ready, then there's a **3-second countdown** before anyone can act.

### Real-time mode

- Any action except Shield starts your cooldown. The banner fills up and counts down until you can act again.
- You can still pick a skill while recovering. The targets show faded and become clickable when you're ready.
- Shield is free at any time, even while recovering.
- **Heal** gives +1 health when your normal cooldown ends (getting hit cancels it), then recharges for (that many turns + 1) cooldowns, growing the same way. **Horse** recharges for 2 cooldowns, so it can be every other action.
- **Bow** can't be your very first action.
- **Timing is decided by the host's clock.** Each action is stamped by the host, so nobody can speed up their own cooldown. Clients estimate the host's clock with ping/pong (NTP-style) so their countdown matches. A 150 ms grace window absorbs small network delays.

## Bots

In the lobby, the host can press **🤖 Add bot** to fill empty seats. Each bot row has a **Normal / Hard** switch and a ✕ to remove it. Bots are always ready. They're played by the host's browser and go through the same rule checks as everyone else, so they can't cheat. If the host leaves, the room closes as usual.

**How a bot thinks** (`src/bot.js`): it tries every possible plan (optionally raising or lowering its shield, then one action), simulates each with the real rules, and scores the result:
- **Damage first:** a hit or a kill beats anything else.
- **Otherwise get in range:** it moves to a spot where it can hit someone next turn, or closes the distance.
- **Danger:** it checks every enemy's moves, spear, horse and bow shots (shields included) to see who could hit it afterwards.
- **At 1 health:** it flees out of everyone's reach and heals once nobody can reach it.

**Timing:**
- **Turn-based:** about 0.6–1 s after its turn starts.
- **Real-time:** after its cooldown ends, a bot waits a share of the room's cooldown setting, capped at **3 s**. Normal waits 100% and Hard waits 50%. With a 2 s cooldown, a Normal bot acts every ~4 s and a Hard bot every ~3 s. Difficulty only changes reaction time, not how smart the bot is.

## Controls and layout

There's no Move button: moving is what you do unless a skill is selected.

| Input | What it does |
|---|---|
| **Tap/click a tile** | Act on that tile with the selected skill (move by default). |
| **Drag anywhere** (thumbstick) | Aim in one of 8 directions and release to act. A short drag is 1 tile, a long drag is 2 tiles (or the farthest target for Spear/Horse). Turn it off in the ☰ menu under *Drag to act*. |
| **WASD / arrow keys** | Move or aim. Keys pressed within 0.2 s combine, so W+D is a diagonal and W, W moves 2 up. |
| **1–5** | 1 Shield, 2 Bow, 3 Spear, 4 Horse, 5 Heal. Press the same number again to go back to moving. Pressing 1 twice raises and then lowers the shield. |
| **Enter / Space** | Confirm Heal. |
| **Esc** | Cancel a pre-move, close the menu, or deselect the skill. |

**Pre-moves:** taps and key presses made while you can't act (waiting for your turn, recovering, or during the countdown) are queued. The queued tile is outlined in purple and fires the moment you can act, if it's still legal. Esc cancels it.

**0.5 s buffer (real-time and countdown):** releasing the thumbstick or using a 1–5 action in the last 0.5 s before you're ready queues it and fires it as soon as you can act. Any earlier, you get a "Too early" message and nothing happens. In turn-based mode anything you do while waiting is a pre-move.

**Action replays:** every action plays a quick 0.2-second animation with its own sound, in both modes. Moves slide (with footsteps), Horse leaps across (gallop), arrows fly, spears thrust and pull back, and Heal glows. Hits flash the victim away at the moment of impact, and the victim pops back in at their respawn tile. Moves also leave a highlight in the mover's colour on the start and landing tiles (and along a horse's jump line), so you can follow what happened. In turn-based mode the next player waits for the replay (0.2 s) and anything they queue fires right after it; in real-time nobody waits.

**Title art:** the menu shows `src/title.png` (the logo) and `src/gladiators.png` (the sprites). They're centred, scale down to fit narrow and short screens, and use pixelated scaling to keep the pixel art crisp.

**Theme song:** put your track at `src/boardiators.mp3`. It starts with your first click or key press (browsers block autoplay) and plays on every screen. Each loop starts 3 seconds before the end of the file, so the ending rings out over the new beginning. To change the overlap, edit `LOOP_OVERLAP` in `src/music.js`. Without the file, the game just runs silently.

**Dream theme:** put the "ethereal" version at `src/dreamiators.mp3` (same BPM and structure). It plays in sync with the main theme all the time, silent until the game crossfades to it. The fade is equal-power, so the overall loudness stays steady while the two blend. Both tracks loop together on the main theme's timing: the next loop starts 3 s before the end of `boardiators.mp3`, even if `dreamiators.mp3` is a bit longer. Without the dream file, the main theme simply never fades.

| When | Transition |
| --- | --- |
| You take damage | **Hard**: 0.3 s to dream, hold 1 s, 1 s back to main |
| You're eliminated | **Smooth**: 2 s to dream, stays there |
| The match ends | **Smooth**: 2 s to dream, stays there |
| Back to the title or room screen | **Smooth**: 2 s back to main |

All fades use an ease-in-out curve, and a new one starts from wherever the fader currently is. A hard dip is skipped while you're already in the dream theme (eliminated, or match over).

**Screen effects:** when you take damage, red edges flash in over 0.1 s and fade in from the borders, about 10% of the screen's smaller side. They then settle to a glow that shows your health: none at 3, 35% at 2, 70% at 1. When you die, they flash and clear. While you're eliminated, the whole screen gets a 50% grayscale filter. The effects start at the moment the blow lands in the animation, not before.

**Sounds** play for joining a room, players coming and going, the countdown and the start, your turn, each action (turn-based), raising and lowering a shield, hits, blocks, deaths, and victory or defeat.

**Autoplay:** browsers don't let a page play sound until you click, tap or press a key. The game tries to start the music as soon as the page opens. Chrome sometimes allows that on sites you often play media on. Otherwise a **🔇 Sound off — tap to turn on** pill shows next to ⚙ until your first interaction.

**Audio settings (⚙):** the gear button is on every screen (top-right on the menus, next to ☰ in game). It opens a panel with a volume slider and a mute button for **Music** and for **Effects**. They start at 20% the first time and are remembered in this browser, like your name.

- The board always fills the largest square that fits the screen. The action bar sits underneath in portrait and on the right in landscape. Number badges on the skill buttons are hidden on touch screens.
- **☰ button:** opens the menu (room code, players, log, drag-to-act toggle, controls help, invite, leave). Drag it to any corner; it snaps there and remembers your choice.

## Credits

- Gladiator token: "roman helmet" icon from [SVG Repo](https://www.svgrepo.com/), tinted per player.

## Architecture

```
src/
  game.js     Pure rules: reduce(state, action, senderId, now) → { state } | { error }
              (`now` comes from the host's clock, which keeps the rules deterministic)
              + target helpers (moveTargets, spearTargets, …) used by both UI and validation
  fsm.js      Small finite state machine (app screens)
  session.js  Protocol: authoritative host ↔ clients
  net.js      Transport: PeerJS/WebRTC (p2p) or BroadcastChannel (local)
  app.js      App state machine, input → commands (pre-moves, buffer), DOM rendering,
              sounds from state diffs
  controls.js Raw input: keyboard (diagonal window, hotkeys) and drag thumbstick
  sfx.js      Synthesized Web Audio sound effects (no audio files)
  music.js    Theme + dream theme: synced loops and crossfades (Web Audio)
  bot.js      Bot AI (plan simulation + scoring) and the host-side driver
  fx.js       1 s action replays (turn-based), Web Animations API on an overlay
  version.js  Version shown on the title screen (kept in sync with package.json)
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
