import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, posix, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const sceneFile = new URL('assets/scenes/Main.mscene.ron', import.meta.url);
const scene = await readFile(sceneFile, 'utf8');
const eol = scene.includes('\r\n') ? '\r\n' : '\n';
const startMarker = '        // Expanded TPS arena';
const endMarker = '        // End expanded TPS arena';
const sectionStart = scene.indexOf(startMarker + eol);
const sectionEnd = scene.indexOf(endMarker + eol);
assert.equal(sectionStart === -1, sectionEnd === -1, 'Incomplete arena section');
const withoutArena = sectionStart === -1 ? scene : scene.slice(0, sectionStart) + scene.slice(sectionEnd + endMarker.length + eol.length);
const entityPattern = /^        \(stable_id: (\d+), name: "([^"]+)"[^\n]*\n[\s\S]*?^        \),\r?$/gm;
let source = withoutArena;
for (const [block, stableId, name] of withoutArena.matchAll(entityPattern)) {
  if (+stableId < 21 || +stableId > 44) continue;
  assert.match(name, /^(RedRobot_[1-4]|LaserBeam|PartHead|PartShield[LR]|HitSparks)$/);
  source = source.replace(block.replace(/\r$/, '') + eol, '');
}
const existing = new Map([...source.matchAll(entityPattern)].map(match => [+match[1], match[0].replace(/\r/g, '')]));
const floorY = -1.2;
const bridgeFrom = [64.82, 78.76];
const bridgeTo = [102, 123.72043010752688];
const bridgeWidth = 5.4;
const bridgeLength = Math.hypot(bridgeTo[0] - bridgeFrom[0], bridgeTo[1] - bridgeFrom[1]);
const bridgeYaw = Math.atan2(bridgeTo[0] - bridgeFrom[0], bridgeTo[1] - bridgeFrom[1]);
const arena = { minX: 100, maxX: 164, minZ: 94, maxZ: 142 };
const spawnPoints = [[133, 103], [133, 133], [109, 102], [155, 134], [113, 132], [154, 103], [106, 117], [158, 117], [126, 128]];
const avatarColors = ['Red', 'Blue', 'Green', 'Yellow', 'Purple', 'Teal', 'Pink', 'Brown'];
const viewTints = [
  [1, 0.25, 0.09, 1],
  [0.19, 0.49, 1, 1],
  [0.22, 0.92, 0.32, 1],
  [1, 0.82, 0.18, 1],
  [0.69, 0.31, 1, 1],
  [0.17, 0.92, 0.82, 1],
  [1, 0.34, 0.65, 1],
  [0.2, 0.11, 0.04, 1],
];
const matchControls = 'WASD 移动  ·  鼠标转向  ·  右键瞄准  ·  左键/F 开火  ·  空格跳跃  ·  Esc 退出';
const additions = [];
let nextId = 79000;

function ron(values) {
  return '(' + values.map(value => {
    const rounded = Number(value.toFixed(6));
    return Number.isInteger(rounded) ? rounded.toFixed(1) : String(rounded);
  }).join(', ') + ')';
}

function rotation(yaw) {
  return [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)];
}

function yawVector([x, y, z], yaw) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return [x * c + z * s, y, z * c - x * s];
}

function bridgePoint(distance, across = 0) {
  const offset = yawVector([across, 0, distance], bridgeYaw);
  return [bridgeFrom[0] + offset[0], floorY, bridgeFrom[1] + offset[2]];
}

function componentLines(block) {
  return block.split('\n').slice(1, -1);
}

function nextEntityId() {
  const id = nextId++;
  assert.ok(id < 80000 && !existing.has(id), 'Arena entity ID collision: ' + id);
  return id;
}

function entity(name, { parent = 'None', position = [0, 0, 0], q = [0, 0, 0, 1], scale = [1, 1, 1], active, tag = '', components = [] } = {}) {
  const id = nextEntityId();
  additions.push([
    '        (stable_id: ' + id + ', name: "' + name + '", tag: "' + tag + '"' + (active === false ? ', active: false' : '') + ', parent_id: ' + parent + ', sibling_index: ' + id + ', translation: ' + ron(position) + ', rotation: ' + ron(q) + ', scale: ' + ron(scale) + ',',
    ...components,
    '        ),',
  ].join(eol));
  return 'Some(' + id + ')';
}

