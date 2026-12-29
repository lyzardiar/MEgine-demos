import type { EntityId, ScriptContext, ScriptVec3 } from "../../../scripts/sdk/mengine.d.ts";
import { Motion } from "../player/Controls.ts";
import { offset, rotation } from "../player/Geometry.ts";
import type { Player } from "../player/Player.ts";

export interface AvatarNodes { pivot: EntityId; model: EntityId; muzzle: EntityId; }
export type AvatarPose = Pick<Player, "pos" | "yaw" | "motion" | "hp">;

export class AvatarView {
  private nodes: AvatarNodes | null = null;
  private pos: ScriptVec3 | null = null;
  private yaw: number | null = null;
  private visible: boolean | null = null;
  private motion: number | null = null;
  private shots = 0;
  private hits = 0;
  private current: Player | null = null;

  readonly root: EntityId;

  constructor(root: EntityId) { this.root = root; }

  get position() { return this.pos; }
  get muzzle() { return this.nodes?.muzzle ?? null; }

  owns(p: Player | null, client: boolean) {
    return p !== null && this.current?.id === p.id && (client || this.current === p) && p.weapon.shots >= this.shots && p.hits >= this.hits;
  }

  stop(ctx: ScriptContext) {
    if (this.muzzle) ctx.stopParticles3D(this.muzzle);
  }

  bind(resolve: (root: EntityId) => AvatarNodes | null) {
    this.nodes ??= resolve(this.root);
  }

  update(ctx: ScriptContext, p: Player, dt: number, client: boolean, smooth: boolean) {
    const first = this.current === null;
    const wasJumping = this.motion === Motion.JumpRise;
    this.current = p;
    this.show(ctx, p, dt, smooth);
    const shot = p.weapon.shots > this.shots && (!client || !first);
    const hit = p.hits > this.hits && (!client || !first);
    this.shots = p.weapon.shots;
    this.hits = p.hits;
    return { shot, hit, jump: p.motion === Motion.JumpRise && !wasJumping };
  }

  show(ctx: ScriptContext, p: AvatarPose, dt = 0, smooth = false) {
    const show = p.hp > 0;
    if (this.nodes && show !== this.visible) {
      ctx.setActive(this.nodes.model, show);
      if (!show) this.stop(ctx);
      this.visible = show;
    }
    const old = this.pos;
    const delta = smooth && old ? offset(p.pos, old, -1) : null;
    const next: ScriptVec3 = delta && old && Math.hypot(...delta) < 2 ? offset(old, delta, Math.min(1, dt * 25)) : [...p.pos];
    if (!old || next.some((value, i) => value !== old[i])) {
      ctx.setPosition(this.root, next);
      this.pos = next;
    }
    if (!this.nodes) return;
    if (p.yaw !== this.yaw) {
      ctx.setTransform(this.nodes.pivot, { position: [0, 0, 0], rotation: rotation(p.yaw), scale: [1, 1, 1] });
      this.yaw = p.yaw;
    }
    if (p.motion !== this.motion) {
      ctx.setAnimatorInt(this.nodes.model, "Motion", p.motion);
      this.motion = p.motion;
    }
  }
}
