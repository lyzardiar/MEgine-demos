import assert from 'node:assert/strict';

export function fakePool(ctx, entities, warmFrames = 0) {
  const idle = entities.slice().reverse();
  const borrowed = new Map();
  for (const id of entities) ctx.setActive(id, false);
  return {
    error: null,
    get ready() { return warmFrames === 0; },
    get activeCount() { return borrowed.size; },
    warm() { if (warmFrames > 0) warmFrames--; return this.ready; },
    acquire(ctx) {
      if (!this.ready || !idle.length) return null;
      const id = idle.pop();
      const lease = Object.freeze({ ...id });
      borrowed.set(lease, id);
      ctx.setActive(lease, true);
      return lease;
    },
    release(ctx, lease) {
      const id = borrowed.get(lease);
      assert.ok(id, 'Pool release needs the original live lease');
      borrowed.delete(lease);
      idle.push(id);
      ctx.setActive(lease, false);
      return true;
    },
    dispose(ctx) {
      for (const lease of borrowed.keys()) this.release(ctx, lease);
      return true;
    },
  };
}

export function fakeScene() {
  const ids = new Map();
  const transforms = new Map();
  const active = new Map();
  const pending = new Map();
  const results = new Map();
  const parents = new Map();
  const trace = [];
  const byName = name => {
    if (!ids.has(name)) ids.set(name, { lo: ids.size + 1, hi: 0 });
    return ids.get(name);
  };
  const transform = id => transforms.get(id?.lo);
  const visible = id => {
    const parent = parents.get(id?.lo);
    return active.get(id?.lo) === true && (!parent || visible(parent));
  };
  const ctx = {
    findEntityByName: byName,
    getTransform(id) { trace.push(['pose', id.lo]); return transform(id); },
    setTransform(id, value) {
      assert.ok(value.position.every(Number.isFinite), 'Non-finite position');
      transforms.set(id.lo, structuredClone(value));
    },
    setPosition(id, position) { this.setTransform(id, { ...transform(id), position: [...position] }); },
    setActive(id, enabled) {
      active.set(id.lo, enabled);
      if (!enabled) results.delete(id.lo);
    },
  };
  return {
    ctx,
    id: byName,
    trace,
    resolveController(id) {
      assert.ok(visible(id), 'Resolve a controller only for a borrowed body');
      return {
        gameObject: { entity: Object.freeze({ ...id }) },
        move(displacement) {
          assert.ok(visible(id), 'Only a borrowed body can move');
          assert.ok(!pending.has(id.lo), 'One movement command per body and fixed step');
          trace.push(['move', id.lo]);
          pending.set(id.lo, { id, displacement });
        },
        getMovement() {
          trace.push(['ground', id.lo]);
          return results.get(id.lo) ?? null;
        },
      };
    },
    transform: name => transform(ids.get(name)),
    visible: name => visible(ids.get(name)),
    avatars(warmFrames = 0) {
      const nodes = new Map();
      const pools = Array.from({ length: 9 }, (_, i) => {
        const root = byName('Avatar_' + i);
        const pivot = byName('AvatarYaw_' + i);
        const model = byName('AvatarModel_' + i);
        const muzzle = byName('AvatarMuzzle_' + i);
        parents.set(pivot.lo, root);
        parents.set(model.lo, pivot);
        parents.set(muzzle.lo, pivot);
        active.set(pivot.lo, true);
        active.set(model.lo, true);
        active.set(muzzle.lo, true);
        nodes.set(root.lo, { pivot, model, muzzle });
        return fakePool(ctx, [root], i === 8 ? warmFrames : 0);
      });
      return { pools, resolve: entity => nodes.get(entity.lo) ?? null };
    },
    stepPhysics({ floor, cover, wall }) {
      for (const [key, { id, displacement }] of pending) {
        const position = transform(id).position;
        const next = position.map((value, i) => value + displacement[i]);
        if (wall) { next[0] = position[0]; next[2] = position[2]; }
        if (cover !== undefined && (position[2] - cover) * (next[2] - cover) <= 0) next[2] = cover + (position[2] >= cover ? 0.46 : -0.46);
        const grounded = next[1] <= floor;
        if (grounded) next[1] = floor;
        results.set(key, { grounded, translation: next.map((value, i) => value - position[i]), slidingDownSlope: false });
        ctx.setPosition(id, next);
      }
      pending.clear();
    },
  };
}