function colliderComponents(size) {
  return [
    '         rigid_body_3d: Some((kind: Fixed)),',
    '         collider_3d: Some((shape: Cuboid(half_extents: ' + ron(size.map(value => value / 2)) + '), restitution: 0.0, collision_mask: 4294967295, is_sensor: false)),',
  ];
}

function fixedBox(name, parent, position, size, yaw = 0) {
  return entity(name, { parent, position, q: rotation(yaw), components: colliderComponents(size) });
}

async function asset(id) {
  const raw = existing.get(id);
  const path = raw.match(/model_path: "([^"]+)"/)[1];
  const glb = await readFile(new URL(path, import.meta.url));
  const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString());
  const positions = json.meshes.flatMap(mesh => mesh.primitives).map(primitive => json.accessors[primitive.attributes.POSITION]);
  const min = [0, 1, 2].map(axis => Math.min(...positions.map(bounds => bounds.min[axis])));
  const max = [0, 1, 2].map(axis => Math.max(...positions.map(bounds => bounds.max[axis])));
  assert.ok(json.nodes.every(node => !node.matrix && !node.translation && !node.rotation && !node.scale), 'Mesh needs node transforms: ' + path);
  return { min, max, components: componentLines(raw) };
}

function mesh(name, model, parent, center, size, yaw = 0, tint = {}) {
  const scale = size.map((extent, axis) => extent / (model.max[axis] - model.min[axis]));
  const middle = yawVector(model.min.map((min, axis) => (min + model.max[axis]) / 2 * scale[axis]), yaw);
  const position = center.map((value, axis) => value - middle[axis]);
  const components = model.components.map(line => {
    if (tint.color) line = line.replace(/base_color: \([^)]+\)/, 'base_color: ' + ron(tint.color));
    if (tint.emission) line = line.replace(/emissive: \([^)]+\)/, 'emissive: ' + ron(tint.emission));
    if (tint.shadows === false) line = line.replace('cast_shadows: 1', 'cast_shadows: 0');
    return line;
  });
  entity(name, { parent, position, q: rotation(yaw), scale, components });
}

const [floor, container, utilityContainer, support, railing, strip, leftDoor, rightDoor] = await Promise.all([451, 1627, 1660, 233, 461, 453, 1629, 1630].map(asset));
const exposedEnds = [];
const deck = entity('Freight Arena', { parent: 'Some(69)' });
const bridge = entity('Service Bridge', { parent: deck });
const physics = entity('Freight Arena Colliders', { parent: 'Some(2914)' });

function panel(name, parent, position, width, length, yaw = 0, color = [1, 1, 1, 1]) {
  mesh(name, floor, parent, position, [width, 0.055, length], yaw, { color });
}

const deckColumns = [
  [100, 108, [0.64, 0.7, 0.73, 1]],
  [108, 116, [0.77, 0.79, 0.8, 1]],
  [116, 124, [0.84, 0.86, 0.89, 1]],
  [124, 132, [0.74, 0.81, 0.88, 1]],
  [132, 140, [0.74, 0.81, 0.88, 1]],
  [140, 148, [0.85, 0.83, 0.77, 1]],
  [148, 156, [0.78, 0.77, 0.74, 1]],
  [156, 164, [0.71, 0.65, 0.59, 1]],
];

for (const [fromX, toX, color] of deckColumns) {
  for (let z = arena.minZ; z < arena.maxZ; z += 8) {
    panel('Freight Deck ' + fromX + ' ' + z, deck, [(fromX + toX) / 2, floorY - 0.0275, z + 4], toX - fromX + 0.008, 8.008, 0, color);
  }
}
fixedBox('Freight Deck Collision', physics, [132, floorY - 0.24, 118], [64, 0.48, 48]);

const bridgePanels = 10;
const bridgePanelLength = bridgeLength / bridgePanels;
for (let i = 0; i < bridgePanels; i++) {
  const p = bridgePoint((i + 0.5) * bridgePanelLength);
  p[1] -= 0.055;
  panel('Service Bridge Deck ' + (i + 1), bridge, p, bridgeWidth + 0.008, bridgePanelLength + 0.008, bridgeYaw);
}
const bridgeGround = bridgePoint(bridgeLength / 2);
bridgeGround[1] -= 0.18;
fixedBox('Service Bridge Deck Collision', physics, bridgeGround, [bridgeWidth, 0.36, bridgeLength], bridgeYaw);

