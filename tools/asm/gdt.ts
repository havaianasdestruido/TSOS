// GDT builder (spec/04, step 05) - typed GDT construction for stage2 and kernel

export interface GdtEntryOpts {
  base: number;      // 32-bit base
  limit: number;     // 20-bit limit (0..0xFFFFF) ; if granularity=1 then limit in 4KiB pages
  access: number;    // 8-bit access byte
  flags: number;     // 4-bit flags nibble: G(3), D/B(2), L(1), AVL(0)  => value 0..15
}

export function encodeGdtEntry(base: number, limit: number, access: number, flags: number): bigint {
  const baseU = base >>> 0;
  const limitU = limit & 0xFFFFF;
  // layout: bytes 0-7 little endian, but we return as 64-bit integer host order
  // low 32 bits: limitLow(16) | baseLow(16)
  // high 32 bits: baseMid(8) | access(8) | limitHigh(4)+flags(4) | baseHigh(8)
  const limitLow = limitU & 0xFFFF;
  const baseLow = baseU & 0xFFFF;
  const baseMid = (baseU >> 16) & 0xFF;
  const baseHigh = (baseU >> 24) & 0xFF;
  const limitHigh = (limitU >> 16) & 0xF;
  const flagsN = flags & 0xF;
  const low = (limitLow) | (baseLow << 16);
  const high = baseMid | (access << 8) | ((limitHigh | (flagsN << 4)) << 16) | (baseHigh << 24);
  return (BigInt(high) << 32n) | BigInt(low >>> 0);
}

export function encodeGdtEntryBytes(base: number, limit: number, access: number, flags: number): Uint8Array {
  const v = encodeGdtEntry(base, limit, access, flags);
  const out = new Uint8Array(8);
  for(let i=0;i<8;i++) out[i] = Number((v >> BigInt(i*8)) & 0xFFn);
  return out;
}

// Preset flag nibbles
export const GDT_FLAGS = {
  // G=1 (4K), D=1 (32-bit), L=0, AVL=0 => 0b1100 = 0xC
  GRAN_4K_32: 0xC,
  // G=1, D=0, L=1 => 0b1010 = 0xA (64-bit)
  GRAN_4K_64: 0xA,
  // G=0, D=0, L=0 for 16-bit or TSS
  GRAN_BYTE: 0x0,
} as const;

// Preset access bytes
export const GDT_ACCESS = {
  // present=1, dpl=0, desc=1, exec=1, rw=1 => 0b10011010 = 0x9A
  CODE_KERNEL: 0x9A,
  // present=1, dpl=0, desc=1, exec=0, rw=1 => 0b10010010 = 0x92
  DATA_KERNEL: 0x92,
  // dpl=3 variants
  CODE_USER: 0xFA, // 0b11111010
  DATA_USER: 0xF2, // 0b11110010
  // TSS: present=1, dpl=0, desc=0, type=1001 => 0b10001001 = 0x89
  TSS: 0x89,
} as const;

export class GdtBuilder {
  private entries: bigint[] = [];
  private labels = new Map<string, number>(); // selector index

  constructor() {
    // null descriptor always at 0
    this.entries.push(0n);
  }

  /** Current entry count (including null) */
  get count(): number { return this.entries.length; }

  addEntry(base: number, limit: number, access: number, flags: number): number {
    const v = encodeGdtEntry(base, limit, access, flags);
    const idx = this.entries.length;
    this.entries.push(v);
    return idx; // index, selector = idx*8
  }

  addNull(): number {
    // already have null at 0, but allow adding extra zeros
    return this.addEntry(0,0,0,0);
  }

  addCodeSegment(dpl: number, longMode: boolean): number {
    const access = dpl === 0 ? GDT_ACCESS.CODE_KERNEL : GDT_ACCESS.CODE_USER;
    const flags = longMode ? GDT_FLAGS.GRAN_4K_64 : GDT_FLAGS.GRAN_4K_32;
    const limit = 0xFFFFF; // limit ignored in long mode but keep for uniformity (AF vs A0)
    return this.addEntry(0, limit, access, flags);
  }

  addDataSegment(dpl: number): number {
    const access = dpl === 0 ? GDT_ACCESS.DATA_KERNEL : GDT_ACCESS.DATA_USER;
    const flags = GDT_FLAGS.GRAN_4K_32; // data always 32-bit flag, but G=1
    return this.addEntry(0, 0xFFFFF, access, flags);
  }

