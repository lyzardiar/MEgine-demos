import type { ScriptContext, ScriptVec3 } from "../../../scripts/sdk/mengine.d.ts";
import { ENVIRONMENT_RAY } from "./Geometry.ts";
import type { Player } from "./Player.ts";
import type { Controls, PlayerInput } from "./Controls.ts";
import { Aim, Fire, Forward, IDLE, Left, Motion, Right } from "./Controls.ts";

const distance = (a: Player, b: Player) => Math.hypot(b.pos[0] - a.pos[0], b.pos[2] - a.pos[2]);
const sight = (ctx: ScriptContext, p: Player, q: Player) => {
  const delta: ScriptVec3 = [q.pos[0] - p.pos[0], q.pos[1] - p.pos[1], q.pos[2] - p.pos[2]];
  const length = Math.hypot(...delta);
  return length < 0.1 || !ctx.raycast3D([p.pos[0], p.pos[1] + 1.3, p.pos[2]], delta, length, ENVIRONMENT_RAY);
};

export class BotInput implements PlayerInput {
  private scan = 0;
  private delay = 0;
  private readonly initialDelay: number;
  private time = 0;
  private aim = 0;
  private blocked = false;
  private target: Player | null = null;

  constructor(id: number) {
    this.initialDelay = 1.3 + id * 0.13;
    this.reset();
  }

  reset() {
    this.delay = this.initialDelay;
    this.time = this.aim = this.scan = 0;
    this.target = null;
    this.blocked = false;
  }

  private acquire(ctx: ScriptContext, p: Player, players: Player[]) {
    const rivals = players.filter(q => q !== p && q.hp > 0).sort((a, b) => distance(p, a) - distance(p, b));
    const target = rivals.find(q => distance(p, q) < 40 && sight(ctx, p, q)) || rivals[0] || null;
    if (target !== this.target) this.aim = 0;
    this.target = target;
    this.scan = 0.3;
  }

  sample(ctx: ScriptContext, p: Player, players: Player[], dt: number): Controls {
    this.time += dt;
    this.delay -= dt;
    this.scan -= dt;
    if (!this.target?.hp || this.scan <= 0) this.acquire(ctx, p, players);
    const q = this.target;
    if (!q) return IDLE;
    const dist = distance(p, q);
    const exposed = dist < 40 && sight(ctx, p, q);
    this.aim = exposed ? this.aim + dt : 0;
    const heading = Math.atan2(p.pos[0] - q.pos[0], p.pos[2] - q.pos[2]);
    const yaw = heading + Math.asin(Math.min(0.8, 0.5 / Math.max(dist, 0.5)));
    const error = Math.atan2(Math.sin(yaw - p.yaw), Math.cos(yaw - p.yaw));
    const pitch = Math.atan2(q.pos[1] - p.pos[1] - 0.5, Math.max(dist, 0.5));
    const lookX = Math.sign(error) * Math.min(Math.abs(error), dt * 3.5);
    const lookY = Math.max(-dt * 2, Math.min(dt * 2, pitch - p.pitch));
    const fire = this.aim > 0.55 && this.delay <= 0 && Math.abs(error) < 0.1;
    if (fire) this.delay = 0.85 + 0.25 * (p.id % 3);
    const flank = (Math.floor(this.time / 2.5) + p.id) % 2 ? -1 : 1;
    const advance = !exposed || dist > 16;
    const side = !exposed && this.blocked || (!advance && this.time % 4 < 1.25) ? flank : 0;
    this.blocked = advance && p.motion === Motion.Idle && Math.abs(error) < 0.3;
    const forward = advance && Math.abs(error) < 0.9;
    const flags = (forward ? Forward : 0) | (side < 0 ? Left : side > 0 ? Right : 0) | (exposed ? Aim : 0) | (fire ? Fire : 0);
    return { flags, lookX, lookY };
  }
}
