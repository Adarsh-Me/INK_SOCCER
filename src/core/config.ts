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
    slideTime: 0.38, slideCooldown: 1.15, stunTime: 0.85,
    dribbleShieldHold: 2.0, dribbleShieldTime: 2.0, dribbleBoostTime: 1.2, staminaCost: 25, dribbleShieldCd: 4.0, dribbleBoostMul: 1.25, boostDrain: 6, gkHoldMax: 5.0,
    kickCooldown: 0.32,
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
export const HALF_L = CONFIG.pitch.length/2;   // 35  (goal lines at x=±35)
export const HALF_W = CONFIG.pitch.width/2;    // 23
