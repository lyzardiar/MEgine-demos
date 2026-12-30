import type { CharacterController3D, ScriptContext, ScriptVec3 } from "../../../scripts/sdk/mengine.d.ts";
import { SPAWN_PADS } from "../match/Rules.ts";
import { CharacterMotor } from "./CharacterMotor.ts";
import type { PlayerInput } from "./Controls.ts";
import { Fire, Motion } from "./Controls.ts";
import { Weapon } from "./Weapon.ts";

export interface Score { id: number; kills: number; deaths: number; }

export class Player implements Score {
  readonly id: number;
  readonly weapon = new Weapon();
  readonly motor = new CharacterMotor();
  readonly input: PlayerInput | undefined;
  private readonly speed: number;
  pos: ScriptVec3 = [0, 0, 0];
  yaw = 0;
  pitch = -0.027;
  motion = Motion.Idle;
  aim = false;
  blend = 0;
  hp = 100;
  shield = 0;
  respawn = 0;
  kills = 0;
  deaths = 0;
  hits = 0;

  constructor(id: number, input?: PlayerInput, speed = 6.5) {
    this.id = id;
    this.input = input;
    this.speed = speed;
    this.place(id);
  }

  private place(pad: number) {
    const [x, z, yaw] = SPAWN_PADS[pad];
    this.pos = [x, -1.2, z];
    this.yaw = yaw + (pad < 2 ? 0.024 : 0);
  }

  revive(pad: number) {
    this.place(pad);
    this.pitch = -0.027;
    this.hp = 100;
    this.shield = 1.25;
    this.respawn = this.blend = 0;
    this.aim = false;
    this.motion = Motion.Idle;
    this.motor.reset();
    this.weapon.reset();
    this.input?.reset?.();
  }

  takeDamage(amount: number) {
    if (this.hp <= 0 || this.shield > 0) return false;
    this.hp = Math.max(0, this.hp - amount);
    if (this.hp === 0) {
      this.deaths++;
      this.respawn = 2.5;
    }
    return true;
  }

  advanceTimers(dt: number) {
    this.input?.elapse?.(dt);
    this.shield = Math.max(0, this.shield - dt);
    return this.hp === 0 && (this.respawn -= dt) <= 0;
  }

  simulate(ctx: ScriptContext, controller: CharacterController3D, players: Player[], dt: number) {
    if (!this.input || this.hp <= 0) return null;
    const input = this.input.sample(ctx, this, players, dt);
    this.motor.move(controller, this, input, this.speed, dt);
    if (this.pos[1] < -25) {
      this.shield = 0;
      return { attacker: null, victim: this, amount: 100 };
    }
    const target = this.weapon.update(ctx, this, players, (input.flags & Fire) !== 0, dt);
    this.motion = this.motor.motion(this);
    return target ? { attacker: this, victim: target, amount: 25 } : null;
  }
}