const guardFrom = 4.4;
const guardTo = bridgeLength - 1.1;
const guardSegments = 8;
const guardLength = (guardTo - guardFrom) / guardSegments;
for (const side of [-1, 1]) {
  for (let i = 0; i < guardSegments; i++) {
    const p = bridgePoint(guardFrom + (i + 0.5) * guardLength, side * (bridgeWidth / 2 - 0.13));
    p[1] += 0.76;
    const suffix = (side < 0 ? ' Left ' : ' Right ') + (i + 1);
    mesh('Service Bridge Rail' + suffix, railing, bridge, p, [guardLength + 0.02, 1.55, 0.26], bridgeYaw - Math.PI / 2);
    if (i % 2 === 0) {
      const lamp = [...p];
      lamp[1] += 0.68;
      mesh('Service Bridge Beacon' + suffix, strip, bridge, lamp, [1.25, 0.085, 0.16], bridgeYaw - Math.PI / 2, { color: [1, 0.59, 0.22, 1], emission: [4, 1.5, 0.2], shadows: false });
    }
  }
  const p = bridgePoint((guardFrom + guardTo) / 2, side * (bridgeWidth / 2 - 0.13));
  p[1] += 0.775;
  fixedBox('Service Bridge Rail Collision ' + side, physics, p, [0.26, 1.55, guardTo - guardFrom], bridgeYaw);
}

for (const [x, z] of [[103, 99], [103, 136], [125, 97], [125, 139], [143, 97], [143, 139], [160, 99], [160, 136]]) {
  mesh('Freight Deck Support ' + x + ' ' + z, support, deck, [x, floorY - 8, z], [3.2, 16, 3.2]);
}

function containerRow(name, from, to, across, yaw, sizeZ, tint) {
  const count = Math.round((to - from) / 6);
  const length = (to - from) / count;
  const northSouth = yaw === 0;
  for (let i = 0; i < count; i++) {
    const coordinate = from + (i + 0.5) * length;
    const p = northSouth ? [across, floorY + 1.6, coordinate] : [coordinate, floorY + 1.6, across];
    const model = i % 3 === 1 ? utilityContainer : container;
    mesh(name + ' Container ' + (i + 1), model, deck, p, [sizeZ, 3.2, length + 0.01], yaw, { color: tint });
    if (i === count - 1) exposedEnds.push([name, p, [sizeZ, 3.2, length], yaw, tint]);
  }
  const mid = (from + to) / 2;
  const p = northSouth ? [across, floorY + 1.6, mid] : [mid, floorY + 1.6, across];
  fixedBox(name + ' Bulkhead Collision', physics, p, [sizeZ, 3.2, to - from], yaw);
}

containerRow('Freight North', 100, 164, 95.15, Math.PI / 2, 2.3, [0.62, 0.77, 0.94, 1]);
containerRow('Freight South', 100, 164, 140.85, Math.PI / 2, 2.3, [0.94, 0.72, 0.47, 1]);
containerRow('Freight East', 94, 142, 162.85, 0, 2.3, [0.68, 0.69, 0.75, 1]);
containerRow('Freight West North', 94, 115.5, 101.15, 0, 2.3, [0.68, 0.69, 0.75, 1]);
containerRow('Freight West South', 127.3, 142, 101.15, 0, 2.3, [0.68, 0.69, 0.75, 1]);

const covers = [
  ['West Loading Row', 114.7, 111.3, 0.17, [3.1, 3.05, 6.2]],
  ['West Generator Bank', 122.5, 117.5, Math.PI / 2, [3.05, 2.4, 7]],
  ['West Staging Bay', 111.8, 123, -0.32, [3, 2.7, 5.7]],
  ['West Utility Corner', 122, 136, Math.PI / 2, [2.8, 2.2, 5.4]],
  ['East Loading Row', 149.7, 111.8, -0.21, [3.1, 3.05, 6.2]],
  ['East Generator Bank', 143.7, 118.5, Math.PI / 2, [3, 2.4, 7.2]],
  ['East Staging Bay', 153.8, 124.2, 0.25, [3, 2.7, 5.7]],
  ['East Utility Corner', 143, 136.4, Math.PI / 2, [2.8, 2.2, 5.4]],
];

for (const [name, x, z, yaw, dimensions] of covers) {
  const p = [x, floorY + dimensions[1] / 2, z];
  const west = x < 132;
  const color = west ? [0.75, 0.86, 1, 1] : [1, 0.79, 0.51, 1];
  mesh(name, west ? container : utilityContainer, deck, p, dimensions, yaw, { color });
  exposedEnds.push([name, p, dimensions, yaw, color]);
  fixedBox(name + ' Collision', physics, p, dimensions, yaw);
}

