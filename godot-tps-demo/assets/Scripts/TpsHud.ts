import type { BehaviourModule, EntityId, ScriptContext, ScriptInputSample, ScriptRgba } from "../../scripts/sdk/mengine.d.ts";
import type { Arena, Role } from "./TpsArena.ts";

type HudValues = {
  setActive: boolean;
  setText: string;
  setImageColor: ScriptRgba;
  setButtonInteractable: boolean;
  setImageFillAmount: number;
};
type HudWriters = { [K in keyof HudValues]: (id: EntityId, value: HudValues[K]) => void };
interface HudState {
  ids: Map<string, EntityId | null>;
  values: Map<string, HudValues[keyof HudValues]>;
  phase: Arena["phase"] | "";
  handled: boolean;
  leaveTime: number;
  write<K extends keyof HudValues>(ctx: ScriptContext, method: K, name: string, value: HudValues[K]): void;
  performAction(st: Arena, action: string): boolean;
  keyboard(st: Arena, input: ScriptInputSample): boolean;
  render(ctx: ScriptContext, st: Arena): void;
}

const ROLES: Role[] = ["solo", "host", "client"];
const RULES = [0, 1, 3, 5, 10];
const ROLE_HINTS: Record<Role, string> = { solo: "单人与机器人自由交战", host: "创建局域网房间，邀请 1 至 3 位玩家", client: "输入房主的局域网 IPv4 地址" };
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
const RANK_ODD: ScriptRgba = [0.08, 0.13, 0.16, 1];

const ruleName = (minutes: number) => minutes === 0 ? "抢先 40 杀" : minutes + " 分钟限时";
const playerName = (st: Arena, id: number) => (st.role === "solo" ? (id === 0 ? "玩家" : "机器人 " + id) : "玩家 " + (id + 1) + (id === 0 ? " · 房主" : "")) + (id === st.me ? "（你）" : "");
const validAddress = (ip: string) => /^(?:\d{1,3}\.){3}\d{1,3}$/.test(ip) && ip.split(".").every(part => Number(part) <= 255);

function canStart(st: Arena) {
  if (st.phase === "menu") return st.role !== "client" || validAddress(st.ip);
  if (st.phase === "lobby") return st.role === "host" && st.players.length >= 2;
  return st.phase === "results" && st.role !== "client" && (st.role === "solo" || st.players.length >= 2);
}

function clock(seconds: number) {
  const whole = Math.max(0, Math.ceil(seconds));
  return Math.floor(whole / 60) + ":" + String(whole % 60).padStart(2, "0");
}

