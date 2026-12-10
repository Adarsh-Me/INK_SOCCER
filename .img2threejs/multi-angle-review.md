# Multi-Angle Review (agent vision)

Views captured (shots/img2/): run.png (side stride), sprint.png (front three-quarter), kick.png (side kick follow-through), stripped.png (map-stripped grey), comparison.png (reference vs kick render sheet).

diagnose_render_multi_angle: sprint ratio 1.07 ok, kick ratio 1.16 ok, verdict "no degenerate view" — form holds from side/front/kick angles (not a flat plane).

Observations per angle:
- Side (run): stride reads, knee bend/heal strike clear, checker sleeve + trousers + shoe toe correct; arms hang with elbow bend.
- Front (sprint): torso lean, arm pump asymmetric, legs opposite stride; hair cap visible on crown, face pale with minimal features.
- Side (kick): standing leg planted, kicking leg extended forward with toe up — kick follow-through reads correctly.

Known mismatches (honest):
- Tier1 silhouette IoU 0.383 vs 0.85 threshold FAILS on framing: reference is a full gameplay screenshot (player ~5% of frame, HUD/pitch dominant) vs studio closeup render — per Divine Eye caveat this signal is framing-dominated in photo-vs-procedural mode; palette deltaE ~23-24 recorded.
- Front hairline high (hair cap sits back/up to expose face); reference spikes are stylized cap, no strand detail.
- Pelvis/torso seam shows a dark band at waist in front view (trousers ellipsoid vs checker capsule overlap).
- Face features minimal from front (rear reference view; canon stylized placement only).

Action: continue (blockout pass goal = proportions + silhouette + identity features, all verified in renders). Remaining items are refine-code/spec polish for later passes, not blockout blockers.
