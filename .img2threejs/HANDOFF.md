# IMG2ThreeJS Handoff — Soccer Player figure

## Done (verified)
- Intake: image-analysis, suitability (character-conditional -> stylized), admission (ADMITTED), landmarks (7.5-head target, reference blocky ~4 heads recorded as evidence).
- Spec: object-sculpt-spec.json authored lean (35 components, capsule torso, endpoint limbs, checker material override, referencePbr wired from material-evidence crops). Strict-quality PASS (0 errors, 0 warnings).
- Material evidence: 5 regions analysed, all proceed (hair.human.code-only, fabric.woven-matte.code-only, fabric.woven-matte, skin.human, rubber.matte); crops in material-evidence/, analysis in material-analysis.json.
- Build: generate_threejs_factory.py blockout factory (src/createObjectModel.ts) + structural-pass factory regenerated and demo-verified (kick pose screenshot ok).
- Render/review loop (blockout): tier1 diagnosed (IoU 0.383 FAIL on framing only - reference is full gameplay screenshot vs studio render; palette deltaE ~23-24), map-stripped evidence captured, multi-angle diagnose PASS (no degenerate view; ratios 1.07/1.16), comparison sheet + append_review recorded (fidelity 0.72, action continue, threshold 0.7 met).
- orchestrate_passes check blockout: PASS, completed=1, structural-pass unlocked.
- Demo: img2-demo.html (+ src/img2Demo/main.ts) — generated skeleton converted to pivot-posable meshes + game cel materials + checker canvas texture; pose cycle idle/run/sprint/kick/slide verified in shots/img2/{run,sprint,kick,stripped,comparison}.png.

## Remaining (state.json: step=build-current-pass pass=structural-pass)
- Per-pass loops for structural-pass, material-pass, lighting-pass (build -> render -> tier1 -> multi-angle -> pass-gate each).
- Finishing steps after loops: ai-review-recorded, pipeline-sync, part-coverage, action-ready, emission-target, plugin-gates, then rig track (rig-contract-read ... rig-gates) only if GLB emission is chosen.
- Recommendation: emission target = threejs-factory (game cel shaders have no skinning support; GLB skeletal figures blocked until cel skinning exists). Skip GLB rig track with that reason if pursuing full checklist completion.

## Known visual limitations
- Tier1 IoU framing failure (see above) — not a geometry defect.
- Front hairline high; hair is stylized cap, no strand spikes.
- Face features minimal from front (rear reference view).
- Waist seam band visible front (pelvis ellipsoid vs torso capsule overlap).
