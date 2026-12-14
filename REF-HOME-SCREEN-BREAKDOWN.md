# REFERENCE BREAKDOWN — "RAT with a GUN" update trailer
### Frame-by-frame teardown → what we copy into INK STRIKER

**Source:** `RemiDev_-_So_i_got_thousands_of_feedback_on_my_game_most_were_requesting_for_gJgHYW.mp4`
**Specs:** 1920×1080, 60 fps, 30.00 s, H.264
**Method:** frames sampled at 2 fps (0–30 s) + full-res stills at every screen change, then cropped
per UI region. All timings below are from the sampled frames, so ±0.25 s.
**Extracted stills:** `shots/ref/` (`sheet_0…4.png` = contact sheets, `key-*.jpg` = full-res,
`crop-*.png` = UI regions).

---

## 1. Timeline map

| Time | Screen | What happens |
|---|---|---|
| 0.0 – 2.0 s | **"YOUR RAT."** | Gameplay montage. Rat firing, 3 different outfits flash past (blue+orange, red+blue, yellow cap). Grass particles, muzzle flash, damage numbers. |
| 2.0 – 2.4 s | **"YOUR STYLE."** | Same montage, second text beat. This is a 2-shot hook before the menu. |
| 2.5 s | **transition** | Montage fades, menu UI slides up. |
| **2.6 – 3.1 s** | **HOME PAGE** | Full menu. Live 3D background, centre card, bottom tab bar, "NEW: CUSTOMIZE!" banner. **← the screen you asked for** |
| 3.0 – 3.4 s | **CUSTOMIZE reveal** | Card + tabs clear away, rat snaps to centre front-facing on a clean backdrop, 3D preview fills the screen. |
| 3.5 – 4.0 s | **PAINT ANYTHING** | Right-side paint panel slides in. Title card pops top-left. |
| 4.0 – 11.5 s | **PAINT ANYTHING** | Painting the shirt: fill bucket → blue torso, gold belly patch, blue stripes on sleeves. Brush size changes, colour changes, undo. Rat rotates via drag bracket. |
| 11.5 – 16.0 s | **20 HATS** | Hats tab. 2-col grid of hat cards with prices. Tapping one live-equips it on the 3D rat. |
| 16.0 – 22.0 s | **20 OUTFITS** | Clothes tab. Outfit cards (shirt, tuxedo, knight armour, dress, santa suit, royal cape). Live try-on. |
| 22.0 – 23.0 s | **BUY WITH CHEESE** | Purchase flow: item price panel + BUY button, currency = cheese slices. |
| 23.0 – 27.0 s | **SHOW IT OFF** | Back in gameplay with the new cape + crown. Rat shooting, big muzzle flash, gold damage numbers, coloured grass glow. |
| 27.0 – 30.0 s | **END CARD** | "RAT with a GUN" logo lockup + "UPDATE OUT NOW · PLAY FREE". |

**Structure lesson:** hook (2 s of gameplay) → menu → customise → **show the result in gameplay**
→ logo. The customise screen is *bookended* by gameplay so the player sees why it matters.

---

## 2. HOME PAGE — the screen to copy (2.6 – 3.1 s)

### 2.1 Layout

