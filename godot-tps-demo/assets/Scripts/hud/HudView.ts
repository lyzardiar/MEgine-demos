import type { EntityId, ScriptContext, ScriptRgba } from "../../../scripts/sdk/mengine.d.ts";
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

const ROLE_HINTS: Record<Role, string> = { solo: "单人与机器人自由交战", host: "创建局域网房间，邀请 1 至 " + MAX_GUESTS + " 位玩家", client: "输入房主的局域网 IPv4 地址" };
const START_LABELS: Record<Role, string> = { solo: "开始对局 [Enter]", host: "创建房间 [Enter]", client: "加入房间 [Enter]" };
const OLD_HUD = ["HudStatusText", "HudHpBg", "HudHpFill", "HudControlsText"];
const MATCH_PANELS = ["TpsMatch", "TpsMatchRound", "TpsMatchNotices", "TpsMatchFooter", "TpsMatchExit"];
const CROSSHAIR = ["Crosshair_Dot", "Crosshair_H", "Crosshair_V"];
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
  private readonly ids = new Map<string, EntityId | null>();
  private readonly values = new Map<string, HudValues[keyof HudValues]>();
  private phase: Arena["phase"] | "" = "";

  render(ctx: ScriptContext, arena: Arena, confirmingLeave: boolean) {
    const playing = arena.phase === "playing";
    if (arena.phase !== this.phase) this.renderPhase(ctx, arena.phase);
    const me = arena.players.find(player => player.id === arena.me);
    for (const id of CROSSHAIR) this.write(ctx, "setActive", id, playing && me !== undefined && me.respawn <= 0);
    if (playing) this.renderMatch(ctx, arena, me, confirmingLeave);
    else if (arena.phase === "menu") this.renderMenu(ctx, arena);
    else if (arena.phase === "connecting" || arena.phase === "lobby") this.renderRoom(ctx, arena);
    else if (arena.phase === "results") this.renderResults(ctx, arena);
  }

  private write<K extends keyof HudValues>(ctx: ScriptContext, method: K, name: string, value: HudValues[K]) {
    const key = method + name;
    if (this.values.get(key) === value) return;
    if (!this.ids.has(name)) this.ids.set(name, ctx.findEntityByName(name));
    const id = this.ids.get(name);
    if (id === null || id === undefined) return;
    const writers: HudWriters = ctx;
    writers[method](id, value);
    this.values.set(key, value);
  }

  private renderPhase(ctx: ScriptContext, phase: Arena["phase"]) {
    this.phase = phase;
    ctx.setCanvasFocus(ctx.entity, null);
    for (const id of OLD_HUD) this.write(ctx, "setActive", id, false);
    this.write(ctx, "setActive", "TpsDock", phase !== "playing");
    this.write(ctx, "setActive", "TpsMenu", phase === "menu");
    this.write(ctx, "setActive", "TpsRoom", phase === "connecting" || phase === "lobby");
    this.write(ctx, "setActive", "TpsResults", phase === "results");
    for (const panel of MATCH_PANELS) this.write(ctx, "setActive", panel, phase === "playing");
  }

  private renderMatch(ctx: ScriptContext, arena: Arena, me: Player | undefined, confirmingLeave: boolean) {
    const hp = Math.max(0, Math.min(100, Math.round(me?.hp ?? 0)));
    const leader = arena.minutes === 0 ? Math.max(0, ...arena.players.map(player => player.kills)) : 0;
    this.write(ctx, "setText", "TpsHealth", "生命值  " + hp);
    this.write(ctx, "setText", "TpsMatchKills", "击杀  " + (me?.kills ?? 0));
    this.write(ctx, "setText", "TpsMatchDeaths", "死亡  " + (me?.deaths ?? 0));
    this.write(ctx, "setText", "TpsMatchRule", arena.minutes > 0 ? ruleName(arena.minutes) : "首位达到 " + KILL_LIMIT + " 杀胜出");
    this.write(ctx, "setText", "TpsMatchClock", arena.minutes > 0 ? clock(arena.remaining) : leader + " / " + KILL_LIMIT);
    this.write(ctx, "setText", "TpsRespawn", me && me.respawn > 0 ? Math.ceil(me.respawn) + " 秒后重生" : "");
    this.write(ctx, "setText", "TpsNotice", arena.notice || "");
    this.write(ctx, "setText", "TpsMatchLeaveLabel", confirmingLeave ? "确认退出 [Esc]" : "退出 [Esc]");
    this.write(ctx, "setImageFillAmount", "TpsHealthFill", hp / 100);
    this.write(ctx, "setImageColor", "TpsHealthFill", hp <= 25 ? CRITICAL : HP);
    const color = arena.hitMarker > 0 ? CRITICAL : arena.aiming ? AIMING : RETICLE;
    for (const id of CROSSHAIR) this.write(ctx, "setImageColor", id, color);
  }

  private renderMenu(ctx: ScriptContext, arena: Arena) {
    this.write(ctx, "setText", "TpsTitle", "反应堆竞技场");
    this.write(ctx, "setText", "TpsRoleHint", ROLE_HINTS[arena.role]);
    for (const role of ROLES) this.write(ctx, "setImageColor", "TpsRole" + role, arena.role === role ? SELECTED : IDLE);
    this.write(ctx, "setActive", "TpsBotOptions", arena.role === "solo");
    this.write(ctx, "setActive", "TpsRuleOptions", arena.role !== "client");
    this.write(ctx, "setActive", "TpsIpOptions", arena.role === "client");
    this.write(ctx, "setActive", "TpsHostInfo", arena.role === "host");
    this.write(ctx, "setText", "TpsBots", String(arena.bots));
    this.write(ctx, "setButtonInteractable", "TpsLessBots", arena.bots > 1);
    this.write(ctx, "setButtonInteractable", "TpsMoreBots", arena.bots < MAX_BOTS);
    for (const rule of RULES) this.write(ctx, "setImageColor", "TpsRule" + rule, arena.minutes === rule ? SELECTED : IDLE);
    this.write(ctx, "setText", "TpsIpValue", arena.ip || "输入 IP 地址");
    this.write(ctx, "setText", "TpsMenuError", arena.error || "");
    this.write(ctx, "setText", "TpsMenuStartLabel", START_LABELS[arena.role]);
    this.write(ctx, "setButtonInteractable", "TpsMenuStart", arena.canStart);
  }

  private renderRoom(ctx: ScriptContext, arena: Arena) {
    const connecting = arena.phase === "connecting";
    const host = arena.role === "host";
    const count = arena.players.length;
    this.write(ctx, "setText", "TpsTitle", connecting ? "连接房间" : "对战房间");
    this.write(ctx, "setText", "TpsRoomAddress", (host ? arena.address : arena.ip) + ":" + PORT);
    this.write(ctx, "setText", "TpsRoomRule", connecting ? "正在连接房主…" : ruleName(arena.minutes));
    this.write(ctx, "setText", "TpsRoomCount", connecting ? "" : "参赛玩家  " + count + " / " + ROOM_SIZE);
    for (let i = 0; i < ROOM_SIZE; i++) {
      const player = arena.players[i];
      this.write(ctx, "setActive", "TpsSeatBase" + i, !connecting);
      this.write(ctx, "setActive", "TpsSeat" + i, !connecting);
      this.write(ctx, "setText", "TpsSeat" + i, player ? playerName(arena, player.id) : "— 空位 —");
    }
    this.write(ctx, "setText", "TpsRoomStatus", arena.error || (connecting ? "等待房主响应" : !host ? "等待房主开始" : count < 2 ? "至少 2 人可开始" : "已就绪，可以开始"));
    this.write(ctx, "setActive", "TpsRoomStart", host && !connecting);
    this.write(ctx, "setButtonInteractable", "TpsRoomStart", arena.canStart);
  }

  private renderResults(ctx: ScriptContext, arena: Arena) {
    const ranked = (arena.standings || arena.players).slice().sort((left, right) => right.kills - left.kills || left.id - right.id);
    this.write(ctx, "setText", "TpsTitle", "对局结算");
    this.write(ctx, "setText", "TpsResultsRule", ruleName(arena.minutes) + "  ·  " + ranked.length + " 位参赛者");
    let place = 0;
    for (let i = 0; i <= MAX_BOTS; i++) {
      const row = "TpsRank" + i;
      const player = ranked[i];
      this.write(ctx, "setActive", row, player !== undefined);
      if (!player) continue;
      if (i === 0 || player.kills !== ranked[i - 1]?.kills) place = i + 1;
      this.write(ctx, "setText", row + "Place", String(place));
      this.write(ctx, "setText", row + "Name", playerName(arena, player.id));
      this.write(ctx, "setText", row + "Kills", String(player.kills));
      this.write(ctx, "setText", row + "Deaths", String(player.deaths));
      this.write(ctx, "setImageColor", row, player.id === arena.me ? RANK_LOCAL : i % 2 === 0 ? RANK_EVEN : IDLE);
    }
    const ready = arena.canStart;
    this.write(ctx, "setActive", "TpsReplay", arena.role !== "client");
    this.write(ctx, "setButtonInteractable", "TpsReplay", ready);
    this.write(ctx, "setText", "TpsResultsStatus", arena.error || (arena.role === "client" ? "等待房主开始下一局" : arena.role === "host" && !ready ? "至少 2 人可再次开局" : ""));
  }
}
