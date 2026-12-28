import type { ScriptLanEvent, ScriptVec3 } from "../../scripts/sdk/mengine.d.ts";

export type Role = "solo" | "host" | "client";
export interface Controls { flags: number; lookX: number; lookY: number; }
interface Score { id: number; kills: number; deaths: number; }
interface BotState {
  scan: number;
  delay: number;
  time: number;
  aim: number;
  target: Player | null;
  blocked?: boolean;
}
export interface Player extends Score, Controls {
  pos: ScriptVec3;
  yaw: number;
  pitch: number;
  hp: number;
  motion: number;
  aim: boolean;
  blend: number;
  shield: number;
  respawn: number;
  shots: number;
  hits: number;
  target: ScriptVec3;
  impact: boolean;
  velY: number;
  grounded: boolean;
  cooldown: number;
  idle: number;
  tapped: number;
  ai: BotState | null;
}
export interface Arena {
  phase: "menu" | "connecting" | "lobby" | "playing" | "results";
  role: Role;
  command: "" | "start" | "restart" | "leave";
  bots: number;
  minutes: number;
  remaining: number;
  ip: string;
  address: string;
  error: string;
  notice: string;
  noticeTime: number;
  players: Player[];
  standings: Score[] | null;
  me: number;
  hitMarker: number;
  aiming: boolean;
  unlock: boolean;
  round: number;
  sendIn: number;
  silent: number;
  lastFlags?: number;
}

// The host advances every player. Only input and look deltas travel upstream.
const pads = [
  [133, 103, Math.PI], [133, 133, 0], [109, 102, -2.36], [155, 134, 0.79],
  [113, 132, 2.36], [154, 103, -0.79], [106, 117, -Math.PI / 2], [158, 117, Math.PI / 2], [126, 128, Math.PI],
];
const port = 39841, maxGuests = 3;
const limits = [0, 1, 3, 5, 10];
const interval = 1 / 30;
const radians = Math.PI * 2;

export function menu(): Arena {
  return {
    phase: "menu", role: "solo", bots: 4, minutes: 0, remaining: 0, ip: "127.0.0.1", address: "",
    error: "", players: [], me: 0, hitMarker: 0, aiming: false, notice: "", command: "",
    round: 0, sendIn: 0, silent: 0, noticeTime: 0, standings: null, unlock: false,
  };
}

function announce(st: Arena, text: string) {
  st.notice = text;
  st.noticeTime = 2;
}

function spawn(index: number, first: boolean) {
  const [x, z, yaw] = pads[index];
  const pos: ScriptVec3 = [x, -1.2, z];
  return {
    pos, yaw: yaw + (index < 2 ? 0.024 : 0), pitch: -0.027, hp: 100, shield: first ? 0 : 1.25,
    velY: 0, respawn: 0, cooldown: 0, motion: 0, flags: 0, lookX: 0, lookY: 0, tapped: 0,
    ai: null, grounded: true, aim: false, impact: false, blend: 0,
  };
}

function player(id: number): Player {
  return { id, kills: 0, deaths: 0, shots: 0, hits: 0, idle: 0, target: [0, 0, 0], ...spawn(id, true) };
}

function finish(st: Arena) {
  st.phase = "results";
  st.standings = st.players.map(({ id, kills, deaths }) => ({ id, kills, deaths }));
  st.sendIn = 0;
  st.notice = "";
}

export function damage(st: Arena, attacker: Player | null, victim: Player, amount: number) {
  if (st.phase !== "playing" || victim.hp <= 0 || victim.shield > 0) return false;
  victim.hp = Math.max(0, victim.hp - amount);
  if (attacker && attacker !== victim) attacker.hits++;
  if (victim.hp === 0) {
    victim.deaths++;
    victim.respawn = 2.5;
    victim.flags = 0;
    if (attacker && attacker !== victim) {
      attacker.kills++;
      if (st.minutes === 0 && attacker.kills >= 40) finish(st);
    }
    st.sendIn = 0;
  }
  return true;
}

function respawn(st: Arena, actor: Player) {
  // Prefer the pad farthest from the closest living opponent.
  let best = 0, clearance = -1;
  for (let i = 0; i < pads.length; i++) {
    const [x, z] = pads[i];
    let near = Infinity;
    for (const other of st.players) {
      if (other.hp > 0) near = Math.min(near, (x - other.pos[0]) ** 2 + (z - other.pos[2]) ** 2);
    }
    if (near > clearance) { best = i; clearance = near; }
  }
  Object.assign(actor, spawn(best, false));
}

