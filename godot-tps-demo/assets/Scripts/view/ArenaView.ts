import type { EntityId, ScriptContext } from "../../../scripts/sdk/mengine.d.ts";
import type { Arena } from "../match/Arena.ts";
import type { ArenaPool } from "../match/ArenaRuntime.ts";
import { MAX_GUESTS } from "../match/Rules.ts";
import { camera, rotation } from "../player/Geometry.ts";
import type { Player } from "../player/Player.ts";
import { AvatarView } from "./AvatarView.ts";
import type { AvatarNodes } from "./AvatarView.ts";
import { WeaponEffects } from "./WeaponEffects.ts";

export type { AvatarNodes } from "./AvatarView.ts";

export interface SceneNodes {
  camera: EntityId | null;
  jumpSound: EntityId | null;
  hitSound: EntityId | null;
  muzzleLight: EntityId | null;
  impactFx: EntityId | null;
  shootSound: EntityId | null;
}

export class ArenaView {
  private readonly slots: (AvatarView | null)[];
  private readonly pools: ArenaPool[];
  private readonly nodes: SceneNodes;
  private readonly resolveAvatar: (root: EntityId) => AvatarNodes | null;
  private readonly effects: WeaponEffects;
  private round: number | null = null;
  private role: Arena["role"] | null = null;
  private seat: number | null = null;
  private preview = false;

  constructor(pools: ArenaPool[], bolts: ArenaPool, nodes: SceneNodes, resolveAvatar: (root: EntityId) => AvatarNodes | null) {
    this.pools = pools;
    this.slots = pools.map(() => null);
    this.nodes = nodes;
    this.resolveAvatar = resolveAvatar;
    this.effects = new WeaponEffects(bolts, nodes);
  }

  update(ctx: ScriptContext, arena: Arena, dt: number) {
    const me = arena.phase === "playing" ? arena.players.find(p => p.id === arena.me) : undefined;
    if (!me) {
      if (this.round !== null) this.reset(ctx);
      this.round = null;
      arena.hitMarker = 0;
      arena.aiming = false;
      this.showPreview(ctx);
      return;
    }
    if (this.round !== arena.round || this.role !== arena.role || this.seat !== arena.me) {
      this.reset(ctx);
      this.round = arena.round;
      this.role = arena.role;
      this.seat = arena.me;
      arena.hitMarker = 0;
    }
    this.preview = false;
    this.updateAvatars(ctx, arena, me, dt);
    if (this.nodes.camera) ctx.setTransform(this.nodes.camera, { position: camera(ctx, me).origin, rotation: rotation(me.yaw, me.pitch), scale: [1, 1, 1] });
  }

  private updateAvatars(ctx: ScriptContext, arena: Arena, me: Player, dt: number) {
    const d = Math.min(dt, 0.05);
    const client = arena.role === "client";
    const players: Player[] = [];
    for (const p of arena.players) players[p === me ? 0 : p.id || (MAX_GUESTS + 1)] = p;
    for (let i = 0; i < this.slots.length; i++) {
      const previous = this.slots[i];
      if (!previous || previous.owns(players[i] ?? null, client)) continue;
      this.release(ctx, i);
      if (i === 0) { this.effects.reset(ctx); arena.hitMarker = 0; }
    }
    this.effects.update(ctx, d);
    arena.hitMarker = Math.max(0, arena.hitMarker - dt);
    for (let i = this.slots.length - 1; i >= 0; i--) {
      const p = players[i];
      if (!p) continue;
      const view = this.borrow(ctx, i);
      if (!view) continue;
      const events = view.update(ctx, p, d, client, client && i !== 0);
      if (events.shot) this.effects.fire(ctx, p, view, i === 0);
      if (i !== 0) continue;
      if (events.jump && this.nodes.jumpSound) ctx.audio.playOneShot2D(this.nodes.jumpSound, 0.55);
      if (events.hit) {
        arena.hitMarker = 0.25;
        if (this.nodes.hitSound) ctx.audio.playOneShot2D(this.nodes.hitSound, 0.7);
      }
    }
    arena.aiming = me.aim;
  }

  private borrow(ctx: ScriptContext, i: number) {
    let view = this.slots[i];
    if (!view) {
      const root = this.pools[i].acquire(ctx);
      if (!root) return null;
      view = this.slots[i] = new AvatarView(root);
    }
    view.bind(this.resolveAvatar);
    return view;
  }

  private release(ctx: ScriptContext, i: number) {
    const view = this.slots[i];
    if (!view) return;
    this.effects.cancel(ctx, view);
    view.stop(ctx);
    this.pools[i].release(ctx, view.root);
    this.slots[i] = null;
  }

  reset(ctx: ScriptContext) {
    this.effects.reset(ctx);
    for (let i = 0; i < this.slots.length; i++) this.release(ctx, i);
  }

  private showPreview(ctx: ScriptContext) {
    this.borrow(ctx, 0)?.show(ctx, { pos: [64.82, -1.2, 78.76], yaw: 0.42, hp: 100, motion: 0 });
    if (!this.preview && this.nodes.camera) ctx.setTransform(this.nodes.camera, { position: [64.90, 1.05948, 82.1], rotation: rotation(0.42, -0.1), scale: [1, 1, 1] });
    this.preview = true;
  }
}
