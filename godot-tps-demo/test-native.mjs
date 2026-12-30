import { spawnSync } from 'node:child_process';
import { closeSync, cpSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { checkSoakLog, makeSoakReplay, parseSoakSamples, require, soakMaxRounds, validateSoakRows } from './test-native-soak.mjs';
import { counterFrames, validateCounterSamples } from './test-native-counters.mjs';

const scene = 'assets/scenes/Main.mscene.ron';
const evidenceRoot = fileURLToPath(new URL('../../tmp/docs-artifacts/', import.meta.url));
const timeout = 120_000;

function soloReplay() {
    const frames = [];
    const windows = {};
    const step = count => frames.push(...Array(count).fill('(checks: [])'));
    const key = (name, event = 'Key') => frames.push(`(input: "[${event}(${name})]", checks: [])`);
    const check = (id, entries = [], actions) => {
        const texts = entries.map(([name, value]) => `(${JSON.stringify(name)}, ${JSON.stringify(value)})`).join(', ');
        const pressed = actions ? `, pressed_actions: ${JSON.stringify(actions)}` : '';
        frames.push(`(checks: [(id: "${id}", texts: [${texts}]${pressed})])`);
    };
    const window = (name, play) => {
        const first = frames.length + 1;
        play();
        windows[name] = { first, last: frames.length };
    };
    const hold = (button, action, id, duration) => {
        key(button, 'KeyDown');
        step(3);
        check(`${id}-held`, [], [`Gameplay/${action}`]);
        step(duration - 5);
        key(button, 'KeyUp');
        step(3);
        check(`${id}-released`, [], []);
    };

    step(240);
    key('F6');
    step(3);
    key('F2');
    step(3);
    check('menu', [['TpsTitle', '反应堆竞技场'], ['TpsMenuStartLabel', '开始对局 [Enter]']]);
    key('Enter');
    step(24);
    check('match', [['TpsMatchRule', '1 分钟限时'], ['TpsHealth', '生命值  100'], ['TpsMatchKills', '击杀  0'], ['TpsMatchDeaths', '死亡  0']]);
    const match = frames.length;
    let fire;
    window('bolt', () => { step(2); key('F'); fire = frames.length; step(14); });
    window('run', () => hold('W', 'MoveForward', 'move', 32));
    window('jump', () => { step(2); hold('Space', 'Jump', 'jump', 10); step(60); });
    window('aim', () => hold('ShiftLeft', 'Aim', 'aim', 30));

    return { script: `CanvasAcceptance(frames: [\n  ${frames.join(',\n  ')}\n])\n`, windows, match, fire, last: frames.length };
}

const replay = soloReplay();

const position = node => node?.transform?.position;
const validPosition = point => Array.isArray(point) && point.length === 3 && point.every(Number.isFinite);
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const groundDistance = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
const rounded = value => Number(value.toFixed(4));

function observedMotion(poses, motion, clip, state) {
    const pose = poses.find(({ animation }) => animation?.parameters?.Motion === motion && animation.sampled_joints > 0 && animation.clip === clip && animation.controller?.state === state);
    require(pose, `Missing sampled animation ${state} (${clip}, Motion ${motion})`);
    return pose.frame;
}

function observeBolt(poses) {
    for (let i = 1; i < poses.length - 2; i++) {
        const start = poses[i];
        if (start.frame < replay.fire || start.frame > replay.fire + 3) continue;
        for (const bolt of start.bolts) {
            if (!Number.isSafeInteger(bolt.entity_bits) || bolt.effective_active !== true || !validPosition(position(bolt)) || distance(position(bolt), start.point) >= 8) continue;
            const sameBolt = pose => pose.bolts.find(node => node.entity_bits === bolt.entity_bits);
            if (sameBolt(poses[i - 1])?.effective_active !== false) continue;
            const end = poses.findIndex((pose, index) => index > i && sameBolt(pose)?.effective_active !== true);
            if (end < i + 2 || sameBolt(poses[end])?.effective_active !== false) continue;
            const flight = poses.slice(i, end).map(pose => position(sameBolt(pose)));
            if (!flight.every(validPosition) || !flight.some((point, index) => index > 0 && distance(flight[index - 1], point) > 0.05)) continue;
            return { entity_bits: bolt.entity_bits, first: start.frame, last_active: poses[end - 1].frame, inactive: poses[end].frame, distance: rounded(distance(flight[0], flight.at(-1))) };
        }
    }
    throw new Error('Missing the same pooled bolt activating near the avatar, traveling on consecutive fixed steps, and deactivating');
}

export function validateSamples(text) {
    const rows = text.trim().split(/\r?\n/).map((line, index) => {
        try { return JSON.parse(line); } catch { throw new Error(`Invalid JSON sample on line ${index + 1}`); }
    });
    require(rows.length === replay.last - replay.match + 1, `Expected samples F${replay.match}–F${replay.last}, got ${rows.length} rows`);
    const base = rows[0];
    const active = (row, key) => row.targets[key].filter(node => node.effective_active === true);
    const avatars = active(base, 'avatars').filter(node => validPosition(position(node)) && groundDistance(position(node), [133, 0, 103]) < 2);
    require(avatars.length === 1, 'Expected one active Avatar at the solo spawn');
    const avatar = avatars[0].entity_bits;
    const yaw = active(base, 'yaw').filter(node => node.parent?.entity_bits === avatar);
    require(yaw.length === 1, 'Expected one active AvatarYaw under the solo Avatar');
    const models = active(base, 'models').filter(node => node.parent?.entity_bits === yaw[0].entity_bits);
    require(models.length === 1, 'Expected one active PlayerModel under the solo AvatarYaw');
    const model = models[0].entity_bits;
    require(Number.isSafeInteger(base.fixed_step), 'Missing starting fixed step');
    const poses = rows.map((row, index) => {
        const frame = replay.match + index;
        require(row.frame === frame && row.fixed_step === base.fixed_step + index, `Missing consecutive frame or fixed step at F${frame}`);
        const point = position(active(row, 'avatars').find(node => node.entity_bits === avatar));
        const animation = active(row, 'models').find(node => node.entity_bits === model)?.animation;
        require(validPosition(point) && animation, `Missing local Avatar position or PlayerModel animation at F${frame}`);
        return { frame, point, animation, bolts: row.targets.bolts };
    });
    const window = name => {
        const { first, last } = replay.windows[name];
        return poses.slice(first - replay.match, last - replay.match + 1);
    };

    const idle = poses => observedMotion(poses, 0, 'Idlecombat-cycle', 'Idle');
    idle(poses.slice(0, 1));
    const bolt = observeBolt(poses.slice(0, replay.windows.bolt.last - replay.match + 1));
    const run = window('run');
    const runFrame = observedMotion(run, 1, 'running_gun-cycle', 'Run');
    const runDistance = Math.max(...run.map(({ point }) => groundDistance(point, run[0].point)));
    require(runDistance > 0.35, `Run displacement was ${rounded(runDistance)} m`);
    const jump = window('jump');
    const rise = observedMotion(jump, 6, 'jump_2_upwards-cycle', 'Jump Rise');
    const fall = observedMotion(jump, 7, 'jump_4_falling-cycle', 'Fall');
    const height = Math.max(...jump.map(({ point }) => point[1])) - jump[0].point[1];
    require(rise < fall && height > 0.2, `Expected jump rise then fall with measurable lift, got F${rise} and F${fall} at ${rounded(height)} m`);
    const onGround = ({ point }) => Math.abs(point[1] - jump[0].point[1]) < 0.02;
    const landing = idle(jump.filter(pose => pose.frame > fall && onGround(pose)));
    const settled = jump.filter(pose => pose.frame >= landing);
    require(settled.length >= 3 && settled.every(onGround), 'Avatar did not settle at the takeoff height after the jump');
    const aim = window('aim');
    const aimFrame = observedMotion(aim, 8, 'AIM-Center', 'Aim Center');
    idle(aim.filter(({ frame }) => frame > aimFrame));

    return { match: replay.match, last_frame: replay.last, avatar, model, run: { frame: runFrame, distance: rounded(runDistance) },
        jump: { rise, fall, landing, height: rounded(height) }, aim: { frame: aimFrame }, bolt };
}

function freshOutput(path, project) {
    if (!path) {
        mkdirSync(evidenceRoot, { recursive: true });
        return mkdtempSync(join(evidenceRoot, 'tps-arena-native-'));
    }
    const out = resolve(path);
    const outsideProject = directory => {
        if (!project) return;
        const local = relative(project, directory);
        require(isAbsolute(local) || local === '..' || local.startsWith(`..${sep}`), `Choose --out outside the source project (${project})`);
    };
    require(!lstatSync(out, { throwIfNoEntry: false }), `Output already exists: ${out}. Choose a new --out path.`);
    outsideProject(out);
    let parent = dirname(out);
    while (!lstatSync(parent, { throwIfNoEntry: false })) parent = dirname(parent);
    outsideProject(realpathSync(parent));
    mkdirSync(dirname(out), { recursive: true });
    mkdirSync(out);
    return out;
}

function runNative(player, project, out, soak, counters) {
    const work = mkdtempSync(join(out, 'replay-'));
    const final = join(out, 'final.png');
    const log = join(out, 'player.log');
    const input = join(work, soak ? 'soak.ron' : 'solo.ron');
    const control = join(work, 'control.json');
    const samples = join(out, 'samples.jsonl');
    const target = (key, name, fields) => ({ key, name, min_matches: 0, max_matches: 64, ...fields });
    const targets = [target('avatars', 'Avatar', { transform: true }), target('yaw', 'AvatarYaw'),
        target('models', 'PlayerModel', { animation: true, parameters: ['Motion'] }), target('bolts', 'Bolt', { transform: true })];
    const checkpoints = counters ? counterFrames(soak) : undefined;
    const processTimeout = soak?.timeout ?? timeout;
    try {
        writeFileSync(input, soak?.script ?? replay.script, 'utf8');
        writeFileSync(control, JSON.stringify({ schema: 1, timeout_ms: timeout, samples: 'sample-plan.json' }));
        writeFileSync(join(work, 'sample-plan.json'), JSON.stringify({ output: '../samples.jsonl', ranges: soak?.ranges ?? [{ first: replay.match, last: replay.last }], targets: soak?.targets ?? targets,
            counter_frames: checkpoints?.map(({ frame }) => frame) }));
        const args = ['--headless-capture', final, '--width', '960', '--height', '540', '--frames', '0', '--canvas-event-script', input, '--canvas-replay-control', control,
            '--input-overrides', join(work, 'input-overrides.ron')];
        let cwd = out;
        if (project) {
            cwd = join(work, 'project');
            mkdirSync(cwd);
            for (const entry of ['meproject.ron', 'assets', 'ProjectSettings', 'scripts']) {
                const source = join(project, entry);
                if (statSync(source, { throwIfNoEntry: false })) cpSync(source, join(cwd, entry), { recursive: true, dereference: true });
            }
            args.push('--project', cwd, '--scene', scene);
        }
        const fd = openSync(log, 'wx');
        let run;
        try {
            run = spawnSync(player, args, { cwd, windowsHide: true, timeout: processTimeout, killSignal: 'SIGKILL', stdio: ['ignore', fd, fd],
                env: soak ? { ...process.env, RUST_LOG: 'warn,me_player=info' } : process.env });
        } finally {
            closeSync(fd);
        }
        if (run.error?.code === 'ETIMEDOUT') throw new Error(`Player timed out after ${processTimeout / 1_000} s. Log: ${log}`);
        if (run.error) throw new Error(`Could not run Player (${run.error.message}). Log: ${log}`);
        require(run.status === 0, `Player exited with ${run.status ?? run.signal}. Log: ${log}`);
        const png = readFileSync(final);
        require(png.length >= 24 && png.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) && png.toString('ascii', 12, 16) === 'IHDR' && png.readUInt32BE(16) === 960 && png.readUInt32BE(20) === 540, 'Expected a 960×540 Player capture');
        if (soak) checkSoakLog(readFileSync(log, 'utf8'));
        const text = readFileSync(samples, 'utf8');
        const rows = soak ? parseSoakSamples(text) : undefined;
        const exit = checkpoints ? rows.pop() : undefined;
        if (checkpoints) require(exit?.kind === 'exit', 'Missing replay exit counters');
        const result = soak ? { ...validateSoakRows(rows, soak), player_exit: run.status, logged_script_errors: 0 } : validateSamples(text);
        if (checkpoints) result.counters = validateCounterSamples(rows, exit, checkpoints);
        writeFileSync(join(out, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
        require(result.counters?.status !== 'incomplete', `Player counters have ${result.counters?.missing.length} unavailable readings. See result.json in ${out}`);
        return result;
    } finally {
        rmSync(work, { recursive: true, force: true, maxRetries: 3 });
    }
}

function main() {
    const { values } = parseArgs({ options: { player: { type: 'string' }, project: { type: 'string' }, out: { type: 'string' }, rounds: { type: 'string' }, counters: { type: 'boolean' }, help: { type: 'boolean' } } });
    const usage = `npm run test:native -- --player <exe> [--project <source>] [--out <new-directory>] [--rounds <2-${soakMaxRounds}> [--counters]]`;
    if (values.help) return console.log(usage);
    require(values.player, usage);
    const soak = values.rounds === undefined ? undefined : makeSoakReplay(values.rounds);
    require(!values.counters || soak, '--counters requires --rounds');
    const player = realpathSync(resolve(values.player));
    require(statSync(player).isFile(), `Expected a Player executable at ${player}`);
    const project = values.project ? realpathSync(resolve(values.project)) : undefined;
    const manifest = project ? join(project, 'meproject.ron') : join(dirname(player), 'build-manifest.ron');
    require(statSync(manifest, { throwIfNoEntry: false })?.isFile(), `Project manifest missing: ${manifest}`);
    if (project) require(statSync(join(project, scene), { throwIfNoEntry: false })?.isFile(), `Source scene missing: ${join(project, scene)}`);
    const out = freshOutput(values.out, project);
    console.log(`Native TPS evidence: ${out}`);
    const result = runNative(player, project, out, soak, values.counters);
    console.log(`Native TPS passed: ${JSON.stringify(result)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try { main(); } catch (error) {
        console.error(`Native TPS failed: ${error.message}`);
        process.exitCode = 1;
    }
}
