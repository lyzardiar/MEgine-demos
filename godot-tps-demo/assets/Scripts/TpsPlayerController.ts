import { menu, damage, update, sync } from "./TpsArena.ts";
import { decide } from "./TpsBots.ts";
import type { EntityId, ScriptContext, ScriptTransform, ScriptVec3 } from "../../scripts/sdk/mengine.d.ts";
import type { Arena, Controls, Player } from "./TpsArena.ts";

type Pose = Pick<Player, "id" | "pos" | "yaw" | "motion" | "hp">;
interface Avatar {
  root: EntityId | null;
  model: EntityId | null;
  muzzle: EntityId | null;
  id: number | null;
  pos: ScriptVec3 | null;
  visible: boolean;
  motion: number;
  shots: number;
  hits: number;
}
interface Bolt {
  id: EntityId | null;
  life: number;
  pos: ScriptVec3;
  velocity: ScriptVec3;
  impact: ScriptVec3 | null;
}
interface Controller {
  game: Arena;
  local: Avatar;
  remote: Avatar[];
  camId: EntityId | null;
  muzzleLight: EntityId | null;
  impactFx: EntityId | null;
  sfxShoot: EntityId | null;
  sfxJump: EntityId | null;
  sfxHit: EntityId | null;
  bullets: Bolt[];
  bulletIdx: number;
  muzzleTimer: number;
  preview?: boolean;
  fire(ctx: ScriptContext, p: Player, view: Avatar): void;
}

function offset(a: ScriptVec3, b: ScriptVec3, scale: number): ScriptVec3 {
  return [a[0] + b[0] * scale, a[1] + b[1] * scale, a[2] + b[2] * scale];
}

function scaled(v: ScriptVec3, factor: number): ScriptVec3 {
  return [v[0] * factor, v[1] * factor, v[2] * factor];
}


// Host input flags. Positions, scores, shot cadence and damage never come from a client.
const Forward = 1, Back = 2, Left = 4, Right = 8, Jump = 16, Aim = 32, Fire = 64;
const TurnLeft = 128, TurnRight = 256, Up = 512, Down = 1024;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const Motion = { Idle: 0, Run: 1, StrafeForward: 2, StrafeBack: 3, StrafeLeft: 4, StrafeRight: 5, JumpRise: 6, Fall: 7, AimCenter: 8, AimUp: 9, AimDown: 10 };

