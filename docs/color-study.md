# Colour study — from lavender dusk to golden-hour alpine

Research notes and the applied palette pass (small, measurable, art-directed).

## 1. What the research says

Sources (fetched with the TinyFish CLI, Dec 2026):

- *Color Theory for Game Art: The Production Application Guide* — <https://nastyrodent.com/color-theory-for-game-art/>
- *Color Theory in Game Art: Lessons From Our Projects* — <https://tdgamestudio.com/blog/color-theory-in-game-art-lessons-from-our-projects>
- *Why your game's colors look muddy: limited palettes, hue shifting and three more color palette tricks* — <https://aigamedev.ai/tutorials/game-color-palette-hue-shifting>
- *Pixel art color palette: hue shifting and a richer forest* — <https://cobomakesgames.com/blog/pixel-art-color-palette>
- *Material & Rendering* (Highrise art guide, shadow saturation) — <https://create.highrise.game/learn/designer-resources/artguides/material>

Distilled rules that mattered here:

1. **Value first, hue second.** A scene reads by light/dark structure; a strong grayscale survives any palette, a weak one is hidden by colour. Keep the focal mass (pitch/play) mid-high value, silhouettes darker and separated.
2. **Hue-shifted ramps.** Do not just add black/white: lighter steps warm toward yellow, darker steps cool toward blue. Shadows stay *coloured* (never grey) and the darkest colour is tinted, not pure black. Same rule for snow, trees, rock, metal.
3. **Warm key, cool fill.** Sunlight is warm → lit surfaces lean warm (cream gold); shade is lit by the sky → leans cool (azure blue). That contrast is what makes cheap flat shading look "lit".
4. **Limited palette + one complementary accent.** World hues should be few and coherent (blue/cream/teal); the player and the things to act on carry the complementary accents (vivid team blue, saturated red, gold UI).
5. **Environment must not out-saturate the actors.** Values and saturation should reserve the purest colour for the characters; the world can be colourful but should sit 20–30 % behind the players.
6. **Warm/cool contrast tells location and time.** A warm ground under a cool sky immediately reads as sunset and gives depth without extra geometry.
7. **Check in grayscale.** The play (ball, players, lines, HUD) must still separate from the snow in value; we measured relative luminance of the pitch, lines and kits before choosing the final steps.
8. **Tinted outlines.** Outlines in the material's own dark family (deep navy / deep teal) instead of pure black read richer and keep objects part of the scene.

## 2. Diagnosis of the previous palette (before)

Sampled from `shots/beauty/03-chase.png` at 1280×720:

| element | sampled sRGB | note |
|---|---|---|
| pitch mid | `#ae9fde` | lavender, low saturation, mid value |
| pitch far | `#ddd5f2`–ish | same hue family as the sky → no warm/cool split |
| cloud | `#e8d8ec` | lavender white, almost same value as sky |
| sky mid | `#5c86c9` → `#f7a8b8` | pink horizon + violet shadow everywhere |
| shadow tint (`violetShadow`) | `#3c2f68` | one violet family for snow, rock, stands, cage |
| crowd | muted 24 % toward `#8f86b4` | grey-violet wash |

Result: everything sat in one cool violet/blue family at similar value; the warm sun existed only as a pale cream and team colour was the only saturated note. It read "pastel dusk", not "rich".

## 3. The new direction — golden-hour alpine

One clear story: **low amber sun on cream snow, cobalt sky, azure shadows, vivid team accents.**
World hue family = blue (sky, mountains, shadow) + cream (snow, lit stone); accent = gold/orange (sun, lamps, autumn trees, UI) and the team colours (electric blue `#1f6bff`, red `#ff3d30`).

### 3.1 Palette table (`src/render/palette.ts`)

