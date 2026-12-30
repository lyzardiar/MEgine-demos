import type { Button, EntityId, Image, ScriptContext, ScriptRgba, Text } from "@mengine/sdk";
import type TpsHud from "../TpsHud.ts";
import type { Role } from "../match/Rules.ts";
import type { Arena } from "../match/Arena.ts";
import type { Player } from "../player/Player.ts";
import { KILL_LIMIT, MAX_BOTS, MAX_GUESTS, PORT, ROLES, RULES } from "../match/Rules.ts";

type HudValues = {
  setActive: boolean;
  setText: string;
  setImageColor: ScriptRgba;
  setButtonInteractable: boolean;
  setImageFillAmount: number;
};
type HudWriters = { [K in keyof HudValues]: (id: EntityId, value: HudValues[K]) => void };
type HudWidgets = { setActive: never; setText: Text; setImageColor: Image; setButtonInteractable: Button; setImageFillAmount: Image };
const componentWriters: { [K in keyof HudValues]?: (widget: HudWidgets[K], value: HudValues[K]) => void } = {
  setText(widget, value) { widget.text = value; },
  setImageColor(widget, value) { widget.color = value; },
  setButtonInteractable(widget, value) { widget.interactable = value; },
  setImageFillAmount(widget, value) { widget.fillAmount = value; },
};

const ROLE_HINTS: Record<Role, string> = { solo: "单人与机器人自由交战", host: "创建局域网房间，邀请 1 至 " + MAX_GUESTS + " 位玩家", client: "输入房主的局域网 IPv4 地址" };
const START_LABELS: Record<Role, string> = { solo: "开始对局 [Enter]", host: "创建房间 [Enter]", client: "加入房间 [Enter]" };
const IDLE: ScriptRgba = [0.08, 0.13, 0.16, 1];
const SELECTED: ScriptRgba = [0.12, 0.42, 0.46, 1];
const HP: ScriptRgba = [0.24, 0.88, 0.91, 1];
const CRITICAL: ScriptRgba = [1, 0.37, 0.30, 1];
const AIMING: ScriptRgba = [0.35, 0.95, 1, 1];
const RETICLE: ScriptRgba = [1, 1, 1, 0.85];
const RANK_LOCAL: ScriptRgba = [0.08, 0.25, 0.28, 1];
const RANK_EVEN: ScriptRgba = [0.06, 0.11, 0.14, 1];
const ROOM_SIZE = MAX_GUESTS + 1;

const ruleName = (minutes: number) => minutes === 0 ? "抢先 " + KILL_LIMIT + " 杀" : minutes + " 分钟限时";
const playerName = (arena: Arena, id: number) => (arena.role === "solo" ? (id === 0 ? "玩家" : "机器人 " + id) : "玩家 " + (id + 1) + (id === 0 ? " · 房主" : "")) + (id === arena.me ? "（你）" : "");

function clock(seconds: number) {
  const whole = Math.max(0, Math.ceil(seconds));
  return Math.floor(whole / 60) + ":" + String(whole % 60).padStart(2, "0");
}

export class HudView {
  private readonly bindings: TpsHud;
  private readonly values = new Map<string, HudValues[keyof HudValues]>();
  private phase: Arena["phase"] | "" = "";

  constructor(bindings: TpsHud) { this.bindings = bindings; }

  render(ctx: ScriptContext, arena: Arena, confirmingLeave: boolean) {
    const playing = arena.phase === "playing";
    if (arena.phase !== this.phase) this.renderPhase(ctx, arena.phase);
    const me = arena.players.find(player => player.id === arena.me);
    for (const id of this.bindings.crosshair) this.write(ctx, "setActive", id, playing && me !== undefined && me.respawn <= 0);
    if (playing) this.renderMatch(ctx, arena, me, confirmingLeave);
    else if (arena.phase === "menu") this.renderMenu(ctx, arena);
    else if (arena.phase === "connecting" || arena.phase === "lobby") this.renderRoom(ctx, arena);
    else if (arena.phase === "results") this.renderResults(ctx, arena);
  }