```
┌──────────────────────────────────────────────────────────────────────┐
│ (22) ▓▓▓▓▓░░░░ 402/11.2K                                  🧀 48.2K   │  top bar
│                                                                      │
│ ┌────┐                                          ┌─────────────────┐  │
│ │Join│                                          │  RAT with a GUN │  │
│ │ us │        [ live 3D backyard scene ]        │ ─────────────── │  │
│ │20s │        rat idles, grass sways,           │ ◀ 1.The Backyard▶│  │
│ └────┘        particles drift                   │ ① ② ③ ④ ⑤ … ⑬  │  │
│ ┌────┐                                          │ Cleared. A very │  │
│ │Feed│                                          │ large pigeon…   │  │
│ │back│                                          │ ┌────┐ ┌─────┐  │  │
│ └────┘                                          │ │Max │ │Cheese│  │  │
│                                                  │ │Wave│ │Bonus │  │  │
│ ┌──────────────┐                                 │ │0/20│ │ x1.0 │  │  │
│ │🖌 Customize! │ NEW                             │ └────┘ └─────┘  │  │
│ └──────────────┘                                 │ ┌────┐ ┌─────┐  │  │
│                                                  │ │1 R-T│ │2 Em │  │  │
│                                                  │ └────┘ └─────┘  │  │
│                                                  │ ┌─────────────┐ │  │
│                                                  │ │    PLAY     │ │  │
│                                                  │ └─────────────┘ │  │
│                                                  └─────────────────┘  │
│   ╔═══════════╗ NEW: CUSTOMIZE!  (big, animated, lower-left)          │
│ ┌────────┬────────┬────────┬────────┬────────┐                        │
│ │Armory  │  Rat   │BATTLE ●│ Goals  │Settings│   ← bottom tab bar     │
│ └────────┴────────┴────────┴────────┴────────┘                        │
└──────────────────────────────────────────────────────────────────────┘
```

### 2.2 The centre card — anatomy (measured from `crop-card-zoom.png`)

| Part | Detail |
|---|---|
| Container | cream `#f3ead4`, **thick dark-brown border `#4a3527` ≈ 7 px**, radius ≈ 26 px, soft drop shadow, width ≈ 30 % of screen, vertically centred, offset right of centre |
| **Title** | `RAT` cream `#e8dcc0` + `with a` small white + `GUN` gold `#f5b942`. All words carry a thick dark outline (~5 px) and a slight upward tilt. Different sizes per word — it reads as a logo, not a heading |
| **Level row** | `◀` white rounded-square button · green pill `#a8dd8f` with dark-green border, bold dark text `1. The Backyard` · `▶` button |
| **Progress dots** | 12 numbered circles on row 1, 13th centred on row 2. Current = orange `#ff9a3c` fill; the rest pale green `#d8f0c8`, all with a dark ring. Numbers inside, ~10 px |
| **Description** | one line, bold, dark: `Cleared. A very large pigeon, and Mr. Whiskers.` |
| **Stat boxes** ×2 | dark brown `#4a3527`, radius 14 px, white bold label on top (`Max Wave`), **big centred icon** (trophy / cheese), big white value below (`0 / 20`, `×1.0`) |
| **Equip slots** ×2 | slot 1 = white card, dark circle badge `1`, gun thumbnail, name `Rat-a-Tat`; slot 2 = **dashed** border on cream, badge `2`, `Empty`. Dashed = empty is the readable convention |
| **PLAY** | full-width green `#57c85a`, dark border, white text with dark outline, ~64 px tall — by far the biggest control on screen |

### 2.3 Chrome around the card

- **Top-left:** circular level badge `22` (dark) + thin XP bar with `402 / 11.2K` label.
- **Top-right:** currency pill — icon + `48.2K`, cream pill with dark border.
- **Left rail:** two square buttons with icon + tiny label + sub-label (`Join us! / 20 sec`, `Feedback`) — social/utility actions, deliberately small so they never compete with PLAY.
- **Bottom-left:** pink/purple `Customize` button with brush icon and a red `NEW` flag rotated on its corner.
- **Bottom tab bar:** 5 cream tabs, icon over label, `BATTLE` active = **gold `#f5c518` fill, raised, slightly larger, with a target icon**. Inactive tabs are flat cream.
- **Big animated text:** `NEW: CUSTOMIZE!` — white + red words, thick ink outline, ~90 px, sitting over the scene and animating in with a slide/scale.

### 2.4 What makes it feel "premium"

1. **The background is the game itself**, running live and idle — not a painting. The rat breathes,
   grass sways, particles drift. This single choice does most of the work.
