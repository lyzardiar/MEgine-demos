import type { CharacterController3D, EntityId, ScriptContext, ScriptVec3 } from "../../../scripts/sdk/mengine.d.ts";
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
  private teleported = false;
  private requestedMove = false;
  private blocked = false;

  reset() {
    this.grounded = true;
    this.velY = this.ix = this.iz = 0;
    this.moving = this.teleported = this.requestedMove = this.blocked = false;
  }

  place(ctx: ScriptContext, body: EntityId, pos: ScriptVec3) {
    ctx.setPosition(body, pos);
    this.teleported = true;
  }

  read(ctx: ScriptContext, body: EntityId, controller: CharacterController3D, p: Player) {
    if (!this.teleported) {
      this.place(ctx, body, p.pos);
      return false;
    }
    if (!this.readPose(ctx, body, p)) return false;
    const result = controller.getMovement();
    if (result) {
      this.grounded = result.grounded;
      this.blocked = this.requestedMove && Math.hypot(result.translation[0], result.translation[2]) < 0.001;
      if ((result.grounded && this.velY < 0) || (this.velY > 0 && result.translation[1] < 0.001)) this.velY = 0;
    }
    return true;
  }

  readPose(ctx: ScriptContext, body: EntityId, p: Player) {
    const pose = this.teleported ? ctx.getTransform(body) : null;
    if (!pose) return false;
    p.pos = [...pose.position];
    return true;
  }

  move(controller: CharacterController3D, p: Player, input: Controls, speed: number, dt: number) {
    const key = (flag: number) => (input.flags & flag) ? 1 : 0;
    p.aim = key(Aim) === 1;
    p.blend += (+p.aim - p.blend) * Math.min(1, dt * 12);
    const turn = p.aim ? 0.72 : 1.85;
    p.yaw = (p.yaw + (key(TurnLeft) - key(TurnRight)) * turn * dt + clamp(input.lookX, -1, 1)) % (Math.PI * 2);
    p.pitch = clamp(p.pitch + (key(Up) - key(Down)) * (p.aim ? 0.62 : 1.2) * dt + clamp(input.lookY, -1, 1), -0.78, 0.95);
    this.ix = key(Right) - key(Left);
    this.iz = key(Forward) - key(Back);
    const mag = Math.hypot(this.ix, this.iz);
    const step = mag ? speed * dt / mag : 0;
    this.requestedMove = mag > 0;
    this.moving = this.requestedMove && !this.blocked;
    const sy = Math.sin(p.yaw), cy = Math.cos(p.yaw);
    if (key(Jump) && this.grounded) {
      this.velY = 5;
      this.grounded = false;
    }
    this.velY -= 9.8 * dt;
    controller.move([(cy * this.ix - sy * this.iz) * step, this.velY * dt, (-sy * this.ix - cy * this.iz) * step]);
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
