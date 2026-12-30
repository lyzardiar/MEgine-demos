// Run with Node.js 22.18+ or 24+. The game scripts run with an in-memory scene and LAN.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import ts from 'typescript';
import { ArenaRuntime } from './assets/Scripts/match/ArenaRuntime.ts';
import { fakePool, fakeScene } from './test-runtime-fixture.mjs';
import forklift from './assets/Scripts/TpsForkliftOrbit.ts';
import { Arena, currentArena } from './assets/Scripts/match/Arena.ts';

const hudUrl = new URL('./assets/Scripts/TpsHud.ts', import.meta.url);
const hudSource = readFileSync(hudUrl, 'utf8');
const sdk = 'data:text/javascript,' + encodeURIComponent(
  'export class Behaviour {} export class Text {} export class Image {} export class Button {} export function component() {} export function serializeField() {}',
);
const hooks = registerHooks({
  resolve(specifier, context, next) {
    return specifier === '@mengine/sdk' ? { url: sdk, shortCircuit: true } : next(specifier, context);
  },
  load(url, context, next) {
    if (url !== hudUrl.href) return next(url, context);
    const { outputText } = ts.transpileModule(hudSource, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true } });
    return { format: 'module', source: outputText, shortCircuit: true };
  },
});
const { default: TpsHud } = await import(hudUrl.href);
hooks.deregister();
const widgetTypes = await import(sdk);
const hudTypes = new Map([...hudSource.matchAll(/@serializeField (\w+): (Text|Image|Button) \| null/g)].map(match => [match[1], widgetTypes[match[2]]]));
const sceneSource = readFileSync(new URL('./assets/scenes/Main.mscene.ron', import.meta.url), 'utf8');
const hudFields = sceneSource.match(/TpsHud\.ts", fields: \[([\s\S]*?)\]\)\]/)[1];
const sceneNames = new Map([...sceneSource.matchAll(/\(stable_id: (\d+), name: "([^"]+)"/g)].map(match => [+match[1], match[2]]));

const STEP = 0.05;
const ADDRESS = '127.0.0.1';
const PORT = 39841;
const GUEST_LIMIT = 3;
const FLOOR = -1.2;
const COVER_Z = 130;
const distance = (a, b) => Math.hypot(...a.map((value, index) => value - b[index]));
const player = (peer, id = peer.state.me) => {
  const result = peer.state.players.find(entry => entry.id === id);
  assert.ok(result, 'Expected player ' + id);
  return result;
};
const scores = state => state.players.map(({ id, kills, deaths }) => ({ id, kills, deaths }));

function lanRoom() {
  let host;
  const clients = new Map();
  const sent = [];
  return {
    sent,
    endpoint() {
      const events = [];
      let id = null;
      const api = {
        address: () => ADDRESS,
        host(port, capacity) {
          assert.equal(port, PORT, 'Host port');
          assert.equal(capacity, GUEST_LIMIT, 'Host guest capacity');
          if (host || id !== null) return 'LAN session is already active';
          host = events;
          id = 0;
          return '';
        },
        join(ip, port) {
          assert.equal(port, PORT, 'Join port');
          if (ip !== ADDRESS) return 'Expected a private or loopback IPv4 address';
          if (id !== null) return 'LAN session is already active';
          if (!host || clients.size === GUEST_LIMIT) {
            events.push(['error', 0, host ? 'Room is full' : 'Connection refused']);
            return '';
          }
          id = [1, 2, 3].find(seat => !clients.has(seat));
          clients.set(id, events);
          host.push(['open', id, '']);
          events.push(['open', 0, '']);
          return '';
        },
        send(peer, message) {
          assert.equal(typeof message, 'string');
          const target = id === 0 ? clients.get(peer) : id !== null && peer === 0 ? host : null;
          if (!target) return 'Peer is unavailable';
          sent.push({ from: id, to: peer, message });
          target.push(['data', id, message]);
          return '';
        },
        poll: () => JSON.stringify(events.splice(0, 16)),
        close() {
          if (id === 0) {
            for (const client of clients.values()) client.push(['close', 0, '']);
            clients.clear();
            host = null;
          } else if (id !== null && clients.get(id) === events) {
            clients.delete(id);
            host?.push(['close', id, '']);
          }
          events.length = 0;
          id = null;
        },
      };
      return api;
    },
  };
}

function simulation(withCover = false) {
  const lan = lanRoom();
  const peers = [];
  return {
    lan,
    add(options = {}, { warmFrames = 0, boltCount = 9, resolveController = (lease, scene) => scene.resolveController(lease) } = {}) {
      const api = lan.endpoint();
      const scene = fakeScene();
      const particles = [];
      let input = { keysDown: [], keysPressed: [], cursorDelta: [0, 0] };
      let actionsPressed = [];
      let covered = withCover;
      let frame = 0;
      const ctx = Object.assign(scene.ctx, {
        getInput: () => input,
        input: { isActionPressed: () => false, wasActionJustPressed: action => actionsPressed.includes(action) },
        raycast3D(origin, direction, length, filter) {
          assert.deepEqual(filter, { layerMask: 1, includeSensors: false });
          const magnitude = Math.hypot(...direction);
          if (magnitude === 0) return null;
          const forward = direction.map(value => value / magnitude);
          const intersect = (axis, plane) => {
            const hit = (plane - origin[axis]) / forward[axis];
            return hit >= 0 && hit <= length ? hit : Infinity;
          };
          const floor = forward[1] < 0 ? intersect(1, FLOOR) : Infinity;
          const cover = covered ? intersect(2, COVER_Z) : Infinity;
          const toi = Math.min(floor, cover);
          return Number.isFinite(toi) ? { toi, point: origin.map((value, index) => value + toi * forward[index]) } : null;
        },
        setAnimatorInt() {},
        stopParticles3D() {},
        playParticles3D: id => particles.push({ id, frame }),
        audio: { playOneShot2D() {} },
        log: { info() {}, warn() {} },
        time: { elapsed: 0, frame: 0 },
      });
      const bodyPool = fakePool(ctx, Array.from({ length: 9 }, (_, i) => scene.id('CharacterBody_' + i)));
      const boltPool = fakePool(ctx, Array.from({ length: boltCount }, (_, i) => scene.id('Bolt_' + i)));
      const avatars = scene.avatars(warmFrames);
      const nodes = Object.fromEntries(Object.entries({ camera: 'MainCamera', jumpSound: 'SfxJump', hitSound: 'SfxHit', shootSound: 'SfxShoot', impactFx: 'BulletImpactSparks', muzzleLight: 'MuzzleFlashLight' }).map(([property, name]) => [property, scene.id(name)]));
      const runtime = new ArenaRuntime(api, bodyPool, avatars.pools, boltPool, nodes, avatars.resolve, lease => resolveController(lease, scene));
      const state = runtime.game;
      Object.assign(state, options);
      const peer = {
        state,
        api,
        destroy: () => runtime.dispose(ctx),
        bodyPool, boltPool, avatarPools: avatars.pools,
        trace: scene.trace,
        keys: [],
        keysPressed: [],
        actionsPressed: [],
        cursorDelta: [0, 0],
        get frame() { return frame; },
        setCover: enabled => { covered = enabled; },
        transform: scene.transform,
        visible: scene.visible,
        particleFrames: name => particles.filter(event => event.id.lo === scene.id(name).lo).map(event => event.frame),
        update(fixedSteps = 3) {
          input = { keysDown: peer.keys, keysPressed: peer.keysPressed, cursorDelta: peer.cursorDelta };
          actionsPressed = peer.actionsPressed;
          peer.keysPressed = [];
          peer.actionsPressed = [];
          peer.cursorDelta = [0, 0];
          frame++;
          ctx.time.elapsed += STEP;
          ctx.time.frame = frame;
          for (let i = 0; i < fixedSteps; i++) {
            runtime.fixedUpdate(ctx, 1 / 60);
            scene.stepPhysics({ floor: FLOOR, cover: covered ? COVER_Z : undefined });
          }
          runtime.update(ctx, STEP);
        },
      };
      peers.push(peer);
      return peer;
    },
    step(frames = 1) {
      for (let frame = 0; frame < frames; frame++) for (const peer of peers) peer.update();
    },
    until(condition, seconds, message) {
      for (let frame = 0; frame < Math.ceil(seconds / STEP) && !condition(); frame++) this.step();
      assert.ok(condition(), message);
    },
  };
}

function startSolo(bots, minutes, { cover = false } = {}) {
  const session = simulation(cover);
  const solo = session.add({ role: 'solo', bots, minutes });
  session.step();
  solo.state.command = 'start';
  session.step();
  assert.equal(solo.state.phase, 'playing');
  return { session, solo };
}

function startLobby(minutes = 1) {
  const session = simulation();
  const host = session.add({ role: 'host', minutes, command: 'start' });
  session.step();
  assert.equal(host.state.phase, 'lobby');
  host.state.command = 'start';
  session.step();
  assert.equal(host.state.phase, 'lobby', 'A room needs at least two players');
  const guest = session.add({ role: 'client', ip: ADDRESS, command: 'start' });
  session.until(() => guest.state.phase === 'lobby', 2, 'Guest received a lobby snapshot');
  assert.equal(guest.state.me, 1);
  assert.equal(guest.state.minutes, minutes);
  for (const peer of [host, guest]) assert.deepEqual(peer.state.players.map(p => p.id), [0, 1]);
  return { session, host, guest };
}

function startMatch(session, host, guest) {
  guest.state.command = 'start';
  session.step(4);
  assert.equal(host.state.phase, 'lobby', 'Only the host can start a match');
  assert.equal(guest.state.phase, 'lobby');
  host.state.command = 'start';
  session.until(() => host.state.phase === 'playing' && guest.state.phase === 'playing', 2, 'Both peers started');
}

function mountHud() {
  const panel = new TpsHud();
  const nodes = new Map();
  const live = id => {
    const node = nodes.get(id.lo);
    return node?.id.hi === id.hi ? node : null;
  };
  const fieldEntity = lo => {
    const id = { lo, hi: 0 };
    nodes.set(lo, { id, name: sceneNames.get(lo) });
    return id;
  };
  for (const [, field, kind, value] of hudFields.matchAll(/\(name: "(\w+)", value: (EntityRef|EntityList)\(([^\r\n]+)\)\),/g)) {
    const ids = [...value.matchAll(/Entity\((\d+)\)/g)].map(match => fieldEntity(+match[1]));
    if (kind === 'EntityList') {
      panel[field] = ids;
      continue;
    }
    const entity = ids[0];
    const Type = hudTypes.get(field);
    panel[field] = Type ? Object.assign(new Type(), {
      gameObject: { entity, getComponent(requested) {
        const component = live(entity)?.component;
        return component instanceof requested ? component : null;
      } },
    }) : entity;
    if (Type) nodes.get(entity.lo).component = panel[field];
  }
  const ctx = {
    entity: { lo: 61, hi: 0 },
    getNodeInfo: live,
    findEntityByName() { assert.fail('HUD must update its serialized targets'); },
    setText: (id, text) => Object.assign(live(id), { text }),
    setActive: (id, active) => Object.assign(live(id), { active }),
    setImageColor: (id, color) => Object.assign(live(id), { color }),
    getInput: () => ({ keysDown: [], keysPressed: [] }),
    setCanvasFocus() {},
    consumeCanvasInput() { this.consumed++; },
    consumed: 0,
  };
  return {
    nodes, ctx, panel,
    action(command) {
      panel.onCanvasAction(ctx, command);
      panel.onUpdate(ctx, STEP);
    },
  };
}

test('solo timed replays return combat leases and dispose every pool', () => {
  const { session, solo } = startSolo(4, 1);
  const pools = [solo.bodyPool, solo.boltPool, ...solo.avatarPools];
  const disposed = [];
  for (const pool of pools) {
    const dispose = pool.dispose;
    pool.dispose = ctx => { disposed.push(pool); return dispose.call(pool, ctx); };
  }
  for (let round = 1; round <= 3; round++) {
    assert.equal(solo.state.round, round);
    assert.equal(solo.state.players.length, 5);
    assert.ok(solo.state.players.every(player => player.hp === 100 && player.kills === 0 && player.deaths === 0));
    assert.equal(solo.bodyPool.activeCount, 5);
    assert.equal(solo.avatarPools.reduce((count, pool) => count + pool.activeCount, 0), 5);
    solo.keysPressed = ['F'];
    session.step();
    session.until(() => solo.state.phase === 'results', 61, `Round ${round} did not reach results`);
    assert.equal(solo.state.standings.length, 5);
    assert.equal(solo.bodyPool.activeCount, 0);
    assert.equal(solo.boltPool.activeCount, 0);
    assert.deepEqual(solo.avatarPools.map(pool => pool.activeCount), [1, 0, 0, 0, 0, 0, 0, 0, 0]);
    if (round === 3) break;
    solo.state.command = 'start';
    session.step();
  }
  solo.state.command = 'leave';
  session.step();
  assert.equal(solo.state.phase, 'menu');
  assert.equal(solo.state.players.length, 0);
  solo.destroy();
  assert.equal(disposed.length, pools.length);
  assert.ok(pools.every(pool => disposed.includes(pool) && pool.activeCount === 0));
});

test('start waits for the dynamic roster to finish warming', () => {
  const solo = simulation().add({ bots: 1, command: 'start' }, { warmFrames: 3 });
  for (let i = 0; i < 2; i++) {
    solo.update();
    assert.equal(solo.state.canStart, false);
    assert.equal(solo.state.phase, 'menu');
    assert.equal(solo.bodyPool.activeCount, 0);
    assert.equal(solo.avatarPools[0].activeCount, 1);
  }
  solo.state.command = 'start';
  solo.update();
  assert.equal(solo.state.phase, 'playing');
  assert.equal(solo.bodyPool.activeCount, 2);
  assert.equal(solo.avatarPools[1].activeCount, 1);
});

test('fixed simulation reads all bodies before moving and consumes a buffered input once', () => {
  const { solo } = startSolo(1, 0);
  const p = player(solo);
  const [x, floor, z] = p.pos;
  const yaw = p.yaw;
  solo.actionsPressed = ['Gameplay/Jump', 'Gameplay/PrimaryFire'];
  solo.cursorDelta = [20, 0];
  solo.update(0);
  assert.deepEqual(p.pos, [x, floor, z]);
  assert.equal(p.weapon.shots, 0);
  solo.trace.length = 0;
  solo.update();
  assert.deepEqual(solo.trace.slice(0, 6).map(([kind]) => kind), ['pose', 'ground', 'pose', 'ground', 'move', 'move']);
  assert.ok(p.pos[1] > floor);
  assert.ok(Math.abs(p.yaw - yaw + 20 * 0.0036) < 1e-9);
  assert.equal(p.weapon.shots, 1);
  for (let i = 0; i < 32; i++) solo.update();
  assert.equal(p.weapon.shots, 1);
  assert.equal(p.pos[1], floor);
});

test('missing controllers return their leases and let players borrow valid bodies', () => {
  let allMissing = true;
  const lookups = [];
  const solo = simulation().add({ bots: 1, command: 'start' }, {
    resolveController(lease, scene) {
      lookups.push(lease);
      return allMissing || lease.lo === scene.id('CharacterBody_0').lo ? null : scene.resolveController(lease);
    },
  });
  solo.update(0);
  assert.equal(solo.state.phase, 'playing');
  assert.equal(solo.bodyPool.activeCount, 0);
  assert.equal(new Set(lookups.map(lease => lease.lo)).size, 9);
  assert.equal(lookups.length, 9);
  assert.match(solo.state.notice, /CharacterController3D/);
  assert.equal(solo.visible('CharacterBody_0'), false);
  assert.equal(solo.transform('CharacterBody_0'), undefined);

  const firstLease = lookups[0];
  lookups.length = 0;
  allMissing = false;
  solo.update(0);
  assert.equal(solo.state.notice, '');
  assert.equal(solo.bodyPool.activeCount, 2);
  assert.equal(lookups.length, 3);
  assert.equal(lookups[0].lo, firstLease.lo);
  assert.notEqual(lookups[0], firstLease);
  assert.equal(solo.visible('CharacterBody_0'), false);
  assert.deepEqual(solo.transform('CharacterBody_1').position, player(solo).pos);
  solo.update(1);
  assert.deepEqual(solo.trace.filter(([kind]) => kind === 'move').map(([, id]) => id), lookups.slice(1).map(lease => lease.lo));
  assert.equal(lookups.length, 3);

  const previous = new Map(lookups.slice(1).map(lease => [lease.lo, lease]));
  lookups.length = 0;
  solo.state.command = 'restart';
  solo.update(0);
  assert.equal(solo.bodyPool.activeCount, 2);
  assert.deepEqual(new Set(lookups.map(lease => lease.lo)), new Set(previous.keys()));
  for (const lease of lookups) assert.notEqual(lease, previous.get(lease.lo));
  solo.destroy();
  assert.equal(solo.bodyPool.activeCount, 0);
});

test('controller lookup errors return the current and previously rejected leases', () => {
  const failure = new Error('controller lookup failed');
  let attempts = 0;
  const solo = simulation().add({ bots: 0, command: 'start' }, {
    resolveController() {
      if (++attempts === 2) throw failure;
      return null;
    },
  });
  assert.throws(() => solo.update(0), error => error === failure);
  assert.equal(solo.bodyPool.activeCount, 0);
  assert.equal(solo.visible('CharacterBody_0'), false);
  assert.equal(solo.visible('CharacterBody_1'), false);
  solo.destroy();
});

test('full bolt pool keeps the current projectile and cleans up all leases', () => {
  const solo = simulation().add({ bots: 1, command: 'start' }, { boltCount: 1 });
  solo.update();
  const me = player(solo), bot = player(solo, 1);
  solo.actionsPressed = ['Gameplay/PrimaryFire'];
  solo.update();
  const atFire = solo.transform('Bolt_0').position;
  assert.equal(solo.boltPool.activeCount, 1);
  bot.weapon.shots++;
  bot.weapon.target = [me.pos[0] + 40, me.pos[1], me.pos[2]];
  solo.update();
  assert.equal(solo.boltPool.activeCount, 1);
  assert.ok(solo.visible('Bolt_0'));
  const delta = solo.transform('Bolt_0').position.map((value, i) => value - atFire[i]);
  const target = me.weapon.target.map((value, i) => value - atFire[i]);
  assert.ok(delta.reduce((sum, value, i) => sum + value * target[i], 0) > 0);
  assert.equal(solo.particleFrames('AvatarMuzzle_1').at(-1), solo.frame);
  solo.destroy();
  assert.equal(solo.boltPool.activeCount, 0);
  assert.equal(solo.bodyPool.activeCount, 0);
  assert.ok(solo.avatarPools.every(pool => pool.activeCount === 0));
});

test('the HUD starts the controller with the selected bots and time limit', () => {
  const solo = simulation().add();
  const { action, panel } = mountHud();
  for (const command of ['moreBots', 'rule1', 'start']) action(command);
  assert.equal(panel.bots.text, '5');
  solo.update();
  assert.equal(solo.state.phase, 'playing');
  assert.equal(solo.state.players.length, 6);
  assert.equal(solo.state.remaining, 60 - STEP);
});

test('HUD Text, Image, Button and list updates follow stable bindings through renames, duplicates and invalid targets', () => {
  const solo = simulation().add();
  const { action, ctx, nodes, panel } = mountHud();
  const title = nodes.get(panel.title.gameObject.entity.lo);
  const originalName = { id: { lo: 90000, hi: 0 }, name: title.name };
  title.name = 'Renamed lobby title';
  const duplicate = { id: { lo: 90001, hi: 0 }, name: title.name };
  nodes.set(originalName.id.lo, originalName);
  nodes.set(duplicate.id.lo, duplicate);
  panel.onUpdate(ctx, STEP);
  assert.equal(panel.title.text, '反应堆竞技场');
  assert.equal(originalName.text, undefined);
  assert.equal(duplicate.text, undefined);
  assert.equal(panel.moreBots.interactable, true);
  const moreBots = nodes.get(panel.moreBots.gameObject.entity.lo);
  moreBots.component = null;
  solo.state.bots = 8;
  panel.onUpdate(ctx, STEP);
  assert.equal(panel.moreBots.interactable, true, 'Skip the removed Button');
  moreBots.component = panel.moreBots;
  panel.onUpdate(ctx, STEP);
  assert.equal(panel.moreBots.interactable, false, 'Retry when the component returns');

  const first = panel.crosshair[0];
  const last = panel.crosshair[2];
  panel.crosshair[1] = null;
  const replacement = { id: { lo: first.lo, hi: first.hi + 1 }, name: nodes.get(first.lo).name };
  nodes.set(first.lo, replacement);
  action('start');
  solo.update();
  panel.onUpdate(ctx, STEP);
  assert.equal(panel.health.text, '生命值  100');
  assert.equal(panel.healthFill.fillAmount, 1);
  assert.deepEqual(panel.healthFill.color, [0.24, 0.88, 0.91, 1]);
  assert.equal(replacement.active, undefined, 'Skip a recycled entity with the same name and different generation');
  assert.equal(nodes.get(last.lo).active, true, 'A missing list item does not shift later entries');
  assert.deepEqual(nodes.get(last.lo).color, [1, 1, 1, 0.85]);
});

test('the HUD consumes a Canvas key once and requires two distinct Escape presses to leave', () => {
  const solo = simulation().add();
  const { panel, ctx, action } = mountHud();
  function key(name) {
    const sample = { keysDown: [], keysPressed: [name] };
    ctx.getInput = () => sample;
    panel.onCanvasInput(ctx, sample);
    panel.onUpdate(ctx, STEP);
    ctx.getInput = () => ({ keysDown: [], keysPressed: [] });
  }
  key('ArrowRight');
  assert.equal(solo.state.bots, 5);
  action('start');
  solo.update();
  key('Escape');
  solo.update();
  assert.equal(solo.state.phase, 'playing');
  assert.equal(solo.state.unlock, true);
  key('Escape');
  solo.update();
  assert.equal(solo.state.phase, 'menu');
  assert.equal(solo.state.unlock, false);
  assert.equal(ctx.consumed, 3);
});

test('join validates the address before connecting and normalizes padded octets', () => {
  const session = simulation();
  const host = session.add({ role: 'host', command: 'start' });
  host.update();
  const guest = session.add();
  const { action } = mountHud();
  action('client');
  action('clearIp');
  for (const digit of '999.0.0.1') action('ip' + digit);
  action('start');
  guest.update();
  assert.equal(guest.state.phase, 'menu');
  assert.match(guest.state.error, /IPv4/);
  action('clearIp');
  for (const digit of '127.000.000.001') action('ip' + digit);
  action('start');
  session.until(() => guest.state.phase === 'lobby', 2, 'Padded IPv4 input reached the host');
  assert.equal(guest.state.ip, ADDRESS);
});

test('destroying a previous PlayerRoot leaves the active HUD bound to the new session', () => {
  const first = simulation().add();
  const next = simulation().add();
  const { action } = mountHud();
  first.destroy();
  assert.equal(currentArena(), next.state);
  action('moreBots');
  assert.equal(first.state.bots, 4);
  assert.equal(next.state.bots, 5);
  next.destroy();
  assert.equal(currentArena(), undefined);
  action('moreBots');
  assert.equal(next.state.bots, 5);
});

test('the forklift turns once in 30 seconds around its local Y axis', () => {
  const orbit = Object.create(forklift);
  const entity = { lo: 45, hi: 0 };
  let pose;
  const ctx = { entity, setTransform(id, value) { assert.equal(id, entity); pose = value; } };
  orbit.onAwake();
  for (let i = 0; i < 2; i++) {
    for (let frame = 0; frame < 15 / STEP; frame++) orbit.onUpdate(ctx, STEP);
    assert.deepEqual(pose.position, [0, 0, 0]);
    assert.ok(distance(pose.rotation, i ? [0, 0, 0, -1] : [0, -1, 0, 0]) < 1e-9);
  }
});

test('a Player without LAN support stays in the menu and can still play solo', () => {
  const state = new Arena();
  state.ready = true;
  state.role = 'host';
  state.command = 'start';
  state.advance(STEP);
  assert.equal(state.phase, 'menu');
  assert.match(state.error, /联机/);
  state.role = 'solo';
  state.command = 'start';
  state.advance(STEP);
  assert.equal(state.phase, 'playing');
  assert.equal(state.error, '');
});

for (const count of [1, 8]) {
  test('solo starts with ' + count + (count === 1 ? ' bot' : ' bots') + ' and ends at the one-minute limit', () => {
    const { session, solo } = startSolo(count, 1);
    assert.deepEqual(solo.state.players.map(p => p.id), Array.from({ length: count + 1 }, (_, index) => index));
    for (let id = 1; id <= 8; id++) assert.equal(solo.visible('AvatarModel_' + id), id <= count, 'Robot model visibility for slot ' + id);
    assert.equal(player(solo).hp, 100);
    assert.ok(solo.state.remaining > 59.8 && solo.state.remaining <= 60);
    session.step(1198);
    assert.equal(solo.state.phase, 'playing');
    assert.ok(solo.state.remaining > 0 && solo.state.remaining < 0.2);
    session.until(() => solo.state.phase === 'results', 0.25, 'Time limit reached');
    assert.equal(solo.state.remaining, 0);
    const finalScores = scores(solo.state);
    solo.keys = ['F', 'W'];
    session.step(20);
    assert.deepEqual(scores(solo.state), finalScores);
    assert.equal(solo.state.phase, 'results');
    solo.keys = [];
    solo.state.command = 'start';
    session.step();
    assert.equal(solo.state.phase, 'playing');
    assert.equal(player(solo).hp, 100);
    assert.ok(scores(solo.state).every(p => p.kills === 0 && p.deaths === 0));
    solo.state.command = 'leave';
    session.step();
    assert.equal(solo.state.phase, 'menu');
  });
}

for (const minutes of [3, 5, 10]) {
  test('the ' + minutes + '-minute rule ends at its time limit', () => {
    const { solo } = startSolo(1, minutes);
    const st = solo.state;
    assert.ok(Math.abs(st.remaining - (minutes * 60 - STEP)) < 1e-6);
    st.advance(st.remaining - STEP);
    assert.equal(st.phase, 'playing');
    assert.ok(Math.abs(st.remaining - STEP) < 1e-6);
    st.advance(STEP);
    assert.equal(st.phase, 'results');
    assert.equal(st.remaining, 0);
  });
}

test('death and respawn preserve scores, protect the spawn and stop at 40 kills', () => {
  const { solo } = startSolo(1, 0);
  const human = player(solo);
  const bot = player(solo, 1);
  solo.state.damage(bot, human, human.hp);
  assert.equal(human.hp, 0);
  assert.equal(human.deaths, 1);
  assert.equal(bot.kills, 1);
  assert.ok(human.respawn > 0);
  solo.state.damage(bot, human, 100);
  assert.equal(human.deaths, 1);
  assert.equal(bot.kills, 1);
  solo.state.advance(2.5);
  assert.equal(human.respawn, 0);
  assert.equal(human.hp, 100);
  assert.ok(human.shield > 0);
  solo.state.damage(bot, human, 100);
  assert.equal(human.hp, 100);
  assert.equal(human.deaths, 1);

  for (let kill = 1; kill <= 40; kill++) {
    assert.equal(solo.state.phase, 'playing');
    solo.state.damage(human, bot, bot.hp);
    assert.equal(human.kills, kill);
    assert.equal(bot.deaths, kill);
    if (kill < 40) {
      assert.equal(solo.state.phase, 'playing');
      solo.state.advance(2.5);
      solo.state.advance(1.25);
      assert.equal(bot.respawn, 0);
      assert.equal(bot.shield, 0);
      assert.equal(bot.hp, 100);
    }
  }
  assert.equal(solo.state.phase, 'results');
  assert.equal(human.deaths, bot.kills);
  solo.state.advance(5);
  assert.equal(human.kills, 40);
  assert.equal(bot.deaths, 40);
});

test('the robot moves, respects cover, attacks and respawns', () => {
  const { session, solo } = startSolo(1, 1, { cover: true });
  const human = player(solo);
  const bot = player(solo, 1);
  const start = bot.pos.slice();
  session.step(100);
  assert.equal(human.hp, 100, 'Cover blocked the robot');
  assert.ok(bot.pos[2] >= COVER_Z, 'The robot could not walk through cover');
  assert.ok(distance(bot.pos, start) > 0.5, 'Robot moved from its pad');
  const shotsBehindCover = bot.weapon.shots;
  solo.setCover(false);
  session.until(() => bot.weapon.shots > shotsBehindCover, 8, 'Robot fired after leaving cover');
  assert.equal(solo.particleFrames('AvatarMuzzle_1').at(-1), solo.frame);
  session.until(() => human.hp < 100, 8, 'Robot fired at the exposed player');
  assert.ok(human.hp > 0);
  assert.equal(bot.hits, 1);
  assert.ok(distance(solo.transform('Avatar_1').position, bot.pos) < 0.3);
  assert.equal(solo.state.damage(human, bot, bot.hp), true);
  session.step();
  assert.equal(human.kills, 1);
  assert.equal(bot.deaths, 1);
  assert.equal(solo.visible('AvatarModel_1'), false);
  session.until(() => bot.hp === 100 && bot.respawn <= 0, 4, 'Robot respawned at full health');
  assert.equal(bot.deaths, 1);
  assert.ok(bot.shield > 0);
  assert.ok(distance(solo.transform('Avatar_1').position, bot.pos) < 0.3);
  assert.equal(solo.visible('AvatarModel_1'), true);
});

test('the player muzzle fires immediately and hit sparks wait for the projectile', () => {
  const { session, solo } = startSolo(1, 1);
  const shot = player(solo);
  const bolt = 'Bolt_0';
  const sparks = 'BulletImpactSparks';
  solo.actionsPressed = ['Gameplay/PrimaryFire'];
  session.step();
  const fired = solo.frame;
  assert.equal(shot.hits, 1);
  assert.deepEqual(solo.particleFrames('AvatarMuzzle_0'), [fired]);
  assert.equal(solo.visible(bolt), true);
  assert.deepEqual(solo.particleFrames(sparks), []);
  session.step();
  assert.equal(solo.visible(bolt), true, 'The shot between spawn pads needs multiple frames to arrive');
  assert.deepEqual(solo.particleFrames(sparks), []);
  session.until(() => solo.visible(bolt) === false || solo.particleFrames(sparks).length > 0, 1, 'The projectile arrived');
  assert.equal(solo.visible(bolt), false, 'Sparks never played while the projectile was in flight');
  const [impact] = solo.particleFrames(sparks);
  assert.ok(impact > fired, 'The impact and muzzle play in different frames');
  assert.deepEqual(solo.particleFrames(sparks), [solo.frame]);
  assert.deepEqual(solo.transform(sparks).position, shot.weapon.target);
});

test('restarting mid-shot clears the bolt, muzzle light and old hit feedback', () => {
  const { session, solo } = startSolo(1, 0);
  const old = player(solo);
  solo.actionsPressed = ['Gameplay/PrimaryFire'];
  session.step();
  assert.equal(solo.visible('Bolt_0'), true);
  assert.equal(solo.visible('MuzzleFlashLight'), true);
  assert.ok(solo.state.hitMarker > 0);
  solo.actionsPressed = ['Gameplay/Reset'];
  session.step();
  assert.notEqual(player(solo).weapon, old.weapon);
  assert.equal(player(solo).weapon.shots, 0);
  assert.equal(solo.visible('Bolt_0'), false);
  assert.equal(solo.visible('MuzzleFlashLight'), false);
  assert.equal(solo.state.hitMarker, 0);
  session.step(5);
  assert.deepEqual(solo.particleFrames('BulletImpactSparks'), []);
});

test('mouse movement turns without keys and aiming lowers sensitivity', () => {
  const { session, solo } = startSolo(1, 1, { cover: true });
  const local = player(solo);
  const look = keys => {
    solo.keys = keys;
    solo.cursorDelta = [40, 24];
    const before = [local.yaw, local.pitch];
    session.step();
    return [local.yaw - before[0], local.pitch - before[1]];
  };
  const cameraBefore = solo.transform('MainCamera').rotation;
  const normal = look([]);
  assert.ok(normal.every(change => change !== 0), 'Mouse changed yaw and pitch without a held key');
  assert.notDeepEqual(solo.transform('MainCamera').rotation, cameraBefore, 'The scene camera followed the mouse');
  assert.equal(local.aim, false);
  const aimed = look(['C']);
  assert.equal(local.aim, true);
  for (let axis = 0; axis < 2; axis++) {
    assert.equal(Math.sign(aimed[axis]), Math.sign(normal[axis]));
    assert.ok(Math.abs(aimed[axis]) < Math.abs(normal[axis]), 'Aiming reduced mouse sensitivity');
  }
  const pointerStopped = [local.yaw, local.pitch];
  session.step(2);
  assert.deepEqual([local.yaw, local.pitch], pointerStopped, 'A mouse sample applied for one frame');
});

test('a short press from the local player damages the matching robot avatar', () => {
  const { session, solo } = startSolo(1, 1);
  const robot = player(solo, 1);
  solo.actionsPressed = ['Gameplay/PrimaryFire'];
  session.step();
  assert.equal(player(solo).weapon.shots, 1);
  assert.equal(player(solo).hits, 1);
  assert.ok(robot.hp < 100);
  assert.equal(solo.visible('AvatarModel_1'), true);
});

test('host and guest see movement from both peers', () => {
  const { session, host, guest } = startLobby();
  startMatch(session, host, guest);
  assert.equal(host.bodyPool.activeCount, 2);
  assert.equal(guest.bodyPool.activeCount, 0);
  for (const peer of [host, guest]) {
    const id = peer.state.me;
    const before = player(host, id).pos.slice();
    peer.keys = ['W'];
    session.until(() => distance(player(host, id).pos, before) > 0.5 && distance(player(guest, id).pos, before) > 0.5, 2, 'Movement reached both peers for player ' + id);
    peer.keys = [];
    session.step(10);
    session.until(() => distance(player(host, id).pos, player(guest, id).pos) < 0.05, 2, 'Position converged for player ' + id);
    const stopped = player(host, id).pos.slice();
    session.step(10);
    assert.deepEqual(player(host, id).pos, stopped);
  }
});

test('the host follows the guest WASD and mouse input and returns the camera pose', () => {
  const { session, host, guest } = startLobby();
  startMatch(session, host, guest);
  const view = peer => [player(peer, 1).yaw, player(peer, 1).pitch];
  const beforeLook = view(host);
  const beforeCamera = guest.transform('MainCamera').rotation;
  guest.cursorDelta = [45, -24];
  session.until(() => view(host).every((value, axis) => Math.abs(value - beforeLook[axis]) > 0.02)
    && distance(view(host), view(guest)) < 1e-6, 2, 'The host applied the mouse turn and the guest received it');
  assert.notDeepEqual(guest.transform('MainCamera').rotation, beforeCamera);

  const [yaw] = view(host);
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  for (const [key, [dx, dz]] of [['W', [-sin, -cos]], ['A', [-cos, sin]], ['S', [sin, cos]], ['D', [cos, -sin]]]) {
    const [x, , z] = player(host, 1).pos;
    const camera = guest.transform('MainCamera').position;
    const travel = peer => {
      const [px, , pz] = player(peer, 1).pos;
      return (px - x) * dx + (pz - z) * dz;
    };
    guest.keys = [key];
    session.until(() => travel(host) > 0.5 && travel(guest) > 0.5, 2, key + ' travel reached both peers');
    assert.ok(distance(guest.transform('MainCamera').position, camera) > 0.4, key + ' moved the guest camera');
    guest.keys = [];
    session.step(5);
    assert.deepEqual(player(guest, 1).pos, player(host, 1).pos);
  }
});

test('guest short presses fire exactly one shot through both input paths', () => {
  const { session, host, guest } = startLobby();
  startMatch(session, host, guest);
  for (const [field, key] of [['actionsPressed', 'Gameplay/PrimaryFire'], ['keysPressed', 'F']]) {
    const before = player(host, 1).weapon.shots;
    guest[field] = [key];
    // The press and release can both arrive before the host's next update.
    guest.update();
    guest.update();
    session.until(() => player(host, 1).weapon.shots === before + 1 && player(guest, 1).weapon.shots === before + 1, 1, 'The short press reached both peers');
    session.step(12);
    assert.equal(player(host, 1).weapon.shots, before + 1);
    assert.equal(player(guest, 1).weapon.shots, before + 1);
  }
});

test('a four-player LAN room rejects a fifth player and fills the vacated seat', () => {
  const { session, host, guest } = startLobby();
  const addGuest = () => session.add({ role: 'client', ip: ADDRESS, command: 'start' });
  const second = addGuest();
  const third = addGuest();
  const room = [host, guest, second, third];
  session.until(() => room.every(peer => peer.state.phase === 'lobby' && peer.state.players.length === 4), 2, 'All four peers received the lobby roster');
  const seats = peer => peer.state.players.map(p => p.id);
  for (const peer of room) assert.deepEqual(seats(peer), [0, 1, 2, 3]);
  assert.deepEqual(room.map(peer => peer.state.me), [0, 1, 2, 3]);

  const extra = addGuest();
  session.until(() => extra.state.phase === 'menu' && extra.state.error === '房间已满', 2, 'Fifth player informed the room is full');
  for (const peer of room) assert.deepEqual(seats(peer), [0, 1, 2, 3]);
  startMatch(session, host, guest);
  session.until(() => room.every(peer => peer.state.phase === 'playing' && peer.state.players.length === 4), 2, 'All four peers received the match roster');

  second.state.command = 'leave';
  const remaining = [host, guest, third];
  session.until(() => remaining.every(peer => peer.state.phase === 'playing' && peer.state.players.length === 3), 2, 'The remaining peers stayed in the match');
  assert.equal(second.state.phase, 'menu');
  for (const peer of remaining) assert.deepEqual(seats(peer), [0, 1, 3]);
  for (const peer of [host, guest]) {
    assert.equal(peer.visible('AvatarModel_2'), false);
    assert.equal(peer.visible('AvatarModel_3'), true, 'Seat 3 keeps its tint after seat 2 disconnects');
  }
  extra.state.command = 'start';
  const refilled = [...remaining, extra];
  session.until(() => refilled.every(peer => peer.state.phase === 'playing' && peer.state.players.length === 4), 2, 'All four peers received the refilled match roster');
  assert.equal(extra.state.me, 2);
  for (const peer of refilled) assert.deepEqual(seats(peer), [0, 1, 2, 3]);
});

for (const [role, id] of [['host', 0], ['guest', 1]]) {
  test('shots from the ' + role + ' score on the host and replicate death', () => {
    const { session, host, guest } = startLobby();
    startMatch(session, host, guest);
    const shooter = id === 0 ? host : guest;
    const victim = 1 - id;
    shooter.keys = ['F'];
    session.until(() => player(host, victim).hp < 100, 2, 'Host accepted the shot');
    session.until(() => player(guest, victim).hp === player(host, victim).hp, 1, 'Damage replicated to the guest');
    session.until(() => player(host, id).kills === 1 && player(guest, id).kills === 1, 5, 'Kill replicated to both peers');
    assert.ok(player(host, id).weapon.shots >= 4);
    assert.equal(player(guest, id).weapon.shots, player(host, id).weapon.shots);
    assert.equal(player(host, id).hits, 4);
    assert.equal(player(guest, id).hits, 4);
    assert.equal(player(host, victim).deaths, 1);
    assert.equal(player(guest, victim).deaths, 1);
    assert.ok(player(host, victim).respawn > 0);
    shooter.keys = [];
    session.until(() => player(host, victim).hp === 100 && player(guest, victim).hp === 100, 4, 'Respawn replicated');
    assert.deepEqual(scores(guest.state), scores(host.state));
  });
}

test('LAN results restart the same room and host leave returns both peers to the menu', () => {
  const { session, host, guest } = startLobby(0);
  startMatch(session, host, guest);
  player(host, 0).kills = 39;
  host.keys = ['F'];
  session.until(() => host.state.phase === 'results' && guest.state.phase === 'results', 5, 'Host and guest received results');
  assert.equal(player(host, 0).kills, 40);
  assert.deepEqual(scores(guest.state), scores(host.state));
  host.keys = [];
  host.state.command = 'start';
  session.until(() => host.state.phase === 'playing' && guest.state.phase === 'playing', 2, 'Host restarted the match');
  assert.ok(scores(host.state).every(p => p.kills === 0 && p.deaths === 0));
  assert.deepEqual(scores(guest.state), scores(host.state));

  guest.api.close();
  session.until(() => host.state.phase === 'lobby', 2, 'Last guest disconnect returned the host to the lobby');
  assert.deepEqual(host.state.players.map(p => p.id), [0]);
  session.until(() => guest.state.phase === 'menu', 9, 'Guest timed out after losing the room connection');
  guest.state.command = 'start';
  session.until(() => guest.state.phase === 'lobby', 2, 'Guest rejoined the room');
  startMatch(session, host, guest);
  host.state.command = 'leave';
  session.until(() => host.state.phase === 'menu' && guest.state.phase === 'menu', 2, 'Host closure returned both peers to menu');
});

test('LAN results preserve the scores of a guest who leaves the room', () => {
  const { session, host, guest } = startLobby(0);
  const extra = session.add({ role: 'client', ip: ADDRESS, command: 'start' });
  session.until(() => [host, guest, extra].every(peer => peer.state.phase === 'lobby' && peer.state.players.length === 3), 2, 'Three players saw the same roster');
  startMatch(session, host, guest);
  const winner = player(host, 0);
  winner.kills = 39;
  host.state.damage(winner, player(host, 2), 100);
  session.until(() => [host, guest, extra].every(peer => peer.state.phase === 'results'), 2, 'Three players received results');
  const standings = state => state.standings.map(({ id, kills, deaths }) => ({ id, kills, deaths }));
  const finalStandings = standings(host.state);
  assert.deepEqual(finalStandings.slice().sort((a, b) => a.id - b.id), [
    { id: 0, kills: 40, deaths: 0 }, { id: 1, kills: 0, deaths: 0 }, { id: 2, kills: 0, deaths: 1 },
  ]);
  assert.deepEqual(standings(guest.state), finalStandings);
  assert.deepEqual(standings(extra.state), finalStandings);
  extra.state.command = 'leave';
  session.until(() => [host, guest].every(peer => peer.state.players.length === 2), 2, 'Departure updated the live roster');
  for (const peer of [host, guest]) {
    assert.equal(peer.state.phase, 'results');
    assert.deepEqual(standings(peer.state), finalStandings);
  }
});

test('each remote player owns its input buffer and respawn discards stale controls', () => {
  const { session, host, guest } = startLobby();
  const other = session.add({ role: 'client', command: 'start' });
  session.until(() => other.state.phase === 'lobby', 2, 'Third player joined');
  startMatch(session, host, guest);
  const a = player(host, 1), b = player(host, 2);
  assert.notEqual(a.input, b.input);
  assert.notEqual(a.motor, b.motor);
  assert.notEqual(a.weapon, b.weapon);
  const before = b.pos.slice();
  guest.keys = ['W'];
  session.step(4);
  assert.deepEqual(b.pos, before);
  assert.equal(guest.state.damage(player(guest), player(guest, 0), 100), false);
  assert.equal(player(guest, 0).hp, 100);
  host.state.damage(b, a, 100);
  guest.api.send(0, JSON.stringify([host.state.round, 65, 0.1, 0]));
  host.state.advance(2.5);
  const spawn = a.pos.slice();
  host.update();
  assert.deepEqual(a.pos, spawn);
  assert.equal(a.weapon.shots, 0);
  assert.equal(a.shield > 0, true);
  assert.equal(a.deaths, 1);
  assert.equal(b.kills, 1);
});

test('destroying the host releases the room and disconnects its guests', () => {
  const { host, guest } = startLobby();
  host.destroy();
  guest.update();
  assert.equal(guest.state.phase, 'menu');
  assert.equal(currentArena(), guest.state);
  guest.state.role = 'host';
  guest.state.command = 'start';
  guest.update();
  assert.equal(guest.state.phase, 'lobby');
  guest.destroy();
});

test('clients reject incomplete player snapshots before applying a new round', () => {
  const { session, host, guest } = startLobby();
  startMatch(session, host, guest);
  const round = guest.state.round;
  const packet = JSON.parse(session.lan.sent.findLast(entry => entry.from === 0 && entry.to === 1).message);
  packet[3]++;
  packet[6][1].pop();
  assert.equal(host.api.send(1, JSON.stringify(packet)), '');
  guest.update();
  assert.equal(guest.state.phase, 'menu');
  assert.equal(guest.state.round, round);
  assert.match(guest.state.error, /房间数据异常/);
});

test('the host rejects malformed or wrong-direction LAN messages', () => {
  const { session, host, guest } = startLobby();
  startMatch(session, host, guest);
  session.step(12);
  const packet = session.lan.sent.findLast(entry => entry.from === 1 && entry.to === 0);
  const snapshot = session.lan.sent.findLast(entry => entry.from === 0 && entry.to === 1);
  assert.ok(packet && snapshot, 'Peers sent input and state');
  const input = JSON.parse(packet.message);
  assert.ok(Array.isArray(input) && input.length === 4, 'Client input shape');
  const [round, flags, xLook, yLook] = input;
  const before = player(host, 1).pos.slice();
  const yaw = player(host, 1).yaw;
  for (const message of [
    '{', 'null', '[]', snapshot.message,
    ...[
      [round + 1, flags, 1, yLook],
      [round, -1, 1, yLook],
      [round, 2 ** 30, 1, yLook],
      [round, flags, 100, yLook],
      [round, flags, null, 1],
      [round, flags, 1, '0'],
    ].map(value => JSON.stringify(value)),
  ]) assert.equal(guest.api.send(0, message), '');
  session.step(16);
  assert.equal(host.state.phase, 'playing');
  assert.equal(guest.state.phase, 'playing');
  assert.deepEqual(player(host, 1).pos, before);
  assert.equal(player(host, 1).yaw, yaw);
  assert.equal(player(host, 1).hp, 100);
  assert.equal(player(host, 0).hp, 100);
  assert.ok(scores(host.state).every(p => p.kills === 0 && p.deaths === 0));
  guest.keys = ['Q', 'W'];
  session.until(() => player(host, 1).yaw !== yaw && distance(player(host, 1).pos, before) > 0.5, 2, 'Valid controls still work after malformed packets');
});
