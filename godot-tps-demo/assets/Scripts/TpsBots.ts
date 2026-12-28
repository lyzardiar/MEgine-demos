import type { ScriptContext, ScriptVec3 } from "../../scripts/sdk/mengine.d.ts";
import type { Arena, Player } from "./TpsArena.ts";

// Bots drive the same input, movement, animation and weapon simulation as pilots.
const distance = (a: Player, b: Player) => Math.hypot(b.pos[0] - a.pos[0], b.pos[2] - a.pos[2]);
const sight = (ctx: ScriptContext, p: Player, q: Player) => {
  const delta: ScriptVec3 = [q.pos[0] - p.pos[0], q.pos[1] - p.pos[1], q.pos[2] - p.pos[2]];
  const length = Math.hypot(...delta);
  return length < 0.1 || !ctx.raycast3D([p.pos[0], p.pos[1] + 1.3, p.pos[2]], delta, length, { excludeSelf: true });
};

export function decide(ctx: ScriptContext, st: Arena, p: Player, dt: number) {
  if (!p.ai) p.ai = { scan: 0, delay: 1.3 + p.id * 0.13, time: 0, aim: 0, target: null };
  const ai = p.ai;
  ai.time += dt;
  ai.delay -= dt;
  ai.scan -= dt;
  if (!ai.target?.hp || ai.scan <= 0) {
    const rivals = st.players.filter(q => q !== p && q.hp > 0).sort((a, b) => distance(p, a) - distance(p, b));
    const target = rivals.find(q => distance(p, q) < 40 && sight(ctx, p, q)) || rivals[0] || null;
    if (target !== ai.target) ai.aim = 0;
    ai.target = target;
    ai.scan = 0.3;
  }
  const q = ai.target;
  if (!q) return { forward: false, side: 0, aim: false, fire: false, lookX: 0, lookY: 0 };
  const dist = distance(p, q);
  const exposed = dist < 40 && sight(ctx, p, q);
  ai.aim = exposed ? ai.aim + dt : 0;
  const heading = Math.atan2(p.pos[0] - q.pos[0], p.pos[2] - q.pos[2]);
  const yaw = heading + Math.asin(Math.min(0.8, 0.5 / Math.max(dist, 0.5)));
  const error = Math.atan2(Math.sin(yaw - p.yaw), Math.cos(yaw - p.yaw));
  const pitch = Math.atan2(q.pos[1] - p.pos[1] - 0.5, Math.max(dist, 0.5));
  const lookX = Math.sign(error) * Math.min(Math.abs(error), dt * 3.5);
  const lookY = Math.max(-dt * 2, Math.min(dt * 2, pitch - p.pitch));
  const fire = ai.aim > 0.55 && ai.delay <= 0 && Math.abs(error) < 0.1;
  if (fire) ai.delay = 0.85 + 0.25 * (p.id % 3);
  const flank = (Math.floor(ai.time / 2.5) + p.id) % 2 ? -1 : 1;
  const advance = !exposed || dist > 16;
  const side = !exposed && ai.blocked || (!advance && ai.time % 4 < 1.25) ? flank : 0;
  ai.blocked = advance && p.motion === 0 && Math.abs(error) < 0.3;
  return { forward: advance && Math.abs(error) < 0.9, side, aim: exposed, fire, lookX, lookY };
}
