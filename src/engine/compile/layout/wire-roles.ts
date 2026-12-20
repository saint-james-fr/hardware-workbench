/** Rôles de fil pour la couleur dérivée du net (pas de dépendance Three.js). */
export const WIRE_ROLE_NAMES = ['vcc', 'gnd', 'signal', 'clock', 'data', 'spare', 'white'] as const;
export type WireRole = (typeof WIRE_ROLE_NAMES)[number];
