/**
 * INK STRIKER — touch controls layer.
 *
 * Binds the DOM touch cluster already present in index.html (#t-stick-base,
 * #t-kick, #t-pass, ...) to the touch fields on InputManager. Pointer events
 * (not touch events) so mouse/touch/stylus share one path, and every button
 * captures its own pointer so joystick + buttons can be held simultaneously
 * (multi-touch). Returns a dispose() that removes every listener it added.
 */
import type { InputManager } from '../core/input';
import { HUMAN } from '../core/session';
import { deviceType } from '../platform/crazy';

/**
 * Shows the on-screen stick and buttons on touch devices.
 *
 * CrazyGames explicitly asks games NOT to sniff touch support (`ontouchstart`
 * is true on touch-screen laptops); when the portal is present its own device
 * classification wins. Everything else keeps the old heuristic.
 */
export function applyTouchClass(): boolean {
  const portalDevice = deviceType();
  const coarse =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const isTouch = portalDevice
    ? portalDevice !== 'desktop'
    // NB: the property `maxTouchPoints` exists on desktop Chrome too (value 0),
    // so it must be compared, not tested for presence.
    : 'ontouchstart' in window || navigator.maxTouchPoints > 0 || coarse;
  document.body.classList.toggle('touch', isTouch);
  return isTouch;
}

/** Structural subset of InputManager written by this layer. */
export interface TouchInputLike {
  touchMoveX: number;
  touchMoveY: number;
  touchSprint: boolean;
  touchDribble: boolean;
  touchKickHeld: boolean;
  queueTouchPass(): void;
  queueTouchFlick(): void;
  queueTouchTackle(): void;
  /** A/D equivalent for the keeper's dive buttons: -1 left, +1 right. */
  queueTouchDive(dir: number): void;
  queueTouchJump(): void;
}

export interface TouchCallbacks {
  onCamera(): void;
  onPause(): void;
}

const STICK_RADIUS = 42;

type Handler = (e: PointerEvent) => void;

/** Mirror the chosen role onto <body> so CSS can swap the whole touch cluster.
 *  The pick itself belongs to main.ts (HUMAN.role) — this layer only reflects
 *  it, on init and again if the pick changes while the match is running. */
export function applyTouchRoleClass(): void {
  document.body.classList.toggle('keeper', HUMAN.role === 'keeper');
}

