import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const end = script.lastIndexOf('}');
const instrumented = script.slice(0, end) + 'globalThis.readState=()=>structuredClone(st);' + script.slice(end);
const MIN = 60_000, HOUR = 60 * MIN;
const KEY = 'pochimochi-v1';
const start = Date.UTC(2026, 0, 1, 12);
const noop = () => {};

function boot(now = start, saved) {
  let frame, elapsed = 0;
  const elements = new Map(), listeners = new Map();
  const storage = new Map([['pochimochi-opt', '{"sound":false}']]);
  if (saved) storage.set(KEY, JSON.stringify(saved));
  const canvas = { clearRect: noop, fillRect: noop };
  const document = {
    hidden: false,
    querySelectorAll: () => [],
    getElementById(id) {
      if (!elements.has(id)) {
        const classes = new Set();
        elements.set(id, {
          getContext: () => canvas,
          classList: {
            add: value => classes.add(value),
            remove: value => classes.delete(value),
            contains: value => classes.has(value),
            toggle(value, force = !classes.has(value)) {
              if (force) classes.add(value);
              else classes.delete(value);
              return force;
            },
          },
        });
      }
      return elements.get(id);
    },
  };
  const context = {
    document, structuredClone,
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
    },
    Date: class extends Date {
      constructor(...args) { super(...(args.length ? args : [now])); }
      static now() { return now; }
    },
    performance: { now: () => elapsed },
    requestAnimationFrame: callback => { frame = callback; },
    addEventListener: (event, callback) => listeners.set(event, callback),
    setTimeout: noop,
    clearTimeout: noop,
  };
  runInNewContext(instrumented, context, { filename: 'index.html' });
  function advance(ms) {
    now += ms;
    elapsed += ms;
  }
  return {
    state: context.readState,
    message: () => document.getElementById('msg').textContent,
    away(ms) {
      document.hidden = true;
      listeners.get('visibilitychange')();
      advance(ms);
      document.hidden = false;
      listeners.get('visibilitychange')();
    },
    live(seconds) {
      for (let i = 0; i < seconds; i++) {
        advance(1000);
        frame(elapsed);
      }
    },
  };
}

const fresh = boot().state();
function pet(overrides) {
  return { ...fresh, stage: 'baby', name: 'テスト', hunger: 4, happy: 4, energy: 4, reason: 4, ...overrides };
}

test('startup caps away time at 8 real hours and advances age and allowance at one tenth speed', () => {
  const saved = pet({ mistakes: 1, babyMis: 1 });
  for (const hours of [8, 9]) {
    const state = boot(start + hours * HOUR, saved).state();
    assert.equal(state.stage, 'childA');
    assert.equal(state.age, 48 * MIN);
    assert.equal(state.wallet, saved.wallet + 4 * 150);
    assert.equal(state.mistakes, saved.mistakes);
    assert.equal(state.babyMis, saved.babyMis);
  }
});

test('hunger reaches zero between 3.5 and 4.1 real hours away', () => {
  assert.ok(boot(start + 3.5 * HOUR, pet()).state().hunger > 0);
  assert.equal(boot(start + 4.1 * HOUR, pet()).state().hunger, 0);
});

for (const [label, condition, counter] of [
  ['starvation', { hunger: 0 }, 'starve'],
  ['sickness', { sick: true }, 'sickT'],
]) {
  test(`8 hours hidden preserve 29 minutes of ${label} until another live minute`, () => {
    const game = boot(start, pet({ ...condition, [counter]: 29 * MIN }));
    game.away(8 * HOUR);
    assert.notEqual(game.state().stage, 'dead');
    assert.equal(game.state()[counter], 29 * MIN);
    game.live(59);
    assert.notEqual(game.state().stage, 'dead');
    game.live(1);
    assert.equal(game.state().stage, 'dead');
  });

  test(`30 live minutes of ${label} still cause death`, () => {
    const game = boot(start, pet(condition));
    game.live(1799);
    assert.notEqual(game.state().stage, 'dead');
    assert.equal(game.state()[counter], 1799 * 1000);
    game.live(1);
    assert.equal(game.state().stage, 'dead');
  });
}

test('away steps reset counters when their conditions have cleared', () => {
  const state = boot(start + 10_000, pet({ starve: MIN, sickT: MIN })).state();
  assert.equal(state.starve, 0);
  assert.equal(state.sickT, 0);
});

test('departure waits for the first live step after a tab returns', () => {
  const game = boot(start, pet({ stage: 'fuwa', age: 179 * MIN }));
  game.away(HOUR);
  assert.equal(game.state().stage, 'fuwa');
  assert.equal(game.state().age, 185 * MIN);
  game.live(1);
  assert.equal(game.state().stage, 'gone');
});

test('zero stats count as baby mistakes only when reached live', () => {
  const saved = pet({ hunger: 0, happy: 0 });
  const away = boot(start + 10_000, saved);
  assert.equal(away.state().mistakes, 0);
  assert.equal(away.state().babyMis, 0);
  const live = boot(start, saved);
  live.live(1);
  assert.equal(live.state().mistakes, 2);
  assert.equal(live.state().babyMis, 2);
});

test('おかえり uses real time at startup and on visibilitychange', () => {
  const saved = pet();
  const startup = boot(start + 2 * MIN, saved);
  assert.match(startup.message(), /^おかえり！/);
  assert.equal(startup.state().age, 12_000);
  const tab = boot(start, saved);
  tab.away(2 * MIN);
  assert.match(tab.message(), /^おかえり！/);
  assert.equal(tab.state().age, 12_000);
});
