# MEgine Demos

Standalone 3D demo scenes and playable showcases for [MEgine](https://github.com/lyzardiar/MEgine), referenced by MEgine as a Git submodule at `demos/`.

## Included Demos

| Demo | Size | Type | Entry Scene | Quick Launch (from MEgine root) |
|---|---|---|---|---|
| **Quaternius — Ultimate Stylized Nature** (`quaternius-stylized-nature/`) | ~20.2 MB | Stylized Forest & Meadow PBR Showcase (`.mscene` JSON + 17 `.mmat` + CC0 Sky HDRI, 1,124 entities, spherical canopy normals, distance fog, a rippled pond and a woodland footpath) | `assets/scenes/Main.mscene` | `me-editor --mscene demos/quaternius-stylized-nature/assets/scenes/Main.mscene` or `me-player --project demos/quaternius-stylized-nature` |
| **Godot TPS Demo Port** (`godot-tps-demo/`) | ~59.7 MB | Third-person arena shooter with a 64 × 48 m freight yard, 1–8 color-coded robot opponents, 2–4 player LAN mode and a PBR reactor showcase | `assets/scenes/Main.mscene.ron` / `assets/scenes/Showcase.mscene` | `me-editor --project demos/godot-tps-demo --play`, `me-player --project demos/godot-tps-demo`, or `me-editor --mscene demos/godot-tps-demo/assets/scenes/Showcase.mscene` |

## Godot TPS Arena

Launch `TPSArena.exe` from the extracted Windows folder. Keep the executable, runtime DLL, project settings and assets together. To play solo in the editor, press **Play** and click the **Game** viewport. The desktop Player provides continuous mouse look and the optional LAN transport.

1. Select **Solo** (`1`) and choose 1–8 bots with `Q` and `E`, or select **Host** (`2`) for a 2–4 player match.
2. Choose first to 40 kills (`F1`) or a 1, 3, 5 or 10 minute round (`F2`–`F5`). Press `Enter` to start solo or create a room.
3. In another instance, select **Join** (`3`). Keep `127.0.0.1` for a second local window. On a different PC, press `Delete`, type the private IPv4 address shown by the host and press `Enter`. Press `Enter` in the host window once everyone has joined.

Use a trusted LAN. The host listens on TCP port 39841 on loopback and one selected private interface. Allow the app on the private network if Windows prompts you. Keep the host window open and unminimized. The host simulates combat, movement and scoring. Each player sees their own white robot and color-coded opponents. The results show kills, deaths and shared ranks for ties. The host can start another round with `Enter`.

Move with `WASD` and jump with `Space`. Move the mouse to steer the centered reticle or use the arrow keys. Hold the right mouse button, `Shift` or `C` to aim. Fire with the left mouse button, `F` or `J`. In solo play, `R` restarts the round. Press `Esc` once to release the pointer for two seconds and twice to leave the match.

### TypeScript gameplay

Start in [TpsPlayerController.ts](godot-tps-demo/assets/Scripts/TpsPlayerController.ts). Its `@serializeField` bindings provide the camera, effects, character body, projectile and avatar prefabs. Each avatar carries a [TpsAvatar](godot-tps-demo/assets/Scripts/TpsAvatar.ts) component with direct references to its pivot, skinned model and muzzle. Create state in `onAwake` and pass the current `ScriptContext` to each operation.

| Directory | Responsibility |
| --- | --- |
| [match](godot-tps-demo/assets/Scripts/match/) | `ArenaRuntime` warms the prefab pools and lends a `CharacterController3D` body to each active simulated player. `Arena` creates players, advances the round, applies damage and freezes the standings. `Rules.ts` defines the shared limits and spawn pads. |
| [player](godot-tps-demo/assets/Scripts/player/) | Each simulated `Player` owns an input source, a `CharacterMotor` and a `Weapon`. Local, LAN and bot inputs implement `PlayerInput` and drive the same movement and shooting code. |
| [network](godot-tps-demo/assets/Scripts/network/) | `LanSession` manages the injected desktop transport. `Protocol.ts` validates inputs and full snapshots before they reach the match. |
| [view](godot-tps-demo/assets/Scripts/view/) | `ArenaView` controls the camera and leases colored avatar variants from the pools. `AvatarView` updates animation and pose. `WeaponEffects` reuses projectile instances and plays impacts and sound. |
| [hud](godot-tps-demo/assets/Scripts/hud/) | `HudInput` handles Canvas and keyboard events once per frame. `HudView` caches entity lookups and renders the menu, lobby, match and results. |

For a new control scheme, implement `PlayerInput.sample` and select it in `Arena.createPlayer`. Solo and host sessions move the bodies during `onFixedUpdate` and read the resolved poses before rendering. Guests send controls and render host snapshots. The scene has one active arena. Its root disposes its pools, releases the HUD binding and closes its LAN session on destruction.

The Editor and desktop Player load TypeScript with QuickJS. Use explicit relative `.ts` imports for gameplay and `@mengine/sdk` for engine classes and decorators. The type declarations in `scripts/sdk/mengine.d.ts` and Node tools are only needed for development. Keep each `.ts` and `.prefab.ron` file with its `.meta` sidecar so that scene and variant references survive a checkout.

### Build and check on Windows x64

Run these commands in the MEgine root with the demos submodule initialized, Node.js 22.18+ (22.x) or 24+, Rust and the Visual Studio x64 C++ redistributable files installed.

```powershell
npm ci --prefix demos/godot-tps-demo
npm --prefix demos/godot-tps-demo test
cargo build --locked -p me-cli
cargo build --locked --release -p me-player --features lan
node demos/godot-tps-demo/build-arena.mjs
npm --prefix demos/godot-tps-demo run test:native -- --player "$PWD/dist/TPSArena/TPSArena.exe"
```

The packager creates `dist/TPSArena/` and `dist/TPSArena.zip`. Use `--out dist/TPSArena2` for another build. Pass `--runtime PATH` to select the x64 Visual Studio redistributable `vcruntime140.dll` manually. Keep the matching `msvcp140.dll` and `vcruntime140_1.dll` beside it. The CLI includes those libraries when the Player or its runtime imports them.

`npm test` checks strict TypeScript types without emitting JavaScript, the generated map, all 11 motion states, match rules, mouse input, combat effects and a simulated four-player room.

`test:native` runs an offscreen solo sequence with a graphics adapter. It checks HUD input, locomotion, jump and landing, sampled animation, and projectile activation, flight and return to the pool. Each successful run writes a log, per-frame samples, a final capture and a result under `tmp/docs-artifacts/tps-arena-native-*`. Use `--out` to select a new directory. For the source project, run `npm run test:native -- --player ../../target/release/me-player.exe --project .` inside `demos/godot-tps-demo`. The test runs on a temporary copy.

## Submodule Usage (from MEgine)

```powershell
git submodule update --init --recursive
```

## Licenses

- Original MEgine scene definitions, material files, and gameplay scripts (TypeScript or JavaScript) are licensed under the **MIT License** (`LICENSE`).
- Third-party 3D models, textures, HDRIs, and audio retain their original open licenses (CC0 1.0, CC-BY 3.0, MIT). See `THIRD_PARTY_LICENSES.md`.
