// Typed GDT builder (spec/04 "GDT"). Stage 2 uses it to build the loader
// table; the kernel uses the same builder for its own table (with user
// segments and the TSS), so descriptor encoding lives in exactly one place.

/** Access-byte bits. */
export const GDT_ACCESS = {
  PRESENT: 0x80,
  DPL1: 0x20,
  DPL2: 0x40,
  DPL3: 0x60,
  /** 1 = code/data segment, 0 = system segment (TSS, LDT, gates). */
  SEGMENT: 0x10,
  EXECUTABLE: 0x08,
  CONFORMING: 0x04,
  /** Code segments: readable. */
  READABLE: 0x02,
  /** Data segments: writable. */
  WRITABLE: 0x02,
  /** Data segments: expand-down. */
  EXPAND_DOWN: 0x04,
  ACCESSED: 0x01,
  /** System segment, type 9: 64-bit TSS, available. */
  TSS_AVAILABLE: 0x09,
} as const;

/** Flag nibble (the high half of the limit/flags byte). */
export const GDT_FLAGS = {
  /** Limit is in 4 KiB units instead of bytes. */
  GRANULARITY_4K: 0x8,
  /** 32-bit default operand/address size (must be 0 when LONG is set). */
  DEFAULT_32: 0x4,
  /** 64-bit code segment. */
  LONG: 0x2,
} as const;

export type Dpl = 0 | 1 | 2 | 3;

export interface GdtEntry {
  /** Byte offset in the table; the selector is this value with RPL 0. */
  selector: number;
  base: bigint;
  /** The 20-bit limit field: bytes, or 4 KiB units with GRANULARITY_4K. */
  limit: number;
  access: number;
  flags: number;
  /** True for the 16-byte TSS descriptor (it occupies two slots). */
  wide?: boolean;
}

export interface Gdt {
  /** The descriptor table. */
  bytes: Uint8Array;
  /** Value for the GDTR limit register (size - 1). */
  limit: number;
  entries: readonly GdtEntry[];
}

export interface SegmentOptions {
  dpl?: Dpl;
}

const SELECTOR_STEP = 8;
const TSS_SIZE = 16;

export class GdtBuilder {
  private readonly entries: GdtEntry[] = [];

  /** The mandatory null descriptor at offset 0. */
  null(): this {
    return this.add({ selector: 0, base: 0n, limit: 0, access: 0, flags: 0 });
  }

  /** 32-bit code segment, flat (base 0, 4 GiB limit), readable. */
  code32(selector: number, opts: SegmentOptions = {}): this {
    return this.add({
      selector,
      base: 0n,
      limit: 0xfffff,
      access: GDT_ACCESS.PRESENT | GDT_ACCESS.SEGMENT | GDT_ACCESS.EXECUTABLE | GDT_ACCESS.READABLE | dplBits(opts.dpl),
      flags: GDT_FLAGS.GRANULARITY_4K | GDT_FLAGS.DEFAULT_32,
    });
  }

  /** 64-bit code segment (L = 1, D = 0), flat, readable. */
  code64(selector: number, opts: SegmentOptions = {}): this {
    return this.add({
      selector,
      base: 0n,
      limit: 0xfffff,
      access: GDT_ACCESS.PRESENT | GDT_ACCESS.SEGMENT | GDT_ACCESS.EXECUTABLE | GDT_ACCESS.READABLE | dplBits(opts.dpl),
      flags: GDT_FLAGS.GRANULARITY_4K | GDT_FLAGS.LONG,
    });
  }

  /** Data segment, flat (base 0, 4 GiB limit), writable. */
  data(selector: number, opts: SegmentOptions = {}): this {
    return this.add({
      selector,
      base: 0n,
      limit: 0xfffff,
      access: GDT_ACCESS.PRESENT | GDT_ACCESS.SEGMENT | GDT_ACCESS.WRITABLE | dplBits(opts.dpl),
      flags: GDT_FLAGS.GRANULARITY_4K | GDT_FLAGS.DEFAULT_32,
    });
  }

