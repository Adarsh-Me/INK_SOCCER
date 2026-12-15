
import { Intent, emptyIntent } from './types';
import { clamp, moveTowards } from './mathx';
import { HUMAN } from './session';

/** Keyboard + mouse + gamepad + touch normalised into one Intent.
 * Movement is ALWAYS camera-yaw-relative (spec):
 *   forward = (-sin(yaw), 0, -cos(yaw)),  right = (cos(yaw), 0, -sin(yaw))
 * W/A/S/D build the move vector from those axes; the motor normalises and
 * scales by speed. Mouse PAIR of yaw/pitch lives in CameraRig (plain vars);
 * input never reads player rotation — data flows mouse -> camera -> movement. */
export class InputManager {
  readonly intent: Intent = emptyIntent();
  private down = new Set<string>();
  private pressedFrame = new Set<string>();
  private mouseKickHeld = false;
  private fwdSmooth = 0; private rightSmooth = 0;
  onFirstGesture: (() => void) | null = null;
  onCameraToggle: (() => void) | null = null;
  /** Menu role pick: 1 = striker, 2 = goalkeeper. */
  onRolePick: ((role: 'striker' | 'keeper') => void) | null = null;
  onPauseToggle: (() => void) | null = null;
  onAnyAction: (() => void) | null = null;
  private gestured = false;
  touchMoveX = 0; touchMoveY = 0; touchSprint = false; touchDribble = false; touchKickHeld = false;
  /** Falling edge of the touch stick KICK/PUNCH button: the mouse path gets its
   *  release from mouseup, but touch only sets the held flag, so without this the
   *  on-screen shoot/punch never fires at all. */
  private prevTouchKick = false;
  private touchEdges = { pass:false, flick:false, tackle:false, jump:false };
  /** One-frame A/D from the on-screen DIVE L / DIVE R buttons. */
  touchStrafe = 0;
  queueTouchDive(dir: number){
    this.touchStrafe = dir < 0 ? -1 : 1;
    this.touchEdges.pass = true;   // the dive is launched by a mouse click
    setTimeout(()=>{ this.touchStrafe = 0; }, 160);
  }
  /** A quick A/D TAP stays readable for a moment, so "jump then tap A" dives
   *  even if the tap and the airborne frame do not land on the same update. */
  private strafeTap = 0;
  private strafeTapT = 0;
  queueTouchPass(){ this.touchEdges.pass = true; }
  queueTouchFlick(){ this.touchEdges.flick = true; }
  queueTouchTackle(){ this.touchEdges.tackle = true; }
  queueTouchJump(){ this.touchEdges.jump = true; }
  /** One-frame SPACE from the on-screen DODGE chip. `dribble` is rebuilt from
   *  the held Space key every update, so a chip has to pulse it once instead of
   *  writing the intent directly (which the next update would overwrite). */
  queueTouchDodge(){ this.touchDodgePulse = true; }
  private touchDodgePulse = false;

  constructor(private canvas: HTMLElement){
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    canvas.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    canvas.addEventListener('contextmenu', (e)=>e.preventDefault());
  }
  private gesture(){ if(!this.gestured){ this.gestured = true; this.onFirstGesture?.(); } this.onAnyAction?.(); }
  private onKeyDown = (e: KeyboardEvent) => {
    if(e.repeat) return;
    this.gesture();
    if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space'].includes(e.code)) e.preventDefault();
    this.down.add(e.code); this.pressedFrame.add(e.code);
  };
  private onKeyUp = (e: KeyboardEvent) => { this.down.delete(e.code); };
  private onBlur = () => { this.down.clear(); this.mouseKickHeld = false; };
  private onMouseDown = (e: MouseEvent) => {
    this.gesture();
    if(e.button === 0) this.mouseKickHeld = true;
    if(e.button === 2) this.intent.pass = true;
  };
  private onMouseUp = (e: MouseEvent) => { if(e.button === 0 && this.mouseKickHeld){ this.mouseKickHeld = false; this.intent.kickReleased = true; } };
  private any(...codes:string[]){ return codes.some(c=>this.down.has(c)); }
  private pressed(...codes:string[]){ return codes.some(c=>this.pressedFrame.has(c)); }

