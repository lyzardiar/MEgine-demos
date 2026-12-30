// Run with Node.js from any directory. No engine or test dependencies required.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ArenaRuntime } from './assets/Scripts/match/ArenaRuntime.ts';
import { fakePool, fakeScene } from './test-runtime-fixture.mjs';

const read = path => readFileSync(new URL(path, import.meta.url));
const readRon = path => read(path).toString('utf8').replace(/"(?:\\.|[^"\\])*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g, token => token[0] === '"' ? token : '');

// Split fields and list elements at the current level of the fixture's RON.
function members(value, open = '(', close = ')') {
  assert.ok(value?.startsWith(open) && value.endsWith(close), 'Expected RON group');
  const body = value.slice(1, -1);
  const result = [];
  let start = 0;
  let depth = 0;
  for (const { 0: token, index } of body.matchAll(/"(?:\\.|[^"\\])*"|[()[\]{},]/g)) {
    if ('([{'.includes(token)) depth++;
    if (')]}'.includes(token)) depth--;
    if (token === ',' && depth === 0) {
      result.push(body.slice(start, index).trim());
      start = index + 1;
    }
  }
  assert.equal(depth, 0, 'Unbalanced RON group');
  const tail = body.slice(start).trim();
  if (tail) result.push(tail);
  return result;
}

const record = value => Object.fromEntries(members(value).map(field => {
  const separator = field.indexOf(':');
  assert.ok(separator > 0, 'Expected RON field');
  return [field.slice(0, separator).trim(), field.slice(separator + 1).trim()];
}));
const records = value => members(value, '[', ']').map(record);
const tagged = (value, tag) => {
  assert.equal(value?.split('(')[0].trim(), tag, 'Expected RON ' + tag);
  const args = members(value.slice(value.indexOf('(')));
  assert.equal(args.length, 1);
  return args[0];
};
const numbers = value => members(value).map(Number);
const guid = value => {
  const tuple = members(value);
  assert.equal(tuple.length, 1, 'Expected a GUID tuple');
  return numbers(tuple[0]);
};
const named = (rows, name) => {
  const matches = rows.filter(row => JSON.parse(row.name) === name);
  assert.equal(matches.length, 1, name);
  return matches[0];
};

const scene = record(readRon('assets/scenes/Main.mscene.ron').trim());
const entities = records(scene.entities);
const root = named(entities, 'PlayerRoot');
const avatar = record(readRon('assets/Prefabs/Avatar.prefab.ron').trim());
const avatarEntities = records(avatar.entities);
const avatarRoot = named(avatarEntities, 'Avatar');
const pivot = named(avatarEntities, 'AvatarYaw');
const player = named(avatarEntities, 'PlayerModel');
const muzzle = named(avatarEntities, 'MuzzleParticles');
assert.equal(tagged(player.parent_id, 'Some'), pivot.stable_id, 'PlayerModel yaw parent');
assert.equal(tagged(muzzle.parent_id, 'Some'), pivot.stable_id, 'Muzzle yaw parent');
assert.equal(tagged(pivot.parent_id, 'Some'), avatarRoot.stable_id, 'Yaw pivot parent');

function checkBinding(component, field, path, importer) {
  assert.equal(component.enabled, 'true', field);
  assert.equal(JSON.parse(component[field + '_path']), path);
  const sidecar = record(readRon(path + '.meta').trim());
  const id = guid(sidecar.guid);
  assert.equal(sidecar.importer, importer, path);
  assert.equal(id.length, 16, path);
  assert.ok(id.every(byte => Number.isInteger(byte) && byte >= 0 && byte <= 255), path);
  assert.deepEqual(guid(tagged(component[field + '_guid'], 'Some')), id, path);
}

