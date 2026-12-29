import type { ScriptContext, ScriptInputSample } from "../../../scripts/sdk/mengine.d.ts";
import type { Arena } from "../match/Arena.ts";
import { MAX_BOTS, ROLES, RULES } from "../match/Rules.ts";

export class HudInput {
  private handled = false;
  private leaveTime = 0;

  confirmingLeave() { return this.leaveTime > 0; }

  canvasAction(arena: Arena, action: string) {
    if (this.handled || !this.applyAction(arena, action)) return false;
    this.handled = true;
    return true;
  }

  canvasInput(arena: Arena, input: ScriptInputSample) {
    if (this.handled || !this.keyboard(arena, input)) return false;
    this.handled = true;
    return true;
  }

  update(ctx: ScriptContext, arena: Arena, dt: number) {
    this.leaveTime = arena.phase === "playing" ? Math.max(0, this.leaveTime - dt) : 0;
    arena.unlock = this.confirmingLeave();
    if (!this.handled) this.keyboard(arena, ctx.getInput());
    this.handled = false;
  }

  private applyAction(arena: Arena, action: string) {
    if (arena.command) return false;
    if (action === "start") {
      if (arena.canStart || arena.phase === "menu") arena.command = "start";
      return true;
    }
    if (action === "leave" && arena.phase !== "menu") {
      if (arena.phase !== "playing" || this.confirmingLeave()) arena.command = "leave";
      else { this.leaveTime = 2; arena.unlock = true; }
      return true;
    }
    if (arena.phase !== "menu") return false;
    return this.menuAction(arena, action);
  }

  private menuAction(arena: Arena, action: string) {
    const role = ROLES.find(role => role === action);
    if (role) arena.role = role;
    else if (arena.role === "solo" && action === "lessBots") arena.bots = Math.max(1, arena.bots - 1);
    else if (arena.role === "solo" && action === "moreBots") arena.bots = Math.min(MAX_BOTS, arena.bots + 1);
    else if (arena.role === "client" && action === "clearIp") arena.ip = "";
    else if (arena.role === "client" && /^ip[0-9.]?$/.test(action)) arena.ip = action.length === 2 ? arena.ip.slice(0, -1) : (arena.ip + action[2]).slice(0, 15);
    else if (arena.role !== "client" && action.startsWith("rule") && RULES.includes(Number(action.slice(4)))) arena.minutes = Number(action.slice(4));
    else return false;
    arena.error = "";
    return true;
  }

  private keyboard(arena: Arena, input: ScriptInputSample) {
    const key = (name: string) => input.keysPressed.includes(name) || input.keysPressed.includes("Key" + name);
    if (key("Escape")) {
      if (arena.phase !== "menu") return this.applyAction(arena, "leave");
      if (arena.role !== "solo") return this.applyAction(arena, "solo");
      return false;
    }
    if (arena.phase === "playing" || !input.keysPressed.length) return false;
    if (key("Enter") || key("NumpadEnter")) return this.applyAction(arena, "start");
    if (arena.phase !== "menu") return false;
    const roleShortcut = ROLES.find((_, i) => key("F" + (i + 6)));
    if (roleShortcut) return this.applyAction(arena, roleShortcut);
    if (arena.role === "client") return this.addressKeyboard(arena, input, key);
    const role = ROLES.find((_, i) => key("Digit" + (i + 1)) || key(String(i + 1)));
    if (role) return this.applyAction(arena, role);
    const rule = RULES.find((_, i) => key("F" + (i + 1)));
    if (rule !== undefined) return this.applyAction(arena, "rule" + rule);
    if (key("R")) return this.applyAction(arena, "rule" + RULES[(RULES.indexOf(arena.minutes) + 1) % RULES.length]);
    if (arena.role === "solo" && (key("ArrowLeft") || key("Q"))) return this.applyAction(arena, "lessBots");
    if (arena.role === "solo" && (key("ArrowRight") || key("E"))) return this.applyAction(arena, "moreBots");
    return false;
  }

  private addressKeyboard(arena: Arena, input: ScriptInputSample, key: (name: string) => boolean) {
    const ctrl = input.keysDown.some(name => name === "ControlLeft" || name === "ControlRight" || name === "LCtrl" || name === "RCtrl");
    if ((ctrl && key("A")) || key("Delete")) return this.applyAction(arena, "clearIp");
    if (key("Backspace")) return this.applyAction(arena, "ip");
    if (key("Period") || key("NumpadDecimal") || key("Space")) return this.applyAction(arena, "ip.");
    for (const pressed of input.keysPressed) {
      const digit = /^(?:Digit|Numpad)?([0-9])$/.exec(pressed);
      if (digit) return this.applyAction(arena, "ip" + digit[1]);
    }
    return false;
  }
}
