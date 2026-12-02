# Boardiators

*Board + gladiators.* A peer-to-peer 2D arena fighter for the browser: up to 4 gladiators, side view, platforms, last one standing wins. There is no backend and no build step.

> v0.13 turned the original turn-based board game into a real-time side-scrolling platformer brawler (think Hollow Knight / Grand Chase PvP). v0.14 added the gladiator sprites, v0.16 the Colosseum map, and v0.17 Holy Mountains, with slopes and pits.

## Run it

```bash
npm run dev:https     # https://localhost:8443  (or: node dev-server.mjs --https)
npm run dev           # http://localhost:8080   (plain HTTP still works)
npm test              # rules, physics and bot tests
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

## How a match works

- The host picks the **arena** in the lobby:
  - **Colosseum:** a stone archway walled in by its two pillars, a sand floor, and three one-way platforms. The two low ones are on the left and right; the high one in the middle is out of jump reach from the floor, so you climb to it from a low one.
  - **Ruined Colosseum:** the Colosseum twice as wide (2560 × 720, same height and floor) and long abandoned: no crowd, cracked stone everywhere, arches collapsed, pieces of the walls missing, rubble, weeds, sun shafts and drifting dust. Two rubble mounds on the floor are walkable (gentle slopes), two fallen slabs lean against the wall, and the ledges are broken. Because it doesn't fit on screen, it uses the **follow camera**: it glides after your fighter, looks a little ahead of where you're running, stays inside the arena, and zooms so that 1× shows what the old Colosseum showed (a bit closer by default). Zoom, smoothing and look-ahead are in the 🛠 editor under *Camera (big maps)*.
  - **Holy Mountains:** three cliffs with two bottomless pits between them, and three one-way ledges on top of the pale rocks. Cliffs are solid. You can walk up and down their slopes, but anything steeper than 45° is a wall you slide down. **Falling into a pit costs 2 health.** After 3 s you come back on the safe ground farthest from everyone else, invulnerable for 1 s.
- On any platform you can jump up through it, stand on it, and drop down from it (**S** / **↓**).
- Maps are data in `src/arena/maps.js`: solid `ground` polylines, one-way `platforms`, `pitY`, side walls and spawn spots. The physics read them in `src/arena/sim.js`. The art is in `src/arena/colosseum.js` and `src/arena/mountains.js`, painted once into an offscreen canvas; the torches and clouds animate live.
- Each fighter has **5 health** by default (the host can set 1–10 in the lobby). A sword hit takes 1, knocks you back, stuns you briefly (**hit-recovery**), and then you blink for a moment of mercy during which you can't be hit again.
- **Pace:** the whole game runs at ⅔ speed (`TIME_SCALE` in `src/arena/sim.js`): movement, gravity, dashes, swings, stuns and animations are all 1.5× slower in real time. Jump heights and dash distances are unchanged.
- At 0 health you're eliminated and watch the rest of the fight. The last gladiator standing wins.
- A 3-second countdown runs before anyone can move.

## Controls

| | Keyboard | Touch |
|---|---|---|
| Walk | **A / D** or **← / →** | Thumbstick left/right |
| Dash | Double tap **A/D** or **←/→** (also **L** / **Shift**) | Double flick the stick sideways, or **Dash** |
| Jump | **W**, **↑** or **Space** (hold for a higher jump) | Flick the stick up, or **Jump** (hold for higher) |
| Drop through the platform | **S** / **↓** | Flick the stick down |
| Attack | **J** | **Attack** |
| Taunt | **K** | **Taunt** |
| Chat | **Enter** or **T** opens it. **Enter** sends; **Enter** on an empty message (or **Esc**) closes it. | 💬 |

- **Dash** works on the ground and once per jump in the air (**jump-dash**); landing gives the air dash back. It has a short cooldown.
- **Attack** depends on what you're doing:
  - **On the ground:** a **3-hit combo**. Press attack for a horizontal sweep, and press again during the swing (the input buffer remembers a press for a moment, so you don't have to be exact) for a second horizontal sweep back the other way. A third press gives a very short anticipation (the sword goes up) and then a sweep from top to bottom. Each swing leaves a trail in your colour, like the jump and dash attacks. You can turn between swings. Hits 1 and 2 only make the victim flinch on the spot (a short stagger, no launch and no mercy time) so the next swing can connect; the finisher knocks them back as a normal hit. Each hit deals 1. Pressing attack also charges MP as always.
  - **In the air (jump attack):** an overhead swing from top to bottom. Its hitbox is wide, from above your head to below your feet.
  - **During a dash (dash attack, on the ground or in the air):** a huge swing from bottom to top that keeps the dash's momentum. Then comes a long recovery (0.8 s in all) you can't cancel, so a miss leaves you open.

  You can't turn around mid-swing. An attack pressed during another swing fires right after it. Timings and hitboxes are `ATTACKS` / `PHYS` in `src/arena/sim.js`.
- **MP and the specials:** a dark blue **MP bar** under the arena, visible only to you. It starts at 10% and refills 2% per second, added in steps every 0.5 s. It is split into 3 sections.
  - **Every press of Attack charges**, from the press and in any state. The press also swings at once whenever the fighter can, exactly as without MP; holding on afterwards keeps charging. Being hit stops it (let go to charge again). The bar fills light blue from its left end, one section every 0.6 s, up to the MP you have. Walking, jumping, dashing, swinging or taunting don't interrupt it. You move at full speed while charging, and only you can tell you're charging: you get a blue glow at your feet, and other players see nothing.
  - **Release** on the ground, not stunned or knocked down and not in the middle of another skill (otherwise the charge fizzles for free): the number of sections charged picks the skill, and it costs **exactly** that many sections, never more. Releasing in the air, or with less than one section, costs nothing. Holding left or right as you release picks the side the skill goes.
  - **Channel buffer:** a section counts once it's **95%** charged (`MP.buffer`). So 32 MP is enough for the 1-section skill, and 99 MP for the full bar; the cast then takes what you have.
  - **1 section — the spin:** you stand still and spin your sword twice across both sides, for 1 damage. You can't be hit during the spin.
  - **2 sections — the sweep strike:**
    1. You're untargetable from the start. You crouch and sweep your leg along the ground in front of you. Anyone it catches is **knocked down**: they lie on the ground with no control for 1 s (1.5 s real) and take no damage.
    2. A small jump forward, raising the sword point down.
    3. At the top of the jump, the **time freeze** hits (below), and you hang there.
    4. You drop like a stone and drive the sword into the ground. Anyone it catches takes **2 damage** and stays pinned a little longer.
    5. Pulling the sword out takes 0.5 s, and **you can be hit again** from the moment it's in the ground.
  - **Time freeze:** the moment the spin starts (or at the top of the sweep strike's jump), time stops around the caster. Everyone within **200 px** (the caster included) freezes for **1.2 s**, everyone within **400 px** for **0.5 s**; then the move carries on. Frozen fighters turn grey and stop completely: no moving, no swinging, no MP regen. The range itself is invisible: there's just a flash at the caster, so nobody can see exactly where the edge is. It's a dramatic pause before the hit, and the people at the edge get a head start to escape or close in. Being hit breaks a freeze. Numbers are `FREEZE` in `src/arena/sim.js`; distances are measured between body centres, and the durations are in real seconds.
  - **Hit while charging with at least one full section:** the charged MP is lost, you're knocked back further and stunned longer (heavy hit-recovery), then get a longer stretch of mercy invulnerability. Let go of Attack before you can charge again.
- **Taunt** is a 1-second show-off you can't cancel, so it's a real risk.
- Small touches that make it feel good: **coyote time** (you can still jump just after walking off an edge), a **jump buffer** (a jump pressed just before landing still happens) and variable jump height.
- **Touch controls** turn on automatically on touch screens. The thumbstick appears wherever you put your thumb on the left side, and the buttons sit bottom-right. You can toggle them in the ☰ menu.
- **☰ button:** room code, players, log, touch toggle, controls help, invite, leave. Drag it to any corner.

## Fighter states

Every fighter runs its own state machine (`STATES` in `src/arena/sim.js`), and each state has its own animation (see Sprites below):

```
idle ⇄ walking ──jump──▶ jumping ──dash──▶ jump-dashing ──▶ jumping
  │        │                │                                 
  │        └──double tap──▶ dashing ──(ends)──▶ idle / walking / jumping
  ├──attack──▶ attacking ─(press)─▶ attacking-2 ─(press)─▶ attacking-3 ──(each ends)──▶ idle / walking / jumping
  │   jumping ──attack──▶ jump-attacking · dashing / jump-dashing ──attack──▶ dash-attacking
  ├──hold attack, release with 1 MP section (grounded)──▶ special ──(ends)──▶ idle
  ├──hold attack, release with 2 sections──▶ sweeping ─▶ leaping ─▶ plunging ─▶ stuck ─▶ idle
  ├──hold attack, release with 3 sections──▶ summoning ──(ends)──▶ idle   (+ the chariot, on its own)
  │                       (swept: any state ──▶ knocked-down ──(ends)──▶ idle)
  ├──taunt───▶ taunting  ──(ends)──▶ idle
  └── any state ──(hit)──▶ hit-recovery ──(ends)──▶ idle / jumping
