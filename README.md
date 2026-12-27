# MEgine Demos

Standalone 3D demo scenes and playable showcases for [MEgine](https://github.com/lyzardiar/MEgine), referenced by MEgine as a Git submodule at `demos/`.

## Included Demos

| Demo | Size | Type | Entry Scene | Quick Launch (from MEgine root) |
|---|---|---|---|---|
| **Quaternius — Ultimate Stylized Nature** (`quaternius-stylized-nature/`) | ~20.2 MB | Stylized Forest & Meadow PBR Showcase (`.mscene` JSON + 16 `.mmat` + CC0 Sky HDRI, 1,119 entities, spherical canopy normals, distance fog, a rippled pond and a woodland footpath) | `assets/scenes/Main.mscene` | `me-editor --mscene demos/quaternius-stylized-nature/assets/scenes/Main.mscene` or `me-player --project demos/quaternius-stylized-nature` |
| **Godot TPS Demo Port** (`godot-tps-demo/`) | ~59.7 MB | Playable 3D Third-Person Shooter (`.mscene.ron` + `ProjectSettings/EnvironmentSettings.ron` HDRI/fog, 511 3D colliders, 11 player motion states & 4 Red Robots, 2 Orbiting Forklifts, JS Scripts, HUD) + PBR Reactor Showcase | `assets/scenes/Main.mscene.ron` / `assets/scenes/Showcase.mscene` | `me-editor --project demos/godot-tps-demo --play`, `me-player --project demos/godot-tps-demo`, or `me-editor --mscene demos/godot-tps-demo/assets/scenes/Showcase.mscene` |

## Godot TPS Demo Controls (Play Mode)

Start the editor with `--play` or press **Play** in the toolbar, then click the **Game** viewport to capture input. The robot stays in its starting pose in Edit mode.

- **Move**: `W A S D`
- **Orbit Camera**: `Q / E` or `ArrowLeft / ArrowRight`, pitch `ArrowUp / ArrowDown`
- **Aim (Over-the-Shoulder)**: `Right Click` / `Shift` / `C`
- **Fire Plasma Bolt**: `Left Click` / `F` / `J`
- **Jump**: `Space`
- **Reset Player & Robots**: `R`

Run `node demos/godot-tps-demo/test-player-motion.mjs` from the MEgine root to check all 11 animation states, scene bindings, clip data and movement directions without opening the editor.

## Submodule Usage (from MEgine)

```powershell
git submodule update --init --recursive
```

## Licenses

- Original MEgine scene definitions, material files, and JavaScript gameplay scripts are licensed under the **MIT License** (`LICENSE`).
- Third-party 3D models, textures, HDRIs, and audio retain their original open licenses (CC0 1.0, CC-BY 3.0, MIT). See `THIRD_PARTY_LICENSES.md`.
