import * as THREE from 'three';

const dummy = new THREE.Object3D();
const col = new THREE.Color();

/** Pooled instanced-particle FX + ball trail sprites + charge rings. Zero per-frame allocation. */
export class Fx {
  group = new THREE.Group();
  private mesh: THREE.InstancedMesh;
  private glow: THREE.Texture;
  private cap = 600;
  private px = new Float32Array(600*3); private vx = new Float32Array(600*3);
  private life = new Float32Array(600); private maxLife = new Float32Array(600);
  private size = new Float32Array(600); private grav = new Float32Array(600);
  private cursor = 0;
  private trail: { s: THREE.Sprite; age:number; life:number; active:boolean }[] = [];
  private trailTimer = 0;
  private rings: THREE.Mesh[] = [];

  constructor(glowTex: THREE.Texture){
    this.glow = glowTex;
    const geo = new THREE.PlaneGeometry(1,1);
    const mat = new THREE.MeshBasicMaterial({ map: glowTex, transparent:true, depthWrite:false, opacity:0.5 });
    this.mesh = new THREE.InstancedMesh(geo, mat, this.cap);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 5;
    for(let i=0;i<this.cap;i++){ dummy.position.set(0,-10,0); dummy.scale.setScalar(0.001); dummy.quaternion.identity(); dummy.updateMatrix(); this.mesh.setMatrixAt(i, dummy.matrix); this.mesh.setColorAt(i, col.setHex(0xffffff)); }
    this.group.add(this.mesh);
    for(let i=0;i<40;i++){
      const m = new THREE.SpriteMaterial({ map: glowTex, color:0xff5fa8, transparent:true, opacity:0, depthWrite:false });
      const s = new THREE.Sprite(m); s.scale.setScalar(0.7); s.visible=false; s.renderOrder=6;
      this.trail.push({ s, age:0, life:0.35, active:false }); this.group.add(s);
    }
    const ringGeo = new THREE.RingGeometry(0.55, 0.72, 40);
    for(let i=0;i<6;i++){
      const m = new THREE.MeshBasicMaterial({ color:0xffd23c, transparent:true, opacity:0, depthWrite:false, side:THREE.DoubleSide });
      const r = new THREE.Mesh(ringGeo, m); r.rotation.x = -Math.PI/2; r.position.y = 0.03; r.renderOrder=4;
      this.rings.push(r); this.group.add(r);
    }
  }

  burst(x:number,y:number,z:number, count:number, speed:number, life:number, size:number, colorHex:number, gravity=6, upBias=0.5){
    for(let n=0;n<count;n++){
      const i = this.cursor; this.cursor = (this.cursor+1)%this.cap;
      const a = Math.random()*Math.PI*2, r = Math.random();
      this.px[i*3]=x; this.px[i*3+1]=y; this.px[i*3+2]=z;
      this.vx[i*3]=Math.cos(a)*speed*r; this.vx[i*3+1]=speed*(0.3+Math.random()*upBias); this.vx[i*3+2]=Math.sin(a)*speed*r;
      this.life[i]=this.maxLife[i]=life*(0.5+Math.random()*0.7);
      this.size[i]=size*(0.6+Math.random()*0.8); this.grav[i]=gravity;
      this.mesh.setColorAt(i, col.setHex(colorHex));
    }
    if(this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
  snowKick(x:number,y:number,z:number, dirX:number, dirZ:number, power=1){
    this.burst(x,Math.max(y,0.15),z, Math.round(8+power*12), 2.5+power*3, 0.45, 0.19, 0xeef4ff, 7, 0.7);
    void dirX; void dirZ;
  }
  tackleBurst(x:number,z:number){ this.burst(x,0.3,z, 22, 4.5, 0.55, 0.24, 0xdfe9ff, 8, 0.5); }
  bouncePuff(x:number,z:number,vol:number){ if(vol>0.12) this.burst(x,0.12,z, Math.round(4+vol*8), 1.6, 0.35, 0.17, 0xe8e2ff, 5, 0.4); }
  goalBurst(x:number,z:number,team:number){
    const c = team===0? 0x4db8ff : 0xff5a5a;
    this.burst(x,1.6,z, 80, 7, 1.4, 0.34, c, 5, 1.2);
    this.burst(x,1.6,z, 44, 5, 1.1, 0.28, 0xffd23c, 5, 1.2);
    this.burst(x,0.4,z, 40, 4, 0.9, 0.5, 0xffffff, 7, 0.9);
  }

  ballTrail(dt:number, pos:THREE.Vector3, speed:number, hot:boolean){
    this.trailTimer -= dt;
    if(speed > 15 && this.trailTimer<=0){
      this.trailTimer = 0.014;
      const t = this.trail.find(t=>!t.active) ?? this.trail[0];
      t.active = true; t.age = 0; t.life = hot? 0.42: 0.28;
      t.s.visible = true; t.s.position.copy(pos);
      (t.s.material as THREE.SpriteMaterial).color.setHex(hot? 0xff5fa8 : 0xffffff);
      (t.s.material as THREE.SpriteMaterial).opacity = hot? 0.75: 0.45;
      t.s.scale.setScalar(hot? 0.85: 0.55);
    }
  }

  chargeRing(idx:number, x:number, z:number, active:boolean, frac:number, t:number){
    const r = this.rings[idx]; if(!r) return;
    const m = r.material as THREE.MeshBasicMaterial;
    const target = active? 0.85: 0;
    m.opacity += (target-m.opacity)*0.35;
    const pul = 1 + Math.sin(t*18)*0.06 + frac*0.35;
    r.scale.setScalar(pul); r.position.x=x; r.position.z=z;
    m.color.setHSL(0.13 - frac*0.10, 1, 0.55);
    r.visible = m.opacity>0.02;
  }

  update(dt:number, camera: THREE.Camera){
    for(let i=0;i<this.cap;i++){
      if(this.life[i]<=0) continue;
      this.life[i]-=dt;
      if(this.life[i]<=0){ dummy.position.set(0,-10,0); dummy.scale.setScalar(0.001); dummy.quaternion.identity(); }
      else {
        this.vx[i*3+1] -= this.grav[i]*dt;
        this.px[i*3]+=this.vx[i*3]*dt; this.px[i*3+1]+=this.vx[i*3+1]*dt; this.px[i*3+2]+=this.vx[i*3+2]*dt;
        if(this.px[i*3+1]<0.03){ this.px[i*3+1]=0.03; this.vx[i*3+1]*=-0.25; }
        const f = this.life[i]/this.maxLife[i];
        dummy.position.set(this.px[i*3], this.px[i*3+1], this.px[i*3+2]);
        dummy.quaternion.copy((camera as THREE.PerspectiveCamera).quaternion);
        dummy.scale.setScalar(Math.max(0.001, this.size[i]*Math.sqrt(f)));
      }
      dummy.updateMatrix(); this.mesh.setMatrixAt(i, dummy.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    for(const t of this.trail){
      if(!t.active) continue;
      t.age+=dt;
      if(t.age>=t.life){ t.active=false; t.s.visible=false; continue; }
      const f = 1 - t.age/t.life;
      (t.s.material as THREE.SpriteMaterial).opacity = f*0.7;
      const sc = t.s.scale.x*(1-dt*1.6); t.s.scale.setScalar(Math.max(0.05,sc));
    }
  }
}
