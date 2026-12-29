import type { EntityId, ScriptContext, ScriptVec3 } from "../../../scripts/sdk/mengine.d.ts";
import { offset, rotation, scaled } from "../player/Geometry.ts";
import type { Player } from "../player/Player.ts";
import type { AvatarView } from "./AvatarView.ts";

interface Bolt {
  id: EntityId | null;
  owner: AvatarView | null;
  life: number;
  pos: ScriptVec3;
  velocity: ScriptVec3;
  impact: ScriptVec3 | null;
}

export class WeaponEffects {
  private readonly muzzleLight: EntityId | null;
  private readonly impactFx: EntityId | null;
  private readonly shootSound: EntityId | null;
  private readonly bullets: Bolt[];
  private next = 0;
  private muzzleTimer = 0;

  constructor(ctx: ScriptContext, bulletCount: number) {
    this.muzzleLight = ctx.findEntityByName("MuzzleFlashLight");
    this.impactFx = ctx.findEntityByName("BulletImpactSparks");
    this.shootSound = ctx.findEntityByName("SfxShoot");
    this.bullets = Array.from({ length: bulletCount }, (_, i) => ({ id: ctx.findEntityByName("PlayerBullet_" + i), owner: null, life: 0, pos: [0, 0, 0], velocity: [0, 0, 0], impact: null }));
  }

  fire(ctx: ScriptContext, p: Player, view: AvatarView, local: boolean) {
    const pos = view.position;
    if (!pos) return;
    const bolt = this.bullets[this.next++ % this.bullets.length];
    const cy = Math.cos(p.yaw), sy = Math.sin(p.yaw);
    bolt.owner = view;
    bolt.pos = [pos[0] + cy * 0.42 - sy * 1.1, pos[1] + 1.45, pos[2] - sy * 0.42 - cy * 1.1];
    const delta = offset(p.weapon.target, bolt.pos, -1);
    const distance = Math.max(Math.hypot(...delta), 0.001);
    bolt.life = Math.min(0.18, distance / 165);
    bolt.velocity = scaled(delta, 1 / bolt.life);
    bolt.impact = p.weapon.impact ? [...p.weapon.target] : null;
    if (bolt.id) {
      const yaw = Math.atan2(-delta[0], -delta[2]);
      const pitch = Math.atan2(delta[1], Math.hypot(delta[0], delta[2]));
      ctx.setActive(bolt.id, true);
      ctx.setTransform(bolt.id, { position: bolt.pos, rotation: rotation(yaw, pitch), scale: [0.085, 0.085, 0.38] });
    }
    if (view.muzzle) ctx.playParticles3D(view.muzzle);
    if (this.shootSound) ctx.audio.playOneShot2D(this.shootSound, local ? 0.65 : 0.22);
    if (!local) return;
    this.muzzleTimer = 0.06;
    if (this.muzzleLight) ctx.setActive(this.muzzleLight, true);
  }

  update(ctx: ScriptContext, dt: number) {
    if (this.muzzleTimer > 0 && (this.muzzleTimer -= dt) <= 0) this.hideMuzzle(ctx);
    for (const b of this.bullets) {
      if (!b.id || b.life <= 0) continue;
      if ((b.life -= dt) <= 0) {
        const impact = b.impact;
        this.hideBolt(ctx, b);
        if (impact && this.impactFx) {
          ctx.setPosition(this.impactFx, impact);
          ctx.playParticles3D(this.impactFx);
        }
      } else {
        b.pos = offset(b.pos, b.velocity, dt);
        ctx.setPosition(b.id, b.pos);
      }
    }
  }

  cancel(ctx: ScriptContext, owner: AvatarView) {
    for (const b of this.bullets) if (b.owner === owner) this.hideBolt(ctx, b);
  }

  reset(ctx: ScriptContext) {
    for (const b of this.bullets) if (b.owner) this.hideBolt(ctx, b);
    if (this.muzzleTimer > 0) this.hideMuzzle(ctx);
    if (this.impactFx) ctx.stopParticles3D(this.impactFx);
    this.next = 0;
  }

  private hideMuzzle(ctx: ScriptContext) {
    if (this.muzzleLight) ctx.setActive(this.muzzleLight, false);
    this.muzzleTimer = 0;
  }

  private hideBolt(ctx: ScriptContext, bolt: Bolt) {
    if (bolt.id) ctx.setActive(bolt.id, false);
    bolt.life = 0;
    bolt.owner = bolt.impact = null;
  }
}
