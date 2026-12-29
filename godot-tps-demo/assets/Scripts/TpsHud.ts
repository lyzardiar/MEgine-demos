import type { BehaviourModule } from "../../scripts/sdk/mengine.d.ts";
import { currentArena } from "./match/Arena.ts";
import { HudInput } from "./hud/HudInput.ts";
import { HudView } from "./hud/HudView.ts";

interface HudComponents {
  input: HudInput;
  view: HudView;
}

export default {
  onAwake(this: HudComponents) {
    this.input = new HudInput();
    this.view = new HudView();
  },

  onEnable(ctx) { ctx.setCanvasInputEnabled(ctx.entity, true); },
  onDisable(ctx) { ctx.setCanvasInputEnabled(ctx.entity, false); },

  onCanvasAction(this: HudComponents, ctx, action) {
    const arena = currentArena();
    if (!arena || !this.input.canvasAction(arena, action)) return;
    if (arena.phase === "playing") ctx.setCanvasFocus(ctx.entity, null);
    this.view.render(ctx, arena, this.input.confirmingLeave());
  },

  onCanvasInput(this: HudComponents, ctx, input) {
    const arena = currentArena();
    if (!arena || !this.input.canvasInput(arena, input)) return;
    ctx.consumeCanvasInput();
    this.view.render(ctx, arena, this.input.confirmingLeave());
  },

  onUpdate(this: HudComponents, ctx, dt) {
    const arena = currentArena();
    if (!arena) return;
    this.input.update(ctx, arena, dt);
    this.view.render(ctx, arena, this.input.confirmingLeave());
  },
} satisfies BehaviourModule;