  private write<K extends keyof HudValues>(ctx: ScriptContext, method: K, target: EntityId | HudWidgets[K] | null | undefined, value: HudValues[K]) {
    if (!target) return;
    const widget = "gameObject" in target ? target : null;
    const id = "gameObject" in target ? target.gameObject.entity : target;
    const key = method + ":" + id.hi + ":" + id.lo;
    if (this.values.get(key) === value) return;
    if (widget) {
      if (!widget.gameObject.getComponent(widget.constructor as typeof Text)) return;
      componentWriters[method]?.(widget, value);
    } else {
      if (!ctx.getNodeInfo(id)) return;
      const writers: HudWriters = ctx;
      writers[method](id, value);
    }
    this.values.set(key, value);
  }

  private renderPhase(ctx: ScriptContext, phase: Arena["phase"]) {
    const b = this.bindings;
    this.phase = phase;
    ctx.setCanvasFocus(ctx.entity, null);
    for (const id of b.legacyHud) this.write(ctx, "setActive", id, false);
    this.write(ctx, "setActive", b.dock, phase !== "playing");
    this.write(ctx, "setActive", b.menu, phase === "menu");
    this.write(ctx, "setActive", b.room, phase === "connecting" || phase === "lobby");
    this.write(ctx, "setActive", b.results, phase === "results");
    for (const panel of b.matchPanels) this.write(ctx, "setActive", panel, phase === "playing");
  }

  private renderMatch(ctx: ScriptContext, arena: Arena, me: Player | undefined, confirmingLeave: boolean) {
    const b = this.bindings;
    const hp = Math.max(0, Math.min(100, Math.round(me?.hp ?? 0)));
    const leader = arena.minutes === 0 ? Math.max(0, ...arena.players.map(player => player.kills)) : 0;
    this.write(ctx, "setText", b.health, "生命值  " + hp);
    this.write(ctx, "setText", b.matchKills, "击杀  " + (me?.kills ?? 0));
    this.write(ctx, "setText", b.matchDeaths, "死亡  " + (me?.deaths ?? 0));
    this.write(ctx, "setText", b.matchRule, arena.minutes > 0 ? ruleName(arena.minutes) : "首位达到 " + KILL_LIMIT + " 杀胜出");
    this.write(ctx, "setText", b.matchClock, arena.minutes > 0 ? clock(arena.remaining) : leader + " / " + KILL_LIMIT);
    this.write(ctx, "setText", b.respawn, me && me.respawn > 0 ? Math.ceil(me.respawn) + " 秒后重生" : "");
    this.write(ctx, "setText", b.notice, arena.notice || "");
    this.write(ctx, "setText", b.matchLeaveLabel, confirmingLeave ? "确认退出 [Esc]" : "退出 [Esc]");
    this.write(ctx, "setImageFillAmount", b.healthFill, hp / 100);
    this.write(ctx, "setImageColor", b.healthFill, hp <= 25 ? CRITICAL : HP);
    const color = arena.hitMarker > 0 ? CRITICAL : arena.aiming ? AIMING : RETICLE;
    for (const id of b.crosshair) this.write(ctx, "setImageColor", id, color);
  }

