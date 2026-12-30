import type { CharacterController3D, EntityId, ScriptContext, ScriptLanTransport } from "../../../scripts/sdk/mengine.d.ts";
import type { Role } from "./Rules.ts";
import { KILL_LIMIT, SPAWN_PADS } from "./Rules.ts";
import { LanSession } from "../network/LanSession.ts";
import { BotInput } from "../player/BotInput.ts";
import { IDLE, LocalInput, RemoteInput } from "../player/Controls.ts";
import { Player } from "../player/Player.ts";
import type { Score } from "../player/Player.ts";

type Phase = "menu" | "connecting" | "lobby" | "playing" | "results";
export interface ArenaBody { lease: EntityId; controller: CharacterController3D; }

function validAddress(ip: string) {
  return /^(?:\d{1,3}\.){3}\d{1,3}$/.test(ip) && ip.split(".").every(part => Number(part) <= 255);
}

// The scene has one PlayerRoot and one HUD. Only the root owns the session.
let active: Arena | undefined;
export function currentArena() { return active; }

export class Arena {
  phase: Phase = "menu";
  role: Role = "solo";
  command: "" | "start" | "restart" | "leave" = "";
  bots = 4;
  minutes = 0;
  ip = "127.0.0.1";
  address = "";
  error = "";
  notice = "";
  round = 0;
  remaining = 0;
  players: Player[] = [];
  standings: Score[] | null = null;
  me = 0;
  hitMarker = 0;
  aiming = false;
  unlock = false;
  ready = false;
  private noticeTime = 0;
  private inputFrame = -1;
  private readonly local = new LocalInput();
  private readonly lan: LanSession;

  constructor(transport?: ScriptLanTransport) {
    this.lan = new LanSession(transport);
  }

  attach() { active = this; }

  dispose() {
    if (active === this) active = undefined;
    if (this.role !== "solo" && this.phase !== "menu") this.lan.close();
  }

  update(ctx: ScriptContext, dt: number) {
    if (this.phase === "playing" && this.role === "solo" && !this.command && ctx.input.wasActionJustPressed("Gameplay/Reset")) this.command = "restart";
    this.advance(dt);
    this.captureInput(ctx);
    this.lan.sync(this, this.role === "client" ? this.local.sample() : IDLE);
  }

  fixedUpdate(ctx: ScriptContext, bodies: ReadonlyMap<Player, ArenaBody>, dt: number) {
    if (this.phase !== "playing" || this.role === "client") return;
    this.captureInput(ctx);
    const ready: [Player, CharacterController3D][] = [];
    for (const player of this.players) {
      const body = bodies.get(player);
      if (body && player.hp > 0 && player.motor.read(ctx, body.lease, body.controller, player)) ready.push([player, body.controller]);
    }
    for (const [player, controller] of ready) {
      const hit = player.simulate(ctx, controller, this.players, dt);
      if (hit) this.damage(hit.attacker, hit.victim, hit.amount);
      if (this.phase !== "playing") break;
    }
  }

  private captureInput(ctx: ScriptContext) {
    if (this.phase !== "playing" || this.unlock) { this.local.reset(); return; }
    if (this.inputFrame === ctx.time.frame) return;
    this.inputFrame = ctx.time.frame;
    this.local.capture(ctx);
  }

  // Round timers follow elapsed time independently of fixed simulation.
  advance(dt: number) {
    const command = this.command;
    this.command = "";
    if (command === "leave") return this.leave();
    if (command === "start") this.start();
    if (command === "restart" && this.phase === "playing" && this.role === "solo") this.beginRound();
    if (this.noticeTime > 0 && (this.noticeTime -= dt) <= 0) this.notice = "";
    if (this.role !== "solo") this.lan.poll(this, dt);
    if (this.phase !== "playing" || this.role === "client") return;
    if (this.minutes) {
      this.remaining -= dt;
      if (this.remaining < 1e-6) { this.remaining = 0; return this.finish(); }
    }
    for (const player of this.players) if (player.advanceTimers(dt)) this.respawn(player);
  }

