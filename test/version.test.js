import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { VERSION } from '../src/version.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('src/version.js matches package.json', () => {
  assert.equal(VERSION, JSON.parse(read('package.json')).version);
});

test('index.html cache-busts every script and the stylesheet with the current version', () => {
  const html = read('index.html');
  const map = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]).imports;
  const files = readdirSync(new URL('../src', import.meta.url), { recursive: true })
    .filter((f) => f.endsWith('.js'))
    .map((f) => f.replaceAll('\\', '/'));
  for (const f of files) assert.equal(map[`./src/${f}`], `./src/${f}?v=${VERSION}`, `src/${f} is missing from the import map or has an old version`);
  assert.equal(Object.keys(map).length, files.length, 'import map lists files that no longer exist');
  assert.ok(html.includes(`styles.css?v=${VERSION}`), 'stylesheet version');
});