  private renderMenu(ctx: ScriptContext, arena: Arena) {
    const b = this.bindings;
    this.write(ctx, "setText", b.title, "反应堆竞技场");
    this.write(ctx, "setText", b.roleHint, ROLE_HINTS[arena.role]);
    for (const [i, role] of ROLES.entries()) this.write(ctx, "setImageColor", b.roles[i], arena.role === role ? SELECTED : IDLE);
    this.write(ctx, "setActive", b.botOptions, arena.role === "solo");
    this.write(ctx, "setActive", b.ruleOptions, arena.role !== "client");
    this.write(ctx, "setActive", b.ipOptions, arena.role === "client");
    this.write(ctx, "setActive", b.hostInfo, arena.role === "host");
    this.write(ctx, "setText", b.bots, String(arena.bots));
    this.write(ctx, "setButtonInteractable", b.lessBots, arena.bots > 1);
    this.write(ctx, "setButtonInteractable", b.moreBots, arena.bots < MAX_BOTS);
    for (const [i, rule] of RULES.entries()) this.write(ctx, "setImageColor", b.rules[i], arena.minutes === rule ? SELECTED : IDLE);
    this.write(ctx, "setText", b.ipValue, arena.ip || "输入 IP 地址");
    this.write(ctx, "setText", b.menuError, arena.error || "");
    this.write(ctx, "setText", b.menuStartLabel, START_LABELS[arena.role]);
    this.write(ctx, "setButtonInteractable", b.menuStart, arena.canStart);
  }

  private renderRoom(ctx: ScriptContext, arena: Arena) {
    const b = this.bindings;
    const connecting = arena.phase === "connecting";
    const host = arena.role === "host";
    const count = arena.players.length;
    this.write(ctx, "setText", b.title, connecting ? "连接房间" : "对战房间");
    this.write(ctx, "setText", b.roomAddress, (host ? arena.address : arena.ip) + ":" + PORT);
    this.write(ctx, "setText", b.roomRule, connecting ? "正在连接房主…" : ruleName(arena.minutes));
    this.write(ctx, "setText", b.roomCount, connecting ? "" : "参赛玩家  " + count + " / " + ROOM_SIZE);
    for (let i = 0; i < ROOM_SIZE; i++) {
      const player = arena.players[i];
      this.write(ctx, "setActive", b.seatPanels[i], !connecting);
      this.write(ctx, "setActive", b.seatTexts[i], !connecting);
      this.write(ctx, "setText", b.seatTexts[i], player ? playerName(arena, player.id) : "— 空位 —");
    }
    this.write(ctx, "setText", b.roomStatus, arena.error || (connecting ? "等待房主响应" : !host ? "等待房主开始" : count < 2 ? "至少 2 人可开始" : "已就绪，可以开始"));
    this.write(ctx, "setActive", b.roomStart?.gameObject.entity, host && !connecting);
    this.write(ctx, "setButtonInteractable", b.roomStart, arena.canStart);
  }

  private renderResults(ctx: ScriptContext, arena: Arena) {
    const b = this.bindings;
    const ranked = (arena.standings || arena.players).slice().sort((left, right) => right.kills - left.kills || left.id - right.id);
    this.write(ctx, "setText", b.title, "对局结算");
    this.write(ctx, "setText", b.resultsRule, ruleName(arena.minutes) + "  ·  " + ranked.length + " 位参赛者");
    let place = 0;
    for (let i = 0; i <= MAX_BOTS; i++) {
      const row = b.rankRows[i];
      const player = ranked[i];
      this.write(ctx, "setActive", row, player !== undefined);
      if (!player) continue;
      if (i === 0 || player.kills !== ranked[i - 1]?.kills) place = i + 1;
      this.write(ctx, "setText", b.rankPlaces[i], String(place));
      this.write(ctx, "setText", b.rankNames[i], playerName(arena, player.id));
      this.write(ctx, "setText", b.rankKills[i], String(player.kills));
      this.write(ctx, "setText", b.rankDeaths[i], String(player.deaths));
      this.write(ctx, "setImageColor", row, player.id === arena.me ? RANK_LOCAL : i % 2 === 0 ? RANK_EVEN : IDLE);
    }
    const ready = arena.canStart;
    this.write(ctx, "setActive", b.replay?.gameObject.entity, arena.role !== "client");
    this.write(ctx, "setButtonInteractable", b.replay, ready);
    this.write(ctx, "setText", b.resultsStatus, arena.error || (arena.role === "client" ? "等待房主开始下一局" : arena.role === "host" && !ready ? "至少 2 人可再次开局" : ""));
  }
}