  /** cameraYaw = rig yaw (spec convention). Movement basis derives from it alone. */
  update(dt:number, cameraYaw:number){
    const it = this.intent;
    let rawFwd = (this.any('KeyW','ArrowUp')?1:0) - (this.any('KeyS','ArrowDown')?1:0);
    let rawRight = (this.any('KeyD','ArrowRight')?1:0) - (this.any('KeyA','ArrowLeft')?1:0);
    // A/D before the camera rotation: the keeper's side dive reads this, so it
    // stays "left/right on the keyboard" whatever the camera is doing.
    if(this.pressed('KeyA','ArrowLeft')){ this.strafeTap = -1; this.strafeTapT = 0.28; }
    if(this.pressed('KeyD','ArrowRight')){ this.strafeTap = 1; this.strafeTapT = 0.28; }
    this.strafeTapT = Math.max(0, this.strafeTapT - dt);
    const tapped = this.strafeTapT > 0 ? this.strafeTap : 0;
    it.strafe = clamp(rawRight + this.touchStrafe + tapped, -1, 1);
    let padKick = false, padSprint = false, padDribble = false;
    const pad = navigator.getGamepads?.().find(g=>g && g.connected) ?? null;
    if(pad){
      const ax = pad.axes[0] ?? 0, ay = pad.axes[1] ?? 0;
      if(Math.abs(ax) > 0.14) rawRight = ax;
      if(Math.abs(ay) > 0.16) rawFwd = -ay;
      padKick = (pad.buttons[7]?.value ?? 0) > 0.25 || !!pad.buttons[7]?.pressed;
      if(pad.buttons[0]?.pressed) it.pass = true;
      if(pad.buttons[2]?.pressed) it.flick = true;
      if(pad.buttons[3]?.pressed) it.lob = true;
      if(pad.buttons[1]?.pressed) it.tackle = true;
      padSprint = !!(pad.buttons[4]?.pressed);
      padDribble = !!(pad.buttons[5]?.pressed);
      if(pad.buttons[12]?.pressed) it.jump = true;   // d-pad up = hop
    }
    rawFwd += this.touchMoveY; rawRight += this.touchMoveX;
    rawFwd = clamp(rawFwd,-1,1); rawRight = clamp(rawRight,-1,1);

    const kAtt = dt/0.06, kRel = dt/0.055;
    this.fwdSmooth = moveTowards(this.fwdSmooth, rawFwd, rawFwd!==0? kAtt : kRel);
    this.rightSmooth = moveTowards(this.rightSmooth, rawRight, rawRight!==0? kAtt : kRel);
    const fx = -Math.sin(cameraYaw), fz = -Math.cos(cameraYaw);
    const rx = Math.cos(cameraYaw), rz = -Math.sin(cameraYaw);
    it.moveX = fx*this.fwdSmooth + rx*this.rightSmooth;
    it.moveZ = fz*this.fwdSmooth + rz*this.rightSmooth;
    const mag = Math.hypot(it.moveX, it.moveZ);
    if(mag > 1){ it.moveX/=mag; it.moveZ/=mag; }
    it.turn = undefined; it.throttle = undefined;
    it.aimYaw = Math.atan2(fx, fz); // heading-convention yaw of camera forward (idle facing)

    it.sprint = this.any('ShiftLeft','ShiftRight') || this.touchSprint || padSprint;
    it.dribble = this.any('Space') || this.touchDribble || padDribble || this.touchDodgePulse;
    it.kickHeld = this.mouseKickHeld || padKick || this.touchKickHeld;
    // Synthesise the release edge for the on-screen KICK/PUNCH button.
    if(this.prevTouchKick && !this.touchKickHeld) it.kickReleased = true;
    this.prevTouchKick = this.touchKickHeld;
    if(this.pressed('KeyR')) it.requestBall = true;
    if(this.pressed('KeyE')) it.tackle = true;
    if(this.pressed('KeyQ')) it.flick = true;
    if(this.pressed('KeyF')) it.lob = true;
    if(this.pressed('KeyV')) it.jump = true;
    // SPACE is the keeper's jump. Emit it as a real edge too, so a quick TAP
    // works (a tap can fall entirely between two frames and a held-state read
    // would miss it) - holding Space still hops through `dribble` in gameplay.
    if(this.pressed('Space') && HUMAN.role === 'keeper') it.jump = true;
    if(this.touchEdges.jump){ it.jump = true; this.touchEdges.jump = false; }
    if(this.touchEdges.pass){ it.pass = true; this.touchEdges.pass = false; }
    if(this.touchEdges.flick){ it.flick = true; this.touchEdges.flick = false; }
    if(this.touchEdges.tackle){ it.tackle = true; this.touchEdges.tackle = false; }
    if(this.pressed('Digit1')) this.onRolePick?.('striker');
    if(this.pressed('Digit2')) this.onRolePick?.('keeper');
    if(this.pressed('KeyC')) this.onCameraToggle?.();
    if(this.pressed('Escape','KeyP')) this.onPauseToggle?.();
    this.pressedFrame.clear();
    // The dodge pulse lives for exactly this frame: gameplay reads the rising
    // edge on `dribble` below, then the held state must fall back to the key.
    this.touchDodgePulse = false;
  }
  clearEdges(){ const it=this.intent; it.kickReleased=false; it.pass=false; it.flick=false; it.lob=false; it.tackle=false; it.requestBall=false; it.jump=false; }
  dispose(){
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
  }
}
