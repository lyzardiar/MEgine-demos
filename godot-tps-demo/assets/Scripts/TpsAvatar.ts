import { Behaviour, component, serializeField } from "@mengine/sdk";
import type { EntityId } from "@mengine/sdk";

@component
export default class TpsAvatar extends Behaviour {
  @serializeField("entity") pivot: EntityId | null = null;
  @serializeField("entity") model: EntityId | null = null;
  @serializeField("entity") muzzle: EntityId | null = null;
}