export default {
  onAwake(this: HudState) {
    this.ids = new Map();
    this.values = new Map();
    this.phase = "";
    this.handled = false;
    this.leaveTime = 0;
  },

  onEnable(ctx) { ctx.setCanvasInputEnabled(ctx.entity, true); },
  onDisable(ctx) { ctx.setCanvasInputEnabled(ctx.entity, false); },

  write<K extends keyof HudValues>(this: HudState, ctx: ScriptContext, method: K, name: string, value: HudValues[K]) {
    const key = method + name;
    if (this.values.get(key) === value) return;
    if (!this.ids.has(name)) this.ids.set(name, ctx.findEntityByName(name));
    const id = this.ids.get(name);
    if (id === null || id === undefined) return;
    const writers: HudWriters = ctx;
    writers[method](id, value);
    this.values.set(key, value);
  },

  performAction(this: HudState, st: Arena, action: string) {
    if (st.command) return false;
    if (action === "start") {
      if (canStart(st)) {
        if (st.phase === "menu" && st.role === "client") st.ip = st.ip.split(".").map(Number).join(".");
        st.command = "start";
      }
      else if (st.phase === "menu" && st.role === "client") st.error = "请输入有效的 IPv4 地址";
      return true;
    }
    if (action === "leave" && st.phase !== "menu") {
      if (st.phase !== "playing" || this.leaveTime > 0) st.command = "leave";
      else { this.leaveTime = 2; st.unlock = true; }
      return true;
    }
    if (st.phase !== "menu") return false;
    const role = ROLES.find(role => role === action);
    if (role) st.role = role;
    else if (st.role === "solo" && action === "lessBots") st.bots = Math.max(1, st.bots - 1);
    else if (st.role === "solo" && action === "moreBots") st.bots = Math.min(8, st.bots + 1);
    else if (st.role === "client" && action === "clearIp") st.ip = "";
    else if (st.role === "client" && /^ip[0-9.]?$/.test(action)) {
      st.ip = action.length === 2 ? st.ip.slice(0, -1) : (st.ip + action[2]).slice(0, 15);
    } else if (st.role !== "client" && action.startsWith("rule") && RULES.includes(Number(action.slice(4)))) {
      st.minutes = Number(action.slice(4));
    } else return false;
    st.error = "";
    return true;
  },

  keyboard(this: HudState, st: Arena, input: ScriptInputSample) {
    const key = (name: string) => input.keysPressed.includes(name) || input.keysPressed.includes("Key" + name);
    if (key("Escape")) {
      if (st.phase !== "menu") return this.performAction(st, "leave");
      if (st.role !== "solo") return this.performAction(st, "solo");
      return false;
    }
    if (st.phase === "playing" || !input.keysPressed.length) return false;
    if (key("Enter") || key("NumpadEnter")) return this.performAction(st, "start");
    if (st.phase !== "menu") return false;
    const roleShortcut = ROLES.find((_, i) => key("F" + (i + 6)));
    if (roleShortcut) return this.performAction(st, roleShortcut);
    if (st.role === "client") {
      const ctrl = input.keysDown.some(name => name === "ControlLeft" || name === "ControlRight" || name === "LCtrl" || name === "RCtrl");
      if ((ctrl && key("A")) || key("Delete")) return this.performAction(st, "clearIp");
      if (key("Backspace")) return this.performAction(st, "ip");
      if (key("Period") || key("NumpadDecimal") || key("Space")) return this.performAction(st, "ip.");
      for (const pressed of input.keysPressed) {
        const digit = /^(?:Digit|Numpad)?([0-9])$/.exec(pressed);
        if (digit) return this.performAction(st, "ip" + digit[1]);
      }
      return false;
    }
    const role = ROLES.find((_, i) => key("Digit" + (i + 1)) || key(String(i + 1)));
    if (role) return this.performAction(st, role);
    const rule = RULES.find((_, i) => key("F" + (i + 1)));
    if (rule !== undefined) return this.performAction(st, "rule" + rule);
    if (key("R")) return this.performAction(st, "rule" + RULES[(RULES.indexOf(st.minutes) + 1) % RULES.length]);
    if (st.role === "solo" && (key("ArrowLeft") || key("Q"))) return this.performAction(st, "lessBots");
    if (st.role === "solo" && (key("ArrowRight") || key("E"))) return this.performAction(st, "moreBots");
    return false;
  },

  onCanvasAction(this: HudState, ctx, action) {
    const st = globalThis.__tpsState;
    if (!st || this.handled || !this.performAction(st, action)) return;
    this.handled = true;
    if (st.phase === "playing") ctx.setCanvasFocus(ctx.entity, null);
    this.render(ctx, st);
  },

  onCanvasInput(this: HudState, ctx, input) {
    const st = globalThis.__tpsState;
    if (!st || this.handled || !this.keyboard(st, input)) return;
    this.handled = true;
    ctx.consumeCanvasInput();
    this.render(ctx, st);
  },

  onUpdate(this: HudState, ctx, dt) {
    const st = globalThis.__tpsState;
    if (!st) return;
    this.leaveTime = st.phase === "playing" ? Math.max(0, this.leaveTime - dt) : 0;
    st.unlock = this.leaveTime > 0;
    if (!this.handled) this.keyboard(st, ctx.getInput());
    this.handled = false;
    this.render(ctx, st);
  },

  render(this: HudState, ctx: ScriptContext, st: Arena) {
    const active = (name: string, value: boolean) => this.write(ctx, "setActive", name, value);
    const text = (name: string, value: string) => this.write(ctx, "setText", name, value);
    const tint = (name: string, color: ScriptRgba) => this.write(ctx, "setImageColor", name, color);
    const enable = (name: string, value: boolean) => this.write(ctx, "setButtonInteractable", name, value);
    const playing = st.phase === "playing";
    const room = st.phase === "connecting" || st.phase === "lobby";

    if (st.phase !== this.phase) {
      this.phase = st.phase;
      ctx.setCanvasFocus(ctx.entity, null);
      for (const id of OLD_HUD) active(id, false);
      active("TpsDock", !playing);
      active("TpsMenu", st.phase === "menu");
      active("TpsRoom", room);
      active("TpsResults", st.phase === "results");
      for (const panel of MATCH_PANELS) active(panel, playing);
    }

    const me = st.players.find(player => player.id === st.me);
    for (const id of CROSSHAIR) active(id, playing && me !== undefined && me.respawn <= 0);
    if (playing) {
      const hp = Math.max(0, Math.min(100, Math.round(me?.hp ?? 0)));
      const leader = st.minutes === 0 ? Math.max(0, ...st.players.map(player => player.kills)) : 0;
      text("TpsHealth", "生命值  " + hp);
      text("TpsMatchKills", "击杀  " + (me?.kills ?? 0));
      text("TpsMatchDeaths", "死亡  " + (me?.deaths ?? 0));
      text("TpsMatchRule", st.minutes > 0 ? ruleName(st.minutes) : "首位达到 40 杀胜出");
      text("TpsMatchClock", st.minutes > 0 ? clock(st.remaining) : leader + " / 40");
      text("TpsRespawn", me && me.respawn > 0 ? Math.ceil(me.respawn) + " 秒后重生" : "");
      text("TpsNotice", st.notice || "");
      text("TpsMatchLeaveLabel", this.leaveTime > 0 ? "确认退出 [Esc]" : "退出 [Esc]");
      this.write(ctx, "setImageFillAmount", "TpsHealthFill", hp / 100);
      tint("TpsHealthFill", hp <= 25 ? CRITICAL : HP);
      const color = st.hitMarker > 0 ? CRITICAL : st.aiming ? AIMING : RETICLE;
      for (const id of CROSSHAIR) tint(id, color);
      return;
    }

    if (st.phase === "menu") {
      text("TpsTitle", "反应堆竞技场");
      text("TpsRoleHint", ROLE_HINTS[st.role]);
      for (const role of ROLES) tint("TpsRole" + role, st.role === role ? SELECTED : IDLE);
      active("TpsBotOptions", st.role === "solo");
      active("TpsRuleOptions", st.role !== "client");
      active("TpsIpOptions", st.role === "client");
      active("TpsHostInfo", st.role === "host");
      text("TpsBots", String(st.bots));
      enable("TpsLessBots", st.bots > 1);
      enable("TpsMoreBots", st.bots < 8);
      for (const rule of RULES) tint("TpsRule" + rule, st.minutes === rule ? SELECTED : IDLE);
      text("TpsIpValue", st.ip || "输入 IP 地址");
      text("TpsMenuError", st.error || "");
      text("TpsMenuStartLabel", START_LABELS[st.role]);
      enable("TpsMenuStart", canStart(st));
      return;
    }

    if (room) {
      const connecting = st.phase === "connecting";
      const host = st.role === "host";
      const count = st.players.length;
      text("TpsTitle", connecting ? "连接房间" : "对战房间");
      text("TpsRoomAddress", (host ? st.address : st.ip) + ":39841");
      text("TpsRoomRule", connecting ? "正在连接房主…" : ruleName(st.minutes));
      text("TpsRoomCount", connecting ? "" : "参赛玩家  " + count + " / 4");
      for (let i = 0; i < 4; i++) {
        const player = st.players[i];
        active("TpsSeatBase" + i, !connecting);
        active("TpsSeat" + i, !connecting);
        text("TpsSeat" + i, player ? playerName(st, player.id) : "— 空位 —");
      }
      text("TpsRoomStatus", st.error || (connecting ? "等待房主响应" : !host ? "等待房主开始" : count < 2 ? "至少 2 人可开始" : "已就绪，可以开始"));
      active("TpsRoomStart", host && !connecting);
      enable("TpsRoomStart", canStart(st));
      return;
    }

    if (st.phase === "results") {
      const ranked = (st.standings || st.players).slice().sort((left, right) => right.kills - left.kills || left.id - right.id);
      text("TpsTitle", "对局结算");
      text("TpsResultsRule", ruleName(st.minutes) + "  ·  " + ranked.length + " 位参赛者");
      let place = 0;
      for (let i = 0; i < 9; i++) {
        const row = "TpsRank" + i;
        const player = ranked[i];
        active(row, player !== undefined);
        if (!player) continue;
        if (i === 0 || player.kills !== ranked[i - 1]?.kills) place = i + 1;
        text(row + "Place", String(place));
        text(row + "Name", playerName(st, player.id));
        text(row + "Kills", String(player.kills));
        text(row + "Deaths", String(player.deaths));
        tint(row, player.id === st.me ? RANK_LOCAL : i % 2 === 0 ? RANK_EVEN : RANK_ODD);
      }
      active("TpsReplay", st.role !== "client");
      enable("TpsReplay", canStart(st));
      text("TpsResultsStatus", st.error || (st.role === "client" ? "等待房主开始下一局" : st.role === "host" && !canStart(st) ? "至少 2 人可再次开局" : ""));
    }
  },
} satisfies BehaviourModule & Pick<HudState, "write" | "performAction" | "keyboard" | "render">;
