// Godot TPS Demo - Flying Forklift Orbit (360 deg every 30s, matching 'mawaru')
export default {
  onAwake(ctx) {
    this.angle = 0.0;
  },
  onUpdate(ctx, dt) {
    this.angle -= (Math.PI * 2.0 / 30.0) * Math.min(dt, 0.05);
    const half = this.angle * 0.5;
    ctx.setTransform(ctx.entity, {
      position: [0.0, 0.0, 0.0],
      rotation: [0.0, Math.sin(half), 0.0, Math.cos(half)],
      scale: [1.0, 1.0, 1.0],
    });
  },
};
