import type { EntityId, ScriptContext } from "../../../scripts/sdk/mengine.d.ts";
import type { Arena } from "../match/Arena.ts";
import { MAX_BOTS, MAX_GUESTS } from "../match/Rules.ts";
import { camera, rotation } from "../player/Geometry.ts";
import type { Player } from "../player/Player.ts";
import { AvatarView } from "./AvatarView.ts";
import { WeaponEffects } from "./WeaponEffects.ts";

export class ArenaView {
  private readonly local: AvatarView;
  private readonly remote: AvatarView[];
  private readonly cameraId: EntityId | null;
  private readonly jumpSound: EntityId | null;
  private readonly hitSound: EntityId | null;
  private readonly effects: WeaponEffects;
  private preview = false;
  private round: number | null = null;
  private role: Arena["role"] | null = null;
  private seat: number | null = null;

  constructor(ctx: ScriptContext) {
    this.local = new AvatarView(ctx, ctx.entity, "PlayerModel", "MuzzleParticles");
    this.remote = Array.from({ length: MAX_BOTS }, (_, i) => {
      const seat = i + 1;
      return new AvatarView(ctx, ctx.findEntityByName("RemotePlayer_" + seat), "RemotePlayerModel_" + seat, "RemoteMuzzle_" + seat);
    });
    this.cameraId = ctx.findEntityByName("MainCamera");
    this.jumpSound = ctx.findEntityByName("SfxJump");
    this.hitSound = ctx.findEntityByName("SfxHit");
    this.effects = new WeaponEffects(ctx, MAX_BOTS + 1);
  }

  update(ctx: ScriptContext, arena: Arena, dt: number) {
    const me = arena.phase === "playing" ? arena.players.find(p => p.id === arena.me) : undefined;
    if (!me) {
      if (this.preview) return;
      if (this.round !== null) this.reset(ctx);
      this.round = null;
      this.preview = true;
      arena.hitMarker = 0;
      arena.aiming = false;
      this.showPreview(ctx);
      return;
    }
    if (this.round !== arena.round || this.role !== arena.role || this.seat !== arena.me) {
      if (this.round !== null) this.reset(ctx);
      this.round = arena.round;
      this.role = arena.role;
      this.seat = arena.me;
      arena.hitMarker = 0;
    }
    this.preview = false;
    this.updateAvatars(ctx, arena, me, dt);
    if (this.cameraId) ctx.setTransform(this.cameraId, { position: camera(ctx, me).origin, rotation: rotation(me.yaw, me.pitch), scale: [1, 1, 1] });
  }

  private updateAvatars(ctx: ScriptContext, arena: Arena, me: Player, dt: number) {
    const d = Math.min(dt, 0.05);
    const client = arena.role === "client";
    // Seat zero is remote only for LAN guests. Reserve the slot after the guest seats for the host.
    const opponents: Player[] = [];
    for (const p of arena.players) if (p !== me) opponents[(p.id || (MAX_GUESTS + 1)) - 1] = p;
    const shots: { player: Player; view: AvatarView }[] = [];
    for (let i = 0; i < this.remote.length; i++) {
      const view = this.remote[i], p = opponents[i];
      const events = view.update(ctx, p, d, client, client);
      if (events.replaced) this.effects.cancel(ctx, view);
      if (p && events.shot) shots.push({ player: p, view });
    }
    const local = this.local.update(ctx, me, d, client, false);
    if (local.replaced) {
      this.effects.reset(ctx);
      arena.hitMarker = 0;
    }
    this.effects.update(ctx, d);
    for (const { player, view } of shots) this.effects.fire(ctx, player, view, false);
    if (local.jump && this.jumpSound) ctx.audio.playOneShot2D(this.jumpSound, 0.55);
    if (local.shot) this.effects.fire(ctx, me, this.local, true);
    arena.hitMarker = Math.max(0, arena.hitMarker - dt);
    if (local.hit) {
      arena.hitMarker = 0.25;
      if (this.hitSound) ctx.audio.playOneShot2D(this.hitSound, 0.7);
    }
    arena.aiming = me.aim;
  }

  private reset(ctx: ScriptContext) {
    this.effects.reset(ctx);
    this.local.reset(ctx);
    for (const view of this.remote) view.reset(ctx);
  }

  private showPreview(ctx: ScriptContext) {
    for (const view of this.remote) view.show(ctx);
    this.local.show(ctx, { id: -1, pos: [64.82, -1.2, 78.76], yaw: 0.42, hp: 100, motion: 0 });
    if (this.cameraId) ctx.setTransform(this.cameraId, { position: [64.90, 1.05948, 82.1], rotation: rotation(0.42, -0.1), scale: [1, 1, 1] });
  }
}
