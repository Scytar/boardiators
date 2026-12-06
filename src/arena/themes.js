// The seven missions after the Whispering Grove and the Hollow Timberlands: one per remaining expedition (3–9).
// Pure data, shared by the rules (campaign.js), the maps (maps.js) and the painters (themed.js, creatures.js).
//
// Each theme: its look (palette, far layer, props), the names of its four stages, and five enemies by role:
//   s small and weak · m mid · f fast · h heavy · b boss.  Each enemy reuses a creature's art (base) with a colour filter.

export const THEME_ORDER = ['quarry', 'caves', 'mines', 'forge', 'peaks', 'catacombs', 'hoard'];

export const THEMES = Object.freeze({
  quarry: {
    mission: 'Bronze Quarry', icon: '⛏', blurb: 'Foremen vanished and the spoil heaps began to walk. Dig the quarry out.',
    stages: ['The Quarry Road', 'The Cutting Floor', 'The Spoil Heaps', 'The Deep Cut'],
    look: { sky: ['#6b5a52', '#c98a52', '#f0c080'], far: 'rgba(110,80,64,0.6)', farKind: 'mesas', props: 'rocks', prop: '#8a6a4a', ground: ['#7a5a3a', '#2e2016'], edge: ['#d2a566', '#f0cf90'], plat: ['#3d2d22', '#8c6a48', '#c49a68'], mist: 'rgba(240,200,150,0.3)', glow: null },
    enemies: {
      s: ['Pebble Imp', 'sprite', 'hue-rotate(-120deg) saturate(0.6)', '#c9a070'],
      m: ['Ore Boar', 'boar', 'hue-rotate(-20deg) saturate(0.8) brightness(0.9)', '#b07a4a'],
      f: ['Pickaxe Husk', 'stalker', 'hue-rotate(20deg) saturate(0.5) brightness(0.9)', '#a89070'],
      h: ['Slag Brute', 'brute', 'hue-rotate(-25deg) saturate(0.8) brightness(0.8)', '#8a5a3a'],
      b: ['Quarry Titan', 'warden', 'hue-rotate(-60deg) saturate(0.8) brightness(0.9)', '#c28a4a'],
    },
  },
  caves: {
    mission: 'Smugglers\' Caves', icon: '🕳', blurb: 'Lantern light deep under the cliffs: a smugglers\' den that something else has claimed.',
    stages: ['The Sea Cave Mouth', 'The Contraband Hall', 'The Flooded Gallery', 'The Captain\'s Vault'],
    look: { sky: ['#0f1a22', '#1d3a40', '#2f5a55'], far: 'rgba(6,16,20,0.85)', farKind: 'stalactites', props: 'crates', prop: '#6a4a2e', ground: ['#2f3d3a', '#0e1614'], edge: ['#5f8a7a', '#9fc8b4'], plat: ['#2a1c10', '#7a5530', '#b08850'], mist: 'rgba(120,200,180,0.2)', glow: 'rgba(255,190,90,0.3)' },
    enemies: {
      s: ['Cave Skitter', 'sprite', 'hue-rotate(60deg) saturate(0.5) brightness(0.8)', '#7fb0a0'],
      m: ['Brine Boar', 'boar', 'hue-rotate(150deg) saturate(0.7) brightness(0.8)', '#5a8a9a'],
      f: ['Cutlass Husk', 'stalker', 'hue-rotate(180deg) saturate(0.6) brightness(0.85)', '#6a9aa8'],
      h: ['Barnacle Brute', 'brute', 'hue-rotate(120deg) saturate(0.6) brightness(0.75)', '#4a7a6a'],
      b: ['The Drowned Captain', 'warden', 'hue-rotate(110deg) saturate(0.7) brightness(0.75)', '#3a7a80'],
    },
  },
  mines: {
    mission: 'Ironfang Mines', icon: '⚒', blurb: 'The iron veins are alive with cold fangs. Follow the rails down.',
    stages: ['The Mine Entrance', 'The Rail Yard', 'The Collapsed Shaft', 'The Ironfang Lode'],
    look: { sky: ['#1a1e28', '#38405a', '#58607a'], far: 'rgba(14,16,24,0.8)', farKind: 'columns', props: 'rocks', prop: '#58607a', ground: ['#464a58', '#14161e'], edge: ['#8a93aa', '#c4cce0'], plat: ['#22242c', '#6a5a48', '#9a8a70'], mist: 'rgba(150,160,190,0.25)', glow: null },
    enemies: {
      s: ['Rust Mite', 'sprite', 'hue-rotate(-150deg) saturate(0.5) brightness(0.85)', '#a08070'],
      m: ['Iron Boar', 'boar', 'hue-rotate(200deg) saturate(0.35) brightness(0.8)', '#7a8090'],
      f: ['Fang Stalker', 'stalker', 'hue-rotate(200deg) saturate(0.4) brightness(0.9)', '#8a94a8'],
      h: ['Ironfang Brute', 'brute', 'hue-rotate(190deg) saturate(0.35) brightness(0.8)', '#6a7488'],
      b: ['The Ironfang', 'warden', 'hue-rotate(200deg) saturate(0.4) brightness(0.8)', '#8a9ab8'],
    },
  },
  forge: {
    mission: 'Cinder Forge Ruins', icon: '🌋', blurb: 'The old forge still burns. What it makes now is not a weapon.',
    stages: ['The Ash Road', 'The Slag Channels', 'The Broken Bellows', 'The Great Furnace'],
    look: { sky: ['#1a0a0a', '#5a1a10', '#d2531e'], far: 'rgba(30,10,8,0.85)', farKind: 'spires', props: 'rocks', prop: '#2a1a18', ground: ['#3a2420', '#120808'], edge: ['#e0662a', '#ffb060'], plat: ['#16100e', '#4a4a52', '#8a8a96'], mist: 'rgba(255,120,50,0.25)', glow: 'rgba(255,110,40,0.4)' },
    enemies: {
      s: ['Ember Wisp', 'sprite', 'hue-rotate(-125deg) saturate(1.3) brightness(1.1)', '#ff8a40'],
      m: ['Cinder Boar', 'boar', 'hue-rotate(-30deg) saturate(1) brightness(0.75)', '#d0502a'],
      f: ['Slag Stalker', 'stalker', 'hue-rotate(-10deg) saturate(1.1) brightness(0.9)', '#e06a30'],
      h: ['Forge Golem', 'brute', 'hue-rotate(-40deg) saturate(0.9) brightness(0.6) contrast(1.2)', '#b03a20'],
      b: ['The Cinder King', 'warden', 'hue-rotate(-90deg) saturate(1.2) brightness(0.85)', '#e0502a'],
    },
  },
  peaks: {
    mission: 'Silverveil Peaks', icon: '🏔', blurb: 'A veil of silver frost hangs on the summit, and the wind has teeth.',
    stages: ['The Frozen Pass', 'The Icefall', 'The Wind Ledges', 'The Silver Summit'],
    look: { sky: ['#7aa2d8', '#bcd6f0', '#eef6ff'], far: 'rgba(150,180,215,0.7)', farKind: 'peaks', props: 'rocks', prop: '#9ab4cc', ground: ['#dbe8f5', '#8aa4c0'], edge: ['#ffffff', '#f4faff'], plat: ['#5a7090', '#b8d0e8', '#ffffff'], mist: 'rgba(255,255,255,0.4)', glow: null },
    enemies: {
      s: ['Frost Sprite', 'sprite', 'hue-rotate(40deg) saturate(0.6) brightness(1.2)', '#bfe6ff'],
      m: ['Snow Boar', 'boar', 'hue-rotate(160deg) saturate(0.25) brightness(1.3)', '#dfe8f4'],
      f: ['Rime Stalker', 'stalker', 'hue-rotate(170deg) saturate(0.5) brightness(1.1)', '#9ac8e8'],
      h: ['Glacier Brute', 'brute', 'hue-rotate(150deg) saturate(0.45) brightness(1)', '#8ab8d8'],
      b: ['The Silverveil Wyrm', 'warden', 'hue-rotate(140deg) saturate(0.35) brightness(1.15)', '#c0d8f0'],
    },
  },
  catacombs: {
    mission: 'Moonlit Catacombs', icon: '🪦', blurb: 'Under the moon the crypts open. The dead are not resting.',
    stages: ['The Crypt Steps', 'The Bone Gallery', 'The Moonwell', 'The Sepulchre'],
    look: { sky: ['#0a0a1a', '#241c46', '#4a3a78'], far: 'rgba(14,10,30,0.85)', farKind: 'arches', props: 'pillars', prop: '#4a4468', ground: ['#38344e', '#100e1c'], edge: ['#7a72a8', '#b4acdc'], plat: ['#1a1630', '#5a5480', '#8e88b8'], mist: 'rgba(150,140,220,0.25)', glow: 'rgba(190,180,255,0.3)' },
    enemies: {
      s: ['Bone Imp', 'sprite', 'hue-rotate(170deg) saturate(0.2) brightness(1.3)', '#e0dcc8'],
      m: ['Grave Hound', 'boar', 'hue-rotate(260deg) saturate(0.4) brightness(0.7)', '#7a6a9a'],
      f: ['Wraith', 'stalker', 'hue-rotate(250deg) saturate(0.6) brightness(0.8)', '#9a8ad0'],
      h: ['Crypt Guardian', 'brute', 'hue-rotate(240deg) saturate(0.3) brightness(0.7)', '#6a6a8a'],
      b: ['The Pale Lich', 'warden', 'hue-rotate(230deg) saturate(0.5) brightness(0.8)', '#8a7ac8'],
    },
  },
  hoard: {
    mission: 'Dragon\'s Hoard', icon: '🐉', blurb: 'Mountains of gold, and the thing that sleeps on top of them is awake.',
    stages: ['The Scorched Approach', 'The Treasure Gallery', 'The Molten Vault', 'The Dragon\'s Throne'],
    look: { sky: ['#140a06', '#3a1c10', '#7a4a1a'], far: 'rgba(24,10,6,0.85)', farKind: 'stalactites', props: 'gold', prop: '#d4a838', ground: ['#4a3418', '#140c06'], edge: ['#e8c050', '#fff0a0'], plat: ['#2a1c0c', '#8a6420', '#e0b840'], mist: 'rgba(255,200,90,0.25)', glow: 'rgba(255,200,80,0.4)' },
    enemies: {
      s: ['Coin Mimic', 'sprite', 'hue-rotate(-100deg) saturate(1.4) brightness(1.15)', '#f0c840'],
      m: ['Wyrmling', 'boar', 'hue-rotate(-50deg) saturate(1) brightness(0.8)', '#c06a30'],
      f: ['Drake Stalker', 'stalker', 'hue-rotate(-30deg) saturate(1.1) brightness(0.9)', '#d08030'],
      h: ['Dragonkin Brute', 'brute', 'hue-rotate(-50deg) saturate(1) brightness(0.65)', '#a04a20'],
      b: ['The Hoard Dragon', 'warden', 'hue-rotate(-80deg) saturate(1.3) brightness(0.9)', '#e8a030'],
    },
  },
});

