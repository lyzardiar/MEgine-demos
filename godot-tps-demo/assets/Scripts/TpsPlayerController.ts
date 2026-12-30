import { Behaviour, CharacterController3D, component, PrefabPool, serializeField } from "@mengine/sdk";
import type { EntityId, ScriptAssetRef, ScriptContext } from "@mengine/sdk";
import { ArenaRuntime } from "./match/ArenaRuntime.ts";
import { MAX_BOTS } from "./match/Rules.ts";
import TpsAvatar from "./TpsAvatar.ts";

@component
export default class TpsPlayerController extends Behaviour {
  @serializeField("entity") camera: EntityId | null = null;
  @serializeField("entity") jumpSound: EntityId | null = null;
  @serializeField("entity") hitSound: EntityId | null = null;
  @serializeField("entity") shootSound: EntityId | null = null;
  @serializeField("entity") muzzleLight: EntityId | null = null;
  @serializeField("entity") impactFx: EntityId | null = null;
  @serializeField("asset") characterPrefab: ScriptAssetRef | null = null;
  @serializeField("asset") boltPrefab: ScriptAssetRef | null = null;
  @serializeField("asset") avatarPrefab: ScriptAssetRef | null = null;
  @serializeField("asset") redAvatar: ScriptAssetRef | null = null;
  @serializeField("asset") blueAvatar: ScriptAssetRef | null = null;
  @serializeField("asset") greenAvatar: ScriptAssetRef | null = null;
  @serializeField("asset") yellowAvatar: ScriptAssetRef | null = null;
  @serializeField("asset") purpleAvatar: ScriptAssetRef | null = null;
  @serializeField("asset") tealAvatar: ScriptAssetRef | null = null;
  @serializeField("asset") pinkAvatar: ScriptAssetRef | null = null;
  @serializeField("asset") brownAvatar: ScriptAssetRef | null = null;
  private runtime: ArenaRuntime | null = null;

  onAwake(ctx: ScriptContext) {
    const avatars = [this.avatarPrefab, this.redAvatar, this.blueAvatar, this.greenAvatar, this.yellowAvatar, this.purpleAvatar, this.tealAvatar, this.pinkAvatar, this.brownAvatar];
    if (!this.characterPrefab || !this.boltPrefab || avatars.some(asset => !asset)) {
      ctx.log.warn("TPS Prefab bindings are incomplete");
      return;
    }
    this.runtime = new ArenaRuntime(globalThis.MELan, new PrefabPool(this.characterPrefab, MAX_BOTS + 1), avatars.flatMap(asset => asset ? [new PrefabPool(asset, 1)] : []), new PrefabPool(this.boltPrefab, MAX_BOTS + 1), this, id => {
      const avatar = this.gameObject.resolve(id).getComponent(TpsAvatar);
      return avatar?.pivot && avatar.model && avatar.muzzle ? { pivot: avatar.pivot, model: avatar.model, muzzle: avatar.muzzle } : null;
    }, body => this.gameObject.resolve(body).getComponent(CharacterController3D));
  }

  onFixedUpdate(ctx: ScriptContext, dt: number) { this.runtime?.fixedUpdate(ctx, dt); }

  onUpdate(ctx: ScriptContext, dt: number) { this.runtime?.update(ctx, dt); }

  onDestroy(ctx: ScriptContext) { this.runtime?.dispose(ctx); }
}
