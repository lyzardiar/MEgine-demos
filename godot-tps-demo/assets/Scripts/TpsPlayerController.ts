import type { BehaviourModule } from "../../scripts/sdk/mengine.d.ts";
import { Arena } from "./match/Arena.ts";
import { ArenaView } from "./view/ArenaView.ts";

interface PlayerRoot {
  game: Arena;
  view: ArenaView;
}

export default {
  onAwake(this: PlayerRoot, ctx) {
    this.game = new Arena(globalThis.MELan);
    this.view = new ArenaView(ctx);
    this.game.attach();
  },

  onUpdate(this: PlayerRoot, ctx, dt) {
    this.game.update(ctx, dt);
    if (this.game.phase === "playing" && !this.game.unlock) ctx.setPointerLock?.(true);
    this.view.update(ctx, this.game, dt);
  },

  onDestroy(this: PlayerRoot) {
    this.game.dispose();
  },
} satisfies BehaviourModule;
