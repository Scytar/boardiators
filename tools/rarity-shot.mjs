// Takes a screenshot of every item rarity (border + glow) on the character page.
//
//   node tools/rarity-shot.mjs [output.png]        (needs Playwright: it is not a dependency of the game)
//
// It starts a throw-away in-memory server, creates an account with one item of each
// rarity (plus a worn one of each in the equipment slots) and photographs the page.

import { createGameServer } from '../server/index.js';
import { RARITY_IDS } from '../src/arena/items.js';

const out = process.argv[2] ?? 'rarities.png';
import { createRequire } from 'node:module';
// ESM does not use NODE_PATH, so fall back to the global install when it is not a local package
const need = createRequire(import.meta.url);
let pw;
try { pw = need('playwright'); } catch { pw = need(need('node:child_process').execSync('npm root -g').toString().trim() + '/playwright'); }
const { chromium } = pw;

const server = createGameServer({ port: 0, log: () => {} });
const port = await server.listen();
const user = server.db.signUp('Rarities', 'secret pass r');
const id = user.id;
// one item per rarity in the bag, and one of each rarity worn (a different slot for each)
const pairs = [['hands_1', 'hands'], ['head_1', 'head'], ['body_1', 'body'], ['legs_1', 'legs'], ['feet_1', 'feet']];
RARITY_IDS.forEach((rarity, i) => {
  const [def, slot] = pairs[i % pairs.length];
  server.db.equip(id, server.db.grantItem(id, { def, rarity }).id, slot);
  server.db.grantItem(id, { def: pairs[(i + 1) % pairs.length][0], rarity });
});

const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 })).newPage();
await page.goto(`http://localhost:${port}`);
await page.fill('#login-user', 'Rarities');
await page.fill('#login-pass', 'secret pass r');
await page.click('#login-btn');
await page.waitForSelector('#account-user:not([hidden])');
await page.click('#create');
await page.waitForSelector('#lobby-code:not(:empty)');
await page.keyboard.press('c');
await page.waitForSelector('#sheet-side .item-row[data-rarity]');
await page.waitForTimeout(3500); // the welcome toast fades
const seen = await page.$$eval('[data-rarity]', (els) => [...new Set(els.map((e) => e.dataset.rarity))]);
console.log('rarities on the page:', seen.join(', '));
await page.screenshot({ path: out });
console.log('saved', out);
await browser.close();
await server.close();
if (RARITY_IDS.some((r) => !seen.includes(r))) {
  console.error('missing rarities in the screenshot!');
  process.exit(1);
}
