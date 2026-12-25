// Godot TPS Demo - HUD Overlay updater
export default {
  onAwake(ctx) {
    this.statusId = ctx.findEntityByName("HudStatusText");
    this.hpBarId = ctx.findEntityByName("HudHpFill");
    this.dotId = ctx.findEntityByName("Crosshair_Dot");
    this.hId = ctx.findEntityByName("Crosshair_H");
    this.vId = ctx.findEntityByName("Crosshair_V");
  },
  onUpdate(ctx, _dt) {
    const st = globalThis.__tpsState;
    if (!st) return;
    if (this.statusId) {
      ctx.setText(
        this.statusId,
        "GODOT TPS DEMO · MEgine | HP: " + st.playerHp + " | Kills: " + st.kills + " | Active Robots: " + st.activeRobots + "/4"
      );
    }
    if (this.hpBarId) {
      ctx.setImageFillAmount(this.hpBarId, Math.max(0, Math.min(1, st.playerHp / 100)));
    }
    const c = st.hitMarker > 0 ? [1.0, 0.3, 0.2, 1.0] : st.aiming ? [0.35, 0.95, 1.0, 1.0] : [1.0, 1.0, 1.0, 0.85];
    if (this.dotId) ctx.setImageColor(this.dotId, c);
    if (this.hId) ctx.setImageColor(this.hId, c);
    if (this.vId) ctx.setImageColor(this.vId, c);
  },
};