for (const [label, x, z, color] of [
  ['North Drop', 133, 103, [0.26, 2, 5]],
  ['South Drop', 133, 133, [5, 2.05, 0.3]],
  ['West Entry', 104, 121.5, [4.2, 1.8, 0.2]],
  ['East Service', 159, 117, [1.3, 2.3, 3.5]],
]) {
  for (const side of [-1, 1]) {
    mesh(label + ' Deck Marker ' + side, strip, deck, [x + side * 1.65, floorY + 0.02, z], [3.3, 0.034, 0.14], Math.PI / 2, { emission: color, shadows: false });
  }
}

for (const [label, point, color, power, range] of [
  ['North Key', [130, 7, 106], [0.56, 0.76, 1], 27, 29],
  ['South Key', [136, 7, 132], [1, 0.72, 0.48], 28, 29],
  ['West Fill', [112, 6, 119], [0.71, 0.85, 1], 17, 24],
  ['East Fill', [153, 6, 120], [1, 0.84, 0.66], 17, 24],
  ['Bridge Entry', [69, 2.7, 83.5], [1, 0.72, 0.28], 11, 17],
  ['Bridge Middle', [84, 3.4, 102], [1, 0.72, 0.28], 14, 20],
]) {
  entity('Freight Arena ' + label, { parent: deck, position: point, components: ['         point_light: Some((color: ' + ron(color) + ', intensity: ' + power.toFixed(1) + ', range: ' + range.toFixed(1) + ')),'] });
}

// Preserve the gate's mesh and upper collision while opening a passage through the original bay.
const door = existing.get(1395);
assert.ok(door.includes('structure_littledoorimposter.002_door'));
const openDoor = door.replace(/translation: \([^)]+\)/, 'translation: ' + ron([4.86294, 9.73739, 7.16319]));
const lintel = existing.get(3232);
assert.ok(lintel.includes('Col_struct_StartHall9'));
const lintelRotation = -0.872665;
const lintelCenter = [76.1061, 13.8, 90.6997];
const newLintelBottom = 2.55;
const lintelHeight = 28.8 - newLintelBottom;
const openLintel = lintel.replace(/translation: \([^)]+\)/, 'translation: ' + ron([lintelCenter[0], newLintelBottom + lintelHeight / 2, lintelCenter[2]])).replace(
  /half_extents: \([^)]+\)/, 'half_extents: ' + ron([14, lintelHeight / 2, 5]),
);
nextId = 79198; // Retain the bridge jamb IDs across arena roster changes.
for (const [name, from, to] of [['Port Jamb', -5, -1.98], ['Starboard Jamb', 4.15, 5]]) {
  const local = yawVector([0, 0, (from + to) / 2], lintelRotation);
  fixedBox('Service Bridge ' + name + ' Collision', physics, [lintelCenter[0] + local[0], (floorY + newLintelBottom) / 2, lintelCenter[2] + local[2]], [28, newLintelBottom - floorY, to - from], lintelRotation);
}

nextId = 79221; // Keep the original container door IDs.

// Both container shells omit the +Z end. Attach the original pair of doors wherever that end is exposed.
for (const [name, center, [width, height, depth], yaw, color] of exposedEnds) {
  for (const side of [-1, 1]) {
    const offset = yawVector([side * width * 0.205, 0, depth * 0.472], yaw);
    const point = center.map((v, i) => v + offset[i]);
    mesh(name + (side < 0 ? ' Door L' : ' Door R'), side < 0 ? leftDoor : rightDoor, deck, point, [width * 0.41, height * 0.83, 0.15], yaw, { color });
  }
}

