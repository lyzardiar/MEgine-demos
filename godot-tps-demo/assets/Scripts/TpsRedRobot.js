// Godot TPS Demo - Red Robot AI (4-state: IDLE, APPROACH, AIM, SHOOT)
export default {
  onAwake(ctx) {
    const tr = ctx.getTransform(ctx.entity);
    this.spawnPos = tr ? [tr.position[0], tr.position[1], tr.position[2]] : [0, 0, 0];
    this.pos = [this.spawnPos[0], this.spawnPos[1], this.spawnPos[2]];
    this.hp = 5;
    this.state = "IDLE";
    this.timer = 0.0;
    this.cooldown = 2.0;
    this.dead = false;
    this.respawnTimer = 0.0;
    this.debrisTime = 0.0;
    this.debrisVel = 0.0;
    this.lastResetSeq = 0;

    const info = ctx.getNodeInfo(ctx.entity);
    this.laserId = null;
    this.headId = null;
    this.shieldLId = null;
    this.shieldRId = null;
    this.sparksId = null;
    if (info) {
      for (let i = 0; i < info.children.length; i++) {
        const cid = info.children[i];
        const ci = ctx.getNodeInfo(cid);
        if (!ci) continue;
        if (ci.name === "LaserBeam") this.laserId = cid;
        else if (ci.name === "PartHead") this.headId = cid;
        else if (ci.name === "PartShieldL") this.shieldLId = cid;
        else if (ci.name === "PartShieldR") this.shieldRId = cid;
        else if (ci.name === "HitSparks") this.sparksId = cid;
      }
    }
  },

  respawn(ctx) {
    this.dead = false;
    this.hp = 5;
    this.state = "IDLE";
    this.cooldown = 2.0;
    this.pos = [this.spawnPos[0], this.spawnPos[1], this.spawnPos[2]];
    ctx.setPosition(ctx.entity, this.pos);
    if (this.laserId) ctx.setActive(this.laserId, false);
    if (this.headId) ctx.setActive(this.headId, false);
    if (this.shieldLId) ctx.setActive(this.shieldLId, false);
    if (this.shieldRId) ctx.setActive(this.shieldRId, false);
  },

  onUpdate(ctx, dt) {
    const d = Math.min(dt, 0.05);
    const st = globalThis.__tpsState;
    if (!st) return;

    if (st.resetSeq !== this.lastResetSeq) {
      this.lastResetSeq = st.resetSeq;
      this.respawn(ctx);
      return;
    }

    if (this.dead) {
      this.respawnTimer -= d;
      this.debrisTime += d;
      this.debrisVel -= 9.8 * d;
      if (this.debrisTime < 3.5) {
        if (this.headId) {
          const ht = ctx.getTransform(this.headId);
          if (ht) ctx.setPosition(this.headId, [ht.position[0] + 0.7 * d, Math.max(3.1, ht.position[1] + this.debrisVel * d), ht.position[2]]);
        }
        if (this.shieldLId) {
          const lt = ctx.getTransform(this.shieldLId);
          if (lt) ctx.setPosition(this.shieldLId, [lt.position[0] - 1.3 * d, Math.max(3.1, lt.position[1] + this.debrisVel * 0.85 * d), lt.position[2]]);
        }
        if (this.shieldRId) {
          const rt = ctx.getTransform(this.shieldRId);
          if (rt) ctx.setPosition(this.shieldRId, [rt.position[0] + 1.3 * d, Math.max(3.1, rt.position[1] + this.debrisVel * 0.85 * d), rt.position[2]]);
        }
      } else {
        if (this.headId) ctx.setActive(this.headId, false);
        if (this.shieldLId) ctx.setActive(this.shieldLId, false);
        if (this.shieldRId) ctx.setActive(this.shieldRId, false);
      }
      if (this.respawnTimer <= 0) {
        this.respawn(ctx);
        st.activeRobots = Math.min(4, st.activeRobots + 1);
      }
      return;
    }

    const hit = st.pendingHitRobot;
    if (hit && hit.lo === ctx.entity.lo && hit.hi === ctx.entity.hi) {
      st.pendingHitRobot = null;
      this.hp -= 1;
      if (this.sparksId) ctx.playParticles3D(this.sparksId);
      if (this.hp <= 0) {
        this.dead = true;
        this.respawnTimer = 15.0;
        this.debrisTime = 0.0;
        this.debrisVel = 4.5;
        st.kills += 1;
        st.activeRobots = Math.max(0, st.activeRobots - 1);
        if (this.laserId) ctx.setActive(this.laserId, false);
        ctx.setPosition(ctx.entity, [this.pos[0], this.pos[1] - 3.0, this.pos[2]]);
        if (this.headId) { ctx.setPosition(this.headId, [0, 4.8, 0]); ctx.setActive(this.headId, true); }
        if (this.shieldLId) { ctx.setPosition(this.shieldLId, [-1.1, 4.0, 0]); ctx.setActive(this.shieldLId, true); }
        if (this.shieldRId) { ctx.setPosition(this.shieldRId, [1.1, 4.0, 0]); ctx.setActive(this.shieldRId, true); }
        return;
      }
    }

    const dx = st.playerPos[0] - this.pos[0];
    const dz = st.playerPos[2] - this.pos[2];
    const dist = Math.hypot(dx, dz);
    const yaw = Math.atan2(dx, dz);
    ctx.setTransform(ctx.entity, {
      position: this.pos,
      rotation: [0, Math.sin(yaw * 0.5), 0, Math.cos(yaw * 0.5)],
      scale: [1, 1, 1],
    });

    if (this.cooldown > 0) this.cooldown -= d;
    if (this.state === "IDLE") {
      if (dist < 42.0) this.state = "APPROACH";
    } else if (this.state === "APPROACH") {
      if (dist > 14.0 && dist < 48.0) {
        this.pos[0] += (dx / dist) * 1.6 * d;
        this.pos[2] += (dz / dist) * 1.6 * d;
      }
      if (dist < 36.0 && this.cooldown <= 0) {
        this.state = "AIM";
        this.timer = 1.0;
        if (this.laserId) ctx.setActive(this.laserId, true);
      }
    } else if (this.state === "AIM") {
      this.timer -= d;
      if (this.timer <= 0) {
        this.state = "SHOOT";
        this.timer = 0.25;
        if (dist < 38.0) {
          st.playerHp = Math.max(0, st.playerHp - 10);
        }
      }
    } else if (this.state === "SHOOT") {
      this.timer -= d;
      if (this.timer <= 0) {
        if (this.laserId) ctx.setActive(this.laserId, false);
        this.state = "IDLE";
        this.cooldown = 6.0;
      }
    }
  },
};
