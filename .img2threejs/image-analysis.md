# Image Analysis — ref-player.png (Roblox soccer player, frame-03)

## Layer 1 — Identification
- Object: stylized game humanoid character (soccer player), viewed from rear-three-quarter, mid-stride on a pitch.
- Classification: character (primaryDomain=character). Confidence 0.95.
- Inference: subject is a player-controlled avatar in a soccer game (ball at feet, pitch markings, kit-like clothing).

## Layer 2 — Overall form & silhouette
- Bounding volume: upright biped, approx 5.5 head-heights tall in image (stylized blocky proportions in reference).
- Symmetry: bilateral (mirrored limbs/torso), asymmetric pose (one leg forward bent, one trailing; arms opposed).
- Primitives observed: cuboid torso/arms/legs (reference is blocky), spherical joints absent (hard corners).
- TARGET NOTE (user requirement): reconstruction will use smooth human proportions (~7.5 heads) with capsule/lathe forms instead of cuboids — identity features preserved, blockiness intentionally NOT copied.

## Layer 3 — Decomposition
- Macro: head assembly; torso garment; left/right arm assemblies; pelvis garment; left/right leg assemblies; footwear pair; ball (context prop, excluded from character build).
- Meso: hair mass on cranium; collar band; sleeve cuffs; hand blocks; shoe bodies with sole band.
- Micro: eye/glasses hint on head side; checkered pattern on torso/sleeves; shoe sole stripe.

## Layer 4 — Spatial relationships
- <head, above, torso>; <hair, covers-top-of, cranium>; <torso garment, wraps, torso volume>; <arm assemblies, attached-to, torso at shoulder sockets>; <pelvis garment, below, torso garment hem>; <leg assemblies, attached-to, pelvis at hip sockets>; <shoes, embedded-under, leg assemblies at ankle>; <ball, in-front-of, forward foot>.
- Contacts: socket/overlap at shoulders, elbows, hips, knees; butt contact at neck/collar.

## Layer 5 — Materials (PBR terms)
- Hair: matte dielectric, roughness ~0.55, no metallic; albedo deep red-brown.
- Top garment: matte fabric, roughness ~0.85, grey-white checker albedo (patterned finish — reference pixel pattern; procedural approximation via canvas checker texture planned, projection-first route evaluated at projection-route step).
- Trousers: matte fabric, roughness ~0.9, near-black charcoal albedo.
- Skin (hands/head sides visible): dielectric, roughness ~0.5, pale albedo.
- Shoes: low roughness ~0.35 leather-like, dark albedo with pale sole band.

## Layer 6 — Color & finish
- Palette: hair #8a2f22-ish red-brown; top checker light grey #d8d8dc / mid grey #9a9aa2; trousers #23232a; skin #f2ede6; shoes #2b2b33 with maroon sole accent.
- Finish: flat game shading in reference (baked lighting); reconstruction target is cel-banded game shading (existing pipeline), NOT photoreal PBR.

## Layer 7 — Identity-defining features (must survive reconstruction)
1. Spiky swept red hair mass.
2. Grey-white checkered long-sleeve top with dark collar.
3. Dark trousers + dark shoes.
4. Pale skin, visible hands.
5. Athletic upright stance with ball at feet (context).

## Hidden by single view
- Face front (eyes/mouth only hinted from rear-three-quarter), back of legs/feet soles, occluded arm/hand, garment back pattern continuation assumed symmetric checker. Confidence reported per-region in quality contract; no additional views available.