  /** 16-byte TSS descriptor: occupies 2 entries (per Intel 64-bit TSS). Returns index of first entry */
  addTss(base: number, limit: number): number {
    const baseU = base >>> 0;
    // TSS descriptor low 8 bytes: baseLow, baseMid, access, limitHigh+flags(0), baseHigh
    // but 64-bit TSS uses 16-byte descriptor: second half holds baseHigh 32 bits
    const limitU = limit & 0xFFFFF;
    const low = encodeGdtEntry(baseU, limitU, GDT_ACCESS.TSS, 0x0);
    // low part already encoded; high part: base >>32 | zero
    const highBase = Math.floor(base / 0x100000000) >>> 0; // for 64-bit base (usually 0 for lower)
    const high = BigInt(highBase);
    const idx = this.entries.length;
    this.entries.push(low);
    this.entries.push(high); // second entry
    return idx;
  }

  /** Add entry with name -> selector */
  addEntryNamed(name:string, base:number, limit:number, access:number, flags:number): number {
    const idx = this.addEntry(base,limit,access,flags);
    this.labels.set(name, idx*8);
    return idx;
  }

  /** Get selector (offset) by index */
  selector(idx:number, rpl=0): number { return (idx*8) | rpl; }

  getSelectorByName(name:string): number | undefined { return this.labels.get(name); }

  /** Build raw GDT bytes */
  build(): Uint8Array {
    const out = new Uint8Array(this.entries.length * 8);
    for(let i=0;i<this.entries.length;i++){
      const v = this.entries[i];
      for(let b=0;b<8;b++) out[i*8+b] = Number((v>>BigInt(b*8)) & 0xFFn);
    }
    return out;
  }

  /** Build GDT Pointer structure: 2-byte limit + 4-byte base (for LGDT in 32-bit) or 2+8 for 64-bit.
   *  We return 6-byte structure (limit + base32) used in protected transition. Caller can extend to 10 for 64.
   */
  buildPtr(baseAddr:number): Uint8Array {
    const gdtBytes = this.build();
    const limit = gdtBytes.length - 1;
    const ptr = new Uint8Array(6);
    ptr[0] = limit & 0xff; ptr[1] = (limit>>8)&0xff;
    ptr[2] = baseAddr & 0xff; ptr[3] = (baseAddr>>8)&0xff;
    ptr[4] = (baseAddr>>16)&0xff; ptr[5] = (baseAddr>>24)&0xff;
    return ptr;
  }
  /** Build 10-byte pointer for 64-bit LGDT (limit 2 + base 8) */
  buildPtr64(baseAddr: number | bigint): Uint8Array {
    const gdtBytes = this.build();
    const limit = gdtBytes.length - 1;
    const base = typeof baseAddr === 'bigint' ? baseAddr : BigInt(baseAddr);
    const ptr = new Uint8Array(10);
    ptr[0] = limit & 0xff; ptr[1] = (limit>>8)&0xff;
    for(let i=0;i<8;i++) ptr[2+i] = Number((base >> BigInt(i*8)) & 0xFFn);
    return ptr;
  }

  entriesAsBigInt(): bigint[] { return [...this.entries]; }
  entriesAsBytes(): Uint8Array { return this.build(); }
}

// Convenience: create standard kernel GDT per spec: null, kernel code/data, user code/data, TSS placeholder
export function createKernelGdt(tssBase=0, tssLimit=0): GdtBuilder {
  const b = new GdtBuilder();
  b.addCodeSegment(0, false); // idx1: kernel code 32
  b.addDataSegment(0);        // idx2: kernel data
  b.addCodeSegment(3, false); // idx3: user code 32
  b.addDataSegment(3);        // idx4: user data
  // 64-bit code segment for long mode at idx5
  b.addCodeSegment(0, true);
  // data64 same as data but with different flags? Use normal
  b.addDataSegment(0);
  if(tssBase!==0 || tssLimit!==0) b.addTss(tssBase, tssLimit);
  return b;
}

// Alias for compatibility
export const Gdt = GdtBuilder;
export function createGdt(): GdtBuilder { return new GdtBuilder(); }