2. **One focal column.** Everything important is in the centre card; everything else is smaller,
   flatter and pushed to the edges.
3. **Exactly one gold element per zone** (the active tab, the GUN word, the currency pill). Gold =
   "this is the thing".
4. **Big button wins.** PLAY is ~3× the area of any other control.
5. **Chunky ink outlines everywhere** — every card, pill, icon and glyph has a dark border. No
   element floats without an outline.

---

## 3. CUSTOMIZE — the three tabs (3.5 – 23 s)

### 3.1 Shared shell
- Rat preview: centred, front-facing, full height, on a clean plate; **the model is live 3D** and
  re-renders on every change.
- Right panel: cream card, dark border, ~22 % screen width, full height minus margins.
- Tab strip on top of the panel: `🖌 Paint` | `🎩 Hats` | `👕 Clothes`. Active tab = **gold fill +
  white icon plate**, inactive = cream.
- Bottom of panel: `Undo` · `Paint all` · `Reset`.
- Bottom-left help chip: `Click and drag on your rat to paint. Drag bracket to turn it.`
- Title card top-left, huge: `PAINT ANYTHING` → `20 HATS` → `20 OUTFITS` → `BUY WITH CHEESE`.
  The number is always the **inventory count** and always in gold.

### 3.2 PAINT tab
| Row | Contents |
|---|---|
| Tools | `Brush` (active white card), `Fill Bucket` (yellow active state), `Eraser` |
| Size | label `Size` + 3 circles, selected has a gold ring |
| Palette | 3-col grid, ~7 rows: greys/whites → browns → reds → greens → teals → purples. Each swatch is a rounded square with a dark border |
| Actions | `Undo` `Paint all` `Reset` |

**Key interaction:** drag on the 3D model to paint (brush raycasts onto the mesh), a **rotation
bracket** under the rat lets you turn it without leaving paint mode. That dual-purpose drag is the
whole feature — paint *and* rotate with the same gesture zone.

### 3.3 HATS tab
- Header card: `Hats` + subtitle `Tap one to try it on. Looks only…`
- Grid 2 (probably 3 on wide) columns of item cards:
  `icon plate` → `name` → `price with cheese icon` **or** green `Wearing` pill when equipped.
- Selected card gets a **thick orange/gold border**.
- `None` is the first card (⊗ icon) so the player can always un-equip.
- Tapping = instant live try-on, no confirm. Buying is a separate explicit action.

### 3.4 CLOTHES tab
Same card grammar, outfit thumbnails are little rat renders wearing the outfit (not flat icons) —
this is what sells the item. Includes full-body outfits (tuxedo, knight, dress, santa, royal cape).

### 3.5 Purchase flow
Item card → price panel with cheese amount → `BUY` button in gold. Currency = cheese slices, shown
with the same icon everywhere (top bar, item cards, price panel) so value reads instantly.

---

## 4. Design system extracted

### 4.1 Colour tokens
| Token | Hex | Where |
|---|---|---|
| `panelCream` | `#f3ead4` | every card / panel background |
| `panelCreamDim` | `#e6d9bd` | inset areas, icon plates |
| `borderInk` | `#4a3527` | all borders (thick, 5–7 px) |
| `ink` | `#241a2e` | text outlines, icon strokes |
| `gold` | `#f5c518` | active tab, currency, CTA highlights, key noun |
| `goldDeep` | `#e0a800` | gold gradient bottom |
| `greenGo` | `#57c85a` | PLAY / BUY confirm |
| `greenSoft` | `#a8dd8f` | level pill fill |
| `orangeHot` | `#ff9a3c` | current node, selection border |
| `redFlag` | `#e8483f` | NEW badge, emphasis word |
| `priceInk` | `#4a3527` | price text |

### 4.2 Type
- All bold/black weights. **No light text anywhere.**
- Every text run has a dark outline or sits on a dark/light plate for contrast.
- Hierarchy by **size + colour**, never by opacity: 90 px title → 34 px card title → 22 px labels →
  16 px sub-labels.