const scriptPath = 'assets/Scripts/TpsPlayerController.ts';
const scripts = records(root.scripts).filter(slot => JSON.parse(slot.script_path) === scriptPath);
assert.equal(scripts.length, 1, scriptPath);
checkBinding(scripts[0], 'script', scriptPath, 'Script');
const avatarScript = records(avatarRoot.scripts)[0];
checkBinding(avatarScript, 'script', 'assets/Scripts/TpsAvatar.ts', 'Script');
for (const [name, entity] of [['pivot', pivot], ['model', player], ['muzzle', muzzle]]) {
  const ref = named(records(avatarScript.fields), name).value;
  assert.equal(tagged(tagged(ref, 'EntityRef'), 'Entity'), entity.stable_id);
}
const modelPath = 'assets/Models/player.glb';
const mesh = record(tagged(player.skinned_mesh_3d, 'Some'));
checkBinding(mesh, 'model', modelPath, 'GltfMesh');

const model = read(modelPath);
assert.equal(model.toString('ascii', 0, 4), 'glTF');
assert.equal(model.readUInt32LE(4), 2);
assert.equal(model.readUInt32LE(8), model.length);
assert.equal(model.toString('ascii', 16, 20), 'JSON');
const jsonEnd = 20 + model.readUInt32LE(12);
assert.equal(model.toString('ascii', jsonEnd + 4, jsonEnd + 8), 'BIN\0');
const binStart = jsonEnd + 8;
assert.equal(model.readUInt32LE(jsonEnd), model.length - binStart);
const gltf = JSON.parse(model.toString('utf8', 20, jsonEnd));
const skin = gltf.skins[Number(mesh.skin_index)];
const rootJoint = skin.joints.find(joint => gltf.nodes[joint].name === 'root');
assert.ok(rootJoint !== undefined, 'Player skin root joint');
const clips = new Map(gltf.animations.map(animation => [animation.name, animation]));
assert.equal(clips.size, gltf.animations.length, 'Unique clip names');

const controller = record(tagged(player.animator_controller, 'Some'));
const states = records(controller.states);
const expectedClips = new Map([
  ['Idle', 'Idlecombat-cycle'], ['Run', 'running_gun-cycle'],
  ['Strafe Forward', 'strafe_front-cycle'], ['Strafe Back', 'strafe_back-cycle'],
  ['Strafe Left', 'strafe_right-cycle'], ['Strafe Right', 'strafe_left-cycle'],
  ['Jump Rise', 'jump_2_upwards-cycle'], ['Fall', 'jump_4_falling-cycle'],
  ['Aim Center', 'AIM-Center'], ['Aim Up', 'AIM-Up'], ['Aim Down', 'AIM-Down'],
]);
assert.equal(states.length, expectedClips.size);
assert.equal(JSON.parse(controller.default_state), 'Idle');
assert.equal(JSON.parse(mesh.clip_name), expectedClips.get('Idle'));
assert.equal(mesh.playing, 'true');
const initialMotion = Number(tagged(named(records(controller.parameters), 'Motion').value, 'Int'));
const transitions = new Map();
for (const transition of records(controller.transitions)) {
  const state = JSON.parse(transition.to_state);
  const condition = record(tagged(transition.condition, 'Some'));
  const code = Number(condition.threshold);
  assert.equal(JSON.parse(transition.from_state), 'Any State', state);
  assert.equal(transition.has_exit_time, 'false', state);
  assert.ok(Number(transition.duration) > 0, state);
  assert.equal(JSON.parse(condition.param), 'Motion', state);
  assert.equal(condition.op, 'Equals', state);
  assert.ok(Number.isInteger(code) && !transitions.has(code), state);
  transitions.set(code, state);
}
assert.deepEqual(new Set(transitions.values()), new Set(expectedClips.keys()));
assert.equal(transitions.size, expectedClips.size);
assert.equal(transitions.get(initialMotion), 'Idle');

