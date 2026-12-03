// Paging bootstrap helpers (spec/05, step 06) - PML4 construction

export const PAGE_FLAGS = {
  PRESENT: 1 << 0,   // 0x001
  WRITABLE: 1 << 1,  // 0x002
  USER: 1 << 2,      // 0x004
  PWT: 1 << 3,       // 0x008
  PCD: 1 << 4,       // 0x010
  ACCESSED: 1 << 5,  // 0x020
  DIRTY: 1 << 6,     // 0x040
  HUGE: 1 << 7,      // 0x080 (PS)
  GLOBAL: 1 << 8,    // 0x100
  NX: 1n << 63n,
} as const;

export function makePte(physAddr: number | bigint, flags: number): bigint {
  const addr = typeof physAddr === 'bigint' ? physAddr : BigInt(physAddr);
  // phys must be 4K aligned; mask bits 12-51
  const masked = addr & 0x000FFFFFFFFFF000n;
  return masked | BigInt(flags & 0xFFF);
}

export function makePte2M(physAddr: number | bigint, flags: number): bigint {
  const addr = typeof physAddr === 'bigint' ? physAddr : BigInt(physAddr);
  const masked = addr & 0x000FFFFFFFE00000n; // 2M aligned, bits 21-51
  return masked | BigInt(flags | PAGE_FLAGS.HUGE);
}
export function makePte1G(physAddr: number | bigint, flags: number): bigint {
  const addr = typeof physAddr === 'bigint' ? physAddr : BigInt(physAddr);
  const masked = addr & 0x000FFFFFC0000000n; // 1G aligned bits 30-51
  return masked | BigInt(flags | PAGE_FLAGS.HUGE);
}

export function indexPML4(va: number | bigint): number {
  const v = typeof va === 'bigint' ? va : BigInt(va);
  return Number((v >> 39n) & 0x1FFn);
}
export function indexPDPT(va: number | bigint): number { const v = typeof va === 'bigint' ? va : BigInt(va); return Number((v>>30n)&0x1FFn); }
export function indexPD(va: number | bigint): number { const v = typeof va === 'bigint' ? va : BigInt(va); return Number((v>>21n)&0x1FFn); }
export function indexPT(va: number | bigint): number { const v = typeof va === 'bigint' ? va : BigInt(va); return Number((v>>12n)&0x1FFn); }

export interface PageTable {
  /** physical address of this table */
  physAddr: number;
  entries: bigint[]; // 512 entries
  bytes(): Uint8Array;
}

export function createPageTable(physAddr: number): PageTable {
  const entries = new Array<bigint>(512).fill(0n);
  return {
    physAddr,
    entries,
    bytes(): Uint8Array {
      const out = new Uint8Array(512*8);
      for(let i=0;i<512;i++){
        const e = entries[i];
        for(let b=0;b<8;b++) out[i*8+b] = Number((e>>BigInt(b*8)) & 0xFFn);
      }
      return out;
    }
  };
}

export class PagingBuilder {
  tables: Map<number, PageTable> = new Map();
  // track allocation address
  nextPhys: number;
  constructor(startPhys = 0x1000){
    this.nextPhys = startPhys;
  }
  allocTable(): PageTable {
    const t = createPageTable(this.nextPhys);
    this.tables.set(this.nextPhys, t);
    this.nextPhys += 0x1000;
    return t;
  }
  getTable(phys:number): PageTable | undefined { return this.tables.get(phys); }

  // link parent[ idx ] -> child table
  link(parentPhys:number, idx:number, childPhys:number, flags:number = PAGE_FLAGS.PRESENT | PAGE_FLAGS.WRITABLE): void {
    const parent = this.tables.get(parentPhys);
    if(!parent) throw new Error(`parent table ${parentPhys.toString(16)} not found`);
    parent.entries[idx] = makePte(childPhys, flags);
  }

  /** Identity map using 2M huge pages: maps [startPhys, startPhys+size) to VA [startVA, ...) */
  mapHuge2M(pml4Phys:number, pdptPhys:number, pdPhys:number, startVA:number|bigint, startPhys:number|bigint, size:number, flags:number): void {
    const vaBase = typeof startVA === 'bigint' ? startVA : BigInt(startVA);
    const paBase = typeof startPhys === 'bigint' ? startPhys : BigInt(startPhys);
    // For simplicity assume PML4[0], PDPT[0], PD covers contiguous 2M pages. Caller ensures tables linked.
    // We'll map via PD entries.
    const pd = this.tables.get(pdPhys);
    if(!pd) throw new Error(`PD ${pdPhys.toString(16)} missing`);
    const pml4Idx = indexPML4(vaBase);
    const pdptIdx = indexPDPT(vaBase);
    // Ensure linking: our caller should have linked PML4->PDPT and PDPT->PD. But we also allow if not linked, we link?
    // Map each 2M chunk
    const pages = Math.ceil(size / (2*1024*1024));
    let va = vaBase;
    let pa = paBase;
    for(let i=0;i<pages;i++){
      const pdIdx = indexPD(va);
      // If mapping spans beyond single PD (512 entries *2M =1G), we need multiple PDs - but for now assume within 1G
      pd.entries[pdIdx] = makePte2M(pa, flags);
      va += 0x200000n;
      pa += 0x200000n;
    }
    // silence unused pml4Idx/pdptIdx - they are for verification
    void pml4Idx; void pdptIdx;
  }