const replaced = source.replace(door.replaceAll('\n', eol), openDoor.replaceAll('\n', eol)).replace(lintel.replaceAll('\n', eol), openLintel.replaceAll('\n', eol));
const closing = replaced.lastIndexOf(eol + '    ],');
assert.ok(closing > 0, 'Scene entity array closure is missing');
const section = [startMarker, ...additions, endMarker].join(eol) + eol;
const insertion = sectionStart === -1 ? closing + eol.length : sectionStart + replaced.length - withoutArena.length;
const rebuilt = replaced.slice(0, insertion) + section + replaced.slice(insertion);
const output = rebuilt.replace(entityPattern, (block, _, name) => name === 'TpsMatchControls'
  ? block.replace(/ui_text: Some\(\(text: "[^"]+"/, 'ui_text: Some((text: "' + matchControls + '"')
  : block);

async function validateScripts(contents, blocks, avatar) {
  const prefix = 'assets/Scripts/';
  const directory = fileURLToPath(new URL(prefix, import.meta.url));
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  const files = new Set(entries.filter(entry => !entry.isDirectory()).map(entry => relative(directory, join(entry.parentPath, entry.name)).split(sep).join('/')).sort());
  const legacy = [...files].filter(file => /\.m?js(?:\.meta)?$/i.test(file));
  assert.equal(legacy.length, 0, 'Remove legacy JavaScript assets: ' + legacy.join(', '));
  assert.ok(!/script_path:\s*"[^"]+\.m?js"/i.test(contents), 'Scene contains a JavaScript binding');
  const runtimeAsset = file => /\.ts$/i.test(file) && !/\.d\.ts$/i.test(file);
  for (const file of files) {
    if (file.endsWith('.meta') && runtimeAsset(file.slice(0, -5))) assert.ok(files.has(file.slice(0, -5)), 'Orphan script sidecar: ' + prefix + file);
    if (runtimeAsset(file)) assert.ok(files.has(file + '.meta'), 'Missing script sidecar: ' + prefix + file + '.meta');
  }

  function guid(tuple, path) {
    assert.match(tuple ?? '', /^\s*\d+(?:\s*,\s*\d+){15}\s*,?\s*$/, 'Expected a 16-byte GUID for ' + path);
    const bytes = tuple.match(/\d+/g).map(Number);
    assert.ok(bytes.some(Boolean) && bytes.every(byte => byte <= 255), 'Invalid GUID for ' + path);
    return bytes.join(',');
  }

  function runtimeSpecifier(statement) {
    const onlyTypes = clause => clause?.elements?.length > 0 && clause.elements.every(element => element.isTypeOnly);
    if (ts.isImportDeclaration(statement)) {
      const clause = statement.importClause;
      if (clause?.isTypeOnly || (!clause?.name && onlyTypes(clause?.namedBindings))) return;
    } else if (ts.isExportDeclaration(statement)) {
      if (statement.isTypeOnly || onlyTypes(statement.exportClause)) return;
    } else return;
    return statement.moduleSpecifier?.text;
  }

  function rejectLegacyDynamicImports(node, path) {
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [specifier] = node.arguments;
      if (specifier && ts.isStringLiteral(specifier)) assert.doesNotMatch(specifier.text, /\.m?js$/i, 'Legacy JavaScript import in ' + path);
    }
    ts.forEachChild(node, child => rejectLegacyDynamicImports(child, path));
  }

  const scripts = new Map(await Promise.all([...files].filter(runtimeAsset).map(async file => {
    const path = prefix + file;
    const [source, meta] = await Promise.all([
      readFile(join(directory, file), 'utf8'),
      readFile(join(directory, file + '.meta'), 'utf8'),
    ]);
    assert.match(meta, /\bschema_version:\s*2\s*,/, 'Invalid script sidecar schema for ' + path);
    assert.match(meta, /\bimporter:\s*Script\s*,/, 'Invalid script importer for ' + path);
    const module = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS);
    const imports = module.statements.map(runtimeSpecifier).filter(specifier => specifier !== undefined);
    rejectLegacyDynamicImports(module, path);
    return [path, { imports, module, guid: guid(meta.match(/\bguid:\s*\(\(([\d,\s]+)\)\)/)?.[1], path) }];
  })));
  assert.equal(new Set([...scripts.values()].map(script => script.guid)).size, scripts.size, 'Repeated script GUID');

  const bindings = [[1, 'TpsPlayerController'], [45, 'TpsForkliftOrbit'], [61, 'TpsHud']];
  const entities = new Map(blocks.map(match => [+match[1], match[0]]));
  validateHud(entities, scripts.get(prefix + 'TpsHud.ts')?.module);
  const prefabRoot = [...avatar.matchAll(entityPattern)].find(match => match[2] === 'Avatar');
  const slotPattern = /\(\s*slot_id:\s*1,\s*enabled:\s*true,\s*script_guid:\s*Some\(\(\(([\d,\s]+)\)\)\),\s*script_path:\s*"([^"]+)"/;
  assert.equal((contents.match(/\bscript_path:/g) ?? []).length, bindings.length, 'Unexpected number of scene script slots');
  const reachable = new Set();
  assert.equal((avatar.match(/\bscript_path:/g) ?? []).length, 1, 'Unexpected number of avatar script slots');
  for (const [id, name] of [...bindings, [0, 'TpsAvatar']]) {
    const path = prefix + name + '.ts';
    const script = scripts.get(path);
    assert.ok(script, 'Missing script asset: ' + path);
    const slot = (id ? entities.get(id) : prefabRoot?.[0])?.match(slotPattern);
    assert.equal(slot?.[2], path, 'Missing enabled script binding on entity ' + id);
    assert.equal(guid(slot[1], path), script.guid, 'Script binding GUID differs from sidecar for ' + path);
    reachable.add(path);
  }
  for (const path of reachable) {
    for (const specifier of scripts.get(path).imports) {
      if (specifier === '@mengine/sdk') continue;
      assert.ok(!/\.m?js$/i.test(specifier), 'Legacy JavaScript import in ' + path);
      assert.ok(/^\.\.?\//.test(specifier) && !specifier.includes('//'), 'Expected a relative runtime import in ' + path + ': ' + specifier);
      const dependency = posix.join(posix.dirname(path), specifier);
      assert.ok(scripts.has(dependency), 'Missing runtime module ' + specifier + ' imported by ' + path);
      reachable.add(dependency);
    }
  }
  const unreachable = [...scripts.keys()].filter(path => !reachable.has(path));
  assert.equal(unreachable.length, 0, 'Unreachable runtime modules: ' + unreachable.join(', '));
  console.log('TPS scripts:', scripts.size, 'TypeScript assets;', bindings.length, 'scene bindings;', 1, 'Prefab binding;', scripts.size - bindings.length - 1, 'runtime dependencies');
}

