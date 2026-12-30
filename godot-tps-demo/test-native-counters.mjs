import { require } from './test-native-soak.mjs';

export function counterFrames(replay) {
    return [{ frame: replay.warm, phase: 'menu' }, ...replay.matches.flatMap(({ opening, combat, results }, i) => {
        const middle = combat.first + Math.floor((combat.last - combat.first) / (2 * combat.every)) * combat.every;
        return [{ frame: opening, phase: 'opening', round: i + 1 }, { frame: middle, phase: 'combat', round: i + 1 },
            { frame: results, phase: 'results', round: i + 1 }];
    }), { frame: replay.menu, phase: 'menu' }];
}

export function validateCounterSamples(rows, exit, schedule) {
    require(exit?.kind === 'exit', 'Missing replay exit counters');
    const countersByFrame = new Map(rows.filter(row => Object.hasOwn(row, 'counters')).map(row => [row.frame, row.counters]));
    require(countersByFrame.size === schedule.length, 'Unexpected replay counter frame count');
    const missing = [];
    const baselines = new Map();
    let sharedAudioExercised = false;
    const count = (value, label) => {
        require(Number.isSafeInteger(value) && value >= 0, `Invalid count for ${label}`);
        return value;
    };
    const available = (value, key, label) => {
        require(value === null || value && typeof value === 'object', `Missing ${key} field at ${label}`);
        if (value === null) missing.push({ checkpoint: label, field: key });
        return value;
    };

    const validate = (snapshot, label, stopped) => {
        require(snapshot?.schema === 1, `Missing or invalid replay counters at ${label}`);
        const { scripts, shared_audio: shared, audio_playback: audio, audio_mounted, render } = snapshot;
        const totals = { world_entities: count(snapshot.world_entities, `${label} world_entities`) };
        require(audio_mounted === !stopped, `Unexpected shared audio mount at ${label}`);
        if (available(scripts, 'scripts', label)) {
            totals.instances = count(scripts.instances, `${label} script instances`);
            const running = count(scripts.running, `${label} running scripts`);
            require(scripts.session_active === !stopped && running <= totals.instances, `Invalid script lifecycle at ${label}`);
            require(stopped ? totals.instances === 0 : running >= 2, `Unexpected running scripts at ${label}`);
        }
        if (available(audio, 'audio_playback', label)) {
            const voices = count(audio.active_voices, `${label} active voices`);
            const streams = count(audio.active_streams, `${label} active streams`);
            const voiceLimit = count(audio.max_voices, `${label} voice limit`);
            const streamLimit = count(audio.max_streams, `${label} stream limit`);
            require(voiceLimit > 0 && streamLimit > 0 && voices <= voiceLimit && streams <= streamLimit && streams <= voices, `Audio playback exceeded its capacity at ${label}`);
            if (stopped) require(voices === 0 && streams === 0, 'Audio playback survived Player teardown');
        }
        if (stopped) {
            require(shared === null && render === null, 'Unexpected renderer or shared audio store after Player teardown');
        } else {
            if (available(shared, 'shared_audio', label)) {
                totals.shared_slots = count(shared.slots, `${label} shared slots`);
                totals.shared_resident = count(shared.resident_slots, `${label} resident shared slots`);
                totals.shared_leases = count(shared.live_leases, `${label} shared leases`);
                require(typeof shared.store_present === 'boolean' && (shared.store_present || totals.shared_slots === 0 && totals.shared_resident === 0 && totals.shared_leases === 0),
                    `Invalid shared audio store at ${label}`);
                require(totals.shared_resident <= totals.shared_slots && totals.shared_leases >= totals.shared_resident, `Invalid shared audio residency at ${label}`);
                sharedAudioExercised ||= totals.shared_resident > 0;
            }
            if (available(render, 'render', label)) {
                totals.mesh_slots = count(render.mesh_slots, `${label} mesh slots`);
                totals.sprite_slots = count(render.sprite_slots, `${label} sprite slots`);
                totals.render_texture_reserved = count(render.render_texture_reserved, `${label} reserved Render Texture slots`);
                const active = count(render.render_texture_active, `${label} active Render Texture slots`);
                require(totals.mesh_slots > 0 && active <= totals.render_texture_reserved, `Invalid renderer residency at ${label}`);
            }
        }
        return totals;
    };

    const checkpoints = schedule.map(entry => {
        const { frame, phase } = entry;
        const counters = countersByFrame.get(frame);
        const label = `${phase} F${frame}`;
        const totals = validate(counters, label, false);
        if (!baselines.has(phase)) baselines.set(phase, {});
        const baseline = baselines.get(phase);
        for (const [key, value] of Object.entries(totals)) {
            // Presentation can load combat assets after the first menu checkpoint.
            if (phase === 'menu' && ['mesh_slots', 'sprite_slots', 'render_texture_reserved'].includes(key)) continue;
            baseline[key] ??= value;
            require(value === baseline[key], `Counter ${key} changed at ${label}: ${baseline[key]} -> ${value}`);
        }
        return { ...entry, counters };
    });
    const stopped = validate(exit.counters, 'exit', true);
    require(stopped.world_entities <= checkpoints.at(-1).counters.world_entities, 'World entity count grew during Player teardown');
    return { status: missing.length ? 'incomplete' : 'complete', shared_audio_exercised: sharedAudioExercised, checkpoints, exit: exit.counters, missing };
}