- Numbers are always bigger than their labels.

### 4.3 Shape
- Radius: cards 26 px, buttons 16 px, swatches 12 px, pills 999 px.
- Borders: 5–7 px, dark, on **everything**.
- Shadows: soft, dark, no colour.

### 4.4 Motion (estimated from frame deltas)
| Element | Animation |
|---|---|
| Title cards | pop in: scale 0.85→1 + opacity, ~250 ms, slight overshoot |
| Panel | slides in from the right, ~300 ms ease-out |
| Tabs | active tab lifts ~4 px and grows ~6 % |
| Big overlay text | slides in from left + settles, ~400 ms |
| Item try-on | instant model swap, no transition (feels responsive) |
| Background | continuous idle: sway, drift, breathing |

---

## 5. What we build in INK STRIKER

Three deliverables, in this order. Each maps onto code that already exists.

### 5.1 HOME PAGE (new) — `src/ui/home.ts`
**Layout (our version):**
```
┌─────────────────────────────────────────────────────────────┐
│ [LVL] XP bar              INK STRIKER              [coins]  │
│                                                             │
│  ┌────────┐        live 3D snowy pitch, players       ┌───┐ │
│  │ Daily  │        idling, snow drifting, keeper       │   │ │
│  │  READY │        bouncing, crowd sway                │   │ │
│  └────────┘                                           │   │ │
│                                                 ┌─────┴───┐ │
│                                                 │ SEASON  │ │
│                                                 │ ◀ 2/4 ▶ │ │
│                                                 │ ●●○○    │ │
│                                                 │ W1 D0 L1 │ │
│                                                 │ ┌─────┐ │ │
│                                                 │ │KIT  │ │ │
│                                                 │ └─────┘ │ │
│                                                 │ [ PLAY ]│ │
│                                                 └─────────┘ │
│  ┌───────────┐                                              │
│  │ CUSTOMIZE │ NEW                                          │
│  └───────────┘                                              │
│ ┌────────┬────────┬────────┬────────┬────────┐              │
│ │ SEASON │  KIT   │  PLAY  │ STATS  │SETTINGS│              │
│ └────────┴────────┴────────┴────────┴────────┘              │
└─────────────────────────────────────────────────────────────┘
```
- **Live 3D background:** reuse the existing pitch + 8 players; add an idle mode (slow orbit camera,
  players breathing, snow particles). This is the single highest-impact piece.
- **Card** with: season progress `◀ 2/4 ▶`, 4 dots, W/D/L record, current kit thumbnail, big PLAY.
- **Bottom tabs:** SEASON · KIT · PLAY(active) · STATS · SETTINGS.
- **Gold rule:** active tab + PLAY only.

### 5.2 SCORECARD (post-match) — extend `src/ui/hud.ts` or new `src/ui/scorecard.ts`
Our match already produces score, possession, shots. Card layout:
```
┌──────────────────────────────────┐
│           FULL TIME              │
│       INK BLUE   3 – 2   FROST   │
│  ┌──────────┐  ┌──────────┐      │
│  │ POSSESSION│ │  SHOTS   │      │
│  │   58 %    │ │  11 / 7  │      │
│  └──────────┘  └──────────┘      │
│  ┌──────────┐  ┌──────────┐      │
│  │ TOP SCORER│ │   MVP    │      │
│  │  PARVVVV  │ │  RONNY   │      │
│  └──────────┘  └──────────┘      │
│  [ NEXT MATCH ]   [ MENU ]       │
└──────────────────────────────────┘
```
- Reuse the same card grammar (cream/ink card, dark stat boxes, one green CTA).
- Animate: card drops in 250 ms, numbers count up, bars fill left→right.
- Season mode: after the card, `NEXT MATCH` continues the run (already wired via `awaitingSeasonNext`).