export function bindTouchControls(
  input: InputManager,
  cbs: TouchCallbacks,
): () => void {
  const touchLike: TouchInputLike = input;

  applyTouchClass();

  const disposers: Array<() => void> = [];

  // Role swap: striker set is the markup default; body.keeper shows the keeper
  // set instead (see index.html). A cheap 250 ms sync keeps it honest without
  // main.ts having to know this layer exists.
  applyTouchRoleClass();
  const roleTimer = window.setInterval(applyTouchRoleClass, 250);
  disposers.push(() => window.clearInterval(roleTimer));

  const on = <T extends EventTarget>(
    target: T,
    type: string,
    handler: Handler,
  ): void => {
    const h = handler as EventListener;
    target.addEventListener(type, h);
    disposers.push(() => target.removeEventListener(type, h));
  };

  const capture = (el: Element, e: PointerEvent): void => {
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic / already-released pointers: capture is best-effort only.
    }
  };

  const byId = (id: string): HTMLElement | null => document.getElementById(id);

  // ── Joystick ──────────────────────────────────────────────────────────────
  const base = byId('t-stick-base');
  const knob = byId('t-stick-knob');

  const knobCentre = (): { ox: number; oy: number } => {
    if (!base) return { ox: STICK_RADIUS, oy: STICK_RADIUS };
    const r = base.getBoundingClientRect();
    return { ox: r.width / 2, oy: r.height / 2 };
  };
  const placeKnob = (dx: number, dy: number): void => {
    if (!knob) return;
    const { ox, oy } = knobCentre();
    knob.style.transform = 'translate(' + (ox + dx) + 'px,' + (oy + dy) + 'px)';
  };
  const resetStick = (): void => {
    touchLike.touchMoveX = 0;
    touchLike.touchMoveY = 0;
    placeKnob(0, 0);
    base?.classList.remove('on');
  };

  if (base) {
    let activeId: number | null = null;

    const stickAt = (e: PointerEvent): void => {
      const r = base.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      let dx = e.clientX - cx;
      let dy = e.clientY - cy;
      const len = Math.hypot(dx, dy);
      if (len > STICK_RADIUS) {
        dx = (dx / len) * STICK_RADIUS;
        dy = (dy / len) * STICK_RADIUS;
      }
      touchLike.touchMoveX = dx / STICK_RADIUS;
      touchLike.touchMoveY = -dy / STICK_RADIUS; // screen up = forward
      placeKnob(dx, dy);
    };

    const stickDown: Handler = (e) => {
      if (activeId !== null) return;
      e.preventDefault();
      activeId = e.pointerId;
      capture(base, e);
      base.classList.add('on');
      stickAt(e);
    };
    const stickMove: Handler = (e) => {
      if (activeId === null || e.pointerId !== activeId) return;
      e.preventDefault();
      stickAt(e);
    };
    const stickUp: Handler = (e) => {
      if (activeId === null || e.pointerId !== activeId) return;
      activeId = null;
      resetStick();
    };

    on(base, 'pointerdown', stickDown);
    on(base, 'pointermove', stickMove);
    on(base, 'pointerup', stickUp);
    on(base, 'pointercancel', stickUp);
    on(base, 'lostpointercapture', stickUp);
    // Belt and braces: a release outside the captured element still ends the drag.
    on(window, 'pointerup', stickUp);
    on(window, 'pointercancel', stickUp);

    placeKnob(0, 0);
  }

  // ── Buttons ───────────────────────────────────────────────────────────────
  const bindButton = (
    id: string,
    down: () => void,
    up?: () => void,
  ): void => {
    const el = byId(id);
    if (!el) return;
    let activeId: number | null = null;

    const pressDown: Handler = (e) => {
      e.preventDefault();
      if (activeId !== null) return;
      activeId = e.pointerId;
      capture(el, e);
      el.classList.add('on');
      down();
    };
    const pressUp: Handler = (e) => {
      if (activeId === null || e.pointerId !== activeId) return;
      activeId = null;
      el.classList.remove('on');
      up?.();
    };
    const pressLeave: Handler = (e) => {
      // With capture a leave means the finger slid off without release; only
      // treat it as a release for uncaptured pointers (activeId set, no capture).
      let captured = false;
      try { captured = el.hasPointerCapture(e.pointerId); } catch { captured = false; }
      if (activeId !== null && e.pointerId === activeId && !captured) {
        pressUp(e);
      }
    };

    on(el, 'pointerdown', pressDown);
    on(el, 'pointerup', pressUp);
    on(el, 'pointercancel', pressUp);
    on(el, 'pointerleave', pressLeave);
    on(el, 'lostpointercapture', pressUp);
    on(el, 'contextmenu', (e) => e.preventDefault());
  };

  bindButton('t-kick',
    () => { touchLike.touchKickHeld = true; },
    () => { touchLike.touchKickHeld = false; });
  bindButton('t-pass', () => { touchLike.queueTouchPass(); });
  bindButton('t-tackle', () => { touchLike.queueTouchTackle(); });
  bindButton('t-flick', () => { touchLike.queueTouchFlick(); });
  // Jump: tap to hop, then PASS becomes a volley while you are in the air.
  bindButton('t-jump', () => { touchLike.queueTouchJump(); });
  bindButton('t-sprint',
    () => { touchLike.touchSprint = true; },
    () => { touchLike.touchSprint = false; });
  bindButton('t-dribble',
    () => { touchLike.touchDribble = true; },
    () => { touchLike.touchDribble = false; });
  // Keeper set (visible only under body.keeper): same input paths as their
  // striker counterparts — PUNCH drives the held kick pointer, THROW the pass,
  // DIVE L the flick, DIVE R the tackle, JUMP the hop.
  bindButton('k-punch',
    () => { touchLike.touchKickHeld = true; },
    () => { touchLike.touchKickHeld = false; });
  bindButton('k-throw', () => { touchLike.queueTouchPass(); });
  bindButton('k-jump', () => { touchLike.queueTouchJump(); });
  // the dive reads A/D, so the on-screen buttons feed the same strafe value
  bindButton('k-dive-l', () => { touchLike.queueTouchDive(-1); });
  bindButton('k-dive-r', () => { touchLike.queueTouchDive(1); });
  bindButton('t-cam', () => { cbs.onCamera(); });
  bindButton('t-pause', () => { cbs.onPause(); });

  return () => {
    for (const d of disposers) d();
    disposers.length = 0;
    touchLike.touchMoveX = 0;
    touchLike.touchMoveY = 0;
    touchLike.touchSprint = false;
    touchLike.touchDribble = false;
    touchLike.touchKickHeld = false;
    placeKnob(0, 0);
    document
      .querySelectorAll('#touch .on')
      .forEach((el) => el.classList.remove('on'));
  };
}