function controls(ctx: ScriptContext): Controls {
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

function motion(p: Player, moving: boolean, ix: number, iz: number) {
  if (!p.grounded) return p.velY > 0 ? Motion.JumpRise : Motion.Fall;
  const aiming = p.aim || p.cooldown > 0;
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

function rotation(yaw: number, pitch = 0): ScriptTransform["rotation"] {
  const cy = Math.cos(yaw * 0.5), sy = Math.sin(yaw * 0.5);
  const cp = Math.cos(pitch * 0.5), sp = Math.sin(pitch * 0.5);
  return [cy * sp, sy * cp, -sy * sp, cy * cp];
}

function camera(ctx: ScriptContext, p: Player) {
  const blend = p.blend;
  const cy = Math.cos(p.yaw), sy = Math.sin(p.yaw), cp = Math.cos(p.pitch);
  const fwd: ScriptVec3 = [-sy * cp, Math.sin(p.pitch), -cy * cp];
  const shoulder = 0.72 - 0.22 * blend;
  const pivot: ScriptVec3 = [p.pos[0] + cy * shoulder, p.pos[1] + 1.95 - 0.25 * blend, p.pos[2] - sy * shoulder];
  const distance = 3.1 - 0.8 * blend;
  const obstruction = ctx.raycast3D(pivot, scaled(fwd, -1), distance, { excludeSelf: true });
  const back = obstruction && Number.isFinite(obstruction.toi) ? Math.max(0.05, obstruction.toi - 0.2) : distance;
  return { fwd, origin: offset(pivot, fwd, -back) };
}

// Remote pilots have no local physics body. Test a capsule made of three overlapping spheres,
// shortening the ray at the first piece of cover between shooter and target.
function shoot(ctx: ScriptContext, st: Arena, p: Player) {
  const { origin, fwd } = camera(ctx, p);
  const wall = ctx.raycast3D(origin, fwd, 95, { excludeSelf: true });
  let nearest = wall ? (wall.toi ?? Math.hypot(...wall.point.map((n, i) => n - origin[i]))) : 95, target = null;
  for (const other of st.players) {
    if (other === p || other.hp <= 0) continue;
    const dx = other.pos[0] - origin[0], dz = other.pos[2] - origin[2];
    for (const height of [0.48, 1, 1.52]) {
      const dy = other.pos[1] + height - origin[1];
      const t = dx * fwd[0] + dy * fwd[1] + dz * fwd[2];
      const h = 0.48 ** 2 - (dx * dx + dy * dy + dz * dz - t * t);
      if (t <= 0 || h < 0) continue;
      const entry = Math.max(0, t - Math.sqrt(h));
      if (entry < nearest) { nearest = entry; target = other; }
    }
  }
  p.target = offset(origin, fwd, nearest);
  p.impact = nearest < 95;
  // A camera peeking over a crate must not let the weapon fire through it.
  const shoulder: ScriptVec3 = [p.pos[0] + Math.cos(p.yaw) * 0.42, p.pos[1] + 1.45, p.pos[2] - Math.sin(p.yaw) * 0.42];
  const path = offset(p.target, shoulder, -1);
  const length = Math.hypot(...path);
  if (length > 0.001) {
    const cover = ctx.raycast3D(shoulder, scaled(path, 1 / length), length, { excludeSelf: true });
    if (cover) { p.target = [...cover.point]; p.impact = true; target = null; }
  }
  p.cooldown = 0.32;
  p.shots++;
  p.shield = 0;
  if (target) damage(st, p, target, 25);
}

function simulate(ctx: ScriptContext, st: Arena, p: Player, dt: number) {
  if (p.hp <= 0) return;
  const bot = st.role === "solo" && p.id !== 0;
  if (bot) {
    const action = decide(ctx, st, p, dt);
    p.flags = (action.forward ? Forward : 0) | (action.side < 0 ? Left : action.side > 0 ? Right : 0) | (action.aim ? Aim : 0) | (action.fire ? Fire : 0);
    p.lookX = action.lookX;
    p.lookY = action.lookY;
  }
  const flags = p.flags | (p.tapped & (Jump | Fire));
  p.tapped = 0;
  const key = (flag: number) => (flags & flag) ? 1 : 0;
  p.aim = key(Aim) === 1;
  p.blend += (+p.aim - p.blend) * Math.min(1, dt * 12);
  const turn = p.aim ? 0.72 : 1.85;
  p.yaw = (p.yaw + (key(TurnLeft) - key(TurnRight)) * turn * dt + clamp(p.lookX, -1, 1)) % (Math.PI * 2);
  p.pitch = clamp(p.pitch + (key(Up) - key(Down)) * (p.aim ? 0.62 : 1.2) * dt + clamp(p.lookY, -1, 1), -0.78, 0.95);
  p.lookX = p.lookY = 0;
  const ix = key(Right) - key(Left), iz = key(Forward) - key(Back);
  const mag = Math.hypot(ix, iz);
  const pos = p.pos;
  let moving = false;
  if (mag && dt > 0) {
    const sy = Math.sin(p.yaw), cy = Math.cos(p.yaw);
    const dx = (cy * ix - sy * iz) / mag, dz = (-sy * ix - cy * iz) / mag;
    const step = (bot ? 3.25 : 6.5) * dt;
    if (!ctx.raycast3D([pos[0], pos[1] + 0.9, pos[2]], [dx, 0, dz], step + 0.45, { excludeSelf: true })) {
      pos[0] += dx * step;
      pos[2] += dz * step;
      moving = true;
    }
  }
  const floor = ctx.raycast3D([pos[0], pos[1] + 1, pos[2]], [0, -1, 0], 1.6, { excludeSelf: true });
  if (key(Jump) && p.grounded) p.velY = 5;
  p.velY -= 9.8 * dt;
  pos[1] += p.velY * dt;
  p.grounded = floor !== null && p.velY <= 0 && pos[1] <= floor.point[1];
  if (floor && p.grounded) { pos[1] = floor.point[1]; p.velY = 0; }
  if (pos[1] < -25) { p.shield = 0; damage(st, null, p, 100); return; }
  p.cooldown = Math.max(0, p.cooldown - dt);
  if (key(Fire) && p.cooldown <= 0) shoot(ctx, st, p);
  p.motion = motion(p, moving, ix, iz);
}

function visual(ctx: ScriptContext, root: EntityId | null, name: string, muzzle: string): Avatar {
  return { root, id: null, pos: null, model: ctx.findEntityByName(name), muzzle: ctx.findEntityByName(muzzle), motion: 0, shots: 0, hits: 0, visible: true };
}

function visible(ctx: ScriptContext, view: Avatar, show: boolean) {
  if (view.visible === show) return;
  if (view.model) ctx.setActive(view.model, show);
  view.visible = show;
}

function showPlayer(ctx: ScriptContext, view: Avatar, p: Pose | null | undefined, dt = 0, smooth = false) {
  visible(ctx, view, (p?.hp ?? 0) > 0);
  if (!p) { view.id = null; view.pos = null; return; }
  if (view.id !== p.id) {
    view.id = p.id;
    view.shots = view.hits = 0;
    view.pos = null;
  }
  const delta = smooth && view.pos ? offset(p.pos, view.pos, -1) : null;
  view.pos = delta && view.pos && Math.hypot(...delta) < 2 ? offset(view.pos, delta, Math.min(1, dt * 25)) : p.pos;
  if (view.root) ctx.setTransform(view.root, { position: view.pos, rotation: rotation(p.yaw), scale: [1, 1, 1] });
  if (view.model && view.motion !== p.motion) {
    ctx.setAnimatorInt(view.model, "Motion", p.motion);
    view.motion = p.motion;
  }
}

export default {
  onAwake(this: Controller, ctx: ScriptContext) {
    this.game = globalThis.__tpsState = menu();
    this.local = visual(ctx, ctx.entity, "PlayerModel", "MuzzleParticles");
    this.remote = [1, 2, 3, 4, 5, 6, 7, 8].map(i => visual(ctx, ctx.findEntityByName("RemotePlayer_" + i), "RemotePlayerModel_" + i, "RemoteMuzzle_" + i));
    this.camId = ctx.findEntityByName("MainCamera");
    this.muzzleLight = ctx.findEntityByName("MuzzleFlashLight");
    this.impactFx = ctx.findEntityByName("BulletImpactSparks");
    this.sfxShoot = ctx.findEntityByName("SfxShoot");
    this.sfxJump = ctx.findEntityByName("SfxJump");
    this.sfxHit = ctx.findEntityByName("SfxHit");
    this.bullets = Array.from({ length: 9 }, (_, i) => ({ id: ctx.findEntityByName("PlayerBullet_" + i), life: 0, pos: [0, 0, 0], velocity: [0, 0, 0], impact: null }));
    this.bulletIdx = this.muzzleTimer = 0;
  },

  fire(this: Controller, ctx: ScriptContext, p: Player, view: Avatar) {
    if (!view.pos) return;
    const local = view === this.local;
    const bolt = this.bullets[this.bulletIdx++ % this.bullets.length];
    const cy = Math.cos(p.yaw), sy = Math.sin(p.yaw);
    bolt.pos = [view.pos[0] + cy * 0.42 - sy * 1.1, view.pos[1] + 1.45, view.pos[2] - sy * 0.42 - cy * 1.1];
    const delta = offset(p.target, bolt.pos, -1);
    const distance = Math.max(Math.hypot(...delta), 0.001);
    bolt.life = Math.min(0.18, distance / 165);
    bolt.velocity = scaled(delta, 1 / bolt.life);
    bolt.impact = p.impact ? p.target : null;
    if (bolt.id) {
      const yaw = Math.atan2(-delta[0], -delta[2]);
      const pitch = Math.atan2(delta[1], Math.hypot(delta[0], delta[2]));
      ctx.setActive(bolt.id, true);
      ctx.setTransform(bolt.id, { position: bolt.pos, rotation: rotation(yaw, pitch), scale: [0.085, 0.085, 0.38] });
    }
    if (view.muzzle) ctx.playParticles3D(view.muzzle);
    if (this.sfxShoot) ctx.audio.playOneShot2D(this.sfxShoot, local ? 0.65 : 0.22);
    if (!local) return;
    this.muzzleTimer = 0.06;
    if (this.muzzleLight) ctx.setActive(this.muzzleLight, true);
  },

  onUpdate(this: Controller, ctx: ScriptContext, dt: number) {
    const st = this.game;
    if (st.phase === "playing" && st.role === "solo" && !st.command && ctx.input.wasActionJustPressed("Gameplay/Reset")) st.command = "restart";
    update(st, dt);
    const input = st.phase === "playing" && !st.unlock ? controls(ctx) : { flags: 0, lookX: 0, lookY: 0 };
    const d = Math.min(dt, 0.05);
    if (st.phase === "playing" && st.role !== "client") {
      for (const p of st.players) {
        if (p.id === 0) Object.assign(p, input);
        simulate(ctx, st, p, d);
        if (st.phase !== "playing") break;
      }
    }
    sync(st, input);
    const playing = st.phase === "playing";
    if (playing && !st.unlock) ctx.setPointerLock?.(true);
    if (this.muzzleTimer > 0 && (!playing || (this.muzzleTimer -= d) <= 0)) {
      if (this.muzzleLight) ctx.setActive(this.muzzleLight, false);
      this.muzzleTimer = 0;
    }
    for (const b of this.bullets) {
      if (!b.id || b.life <= 0) continue;
      if (!playing || (b.life -= d) <= 0) {
        b.life = 0;
        ctx.setActive(b.id, false);
        if (playing && b.impact && this.impactFx) {
          ctx.setPosition(this.impactFx, b.impact);
          ctx.playParticles3D(this.impactFx);
        }
      } else {
        b.pos = offset(b.pos, b.velocity, d);
        ctx.setPosition(b.id, b.pos);
      }
    }
    if (!playing) {
      if (this.preview) return;
      this.preview = true;
      this.local.id = null;
      for (const view of this.remote) showPlayer(ctx, view, null);
      showPlayer(ctx, this.local, { id: -1, pos: [64.82, -1.2, 78.76], yaw: 0.42, hp: 100, motion: 0 });
      if (this.camId) ctx.setTransform(this.camId, { position: [64.90, 1.05948, 82.1], rotation: rotation(0.42, -0.1), scale: [1, 1, 1] });
      return;
    }
    this.preview = false;
    const me = st.players.find(p => p.id === st.me);
    if (!me) return;
    // Keep each opponent's tint stable when an earlier seat disconnects.
    const others: Player[] = [];
    for (const p of st.players) if (p !== me) others[(p.id || 4) - 1] = p;
    for (let i = 0; i < this.remote.length; i++) {
      const view = this.remote[i], p = others[i];
      const newOpponent = p && view.id !== p.id;
      showPlayer(ctx, view, p, d, st.role === "client");
      if (p && p.shots > view.shots && !(newOpponent && st.role === "client")) this.fire(ctx, p, view);
      if (p) view.shots = p.shots;
    }
    if (me.motion === Motion.JumpRise && this.local.motion !== Motion.JumpRise && this.sfxJump) ctx.audio.playOneShot2D(this.sfxJump, 0.55);
    showPlayer(ctx, this.local, me, d, false);
    if (me.shots > this.local.shots) this.fire(ctx, me, this.local);
    this.local.shots = me.shots;
    st.hitMarker = Math.max(0, st.hitMarker - dt);
    if (me.hits > this.local.hits) {
      st.hitMarker = 0.25;
      if (this.sfxHit) ctx.audio.playOneShot2D(this.sfxHit, 0.7);
    }
    this.local.hits = me.hits;
    st.aiming = me.aim;
    if (this.camId) ctx.setTransform(this.camId, { position: camera(ctx, me).origin, rotation: rotation(me.yaw, me.pitch), scale: [1, 1, 1] });
  },
};
