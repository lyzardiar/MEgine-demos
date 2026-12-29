export type Role = "solo" | "host" | "client";

export const ROLES: Role[] = ["solo", "host", "client"];
export const RULES = [0, 1, 3, 5, 10];
export const KILL_LIMIT = 40;
export const PORT = 39841;
export const MAX_GUESTS = 3;

export const SPAWN_PADS = [
  [133, 103, Math.PI], [133, 133, 0], [109, 102, -2.36], [155, 134, 0.79],
  [113, 132, 2.36], [154, 103, -0.79], [106, 117, -Math.PI / 2], [158, 117, Math.PI / 2], [126, 128, Math.PI],
];
export const MAX_BOTS = SPAWN_PADS.length - 1;