  /** 64-bit TSS descriptor: 16 bytes, occupying `selector` and `selector + 8`. */
  tss(selector: number, base: bigint, limit: number): this {
    return this.add({ selector, base, limit, access: GDT_ACCESS.PRESENT | GDT_ACCESS.TSS_AVAILABLE, flags: 0, wide: true });
  }

  add(entry: GdtEntry): this {
    if (!Number.isInteger(entry.selector) || entry.selector < 0 || entry.selector % SELECTOR_STEP !== 0) {
      throw new Error(`GDT selector must be a multiple of 8: ${entry.selector}`);
    }
    if (entry.selector + (entry.wide ? TSS_SIZE : SELECTOR_STEP) > 0x10000) {
      throw new Error(`GDT selector out of range: ${entry.selector}`);
    }
    if (!Number.isInteger(entry.limit) || entry.limit < 0 || entry.limit > 0xfffff) {
      throw new Error(`GDT limit must fit 20 bits: ${entry.limit}`);
    }
    if (entry.base < 0n || entry.base > 0xffff_ffff_ffffn) {
      throw new Error(`GDT base must fit 48 bits: ${entry.base}`);
    }
    if (entry.access < 0 || entry.access > 0xff || entry.flags < 0 || entry.flags > 0xf) {
      throw new Error(`GDT access/flags out of range: ${entry.access}/${entry.flags}`);
    }
    for (const other of this.entries) {
      if (overlaps(entry, other)) throw new Error(`GDT selector ${entry.selector} overlaps ${other.selector}`);
    }
    this.entries.push({ ...entry });
    return this;
  }

  /** Encode the table. Unused slots are null descriptors. */
  build(): Gdt {
    if (!this.entries.some((e) => e.selector === 0 && e.access === 0 && e.base === 0n && e.limit === 0)) {
      throw new Error("GDT must start with a null descriptor");
    }
    const end = Math.max(...this.entries.map((e) => e.selector + (e.wide ? TSS_SIZE : SELECTOR_STEP)));
    const bytes = new Uint8Array(end);
    for (const e of this.entries) encodeEntry(bytes, e);
    return { bytes, limit: end - 1, entries: [...this.entries].sort((a, b) => a.selector - b.selector) };
  }
}

function dplBits(dpl: Dpl = 0): number {
  if (!Number.isInteger(dpl) || dpl < 0 || dpl > 3) throw new Error(`GDT dpl must be 0..3: ${dpl}`);
  return dpl * 0x20;
}

function overlaps(a: GdtEntry, b: GdtEntry): boolean {
  const aEnd = a.selector + (a.wide ? TSS_SIZE : SELECTOR_STEP);
  const bEnd = b.selector + (b.wide ? TSS_SIZE : SELECTOR_STEP);
  return a.selector < bEnd && b.selector < aEnd;
}

function encodeEntry(out: Uint8Array, e: GdtEntry): void {
  const base = e.base;
  out[e.selector + 0] = e.limit & 0xff;
  out[e.selector + 1] = (e.limit >> 8) & 0xff;
  out[e.selector + 2] = Number(base & 0xffn);
  out[e.selector + 3] = Number((base >> 8n) & 0xffn);
  out[e.selector + 4] = Number((base >> 16n) & 0xffn);
  out[e.selector + 5] = e.access;
  out[e.selector + 6] = ((e.flags & 0xf) << 4) | ((e.limit >> 16) & 0xf);
  out[e.selector + 7] = Number((base >> 24n) & 0xffn);
  if (e.wide) {
    for (let i = 0; i < 4; i++) out[e.selector + 8 + i] = Number((base >> BigInt(32 + 8 * i)) & 0xffn);
    // bytes 12..15 are reserved (zero)
  }
}