| key | before | after | why |
|---|---|---|---|
| `snowMid` (= pitch base) | `#ddd5f2` | `#f7f2ea` | neutral warm snow albedo; pitch and far field stay seamless |
| `snowLitSoft` (band 2 multiplier) | `#e9e5f8` | `#fff8f1` | multiplies the base → warm cream-lit snow, not violet |
| `snowHighlight` (key band) | `#fff4e2` | `#fffcf6` | warm-white top band |
| `snowLit` | `#f7f3ff` | `#fffbf3` | snow caps/banks move to warm white |
| `snowShade` (band 1) | `#a093d3` | `#93aadf` | cool azure shade, hue-shifted away from the lit side |
| `snowDeep` (band 0) | `#655a90` | `#3a5798` | deep saturated azure shadow (not grey, not violet) |
| `violetShadow` (shadow tint, name kept) | `#3c2f68` | `#2f4c96` | one blue shadow family for every derived ramp |
| `rimCool` | `#c8ccff` | `#9fc0ff` | sky-side rim reads against warm snow |
| `ink` / `inkSoft` | `#17121f` / `#2a2039` | `#131824` / `#242b3d` | deep navy outlines instead of plum |
| `linePurple` (pitch lines) | `#3d2b63` | `#2a4a8f` | crisp royal-blue lines on cream snow (value contrast + hue accent) |
| `skyZenith` | `#35549c` | `#1a3fa8` | rich cobalt top band |
| `skyUpper` | `#5c86c9` | `#2e78da` | bright azure |
| `skyMid` (new key) | *(derived, muted periwinkle)* | `#6aa9ec` | explicit clear azure band under the upper sky |
| `skyHorizon` | `#f7a8b8` | `#ffab55` | gold-peach sunset horizon (the warm side of the contrast) |
| `skyBelow` | `#7d6aa8` | `#7a6a8c` | warm dusk below-horizon |
| `sun` / `sunGlow` | `#fff0c2` / `#ffbe6e` | `#fff4cf` / `#ff9b3f` | hotter amber halo around the cream disc |
| `cloudLit` / `cloudMid` / `cloudShade` | `#fff2dc` / `#e8d8ec` / `#857ab8` | `#fff5e2` / `#ffd2a4` / `#897cb8` | peach-lit clouds, cool violet cloud shade |
| `pine` / `pineDark` | `#2c6449` / `#1b363a` | `#2c7d54` / `#1a4a45` | saturated evergreen + deep teal shade |
| `autumn` / `autumnRed` | `#f0802f` / `#d14438` | `#ff8a2b` / `#ee4a33` | warm orange/red foliage accent |
| `rock` / `rockDark` | `#696184` / `#37314f` | `#6d6a9c` / `#34416e` | blue-violet mountains against the gold sky |
| `trunk` | `#543c2b` | `#6a4630` | warmer bark |
| `teamBlue` / `teamBlueDark` | `#2368ee` / `#17339e` | `#1f6bff` / `#1238b8` | electric blue accent |
| `teamRed` / `teamRedDark` | `#ea3338` / `#9c1f30` | `#ff3d30` / `#a81f2b` | hot vermilion accent |
| `grassLineGlowBlue` / `Pink` | `#3fb4ff` / `#ff6fbe` | `#2fc4ff` / `#ff6fa8` | vivid touchline glow |
| `paper` | `#f8eed8` | `#fff8ee` | warm white (HUD paper / numbers) |
| `black` | `#1f1629` | `#151a26` | tinted navy black |

### 3.2 Dependent ramps and assets retuned to the same rules

- **Pitch texture** (`src/render/textures.ts`): base `#ddd5f2` → `#f7f2ea`; mowing stripe `#bfb1e4` → `#e8dfcf`; every violet shadow rgb (`74,63,107` / `90,74,140` / `122,106,168` / `179,168,217`) → blue family (`47,74,126` / `58,96,158` / `84,120,176` / `160,186,228`); worn halos, scuffs and speckles retinted; ball seam navy.
- **Sky** (`src/render/sky.ts`): uses the new `PAL.skyMid` for its mid band; the afterglow/halo math is unchanged and now mixes gold→amber around the sun. Moon halo/limb stay on the new cloud palette.
- **Mountains and snow caps** (`src/world/world.ts`): four ramps retuned from violet to indigo→azure rock with warm sunlit top steps; caps `#8fa8db → #cdd8ef → #fff4e0 → #ffffff`.
- **Stadium** (`src/world/stadium.ts`): concrete / snow / dark ramps retuned (blue-slate concrete, cream snow, navy dark); crowd re-saturated — only 14 % toward slate instead of 24 % toward violet — so the stands are vivid but still sit behind the players; ad-board ink/cream/gold/blue/red constants and the 16-swatch atlas brightened; board design sequence already balanced earlier.
- **Goal dressing** (`src/world/goalDetail.ts`): frame/cage/snow/team ramps and the net tint retuned to the same blue-cream-gold system.
- **FX** (`src/render/puffs.ts`, `src/fx/debris.ts`, `src/fx/fx.ts`): snow clods and chunks use the new snow ramp (cream lit, azure shade); team-coloured bursts use the new team accents.
- **UI**: `src/ui/hud.ts`, `src/ui/menu/*`, `index.html` keep their own charcoal / ice-blue / gold tokens — untouched by this pass.

## 4. Verification

- Sampled before/after at the same chase framing (`shots/menu/color-before-chase.png` vs `shots/beauty/03-chase.png`):
  - pitch mid `#ae9fde` → `#e8d9c3`
  - cloud `#e8d8ec` → `#ffd2a4`
  - sky mid → `#6ba1e4`, mountain → `#3e4a76`, crowd → `#de4f50`
- Screenshots after: `shots/beauty/01-menu-home.png`, `02-kit-showcase.png`, `03-chase.png`, `04-broadcast.png`, `shots/game/goal-wide.png`, `shots/game/game-broadcast.png`, `shots/game/game-chase.png`, `shots/game/goal-*.png`.
- Gates: `npx tsc --noEmit` 0 · `npm run build` OK · probe 19/19 · keeper-check 13/13 · hud-check 21/21 · kit-check OK · menu-qa overflow 0.
- Greyscale check: pitch value ≈ 0.76–0.80 relative luminance; lines `#2a4a8f` ≈ 0.06; kits ≈ 0.18–0.42; ball white/ink. All key gameplay elements still separate in greyscale.

## 5. Known limits / next ideas

- Cold shadows on snow are only visible where a surface faces away from the sun; the flat pitch is uniformly lit by design (the cel band 2). A future pass could add a baked soft shadow gradient near the stands/roof.
- Ball / player contact colours were left as authored (blue-white ribbon, gold ring) so gameplay cues stay stable.
- Fonts and UI contrast were not part of this pass.
