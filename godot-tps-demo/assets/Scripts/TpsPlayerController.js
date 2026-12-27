// Godot TPS Demo - Player Controller (MEgine QuickJS BehaviourModule)
// Motion values match the PlayerModel Animator in Main.mscene.ron.
const Motion = { Idle: 0, Run: 1, StrafeForward: 2, StrafeBack: 3, StrafeLeft: 4, StrafeRight: 5, JumpRise: 6, Fall: 7, AimCenter: 8, AimUp: 9, AimDown: 10 };

export default {
  onAwake(ctx) {
    this.spawnPos = [64.82, -1.20, 78.76];
    this.pos = [64.82, -1.20, 78.76];
    this.velY = 0.0;
    this.grounded = true;
    this.yaw = 0.42;
    this.pitch = -0.10;
    this.aimBlend = 0.0;
    this.fireCd = 0.0;
    this.muzzleTimer = 0.0;
    this.shake = 0.0;
    this.bulletIdx = 0;
    this.bullets = [];

    for (let i = 0; i < 6; i++) {
      this.bullets.push({
        id: ctx.findEntityByName("PlayerBullet_" + i),
        active: false,
        pos: [0, -100, 0],
        dir: [0, 0, -1],
        life: 0,
      });
    }

    this.modelId = ctx.findEntityByName("PlayerModel");
    this.motion = Motion.Idle;
    this.camId = ctx.findEntityByName("MainCamera");
    this.camPos = [64.82, 0.75, 81.86];
    this.muzzleLightId = ctx.findEntityByName("MuzzleFlashLight");
    this.muzzleFxId = ctx.findEntityByName("MuzzleParticles");
    this.impactFxId = ctx.findEntityByName("BulletImpactSparks");
    this.sfxShootId = ctx.findEntityByName("SfxShoot");
    this.sfxJumpId = ctx.findEntityByName("SfxJump");
    this.sfxHitId = ctx.findEntityByName("SfxHit");

    globalThis.__tpsState = {
      playerPos: [this.pos[0], this.pos[1], this.pos[2]],
      playerHp: 100,
      kills: 0,
      activeRobots: 4,
      aiming: false,
      hitMarker: 0.0,
      resetSeq: 0,
      pendingHitRobot: null,
      robotIds: [
        ctx.findEntityByName("RedRobot_1"),
        ctx.findEntityByName("RedRobot_2"),
        ctx.findEntityByName("RedRobot_3"),
        ctx.findEntityByName("RedRobot_4"),
      ],
    };
  },

  reset(ctx) {
    this.pos = [this.spawnPos[0], this.spawnPos[1], this.spawnPos[2]];
    this.velY = 0.0;
    this.grounded = true;
    this.yaw = 0.42;
    this.pitch = -0.10;
    this.fireCd = 0.0;
    if (globalThis.__tpsState) {
      globalThis.__tpsState.playerHp = 100;
      globalThis.__tpsState.kills = 0;
      globalThis.__tpsState.activeRobots = 4;
      globalThis.__tpsState.hitMarker = 0.0;
      globalThis.__tpsState.resetSeq += 1;
    }
    ctx.setPosition(ctx.entity, this.pos);
    this.setMotion(ctx, Motion.Idle);
  },

  setMotion(ctx, motion) {
    if (!this.modelId || this.motion === motion) return;
    ctx.setAnimatorInt(this.modelId, "Motion", motion);
    this.motion = motion;
  },

  pickMotion(moving, ix, iz, aiming) {
    if (!this.grounded) return this.velY > 0 ? Motion.JumpRise : Motion.Fall;
    if (moving) {
      if (Math.abs(ix) > Math.abs(iz)) return ix < 0 ? Motion.StrafeLeft : Motion.StrafeRight;
      if (iz < 0) return Motion.StrafeBack;
      return aiming ? Motion.StrafeForward : Motion.Run;
    }
    if (!aiming) return Motion.Idle;
    if (this.pitch > 0.24) return Motion.AimUp;
    if (this.pitch < -0.24) return Motion.AimDown;
    return Motion.AimCenter;
  },

  quatFromYawPitch(yaw, pitch) {
    const cy = Math.cos(yaw * 0.5), sy = Math.sin(yaw * 0.5);
    const cp = Math.cos(pitch * 0.5), sp = Math.sin(pitch * 0.5);
    return [cy * sp, sy * cp, -sy * sp, cy * cp];
  },

  fire(ctx) {
    const b = this.bullets[this.bulletIdx];
    this.bulletIdx = (this.bulletIdx + 1) % this.bullets.length;
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const fwd = [-sy * cp, sp, -cy * cp];
    const muzzle = [this.pos[0] + cy * 0.35 + fwd[0] * 0.9, this.pos[1] + 1.45, this.pos[2] - sy * 0.35 + fwd[2] * 0.9];
    const hit = ctx.raycast3D(this.camPos, fwd, 95.0, { excludeSelf: true });
    let target = [this.camPos[0] + fwd[0] * 60, this.camPos[1] + fwd[1] * 60, this.camPos[2] + fwd[2] * 60];
    if (hit) {
      target = [hit.point[0], hit.point[1], hit.point[2]];
      if (this.impactFxId) {
        ctx.setPosition(this.impactFxId, target);
        ctx.playParticles3D(this.impactFxId);
      }
      const st = globalThis.__tpsState;
      if (st && hit.entity && st.robotIds.some(id => id && id.lo === hit.entity.lo && id.hi === hit.entity.hi)) {
        st.pendingHitRobot = hit.entity;
        st.hitMarker = 0.25;
        if (this.sfxHitId) ctx.audio.playOneShot2D(this.sfxHitId, 0.7);
      }
    }
    const dx = target[0] - muzzle[0], dy = target[1] - muzzle[1], dz = target[2] - muzzle[2];
    const len = Math.max(Math.hypot(dx, dy, dz), 0.001);
    b.active = true;
    b.pos = muzzle;
    b.dir = [dx / len, dy / len, dz / len];
    b.life = Math.min(1.6, len / 20.0 + 0.05);
    if (b.id) {
      ctx.setActive(b.id, true);
      ctx.setPosition(b.id, b.pos);
    }
    this.fireCd = 0.4;
    this.muzzleTimer = 0.06;
    this.shake = 0.22;
    if (this.muzzleLightId) ctx.setActive(this.muzzleLightId, true);
    if (this.muzzleFxId) ctx.playParticles3D(this.muzzleFxId);
    if (this.sfxShootId) ctx.audio.playOneShot2D(this.sfxShootId, 0.65);
  },

  onUpdate(ctx, dt) {
    const d = Math.min(dt, 0.05);
    const inp = ctx.getInput();
    const down = (k) => inp.keysDown.includes(k);
    const st = globalThis.__tpsState;

    if (ctx.input.wasActionJustPressed("Gameplay/Reset") || down("R") || (st && st.playerHp <= 0)) {
      this.reset(ctx);
      return;
    }

    // Orbit camera
    const orbitSpeed = 1.85;
    if (ctx.input.isActionPressed("Gameplay/OrbitLeft") || down("Q") || down("ArrowLeft")) this.yaw += orbitSpeed * d;
    if (ctx.input.isActionPressed("Gameplay/OrbitRight") || down("E") || down("ArrowRight")) this.yaw -= orbitSpeed * d;
    if (down("ArrowUp")) this.pitch += 1.2 * d;
    if (down("ArrowDown")) this.pitch -= 1.2 * d;
    if (this.pitch < -0.78) this.pitch = -0.78;
    if (this.pitch > 0.95) this.pitch = 0.95;

    // Movement
    let ix = 0, iz = 0;
    if (ctx.input.isActionPressed("Gameplay/MoveForward") || down("W")) iz += 1;
    if (ctx.input.isActionPressed("Gameplay/MoveBack") || down("S")) iz -= 1;
    if (ctx.input.isActionPressed("Gameplay/MoveLeft") || down("A")) ix -= 1;
    if (ctx.input.isActionPressed("Gameplay/MoveRight") || down("D")) ix += 1;
    const mag = Math.hypot(ix, iz);
    let moving = false;
    if (mag > 0.001 && d > 0) {
      ix /= mag;
      iz /= mag;
      const moveSpeed = 6.5;
      const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
      const dx = (cy * ix - sy * iz) * moveSpeed * d;
      const dz = (-sy * ix - cy * iz) * moveSpeed * d;
      const wallRay = ctx.raycast3D([this.pos[0], this.pos[1] + 0.9, this.pos[2]], [dx / Math.max(Math.hypot(dx, dz), 1e-5), 0, dz / Math.max(Math.hypot(dx, dz), 1e-5)], Math.hypot(dx, dz) + 0.45, { excludeSelf: true });
      if (!wallRay) {
        this.pos[0] += dx;
        this.pos[2] += dz;
        moving = dx !== 0 || dz !== 0;
      }
    }

    // Gravity & ground snap via raycast3D
    const groundHit = ctx.raycast3D([this.pos[0], this.pos[1] + 1.0, this.pos[2]], [0, -1, 0], 1.6, { excludeSelf: true });
    if ((ctx.input.wasActionJustPressed("Gameplay/Jump") || down("Space")) && this.grounded) {
      this.velY = 5.0;
      if (this.sfxJumpId) ctx.audio.playOneShot2D(this.sfxJumpId, 0.55);
    }
    this.velY -= 9.8 * d;
    this.pos[1] += this.velY * d;
    this.grounded = !!groundHit && this.velY <= 0 && this.pos[1] <= groundHit.point[1];
    if (this.grounded) {
      this.pos[1] = groundHit.point[1];
      this.velY = 0;
    }
    if (this.pos[1] < -25.0) {
      this.reset(ctx);
      return;
    }

    const bodyQ = this.quatFromYawPitch(this.yaw, 0);
    ctx.setTransform(ctx.entity, { position: this.pos, rotation: bodyQ, scale: [1, 1, 1] });

    // Aim & fire
    const aiming = ctx.input.isActionPressed("Gameplay/Aim") || down("ShiftLeft") || down("C");
    const targetBlend = aiming ? 1.0 : 0.0;
    this.aimBlend += (targetBlend - this.aimBlend) * Math.min(1, d * 12);
    if (this.fireCd > 0) this.fireCd -= d;
    if ((ctx.input.isActionPressed("Gameplay/PrimaryFire") || down("F") || down("J")) && this.fireCd <= 0) {
      this.fire(ctx);
    }
    this.setMotion(ctx, this.pickMotion(moving, ix, iz, aiming || this.fireCd > 0));
    if (this.muzzleTimer > 0) {
      this.muzzleTimer -= d;
      if (this.muzzleTimer <= 0 && this.muzzleLightId) ctx.setActive(this.muzzleLightId, false);
    }
    if (this.shake > 0) this.shake = Math.max(0, this.shake - d * 1.4);

    // Update pooled plasma bolts (20 m/s)
    for (let i = 0; i < this.bullets.length; i++) {
      const b = this.bullets[i];
      if (!b.active) continue;
      b.life -= d;
      b.pos[0] += b.dir[0] * 20.0 * d;
      b.pos[1] += b.dir[1] * 20.0 * d;
      b.pos[2] += b.dir[2] * 20.0 * d;
      if (b.life <= 0) {
        b.active = false;
        if (b.id) ctx.setActive(b.id, false);
      } else if (b.id) {
        ctx.setPosition(b.id, b.pos);
      }
    }

    // Over-the-shoulder camera
    if (this.camId) {
      const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
      const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
      const right = [cy, 0, -sy];
      const back = [sy * cp, -sp, cy * cp];
      const shoulder = 0.72 - 0.22 * this.aimBlend;
      const height = 1.95 - 0.25 * this.aimBlend;
      const dist = 3.1 - 0.8 * this.aimBlend;
      const sOff = this.shake * Math.sin(ctx.time.elapsed * 55.0) * 0.12;
      this.camPos = [
        this.pos[0] + right[0] * shoulder + back[0] * dist + sOff,
        this.pos[1] + height + back[1] * dist + sOff,
        this.pos[2] + right[2] * shoulder + back[2] * dist,
      ];
      ctx.setTransform(this.camId, {
        position: this.camPos,
        rotation: this.quatFromYawPitch(this.yaw, this.pitch),
        scale: [1, 1, 1],
      });
    }

    if (st) {
      st.playerPos = [this.pos[0], this.pos[1], this.pos[2]];
      st.aiming = aiming;
      if (st.hitMarker > 0) st.hitMarker = Math.max(0, st.hitMarker - d);
    }
  },
};