function leave(st: Arena, error = "") {
  if (st.role !== "solo" && globalThis.MELan) globalThis.MELan.close();
  Object.assign(st, { phase: "menu", players: [], error, notice: "", me: 0, remaining: 0, silent: 0, sendIn: 0, hitMarker: 0 });
}

function start(st: Arena) {
  st.error = "";
  if (st.phase === "menu" && st.role !== "solo") {
    if (!globalThis.MELan) return leave(st, "请用支持联机的 Windows 版本");
    if (st.role === "client") {
      if (globalThis.MELan.join(st.ip, port)) return leave(st, "请输入有效的局域网 IPv4 地址");
      st.phase = "connecting";
      st.silent = 0;
    } else {
      if (globalThis.MELan.host(port, maxGuests)) return leave(st, "建房失败，请检查端口 39841 是否被占用");
      st.phase = "lobby";
      st.address = globalThis.MELan.address();
      st.players = [player(0)];
    }
    return;
  }
  if (st.role === "client" || !["menu", "lobby", "results"].includes(st.phase)) return;
  if (st.role === "host" && st.players.length < 2) {
    st.error = "至少需要两名玩家";
    return;
  }
  st.players = st.role === "solo" ? Array.from({ length: st.bots + 1 }, (_, id) => player(id)) : st.players.map(p => player(p.id));
  st.phase = "playing";
  st.standings = null;
  st.round++;
  st.remaining = st.minutes * 60;
  st.hitMarker = st.sendIn = 0;
  st.notice = "";
}

function pack(st: Arena, peer: number) {
  const rows = st.players.map(p => [p.id, ...p.pos, p.yaw, p.pitch, p.motion, +p.aim, p.hp, p.kills, p.deaths, p.respawn, p.shield, p.shots, p.hits, ...p.target, p.blend, +p.impact]);
  return JSON.stringify([1, peer, st.phase, st.round, st.minutes, st.remaining, rows, st.phase === "results" ? st.standings : null]);
}

function acceptSnapshot(st: Arena, packet: unknown[]) {
  const [version, me, phase, round, minutes, remaining, rows, standings] = packet;
  if (typeof me !== "number" || typeof phase !== "string" || typeof round !== "number" || typeof minutes !== "number" || typeof remaining !== "number") return false;
  if (version !== 1 || ![1, 2, 3].includes(me) || !["lobby", "playing", "results"].includes(phase)
      || !Number.isSafeInteger(round) || round < 0 || !limits.includes(minutes) || !(remaining >= 0 && remaining <= minutes * 60)
      || !Number.isFinite(remaining) || !Array.isArray(rows) || rows.length < 2 || rows.length > 4) return false;
  const players: Player[] = [];
  for (const r of rows) {
    if (!Array.isArray(r) || r.length !== 20 || !r.every(v => Number.isFinite(v) && Math.abs(v) < 1e6)) return false;
    const [id, x, y, z, yaw, pitch, motion, aim, hp, kills, deaths, respawn, shield, shots, hits, tx, ty, tz, blend, impact] = r;
    if (![0, 1, 2, 3].includes(id) || players.some(p => p.id === id) || !Number.isInteger(motion) || motion < 0 || motion > 10
        || blend < 0 || blend > 1 || ![0, 1].includes(impact) || ![0, 1].includes(aim) || hp < 0 || hp > 100 || ![kills, deaths, shots, hits].every(v => Number.isInteger(v) && v >= 0)) return false;
    players.push({ id, pos: [x, y, z], yaw, pitch, motion, aim: aim === 1, hp, kills, deaths, respawn, shield, shots, hits, target: [tx, ty, tz], blend, impact: impact === 1,
      flags: 0, lookX: 0, lookY: 0, velY: 0, grounded: false, cooldown: 0, idle: 0, tapped: 0, ai: null });
  }
  if (!players.some(p => p.id === me) || !players.some(p => p.id === 0)) return false;
  if (phase === "results" && (!Array.isArray(standings) || standings.length < 2 || standings.length > 4
      || standings.some(r => !r || ![0, 1, 2, 3].includes(r.id) || ![r.kills, r.deaths].every(n => Number.isSafeInteger(n) && n >= 0))
      || new Set(standings.map(r => r.id)).size !== standings.length)) return false;
  Object.assign(st, { me, phase, round, minutes, remaining, players, standings: phase === "results" ? standings : null, silent: 0 });
  return true;
}

