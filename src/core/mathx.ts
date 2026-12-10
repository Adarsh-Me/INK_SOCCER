/** Frame-rate independent math (Wave-Racer doctrine): damp, never bare lerp vs variable dt. */
export const clamp = (v:number,a:number,b:number)=> v<a?a:(v>b?b:v);
export const clamp01 = (v:number)=> v<0?0:(v>1?1:v);
export const lerp = (a:number,b:number,t:number)=> a+(b-a)*t;
export const damp = (cur:number,target:number,rate:number,dt:number)=> lerp(cur,target,1-Math.exp(-rate*dt));
export const dampAngle = (cur:number,target:number,rate:number,dt:number)=>{
  let d = (target-cur) % (Math.PI*2);
  if(d>Math.PI) d-=Math.PI*2; if(d<-Math.PI) d+=Math.PI*2;
  return cur + d*(1-Math.exp(-rate*dt));
};
/** shortest signed angle a->b in (-PI,PI] */
export const angDiff = (a:number,b:number)=>{ let d=(b-a)%(Math.PI*2); if(d>Math.PI)d-=Math.PI*2; if(d<-Math.PI)d+=Math.PI*2; return d; };
export const moveTowards = (cur:number,target:number,maxDelta:number)=> cur<target? Math.min(cur+maxDelta,target) : Math.max(cur-maxDelta,target);
export const smooth01 = (v:number)=>{ const t=clamp01(v); return t*t*(3-2*t); };
export function formatClock(sec:number){ sec=Math.max(0,Math.ceil(sec)); const m=Math.floor(sec/60), s=sec%60; return m+':'+String(s).padStart(2,'0'); }
export const ordinal = (n:number)=>{ const s=['th','st','nd','rd'], v=n%100; return n+(s[(v-20)%10]||s[v]||s[0]); };
