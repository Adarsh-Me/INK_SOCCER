/** INK STRIKER — global tunables. Every designer number lives here (Wave-Racer rule). */
export const CONFIG = {
  render: { maxPixelRatio: 2.0, minPixelRatio: 0.75, frameBudgetMs: 16.6, fov: 58, fovSpeedKick: 11, near: 0.3, far: 900 },
  physics: { hz: 120, dt: 1/120, gravity: 20.4, maxStepsPerFrame: 16 },
  pitch: {
    length: 140, width: 80,          // playable X/Z extents (goals on X ends)
    goalWidth: 12, goalHeight: 4.0, goalDepth: 3.0,
    wallBounce: 0.62, postBounce: 0.72, barBounce: 0.66,
    apronX: 88, apronZ: 58,
  },
  player: {
    radius: 0.38, height: 1.72,
    accel: 34,                       // m/s^2 toward desired velocity
    topSpeed: 8.2, sprintSpeed: 11.6, dribbleSpeed: 6.9, slideSpeed: 15.5,
    turnLow: 3.4, turnHigh: 1.9,      // rad/s heading chase, speed-blended
    frictionExp: 7.5,                // velocity damping when no input (1/s)
    sprintDrain: 17, staminaRegen: 28, staminaDelay: 1.0,
    dribbleTouch: 0.62,              // ball distance ahead while dribbling (m beyond contact)
    slideTime: 0.38, slideCooldown: 1.2, stunTime: 0.85,   // tackle reload: 1.2 s, shown on the TACKLE chip
    // ---- Illegal-Soccer space dodge ----------------------------------------
    // Space = 1.2 s invincibility that costs exactly one of the four stamina
    // bars, then the key is frozen for 2.0 s (the real game's "dribble past a
    // hit" window). gkHoldMax is how long a keeper may keep the ball in hands.
    dribbleShieldTime: 1.2, dribbleShieldCd: 2.0, dribbleShieldHold: 3.2,
    // During the dodge the carrier slows to a controlled shuffle: the point of
    // the window is that you are NOT sprinting, and the body must read that way.
    shieldSpeed: 5.2,
    dribbleBoostTime: 1.2, staminaCost: 25, dribbleBoostMul: 1.25, boostDrain: 6, gkHoldMax: 5.0,
    // ---- jumps (every player) ----------------------------------------------
    // A hop is pose + state only: the body stays on its ground position while
    // jumpT drives the visual lift, but the kick reach and the tackle ban are
    // real. jumpApex/jumpAir are read by the rig; jumpReach is the extra height
    // a jump lets you strike the ball at.
    jumpAir: 0.55, jumpApex: 0.92, jumpCd: 0.45, jumpReach: 2.4, jumpDrive: 1.18,
    // ---- volleys -----------------------------------------------------------
    // A strike met in mid-air transfers more of the swing: faster and flatter.
    airShotMul: 1.26, airShotElev: 0.62,
    kickCooldown: 0.32,
    // ---- goalkeeper: the goal area is his whole world ----------------------
    // The keeper lives inside the 6-yard box, painted 5.5 m deep x 14 m wide
    // (render/textures.ts six-yard boxes). Both axes are enforced, on its own
    // goal's side; only the ball held in both hands buys a trip outside.
    // The keeper's box is the goal area that is ACTUALLY PAINTED on the pitch
    // (9 m deep x 22 m wide, see textures.ts), so what the player sees is the
    // rule. He stays inside it whether or not he is holding the ball.
    gkBoxDepth: 9, gkBoxHalfWidth: 11,
    // A keeper is dragged back when it is outside its box (it just threw from
    // the edge, or a harness teleported it): past sprint (11.6) so the pull
    // always wins and the keeper walks home instead of teleporting.
    gkReturnSpeed: 12,
    // ---- keeper punch (human keeper, LMB with NO ball in hands) -------------
    // A fist is shorter than a boot: 1.7 m reaches the body standing over him.
    gkPunchRange: 1.7,
    // Front arc of the fist as a cosine (0.2 = about +-78 deg): a body level
    // with his shoulder is still in front, an attacker on his back is not.
    gkPunchArcCos: 0.2,
    // Beat between punches: short enough to defend a scramble, long enough that
    // mashing LMB cannot chain stuns on the same attacker.
    gkPunchCd: 0.7,
    // The ball must be this close to the fist to be punched away at all.
    gkPunchBallReach: 1.8,
    // A punched ball leaves fast and low (m/s and m/s of lift) so it clears the
    // six-yard box instead of dropping back onto the attacker's foot.
    gkPunchSpeed: 11, gkPunchLift: 2.2,
    // ---- keeper dive (Q/E out of a hop) ------------------------------------
    // Lateral impulse of a full-stretch dive: ~1.4 m of body travel over the
    // 0.55 s hop — the reach the dive catch window needs, not a teleport.
    gkDiveImpulse: 11,
    // A keeper dive is a LUNGE that must reach the post from the centre: the
    // goal is 12 m wide, so half of it is 6 m, plus the body/arm reach. The
    // travel is scripted over gkDiveTravelT so motor drag cannot shorten it.
    gkDiveReach: 6.2, gkDiveTravelT: 0.55,
  },
  ball: {
    radius: 0.22,
    gravity: 20.4,
    groundRestitution: 0.58, groundTangentRetention: 0.82, barRestitution: 0.66, postRestitution: 0.72, netDamp: 0.12,
    rollFrictionExp: 0.42, airDragQuad: 0.012, airDragLin: 0.06,
    dribbleSpring: 26, dribbleMaxAccel: 60,
  },
  kick: {
    shootMin: 13.5, shootMax: 31,     // m/s by charge 0..1
    shootElevMin: 0.10, shootElevMax: 0.52, // rad
    chargeTime: 0.85,
    passSpeed: 19, passMaxDist: 55, flickSpeed: 7.5, flickUp: 6.2,
    lobTime: 1.05,                   // nominal flight time for lob solve
  },
  match: { duration: 300, countdown: 3.2, goalPause: 3.4, kickoffFreeze: 0.4 },
  ai: {
    planHz: 12, reactTick: 1/12,
    gkStepOut: 2.2, chaserSpeed: 10.2, supportSpeed: 9.4, gkSpeed: 10.8,
    shootRange: 21, tackleRange: 2.3, passThreatDist: 3.2,
    rubberBand: 0.06,
  },
  camera: {
    chaseDist: 8.3, chaseHeight: 2.9, posStiffness: 7.5, yawStiffness: 5.2, lookStiffness: 9,
    broadcastDist: 39, broadcastHeight: 24,
  },
} as const;
export const PITCH = CONFIG.pitch;
export const HALF_L = CONFIG.pitch.length/2;   // 70 (goal lines at x = +/-70)
export const HALF_W = CONFIG.pitch.width/2;    // 40