function receive(st: Arena, dt: number) {
  if (!globalThis.MELan) return leave(st, "请用支持联机的 Windows 版本");
  if (st.role === "client") st.silent += dt;
  const events: ScriptLanEvent[] = JSON.parse(globalThis.MELan.poll());
  for (const [kind, id, data] of events) {
    if (kind === "error" || kind === "close") {
      if (st.role === "client") return leave(st, data === "Room is full" ? "房间已满" : "无法连接房主，请检查地址和网络");
      st.players = st.players.filter(p => p.id !== id || id === 0);
      if (id) announce(st, "P" + (id + 1) + " 已离开");
      if (st.phase === "playing" && st.players.length === 1) {
        st.phase = "lobby";
        st.error = "其他玩家已离开，等待加入";
      }
      st.sendIn = 0;
    } else if (kind === "open" && st.role === "host") {
      const p = player(id);
      if (st.phase === "playing") respawn(st, p);
      st.players.push(p);
      st.players.sort((a, b) => a.id - b.id);
      st.error = "";
      st.sendIn = 0;
    } else if (kind === "data") {
      let message: unknown;
      try { message = JSON.parse(data); } catch { continue; }
      if (!Array.isArray(message)) continue;
      if (st.role === "client") {
        if (!acceptSnapshot(st, message)) return leave(st, "房间数据异常，请检查游戏版本");
      } else {
        const p = st.players.find(actor => actor.id === id);
        const [round, flags, dx, dy] = message;
        if (p && id !== 0 && round === st.round && message.length === 4 && Number.isInteger(flags) && flags >= 0 && flags <= 2047
            && Number.isFinite(dx) && Number.isFinite(dy) && Math.abs(dx) <= radians && Math.abs(dy) <= radians) {
          p.tapped |= flags & ~p.flags;
          p.flags = flags;
          p.lookX += dx;
          p.lookY += dy;
          p.idle = 0;
        }
      }
    }
  }
  if (st.silent > 8) leave(st, "房主响应超时");
}

export function update(st: Arena, dt: number) {
  const command = st.command;
  st.command = "";
  if (command === "leave") return leave(st);
  if (command === "start") start(st);
  if (command === "restart" && st.phase === "playing" && st.role === "solo") {
    st.phase = "menu";
    start(st);
  }
  if (st.phase === "menu") {
    // Drain the result of an asynchronous connection cancelled from the menu.
    if (globalThis.MELan && st.role !== "solo") globalThis.MELan.poll();
    return;
  }
  if (st.noticeTime > 0 && (st.noticeTime -= dt) <= 0) st.notice = "";
  st.sendIn -= dt;
  if (st.role !== "solo") receive(st, dt);
  if (st.phase !== "playing" || st.role === "client") return;
  if (st.minutes) {
    st.remaining = Math.max(0, st.remaining - dt);
    if (st.remaining < 1e-6) { st.remaining = 0; return finish(st); }
  }
  for (const p of st.players) {
    p.shield = Math.max(0, p.shield - dt);
    if (p.hp === 0 && (p.respawn -= dt) <= 0) respawn(st, p);
    if (p.id !== 0 && (p.idle += dt) > 0.35) p.flags = 0;
  }
}

export function sync(st: Arena, input: Controls) {
  if (!globalThis.MELan || st.role === "solo" || st.phase === "menu" || st.phase === "connecting") return;
  if (st.role === "host") {
    if (st.sendIn > 0) return;
    for (const p of st.players) if (p.id !== 0 && globalThis.MELan.send(p.id, pack(st, p.id))) announce(st, "与玩家 " + (p.id + 1) + " 的连接不稳定");
  } else {
    if (st.sendIn > 0 && st.lastFlags === input.flags && !input.lookX && !input.lookY) return;
    if (globalThis.MELan.send(0, JSON.stringify([st.round, input.flags, input.lookX, input.lookY]))) announce(st, "与房主的连接不稳定");
    st.lastFlags = input.flags;
  }
  st.sendIn = st.phase === "playing" ? interval : 0.25;
}
