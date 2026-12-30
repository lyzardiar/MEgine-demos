import assert from 'node:assert/strict';
import { test } from 'node:test';
import { counterFrames, validateCounterSamples } from './test-native-counters.mjs';
import { makeSoakReplay } from './test-native-soak.mjs';

const replay = makeSoakReplay(3);
const schedule = counterFrames(replay);

function snapshot() {
    return { schema: 1, world_entities: 100, scripts: { session_active: true, instances: 12, running: 3 },
        audio_mounted: true, audio_playback: { active_voices: 0, max_voices: 32, active_streams: 0, max_streams: 8 },
        shared_audio: { store_present: true, slots: 3, resident_slots: 3, live_leases: 3 },
        render: { mesh_slots: 16, sprite_slots: 0, render_texture_active: 0, render_texture_reserved: 2 } };
}

function run(change = () => {}) {
    const rows = schedule.map(({ frame }) => ({ frame, counters: snapshot() }));
    const exit = { kind: 'exit', counters: snapshot() };
    Object.assign(exit.counters, { world_entities: 70, scripts: { session_active: false, instances: 0, running: 0 },
        audio_mounted: false, shared_audio: null, render: null });
    change(rows, exit);
    return validateCounterSamples(rows, exit, schedule);
}

test('counter schedule selects matching phases from all rounds and stays within replay sample ranges', () => {
    assert.equal(schedule.length, 11);
    assert.equal(schedule[0].frame, replay.warm);
    assert.equal(schedule.at(-1).frame, replay.menu);
    assert.equal(new Set(schedule.map(({ frame }) => frame)).size, schedule.length);
    assert.ok(schedule.every(({ frame }) => replay.ranges.some(({ first, last, every = 1 }) => frame >= first && frame <= last && (frame - first) % every === 0)));
    assert.equal(counterFrames(makeSoakReplay(20)).length, 62);
});

test('counters allow bounded playback and running slot fluctuations', () => {
    const result = run(rows => {
        rows[2].counters.audio_playback.active_voices = 20;
        rows[2].counters.audio_playback.active_streams = 8;
        rows[5].counters.scripts.running = 12;
        rows[5].counters.render.render_texture_active = 2;
        rows.at(-1).counters.render.mesh_slots = 20;
    });
    assert.equal(result.status, 'complete');
    assert.equal(result.exit.world_entities, 70);
    assert.equal(result.exit.render, null);
});

test('counters reject invalid capacities and incomplete teardown', () => {
    assert.throws(() => run(rows => { rows[2].counters.audio_playback.active_voices = 33; }), /capacity/);
    assert.throws(() => run(rows => { rows[2].counters.audio_playback.active_streams = 9; }), /capacity/);
    assert.throws(() => run(rows => { rows[2].counters.render.render_texture_active = 3; }), /renderer residency/);
    assert.throws(() => run(rows => { rows[2].counters.scripts.running = 13; }), /script lifecycle/);
    assert.throws(() => run(rows => { rows[2].counters.shared_audio.resident_slots = 4; }), /shared audio residency/);
    assert.throws(() => run((_, exit) => { exit.kind = 'sample'; }), /Missing replay exit counters/);
    assert.throws(() => run((_, exit) => { exit.counters.scripts.instances = 1; }), /running scripts at exit/);
    assert.throws(() => run((_, exit) => { exit.counters.audio_mounted = true; }), /shared audio mount at exit/);
    assert.throws(() => run((_, exit) => { exit.counters.audio_playback.active_voices = 1; }), /survived Player teardown/);
    assert.throws(() => run((_, exit) => { exit.counters.world_entities = 101; }), /entity count grew/);
});

test('counters reject small persistent leaks against a matching phase', () => {
    for (const [key, change] of [
        ['world_entities', row => row.world_entities++],
        ['instances', row => row.scripts.instances++],
        ['shared_slots', row => row.shared_audio.slots++],
        ['shared_leases', row => row.shared_audio.live_leases++],
        ['mesh_slots', row => row.render.mesh_slots++],
        ['sprite_slots', row => row.render.sprite_slots++],
        ['render_texture_reserved', row => row.render.render_texture_reserved++],
    ]) assert.throws(() => run(rows => change(rows[5].counters)), new RegExp(`Counter ${key} changed at combat`));
});

test('counters preserve unavailable data as null and mark acceptance incomplete', () => {
    const result = run(rows => { rows[2].counters.render = null; });
    assert.equal(result.status, 'incomplete');
    assert.deepEqual(result.missing, [{ checkpoint: `combat F${schedule[2].frame}`, field: 'render' }]);
    assert.equal(result.checkpoints[2].counters.render, null);
});
test('built-in clips expose zero shared slots and leave shared asset coverage unexercised', () => {
    const result = run(rows => {
        for (const row of rows) row.counters.shared_audio = { store_present: false, slots: 0, resident_slots: 0, live_leases: 0 };
    });
    assert.equal(result.status, 'complete');
    assert.equal(result.shared_audio_exercised, false);
    assert.equal(run().shared_audio_exercised, true);
});
