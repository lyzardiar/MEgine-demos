import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkSoakLog, makeSoakReplay, soakMaxRounds, validateSoakSamples } from './test-native-soak.mjs';

const replay = makeSoakReplay('2');

function samples() {
    const fields = {
        TpsBots: '4', TpsRoleHint: '单人与机器人自由交战', TpsMenuError: '', TpsMenuStartLabel: '开始对局 [Enter]',
        TpsHealth: '生命值  100', TpsMatchKills: '击杀  0', TpsMatchDeaths: '死亡  0', TpsMatchRule: '1 分钟限时', TpsMatchClock: '1:00',
        TpsResultsRule: '1 分钟限时  ·  5 位参赛者', TpsResultsStatus: '',
        TpsRank0Name: '机器人 4', TpsRank1Name: '玩家（你）', TpsRank2Name: '机器人 1', TpsRank3Name: '机器人 2', TpsRank4Name: '机器人 3',
    };
    const opening = new Set(replay.matches.map(match => match.opening));
    const results = new Set(replay.matches.map(match => match.results));
    return replay.ranges.flatMap(({ first, last, every = 1 }) => {
        const range = [];
        for (let frame = first; frame <= last; frame += every) {
            const menu = frame === replay.warm || frame === replay.menu;
            const playing = !menu && !results.has(frame);
            const fighting = playing && !opening.has(frame);
            const targets = Object.fromEntries(replay.targets.map((target, key) => {
                const count = target.min_matches ?? 1;
                const nodes = Array.from({ length: count }, (_, slot) => {
                    const node = { entity_bits: key * 10 + slot + 1, effective_active: true };
                    if (target.key === 'Avatar') {
                        node.effective_active = slot < (playing ? 5 : 1);
                        node.transform = { position: [fighting && slot > 0 ? 1 : 0, 0, 0] };
                    }
                    if (target.key === 'CharacterBody') node.effective_active = playing && slot < 5;
                    if (target.key === 'Bolt') node.effective_active = fighting && slot === 0;
                    if (target.key === 'TpsMenu') node.effective_active = menu;
                    if (target.key === 'TpsMatch') node.effective_active = playing;
                    if (target.key === 'TpsResults') node.effective_active = results.has(frame);
                    if (target.text_bytes) {
                        node.text = target.key === 'TpsTitle' ? menu ? '反应堆竞技场' : '对局结算' : fields[target.key];
                        node.text_truncated = false;
                    }
                    return node;
                });
                return [target.key, nodes];
            }));
            range.push({ frame, fixed_step: frame + 6, targets });
        }
        return range;
    });
}

const encode = rows => rows.map(row => JSON.stringify(row)).join('\n');

test('soak schedules same-process starts, minute-long rounds and a single final exit', () => {
    assert.equal([...replay.script.matchAll(/Key\(Enter\)/g)].length, 2);
    assert.equal([...replay.script.matchAll(/Key\(Escape\)/g)].length, 1);
    assert.equal(replay.matches[0].results - replay.matches[0].opening, 3600);
    assert.equal(replay.matches[1].opening - replay.matches[0].results, 25);
    assert.equal(replay.script.split('\n').length - 3, replay.menu);
    assert.equal(makeSoakReplay(soakMaxRounds).matches.length, soakMaxRounds);
    for (const value of ['1', '2.5', '2e0', 'Infinity', ' 2', soakMaxRounds + 1]) assert.throws(() => makeSoakReplay(value), /Expected --rounds/);
});

test('soak validates two complete rounds and records pool and bot evidence', () => {
    const result = validateSoakSamples(encode(samples()), replay);
    assert.equal(result.rounds.length, 2);
    assert.equal(result.named_entities.CharacterBody.length, 9);
    assert.equal(result.rounds[1].bots_moved.length, 4);
    assert.equal(result.rounds[1].bolts_observed.length, 1);
    assert.equal(result.last_frame, replay.menu);
});

test('soak rejects missing fixed steps, changed pool identities, unreleased objects and stale HUD', () => {
    const mutations = [
        [rows => rows.splice(2, 1), /Expected .* soak samples/],
        [rows => rows[3].fixed_step++, /fixed step/],
        [rows => rows[4].targets.Bolt[0].entity_bits = 99, /Changed Bolt identities/],
        [rows => rows[4].targets.PlayerRoot[0].effective_active = false, /Inactive PlayerRoot/],
        [rows => rows.at(-1).targets.CharacterBody[0].effective_active = true, /active CharacterBody/],
        [rows => rows.find(row => row.frame === replay.matches[1].results).targets.TpsRank2Name[0].text = '机器人 4', /ranking roster/],
        [rows => rows.find(row => row.frame === replay.matches[1].opening).targets.TpsMatchKills[0].text = '击杀  1', /Unexpected TpsMatchKills/],
    ];
    for (const [change, message] of mutations) {
        const rows = samples();
        change(rows);
        assert.throws(() => validateSoakSamples(encode(rows), replay), message);
    }
});

test('soak rejects native script diagnostics and accepts benign replay logs', () => {
    checkSoakLog('INFO me_player::canvas: replay complete\nWARN me_script::session: Missing localized string');
    assert.throws(() => checkSoakLog('\x1b[31mERROR\x1b[0m me_script::session: message=[Script assets/Scripts/TpsPlayerController.ts#1] bad state'), /Player diagnostic/);
    assert.throws(() => checkSoakLog('ERROR me_script: script batch tick failed'), /Player diagnostic/);
    assert.throws(() => checkSoakLog('WARN me_script::session: TPS Prefab bindings are incomplete'), /Player diagnostic/);
    assert.throws(() => checkSoakLog("thread 'main' panicked at something"), /Player diagnostic/);
});
