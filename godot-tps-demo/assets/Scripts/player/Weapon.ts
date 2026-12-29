import type { ScriptContext, ScriptVec3 } from "../../../scripts/sdk/mengine.d.ts";
import type { Player } from "./Player.ts";
import { camera, offset, scaled } from "./Geometry.ts";

const RANGE = 95;

export class Weapon {
  shots = 0;
  target: ScriptVec3 = [0, 0, 0];
  impact = false;
  private cooldown = 0;

  get firing() { return this.cooldown > 0; }

  reset() {
    this.cooldown = 0;
    this.impact = false;
  }

  update(ctx: ScriptContext, owner: Player, players: Player[], trigger: boolean, dt: number) {
    this.cooldown = Math.max(0, this.cooldown - dt);
    if (!trigger || this.firing) return null;
    this.cooldown = 0.32;
    this.shots++;
    owner.shield = 0;
    return this.trace(ctx, owner, players);
  }

  // Remote avatars have no physics body. Three overlapping spheres approximate their capsule.
  private trace(ctx: ScriptContext, p: Player, players: Player[]): Player | null {
    const { origin, fwd } = camera(ctx, p);
    const wall = ctx.raycast3D(origin, fwd, RANGE, { excludeSelf: true });
    let nearest = wall ? (wall.toi ?? Math.hypot(...wall.point.map((n, i) => n - origin[i]))) : RANGE, target = null;
    for (const other of players) {
      if (other === p || other.hp <= 0) continue;
      const dx = other.pos[0] - origin[0], dz = other.pos[2] - origin[2];
      for (const height of [0.48, 1, 1.52]) {
        const dy = other.pos[1] + height - origin[1];
        const t = dx * fwd[0] + dy * fwd[1] + dz * fwd[2];
        const h = 0.48 ** 2 - (dx * dx + dy * dy + dz * dz - t * t);
        if (t <= 0 || h < 0) continue;
        const entry = Math.max(0, t - Math.sqrt(h));
        if (entry < nearest) { nearest = entry; target = other; }
      }
    }
    this.target = offset(origin, fwd, nearest);
    this.impact = nearest < RANGE;
    return this.blocked(ctx, p) ? null : target;
  }

  // The camera can see over a crate while the muzzle is still behind cover.
  private blocked(ctx: ScriptContext, p: Player) {
    const shoulder: ScriptVec3 = [p.pos[0] + Math.cos(p.yaw) * 0.42, p.pos[1] + 1.45, p.pos[2] - Math.sin(p.yaw) * 0.42];
    const path = offset(this.target, shoulder, -1);
    const length = Math.hypot(...path);
    if (length <= 0.001) return false;
    const cover = ctx.raycast3D(shoulder, scaled(path, 1 / length), length, { excludeSelf: true });
    if (!cover) return false;
    this.target = [...cover.point];
    this.impact = true;
    return true;
  }
}
