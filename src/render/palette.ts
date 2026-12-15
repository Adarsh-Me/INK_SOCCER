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
 *
 * Lighting notes (task-4): values were tuned as one key/fill system, not as
 * isolated colours —
 *  - key light is warm (sun/sunGlow); shadows lean into a deeper violetShadow
 *    so lit snow and shaded snow separate in value AND hue;
 *  - snowMid deliberately equals the pitch texture's base snow (#ddd5f2) so
 *    the far snowfield and the pitch meet without a value seam: both are
 *    that base multiplied by the cel shader's snowLitSoft band;
 *  - snowDeep / snowLitSoft / snowHighlight are the authored cel band colours
 *    for white/snow materials (see buildRamp in celMaterial.ts);
 *  - rimCool is the cool sky-side rim that balances the warm sun-side rim.
 * Every pre-existing key is kept; only values were adjusted and a few
 * shader-only keys were added.
 */

import * as THREE from 'three';

export const HEX = {
  ink: 0x17121f,
  inkSoft: 0x2a2039,
  violetShadow: 0x3c2f68,
  paper: 0xf8eed8,
  snowLit: 0xf7f3ff,
  snowMid: 0xddd5f2, // = pitch texture base, so far snowfield meets pitch seamlessly
  snowShade: 0xa093d3,
  // Cel band tones for white/snow materials (derived ramp, see celMaterial.ts):
  snowDeep: 0x655a90, // deepest violet snow shadow
  snowLitSoft: 0xe9e5f8, // lit-snow band (multiplicative; pitch map rides this)
  snowHighlight: 0xfff4e2, // warm sunlit snow / key band
  rimCool: 0xc8ccff, // cool sky-side rim (warm sun-side rim is `sun`)
  linePurple: 0x3d2b63,
  stripePurple: 0xb0a0d8,
  skyZenith: 0x35549c,
  skyUpper: 0x5c86c9,
  skyHorizon: 0xf7a8b8,
  skyBelow: 0x7d6aa8,
  sun: 0xfff0c2,
  sunGlow: 0xffbe6e,
  cloudLit: 0xfff2dc,
  cloudMid: 0xe8d8ec,
  cloudShade: 0x857ab8,
  pine: 0x2c6449,
  pineDark: 0x1b363a,
  autumn: 0xf0802f,
  autumnRed: 0xd14438,
  rock: 0x696184,
  rockDark: 0x37314f,
  trunk: 0x543c2b,
  teamBlue: 0x2368ee,
  teamBlueDark: 0x17339e,
  teamRed: 0xea3338,
  teamRedDark: 0x9c1f30,
  gkYellow: 0xffc22e,
  skin: 0xf8bd92,
  skinShade: 0x7c4356,
  hairDark: 0x221a30,
  white: 0xffffff,
  black: 0x1f1629,
  gold: 0xffc23c,
  pinkTrail: 0xff5fa8,
  warn: 0xff5a5a,
  grassLineGlowBlue: 0x3fb4ff,
  grassLineGlowPink: 0xff6fbe,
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
