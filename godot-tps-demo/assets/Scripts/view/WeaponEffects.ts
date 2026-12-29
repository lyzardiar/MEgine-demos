import type { EntityId, ScriptContext, ScriptVec3 } from "../../../scripts/sdk/mengine.d.ts";
import type { ArenaPool } from "../match/ArenaRuntime.ts";
import { offset, rotation, scaled } from "../player/Geometry.ts";
import type { Player } from "../player/Player.ts";
import type { SceneNodes } from "./ArenaView.ts";
import type { AvatarView } from "./AvatarView.ts";

interface Bolt {
  id: EntityId;
  owner: AvatarView;
  life: number;
  pos: ScriptVec3;
  velocity: ScriptVec3;
  impact: ScriptVec3 | null;
}

export class WeaponEffects {
  private readonly nodes: SceneNodes;
  private readonly pool: ArenaPool;
  private readonly bullets = new Set<Bolt>();
  private muzzleTimer = 0;

  constructor(pool: ArenaPool, nodes: SceneNodes) {
    this.pool = pool;
    this.nodes = nodes;
  }

  fire(ctx: ScriptContext, p: Player, view: AvatarView, local: boolean) {
    const pos = view.position;
    if (!pos) return;
    const cy = Math.cos(p.yaw), sy = Math.sin(p.yaw);
    const muzzle: ScriptVec3 = [pos[0] + cy * 0.42 - sy * 1.1, pos[1] + 1.45, pos[2] - sy * 0.42 - cy * 1.1];
    const id = this.pool.acquire(ctx);
    const impact: ScriptVec3 | null = p.weapon.impact ? [...p.weapon.target] : null;
    if (id) {
      const delta = offset(p.weapon.target, muzzle, -1);
      const distance = Math.max(Math.hypot(...delta), 0.001);
      const life = Math.min(0.18, distance / 165);
      this.bullets.add({ id, owner: view, life, pos: muzzle, velocity: scaled(delta, 1 / life), impact });
      const yaw = Math.atan2(-delta[0], -delta[2]);
      const pitch = Math.atan2(delta[1], Math.hypot(delta[0], delta[2]));
      ctx.setTransform(id, { position: muzzle, rotation: rotation(yaw, pitch), scale: [0.085, 0.085, 0.38] });
    } else {
      this.impact(ctx, impact);
    }
    if (view.muzzle) ctx.playParticles3D(view.muzzle);
    if (this.nodes.shootSound) ctx.audio.playOneShot2D(this.nodes.shootSound, local ? 0.65 : 0.22);
    if (!local) return;
    this.muzzleTimer = 0.06;
    if (this.nodes.muzzleLight) {
      ctx.setPosition(this.nodes.muzzleLight, muzzle);
      ctx.setActive(this.nodes.muzzleLight, true);
    }
  }

  update(ctx: ScriptContext, dt: number) {
    if (this.muzzleTimer > 0 && (this.muzzleTimer -= dt) <= 0) this.hideMuzzle(ctx);
    for (const b of this.bullets) {
      if ((b.life -= dt) <= 0) {
        this.impact(ctx, b.impact);
        this.release(ctx, b);
      } else {
        b.pos = offset(b.pos, b.velocity, dt);
        ctx.setPosition(b.id, b.pos);
      }
    }
  }

  cancel(ctx: ScriptContext, owner: AvatarView) {
    for (const b of this.bullets) if (b.owner === owner) this.release(ctx, b);
  }

  reset(ctx: ScriptContext) {
    for (const b of this.bullets) this.release(ctx, b);
    if (this.muzzleTimer > 0) this.hideMuzzle(ctx);
    if (this.nodes.impactFx) ctx.stopParticles3D(this.nodes.impactFx);
  }

  private impact(ctx: ScriptContext, point: ScriptVec3 | null) {
    if (!point || !this.nodes.impactFx) return;
    ctx.setPosition(this.nodes.impactFx, point);
    ctx.playParticles3D(this.nodes.impactFx);
  }

  private hideMuzzle(ctx: ScriptContext) {
    if (this.nodes.muzzleLight) ctx.setActive(this.nodes.muzzleLight, false);
    this.muzzleTimer = 0;
  }

  private release(ctx: ScriptContext, bolt: Bolt) {
    this.pool.release(ctx, bolt.id);
    this.bullets.delete(bolt);
  }
}
