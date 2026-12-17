/**
 * Cotes d'une breadboard pleine taille 830 points, en millimètres.
 *
 * Toute la scène est en millimètres : 1 unité Three.js = 1 mm. La face supérieure
 * de la planche est le plan y = 0, le corps s'étend vers les y négatifs. Les pièces
 * posées sur la planche vivent donc en y positif.
 */

/** Pas de la grille. 0,1 pouce. */
export const PITCH = 2.54;

/**
 * Écart entre les rangées `e` et `f`, de centre à centre. 0,3 pouce : c'est
 * l'entraxe d'un boîtier DIP, et c'est ce qui rend l'enjambement possible.
 */
export const RAVINE_SPAN = 7.62;

export const ROWS = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"] as const;
export type Row = (typeof ROWS)[number];

/** Les deux demi-planches : `a`–`e` et `f`–`j`, électriquement indépendantes. */
export const UPPER_ROWS = ["a", "b", "c", "d", "e"] as const;
export const LOWER_ROWS = ["f", "g", "h", "i", "j"] as const;

export const COLUMNS = 63;

/** Adafruit Perma-Proto Full (#1606): same ravine grid as MB102, 30+30 columns (not 63). */
export const PERMA_FULL_COLUMNS = 60;

export const BOARD_LENGTH = 165.1;
export const BOARD_DEPTH = 54.4;
export const BOARD_HEIGHT = 8.5;

/** Profondeur visible d'un trou. */
export const HOLE_DEPTH = 3.2;
/** Ouverture moulée, environ la moitié du pas. */
export const HOLE_SIDE = 1.25;

/** Largeur de la gorge centrale, plus étroite que l'entraxe e↔f. */
export const RAVINE_CHANNEL_WIDTH = 3.3;
export const RAVINE_CHANNEL_DEPTH = 1.6;

/** 50 trous par rail, en 10 groupes de 5 séparés par deux pas. */
export const RAIL_HOLES = 50;
export const RAIL_GROUP_SIZE = 5;
export const RAIL_GROUP_GAP = 2 * PITCH;

/** De la rangée `a` au trou de rail le plus proche. */
export const RAIL_TO_MAIN = 2 * PITCH;
/** Entre la ligne `+` et la ligne `−` d'une même paire. */
export const RAIL_PAIR_SPACING = PITCH;

export const COLOR_PLASTIC = 0xeae3d6;
export const COLOR_PLASTIC_DARK = 0xd8cfbe;
export const COLOR_HOLE = 0x1a1711;
export const COLOR_CLIP = 0xb9ab8e;
export const COLOR_RAIL_PLUS = 0xc0392b;
export const COLOR_RAIL_MINUS = 0x2c5aa0;
