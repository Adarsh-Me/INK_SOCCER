# INK GARDEN — Art Style Guide
### Low-poly toon-brutalist cartoon × INK cel-shading

**Status:** approved direction, first shipped in `demo-3d/` (2026-12-14).
**Use this file before building any new scene, character or UI.** Every number here was taken
from the working demo, not from taste — if you change one, update this file in the same commit.

Live proof: `demo-3d/index.html` → `npm run dev` → `http://127.0.0.1:5173/demo-3d/index.html`

---

## 1. The one-sentence look

**Chunky vinyl toys in a bright backyard, drawn with black ink outlines and 4-band cel light** —
the silhouette language of a casual 3D shooter (big heads, tiny bodies, saturated plastic
colours) rendered with the shading language of an ink-and-paper cartoon.

Two references combine, and both are mandatory:

| Reference | What we take |
|---|---|
| Casual 3D wave-shooter trailers (rat + one big gun, blob birds, giant cat boss) | proportions, colour saturation, environment staging, title-card typography |
| INK STRIKER | cel banding, inverted-hull ink outlines, violet shadows, gold+cream HUD accents |

Take either one away and it stops working: realistic shading kills the toy look, and pure
flat-colour low-poly kills the ink identity.

---

## 2. Palette

Authored as plain sRGB hex. **Do not** convert them manually, and do **not** sRGB-encode the
renderer output (see §6 trap #1).

### Core ink + accent (never changes)
| Token | Hex | Use |
|---|---|---|
| `INK` | `#241a2e` | every outline, every text outline, pupil, gun metal shadow |
| `VIOLET` | `#4a3f6b` | the shadow side of every cel ramp — shadows are violet, **never grey** |
| `GOLD` | `#f2c14e` | HUD frames, coins, crowns, muzzle flash warm end |
| `CREAM` | `#fff4d6` | highlights, title text, teeth, stone, paper |
| `WHITE` | `#ffffff` | eye sclera, fence, title word 1 |

### World
| Token | Hex | Use |
|---|---|---|
| `GRASS` | `#5da85c` | lawn base |
| `GRASS_LIGHT` | `#79c47a` | mow stripes, top-lit grass |
| `GRASS_DARK` | `#2f6e45` | grass blades, foliage shadow |
| `SKY` | `#79c4f2` | background + fog colour (they must match) |
| `TREE` | `#3f8f4f` / `#57a85e` | canopy dark / light blob |
| `TRUNK` | `#7a5a38` | trunks, wood, gun stock |
| `HOUSE` | `#6f8fe8` | hero building |
| `ROOF` | `#3d4b8c` | roof, gnome body |
| `WATER` | `#4db8e8` | pond, glass, tank on the gun |
| `MUSHROOM` | `#d94f3d` | cap — the single red accent in every scene |
| `STONE` | `#e8dcc0` → `#cfc3ae` | path, pond rim |
| `FENCE` | `#f2f2f5` | picket fence, always white |

### Characters
| Role | Body | Belly | Accent |
|---|---|---|---|
| Rat hero | `#8a6f5c` | `#c9a582` | pink `#e89aa0` (ears, tail, feet, nose) |
| Bird — common | `#ff8fa0` | `#ffd4d8` | beak `#ff9f2e` |
| Bird — tanky | `#8f7bff` | `#d6ccff` | beak `#ffb02e` |
| Bird — fast | `#39c6c0` | `#d2fff6` | beak `#ff7a2e` |
| Bird — brute | `#5b4bc4` | `#cfc3ff` | gold spike `#f2c14e` |
| Boss | `#ff9f2e` | `#ffe6b0` | crown `#f2c14e` |

**Rule:** at most **one warm accent** (red/orange) per scene region, and **gold is reserved for
player-relevant things** (HUD, pickups, crowns, flash). If gold appears on scenery, the player
stops reading it as important.

---

## 3. Shading recipe

Three layers, in this order. All three are required.

### 3.1 Cel bands — `MeshToonMaterial` + 4-stop gradient

```js
const gradientMap = new THREE.DataTexture(
  new Uint8Array([120, 165, 210, 255]), 4, 1, THREE.RedFormat,
);
gradientMap.minFilter = THREE.NearestFilter;
gradientMap.magFilter = THREE.NearestFilter;
gradientMap.needsUpdate = true;

const mat = (color) => new THREE.MeshToonMaterial({ color, gradientMap });
```

- **Exactly 4 bands.** 3 reads as retro, 5+ reads as smooth and kills the toy feel.
- `NearestFilter` is not optional — linear filtering silently turns the bands back into a gradient.
- Cache materials by colour (`Map<hex, material>`); one material per colour per scene.

### 3.2 Ink outline — inverted hull

```js
function inkify(mesh, scale = 1.09) {
  const hull = new THREE.Mesh(
    mesh.geometry,
    new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide }),
  );
  hull.scale.setScalar(scale);
  mesh.add(hull);
  return mesh;
}
```

| Object size | Hull scale |
|---|---|
| Large props (house, fence, trees) | `1.03` |
| Medium (characters, mushrooms, gun parts) | `1.05` |
| Small details (beaks, spikes, eyes) | `1.08 – 1.09` |

Outline thickness must be **constant in screen space per size class** — a tiny object with a
thin hull disappears, a big object with a thick hull turns into a black blob.

- Outlines are pure `INK`, `MeshBasicMaterial` (unlit) — they never take light.
- Shared geometry: the hull reuses `mesh.geometry`, so the cost is one extra draw call, not memory.

### 3.3 Violet shadow bias

Toon bands are warm; the shading must still feel painted. Environment lights carry the violet:

```js
scene.add(new THREE.HemisphereLight(0xbfe3ff, 0x3f7a49, 0.45)); // sky / grass bounce
const sun = new THREE.DirectionalLight(0xfff3cf, 0.85);         // warm key
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -45; sun.shadow.camera.right = 45;
sun.shadow.camera.top  = 45;  sun.shadow.camera.bottom = -45;
sun.shadow.camera.far  = 90;
```

- **Total light intensity ≈ 1.2–1.4.** Above ~1.5 every saturated colour clips to white and the
  whole frame goes pastel — this was the single biggest bug in the first build.
- Contact shadows are on. Soft PCF, 2048 map, tight ortho box around the play area.

---

## 4. Form language

### Characters
- **Two-sphere minimum:** body + head. Ears/beaks/spikes are separate primitives, never modelled.
- **Sphere ratios:** head ≈ 60 % of body radius (rat: body `r 0.85`, head `r 0.50`), body slightly
  squashed (`scale.y 0.92–1.05`) — never a perfect sphere.
- **Eyes are the character:** white sphere `r ≈ 0.24 × body r` with a black pupil sphere pushed
  forward `0.75 × r`. Big, forward, always visible from the chase camera.
- **Squash and stretch on every hop:** `1 + 0.1 * sin(hopPhase * 2)` on `scale.y`, plus vertical
  `abs(sin(hopPhase)) * 0.7` lift. This is what makes the blobs feel alive.
- **Wings/arms flap independently** of the body: `rotation.z = ±(0.4 + sin(phase) * 0.7)`.
- **Accessories carry the read:** rat = one comically large gun; brute = gold spike; boss = crown.
  One accessory per character, oversized.

### Proportions by role
| Role | Body radius | Height | Notes |
|---|---|---|---|
| Rat hero | 0.85 (squashed ellipsoid) | ≈ 2.5 | gun is ~1.3 long — bigger than the torso |
| Common bird | 0.80–0.85 | ≈ 1.7 | |
| Tank bird | 1.0 | ≈ 2.0 | |
| Brute | 1.3 | ≈ 2.6 | + spike |
| Boss | 3.4 | ≈ 7 | reads as a building, fills the frame |

### Environment staging
Layered depth, each layer in silhouette against the next:
1. **Back wall** — picket fence at `z = -30`, white, with pointed cone tips (`4` segments).
2. **Hero building** — one saturated house (`#6f8fe8`) off-centre, never centred.
3. **Mid props** — pond, mushrooms, gnome, tree blobs.
4. **Playfield** — flat lawn, mow stripes, small stones.
5. **Fog** — `new THREE.Fog(0x79c4f2, 55, 130)` with the **exact same colour as the sky**, so the
   fence dissolves into the horizon and there is no visible seam.

Trees are **two stacked spheres**, never a cone — cones read as "generic low-poly asset pack".

---

## 5. Typography — the title cards

This is the identity signature of the reference, and it is cheap to reproduce.

- **Two weights of colour per card:** white words + gold words. Never one flat colour.
- Gold lands on the **noun that sells**: `ONE BIG GUN` → *BIG*, *GUN*; `GIANT BOSS` → *BOSS*;
  numbers always gold (`13 AREAS`).
- Thick black outline drawn with 8-direction `text-shadow`, not a font effect:

```css
.bw { color:#fff;    text-shadow:-3px -3px 0 #241a2e, 3px -3px 0 #241a2e,
      -3px 3px 0 #241a2e, 3px 3px 0 #241a2e, 0 7px 0 #241a2e; }
.by { color:#ffcf3c; /* same shadow */ }
```

- Sizes: headline `52px / weight 900 / letter-spacing .05em`; sub-line `19px / weight 900 /
  letter-spacing .34em`, uppercase, always `#ffcf3c`.
- Cards **pop in** (`opacity 0 → 1`, `scale .9 → 1`, 250 ms) and auto-hide after ~2 s.
- Give every area a two-part name: **action line + place** — `SURVIVE THE SWARM / THE SEWERS`.

---

## 6. Camera + readability

```js
camera.position.set(0, 8, 14);          // start
camera.position.y += (7.6 - camera.position.y) * 0.08;   // follow height
camera.position.z += (player.z + 10.5 - camera.position.z) * 0.08;
camera.lookAt(player.x, 1.4, player.z - 5);
camera.fov = 50;
```

- **Chase camera, behind and above**, looking at a point *ahead* of the player (`-5` on z) so the
  screen is mostly "where I am going", not "where I am".
- Damped follow (`0.08` per frame on all three axes) — no hard parenting, no snapping.
- Screen shake only on damage (`0.5` amplitude, decays `2.2/s`).

**Readability rules that are not negotiable:**
1. Character colours must never match the ground. Ground is green `#5da85c`; nothing that the
   player must see is green.
2. Every character sits on a cast shadow — it is the only thing that grounds them on flat lawn.
3. Enemies spawn **inside the camera's forward arc**, never behind it, so nothing is killed
   off-screen before the player ever sees it.
4. Silhouettes differ by *shape*, not just colour: blob / blob+spike / blob+crown.

---

## 7. Traps (each of these cost a build)

| # | Trap | Symptom | Fix |
|---|---|---|---|
| 1 | `renderer.outputEncoding = sRGBEncoding` on an r14x UMD build | whole frame pastel/washed out | leave output linear; author hex directly |
| 2 | Light intensities `0.95 + 1.6` | saturated colours clip to white | keep total ≈ 1.2–1.4 |
| 3 | Linear-filtered gradient map | cel bands turn into a smooth gradient | `NearestFilter` on the `DataTexture` |
| 4 | One outline scale for everything | small props lose their outline, big props go black | scale by size class (§3.2) |
| 5 | Spawning enemies outside the chase camera | "no enemies" while the KO counter climbs | forward-arc spawn points |
| 6 | Screenshot taken in the first 2 s | title card fills the frame, looks like a bug | wait ≥ 3 s or hide `#banner` |

---

## 8. Reuse checklist

Copy these numbers verbatim into any new scene:

```
INK outline       #241a2e, BackSide hull, scale 1.03 / 1.05 / 1.09 by size class
Cel bands         4 stops, bytes 120 / 165 / 210 / 255, NearestFilter
Key light         #fff3cf @ 0.85, casts PCFSoft shadow, 2048 map, ±45 ortho
Fill light        Hemisphere #bfe3ff → #3f7a49 @ 0.45
Sky + fog         #79c4f2, fog 55 → 130
Camera            FOV 50, follow height 7.6, trail 10.5, look 5 ahead, damp 0.08
Grass             #5da85c, stripes #79c47a, blades #2f6e45
Ink shadow bias   #4a3f6b (violet, never grey)
HUD accent        #f2c14e gold on #241a2e ink
Title type        white + gold, 8-way ink text-shadow, 52px/900, sub 19px/.34em
```

### Before you ship a frame, check
- [ ] Every solid object has a visible black outline
- [ ] No grey shadows anywhere — shadows read violet
- [ ] Character silhouettes are unreadable if you squint to greyscale? → fix proportions
- [ ] Ground and characters never share a hue
- [ ] Exact 4 cel bands, no smooth gradient visible on the rat
- [ ] Enemies visible from where the camera actually looks
- [ ] Gold appears only on player-relevant things
- [ ] Title card shows action + place, white + gold split

---

## 9. File map

| File | What lives there |
|---|---|
| `demo-3d/index.html` | page shell, HUD, title-card CSS + markup |
| `demo-3d/game.js` | palette, `mat()`/`inkify()`, lighting, all geometry, camera, game loop |
| `ART_STYLE.md` | this document |

When the style moves into the main game, the reusable pieces are `mat()`, `inkify()`, the gradient
map constant, and the light rig. `src/render/celMaterial.ts` already implements the band ladder for
skinned meshes — it should be aligned to these exact stop values so both projects shade identically.