// The model's 180° yaw maps source +X to player -X, and vice versa.
const [x, y, z, w] = numbers(player.rotation);
assert.ok(Math.abs(x) < 1e-6 && Math.abs(Math.abs(y) - 1) < 1e-6 && Math.abs(z) < 1e-6 && Math.abs(w) < 1e-6, 'PlayerModel yaw must reverse source X');
for (const [name, clipName] of expectedClips) {
  const state = named(states, name);
  assert.equal(JSON.parse(state.motion), clipName, name);
  const clip = clips.get(clipName);
  assert.ok(clip?.channels.length, clipName);
  const duration = Math.max(...clip.samplers.map(({ input }) => gltf.accessors[input].max[0]));
  assert.ok(Math.abs(Number(state.duration) - duration) < 1e-5, name + ' duration');
  assert.ok(Number(state.speed) > 0, name + ' speed');
  assert.equal(state.looping, name.startsWith('Aim ') ? 'false' : 'true', name + ' looping');
  if (name !== 'Run' && !name.startsWith('Strafe ') && name !== 'Jump Rise' && name !== 'Fall') continue;

  // The script supplies world movement; these clip axes stay in place.
  const axes = name === 'Jump Rise' || name === 'Fall' ? [1] : [0, 2];
  const track = clip.channels.find(({ target }) => target.node === rootJoint && target.path === 'translation');
  if (!track) continue;
  const sampler = clip.samplers[track.sampler];
  const output = gltf.accessors[sampler.output];
  const view = gltf.bufferViews[output.bufferView];
  assert.equal(output.type, 'VEC3', clipName);
  assert.equal(output.componentType, 5126, clipName);
  assert.ok(!output.sparse && view.buffer === 0, clipName);
  const start = binStart + (view.byteOffset ?? 0) + (output.byteOffset ?? 0);
  const stride = view.byteStride ?? 12;
  const rest = gltf.nodes[rootJoint].translation ?? [0, 0, 0];
  for (let key = 0; key < output.count; key++) {
    for (const axis of axes) {
      const expected = sampler.interpolation === 'CUBICSPLINE' && key % 3 !== 1 ? 0 : rest[axis];
      assert.ok(Math.abs(model.readFloatLE(start + key * stride + axis * 4) - expected) < 1e-5, clipName + ' root translation');
    }
  }
}

const reached = new Set(['Idle']);

function start() {
  const scene = fakeScene();
  const localModel = scene.id('AvatarModel_0');
  const calls = [];
  const poses = new Map();
  let active = 'Idle';
  let floor = -1.2;
  let input = { keys: [], actions: [], justPressed: [] };
  const ctx = Object.assign(scene.ctx, {
    input: {
      isActionPressed: action => input.actions.includes(action),
      wasActionJustPressed: action => input.justPressed.includes(action),
    },
    getInput: () => ({ keysDown: input.keys }),
    raycast3D: () => null,
    playParticles3D() {},
    stopParticles3D() {},
    setAnimatorInt(entity, name, value) {
      assert.equal(name, 'Motion');
      const state = transitions.get(value);
      assert.ok(state, 'Missing Motion transition for value ' + value);
      assert.ok(state !== poses.get(entity.lo) || state === 'Idle', 'Redundant animator write for ' + state);
      poses.set(entity.lo, state);
      if (entity.lo !== localModel.lo || state === active) return;
      active = state;
      calls.push(state);
      reached.add(state);
    },
    time: { elapsed: 0, frame: 0 },
  });
  const avatars = scene.avatars();
  const body = fakePool(ctx, [scene.id('Body0'), scene.id('Body1')]);
  const bolts = fakePool(ctx, [scene.id('Bolt0')]);
  const runtime = new ArenaRuntime(undefined, body, avatars.pools, bolts, {}, avatars.resolve, scene.resolveController);
  runtime.game.bots = 1;
  runtime.game.command = 'start';
  runtime.update(ctx, 0);
  return { get instance() { return runtime.game.players[0]; }, calls, get active() { return active; }, step({ keys = [], actions = [], justPressed = [], wall = false, ground = floor } = {}) {
    const dt = 1 / 60;
    input = { keys, actions, justPressed };
    floor = ground;
    ctx.time.frame++;
    ctx.time.elapsed += dt;
    runtime.fixedUpdate(ctx, dt);
    scene.stepPhysics({ floor, wall });
    runtime.update(ctx, dt);
  } };
}

