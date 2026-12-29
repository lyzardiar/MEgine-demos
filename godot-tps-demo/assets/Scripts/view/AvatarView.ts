import type { EntityId, ScriptContext, ScriptVec3 } from "../../../scripts/sdk/mengine.d.ts";
import { Motion } from "../player/Controls.ts";
import { offset, rotation } from "../player/Geometry.ts";
import type { Player } from "../player/Player.ts";

type Pose = Pick<Player, "id" | "pos" | "yaw" | "motion" | "hp">;

export class AvatarView {
  readonly muzzle: EntityId | null;
  private readonly root: EntityId | null;
  private readonly model: EntityId | null;
  private actor: Player | undefined;
  private pos: ScriptVec3 | null = null;
  private visible = true;
  private motion: number = Motion.Idle;
  private shots = 0;
  private hits = 0;

  constructor(ctx: ScriptContext, root: EntityId | null, modelName: string, muzzleName: string) {
    this.root = root;
    this.model = ctx.findEntityByName(modelName);
    this.muzzle = ctx.findEntityByName(muzzleName);
  }

  get position() { return this.pos; }

  reset(ctx: ScriptContext) {
    if (this.actor && this.muzzle) ctx.stopParticles3D(this.muzzle);
    this.actor = undefined;
    this.pos = null;
    this.shots = this.hits = 0;
  }

  update(ctx: ScriptContext, p: Player | undefined, dt: number, client: boolean, smooth: boolean) {
    // A client gets a fresh player object in every snapshot. The host keeps each seat's player object until it is replaced.
    const same = p?.id === this.actor?.id && (client || p === this.actor) && (p?.weapon.shots ?? 0) >= this.shots && (p?.hits ?? 0) >= this.hits;
    const replaced = !same && this.actor !== undefined;
    if (!same) this.reset(ctx);
    const wasJumping = same && this.motion === Motion.JumpRise;
    this.actor = p;
    this.show(ctx, p, dt, smooth);
    const shot = p !== undefined && p.weapon.shots > this.shots && (!client || same);
    const hit = p !== undefined && p.hits > this.hits && (!client || same);
    this.shots = p?.weapon.shots ?? 0;
    this.hits = p?.hits ?? 0;
    return { replaced, shot, hit, jump: p?.motion === Motion.JumpRise && !wasJumping };
  }

  show(ctx: ScriptContext, p?: Pose, dt = 0, smooth = false) {
    const show = (p?.hp ?? 0) > 0;
    if (show !== this.visible) {
      if (this.model) ctx.setActive(this.model, show);
      this.visible = show;
    }
    if (!p) return;
    const delta = smooth && this.pos ? offset(p.pos, this.pos, -1) : null;
    this.pos = delta && this.pos && Math.hypot(...delta) < 2 ? offset(this.pos, delta, Math.min(1, dt * 25)) : [...p.pos];
    if (this.root) ctx.setTransform(this.root, { position: this.pos, rotation: rotation(p.yaw), scale: [1, 1, 1] });
    if (p.motion !== this.motion) {
      if (this.model) ctx.setAnimatorInt(this.model, "Motion", p.motion);
      this.motion = p.motion;
    }
  }
}
