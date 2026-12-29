import type { Arena } from "../match/Arena.ts";
import { MAX_GUESTS, RULES } from "../match/Rules.ts";
import { Motion } from "../player/Controls.ts";
import { Player } from "../player/Player.ts";
import type { Score } from "../player/Player.ts";

const VERSION = 1;
const seat = (id: number) => Number.isInteger(id) && id >= 0 && id <= MAX_GUESTS;
const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
const delta = (n: number) => Number.isFinite(n) && Math.abs(n) <= Math.PI * 2;

export function decodeInput(packet: unknown[], round: number) {
  const [sequence, flags, dx, dy] = packet;
  if (packet.length !== 4 || sequence !== round || typeof flags !== "number" || !Number.isInteger(flags) || flags < 0 || flags > 2047) return null;
  if (typeof dx !== "number" || typeof dy !== "number" || !delta(dx) || !delta(dy)) return null;
  return { flags, dx, dy };
}

function encodePlayer(p: Player) {
  const w = p.weapon;
  return [p.id, ...p.pos, p.yaw, p.pitch, p.motion, +p.aim, p.hp, p.kills, p.deaths, p.respawn, p.shield, w.shots, p.hits, ...w.target, p.blend, +w.impact];
}

function decodePlayer(row: unknown) {
  if (!Array.isArray(row) || row.length !== 20 || !row.every(v => Number.isFinite(v) && Math.abs(v) < 1e6)) return null;
  const [id, x, y, z, yaw, pitch, motion, aim, hp, kills, deaths, respawn, shield, shots, hits, tx, ty, tz, blend, impact] = row;
  if (!seat(id) || !Number.isInteger(motion) || motion < 0 || motion > Motion.AimDown || blend < 0 || blend > 1) return null;
  if (![0, 1].includes(impact) || ![0, 1].includes(aim) || hp < 0 || hp > 100 || ![kills, deaths, shots, hits].every(count)) return null;
  const p = new Player(id);
  Object.assign(p, { pos: [x, y, z], yaw, pitch, motion, aim: aim === 1, hp, kills, deaths, respawn, shield, hits, blend });
  Object.assign(p.weapon, { shots, target: [tx, ty, tz], impact: impact === 1 });
  return p;
}

function validScores(rows: unknown): rows is Score[] {
  return Array.isArray(rows) && rows.length >= 2 && rows.length <= MAX_GUESTS + 1
    && rows.every(r => r && seat(r.id) && count(r.kills) && count(r.deaths))
    && new Set(rows.map(r => r.id)).size === rows.length;
}

export function encodeSnapshot(arena: Arena, peer: number) {
  const { phase, round, minutes, remaining, players, standings } = arena;
  return JSON.stringify([VERSION, peer, phase, round, minutes, remaining, players.map(encodePlayer), phase === "results" ? standings : null]);
}

// Validate the whole frame before replacing any part of the client's current round.
export function decodeSnapshot(packet: unknown[]) {
  const [version, me, phase, round, minutes, remaining, rows, scores] = packet;
  if (version !== VERSION || typeof me !== "number" || !seat(me) || me === 0) return null;
  if (phase !== "lobby" && phase !== "playing" && phase !== "results") return null;
  if (typeof round !== "number" || !count(round) || typeof minutes !== "number" || !RULES.includes(minutes)) return null;
  if (typeof remaining !== "number" || !Number.isFinite(remaining) || remaining < 0 || remaining > minutes * 60) return null;
  if (!Array.isArray(rows) || rows.length < 2 || rows.length > MAX_GUESTS + 1) return null;
  const players: Player[] = [];
  for (const row of rows) {
    const player = decodePlayer(row);
    if (!player || players.some(p => p.id === player.id)) return null;
    players.push(player);
  }
  if (!players.some(p => p.id === me) || !players.some(p => p.id === 0)) return null;
  let standings: Score[] | null = null;
  if (phase === "results") {
    if (!validScores(scores)) return null;
    standings = scores;
  }
  return { me, phase, round, minutes, remaining, players, standings };
}
