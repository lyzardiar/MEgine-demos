# MEgine Demos

Standalone 3D demo scenes and playable showcases for [MEgine](https://github.com/lyzardiar/MEgine), referenced by MEgine as a Git submodule at demos/.

## Included Demos

| Demo | Type | Entry Scene | Open with MEgine |
|---|---|---|---|
| **Quaternius Stylized Nature** (quaternius-stylized-nature/) | Stylized Forest & Meadow PBR Showcase (.mscene JSON + .mmat + HDRI) | ssets/scenes/Main.mscene | me-editor --mscene demos/quaternius-stylized-nature/assets/scenes/Main.mscene or me-editor --project demos/quaternius-stylized-nature |
| **Godot TPS Demo Port** (godot-tps-demo/) | Playable 3D Third-Person Shooter (.mscene.ron, Skinned Player & Red Robots, 3D Physics, JS Scripts, Audio, HUD) + PBR Showcase | ssets/scenes/Main.mscene.ron / ssets/scenes/Showcase.mscene | me-editor --project demos/godot-tps-demo or me-editor --mscene demos/godot-tps-demo/assets/scenes/Showcase.mscene |

## Submodule Usage (from MEgine)

```powershell
git submodule update --init --recursive
```

## Licenses

- Original MEgine scene definitions, material files, and JavaScript gameplay scripts in this repository are licensed under the **MIT License** (see LICENSE).
- Third-party 3D models, textures, HDRIs, and audio retain their original open licenses (CC0 1.0, CC-BY 3.0, MIT). See THIRD_PARTY_LICENSES.md for full attributions.