function validateHud(entities, module) {
  const hud = entities.get(61);
  const fields = [...hud.matchAll(/\(name: "(\w+)", value: (EntityRef|EntityList)\(([^\r\n]+)\)\),/g)];
  const componentKinds = { Text: 'ui_text', Button: 'ui_button', Image: 'ui_image' };
  const listKinds = {
    legacyHud: [4], matchPanels: [5], crosshair: [3, 'Image'], roles: [3, 'Image'], rules: [5, 'Image'],
    seatPanels: [4, 'Image'], seatTexts: [4, 'Text'], rankRows: [9, 'Image'], rankPlaces: [9, 'Text'],
    rankNames: [9, 'Text'], rankKills: [9, 'Text'], rankDeaths: [9, 'Text'],
  };
  const hudClass = module?.statements.find(statement => ts.isClassDeclaration(statement) && statement.name?.text === 'TpsHud');
  const declarations = hudClass?.members.filter(member => ts.getDecorators(member)?.some(decorator => decorator.expression.getText(module) === 'serializeField'));
  assert.deepEqual(fields.map(field => field[1]), declarations?.map(field => field.name.getText(module)), 'HUD fields differ from the script schema');

  const bound = new Set();
  for (const [[, field, kind, value], declaration] of fields.map((field, index) => [field, declarations[index]])) {
    const type = declaration.type.getText(module);
    const list = listKinds[field];
    const ids = [...value.matchAll(/Entity\((\d+)\)/g)].map(match => +match[1]);
    assert.equal(kind, list ? 'EntityList' : 'EntityRef', 'Wrong binding kind for ' + field);
    assert.equal(ids.length, list?.[0] ?? 1, 'Wrong binding length for ' + field);
    assert.equal(value, list ? '[' + ids.map(id => 'Entity(' + id + ')').join(', ') + ']' : 'Entity(' + ids[0] + ')', 'Invalid binding for ' + field);
    const widget = componentKinds[list?.[1] ?? type.split(' | ')[0]];
    for (const id of ids) {
      assert.ok(!bound.has(id), 'Repeated HUD target ' + id);
      bound.add(id);
      if (widget) assert.ok(entities.get(id)?.includes(widget + ': Some('), 'Missing ' + widget + ' on HUD target ' + id);
      const visited = new Set();
      let parent = id;
      while (parent && parent !== 61 && !visited.has(parent)) {
        visited.add(parent);
        parent = Number(entities.get(parent)?.match(/parent_id: Some\((\d+)\)/)?.[1]);
      }
      assert.equal(parent, 61, 'HUD target is outside the bound Canvas: ' + id);
    }
  }
}