const run = start();
run.step();
assert.equal(run.active, 'Idle');
run.step({ actions: ['Gameplay/MoveForward'] });
run.step({ actions: ['Gameplay/MoveForward'] });
const stopped = run.instance.pos.slice();
run.step({ actions: ['Gameplay/MoveForward'], wall: true });
assert.deepEqual(run.instance.pos, stopped);
run.step({ actions: ['Gameplay/MoveForward'], wall: true });
assert.equal(run.active, 'Idle');
run.step({ actions: ['Gameplay/MoveForward'] });
run.step({ actions: ['Gameplay/MoveForward'] });
run.step();
assert.deepEqual(run.calls, ['Run', 'Idle', 'Run', 'Idle']);

const strafe = start();
const yaw = strafe.instance.yaw;
const forward = [-Math.sin(yaw), -Math.cos(yaw)];
const right = [Math.cos(yaw), -Math.sin(yaw)];
for (const [keys, state, axis, sign] of [
  [['W', 'C'], 'Strafe Forward', forward, 1], [['S'], 'Strafe Back', forward, -1],
  [['A'], 'Strafe Left', right, -1], [['D'], 'Strafe Right', right, 1],
]) {
  const [x0, , z0] = strafe.instance.pos;
  strafe.step({ keys });
  const [x1, , z1] = strafe.instance.pos;
  assert.equal(strafe.active, state);
  assert.ok(sign * ((x1 - x0) * axis[0] + (z1 - z0) * axis[1]) > 0, state + ' movement direction');
}

const jump = start();
const ground = jump.instance.pos[1];
jump.step({ justPressed: ['Gameplay/Jump'] });
assert.equal(jump.active, 'Jump Rise');
assert.ok(jump.instance.pos[1] > ground);
for (let frame = 0; frame < 120 && !jump.instance.motor.grounded; frame++) jump.step({ keys: ['D'] });
assert.deepEqual(jump.calls, ['Jump Rise', 'Fall', 'Strafe Right']);
assert.ok(jump.instance.motor.grounded);

const ledge = start();
ledge.step({ keys: ['W'], ground: ledge.instance.pos[1] - 0.4 });
ledge.step({ keys: ['W'] });
assert.equal(ledge.active, 'Fall');

const aim = start();
aim.step({ actions: ['Gameplay/Aim'] });
assert.equal(aim.active, 'Aim Center');
for (let frame = 0; frame < 60 && aim.active !== 'Aim Up'; frame++) aim.step({ keys: ['C', 'ArrowUp'] });
assert.equal(aim.active, 'Aim Up');
for (let frame = 0; frame < 60 && aim.active !== 'Aim Down'; frame++) aim.step({ keys: ['C', 'ArrowDown'] });
assert.equal(aim.active, 'Aim Down');
aim.step();
assert.equal(aim.active, 'Idle');

const fire = start();
fire.step({ actions: ['Gameplay/PrimaryFire'] });
assert.equal(fire.active, 'Aim Center');
fire.step();
assert.equal(fire.active, 'Aim Center');
for (let frame = 0; frame < 120 && fire.active !== 'Idle'; frame++) fire.step();
assert.equal(fire.active, 'Idle');

const reset = start();
const spawnPos = reset.instance.pos.slice();
reset.step({ keys: ['Space'] });
assert.equal(reset.active, 'Jump Rise');
reset.step({ justPressed: ['Gameplay/Reset'] });
assert.equal(reset.active, 'Idle');
assert.deepEqual(reset.instance.pos, spawnPos);

assert.deepEqual(reached, new Set(expectedClips.keys()));
console.log('TPS motion checks passed for all 11 animator states.');
