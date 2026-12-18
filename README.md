# Boardiators

*Board + gladiators.* A 2D arena fighter for the browser: up to 4 gladiators, side view, platforms, last one standing wins. v0.75.3: hotfix: the phasing-dash opacity was read before it was declared in drawSprite, which threw every frame and froze the match (no countdown, no fighters drawn). v0.75.2: the flame thrower can be guarded by a sword facing it (a blocked flame does 30% damage, no stagger, and doesn't count toward the ignite); lightning bolts are explicitly unblockable. v0.75.1: meteors can't be blocked (`unblockable` on the shot; the block check skips them). v0.75.0: **Scepter skills**: skill 1 is a flame thrower (ten small hits over two seconds; five on one target ignite it, and an ignited fighter burns for 3 s at 30% of the flame's ratio each second, ticked by the server); skill 2 is a five-second lightning stream on the aim (up and down while it lasts); skill 3 is a one-second channel, then twenty meteors across the whole arena (fixed places, so every client agrees; they end on the ground). Lightning and meteors finish a Fatal fighter like the firebolt. The arrow cap per fighter is now 40 (was 14). Burning is a server-side status (`burn` in the snapshot). Not verified in a live match. v0.74.0: **Scepter fixes**: the up branch is a teleport only (no attack); earth spikes are taller and hit both sides of the caster; the combo is a slower telekinetic double slash (more damage, reaches further, but not right against the caster); the jump attack and the firebolt's dash attack no longer knock down (the firebolt is a finisher: it knocks a Fatal fighter down, which kills); the dash attack turns the sprite to face its firebolt and keeps the dash's momentum; a phasing dash fades the scepter out and back in. Not yet: the three scepter skills (flame thrower, lightning, meteors) and the early/late dash knockdown. v0.73.0: **the Scepter is an item**: `scepter` in `WEAPON_KINDS` (src/arena/items.js), so it drops, sells and fits the Weapon slot at every tier (`scepter_1`…`scepter_40`), with a 🔮 icon, and a Scepters filter in the bag. v0.72.1: **performance with many fighters**: the team outline and the frozen look are baked into the sprite sheets once (per colour and state), so each fighter is a plain draw with no canvas filter; the paper doll's outline is an ink pass (fatter strokes in the outline colour, then the figure) instead of a filter; the scepter's orb no longer uses a blur. v0.72.0: **the Scepter**, the first magic weapon (`WEAPONS.scepter` in `src/arena/weapons.js`): a two-hit thrust that reaches past the spear with no knockdown; up = a slash plus a blink forward past its reach (medium recovery); down = earth spikes in front that knock down (small recovery); early/late dash = an air shockwave that throws enemies far with little damage; **dash** phases through enemies and attacks, untargetable mid-dash, still stopped by walls and time freezes (`phaseDash`, `untargetable`); dash attack = the phasing stops and a firebolt flies the other way (the bow's dash attack reversed; `shoot.back`, `eth: 3`); jump attack = a diagonal ice spear that knocks down (`eth: 4`). Its MP skills are placeholders (the sword's spin, sweep and chariot) until it gets its own. Fixes: the axe's high jump (MP3 dive) comes back down to the level it leapt from, over platforms too (`diveLevel`); the axe's heavy down strike shockwave now covers the whole arena (±2000 px, was ±320). Standing constraints: sword blocking and the rest are unchanged. Not yet verified visually or in a live match (scepter visuals, paper doll pose). v0.56.1: explanatory texts moved into hover pop-ups on a **?** next to their topic (Power, Attributes, Level/XP, Equipment, the gold counter for gold and drops, Refinement), so the character page fits the screen without scrolling. v0.56: **no more attribute points**: stats grow automatically with the level (`growthBonus` in `src/arena/progression.js`) so a level 40 with NO equipment has 10× the Power of a level 1; attack, defense, health and the regens rise every level, critical chance only on every 5th level (+3.125% each, +25% in total); equipment comes on top. v0.55: **PvE brains run on the host** (the host's browser decides what every monster and ally bot does and sends inputs, `type:'ai'`; the server simulates, validates and only thinks for a bot itself if the host is silent for 0.7 s); **monsters have their own moves by tier** (`src/arena/monster.js`: small Pounce, medium Charge, fast Flurry, heavy Slam, boss Slam/Nova/Charge) and every one has a **1 s visible windup** (crouch, shake, red flash, red ground warning) before it can hurt; PvP pays XP and coins only (items drop in the campaign and come back from expeditions); item scaling retuned so a level-40 character in Common gear has ~10× a level-1's Power; **⚒ Refine items** page (main menu): sacrifice bag items to raise an item's refine level ✦1–10, +6% base stats each (`POST /api/refine`); stats use the same icons everywhere (⚔️ attack, 🛡️ defense, ❤️ health, 💞 health regen, 💧 MP regen, 💥 crit; item cards show icons only, hover tips and the sheet keep the text); the character is a **page** (drag a bag item onto its slot to wear it, a worn one back onto the bag to take it off) (sheet left, bag/shop right, C / Esc). v0.54: the arena is chosen on its own page (cards with previews drawn from the map data; Esc goes back), the friends chat's *All messages* view is loaded from the server on every sign-in (`GET /api/dm`), **O** opens Settings. v0.53: 16:9 room screen, Esc/P/C hotkeys, no page scrolling. v0.52: Team Clash shows every fighter's panel (you + up to 5 others), one row per team, yours first. v0.51: names under the fighters' feet, no health pips over players' heads (the top-left panels show health; monsters keep their bar), the arrow stays over your head. v0.50: fighter outlines by relation (white = you, blue = allies, red = enemies) and Team Clash colours are now dark green / bright yellow. v0.49: smaller HP/MP panel (≤ 30vh wide, level before the name), the others' health bars (≤ 20vh, level only) to its right, Settings → Show FPS. v0.48: item hover tips with comparison, bag sorting, new HP/MP panel. v0.47: friends extras (block, *Join* a friend's public lobby, sound/tab-title/desktop alerts, profile links in the room, account-deletion cleanup, pending-request reminder, phone layout). v0.46: **friends** (signed-in players; see "Friends" below). v0.45: **Team Clash** (mode select: Arena = survival of the fittest, Team Clash = 2v2 or 3v3, Campaign). Two teams (Green/Yellow since v0.50); every player picks and switches team by themselves in the lobby (`setTeam`) as long as the other team has room; the host can move bots (⇄). Up to 6 in the room now (`capacityFor`: 4 for Arena/Campaign, 2 × team size for Clash). Teams start on opposite sides; no friendly fire (sim, referee and bots all skip allies); a team wins when the other is entirely down (a player leaving counts as down); every winner gets the win XP/gold (`won(state, id)`). Team colour bar under names and in the top HUD. Login sessions last 30 days (`SESSION_DAYS` in `server/db.js`). v0.44: **accounts without Google**: create an account with a username (3–20 letters/digits/_/-, unique ignoring case) and a password (8+, stored as a scrypt hash) on the title screen, or keep using Google; a username account can **link a Google account later** (button under your name; then either way signs in to the same character; a Google account that already has its own character cannot be attached to another). Server: `POST /auth/signup`, `/auth/login`, `/api/link/google`; DB migration 7 (`username`, `pass_hash`; password accounts hold a `local:` placeholder in `google_sub` until linked). Google sign-in still needs `GOOGLE_CLIENT_ID`; passwords do not. v0.43: **all nine missions**, one per expedition (same names, levels and minerals), each unlocking after the previous: Whispering Grove, Hollow Timberlands, then Bronze Quarry, Smugglers' Caves, Ironfang Mines, Cinder Forge Ruins, Silverveil Peaks, Moonlit Catacombs and Dragon's Hoard (three stages + a boss, four maps each, flat and sloped platforms). The seven new ones are data in `src/arena/themes.js` (palette, stage names, five enemies by role s/m/f/h/b with a creature base + colour filter, layout banks); their enemy stats grow with the mission level (`campaign.js`), the maps are built in `maps.js` and painted by `src/arena/themed.js` (an optional `assets/backgrounds/<theme>.png`, e.g. `quarry.png`, replaces the sky). v0.42: **Hollow Timberlands** is playable (campaign mission 2, needs level 3 and Whispering Grove cleared on any difficulty): stages The Felled Road, The Sawmill Yard, The Charred Clearing, then the boss The Hollow Heart. New enemies (Wood Gnawer, Rot Boar, Hollow Husk, Charred Brute, boss Hollow Colossus) are drawn with the existing creatures' art, recoloured (`LOOKS` in `src/arena/creatures.js`). Maps use **sloped platforms** (leaning trunks) as well as flat ones (`timber_*` in `maps.js`, look in `src/arena/timber.js`; an optional `assets/backgrounds/timberlands.png` replaces the code-drawn backdrop). A boss can have its own `summons` list (`summonsOf`). v0.41.1: the title and room screens have `assets/backgrounds/menu.png` behind them with a 20% black layer on top (CSS in `styles.css`). v0.41: painted backgrounds for **Holy Mountains** (`assets/backgrounds/holy-mountains.png`) and **Ruined Colosseum** (`assets/backgrounds/ruined-colosseum.png`), loaded by `src/arena/backdrops.js` (cover-scaled, bottom-anchored; the code-drawn art stays as the fallback; only ledges/rubble mounds are drawn on top); (the Grove's translucent-ground blend was tried and reverted: the ground is the solid earth again). The Colosseum keeps its code-drawn art (drop a clean `assets/backgrounds/colosseum.png` and add the same few lines in `colosseum.js`). v0.40: the Grove maps use the painted forest `assets/backgrounds/grove.png` (scaled to cover each map; the ground and logs are drawn on top; if the file is missing the code-drawn forest is used). v0.40 also gave the campaign's creatures sprites: put `<name>.png` + `<name>-tint.png` next to the manifests in `assets/sprites/creatures/` (names: forest_sprite, moss_boar, thorn_stalker, bark_brute, grove_warden) and they replace the code-drawn ones automatically; a creature without files keeps the drawn version (see `src/arena/creature-sheets.js`). The drawn ones are `src/arena/creatures.js` — they draw the campaign's creatures (`src/arena/creatures.js`: Forest Sprite, Moss Boar, Thorn Stalker, Bark Brute, Grove Warden; drawn in code and animated from the fighter's state, so no image files; bigger ones are only drawn bigger, the hitbox is the same). v0.39 added the **campaign** (co-op PvE, Whispering Grove). v0.38 added **Power**, **expeditions** and minerals (crafting, enchanting, upgrades). v0.37 added the ping monitor. v0.36 added private rooms and Quick join. v0.35 gave items required levels (1–40) and slot-specific stats. v0.34 added items, equipment and gold. v0.33 added accounts (Google sign-in + a database). v0.32 moved multiplayer from peer-to-peer to an **authoritative game server** (Node, zero dependencies). No build step.

> v0.13 turned the original turn-based board game into a real-time side-scrolling platformer brawler (think Hollow Knight / Grand Chase PvP). v0.14 added the gladiator sprites, v0.16 the Colosseum map, and v0.17 Holy Mountains, with slopes and pits.

## Run it

```bash
npm start             # the game server + the game files: http://localhost:8080
npm run dev:https     # static dev server over HTTPS (see below; no multiplayer server)
npm test              # rules, physics, bots, server and netcode tests
```

- **Play with others:** `npm start`, open `http://localhost:8080` (or the server's address), *Create room*, share the code or invite link. Everyone connects to the same server.
- **Campaign (v0.39):** lobby → Mode → *Campaign*. A team (1–4 players, bots can be allies) fights through a mission: **3 stages that must be cleared in one go, then an isolated boss stage**; a wipe restarts the mission (back to the lobby, press Start). Whispering Grove: The Grove's Edge, Old Trunks, Mossy Hollow, then the Grove Warden (it calls creatures at 66% and 33% health). Each stage has waves of enemies (Forest Sprite, Moss Boar, Thorn Stalker, Bark Brute): when all are dead the wooden **arrow sign** lights up, and when every living player stands at it for **3 seconds** the party moves on (the fallen get back up, with at least half health; during a stage a fallen player gets up after 5 s while a teammate stands). Enemies are AI fighters in the same sim as the players (`src/arena/authority.js`, driven by the bot AI), no friendly fire. Data in `src/arena/campaign.js`, maps in `src/arena/maps.js` (`grove_*`), look in `src/arena/grove.js`. Works offline (`?local`) too.
  - **Difficulty:** Easy (enemies act every 2.5 s, normal stats, ×0.5 rewards: XP, gold, hardwood and item drop chance), Normal (1 s, ×1), Hard (0.5 s, ×1.2 stats, ×1.2 rewards), Gladiator (0.1 s, ×1.6 stats, ×1.8 rewards). Easy and Normal open with the mission; **Hard needs Normal cleared, Gladiator needs Hard**. The next mission (Hollow Timberlands, not playable yet) opens once the previous one is cleared on any difficulty and you have the level.
  - **Party scaling:** enemy health ×1, ×1.2, ×1.6, ×2 for 1, 2, 3, 4 players.
  - **Rewards** (signed-in players, on victory): XP, gold, hardwood and item drops (Normal: one; Hard: one plus 20% of a second…), recorded in the database (migration 6, `campaign_progress`). Guests earn XP only; their progress is kept in this browser.
- **Power (v0.38):** one number for how strong a build is (`src/arena/power.js`). Offense = attack × crit factor (`1 + crit% × (critDamage − 1)`, crit capped at 100%) × MP-regen factor (`(mpRegen/2)^0.35`); Survival = (health + 45 × HP regen) × (1 + defense/100); Power = 100 × √(offense × survival), normalised so a fresh gladiator is 100. So crit and MP regen are worth more with attack, and HP regen and defense with each other and with health. Shown on the character sheet (tooltip has the breakdown); measured with the default 5 hearts and with worn gear you are high enough level for.
- **Expeditions (v0.38):** signed-in players send their gladiator away for **8 h or 24 h** (main menu → 🧭 Expeditions; one at a time, the 24 h trip pays 3.6×). Nine expeditions, one per gear tier (levels 1, 5, 10 … 40), each with a recommended level and Power (from a typical character of that level). You need level (recommended − 4) and at least 50% of the recommended Power; below 100% you get less (r^1.5), above it up to +50%. Loot (minerals + some gold) is rolled by the server when you leave and kept in the database, so it can't be re-rolled; collect it when the timer ends. Minerals: levels 1–9 hardwood, 10–19 bronze ingots, 20–29 iron, 30–39 silver, 40 gold. Defined in `src/arena/expeditions.js`.
- **Minerals (v0.38):** an item's mineral follows its required level (same bands). **Upgrade** = gold + 2×(next level) minerals; **Enchant** (✨ in the Bag; Uncommon+ items, up to what the rarity carries, level I–III) = 3×level minerals + gold; **Craft** (Shop) a Common item = 8+2×tier minerals + half its price. API: `/api/expedition/start|claim|abandon`, `/api/craft`, `/api/enchant`; DB migration 5 (`materials`, `expeditions`).
- **Ping monitor:** a badge in the top right corner (in a room, lobby and game) shows your round trip to the server in ms, colour coded (green under 60, yellow-green under 110, orange under 180, red-orange under 300, red above), with the jitter in its tooltip. It says *no reply* when the server hasn't answered for 3.5 s. Measured once a second by the session's ping (`src/netmonitor.js`). In offline mode it shows the fake `?lag=` you asked for.
- **Quick join:** the ⚡ button on the title screen puts you in a public room that is still in its lobby and has a free place (the fullest first, so lobbies fill up). If none is open, it creates a new public room and waits for others.
- **Private rooms:** the host's 🔒 *Private room* switch (in the lobby) hides the room from Quick join. Friends can still join with the code or invite link. It doesn't reset anyone's Ready.
- **Offline:** tick *Offline mode* (or open `/?local`) to play against bots with no server: the very same server code runs inside the page. Add `&lag=80` to fake 80 ms of latency each way and feel the prediction at work.
- **Other server:** `/?server=wss://host/ws` points the page at another game server (remembered; `?server=` clears it). Or set `GAME_SERVER` in `src/server-config.js`.

## The server

`node server/index.js` serves the game files **and** the WebSocket game at `/ws`, plus `/health` (JSON: version, rooms, players). No npm packages: the WebSocket protocol is implemented in `server/ws.js`.

| Environment | Meaning |
|---|---|
| `PORT` | listen port (default 8080) |
| `ALLOWED_ORIGINS` | comma-separated page origins allowed to open a socket (default: any), e.g. `https://you.github.io` |
| `MAX_ROOMS` | most rooms at once (default 200) |
| `STATIC=0` | don't serve the game files (API only) |

**Deploying** (the game needs a host that keeps a Node process running; GitHub Pages alone can't): the `Dockerfile` works on Fly.io, Render, Railway, or any VPS (`docker build -t boardiators . && docker run -p 8080:8080 boardiators`). Put TLS in front (these platforms do it for you; the page then uses `wss://` automatically). Two ways to host:

1. **All on the server:** share the server's URL. Nothing to configure.
2. **Page on GitHub Pages, server elsewhere:** set `GAME_SERVER = 'wss://your-app.fly.dev/ws'` in `src/server-config.js` and run the server with `ALLOWED_ORIGINS=https://<you>.github.io`.

Rooms are cleaned up 30 s after the last player leaves. Each room is one simulation at 60 Hz; one small VPS handles many rooms. All rooms share one process and one thread, and the sim keeps its map and tuning in module variables, so the server swaps them in per room before simulating it (`activate()` in `src/arena/authority.js`). If you ever need more than one CPU core, run several server processes.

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

`certs/` is git-ignored and the dev server refuses to serve it. For real deployment see *The server* above.

## Items: hover tips, sorting, HP/MP panel (v0.48)

- **Hover tips** (`src/tooltip.js`): a pop-up shows after the pointer rests 300 ms on an item (bag, shop or a worn slot in the Character tab), so sweeping across the list shows nothing. In the bag and the shop it compares with what you wear: each stat shows the change (▲ green / ▼ red / =) and the ⚡ Power before → after. Accessories are compared with both accessory slots. Items above your level warn that they add nothing yet.
- **Bag sorting**: *Sort by* Newest, Level, Rarity or the highest of each of the six stats (kept in `bd-bag-sort`); worn items stay on top.
- **HP/MP panel** (v0.49 sizes): your portrait, `Lv N Name`, HP (numbers) and MP (3 sections) sit at the top left of the map, at most 30vh wide. Everyone else (players, campaign enemies: the boss first, at most 4) gets the same panel at 20vh max to its right, with a health bar and the level only. Panels are built in `em`, so they scale as a whole. *Settings → Show FPS* adds a frame counter under the ping badge (`bd-fps`, `src/fpsmeter.js`).
- Earlier layout note: your portrait, name, HP (numbers) and MP (3 sections) at the top left of the map. The portrait is `src/gladiators.png` (the title art) cropped by the CSS variables `--portrait-size` / `--portrait-pos` in `styles.css`; change them to frame a different gladiator or face.

## Friends

Signed-in players have a **profile** (level, power, worn equipment, win rate, missions cleared, sign-up date, online status or "last online") and a **Friends** button (👥, top right on menus, next to ☰ ⚙ 💬 in a match) that is on every screen; it pulses when something needs you (an invitation, a request, an unread message).

- **Adding**: open a profile (from the friends list, a search result or an invitation) → *Add friend*; the other side sees it under *Requests* and accepts or declines. If both ask each other, you become friends at once. Search is by name/username (2+ letters). Limits: 100 friends, 30 pending requests.
- **Messages**: the Friends dialog's *Chat* tab is one log for the whole app (all conversations on this page, or pick a friend to see the saved history); the room chat stays separate and belongs to the room. From anywhere (menu, lobby, match, the room chat box too) type `/FriendName your message` to send a direct message; names with spaces work (longest match). Messages are stored (500 characters max, rate limited), counted as unread until you open the conversation, and pushed live to every open page of the recipient.
- **Status**: *Online*, *In a lobby*, *Playing* or *Offline · last online …*, live over a second WebSocket (`/social`, one per signed-in page) and remembered in `users.last_seen_at`.
- **Invitations**: *Invite friends* (lobby and match menu) opens a list of online friends with an *Invite* button (copying the link is still there, as a second option). The friend gets a pop-up with *Join*, which stays on screen until answered or until they go offline; a new invitation from the same player replaces the old one, and it lapses if the room starts or empties. Invitations live in server memory only.
- **Block** (profile → *Block*; *Requests* tab lists and unblocks): ends the friendship and requests, drops invitations, hides you from each other's search, refuses requests and DMs, and hides their room chat lines for you. Blocked players are not told (they just see the friendship gone). `blocks` table, migration 9.
- **Join friend**: a friend waiting in a *public* lobby that is not full shows a *Join* button (friends list and profile); the server only sends the room code for such lobbies (`room` in friend state and presence pushes).
- **Alerts**: a new DM, request or invitation plays a sound (`sfx.message` / `sfx.invite`), puts `(n)` in the tab title, and, with the *🔔 Alerts* box ticked (asks the browser's permission, remembered in `bd-notify`), shows a system notification while the tab is in the background. After signing in you get a one-line reminder of requests, unread messages and invitations that waited for you (requests and messages are stored, so offline players get them).
- **Profiles in rooms**: players carry their account id (`uid`) in the room state, so names in the lobby, the in-match player list and room chat open the profile.
- **Account deletion** removes friendships, requests, messages and blocks (cascade) and updates its friends' lists live.
- **Record**: PvP matches and wins are counted per account (`profiles.matches/wins`; leaving a running match counts as a loss).
- Server: `server/social.js` (presence, invitations, DMs, pushes), REST under `/api/friends`, `/api/users`, `/api/dm`, `/api/invite`, DB migration 8. Client: `src/social.js` (data + network), `src/social-ui.js` (dialogs), `src/social-format.js`. Guests and `?local` have no friends.

## Accounts and the database

Signing in is optional: guests play as before (progress in the browser). Signed in with Google, your character lives in the server's database, and the **server** awards XP at the end of each match (damage dealt, kills, finishing, winning) and tells the room your level and points. Your browser can no longer claim a level it didn't earn.

**Set up Google sign-in (once):**
1. [Google Cloud Console](https://console.cloud.google.com/) → *APIs & Services → Credentials → Create credentials → OAuth client ID → Web application*.
2. *Authorized JavaScript origins*: add every address the page is opened from (`http://localhost:8080`, `https://you.github.io`, your server's URL). No redirect URIs are needed.
3. Start the server with the client id: `GOOGLE_CLIENT_ID=1234-abc.apps.googleusercontent.com npm start`. The page asks the server for it, so there is nothing to paste into the code. Without it, the sign-in box simply doesn't appear.

**How it works:** the browser gets a Google ID token and posts it to `/auth/google`. The server checks the signature against Google's public keys (`server/google.js`, `node:crypto` only), the audience (your client id), expiry and verified email, then creates or finds the user and returns its own random login token (kept in `localStorage`; the database stores only its SHA-256; 30 days). The token goes in the WebSocket `hello`. API: `GET /api/config`, `POST /auth/google`, `GET`/`DELETE /api/me`, `PUT /api/profile`, `POST /auth/logout`.

**The database** is SQLite through Node's built-in `node:sqlite` (Node 22.5+, nothing to install), one file at `DB_PATH` (default `data/boardiators.db`, git-ignored and never served). Tables: `users`, `sessions`, `profiles` (XP, points, equipment). Migrations are in `server/db.js` (append only). **Back it up** (copy the file, or `sqlite3 file ".backup x"`). On Fly/Render/Docker mount a persistent volume at the DB path (the Dockerfile uses `/data`); a container without a volume loses accounts on every deploy. One server process owns the file; to scale beyond that, swap `server/db.js` for Postgres.

## Items, gold and equipment (signed in)

- **Items** are rows in the `items` table: just *which definition, which rarity, which enchantments, which upgrade level* and the slot it's worn in (NULL = in the bag). Stats are never stored: `src/arena/items.js` computes them: `round(base × rarity multiplier × (1 + 10% per upgrade)) + Σ enchantment × level`. Rebalance a number there and every existing item changes with it. A partial unique index makes "one item per slot" a rule of the database.
- **Required level and slot stats.** Every item has a required level: 1, 5, 10, 15, 20, 25, 30, 35 or 40 (the level cap is now 40). The higher it is, the bigger its numbers: level-1 value × `1 + (level − 1) / 4` (×2 at level 5, ×10.75 at level 40); price and enchantments scale the same way. What an item gives depends on its slot:

  | Slot | Gives |
  |---|---|
  | Head | health regen, MP regen |
  | Body | defense, health regen |
  | Pants (`legs`) | defense, health |
  | Boots (`feet`) | defense |
  | Hands (`arms`) | attack, crit chance |
  | Weapon (`hands`) | attack, crit chance |
  | Accessories ×2 | **one** stat of any kind (a Ring of Might gives attack, a Pendant of Vitality health, …) |

  (The slot ids kept their old names so saved characters still work; only the labels changed. Shields are gone: the Weapon slot is attack and crit only.) Everything is generated from the tables at the top of `src/arena/items.js`: 108 items (9 tiers × 12 kinds), nothing to hand-edit per item.
- **Rarities:** Common, Uncommon, Rare, Epic, Legendary (×1 to ×2 stats; 0 to 3 enchantments). **Enchantments:** Sharpness, Warding, Fortitude, Vigor, Focus, Precision (levels I–III).
- **Equipping:** 🎒 Bag tab → *Wear*. The server checks you own it, that it fits the slot and that you have reached its required level (gear above your level does nothing). In the lobby the room reads what you wear **from the database** and adds it to your stats for the match; clients can't send gear (`gear` is a room-only action).
- **Gold:** paid by the server at the end of each match (½ per HP of damage, 15 per kill, 10 for finishing, 30 for winning). Spend it in the 🏪 Shop (plain Common gear), (it shows your tier and the next one to aim for), or on **upgrades** (+1 to +5, each adds 10% of the item's base stats; cost grows per level and with rarity). Selling returns half an item's worth. Every purchase is one transaction, and the database refuses a negative balance (`CHECK (gold >= 0)`).
- **Drops:** the winner always finds an item (a bit luckier), everyone else 40% of the time, rolled by the server, from the 3 tiers just up to your level + 4. A bag holds 100 items.
- New accounts start with a Rough Gladius, Helm and Cuirass (level 1).
- API: `POST /api/equip` (`{itemId, slot}`; `{itemId: null, slot}` takes off), `/api/buy` (`{def}`), `/api/upgrade`, `/api/sell`, `/api/discard` (`{itemId}`).
- Guests have no items or gold.

Not stored yet: bot presets and settings (still in the browser).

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
| Settings | **O** opens / closes Settings (any screen, not while typing). | ⚙ |
| Room screen | **Esc** leave (asks first; **Esc** again stays), **P** ready / start game, **C** character. **Enter** on an empty chat message unfocuses the box. | |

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
server/
  index.js        HTTP (game files, /health) + WebSocket upgrade, per-socket rate limit
  ws.js           Minimal RFC 6455 WebSocket server (no dependencies)
src/
  hub.js          Front door: hello → room (create/join), version check; owns the rooms
  room.js         One room: lobby rules + the running match; 60 Hz tick, 30 Hz snapshots
  game.js         Room & match rules: reduce(state, action, senderId, now) → { state } | { error }
                  players, colours, bots, chat, health, 'hit', eliminations, winner, host migration
  session.js      Client side of the protocol (+ clock sync); works over a WebSocket or the loopback
  loopback.js     The server inside the page (offline mode, tests), with optional fake latency
  server-config.js  Where the game server is
  arena/
    sim.js        Pure physics + every fighter's state machine, hitboxes, findHits()
    authority.js  The match on the server: input queues, simulation, referee, lag compensation
    netmatch.js   The match on the client: prediction, reconciliation, interpolation
    inputcodec.js An input frame as one integer
    input.js      Keyboard (double tap = dash) and touch (thumbstick + buttons) → input per step
    render.js     Canvas renderer + Camera (each player has their own point of view)
    bot.js        Bot brain: outputs the same input a player would
  fsm.js          Small finite state machine (app screens)
  app.js          App state machine, lobby, game loop, HUD, chat, sounds, screen effects
  sfx.js, music.js, version.js ...
```

**App flow:** `menu → connecting → lobby → game → (lobby | menu | error)`
**Game phase:** `lobby → playing → over → lobby`

### Networking (authoritative server)

The server owns the truth. Clients never say where they are, only what they pressed.

- **Lobby / rules:** a client sends an action (`{t:'action'}`), the room runs `reduce()`, everyone gets the new state. Clients can never send `hit`, `fall` or `regen`; only the room issues those.
- **Inputs:** 60 times a second the client sends one input frame (sequence number + a bit field, `inputcodec.js`). The server queues them and steps your fighter once per frame, **only when it has a frame**, so the server's state after frame *N* is exactly what the client computed for *N*. Frames can't be used to speed up: the queue is capped (16) and after a network hiccup you can catch up by at most 6 frames.
- **Snapshots:** 30 times a second each client gets the other fighters (compact), its own fighter in full, and `ack`, the last frame the server used for it.
- **Prediction + reconciliation (client):** your fighter is stepped locally with the same sim, so controls feel instant at any ping. On each snapshot the client puts your fighter at the server's state and replays the frames the server hasn't seen (`seq > ack`). When the prediction was right nothing moves. Small errors (< 40 px) fade out smoothly; big ones (respawn, special) snap.
- **Interpolation:** other fighters are drawn 100 ms in the past, between the two snapshots around that moment (server clock, synced by ping/pong).
- **Hits and lag compensation:** the server judges every swing against the victims **as the attacker saw them**: rewound by the attacker's measured ping (the server pings clients itself) plus the 100 ms interpolation delay, capped at 350 ms. So a swing that connected on your screen connects. Damage, falls, health regeneration and eliminations still go through `game.js`.
- **Host migration:** the host is just the room's owner. If they leave, the longest-seated human becomes host and the room goes on. The room ends when no human is left.

### Known limitations

- WebSockets run over TCP: one lost packet delays the ones behind it (a hiccup, not a desync; the catch-up bank absorbs it). If you need more, UDP-like transport (WebTransport) is the next step.
- Your **level and attribute points** are still kept in your browser and sent as a claim; the server only checks they are consistent (valid attributes, within what the level allows), not that you earned them.
- Lag compensation favours the attacker: with a high ping you can occasionally get hit "around a corner".
- Offline mode runs the server on the page's main thread, and browsers slow background tabs, so it pauses/chops when the tab is hidden. Online play doesn't have this problem for the server; a hidden **client** tab stops sending inputs and its fighter just stands there.
- Single-process server (see *The server*).

## Room screen

The room is drawn on a fixed **16:9 stage** that scales to any screen (letterboxed on tablets and phones; portrait shows a rotate hint). Mode cards (Campaign / Arena / Team Clash) change the mode (host only); optional card art goes in `assets/modes/campaign.png`, `arena.png`, `clash.png`. Top right: Leave, Character, and **Start game** (host) or **Ready** (everyone else).

- **Rarity frames (v0.56.2):** item cards and equipment slots get a border in their rarity colour and a glow that grows with it (none for Common, a pulsing one for Legendary). `npm test` checks the stylesheet has a glow rule per rarity that never shrinks as the rarity goes up. `npm run rarity-shot` (needs Playwright, not a game dependency) starts a throw-away in-memory server, gives a test account one bag item and one worn item of every rarity, photographs the character page into `rarities.png`, and exits with an error if any rarity is missing from the page.

- **Character page look (v0.57.0):** framed gold panels over the ruined-colosseum backdrop, your gladiator's idle animation (`assets/ui/<weapon>_idle.gif`: sword, axe, bow or spear, whichever weapon you wear) beside the attributes, painted item and slot icons (`assets/ui/*.png`, cut from the supplied spritesheet; `itemIconName` / `slotIconName` in `items.js` pick them, an emoji stands in if one is missing) and an info bar at the bottom. Stat icons stay the emojis chosen earlier.
- **Bag and shop grid (v0.57.1):** items on the character page are cards in two columns: icon, name and stats on top, the action buttons (Wear / Take off, ⬆ upgrade in green, ✨ enchant, Sell) in a row below.

- **Sell mode and confirmations (v0.58.0):** the per-item Sell button is gone. `💰 Sell`, level with "Sort by", enters sell mode: tap any items that are not worn (a ✔ marks them), then "Sell N 🪙 total" asks once for the whole batch (`POST /api/sell` with `itemIds`, all or nothing, `db.sellMany`). Upgrading, enchanting, selling and refining all ask first (`confirmAction` in `app.js`; Esc cancels).
- **Monster performance (v0.58.1):** creatures were drawn with a canvas `filter` (four drop-shadows for the outline plus the recolour and wind-up tint). A canvas filter runs once per shape drawn, so a monster of dozens of shapes cost dozens of filter passes per frame and the frame rate fell with every monster on screen. `drawCreature` now paints the creature once into an off-screen layer with no filter, stamps a coloured silhouette of it at four offsets for the outline, and applies the recolour/tint as one filter on the finished picture.
- **Damage popups (v0.59.0):** a number is thrown up and sideways, peaks, then falls (`src/arena/popup-arc.js`). Sideways it always goes the way the blow went (attacker → victim, the hit's `dir`) at a random speed under a cap (70 px/s, 95 for crits); crits also fly higher and last longer.

## Running, body blocking and combo branches (v0.63.0)

- **Continuous running.** Hold the dash's direction as the dash ends and you keep running (`PHYS.runSpeed` 640: below the dash's 1100, well above walking's 400). Let go and you stop. Running can jump, dash again, drop through a platform, or attack (the dash attack). The sword's late dash (and the bow's late backstep) end in a run too.
- **Body blocking (campaign).** Enemies and monsters block the players' walking, dashing and attacks' lunges; jumping over them works. Players do not block each other, and monsters pass through players. A move with `pass: true` (the sword's late dash) goes through them.
- **Combo branches.** Every weapon has a standard combo (sword 4 hits, axe/spear 3, bow 4 shots) and four branches taken from inside it, in any hit and in the recovery after the last: **up** (the jump key) → `branch-up`; a fresh press of **down** → `branch-down`; a **dash** (double-tap) → `branch-early`, or `branch-late` once the last hit has started. The moves are plain data in `arena/weapons.js` (the header documents the fields: `hits` windows with `needs`, `fx` {up, push, rec, snap, hold}, `dashes`, `backwards`, `pass`, `endRun`, `hop`, `swing`, `shoot`).
- **Hit windows and effects.** A move can have several hit windows, each hitting each victim once (`findHits` key includes the window). A hit event carries `fx` (the room clamps it): `up` launches into the air (a long stagger, no down), `push` sets the horizontal speed, `rec` the stagger time, `x` puts the victim in front of the blade, `hold` impales (the authority carries the victim round with `carryImpaled`). The referee's hit guard does not swallow later windows.
- **Bow aim mode.** Hold attack: stand still, up/down aim (`PHYS.aimRate`, `aimRange`), release to shoot; the angle then holds for shots 2-4. A hold that charged an MP section casts the skill on release as before.
- **Sword** is now 4 hits (a rising diagonal was added; the old finisher is hit 4: `attacking-4`).
- **Bow dashes.** The dash attack is the early dash's backstep shot, and both combo dashes go about twice as far (≈90 px); the plain dash is unchanged.
- **Room page.** Every player (and bot) shows the weapon they wield next to their name.
- Art is still the sword sheet stretched to each move's time; the branch trails are drawn in code. Numbers are a first pass, to be tuned.

- **Bag filter (v0.63.2).** The bag has a Show filter (All, Weapons, Swords, Axes, Spears, Bows, Head, Body, Hands, Pants, Boots, Accessories; remembered), and a dashed gap separates the worn items from the rest.

## Debug tools, skill invulnerability, body blocking (v0.64.0)

- **Debug tools** (the 🛠 dialog, a checkbox, applies at once, host only): bots get an **Idle** difficulty (normal → hard → idle). An idle bot does nothing at all (`botInput` returns no input). In a match the host can **drag an idle bot** with the mouse and drop it elsewhere (`debugDrop` action → the authority moves it). Turning the tools off turns idle bots back to normal; the server refuses idle bots while they are off.
- **Skill invulnerability.** Casting a skill makes the caster untargetable from the first frame for `SKILL_INVULN` (game s): spin 0.62, sweep strike 0.3 (its own states cover the rest), bow volley 0.85, golden chariot 0.5. Before, the spear's and axe's spin, the bow's skills and the chariot's summoning pose left the caster hittable. Each value is a debug row ("Skill invulnerability").
- **Body blocking (v0.64.1: PvP too).** In PvP the opponents' bodies block you (never allies in Team Clash; the campaign's players never block each other). It now uses the monster's size by tier (`blockBox` in monster.js: small 48×70 … heavy 104×130, boss 125×210) instead of a gladiator-sized box, so the big sprites really stop you. Kept just under the allies' reach so bots can still hit what blocks them.

## Defaults and damage-ratio menu (v0.65.0)

- New defaults: down (landing → up) 0.7 s, grace after getting up 0.7 s, down by an MP-charge break 1.4 s.
- Debug panel: **Attack ratios** is now a menu with a sub menu per weapon (Sword, Spear, Axe, Bow) listing the damage ratio of every hit of the combo, the four branches, the jump and dash attacks and the skills (+ "Other": sweep plunge, chariot). Changing a move scales all of its hits (a flurry keeps its shape) and its arrows, for that weapon only (`WRATIO.<weapon>.<move>`, `MOVE_SCALE` in sim.js).

## Attack touch-ups (v0.65.1)

- **Stabs are drawn as stabs** (sword early dash; the spear's thrusts, flurry, lunge, impale and diagonal stab): the point travels from the hand out to the reach with a tapered streak behind it. The spear's up branch is a slash up, then a diagonal stab.
- Sword down branch hits at 0.15 s (was 0.34). Axe late dash spins four times (last hit knocks down).
- **Bow:** aim mode (the bow drawn, string pulled, arrow nocked, trajectory) lasts until the second arrow is loosed, and the branches only open after it. Only the combo's last shot, the dash variations and the dash attack knock down. The uppercut has its trail.

## Weapons (v0.62.0)

Every fighter has a `weapon`; the Weapon-slot item worn decides it (no weapon item, or the Gladius: the **sword**, unchanged). New Weapon items in all nine tiers: **Spear** (`spear_<level>`), **Battle Axe** (`axe_<level>`), **Longbow** (`bow_<level>`); they drop, sell, upgrade, enchant and refine like any item. Only the server (`db.gear` → room `gear` action → `player.weapon`) says who wields what; the sim reads `f.weapon` (set by the authority each tick and by the client's prediction).

Each weapon is data in `src/arena/weapons.js`: its own version of the moves, keyed by the fighter's state, merged over the sword's `ATTACKS` entry field by field (`attacksOf(f)` in `sim.js`): time, hit window, box, `ratio` (damage %), `lunge`, `knockdowns`/`knockdownsInAir`, and `shoot` lists for arrows. Moves per weapon (first pass, to be tuned):
- **Spear**: long, thin chest-height thrusts (reach ~150, finisher ~195, lunging; the finisher knocks down), jump thrust angled down, a lance charge out of a dash; 1 section: a skewer (long line in front, 160%, knocks down, *not* untargetable); 2 sections: the leaping strike (longer sweep).
- **Axe**: slow (0.5 s) tall chops at 140%, the finisher 220% (knocks down); every jump/dash chop knocks down; 1 section: a ground slam, a low shockwave round the axe (jump it), 180%; 2 sections: the leaping strike with a 300% plunge.
- **Bow**: hits 1 and 2 loose an arrow (70%), the 3rd is a close-range bash (knocks down); jump shot at 40° down, a heavy dash shot (140%, knocks down); 1 section: three arrows in a fan; 2 sections: the **volley** (new state `volley`, seven arrows fired in turn). None of the bow's moves is untargetable.
- The 3-section golden chariot is the same for everyone. A hit's time freeze (the special's) still starts on every skill that sets `spId`.

**Arrows** (`f.arrows`) fly in an arc: a hitbox like the chariot (position from origin, direction and age; real time; not stopped by time freezes) plus gravity, `ARROW.gravity` px/s² (500; debug panel, "Weapons"), so they drop the further they go and point nose-down as they fall; a level shot loses ~60 px over half a second. Each hits the first fighter it meets once and is gone (`pierce` lets one through), ends after 1.1 s, off the map or on the ground. **Projectiles outlive their owner** (arrows and the golden chariot): a dead fighter's projectiles keep flying, are drawn, and still hit (`stepProjectiles`; the referee treats the dead as attackers for `arrow`/`chariot` hits only, and the `hit` rule accepts those two kinds from a dead attacker; its sword blows do not count). Server-authoritative; sent in the snapshot as `ar`, the weapon as `w`. Art: the sprite sheet still shows the sword in hand; the weapons are drawn in code for now (the spear's thrust streak, the axe's chop arcs and ground ring, the bow's draw and the arrows). Item icons are emoji (🔱 🪓 🏹) until painted ones are added (`itemIconName` returns null for them).

## Loaders (v0.61.0)

`src/preload.js` warms the browser cache so art never pops in. **Startup loader** (`#boot`, a bar over the page): menu background, title art, the character page's icons and the gladiator/chariot sheets; 8 s at most. **Arena loader** (`#stage-loading`): the lobby already preloads the chosen map's backdrop (and the creature sheets in the campaign); if something is still missing when the match starts, a "Loading arena…" cover stays up until it arrives (6 s at most). Missing files count as loaded, since the game draws a fallback. The existing "Connecting…" screen covers the network wait. Menu-to-menu navigation has no loader (it's instant).

## MP charging (v0.60.1)

Holding attack charges MP in **any** fighter state (stunned, downed, knocked down, mid-skill); a hit still breaks the charge and needs a key release before charging again. Release only casts when grounded and free to act, otherwise the charge fizzles. The charge animation shows only after `MP.showAfter` (0.3 s) of holding (debug: tuning panel).

## Knockdowns (v0.60.0)

Mercy time after a hit is gone. Every attack now has two properties instead (`ATTACKS` in `sim.js`, `MOVES` in `monster.js`):

- `knockdowns`: it always knocks the victim down.
- `knockdownsInAir`: it only knocks down a victim that is off the ground (on the ground it staggers). Monster moves can also use `knockdownsLast` (only the last claw of a multi-hit move).

A blow with neither only **staggers** (`PHYS.flinchRecovery`): no launch, no mercy, so it can be followed up (and a victim can be stun-locked: that is what the MP-charge break below is for).

| Attack | Knocks down |
| --- | --- |
| Combo hit 1 and 2 | never |
| Combo hit 3 (finisher) | always |
| Jump attack | only in the air |
| Dash attack | always |
| Special 1 (spin) | always |
| Special 2 (sweep strike) | the plunge always; the leg sweep keeps the victim lying, hittable, so the plunge can land |
| Special 3 (golden chariot) | never |
| Monsters | Slam, Nova, Charge always; Pounce only in the air; Flurry on its last claw |

**A knockdown:** the victim is launched (`downed`), with no control until it lands. When it lands it is **untargetable** while it lies there and gets up (`PHYS.downTime`, 1 s), then has `PHYS.getUpGrace` (1 s) more untargetable. While it is still in the air it can be hit for damage, but that changes nothing about its fall. Both timers run on game time after the time-freeze check, so a freeze pauses them: freezing a fighter that just got up can't burn its grace.

**MP-charge break:** a hit on someone charging at least one full MP section loses the charge and knocks them down **at once** (in the air too, no waiting to land) for `PHYS.chargeDownTime` (2 s), whatever the blow was. The grace second follows.

Debug panel (Getting hit): down time, grace, charge-break time, and the referee's replay guard (`PHYS.hitGuard`, a very short window that only stops lag compensation from counting one blow twice).

## v0.65.2 – bow aim
- The bow aim preview appears the instant the attack key goes down (like the MP charge).
- Holding attack delays the first arrow by up to `PHYS.aimDelayMax` (0.5 game s, full at 1 s real hold) so there is more time to aim.
- Aim (up / down) stays adjustable until the second arrow is loosed; a second attack press is queued.
- `PHYS.aimRate` 60, `PHYS.aimRange` [-80, 50]; both tunable under "Bow aim" in the debug menu.
- Three tests cover 1 s hold, 2 s hold and aim still active for the second shot.

## v0.65.3
- Bow aim preview now really draws from the press (the `aiming` state has no move data and was skipped by the draw code).
- After the aim is fixed the bow stays tilted at the aim angle through the whole bow combo (was drawn horizontal).
- Right click (context menu) is blocked on the whole page.

## v0.65.4
- Bow: the dotted trajectory preview is gone (only the tilted bow remains).
- Both dash variants (early and late) shoot at the aimed angle, and the bow is drawn tilted in them.
- The late dash ends faster (0.4 -> 0.26) so you can move on sooner.

## v0.66.0 – blocking and Fatal
- **Blocking:** a sword that is walking, running, dashing or jumping while facing an arrow blocks it (new `blocking` state). Damage and stagger drop to 30% (`PHYS.blockFactor`), the arrow's knockdown is ignored. Only arrows; only swords.
- **Fatal:** a player reaching 0 HP is no longer dead. Fatal players do not regenerate, are tinted red with a breathing pulse, and survive regular damage; any knockdown (finisher, sweep, plunge, dash attack, charge break) or a fall into the abyss kills them. Enemies in the campaign still die at 0 HP.
- Bots go for knockdowns (dash attack, full combo) against Fatal targets.

## v0.67.0 – campaign carry-over
- HP, MP and status (including Fatal) now carry to the next stage; the sign no longer heals. Fallen players still get up with half HP.
- One standing player at the sign is enough to start the 3 s countdown.
- Balance: monsters have ×1.4 HP and ×1.2 attack (`CARRYOVER_SCALE` in `arena/campaign.js`), on top of difficulty and party scaling.

## v0.67.1
- Slash arcs and stabs are drawn with ease-in-out (slow wind-up, snap through the middle) so the hit feels heavier.
- Music: hits in a streak no longer re-trigger the dip; they only move the goal. A dip on its way in keeps its schedule, one on its way out turns around at the normal speed, and the hold restarts from the arrival.

## v0.67.2
- Spear late dash: the second hit draws the swing-back arc (throwing the impaled enemy behind) instead of a second stab.
- Spear down combo: each of the eight stabs is drawn with a random lean of up to ±10° (steady per stab; hitboxes unchanged).

## v0.71.1 – Fatal look

- **Fatal** fighters no longer get the red tint. They have a small **Fatal** label at the centre of the body (smaller than the name) and a dark aura behind them that breathes.

## v0.71.0 – bot weapons, aim and charge

- **Host picks a bot's weapon**: in the lobby, the host taps a bot's weapon chip (for example "Sword") to cycle sword → spear → axe → bow. Only the host can do it, and only in the lobby. Other players see the chip as before (`botWeapon` action in `game.js`).
- **Bots fight with their weapon** (`src/arena/bot.js`):
  - sword: unchanged,
  - axe: dashes in half as often,
  - spear: closes to the point's reach and steps back when it is too close to stab,
  - bow: keeps its distance (steps back when close, looses arrows at mid range, closes in when far) and never charges a skill.
- **Bow aim is twice as fast**: `PHYS.aimRate` 60 → 120.
- **MP charge at 80%**: `MP.chargePerSec` is 80% of the old speed, so a section takes 0.75 s instead of 0.6 s.

## v0.70.0 – paper-doll weapons and a fuller body (feature flag)

- **Every weapon in the paper doll** (behind `FEATURE_PAPER_DOLL`): the sword, spear, axe and bow each have a held part and their own attack poses. Spear thrusts and the spear's aim-cast, axe chops and dives, and the bow's draw, release and aim. The other states share the same poses for every weapon.
- **Bow**: the bow is drawn upright in the front hand, the string runs to the back hand and an arrow is nocked while it is drawn.
- **Fuller body**: a cheek guard on the helmet, a chest highlight, leather pteruges on the belt, a leather bracer on the front forearm, and a front pauldron.
- Weapon idle angles differ: sword forward and down, spear upright, axe over the shoulder, bow upright.
- The preview page (`/tools/paperdoll-preview.html`) has a weapon picker.
- Not yet: the thrown axe and arrows are still the existing effects, not paper-doll parts, and shields are still missing.

## v0.69.0 – paper-doll draft (feature flag)

- **Feature flag from `.env`**: copy `.env.example` to `.env` and set `FEATURE_PAPER_DOLL=1`, then restart the server (Node 21.7 or newer). The flag reaches the browser through `/api/config` (`features.paperDoll`). Both `server/index.js` and `dev-server.mjs` read it through `server/features.js`. Off by default.
- **Paper-doll sword fighter** (`src/arena/paperdoll.js`, draft, medium fidelity): body, head (helmet with the player's plume), arms, legs and sword are separate shapes, posed per state from keyframes: idle, walk, run, dash, jump up/fall, the three sword attacks, the lean-in dash attack, the spin, the sweep, guard, hurt, knock-down, taunt and plunge. Only the sword fighter uses it, and the other weapons keep their sprites. The renderer is unchanged apart from choosing between the two in `drawSprite`.
- The preview page `tools/paperdoll-preview.html` (served by the dev server at `/tools/paperdoll-preview.html`) shows the poses without a match.
- Not yet: a shield, real art, the other weapons, and sprite-cutting from the sheet. The poses are a first pass, so tune the keyframes in `paperdoll.js` after watching them in a match.

## v0.68.1

- **Debug menu**: invulnerability rows for every skill (sword/bow MP1 `special`, `sweeping`, `volley`, `chariot`, `axe1`, `axe2`, `axe3`, `spear1`, `spear2`, `aimcast`), and the options are laid out in a 3-column grid (2 on medium and 1 on narrow screens; the attack-ratio sub menus use the grid too).
- **Stab hitboxes** now reach the drawn tip (hand offset 12 px + the drawn reach): spear thrusts 150→177, spear lunge 175→202, spear dash thrust 215→237, spear impale 150→172, sword lunge 150→182.

## v0.68.0 – weapon skills
Each weapon now has its own MP1 / MP2 / MP3 (`skills` in `weapons.js`; phases are plain moves, documented in the file header). Damage adds up, for one defender in front, to **200% / 350% / 500%** (the bow's MP1 can reach 300% when all 3 arrows hit).
- **Sword:** MP1 two spins (stagger, then knockdown; 100% each), MP2 sweep strike (plunge now 350%), MP3 golden chariot (500%).
- **Bow:** MP1 three arrows at the current aim (100% each); MP2 the volley, kept (7 × 50%); MP3 1 s of aiming (up/down), time freeze, one large ethereal arrow (500%, knocks down) that pierces everything, walls included, with no drop.
- **Axe:** MP1 heavy up swing (knocks up) → freeze → heavy down swing (knockdown); MP2 freeze, the axe is thrown and pulled back, hurting both ways (175% + 175%); MP3 crouch, high jump, freeze at the apex, dive (hits whoever is under it) and a shockwave that knocks down everyone on the ground (airborne foes are spared).
- **Spear:** MP1 freeze, leap forward, heavy swing down (knockdown); MP2 freeze that does not affect the caster, four spins while moving forward (last one knocks down); MP3 lean back and aim 0.5 s, freeze, an ethereal spear (500%, knocks down, pierces everything).
- New window fields `travel` and `groundedOnly`, ethereal projectiles (`eth`), `freezesCaster`; `test/skills.test.js`.
