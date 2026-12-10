
import { Intent, emptyIntent } from './types';
import { clamp, moveTowards } from './mathx';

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
  onPauseToggle: (() => void) | null = null;
  onAnyAction: (() => void) | null = null;
  private gestured = false;
  touchMoveX = 0; touchMoveY = 0; touchSprint = false; touchDribble = false; touchKickHeld = false;
  private touchEdges = { pass:false, flick:false, tackle:false };
  queueTouchPass(){ this.touchEdges.pass = true; }
  queueTouchFlick(){ this.touchEdges.flick = true; }
  queueTouchTackle(){ this.touchEdges.tackle = true; }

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
    it.dribble = this.any('Space') || this.touchDribble || padDribble;
    it.kickHeld = this.mouseKickHeld || padKick || this.touchKickHeld;
    if(this.pressed('KeyR')) it.requestBall = true;
    if(this.pressed('KeyE')) it.tackle = true;
    if(this.pressed('KeyQ')) it.flick = true;
    if(this.pressed('KeyF')) it.lob = true;
    if(this.touchEdges.pass){ it.pass = true; this.touchEdges.pass = false; }
    if(this.touchEdges.flick){ it.flick = true; this.touchEdges.flick = false; }
    if(this.touchEdges.tackle){ it.tackle = true; this.touchEdges.tackle = false; }
    if(this.pressed('KeyC')) this.onCameraToggle?.();
    if(this.pressed('Escape','KeyP')) this.onPauseToggle?.();
    this.pressedFrame.clear();
  }
  clearEdges(){ const it=this.intent; it.kickReleased=false; it.pass=false; it.flick=false; it.lob=false; it.tackle=false; it.requestBall=false; }
  dispose(){
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
  }
}
