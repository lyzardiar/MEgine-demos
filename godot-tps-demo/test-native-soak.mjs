const roundTicks = 60 * 60;
const poolSizes = { Avatar: 9, CharacterBody: 9, Bolt: 9 };
const phases = { menu: 'TpsMenu', playing: 'TpsMatch', results: 'TpsResults' };
const hosts = ['PlayerRoot', 'TpsHudCanvas'];
const rankNames = Array.from({ length: 5 }, (_, i) => `TpsRank${i}Name`);
const roster = ['玩家（你）', ...[1, 2, 3, 4].map(i => `机器人 ${i}`)].sort();
const hudTexts = ['TpsTitle', 'TpsBots', 'TpsRoleHint', 'TpsMenuError', 'TpsMenuStartLabel', 'TpsHealth', 'TpsMatchKills',
    'TpsMatchDeaths', 'TpsMatchRule', 'TpsMatchClock', 'TpsResultsRule', 'TpsResultsStatus', ...rankNames];

export const soakMaxRounds = 20;

export function require(condition, message) {
    if (!condition) throw new Error(message);
}

export function makeSoakReplay(value) {
    const rounds = Number(value);
    require(/^[0-9]+$/.test(String(value)) && rounds >= 2 && rounds <= soakMaxRounds, `Expected --rounds from 2 to ${soakMaxRounds}`);
    const frames = [];
    const ranges = [];
    const matches = [];
    const step = count => frames.push(...Array(count).fill('(checks: [])'));
    const key = name => frames.push(`(input: "[Key(${name})]", checks: [])`);
    const capture = () => {
        const frame = frames.length;
        ranges.push({ first: frame, last: frame });
        return frame;
    };

    step(240);
    key('F6');
    step(3);
    key('F2');
    step(4);
    const warm = capture();
    for (let i = 0; i < rounds; i++) {
        key('Enter');
        const start = frames.length;
        step(24);
        const opening = capture();
        const combat = { first: start + 120, last: start + roundTicks - 120, every: 6 };
        ranges.push(combat);
        step(roundTicks);
        const results = capture();
        matches.push({ opening, combat, results });
    }
    key('Escape');
    step(24);
    const menu = capture();

    const targets = [...Object.keys(poolSizes).map(name => ({ key: name, name, max_matches: poolSizes[name], min_matches: poolSizes[name], transform: name === 'Avatar' })),
        ...[...Object.values(phases), ...hosts].map(name => ({ key: name, name })),
        ...hudTexts.map(name => ({ key: name, name, text_bytes: 128 }))];
    return { script: `CanvasAcceptance(frames: [\n  ${frames.join(',\n  ')}\n])\n`, ranges, targets, matches, warm, menu, timeout: 120_000 * rounds };
}

