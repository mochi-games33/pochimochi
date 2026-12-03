import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { inflateSync } from 'node:zlib';

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root));
const html = read('index.html').toString();
const worker = read('sw.js').toString();
const manifestText = read('manifest.webmanifest').toString();
const manifest = JSON.parse(manifestText);
const relativeFile = path => {
  assert.match(path, /^\.\//);
  const url = new URL(path, root);
  assert.ok(url.href.startsWith(root.href));
  assert.ok(path === './' ? statSync(url).isDirectory() : statSync(url).isFile(), path);
};

test('manifest and HTML reference local files with the expected PWA settings', () => {
  const { icons, ...settings } = manifest;
  assert.deepEqual(settings, {
    name: 'ぽちもち', short_name: 'ぽちもち', lang: 'ja', id: './', start_url: './',
    scope: './', display: 'standalone', orientation: 'portrait',
    theme_color: '#f7e1e4', background_color: '#f7e1e4',
  });
  for (const key of ['id', 'start_url', 'scope']) relativeFile(settings[key]);
  assert.deepEqual(icons, [
    { src: './icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: './icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: './icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ]);
  for (const icon of icons) relativeFile(icon.src);
  for (const [, path] of html.matchAll(/(?:href="|url\(")([^"]+)"/g)) relativeFile(path);
  relativeFile(html.match(/serviceWorker\.register\('([^']+)'\)/)[1]);
  for (const source of [html, worker, manifestText]) {
    assert.doesNotMatch(source, /https?:\/\/|(?:["'`]|url\(\s*)\/\/[\w.-]+/i);
  }
});

test('icons are opaque RGB PNGs at the specified sizes with safe maskable artwork', () => {
  const apple = { src: './icons/apple-touch-icon.png', sizes: '180x180' };
  for (const { src, sizes, purpose } of [...manifest.icons, apple]) {
    const png = read(src), [width, height] = sizes.split('x').map(Number);
    assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.equal(png.toString('ascii', 12, 16), 'IHDR');
    assert.equal(png.readUInt32BE(16), width);
    assert.equal(png.readUInt32BE(20), height);
    assert.equal(png[24], 8);
    assert.equal(png[25], 2);
    const compressed = [];
    for (let i = 8; i < png.length;) {
      const length = png.readUInt32BE(i), type = png.toString('ascii', i + 4, i + 8);
      assert.notEqual(type, 'tRNS');
      if (type === 'IDAT') compressed.push(png.subarray(i + 8, i + 8 + length));
      i += 12 + length;
    }
    const pixels = inflateSync(Buffer.concat(compressed)), stride = width * 3 + 1;
    assert.equal(pixels.length, height * stride);
    if (purpose === 'maskable') {
      const bg = pixels.subarray(1, 4);
      let artwork = 0;
      for (let y = 0; y < height; y++) {
        assert.equal(pixels[y * stride], 0);
        for (let x = 0; x < width; x++) {
          const i = y * stride + 1 + x * 3;
          if (pixels.subarray(i, i + 3).equals(bg)) continue;
          artwork++;
          assert.ok(Math.hypot(x + .5 - width / 2, y + .5 - height / 2) <= width * .4);
        }
      }
      assert.ok(artwork > 0);
    }
  }
});

const scope = 'https://user.github.io/pochimochi/';
const address = path => new URL(path, scope).href;
const response = (body, fields = {}) => ({
  body, ok: true, redirected: false, type: 'basic', ...fields,
  clone() { return { ...this }; },
});

function bootWorker() {
  const listeners = new Map(), entries = new Map(), calls = [], deleted = [];
  const keys = new Set(['pochimochi-v2.3', 'another-app-v1', 'pochimochiish-v1']);
  let network = url => response(url);
  runInNewContext(worker, {
    URL,
    self: { registration: { scope }, addEventListener: (name, handler) => listeners.set(name, handler) },
    caches: {
      async open(key) {
        keys.add(key);
        return {
          match: async url => entries.get(url),
          put: async (url, value) => entries.set(url, value),
        };
      },
      keys: async () => [...keys],
      async delete(key) { deleted.push(key); return keys.delete(key); },
    },
    async fetch(request, options) {
      const url = request.url ?? request;
      calls.push({ url, cache: options.cache });
      return network(url);
    },
  }, { filename: 'sw.js' });
  const dispatch = (name, request) => {
    const event = {
      request,
      waitUntil(promise) { this.done = promise; },
      respondWith(promise) { this.result = promise; },
    };
    listeners.get(name)(event);
    return event;
  };
  return {
    entries, calls, deleted, setNetwork: handler => { network = handler; },
    dispatch,
    fetch: (path, fields = {}) => dispatch('fetch', {
      url: address(path), method: 'GET', mode: 'same-origin', ...fields,
    }),
  };
}

test('worker precaches existing shell files and removes only obsolete app caches', async () => {
  const sw = bootWorker();
  await sw.dispatch('install').done;
  const paths = [...sw.entries.keys()].map(url => './' + url.slice(scope.length));
  assert.deepEqual(paths, [
    './', './index.html', './manifest.webmanifest', './icons/icon-192.png',
    './icons/icon-512.png', './icons/maskable-512.png', './icons/apple-touch-icon.png',
    './fonts/DotGothic16-Regular.ttf',
  ]);
  for (const path of paths) relativeFile(path);
  assert.ok(sw.calls.every(call => call.cache === 'reload'));
  await sw.dispatch('activate').done;
  assert.deepEqual(sw.deleted, ['pochimochi-v2.3']);
});

test('cached launch returns immediately and refreshes for the next launch', async () => {
  const sw = bootWorker();
  await sw.dispatch('install').done;
  let release;
  sw.setNetwork(() => new Promise(resolve => { release = resolve; }));
  const first = sw.fetch('./', { mode: 'navigate' });
  assert.equal((await first.result).body, address('index.html'));
  assert.equal(typeof release, 'function');
  release(response('new index'));
  await first.done;
  assert.equal(sw.calls.at(-1).cache, 'no-cache');
  sw.setNetwork(() => { throw new Error('offline'); });
  for (const path of ['./?source=home', 'index.html?source=home', 'missing?source=home']) {
    const event = sw.fetch(path, { mode: 'navigate' });
    assert.equal((await event.result).body, 'new index');
    await event.done;
  }
});

test('worker ignores POST, cross-origin and sibling paths and only caches eligible responses', async () => {
  const sw = bootWorker();
  for (const event of [
    sw.fetch('./', { method: 'POST' }), sw.fetch('https://other.example/'),
    sw.fetch('../sibling/'), sw.fetch('../pochimochi-other/'),
  ]) {
    assert.equal(event.result, undefined);
    assert.equal(event.done, undefined);
  }
  assert.equal(sw.calls.length, 0);
  for (const fields of [{ ok: false }, { redirected: true }, { type: 'opaque' }]) {
    const rejected = response('uncacheable', fields);
    sw.setNetwork(() => rejected);
    const event = sw.fetch('new.png');
    assert.equal(await event.result, rejected);
    await event.done;
    assert.equal(sw.entries.has(address('new.png')), false);
  }
  sw.setNetwork(() => response('cached'));
  const event = sw.fetch('new.png');
  assert.equal((await event.result).body, 'cached');
  await event.done;
  sw.setNetwork(() => response('error', { ok: false }));
  const repeat = sw.fetch('new.png');
  assert.equal((await repeat.result).body, 'cached');
  await repeat.done;
  assert.equal(sw.entries.get(address('new.png')).body, 'cached');
});

test('animation runs at 60 ticks per second across refresh rates and caps or discards backlog', () => {
  const code = html.match(/const TICK=1000\/60;[\s\S]*?\n}\);/)[0];
  function boot() {
    let frame, visibility, now = 0;
    const state = { anim: 0, modeT: 650, mode: 'joy', speed: 1, draws: 0, updates: 0,
      saves: 0, santas: 0, steps: 0, document: { hidden: false }, st: { stage: 'egg' },
      performance: { now: () => now }, requestAnimationFrame: fn => { frame = fn; },
      addEventListener: (name, fn) => { visibility = fn; },
      draw: () => state.draws++, ui: () => state.updates++, step: () => state.steps++,
      save: () => state.saves++, santaCheck: () => state.santas++, catchUp: () => 0,
      renderAsk() {},
    };
    runInNewContext(code, state, { filename: 'index.html' });
    return {
      state,
      advance: time => { now = time; frame(time); },
      hide: (hidden, time) => { now = time; state.document.hidden = hidden; visibility(); },
    };
  }
  const ticks = [];
  for (const hz of [60, 120]) {
    const game = boot();
    for (let i = 1; i <= hz * 10; i++) game.advance(i * 1000 / hz - (i % 2 ? .3 : 0));
    const { anim, modeT, draws, updates, saves, santas } = game.state;
    assert.ok(Math.abs(anim - 600) <= 1);
    ticks.push(anim);
    assert.equal(modeT, 650 - anim);
    assert.equal(draws, Math.floor(anim / 3));
    assert.equal(updates, draws);
    assert.equal(saves, Math.floor(anim / 300));
    assert.equal(santas, saves);
  }
  assert.ok(Math.abs(ticks[0] - ticks[1]) <= 1);
  const game = boot();
  game.advance(5000);
  assert.equal(game.state.anim, 15);
  assert.equal(game.state.steps, 5);
  game.hide(true, 5000);
  game.advance(7500);
  assert.equal(game.state.anim, 15);
  game.hide(false, 10000);
  game.advance(10005);
  assert.equal(game.state.anim, 15);
  game.advance(10000 + 1000 / 60);
  assert.equal(game.state.anim, 16);
});

test('registration stays inactive on file URLs and handles registration and persistence failures', async () => {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 2);
  const registration = scripts[1][1], calls = [];
  const navigator = {
    serviceWorker: { register(path) { calls.push(path); throw new Error('registration denied'); } },
    storage: { persist() { calls.push('persist'); return Promise.reject(new Error('persistence denied')); } },
  };
  for (const protocol of ['file:', 'https:', 'http:']) {
    calls.length = 0;
    runInNewContext(registration, { location: { protocol }, navigator });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls, protocol === 'file:' ? [] : ['./sw.js', 'persist']);
  }
  runInNewContext(registration, { location: { protocol: 'https:' }, navigator: {} });
});