/** Layout banks for the four stages: [flat/ramps]. Variant i % 3 is used by the i-th themed mission. */
export const LAYOUTS = Object.freeze({
  s1: [
    { ground: [[[0, 675], [300, 675], [400, 640], [520, 640], [600, 675], [1280, 675]]], platforms: [[[100, 560], [330, 500]], [[430, 430], [700, 430]], [[760, 360], [1000, 420]], [[1020, 520], [1200, 520]]] },
    { ground: [[[0, 675], [500, 675], [640, 600], [760, 600], [900, 675], [1280, 675]]], platforms: [[[150, 540], [400, 540]], [[300, 420], [520, 380]], [[880, 470], [1100, 470]], [[1000, 350], [1200, 310]]] },
    { ground: [[[0, 675], [380, 675], [470, 650], [560, 675], [1280, 675]]], platforms: [[[120, 540], [380, 470]], [[470, 400], [760, 400]], [[800, 430], [1060, 540]], [[900, 330], [1130, 330]]] },
  ],
  s2: [
    { ground: [[[0, 675], [400, 675], [480, 640], [600, 640], [680, 675], [1100, 675], [1200, 620], [1350, 620], [1450, 675], [2000, 675]]], platforms: [[[120, 540], [360, 480]], [[440, 420], [700, 420]], [[760, 500], [1000, 560]], [[900, 380], [1180, 340]], [[1240, 470], [1500, 470]], [[1560, 410], [1800, 500]], [[1650, 320], [1900, 320]]] },
    { ground: [[[0, 675], [700, 675], [800, 640], [1000, 640], [1100, 675], [1500, 675], [1580, 650], [1700, 650], [1780, 675], [2000, 675]]], platforms: [[[200, 540], [460, 540]], [[540, 440], [820, 400]], [[880, 520], [1140, 520]], [[1180, 400], [1440, 460]], [[1480, 540], [1700, 540]], [[1560, 330], [1800, 330]], [[1800, 450], [1950, 400]]] },
    { ground: [[[0, 675], [520, 675], [600, 630], [740, 630], [820, 675], [1240, 675], [1320, 640], [1460, 640], [1540, 675], [2000, 675]]], platforms: [[[160, 560], [440, 470]], [[520, 400], [800, 400]], [[880, 470], [1160, 560]], [[1040, 340], [1260, 300]], [[1300, 420], [1560, 420]], [[1640, 440], [1900, 540]], [[1700, 330], [1900, 330]]] },
  ],
  s3: [
    { ground: [[[0, 675], [380, 675], [460, 620], [820, 620], [900, 675], [1280, 675]]], platforms: [[[80, 540], [300, 540]], [[300, 420], [560, 380]], [[560, 300], [720, 300]], [[740, 380], [980, 420]], [[980, 520], [1200, 520]]] },
    { ground: [[[0, 640], [300, 640], [380, 675], [900, 675], [980, 640], [1280, 640]]], platforms: [[[60, 520], [280, 440]], [[420, 540], [860, 540]], [[520, 420], [760, 420]], [[1000, 440], [1220, 520]], [[600, 310], [680, 310]]] },
    { ground: [[[0, 620], [240, 620], [330, 675], [950, 675], [1040, 620], [1280, 620]]], platforms: [[[100, 500], [330, 420]], [[420, 520], [860, 520]], [[470, 380], [640, 340]], [[700, 340], [820, 380]], [[950, 420], [1180, 500]]] },
  ],
  boss: [
    { ground: [[[0, 675], [1280, 675]]], platforms: [[[100, 540], [330, 540]], [[950, 540], [1180, 540]], [[360, 420], [640, 370]], [[640, 370], [920, 420]]] },
    { ground: [[[0, 675], [1280, 675]]], platforms: [[[80, 560], [300, 480]], [[980, 480], [1200, 560]], [[400, 420], [880, 420]], [[560, 300], [720, 300]]] },
    { ground: [[[0, 675], [1280, 675]]], platforms: [[[100, 560], [360, 470]], [[920, 470], [1180, 560]], [[440, 360], [840, 360]]] },
  ],
});
export const STAGE_FRAME = Object.freeze({
  s1: { width: 1280, spawns: [90, 150, 210, 270], enemySpawns: [700, 900, 1000, 800, 1100, 640], waypoint: { x: 1190, w: 150 } },
  s2: { width: 2000, spawns: [90, 150, 210, 270], enemySpawns: [800, 1000, 1200, 1400, 1650, 1100], waypoint: { x: 1900, w: 150 } },
  s3: { width: 1280, spawns: [80, 140, 200, 250], enemySpawns: [600, 700, 800, 500, 900, 1050], waypoint: { x: 1190, w: 150 } },
  boss: { width: 1280, spawns: [150, 220, 290, 360], enemySpawns: [900], waypoint: null },
});