export function checkSoakLog(log) {
    for (const [i, raw] of log.split(/\r?\n/).entries()) {
        const line = raw.replace(/\x1b\[[0-9;]*m/g, '');
        const scriptError = /\bERROR\s+me_script(?:\b|::)/.test(line) || /\bERROR\b.*\[Script /.test(line);
        require(!scriptError && !/TPS Prefab bindings are incomplete|panicked at/.test(line), `Player diagnostic on line ${i + 1}: ${line}`);
    }
}

export function parseSoakSamples(text) {
    return text.trim().split(/\r?\n/).map((line, index) => {
        try { return JSON.parse(line); } catch { throw new Error(`Invalid JSON sample on line ${index + 1}`); }
    });
}

export function validateSoakSamples(text, replay) { return validateSoakRows(parseSoakSamples(text), replay); }

export function validateSoakRows(rows, replay) {
    const frames = replay.ranges.flatMap(({ first, last, every = 1 }) => Array.from({ length: 1 + Math.floor((last - first) / every) }, (_, i) => first + i * every));
    require(rows.length === frames.length, `Expected ${frames.length} soak samples, got ${rows.length}`);
    const entities = Object.fromEntries([...Object.keys(poolSizes), ...hosts].map(key => [key, []]));
    const offset = rows[0]?.fixed_step - replay.warm;
    const byFrame = new Map();
    for (const [i, row] of rows.entries()) {
        const frame = frames[i];
        require(row?.frame === frame && Number.isSafeInteger(row.fixed_step) && row.fixed_step === frame + offset, `Missing soak sample or fixed step at F${frame}`);
        byFrame.set(frame, row.targets);
        for (const [key, expected] of Object.entries(entities)) {
            const nodes = row.targets?.[key];
            require(Array.isArray(nodes) && nodes.length === (poolSizes[key] ?? 1), `Unexpected ${key} count at F${frame}`);
            require(nodes.every(node => Number.isSafeInteger(node.entity_bits) && typeof node.effective_active === 'boolean'), `Invalid ${key} sample at F${frame}`);
            const ids = nodes.map(node => node.entity_bits).sort((a, b) => a - b);
            if (i === 0) expected.push(...ids);
            require(new Set(ids).size === ids.length && ids.every((id, index) => id === expected[index]), `Changed ${key} identities at F${frame}`);
            if (hosts.includes(key)) require(nodes[0].effective_active, `Inactive ${key} at F${frame}`);
        }
    }

    const active = (frame, key) => byFrame.get(frame)[key]?.filter(node => node.effective_active === true);
    const hud = (frame, key) => {
        const nodes = active(frame, key);
        require(nodes?.length === 1 && typeof nodes[0].text === 'string' && nodes[0].text_truncated === false, `Invalid HUD ${key} at F${frame}`);
        return nodes[0].text;
    };
    const expectHud = (frame, values) => {
        for (const [key, value] of Object.entries(values)) require(hud(frame, key) === value, `Unexpected ${key} at F${frame}. Expected ${JSON.stringify(value)}`);
    };
    const phase = (frame, expected) => {
        for (const [key, name] of Object.entries(phases)) require(active(frame, name)?.length === Number(key === expected), `Unexpected ${name} visibility at F${frame}`);
    };
    const count = (frame, key, size) => require(active(frame, key).length === size, `Expected ${size} active ${key} at F${frame}`);
    const idle = frame => {
        count(frame, 'Avatar', 1);
        count(frame, 'CharacterBody', 0);
        count(frame, 'Bolt', 0);
        require(active(frame, 'Avatar')[0].entity_bits === preview, `Changed preview Avatar at F${frame}`);
    };
    const menu = frame => {
        phase(frame, 'menu');
        idle(frame);
        expectHud(frame, { TpsTitle: '反应堆竞技场', TpsBots: '4', TpsRoleHint: '单人与机器人自由交战', TpsMenuError: '', TpsMenuStartLabel: '开始对局 [Enter]' });
    };
    const point = (node, frame) => {
        const pos = node.transform?.position;
        require(Array.isArray(pos) && pos.length === 3 && pos.every(Number.isFinite), `Invalid Avatar position at F${frame}`);
        return pos;
    };

    count(replay.warm, 'Avatar', 1);
    const preview = active(replay.warm, 'Avatar')[0].entity_bits;
    menu(replay.warm);
    const rounds = replay.matches.map(({ opening, combat, results }, index) => {
        phase(opening, 'playing');
        count(opening, 'Avatar', 5);
        count(opening, 'CharacterBody', 5);
        count(opening, 'Bolt', 0);
        expectHud(opening, { TpsHealth: '生命值  100', TpsMatchKills: '击杀  0', TpsMatchDeaths: '死亡  0', TpsMatchRule: '1 分钟限时', TpsMatchClock: '1:00' });
        const openingAvatars = active(opening, 'Avatar');
        const botOrigins = new Map(openingAvatars.filter(node => node.entity_bits !== preview).map(node => [node.entity_bits, point(node, opening)]));
        require(botOrigins.size === 4, `Expected the player Avatar and four bots at F${opening}`);
        const moved = new Set();
        const bolts = new Set();
        for (let frame = combat.first; frame <= combat.last; frame += combat.every) {
            phase(frame, 'playing');
            for (const node of active(frame, 'Avatar')) {
                const start = botOrigins.get(node.entity_bits);
                if (!start) continue;
                const position = point(node, frame);
                if (Math.hypot(start[0] - position[0], start[2] - position[2]) > 0.5) moved.add(node.entity_bits);
            }
            for (const node of active(frame, 'Bolt')) bolts.add(node.entity_bits);
        }
        require(moved.size >= 2 && bolts.size > 0, `Round ${index + 1} requires at least two moving bots and a bot-fired Bolt`);
        phase(results, 'results');
        idle(results);
        expectHud(results, { TpsTitle: '对局结算', TpsResultsRule: '1 分钟限时  ·  5 位参赛者', TpsResultsStatus: '' });
        const ranks = rankNames.map(name => hud(results, name));
        require(ranks.slice().sort().every((name, i) => name === roster[i]), `Unexpected ranking roster at F${results}`);
        return { round: index + 1, opening, results, bots_moved: [...moved], bolts_observed: [...bolts], ranks };
    });
    menu(replay.menu);
    return { mode: 'soak', warm_frame: replay.warm, last_frame: replay.menu, sample_count: rows.length, named_entities: entities, rounds };
}