async function validate(contents) {
  const blocks = [...contents.matchAll(entityPattern)];
  const controller = blocks.find(match => match[2] === 'PlayerRoot')?.[0];
  const prefabs = new Map(await Promise.all(['Avatar', 'CharacterBody', 'Bolt', ...avatarColors.map(color => 'Avatar' + color)].map(async name => {
    const path = 'assets/Prefabs/' + name + '.prefab.ron';
    const [source, meta] = await Promise.all([readFile(new URL(path, import.meta.url), 'utf8'), readFile(new URL(path + '.meta', import.meta.url), 'utf8')]);
    assert.match(meta, /schema_version: 2,/);
    assert.match(meta, /importer: Prefab,/);
    const guid = meta.match(/guid: (\(\([\d, ]+\)\))/)?.[1];
    assert.ok(guid, 'Missing Prefab GUID ' + path);
    const reference = 'guid: Some(' + guid + '), path: "' + path + '"';
    if (name === 'CharacterBody' || name === 'Bolt') assert.ok(controller?.includes('AssetRef(' + reference + ')'), 'Invalid scene Prefab reference ' + path);
    return [name, { source, guid, reference }];
  })));
  assert.equal(new Set([...prefabs.values()].map(prefab => prefab.guid)).size, prefabs.size, 'Repeated Prefab GUID');
  assert.equal((controller.match(/value: AssetRef/g) ?? []).length, 2, 'Unexpected scalar scene Prefab reference');
  const avatarList = controller.match(/name: "avatars", value: AssetList\(\[([\s\S]*?)\]\)/)?.[1];
  assert.deepEqual(avatarList?.trim().split(/\r?\n/).map(line => line.trim()), ['Avatar', ...avatarColors.map(color => 'Avatar' + color)].map(name => '(' + prefabs.get(name).reference + '),'), 'Wrong order or GUID in the avatar list');
  for (const [name, id] of [['camera', 8], ['jumpSound', 6], ['hitSound', 7], ['shootSound', 5], ['muzzleLight', 3], ['impactFx', 60]]) {
    assert.ok(controller.includes('(name: "' + name + '", value: EntityRef(Entity(' + id + ')))') && blocks.some(match => +match[1] === id), 'Invalid scene entity reference ' + name);
  }
  const avatar = prefabs.get('Avatar');
  await validateScripts(contents, blocks, avatar.source);
  for (const base of ['Avatar', 'CharacterBody', 'Bolt']) {
    const entities = [...prefabs.get(base).source.matchAll(entityPattern)];
    assert.equal(entities.filter(match => match[0].split('\n')[0].includes('parent_id: None')).length, 1, base + ' has one root');
    assert.match(entities[0][0].split('\n')[0], /active: false/);
  }
  assert.doesNotMatch(avatar.source, /collider_3d:|audio_listener:|camera:/);
  assert.match(avatar.source, /model_path: "assets\/Models\/player.glb"/);
  assert.equal((avatar.source.match(/\(name: "[^"]+", motion:/g) ?? []).length, 11);
  assert.match(prefabs.get('CharacterBody').source, /layer: 1,[\s\S]*kind: KinematicPosition[\s\S]*shape: CapsuleY[\s\S]*collision_mask: 1, is_sensor: false[\s\S]*character_controller_3d: Some/);
  assert.doesNotMatch(prefabs.get('Bolt').source, /collider_3d:|rigid_body_3d:|scripts:/);
  for (const [index, color] of avatarColors.entries()) {
    const { source } = prefabs.get('Avatar' + color);
    assert.ok(source.includes('base: (guid: Some(' + avatar.guid + '), path: "assets/Prefabs/Avatar.prefab.ron")'), color + ' avatar base');
    assert.ok(source.includes('source_entity_id: 2, fields: [(key: "mesh.base_color", op: Set(' + ron(viewTints[index]) + '))])'), color + ' avatar tint');
  }
  const ids = new Set(blocks.map(match => +match[1]));
  assert.equal(ids.size, blocks.length, 'Repeated stable ID');
  for (const match of blocks) {
    const parent = match[0].match(/parent_id: Some\((\d+)\)/);
    if (parent) assert.ok(ids.has(+parent[1]), 'Missing parent of ' + match[2]);
  }
  const colliders = blocks.filter(match => match[0].includes('kind: Fixed') && match[0].includes('Cuboid(half_extents')).map(match => {
    const field = name => match[0].match(new RegExp(name + ': \\(([^)]+)\\)'))[1].split(',').map(Number);
    return { name: match[2], position: field('translation'), q: field('rotation'), half: field('half_extents') };
  });
  function inside(point, box) {
    const [a, b, c] = point.map((value, i) => value - box.position[i]);
    const [x, y, z, w] = box.q;
    const t = [2 * (z * b - y * c), 2 * (x * c - z * a), 2 * (y * a - x * b)];
    const local = [a + w * t[0] - y * t[2] + z * t[1], b + w * t[1] - z * t[0] + x * t[2], c + w * t[2] - x * t[1] + y * t[0]];
    return local.every((value, i) => Math.abs(value) < box.half[i] + 0.00001);
  }
  const deckCollision = colliders.find(box => box.name === 'Freight Deck Collision');
  const bridgeCollision = colliders.find(box => box.name === 'Service Bridge Deck Collision');
  const solids = colliders.filter(box => box !== deckCollision && box !== bridgeCollision);
  const standable = (x, z) => inside([x, floorY - 0.02, z], deckCollision) && !solids.some(box => inside([x, floorY + 0.9, z], box));
  for (const [x, z] of spawnPoints) {
    for (const dx of [-0.45, 0, 0.45]) {
      for (const dz of [-0.45, 0, 0.45]) assert.ok(standable(x + dx, z + dz), 'Obstructed spawn at ' + x + ',' + z);
    }
  }
  for (let z = 103; z <= 133; z += 0.25) {
    assert.ok(standable(133, z), 'Blocked direct competitive sightline at z=' + z);
  }
  for (let distance = 0.45; distance < bridgeLength; distance += 0.25) {
    for (const offset of [-2.1, 0, 2.1]) {
      const [x, , z] = bridgePoint(distance, offset);
      assert.ok(inside([x, floorY - 0.02, z], bridgeCollision) || standable(x, z), 'Bridge gap at ' + distance);
      const obstruction = solids.find(box => inside([x, floorY + 0.9, z], box));
      assert.ok(!obstruction, 'Bridge obstruction at ' + distance + ' offset ' + offset + ': ' + obstruction?.name);
    }
  }
  const queue = [[103, 122]];
  const visited = new Set([queue[0].join(',')]);
  for (let index = 0; index < queue.length; index++) {
    const [x, z] = queue[index];
    for (const [nx, nz] of [[x - 1, z], [x + 1, z], [x, z - 1], [x, z + 1]]) {
      const key = nx + ',' + nz;
      if (visited.has(key) || !standable(nx, nz)) continue;
      visited.add(key);
      queue.push([nx, nz]);
    }
  }
  for (const point of spawnPoints) assert.ok(visited.has(point.join(',')), 'Isolated spawn at ' + point);
  for (let x = arena.minX + 2; x < arena.maxX - 1; x++) {
    for (let z = arena.minZ + 2; z < arena.maxZ - 1; z++) {
      if (standable(x, z)) assert.ok(visited.has(x + ',' + z), 'Isolated arena floor at ' + x + ',' + z);
    }
  }
  assert.equal(blocks.filter(match => / Door [LR]$/.test(match[2]) && +match[1] >= 79000 && +match[1] < 80000).length, (covers.length + 5) * 2);
  assert.doesNotMatch(contents, /RedRobot_\d+|TpsRedRobot\.js|name: "LaserBeam"/);
  assert.doesNotMatch(contents, /name: "(?:RemotePlayer(?:Model)?_|RemoteMuzzle_|PlayerBullet_)\d+"/);
  assert.equal(blocks.find(match => +match[1] === 79198)?.[2], 'Service Bridge Port Jamb Collision');
  assert.ok(blocks.find(match => match[2] === 'TpsMatchControls')?.[0].includes('text: "' + matchControls + '"'));
  console.log('Arena:', additions.length, 'entities;', visited.size, 'connected one-meter samples;', spawnPoints.length, 'player spawns;', viewTints.length, 'avatar variants;', bridgeLength.toFixed(2), 'm bridge');
}

await validate(output);
const args = process.argv.slice(2);
assert.ok(args.length <= 1 && args.every(arg => arg === '--write' || arg === '--check'), 'Use --check or --write');
if (args[0] === '--write') await writeFile(fileURLToPath(sceneFile), output, 'utf8');
else assert.equal(scene === output, true, 'Main scene differs from generated arena; use --write');
