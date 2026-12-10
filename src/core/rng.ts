/** Seeded mulberry32 (house pattern). ?seed= reseeds every procedural decision. */
export class Rng {
  private s: number;
  constructor(seed = 2247){ this.s = seed>>>0; }
  next(){ let t = (this.s += 0x6D2B79F5); t = Math.imul(t ^ (t>>>15), t|1); t ^= t + Math.imul(t ^ (t>>>7), t|61); return ((t ^ (t>>>14))>>>0)/4294967296; }
  range(a:number,b:number){ return a + this.next()*(b-a); }
  pick<T>(arr: readonly T[]): T { return arr[Math.floor(this.next()*arr.length)%arr.length]; }
}
export function seedFromUrl(): number { try { const v = new URLSearchParams(location.search).get('seed'); return v? (parseInt(v,10)||2247) : 2247; } catch { return 2247; } }
