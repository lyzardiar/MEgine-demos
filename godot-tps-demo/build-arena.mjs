import { execFileSync } from 'node:child_process';
import { constants, copyFileSync, cpSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const project = fileURLToPath(new URL('.', import.meta.url));
const repo = resolve(project, '../..');
const { values } = parseArgs({ options: { cli: { type: 'string' }, player: { type: 'string' }, runtime: { type: 'string' }, out: { type: 'string' }, help: { type: 'boolean' } } });
if (values.help) {
    console.log('node build-arena.mjs [--cli me-cli.exe] [--player me-player.exe] [--runtime vcruntime140.dll] [--out directory]');
    process.exit(0);
}

function findRuntime() {
    if (values.runtime) return resolve(values.runtime);
    const vswhere = join(process.env['ProgramFiles(x86)'] ?? 'C:/Program Files (x86)', 'Microsoft Visual Studio/Installer/vswhere.exe');
    if (!lstatSync(vswhere, { throwIfNoEntry: false })?.isFile()) return undefined;
    return execFileSync(vswhere, ['-latest', '-products', '*', '-find', 'VC\\Redist\\MSVC\\*\\x64\\Microsoft.VC*.CRT\\vcruntime140.dll'], { encoding: 'utf8' }).trim().split(/\r?\n/).at(-1);
}

const cli = resolve(values.cli ?? join(repo, 'target/debug/me-cli.exe'));
const player = resolve(values.player ?? join(repo, 'target/release/me-player.exe'));
const output = resolve(values.out ?? join(repo, 'dist/TPSArena'));
const zip = `${output}.zip`;
const artifactRoot = join(repo, 'tmp/docs-artifacts');
let stage;
let archivePublished = false;
try {
    for (const target of [output, zip]) {
        if (lstatSync(target, { throwIfNoEntry: false })) throw new Error(`Output already exists: ${target}. Choose a new --out path.`);
    }
    if (!lstatSync(cli, { throwIfNoEntry: false })?.isFile()) throw new Error(`me-cli.exe missing: ${cli}`);
    if (!lstatSync(player, { throwIfNoEntry: false })?.isFile()) throw new Error(`LAN-enabled me-player.exe missing: ${player}`);
    const runtime = findRuntime();
    if (!runtime || !lstatSync(runtime, { throwIfNoEntry: false })?.isFile()) throw new Error('Pass the Visual Studio x64 redistributable vcruntime140.dll with --runtime.');
    mkdirSync(artifactRoot, { recursive: true });
    stage = mkdtempSync(join(artifactRoot, 'tps-arena-build-'));
    const source = join(stage, 'godot-tps-demo');
    const bundle = join(stage, 'TPSArena');
    const archive = join(stage, 'TPSArena.zip');
    mkdirSync(source);
    for (const path of ['meproject.ron', 'assets', 'ProjectSettings', 'scripts']) {
        const original = join(project, path);
        if (path === 'scripts' && !lstatSync(original, { throwIfNoEntry: false })) continue;
        cpSync(original, join(source, path), { recursive: true });
    }
    execFileSync(cli, ['build', source, '--target', 'windows', '--out', bundle], { cwd: stage, stdio: 'inherit' });

    // Native skinning resolves the original model and its import settings.
    cpSync(join(source, 'assets/Models'), join(bundle, 'assets/Models'), { recursive: true });
    cpSync(join(source, 'assets/Scripts'), join(bundle, 'assets/Scripts'), { recursive: true });
    for (const path of ['ProjectSettings/EnvironmentSettings.ron', 'assets/Textures/experiment.hdr', 'assets/Textures/experiment.hdr.meta']) {
        const original = join(source, path);
        if (lstatSync(original, { throwIfNoEntry: false })) copyFileSync(original, join(bundle, path));
    }
    copyFileSync(player, join(bundle, 'TPSArena.exe'));
    copyFileSync(runtime, join(bundle, 'vcruntime140.dll'));
    rmSync(join(bundle, 'me-player.exe'), { force: true });
    const manifest = join(bundle, 'build-manifest.ron');
    const manifestText = readFileSync(manifest, 'utf8');
    const namedManifest = manifestText.replace(/(\bplayer_binary:\s*)"[^"]*"/, '$1"TPSArena.exe"');
    if (namedManifest === manifestText) throw new Error('The Windows build manifest did not identify a Player binary.');
    writeFileSync(manifest, namedManifest, 'utf8');
    copyFileSync(join(project, '../THIRD_PARTY_LICENSES.md'), join(bundle, 'THIRD_PARTY_LICENSES.md'));

    execFileSync('tar.exe', ['-a', '-cf', archive, '-C', stage, 'TPSArena'], { stdio: 'inherit' });
    mkdirSync(dirname(output), { recursive: true });
    copyFileSync(archive, zip, constants.COPYFILE_EXCL);
    archivePublished = true;
    renameSync(bundle, output);
    archivePublished = false;
    console.log(`Windows game: ${join(output, 'TPSArena.exe')}\nWindows archive: ${zip}`);
} catch (error) {
    if (archivePublished) unlinkSync(zip);
    console.error(error.message);
    process.exitCode = 1;
} finally {
    if (stage) rmSync(stage, { recursive: true });
}