```

Each state has an `enter` and an `update(f, input, dt)` that returns the next state. All movement and combat numbers (speeds, jump height, dash length, swing timing, knockback…) live in `PHYS` in the same file.

**Chat:** up to 50 characters per message. During a match, each message also pops up in a speech balloon above the sender for a few seconds (longer messages stay longer).

## Sprites

Fighters are drawn from `assets/sprites/gladiator.png`. The sheet has one row per animation, and each frame is **128×96 px**. The feet sit at the bottom centre (64, 95) and the art faces right; the game mirrors it for left. In game every sprite pixel is drawn 1.4 world px wide (`SCALE` in `src/arena/sprites.js`), so the gladiator stands about as tall as the 48×84 hitbox.

| Row | Animation | Frames |
|---|---|---|
| 0 | idle | 4 |
| 1 | walking | 8 |
| 2 | dashing | 3 |
| 3 | jump-up (rising) | 2 |
| 4 | jump-fall | 2 |
| 5 | jump-dashing | 3 |
| 6 | attacking (combo 1): sword behind, horizontal sweep to the front (frames 2–3 hit), recover | 6 |
| 7 | taunting | 6 |
| 8 | jump-attacking: wind-up, overhead, down (frames 2–3 hit), follow-through | 5 |
| 9 | dash-attacking: low wind-up, rising swing (frames 1–3 hit), long recovery | 6 |
| 10 | hit-recovery (also the heavy one, held longer) | 3 |
| 11 | special: one full sword spin, played twice | 8 |
| 12 | sweeping: crouch, leg sweep (frames 1–3 knock down), gather | 5 |
| 13 | leaping: rising, sword raised | 3 |
| 14 | plunging: point down at the top (held through the freeze), the dive | 2 |
| 15 | stuck: sword in the ground, pulling it out | 4 |
| 16 | knocked-down: falling back, lying (held), pushing up, on one knee | 5 |
| 17 | attacking-2 (combo 2): backhand sweep, front to behind (frames 2–3 hit) | 6 |
| 18 | attacking-3 (combo finisher): anticipation (frames 0–1), top-to-bottom sweep (frames 2–3 hit), recover | 6 |

The summoning pose reuses the taunt's raised-sword frames (row 7). The golden chariot has its own sheet, `assets/sprites/chariot.png` (8 gallop frames, 204×126 each, already gold-toned from the reference art). `drawChariot` in `src/arena/render.js` makes it ethereal: it's translucent with a golden halo, a pulsing additive shine with a sweeping highlight, sparkles, and four delayed ghost copies (each a little later in time, so further back and in an older gallop pose). If the sheet can't load, a drawn version is used. Projectiles ignore the time freeze.

Frame timings live in `ANIMS` in `src/arena/sprites.js`.

`gladiator-tint.png` has the same layout. Wherever it isn't transparent (the helmet plume), the art is recoloured with the player's colour, and the mask's brightness gives the shading. To replace the art, keep the same grid, or edit `ANIMS` to match yours. If the sheet fails to load, fighters fall back to coloured boxes with their state written on them.

## Lobby

- **Arena:** Colosseum, Ruined Colosseum or Holy Mountains. Only the host can change it.
- **Health:** 1–10 per fighter (default 5). Only the host can change it, and changing it resets everyone's Ready.
- **Colours:** pick one of 10. Each colour belongs to one player at a time.
- **Bots:** the host can add bots (🤖 Add bot). They're always ready. Tap **Normal/Hard** to switch difficulty and ✕ to remove one.

## Stats and damage

Every fighter has stats (`src/arena/stats.js`), stored per player in the room state and fixed when a match starts. Today everyone gets the same base stats; character progression will add per-player bonuses on top (`p.bonus`).

| Stat | Base | Meaning |
|---|---|---|
| attack | 100 | the character's attack number |
| defense | 0 | the victim's defense number |
| health | 50 HP | the lobby's health setting × 10 HP (one heart = 10 HP) |
| healthRegen | 0 HP/s | health regained per second (the host ticks it once a second; fractions add up) |
| mpRegen | 2 MP/s | MP bar regained per second |
| critChance | 5 % | chance a hit is critical |
| critMult | 150 % | damage of a critical hit |

**Damage = attack_ratio × attack × 1 / (100 + defense)**, in hearts (× 10 for HP), rounded, at least 1 HP. The *attack_ratio* is each move's own percentage of the damage (`RATIO` in `sim.js`, editable per move in 🛠): ground attack hits 1, 2 and the finisher 100%, jump attack 100%, dash attack 100%, each spin hit 100%, the sweep strike's plunge 200%, the golden chariot 300%. At base stats a swing is 100% × 100 / 100 = 1 heart = 10 HP, exactly as before. **A critical hit deals 150% of the damage** (`critMult`, tunable). Because defense sits in the denominator it has diminishing returns (100 absorbs half, 300 three quarters, and it never reaches 100%), so stacking it is not worth it: attack, crit, health and regeneration compete with it. Pits ignore defense (2 hearts = 20 HP).

The host's referee works the damage out (`match.js`) and sends it with the hit; the reducer only applies it (`hit` action: `dmg` in HP, `crit`; the sim only reports each hit's `ratio`). A floating number shows each hit (gold and bigger for a crit), the hearts round up (27 HP shows 3 hearts, and hovering a chip shows the exact HP). Every stat is in the 🛠 editor under *Stats (every fighter)*.

## Character sheet and progression

The **📜 Character** button (main menu and lobby; it shows how many points you have to spend) opens your character sheet: your level and XP, the six attributes with **+ / −** buttons, what that means in a fight ("a swing deals 11 HP, 17 on a crit"), and eight empty equipment slots waiting for items: **head, body, arms** (wearables), **hands** (weapons and shields), **legs, feet** and **two accessories**. The slot list is `EQUIPMENT_SLOTS` in `src/arena/progression.js`; the profile already keeps an `equipment` map (slot → item id) for when items arrive.

- **XP:** 1 per HP of damage you deal, 30 per kill, 20 for finishing a match, 60 for winning. Level 2 needs 100 XP and each next level 50 more (max level 30). Each level gives **3 attribute points**, up to 25 per attribute.
- **What a point buys:** attack +5, defense +5, health +5 HP, health regen +0.1 HP/s, MP regen +0.2 MP/s, critical chance +1%. Points can be taken back for free (Reset points).
- **Where it lives:** your profile (XP and spent points) is saved in this browser (`localStorage`, `src/arena/progression.js`). In the lobby it is sent to the room as a `loadout` action, and the room re-checks it (known attributes, per-attribute cap, total within what the claimed level gives) and stores the stat bonuses on your player. Matches use them from the next start, on top of the base stats (and the debug tuning). The lobby shows each player's level.
- **Not trusted yet:** the level is claimed by each browser, so a modified client could claim more. That is fine for friends; real protection would need a server.
- Bots have no sheet and fight with the base stats.

## Bot attributes

In the lobby the host has a **📊** button on every bot. It opens a modal with the bot's final stats (attack, defense, health in HP, health regen, MP regen, critical chance and damage); changed fields are highlighted, and **Defaults** puts them back. The room stores them as bonuses over the base stats (the `botStats` action, host and lobby only, values clamped), so they combine with the debug tuning.

They are **saved in the host's browser** (`bd-bots` in `localStorage`, by bot slot: `bot-1`, `bot-2`, ...). Every room the host creates from then on, a bot added to that slot comes with the saved attributes, match after match, until the host sets them back to the defaults. A bot with a 📊 button highlighted in gold has custom attributes.

## Death animation

When a fighter is eliminated (not when they fall into a pit, that has its own message) their body plays a short death built from the existing sprites, drawn behind the living (`renderer.death` in `src/arena/render.js`): the killing blow launches it away from the attacker; it tumbles through the knocked-down frames, bounces once and lands in a puff of dust with a ring of the fighter's colour; it lies there for 1.3 s, then goes grey and dissolves upward into wisps in the player's colour. It is purely visual and every player sees it. The sim has already removed the fighter, so it never blocks anyone.

## Debug mode

The host can tune every gameplay number at run time. The host always has a 🛠 button (in the room and during a match) that opens the editor. Only the host sees it.

- 🛠 opens an editor with every value, grouped: pace, movement, dash, each attack, getting hit, pits, MP, the spin, the sweep strike, the time freeze, the camera and bot reaction times. Changed values are highlighted, and each one has a ↺ to restore its default. **Reset all** goes back to the normal game.
- **Apply to next match** stores the values in the room. A match that is already running keeps its values; from the next match on, every browser in the room uses the new ones.
- **Everyone is warned.** In the lobby, all players see a notice that the next match uses custom values. During such a match, a striped **DEBUG MODE** banner sits at the bottom of the arena. The room log also records each change.
- Units: "game s" are slowed by the game speed (real seconds = game s ÷ speed), "real s" are not. Animations stretch to match tuned move durations.
- The list lives in `src/arena/tuning.js` (`ROWS`: label, unit, limits). The host's reducer validates and clamps everything (`tuning` action in `src/game.js`). Adding a new tunable is one line there.

## Bots

Bots run in the host's browser and play through exactly the same physics as everyone else: they produce the same input a keyboard would (`src/arena/bot.js`). They dash attack from medium range now and then, and their swings in the air are jump attacks. They go after the nearest gladiator: they climb platform to platform, drop down, jump walls and leap over pits to reach them (they check the ground ahead every frame and never dash towards a pit), swing when in reach, charge a skill and release it the moment it's ready: the spin or the sweep strike when close, the chariot at anyone on the same level (more often on Hard), dash in from far away, and now and then taunt from a safe distance. A bot re-decides every ~0.3 s on **Normal** and every ~0.14 s on **Hard**, which also dodges incoming swings by jumping or dashing away.

## Audio and screen effects

**Title art:** the menu shows `src/title.png` (the logo) and `src/gladiators.png` (the sprites). They're centred, scale down to fit narrow and short screens, and use pixelated scaling to keep the pixel art crisp.

**Theme song:** put your track at `src/boardiators.mp3`. It starts with your first click or key press (browsers block autoplay) and plays on every screen. Each loop starts 3 seconds before the end of the file, so the ending rings out over the new beginning. To change the overlap, edit `LOOP_OVERLAP` in `src/music.js`. Without the file, the game just runs silently.

**Dream theme:** put the "ethereal" version at `src/dreamiators.mp3` (same BPM and structure). It plays in sync with the main theme all the time, silent until the game crossfades to it. The fade is equal-power, so the overall loudness stays steady while the two blend. Both tracks loop together on the main theme's timing: the next loop starts 3 s before the end of `boardiators.mp3`, even if `dreamiators.mp3` is a bit longer. Without the dream file, the main theme simply never fades.

| When | Transition |
| --- | --- |
| You take damage, health left > 45% | **Hard**: 0.3 s to dream, hold 1 s, 1 s back to main |
| You take damage, health left ≤ 45% | **Hard**, but holds 3 s |
| You take damage, health left ≤ 20% | **Hard** in, then stays in the dream theme while you're that low |
| You're eliminated | **Smooth**: 2 s to dream, stays there |
| The match ends | **Smooth**: 2 s to dream, stays there |
| Back to the title or room screen | **Smooth**: 2 s back to main |

All fades use an ease-in-out curve, and a new one starts from wherever the fader currently is. A hard dip is skipped while you're already in the dream theme (eliminated, or match over).

**Screen effects:** these cover only the arena itself, not the rest of the browser window. When you take damage, red edges flash in over 0.1 s, then settle to a glow based on the share of health you have left:

| Health left | Red edges | Hit sound |
| --- | --- | --- |
| > 70% | none | normal |
| ≤ 70% | 30% | a bit heavier |
| ≤ 45% | 60% | heavier, with a low thump |
| ≤ 20% | pulsing between 80% and 100% | heaviest, with a heartbeat |

When you die the edges flash and clear, and the arena turns 50% grey while you're eliminated. The tiers are `HURT_TIERS` in `src/app.js`.

**Sounds** play for joining a room, players coming and going, the countdown and the start, jumping, dashing, swinging, taunting, hits, deaths, and victory or defeat. They're all synthesized, so there are no sound files.

**Autoplay:** browsers don't let a page play sound until you click, tap or press a key. The game tries to start the music as soon as the page opens. Chrome sometimes allows that on sites you often play media on. Otherwise a **🔇 Sound off — tap to turn on** pill shows next to ⚙ until your first interaction.

**Audio settings (⚙):** the gear button is on every screen (top-right on the menus, next to ☰ in game). It opens a panel with a volume slider and a mute button for **Music** and for **Effects**. They start at 20% the first time and are remembered in this browser, like your name.

## Releasing a new version

Change the version in **three places**: `package.json`, `src/version.js`, and every `?v=` in `index.html`. That last one is the import map plus the stylesheet link, so a find-and-replace of the old number works. `npm test` fails if they don't match, or if a file in `src/` is missing from the import map.

Why: browsers (Brave especially) and GitHub Pages cache files for a while. Without the `?v=` the browser could load the new page with some old scripts, and the game crashes. Players on different versions also can't join each other: the joining player gets a "reload the page" message instead of a broken room.

## Architecture

```
src/
  game.js         Room & match rules: reduce(state, action, senderId, now) → { state } | { error }
                  players, colours, bots, chat, health, 'hit', eliminations, winner
  arena/
    sim.js        Pure physics + every fighter's state machine, hitboxes, findHits()
    match.js      One match: runs the sim at 60 Hz, syncs fighters, the host referees hits
    input.js      Keyboard (double tap = dash) and touch (thumbstick + buttons) → input per step
    render.js     Canvas renderer + Camera (each player has their own point of view)
    bot.js        Bot brain: outputs the same input a player would
  fsm.js          Small finite state machine (app screens)
  session.js      Protocol: authoritative host ↔ clients (+ the fast arena stream)
  net.js          Transport: PeerJS/WebRTC (p2p) or BroadcastChannel (local)
  net-config.js   STUN/TURN servers for internet play
  app.js          App state machine, lobby, game loop, HUD, chat, sounds, screen effects
  sfx.js          Synthesized Web Audio sound effects
  music.js        Theme + dream theme: synced loops and crossfades
  version.js      Version shown on the title screen (kept in sync with package.json)