  get canStart() {
    if (!this.ready) return false;
    if (this.phase === "menu") return this.role !== "client" || validAddress(this.ip);
    if (this.phase === "lobby") return this.role === "host" && this.players.length >= 2;
    return this.phase === "results" && this.role !== "client" && (this.role === "solo" || this.players.length >= 2);
  }

  private start() {
    if (!this.ready) return;
    this.error = "";
    if (!this.canStart) {
      if (this.phase === "menu" && this.role === "client") this.error = "请输入有效的 IPv4 地址";
      if (this.role === "host" && this.players.length < 2) this.error = "至少需要两名玩家";
      return;
    }
    if (this.role === "client") this.ip = this.ip.split(".").map(Number).join(".");
    if (this.phase === "menu" && this.role !== "solo") return this.lan.open(this);
    this.beginRound();
  }

  private createPlayer(id: number) {
    if (id === 0) return new Player(id, this.local);
    if (this.role === "solo") return new Player(id, new BotInput(id), 3.25);
    return new Player(id, new RemoteInput());
  }

  private beginRound() {
    this.local.reset();
    this.players = this.role === "solo"
      ? Array.from({ length: this.bots + 1 }, (_, id) => this.createPlayer(id))
      : this.players.map(p => this.createPlayer(p.id));
    this.phase = "playing";
    this.standings = null;
    this.round++;
    this.remaining = this.minutes * 60;
    this.hitMarker = 0;
    this.notice = "";
    this.lan.flushNextFrame();
  }

  private finish() {
    this.phase = "results";
    this.standings = this.players.map(({ id, kills, deaths }) => ({ id, kills, deaths }));
    this.notice = "";
    this.lan.flushNextFrame();
  }

  damage(attacker: Player | null, victim: Player, amount: number) {
    if (this.phase !== "playing" || this.role === "client" || !victim.takeDamage(amount)) return false;
    if (attacker && attacker !== victim) {
      attacker.hits++;
      if (victim.hp === 0) {
        attacker.kills++;
        if (this.minutes === 0 && attacker.kills >= KILL_LIMIT) this.finish();
      }
    }
    if (victim.hp === 0) this.lan.flushNextFrame();
    return true;
  }

  private respawn(player: Player) {
    // Maximize distance from the nearest living opponent.
    let best = 0, clearance = -1;
    for (let i = 0; i < SPAWN_PADS.length; i++) {
      const [x, z] = SPAWN_PADS[i];
      let near = Infinity;
      for (const other of this.players) {
        if (other.hp > 0) near = Math.min(near, (x - other.pos[0]) ** 2 + (z - other.pos[2]) ** 2);
      }
      if (near > clearance) { best = i; clearance = near; }
    }
    player.revive(best);
  }

  join(id: number) {
    const player = this.createPlayer(id);
    if (this.phase === "playing") this.respawn(player);
    this.players.push(player);
    this.players.sort((a, b) => a.id - b.id);
    this.error = "";
    this.lan.flushNextFrame();
  }

  disconnect(id: number) {
    if (!id) return;
    this.players = this.players.filter(p => p.id !== id);
    this.announce("P" + (id + 1) + " 已离开");
    if (this.phase === "playing" && this.players.length === 1) {
      this.phase = "lobby";
      this.error = "其他玩家已离开，等待加入";
    }
    this.lan.flushNextFrame();
  }

  leave(error = "") {
    if (this.role !== "solo") this.lan.close();
    this.phase = "menu";
    this.players = [];
    this.standings = null;
    this.error = error;
    this.notice = "";
    this.unlock = this.aiming = false;
    this.me = this.remaining = this.hitMarker = 0;
  }

  announce(text: string) {
    this.notice = text;
    this.noticeTime = 2;
  }
}
