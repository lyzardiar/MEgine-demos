import type { CharacterController3D, EntityId, ScriptContext, ScriptLanTransport } from "../../../scripts/sdk/mengine.d.ts";
import { Arena } from "./Arena.ts";
import type { ArenaBody } from "./Arena.ts";
import type { Player } from "../player/Player.ts";
import { ArenaView } from "../view/ArenaView.ts";
import type { AvatarNodes, SceneNodes } from "../view/ArenaView.ts";

const MISSING_CONTROLLER = "角色预制体缺少 CharacterController3D";

export interface ArenaPool {
  readonly error: string | null;
  readonly ready: boolean;
  warm(ctx: ScriptContext, budget?: number): boolean;
  acquire(ctx: ScriptContext): EntityId | null;
  release(ctx: ScriptContext, lease: EntityId): boolean;
  dispose(ctx: ScriptContext): boolean;
}

export class ArenaRuntime {
  readonly game: Arena;
  private readonly view: ArenaView;
  private readonly bodies = new Map<Player, ArenaBody>();
  private readonly pools: ArenaPool[];
  private readonly bodyPool: ArenaPool;
  private readonly resolveController: (lease: EntityId) => CharacterController3D | null;

  constructor(transport: ScriptLanTransport | undefined, bodyPool: ArenaPool, avatars: ArenaPool[], bolts: ArenaPool, nodes: SceneNodes, resolveAvatar: (id: EntityId) => AvatarNodes | null, resolveController: (lease: EntityId) => CharacterController3D | null) {
    this.bodyPool = bodyPool;
    this.resolveController = resolveController;
    this.pools = [...avatars, bodyPool, bolts];
    this.view = new ArenaView(avatars, bolts, nodes, resolveAvatar);
    this.game = new Arena(transport);
    this.game.attach();
  }

  fixedUpdate(ctx: ScriptContext, dt: number) {
    this.game.fixedUpdate(ctx, this.bodies, dt);
  }

  update(ctx: ScriptContext, dt: number) {
    const pending = this.pools.find(pool => !pool.ready);
    if (pending) {
      pending.warm(ctx, 3);
      if (pending.error) this.game.error = "无法加载竞技场资源 · " + pending.error;
    }
    this.game.ready = this.pools.every(pool => pool.ready);
    for (const [player, body] of this.bodies) if (player.hp > 0) player.motor.readPose(ctx, body.lease, player);
    this.game.update(ctx, dt);
    this.syncBodies(ctx);
    if (this.game.phase === "playing" && !this.game.unlock) ctx.setPointerLock?.(true);
    this.view.update(ctx, this.game, dt);
  }

  private syncBodies(ctx: ScriptContext) {
    const players = this.game.phase === "playing" && this.game.role !== "client" ? this.game.players.filter(player => player.hp > 0) : [];
    for (const [player, body] of this.bodies) {
      if (players.includes(player)) continue;
      this.bodyPool.release(ctx, body.lease);
      this.bodies.delete(player);
    }
    // Hold rejected leases until this pass completes so they cannot hide the next idle body.
    const unused: EntityId[] = [];
    try {
      for (const player of players) {
        if (this.bodies.has(player)) continue;
        for (;;) {
          const lease = this.bodyPool.acquire(ctx);
          if (!lease) {
            if (unused.length && !this.game.notice) this.game.announce(MISSING_CONTROLLER);
            return;
          }
          unused.push(lease);
          const controller = this.resolveController(lease);
          if (!controller) continue;
          player.motor.place(ctx, lease, player.pos);
          this.bodies.set(player, { lease, controller });
          unused.pop();
          break;
        }
      }
    } finally {
      for (let i = unused.length - 1; i >= 0; i--) this.bodyPool.release(ctx, unused[i]);
    }
    if (this.game.notice === MISSING_CONTROLLER) this.game.notice = "";
  }

  dispose(ctx: ScriptContext) {
    this.game.dispose();
    this.view.reset(ctx);
    for (const body of this.bodies.values()) this.bodyPool.release(ctx, body.lease);
    this.bodies.clear();
    for (const pool of this.pools) pool.dispose(ctx);
  }
}
