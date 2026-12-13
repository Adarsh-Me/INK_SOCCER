# CHARACTER BRIEF — UAL2 footballer (manaquin, dressed, rigged)

Goal: turn the bare pale mannequin into a **readable human football player** — kit, boots,
hair — that keeps the *exact* skeleton and all 43 animation clips, so the game's animation
state machine (`src/players/ualRig.ts`) drives it unchanged.

Assets are already audited. Do not re-derive these:

```
input GLB : harness/ual2-extract/UAL2_Standard.glb   (also at src/players/assets/ual-mannequin.glb)
armature  : object name "Armature", 65 bones, T-pose bind
mesh      : object name "Mannequin", 8546 verts / 13743 polys, 65 vertex groups, materials M_Main + M_Joints
bounds    : x [-0.972, 0.972] (T-pose arm span)  y [-0.205, 0.164] (depth)  z [0.000, 1.829] (height)
actions   : 43, 30 fps
facing    : model faces +Z after glTF import; feet on z = 0
```

The mesh already carries perfect skin weights. **Never rebuild or re-skin it** — duplicate
faces of the existing mesh and reshape them, so every new garment inherits the original
vertex groups for free. That is the whole trick; automatic weights will not match the clips.

---

## Deliverable

`harness/character/out/footballer.glb` — one skinned mesh on "Armature", all 43 actions,
materials exactly as named in the table below, plus `harness/character/out/preview-*.png`
renders (front / side / quarter) and `metrics.json`.

Then copy it over `src/players/assets/ual-mannequin.glb` **only after** the previews look right.

---

## Material contract (the game reads these names)

The game builds one cel material per GLB material slot, using the slot's **base colour**, and
tints the kit slots with the player's team colours. So the names and the base colours matter:

| slot name  | base colour | tinted by the game | what it covers |
|------------|-------------|--------------------|----------------|
| `K_Skin`   | `#D9A173`   | no (per-player skin tint) | head, neck, arms below the sleeve, knees, hands, thighs below the shorts |
| `K_Jersey` | `#2F6FD0`   | **yes** → team colour | torso, shoulders, upper arms (sleeves to just above the elbow) |
| `K_Trim`   | `#F2F2F2`   | no | collar ring, sleeve cuffs, a chest band |
| `K_Shorts` | `#1B2A48`   | **yes** → team dark | pelvis + upper thighs (to about mid-thigh) |
| `K_Socks`  | `#F5F5F5`   | **yes** → team socks | calves, from just below the knee to the ankle |
| `K_Boots`  | `#141018`   | no | feet, with a short ankle cuff |
| `K_Hair`   | `#241A2E`   | no | scalp cap + a short fringe |
| `K_Eyes`   | `#141018`   | no | two small eye patches on the face |

Use **vertex colours off and textures off** — flat base colours only. The renderer is a
banded cel shader; textures would be ignored.

---

## What to build

1. **Body proportions** — keep the mannequin's human proportions, but give it a footballer's
   silhouette: slightly broader shoulders and chest, narrower waist, fuller calves. Do this
   by proportional-editing / lattice-style vertex offsets on the *original* body, not by
   rebuilding it.
2. **Jersey** — duplicate the torso + upper-arm faces, push them out ~1.8 cm along the
   normal, and give them `K_Jersey`. Sleeves end just above the elbow. (`K_Trim` rings at
   the collar and both cuffs, plus a narrow chest band.)
3. **Shorts** — duplicate the pelvis + upper-thigh faces, push out ~2.0 cm, `K_Shorts`,
   ending about mid-thigh.
4. **Socks** — duplicate the calf faces from just below the knee to the ankle, push out
   ~1.2 cm, `K_Socks`.
5. **Boots** — duplicate the foot + ball-of-foot faces, push out ~2.0 cm, `K_Boots`; add a
   short ankle cuff so the boot meets the sock cleanly.
6. **Hair** — a scalp cap: duplicate the head's upper faces (above the brow line), push out
   ~1.6 cm, `K_Hair`, with a short fringe over the forehead. Two ear bumps are optional.
7. **Face** — two small `K_Eyes` patches so the character has a facing cue from a distance.
8. **Hands stay bare** (`K_Skin`), which is right for a footballer.

Then join everything into a single object named `Mannequin`, parented to `Armature` with an
Armature modifier (as imported). The result should be **one skinned mesh with 8 material
slots**, roughly 15k–25k triangles.

---

## Hard requirements

- Armature object name `Armature`; **all 65 bone names and the hierarchy unchanged**.
- **All 43 actions preserved with their exact names and frame ranges** — the game looks clips
  up by name (`Idle_No_Loop`, `Slide_Start`, `OverhandThrow`, …). Re-export them all.
- Feet on z = 0, height 1.82–1.84 m, character faces +Z.
- No textures, no images, no vertex colours, no extra scene objects (remove the default cube,
  the icosphere, the camera and the light from the factory scene before exporting).
- Game-ready: no n-gons, no loose geometry, no unweighted vertices (every vertex must have at
  least one non-zero group weight, or the mesh will explode in the mixer).
- Export with `export_animations=True`, `export_skins=True`, `export_yup=True`.

## How it was actually built (final)

Five attempts; the first four duplicated body faces and pushed them out along their
normals to make garment *shells*, then welded a rim back onto the body. A
garments-only render (delete the skin faces, render) proved those shells are full of
holes: the region classifier drops boundary faces, so the background showed through
the chest, shoulders, waist and shorts, and in game those holes read as tan seams.

**v5 paints the kit onto the mannequin instead** (`harness/character/23_paint_kit.py`):
bisect the body on the hem planes (clean cut circles, not a staircase), then assign
one material per face from its dominant bone plus its height. The body *is* the
character, so there are no shells — therefore no holes, no poke-through, no
z-fighting — and the skin weights are exactly the mannequin's. Hair is a real raised
cap; eyes are two small patches. 9082 verts / 14783 tris / 8 material slots / 0
unweighted verts / 65 bones / 43 actions, feet on z = 0, height 1.841 m.

The game side (`src/players/ualRig.ts`) builds one cel material per slot from that
slot's base colour and tints `K_Jersey` / `K_Shorts` / `K_Socks` with the team kit, so
blue and red sides are distinct and `setKitColor` finally does something.


1. Re-import the exported GLB in a fresh Blender session and assert: 1 armature, 65 bones,
   43 actions, 1 skinned mesh, 8 materials, bounds as above, and **0 vertices with no weight**.
2. Render the three previews on the T-pose and on two posed frames (`Idle_No_Loop` f0,
   `Run_Loop` f10 if present) and actually LOOK at them.
3. Report the real numbers you measured. If something is off, fix it or say it is off.

Everything runs headless: `"C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" --background --factory-startup --python <script>`.
