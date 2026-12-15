/**
 * INK STRIKER palette — every authored colour in the game, in one file.
 *
 * Authored as sRGB hex (what you pick in a paint program). PAL entries are
 * built with plain `new THREE.Color(hex)`: three's ColorManagement (on by
 * default) converts sRGB -> linear working space at construction. Do NOT add
 * an explicit convertSRGBToLinear() on top — that double-decodes and crushes
 * mid-tones (the Wave-Racer bug this file exists to avoid).
 *
 * Art direction: golden-hour alpine. Snow is lit warm cream by a low amber
 * sun, shadows are chromatic azure (never grey/black), the sky runs from deep
 * cobalt through bright azure to a gold-peach horizon, and the team colours
 * are the two pure accents on the pitch. Re-tuned from the old lavender dusk
 * after a colour study: hue-shifted ramps (warm highlights, cool shade),
 * saturated but limited world hues, vivid accents.
 *
 * Lighting notes (task-4): values were tuned as one key/fill system, not as
 * isolated colours —
 *  - key light is warm (sun/sunGlow); shadows lean into a deeper violetShadow
 *    so lit snow and shaded snow separate in value AND hue;
 *  - snowMid deliberately equals the pitch texture's base snow (#f2e9da) so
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
  ink: 0x131824,
  inkSoft: 0x242b3d,
  // Kept under the historical name (shared uniform / helper reads it): this is
  // the deep azure-blue shadow tint now, not violet.
  violetShadow: 0x2f4c96,
  paper: 0xfff8ee,
  snowLit: 0xfffbf3,
  snowMid: 0xf7f2ea, // = pitch texture base, so far snowfield meets pitch seamlessly
  snowShade: 0x93aadf,
  // Cel band tones for white/snow materials (derived ramp, see celMaterial.ts):
  snowDeep: 0x3a5798, // deepest azure snow shadow
  snowLitSoft: 0xfff8f1, // lit-snow band (multiplicative; pitch map rides this) — warm
  snowHighlight: 0xfffcf6, // warm sunlit snow / key band
  rimCool: 0x9fc0ff, // cool sky-side rim (warm sun-side rim is `sun`)
  linePurple: 0x2a4a8f,
  stripePurple: 0xb9c4e8,
  skyZenith: 0x1a3fa8,
  skyUpper: 0x2e78da,
  skyMid: 0x6aa9ec,
  skyHorizon: 0xffab55,
  skyBelow: 0x7a6a8c,
  sun: 0xfff4cf,
  sunGlow: 0xff9b3f,
  cloudLit: 0xfff5e2,
  cloudMid: 0xffd2a4,
  cloudShade: 0x897cb8,
  pine: 0x2c7d54,
  pineDark: 0x1a4a45,
  autumn: 0xff8a2b,
  autumnRed: 0xee4a33,
  rock: 0x6d6a9c,
  rockDark: 0x34416e,
  trunk: 0x6a4630,
  teamBlue: 0x1f6bff,
  teamBlueDark: 0x1238b8,
  teamRed: 0xff3d30,
  teamRedDark: 0xa81f2b,
  gkYellow: 0xffc22e,
  skin: 0xf8bd92,
  skinShade: 0x7c4356,
  hairDark: 0x221a30,
  white: 0xffffff,
  black: 0x151a26,
  gold: 0xffc23c,
  pinkTrail: 0xff5fa8,
  warn: 0xff5a5a,
  grassLineGlowBlue: 0x2fc4ff,
  grassLineGlowPink: 0xff6fa8,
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
