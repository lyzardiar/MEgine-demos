import { Behaviour, Button, Image, Text, component, serializeField } from "@mengine/sdk";
import type { EntityId, ScriptContext, ScriptInputSample } from "@mengine/sdk";
import { currentArena } from "./match/Arena.ts";
import { HudInput } from "./hud/HudInput.ts";
import { HudView } from "./hud/HudView.ts";

@component
export default class TpsHud extends Behaviour {
  @serializeField dock: EntityId | null = null;
  @serializeField menu: EntityId | null = null;
  @serializeField room: EntityId | null = null;
  @serializeField results: EntityId | null = null;
  @serializeField botOptions: EntityId | null = null;
  @serializeField ruleOptions: EntityId | null = null;
  @serializeField ipOptions: EntityId | null = null;
  @serializeField hostInfo: EntityId | null = null;
  @serializeField title: Text | null = null;
  @serializeField health: Text | null = null;
  @serializeField matchKills: Text | null = null;
  @serializeField matchDeaths: Text | null = null;
  @serializeField matchRule: Text | null = null;
  @serializeField matchClock: Text | null = null;
  @serializeField respawn: Text | null = null;
  @serializeField notice: Text | null = null;
  @serializeField matchLeaveLabel: Text | null = null;
  @serializeField roleHint: Text | null = null;
  @serializeField bots: Text | null = null;
  @serializeField ipValue: Text | null = null;
  @serializeField menuError: Text | null = null;
  @serializeField menuStartLabel: Text | null = null;
  @serializeField roomAddress: Text | null = null;
  @serializeField roomRule: Text | null = null;
  @serializeField roomCount: Text | null = null;
  @serializeField roomStatus: Text | null = null;
  @serializeField resultsRule: Text | null = null;
  @serializeField resultsStatus: Text | null = null;
  @serializeField healthFill: Image | null = null;
  @serializeField lessBots: Button | null = null;
  @serializeField moreBots: Button | null = null;
  @serializeField menuStart: Button | null = null;
  @serializeField roomStart: Button | null = null;
  @serializeField replay: Button | null = null;
  @serializeField legacyHud: (EntityId | null)[] = [];
  @serializeField matchPanels: (EntityId | null)[] = [];
  @serializeField crosshair: (EntityId | null)[] = [];
  @serializeField roles: (EntityId | null)[] = [];
  @serializeField rules: (EntityId | null)[] = [];
  @serializeField seatPanels: (EntityId | null)[] = [];
  @serializeField seatTexts: (EntityId | null)[] = [];
  @serializeField rankRows: (EntityId | null)[] = [];
  @serializeField rankPlaces: (EntityId | null)[] = [];
  @serializeField rankNames: (EntityId | null)[] = [];
  @serializeField rankKills: (EntityId | null)[] = [];
  @serializeField rankDeaths: (EntityId | null)[] = [];
  private readonly input = new HudInput();
  private readonly view = new HudView(this);

  onEnable(ctx: ScriptContext) { ctx.setCanvasInputEnabled(ctx.entity, true); }
  onDisable(ctx: ScriptContext) { ctx.setCanvasInputEnabled(ctx.entity, false); }

  onCanvasAction(ctx: ScriptContext, action: string) {
    const arena = currentArena();
    if (!arena || !this.input.canvasAction(arena, action)) return;
    if (arena.phase === "playing") ctx.setCanvasFocus(ctx.entity, null);
    this.view.render(ctx, arena, this.input.confirmingLeave());
  }

  onCanvasInput(ctx: ScriptContext, input: ScriptInputSample) {
    const arena = currentArena();
    if (!arena || !this.input.canvasInput(arena, input)) return;
    ctx.consumeCanvasInput();
    this.view.render(ctx, arena, this.input.confirmingLeave());
  }

  onUpdate(ctx: ScriptContext, dt: number) {
    const arena = currentArena();
    if (!arena) return;
    this.input.update(ctx, arena, dt);
    this.view.render(ctx, arena, this.input.confirmingLeave());
  }
}