### 5.3 JERSEY / KIT CUSTOMIZER — `src/ui/kitEditor.ts`
We already have 4 kits (`INK BLUE`, `FROST`, `GOLD LEAF`, `OBSIDIAN`) tinting the blue team. Upgrade:
| Row | Contents |
|---|---|
| Tabs | `Kit` · `Badge` · `Boots` |
| Pattern | `Solid` / `Stripes` / `Hoops` / `Sash` / `Half` (paint the shirt texture procedurally) |
| Palette | 24 swatches, 2 colours (shirt + trim) |
| Number | 1–99 picker + name plate |
| Actions | `Undo` `Random` `Reset` |
| Preview | live 3D player, auto-rotating, in the card |

- Implement as a **canvas texture per team** (`makeKitTexture(pattern, c1, c2, number)`) fed into the
  existing cel material's `map` — no new assets, matches the current pipeline.
- Persist to `localStorage` through `src/game/progress.ts`.

### 5.4 SETTINGS tab — `src/ui/settings.ts`
`Master / SFX / Music` sliders · `Camera` (follow/zoom) · `Controls` (keyboard/touch) ·
`Difficulty` (already `SkillProfile.setDifficulty`) · `Reset progress`.

---

## 6. Copy / do-not-copy

**Copy**
- Live 3D idle background behind a static menu card.
- One cream card, thick ink border, everything else smaller at the edges.
- Gold reserved for "the active/valuable thing".
- Item cards: icon plate → name → price or `Wearing` pill.
- Instant live try-on; buying is a separate, explicit step.
- Big title cards naming the count (`20 HATS`).

**Do not copy**
- The rat's grey/beige UI palette — ours is violet/gold/cream (`src/render/palette.ts`).
- Rounded-cartoon font — we use our condensed broadcast type.
- Cheese currency — ours is coins/flags from `progress.ts`.
- Any sexualised/anime outfit direction — keep kits football-appropriate.

---

## 7. Build order (recommended)

1. **Home page shell + live background** — biggest visual payoff, no new gameplay.
2. **Scorecard** — closes the match loop, reuses existing stats.
3. **Kit customizer** — the "jersey design change" ask; procedural texture, no assets.
4. **Settings** — quick, mostly wiring existing options.

Each step must keep `npm run typecheck`, `npm run build`, `probe.mjs` (19/19) and
`keeper-check.mjs` (13/13) green.

---

## 8. Shipped (2026-12-14)

All four screens are in the game, in `src/ui/menu/`:

| Reference idea | What shipped |
|---|---|
| Live 3D background behind a static card | Home orbits a **hero shot** of the human player at a third-person distance; the kit locker uses a **fixed 3/4 studio camera with the player turning on the spot**, ring-lit and undimmed |
| One cream card, thick ink border, gold = the active thing | `menu.css` design system: layered cream board, gold level badge, glossy XP, chunky 3D buttons, gold active tab, sweeping CTA gloss |
| Big animated headline (`NEW: CUSTOMIZE!`) | `menu.banner()` — white + gold with an ink stroke, slides in on first menu open |
| Item cards: icon → name → price/Wearing | Kit locker tiles (stripes preview, OWNED / WIN n), colour swatches, SHIRT/SHORTS/SOCKS part selector |
| Instant live try-on | Colour picks retint the **actual 3D character** immediately (`setCelColor`), not a thumbnail |
| One big CTA | PLAY in the card, PLAY in the locker, NEXT MATCH on the scorecard |
| Post-run summary | Scorecard: verdict pill, score, 4 KPI boxes, kit-unlock ribbon, NEXT MATCH / MENU |

Two things the reference did not have, added because our game needed them:
a **career stats** screen (totals + last 8 results) and a **settings** screen
(volume, camera, difficulty, hints, two-tap progress reset).

Typography: the reference's rounded display face is matched with **Baloo 2**
(variable, latin, 32 KB, bundled — no runtime network), used by both the DOM
menu and the canvas HUD so the game reads as one product.
