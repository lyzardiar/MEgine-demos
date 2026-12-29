import type { ScriptContext } from "../../../scripts/sdk/mengine.d.ts";
import type { Player } from "./Player.ts";
import { clamp } from "./Geometry.ts";

export interface Controls { flags: number; lookX: number; lookY: number; }
export interface PlayerInput {
  sample(ctx: ScriptContext, owner: Player, players: Player[], dt: number): Controls;
  elapse?(dt: number): void;
  reset?(): void;
}
export const IDLE: Controls = { flags: 0, lookX: 0, lookY: 0 };

// Host input flags. Positions, scores, shot cadence and damage never come from a client.
export const Forward = 1, Back = 2, Left = 4, Right = 8, Jump = 16, Aim = 32, Fire = 64;
export const TurnLeft = 128, TurnRight = 256, Up = 512, Down = 1024;
export const Motion = { Idle: 0, Run: 1, StrafeForward: 2, StrafeBack: 3, StrafeLeft: 4, StrafeRight: 5, JumpRise: 6, Fall: 7, AimCenter: 8, AimUp: 9, AimDown: 10 };

function readLocalInput(ctx: ScriptContext): Controls {
  const input = ctx.getInput();
  const down = (key: string) => input.keysDown.includes(key);
  const held = (name: string) => ctx.input.isActionPressed("Gameplay/" + name);
  const aim = held("Aim") || down("ShiftLeft") || down("C");
  let flags = 0;
  if (held("MoveForward") || down("W")) flags |= Forward;
  if (held("MoveBack") || down("S")) flags |= Back;
  if (held("MoveLeft") || down("A")) flags |= Left;
  if (held("MoveRight") || down("D")) flags |= Right;
  if (ctx.input.wasActionJustPressed("Gameplay/Jump") || down("Space")) flags |= Jump;
  if (aim) flags |= Aim;
  if (held("PrimaryFire") || ctx.input.wasActionJustPressed("Gameplay/PrimaryFire") || down("F") || down("J") || input.keysPressed?.some(k => k === "F" || k === "J")) flags |= Fire;
  if (held("OrbitLeft") || down("Q") || down("ArrowLeft")) flags |= TurnLeft;
  if (held("OrbitRight") || down("E") || down("ArrowRight")) flags |= TurnRight;
  if (down("ArrowUp")) flags |= Up;
  if (down("ArrowDown")) flags |= Down;
  const [dx, dy] = input.cursorDelta || [0, 0];
  const sensitivity = aim ? 0.0017 : 0.0036;
  return { flags, lookX: clamp(-dx * sensitivity, -1, 1), lookY: clamp(-dy * sensitivity, -1, 1) };
}

// Capture once per frame. The host simulates this sample and a guest sends it upstream.
export class LocalInput implements PlayerInput {
  private frame = IDLE;

  capture(ctx: ScriptContext, enabled: boolean) {
    this.frame = enabled ? readLocalInput(ctx) : IDLE;
  }

  sample() { return this.frame; }
}

// Accumulate all packets received before the next host simulation step.
export class RemoteInput implements PlayerInput {
  private held = 0;
  private tapped = 0;
  private lookX = 0;
  private lookY = 0;
  private idle = 0;

  push(flags: number, dx: number, dy: number) {
    this.tapped |= flags & ~this.held;
    this.held = flags;
    this.lookX += dx;
    this.lookY += dy;
    this.idle = 0;
  }

  reset() {
    this.held = this.tapped = this.lookX = this.lookY = this.idle = 0;
  }

  elapse(dt: number) {
    this.idle += dt;
    if (this.idle > 0.35) this.held = 0;
  }

  sample(): Controls {
    const flags = this.held | (this.tapped & (Jump | Fire));
    const sample = { flags, lookX: this.lookX, lookY: this.lookY };
    this.tapped = this.lookX = this.lookY = 0;
    return sample;
  }
}
