// Audio state without a browser: the master level, a mute that survives a reload, and the rule that
// nothing makes a sound until start() runs from a click.
import test from 'node:test';
import assert from 'node:assert/strict';

// No real clock: start() would otherwise keep the scheduler interval alive for the whole run.
globalThis.setInterval = () => 0;

const disk = new Map();
globalThis.localStorage = {
  getItem: k => (disk.has(k) ? disk.get(k) : null),
  setItem: (k, v) => disk.set(k, String(v)),
};

const cries = [];
globalThis.window = {
  Audio: class {
    constructor(src) {
      this.src = src;
      this.volume = 1;
      cries.push(this);
    }
    play() {
      return Promise.resolve();
    }
  },
};

function fakeContext() {
  const gains = [];
  const ctx = {
    currentTime: 0,
    sampleRate: 8000,
    destination: { name: 'speakers' },
    createGain() {
      const g = {
        gain: { value: 1, setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        wired: [],
        connect(n) {
          this.wired.push(n);
          return n;
        },
      };
      gains.push(g);
      return g;
    },
    createBuffer: (ch, len) => ({ getChannelData: () => new Float32Array(len) }),
    createPeriodicWave: () => ({}),
  };
  return { ctx, gains };
}

let context;
globalThis.AudioContext = function () {
  context = fakeContext();
  return context.ctx;
};

const { Audio } = await import('../public/js/audio.js');

const boot = () => {
  const a = new Audio();
  a.start();
  return a;
};

test('the mute flag is written to storage and read back on the next load', () => {
  disk.clear();
  const a = new Audio();
  assert.equal(a.on, true, 'sound is on for a fresh browser');
  assert.equal(a.toggle(), false);
  assert.equal(disk.get('pokeio-mute'), '1');
  assert.equal(new Audio().on, false, 'a reload keeps the player muted');
  assert.equal(new Audio().toggle(), true);
  assert.equal(disk.get('pokeio-mute'), '0');
});

test('a muted start brings the master gain to zero and unmuting restores the saved level', () => {
  disk.clear();
  disk.set('pokeio-mute', '1');
  disk.set('pokeio-volume', '0.4');
  const a = boot();
  assert.equal(a.master.gain.value, 0, 'muted master is silent');
  a.toggle();
  assert.equal(a.master.gain.value, 0.4, 'the saved level comes back after unmuting');
});

test('there is exactly one master gain between every channel and the speakers', () => {
  disk.clear();
  const a = boot();
  const { gains, ctx } = context;
  const toSpeakers = gains.filter(g => g.wired.includes(ctx.destination));
  assert.equal(toSpeakers.length, 1, 'only the master gain reaches the destination');
  assert.equal(toSpeakers[0], a.master);
  for (const g of [a.music, a.sfx]) {
    assert.ok(g.wired.includes(a.master), 'music and sfx feed the master');
    assert.ok(!g.wired.includes(ctx.destination), 'no channel bypasses the master');
  }
  a.setVolumes(0.5, 1);
  assert.ok(a.music.gain.value <= a.master.gain.value, 'the master caps the channels');
});

test('the master level is applied immediately and persisted', () => {
  disk.clear();
  const a = boot();
  assert.equal(a.setVolume(0.25), 0.25);
  assert.equal(a.master.gain.value, 0.25);
  assert.equal(disk.get('pokeio-volume'), '0.25');
  assert.equal(new Audio().volume, 0.25, 'the next load starts at the saved level');
  assert.equal(a.setVolume(9), 1, 'values are clamped to 0..1');
  assert.equal(a.setVolume(-3), 0);
});

test('no sound is produced before the first gesture', () => {
  disk.clear();
  cries.length = 0;
  const a = new Audio();
  a.cry(25);
  a.play('lvl');
  assert.equal(cries.length, 0, 'a cry needs start(), and start() only runs from a click');
  assert.equal(a.ctx, undefined);
  a.start();
  a.cry(25);
  assert.equal(cries.length, 1, 'after the gesture the cry plays through the master level');
  assert.ok(Math.abs(cries[0].volume - 0.35) < 1e-9, 'default level 0.5 is applied to the element volume');
  assert.equal(cries[0].src, '/cries/25.ogg');
  a.toggle();
  a.cry(7);
  assert.equal(cries.length, 1, 'muting silences cries too');
});
