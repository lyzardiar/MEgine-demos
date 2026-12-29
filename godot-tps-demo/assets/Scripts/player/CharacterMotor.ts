import type { ScriptContext, ScriptVec3 } from "../../../scripts/sdk/mengine.d.ts";
import type { Player } from "./Player.ts";
import type { Controls } from "./Controls.ts";
import { Aim, Back, Down, Forward, Jump, Left, Motion, Right, TurnLeft, TurnRight, Up } from "./Controls.ts";
import { clamp } from "./Geometry.ts";

export class CharacterMotor {
  grounded = true;
  private velY = 0;
  private ix = 0;
  private iz = 0;
  private moving = false;

  reset() {
    this.grounded = true;
    this.velY = this.ix = this.iz = 0;
    this.moving = false;
  }

  move(ctx: ScriptContext, p: Player, input: Controls, speed: number, dt: number) {
    const key = (flag: number) => (input.flags & flag) ? 1 : 0;
    p.aim = key(Aim) === 1;
    p.blend += (+p.aim - p.blend) * Math.min(1, dt * 12);
    const turn = p.aim ? 0.72 : 1.85;
    p.yaw = (p.yaw + (key(TurnLeft) - key(TurnRight)) * turn * dt + clamp(input.lookX, -1, 1)) % (Math.PI * 2);
    p.pitch = clamp(p.pitch + (key(Up) - key(Down)) * (p.aim ? 0.62 : 1.2) * dt + clamp(input.lookY, -1, 1), -0.78, 0.95);
    this.ix = key(Right) - key(Left);
    this.iz = key(Forward) - key(Back);
    this.moving = this.walk(ctx, p, speed * dt);
    this.fall(ctx, p.pos, key(Jump) === 1, dt);
  }

  private walk(ctx: ScriptContext, p: Player, step: number) {
    const { ix, iz } = this;
    const mag = Math.hypot(ix, iz);
    if (!mag || step <= 0) return false;
    const { pos, yaw } = p;
    const sy = Math.sin(yaw), cy = Math.cos(yaw);
    const dx = (cy * ix - sy * iz) / mag, dz = (-sy * ix - cy * iz) / mag;
    if (ctx.raycast3D([pos[0], pos[1] + 0.9, pos[2]], [dx, 0, dz], step + 0.45, { excludeSelf: true })) return false;
    pos[0] += dx * step;
    pos[2] += dz * step;
    return true;
  }

  private fall(ctx: ScriptContext, pos: ScriptVec3, jump: boolean, dt: number) {
    const floor = ctx.raycast3D([pos[0], pos[1] + 1, pos[2]], [0, -1, 0], 1.6, { excludeSelf: true });
    if (jump && this.grounded) this.velY = 5;
    this.velY -= 9.8 * dt;
    pos[1] += this.velY * dt;
    this.grounded = floor !== null && this.velY <= 0 && pos[1] <= floor.point[1];
    if (floor && this.grounded) { pos[1] = floor.point[1]; this.velY = 0; }
  }

  motion(p: Player) {
    const { ix, iz, moving } = this;
    if (!this.grounded) return this.velY > 0 ? Motion.JumpRise : Motion.Fall;
    const aiming = p.aim || p.weapon.firing;
    if (moving) {
      if (Math.abs(ix) > Math.abs(iz)) return ix < 0 ? Motion.StrafeLeft : Motion.StrafeRight;
      if (iz < 0) return Motion.StrafeBack;
      return aiming ? Motion.StrafeForward : Motion.Run;
    }
    if (!aiming) return Motion.Idle;
    if (p.pitch > 0.24) return Motion.AimUp;
    if (p.pitch < -0.24) return Motion.AimDown;
    return Motion.AimCenter;
  }
}