```

**App flow:** `menu → connecting → lobby → game → (lobby | menu | error)`
**Game phase:** `lobby → playing → over → lobby`

**Networking**, two layers:

1. **The game state** (players, health, chat, winner) is reliable and host-authoritative, as before. Clients send intents, the host runs `reduce()`, and everyone gets the new state.
2. **The arena** is a fast stream. Every browser simulates *its own* fighter from its own input, so movement feels instant whatever the ping. The host also simulates the bots. Clients send their fighter to the host 30 times a second, and the host relays everyone's fighters 30 times a second. Other fighters are drawn 100 ms in the past, smoothly interpolated between snapshots.

The host is the referee: it checks every active sword swing against every body. A swing that connects becomes a `hit` action on the game state, which takes the health and decides eliminations. When that state arrives, the victim's own browser applies the knockback.

**Camera / point of view:** each browser draws the world through its own `Camera` (`src/arena/render.js`). Today the whole room fits on screen (`'fit'`). For bigger, scrolling maps, set the mode to `'follow'` and it tracks your fighter, clamped to the world's edges.

### Known limitations

- The room ends when the host leaves.
- Players are trusted with their own movement (a modified client could teleport). That's fine among friends. The host still decides every hit and all health.
- Hits are judged where the host sees the fighters, so with a high ping a swing that looked close may miss (or the other way round).
- Browsers slow down background tabs. If the **host's** tab is in the background, the game runs choppily for everyone.
- **Playing across different networks:** two browsers first try to connect directly (STUN). Many home routers, mobile networks and offices block that, so the game falls back to a free **TURN relay**, the [Open Relay Project](https://metered.ca/tools/openrelay/) (20 GB/month shared by everyone using it). If joining still says it can't connect, make a free Metered account and paste your credentials URL into `TURN_CREDENTIALS_URL` in `src/net-config.js`. The browser console (`[net] …` lines) shows how the connection is going.
- **Brave:** with *Fingerprinting protection* on, Brave limits WebRTC to TCP. The relay's TCP ports still work, but connecting can be slower.
- The free public PeerJS server is fine for prototyping. Run your own (`npx peerjs --port 9000`) for production.
