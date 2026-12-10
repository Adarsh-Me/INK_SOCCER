/**
 * INK STRIKER palette — every authored colour in the game, in one file.
 *
 * Authored as sRGB hex (what you pick in a paint program). PAL entries are
 * built with plain `new THREE.Color(hex)`: three's ColorManagement (on by
 * default) converts sRGB -> linear working space at construction. Do NOT add
 * an explicit convertSRGBToLinear() on top — that double-decodes and crushes
 * mid-tones (the Wave-Racer bug this file exists to avoid).
 *
 * Art direction: snowy dusk. Snow is lavender-lit, shadows are chromatic
 * violet (never grey/black), the sky is pink at the horizon under a cobalt
 * zenith, and team colours are the two pure accents on the pitch.
 */

import * as THREE from 'three';

export const HEX = {
  ink: 0x1d1626,
  inkSoft: 0x2f2540,
  violetShadow: 0x4a3f6b,
  paper: 0xf6ead2,
  snowLit: 0xf4f1ff,
  snowMid: 0xdcd6f2,
  snowShade: 0xb3a8d9,
  linePurple: 0x4a3670,
  stripePurple: 0xb9a9dc,
  skyZenith: 0x4a6cb0,
  skyUpper: 0x6f9fd0,
  skyHorizon: 0xf2b8c6,
  skyBelow: 0x8f7fb8,
  sun: 0xfff3cf,
  sunGlow: 0xffcf8a,
  cloudLit: 0xfff5e2,
  cloudMid: 0xe8d8ec,
  cloudShade: 0x9d92c4,
  pine: 0x2f6047,
  pineDark: 0x1f3a3c,
  autumn: 0xe07840,
  autumnRed: 0xc24a3a,
  rock: 0x6a6180,
  rockDark: 0x3e3854,
  trunk: 0x5a4230,
  teamBlue: 0x2b6fe4,
  teamBlueDark: 0x1d3fae,
  teamRed: 0xe23b3b,
  teamRedDark: 0x9e2430,
  gkYellow: 0xffc93c,
  skin: 0xf5c39c,
  skinShade: 0x8a5560,
  hairDark: 0x2a2136,
  white: 0xffffff,
  black: 0x241a2e,
  gold: 0xf2c14e,
  pinkTrail: 0xff5fa8,
  warn: 0xff5a5a,
  grassLineGlowBlue: 0x4db8ff,
  grassLineGlowPink: 0xff7ac2,
} as const;

/** Linear-working-space colours, keyed exactly like HEX. Safe to use in shaders/uniforms. */
export const PAL: Record<keyof typeof HEX, THREE.Color> = Object.fromEntries(
  Object.entries(HEX).map(([k, v]) => [k, new THREE.Color(v)]),
) as Record<keyof typeof HEX, THREE.Color>;

/**
 * Direction TO the sun, low dusk elevation 24 degrees, azimuth from
 * behind-left of the typical chase view (camera looks roughly +X/-Z into
 * play). Long shadows therefore rake toward camera-right/front.
 */
export const SUN_ELEVATION_DEG = 24;

const sunHoriz = new THREE.Vector3(-0.55, 0, -0.35).normalize();
const sunElevRad = THREE.MathUtils.degToRad(SUN_ELEVATION_DEG);
export const SUN_DIR = new THREE.Vector3(
  sunHoriz.x * Math.cos(sunElevRad),
  Math.sin(sunElevRad),
  sunHoriz.z * Math.cos(sunElevRad),
).normalize();

/** '#rrggbb' for canvas/CSS contexts. */
export const css = (hex: number): string => '#' + hex.toString(16).padStart(6, '0');
