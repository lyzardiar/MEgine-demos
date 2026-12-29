import type { ScriptLanEvent, ScriptLanTransport } from "../../../scripts/sdk/mengine.d.ts";
import type { Arena } from "../match/Arena.ts";
import { MAX_GUESTS, PORT } from "../match/Rules.ts";
import { RemoteInput } from "../player/Controls.ts";
import type { Controls } from "../player/Controls.ts";
import { decodeInput, decodeSnapshot, encodeSnapshot } from "./Protocol.ts";

export class LanSession {
  private readonly transport: ScriptLanTransport | undefined;
  private sendIn = 0;
  private silent = 0;
  private lastFlags = -1;

  constructor(transport?: ScriptLanTransport) {
    this.transport = transport;
  }

  open(arena: Arena) {
    const lan = this.transport;
    if (!lan) return arena.leave("请用支持联机的 Windows 版本");
    if (arena.role === "client") {
      if (lan.join(arena.ip, PORT)) return arena.leave("请输入有效的局域网 IPv4 地址");
      arena.phase = "connecting";
    } else {
      if (lan.host(PORT, MAX_GUESTS)) return arena.leave("建房失败，请检查端口 " + PORT + " 是否被占用");
      arena.phase = "lobby";
      arena.address = lan.address();
      arena.join(0);
    }
  }

  close() {
    this.transport?.close();
    this.silent = this.sendIn = 0;
    this.lastFlags = -1;
  }

  flushNextFrame() { this.sendIn = 0; }

  poll(arena: Arena, dt: number) {
    if (!this.transport) return;
    const batch = this.transport.poll();
    // Drain asynchronous connection results even after a cancelled join.
    if (arena.phase === "menu") return;
    this.sendIn -= dt;
    if (arena.role === "client") this.silent += dt;
    const events: ScriptLanEvent[] = JSON.parse(batch);
    for (const [kind, id, data] of events) {
      if (kind === "error" || kind === "close") {
        if (arena.role === "client") return arena.leave(data === "Room is full" ? "房间已满" : "无法连接房主，请检查地址和网络");
        arena.disconnect(id);
      } else if (kind === "open" && arena.role === "host") {
        arena.join(id);
      } else if (kind === "data") {
        const error = this.receive(arena, id, data);
        if (error) return arena.leave(error);
      }
    }
    if (this.silent > 8) arena.leave("房主响应超时");
  }

  private receive(arena: Arena, id: number, data: string) {
    let packet: unknown;
    try { packet = JSON.parse(data); } catch { return; }
    if (!Array.isArray(packet)) return;
    if (arena.role === "client") {
      const snapshot = decodeSnapshot(packet);
      if (!snapshot) return "房间数据异常，请检查游戏版本";
      Object.assign(arena, snapshot);
      this.silent = 0;
      return;
    }
    const input = decodeInput(packet, arena.round);
    const source = arena.players.find(p => p.id === id)?.input;
    if (input && source instanceof RemoteInput) source.push(input.flags, input.dx, input.dy);
  }

  sync(arena: Arena, input: Controls) {
    const lan = this.transport;
    if (!lan || arena.role === "solo" || arena.phase === "menu" || arena.phase === "connecting") return;
    if (arena.role === "host") {
      if (this.sendIn > 0) return;
      for (const p of arena.players) {
        if (p.id !== 0 && lan.send(p.id, encodeSnapshot(arena, p.id))) arena.announce("与玩家 " + (p.id + 1) + " 的连接不稳定");
      }
    } else {
      if (this.sendIn > 0 && this.lastFlags === input.flags && !input.lookX && !input.lookY) return;
      if (lan.send(0, JSON.stringify([arena.round, input.flags, input.lookX, input.lookY]))) arena.announce("与房主的连接不稳定");
      this.lastFlags = input.flags;
    }
    this.sendIn = arena.phase === "playing" ? 1 / 30 : 0.25;
  }
}
