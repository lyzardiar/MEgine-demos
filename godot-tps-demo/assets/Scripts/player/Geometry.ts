import type { ScriptContext, ScriptTransform, ScriptVec3 } from "../../../scripts/sdk/mengine.d.ts";
import type { Player } from "./Player.ts";

export const ENVIRONMENT_RAY = { layerMask: 1, includeSensors: false };

export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export function offset(a: ScriptVec3, b: ScriptVec3, scale: number): ScriptVec3 {
  return [a[0] + b[0] * scale, a[1] + b[1] * scale, a[2] + b[2] * scale];
}

export function scaled(v: ScriptVec3, factor: number): ScriptVec3 {
  return [v[0] * factor, v[1] * factor, v[2] * factor];
}

export function rotation(yaw: number, pitch = 0): ScriptTransform["rotation"] {
  const cy = Math.cos(yaw * 0.5), sy = Math.sin(yaw * 0.5);
  const cp = Math.cos(pitch * 0.5), sp = Math.sin(pitch * 0.5);
  return [cy * sp, sy * cp, -sy * sp, cy * cp];
}

export function camera(ctx: ScriptContext, p: Player) {
  const blend = p.blend;
  const cy = Math.cos(p.yaw), sy = Math.sin(p.yaw), cp = Math.cos(p.pitch);
  const fwd: ScriptVec3 = [-sy * cp, Math.sin(p.pitch), -cy * cp];
  const shoulder = 0.72 - 0.22 * blend;
  const pivot: ScriptVec3 = [p.pos[0] + cy * shoulder, p.pos[1] + 1.95 - 0.25 * blend, p.pos[2] - sy * shoulder];
  const distance = 3.1 - 0.8 * blend;
  const obstruction = ctx.raycast3D(pivot, scaled(fwd, -1), distance, ENVIRONMENT_RAY);
  const back = obstruction && Number.isFinite(obstruction.toi) ? Math.max(0.05, obstruction.toi - 0.2) : distance;
  return { fwd, origin: offset(pivot, fwd, -back) };
}