  /** Build minimal bootstrap paging:
   *  - PML4 at 0x1000
   *  - PDPT at 0x2000
   *  - PD   at 0x3000
   *  - Optional second PDPT/PD for higher half mapping at 0xFFFF_FFFF_8000_0000
   *  Identity maps first `identitySize` bytes (default 16M via 2M pages) at VA 0x0.
   *  Also maps higher half kernel at KERNEL_HIGH (0xFFFF_FFFF_8000_0000) to same physical if `mapHigherHalf` true.
   *  Also maps direct map at 0xFFFF_8000_0000_0000 if requested.
   */
  static buildBootstrap(opts:{
    pml4Phys?: number,
    identitySize?: number,
    mapHigherHalf?: boolean,
    kernelHigh?: bigint | number,
    directMapBase?: bigint | number,
  } = {}): { builder:PagingBuilder, pml4Phys:number, tables: Map<number, PageTable>, flatBytes: Uint8Array } {
    const pml4Phys = opts.pml4Phys ?? 0x1000;
    const builder = new PagingBuilder(pml4Phys);
    const pml4 = builder.allocTable(); // 0x1000
    if(pml4.physAddr !== pml4Phys) throw new Error(`PML4 phys mismatch`);
    const pdptLow = builder.allocTable(); // 0x2000
    const pdLow = builder.allocTable();   // 0x3000
    // link identity
    builder.link(pml4.physAddr, 0, pdptLow.physAddr, PAGE_FLAGS.PRESENT|PAGE_FLAGS.WRITABLE);
    builder.link(pdptLow.physAddr, 0, pdLow.physAddr, PAGE_FLAGS.PRESENT|PAGE_FLAGS.WRITABLE);
    const identitySize = opts.identitySize ?? 16*1024*1024; // 16MB
    const flags = PAGE_FLAGS.PRESENT|PAGE_FLAGS.WRITABLE;
    builder.mapHuge2M(pml4.physAddr, pdptLow.physAddr, pdLow.physAddr, 0, 0, identitySize, flags);

    if(opts.mapHigherHalf){
      const kernelHigh = opts.kernelHigh ?? 0xFFFF_FFFF_8000_0000n;
      const khIdxPML4 = indexPML4(kernelHigh);
      const khIdxPDPT = indexPDPT(kernelHigh);
      // allocate higher half tables at 0x4000,0x5000
      const pdptHigh = builder.allocTable(); // 0x4000
      const pdHigh = builder.allocTable();   // 0x5000
      // PML4[511] -> PDPT_High
      builder.link(pml4.physAddr, khIdxPML4, pdptHigh.physAddr, PAGE_FLAGS.PRESENT|PAGE_FLAGS.WRITABLE);
      builder.link(pdptHigh.physAddr, khIdxPDPT, pdHigh.physAddr, PAGE_FLAGS.PRESENT|PAGE_FLAGS.WRITABLE);
      // map same physical range at higher half
      builder.mapHuge2M(pml4.physAddr, pdptHigh.physAddr, pdHigh.physAddr, kernelHigh, 0, identitySize, flags);
    }

    if(opts.directMapBase !== undefined){
      const dmb = opts.directMapBase as bigint;
      const dmIdxPML4 = indexPML4(dmb);
      const dmIdxPDPT = indexPDPT(dmb);
      const pdptDm = builder.allocTable();
      const pdDm = builder.allocTable();
      builder.link(pml4.physAddr, dmIdxPML4, pdptDm.physAddr, PAGE_FLAGS.PRESENT|PAGE_FLAGS.WRITABLE);
      builder.link(pdptDm.physAddr, dmIdxPDPT, pdDm.physAddr, PAGE_FLAGS.PRESENT|PAGE_FLAGS.WRITABLE);
      builder.mapHuge2M(pml4.physAddr, pdptDm.physAddr, pdDm.physAddr, dmb, 0, identitySize, flags);
    }

    // Flatten tables into one blob covering from pml4Phys to nextPhys
    const totalSize = builder.nextPhys - pml4Phys;
    const flat = new Uint8Array(totalSize);
    for(const [phys, tbl] of builder.tables){
      flat.set(tbl.bytes(), phys - pml4Phys);
    }
    return { builder, pml4Phys, tables: builder.tables, flatBytes: flat };
  }

  /** Flatten all tables to Uint8Array ordered by phys address */
  flat(): Uint8Array {
    if(this.tables.size===0) return new Uint8Array(0);
    const minPhys = Math.min(...this.tables.keys());
    const maxPhys = Math.max(...this.tables.keys());
    const total = (maxPhys - minPhys) + 0x1000;
    const out = new Uint8Array(total);
    for(const [phys, tbl] of this.tables){
      out.set(tbl.bytes(), phys - minPhys);
    }
    return out;
  }
}

// Helper to create PML4 for step06 verification: identity map N pages
export function createIdentityPml4(lowPages=8): Uint8Array {
  // use helper above: identity 2M pages * lowPages
  const { flatBytes } = PagingBuilder.buildBootstrap({ identitySize: lowPages * 2*1024*1024, mapHigherHalf: true });
  return flatBytes;
}

export function buildPml4Bootstrap(): Uint8Array { return createIdentityPml4(); }
