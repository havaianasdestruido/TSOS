// Shared machinery of the x86 instruction-builder DSL (spec/02 §2.1).
//
// An `AsmImage` owns the byte stream, the labels and the fixups. The per-mode
// assemblers (`real16`, `prot32`, `long64`) only append machine code to it, so
// one boot blob can hold 16-bit, 32-bit and 64-bit code that shares labels
// (stage 2 is exactly that: real mode -> protected mode -> long mode).

export const R16 = { ax: 0, cx: 1, dx: 2, bx: 3, sp: 4, bp: 5, si: 6, di: 7 } as const;
export const R8 = { al: 0, cl: 1, dl: 2, bl: 3, ah: 4, ch: 5, dh: 6, bh: 7 } as const;
export const R32 = { eax: 0, ecx: 1, edx: 2, ebx: 3, esp: 4, ebp: 5, esi: 6, edi: 7 } as const;
export const R64 = {
  rax: 0, rcx: 1, rdx: 2, rbx: 3, rsp: 4, rbp: 5, rsi: 6, rdi: 7,
  r8: 8, r9: 9, r10: 10, r11: 11, r12: 12, r13: 13, r14: 14, r15: 15,
} as const;
/** 32-bit registers addressable in long mode (adds r8d..r15d). */
export const R32X = { ...R32, r8d: 8, r9d: 9, r10d: 10, r11d: 11, r12d: 12, r13d: 13, r14d: 14, r15d: 15 } as const;
/** 8-bit registers addressable in long mode (ah/ch/dh/bh do not exist there). */
export const R8X = {
  al: 0, cl: 1, dl: 2, bl: 3, spl: 4, bpl: 5, sil: 6, dil: 7,
  r8b: 8, r9b: 9, r10b: 10, r11b: 11, r12b: 12, r13b: 13, r14b: 14, r15b: 15,
} as const;
export const SREG = { es: 0, cs: 1, ss: 2, ds: 3, fs: 4, gs: 5 } as const;

export type Reg16 = (typeof R16)[keyof typeof R16];
export type Reg8 = (typeof R8)[keyof typeof R8];
export type Reg32 = (typeof R32)[keyof typeof R32];
export type Reg64 = (typeof R64)[keyof typeof R64];
export type Reg32X = (typeof R32X)[keyof typeof R32X];
export type Reg8X = (typeof R8X)[keyof typeof R8X];
export type SReg = (typeof SREG)[keyof typeof SREG];

/** A displacement: a number, or the name of a label (its absolute address). */
export type Disp = number | string;

export interface Mem16 { readonly kind: "m16"; readonly base?: Reg16; readonly disp: Disp; readonly seg?: SReg }
export interface Mem32 { readonly kind: "m32"; readonly base?: Reg32; readonly disp: number; readonly label?: string }
export interface Mem64 { readonly kind: "m64"; readonly rip?: { readonly label: string; readonly addend: number }; readonly base?: Reg64; readonly disp: number }
export type Mem = Mem16 | Mem32 | Mem64;

/** 16-bit addressing (real mode): `[disp]`, `[seg:disp]`, `[bx|si|di|bp + disp]`. */
export const M16 = {
  abs: (disp: Disp, seg?: SReg): Mem16 => ({ kind: "m16", disp, seg }),
  base: (base: Reg16, disp = 0, seg?: SReg): Mem16 => ({ kind: "m16", base, disp, seg }),
};
/** 32-bit addressing (protected mode): `[disp32]`, `[reg + disp]`. */
export const M32 = {
  abs: (disp: Disp): Mem32 => (typeof disp === "string" ? { kind: "m32", disp: 0, label: disp } : { kind: "m32", disp }),
  base: (base: Reg32, disp = 0): Mem32 => ({ kind: "m32", base, disp }),
};
/** 64-bit addressing (long mode): `[rip + label + addend]`, `[reg + disp]`. */
export const M64 = {
  rip: (label: string, addend = 0): Mem64 => ({ kind: "m64", rip: { label, addend }, disp: 0 }),
  base: (base: Reg64, disp = 0): Mem64 => ({ kind: "m64", base, disp }),
};

// ---------------------------------------------------------------------------
// Image: byte stream + labels + fixups
// ---------------------------------------------------------------------------

export type FixupKind = "rel8" | "rel16" | "rel32" | "abs16" | "abs32" | "abs64";

export interface Fixup {
  /** Offset of the field inside the image. */
  at: number;
  /** Offset of the next instruction (what PC-relative displacements are relative to). */
  end: number;
  label: string;
  kind: FixupKind;
  addend: number;
}

const FIXUP_WIDTH: Record<FixupKind, number> = { rel8: 1, rel16: 2, rel32: 4, abs16: 2, abs32: 4, abs64: 8 };

export class AsmImage {
  readonly org: number;
  private readonly bytes: number[] = [];
  private readonly labels = new Map<string, number>(); // label -> offset from the start
  private readonly fixups: Fixup[] = [];

  constructor(org = 0) { this.org = org; }

  /** Number of bytes emitted so far. */
  get size(): number { return this.bytes.length; }
  /** Current absolute address (org + offset). */
  get here(): number { return this.org + this.bytes.length; }

  label(name: string): void {
    if (this.labels.has(name)) throw new Error(`duplicate label: ${name}`);
    this.labels.set(name, this.bytes.length);
  }
  /** Absolute address of a label (throws when it is not defined). */
  address(name: string): number {
    const off = this.labels.get(name);
    if (off === undefined) throw new Error(`undefined label: ${name}`);
    return this.org + off;
  }
  /** All labels with their absolute addresses (debugging, tests). */
  symbols(): ReadonlyMap<string, number> {
    const out = new Map<string, number>();
    for (const [name, off] of this.labels) out.set(name, this.org + off);
    return out;
  }

  byte(v: number): void {
    if (!Number.isInteger(v) || v < -128 || v > 255) throw new Error(`byte out of range: ${v}`);
    this.bytes.push(v & 0xff);
  }
  word(v: number): void {
    if (!Number.isInteger(v) || v < -32768 || v > 65535) throw new Error(`word out of range: ${v}`);
    this.bytes.push(v & 0xff, (v >> 8) & 0xff);
  }
  dword(v: number): void {
    if (!Number.isInteger(v) || v < -2147483648 || v > 4294967295) throw new Error(`dword out of range: ${v}`);
    for (let i = 0; i < 4; i++) this.bytes.push((v >>> (8 * i)) & 0xff);
  }
  qword(v: bigint): void {
    if (v < -0x8000_0000_0000_0000n || v > 0xffff_ffff_ffff_ffffn) throw new Error(`qword out of range: ${v}`);
    for (let i = 0; i < 8; i++) this.bytes.push(Number((v >> BigInt(8 * i)) & 0xffn));
  }

  /** Reserve a field and record how to fill it once every label is known. */
  fixup(kind: FixupKind, label: string, addend = 0): Fixup {
    const at = this.bytes.length;
    const width = FIXUP_WIDTH[kind];
    for (let i = 0; i < width; i++) this.bytes.push(0);
    const f: Fixup = { at, end: at + width, label, kind, addend };
    this.fixups.push(f);
    return f;
  }

  /** Pad with `fill` until the image is `size` bytes long. */
  padTo(size: number, fill = 0): void {
    if (this.bytes.length > size) throw new Error(`image is ${this.bytes.length} B, exceeds ${size} B`);
    while (this.bytes.length < size) this.byte(fill);
  }
  /** Pad with `fill` until the current absolute address is a multiple of `n`. */
  align(n: number, fill = 0): void {
    if (!Number.isInteger(n) || n <= 0) throw new Error(`alignment must be a positive integer: ${n}`);
    while (this.here % n !== 0) this.byte(fill);
  }

  /** Resolve every fixup and return the machine code. */
  finish(): Uint8Array {
    const out = Uint8Array.from(this.bytes);
    const put = (at: number, v: number, width: number) => {
      for (let i = 0; i < width; i++) out[at + i] = (v >>> (8 * i)) & 0xff;
    };
    for (const f of this.fixups) {
      const target = this.labels.get(f.label);
      if (target === undefined) throw new Error(`undefined label: ${f.label}`);
      const abs = this.org + target + f.addend;
      switch (f.kind) {
        case "abs16": put(f.at, abs, 2); break;
        case "abs32": put(f.at, abs, 4); break;
        case "abs64": {
          const v = BigInt(abs);
          for (let i = 0; i < 8; i++) out[f.at + i] = Number((v >> BigInt(8 * i)) & 0xffn);
          break;
        }
        default: {
          const rel = abs - (this.org + f.end);
          const [lo, hi, name] = f.kind === "rel8" ? [-128, 127, "rel8"] : f.kind === "rel16" ? [-32768, 32767, "rel16"] : [-2147483648, 2147483647, "rel32"];
          if (rel < lo || rel > hi) throw new Error(`${name} out of range to ${f.label}: ${rel}`);
          put(f.at, rel, FIXUP_WIDTH[f.kind]);
        }
      }
    }
    return out;
  }
}

// ---------------------------------------------------------------------------
// Encoder: instruction encodings shared by the three CPU modes
// ---------------------------------------------------------------------------

export type OpSize = 8 | 16 | 32 | 64;

/** The classic ALU group (opcode base for `op r/m, r`, short form for `op eax, imm`, /digit). */
export const ALU = {
  add: { rm: 0x00, eax: 0x05, ext: 0 },
  or: { rm: 0x08, eax: 0x0d, ext: 1 },
  adc: { rm: 0x10, eax: 0x15, ext: 2 },
  sbb: { rm: 0x18, eax: 0x1d, ext: 3 },
  and: { rm: 0x20, eax: 0x25, ext: 4 },
  sub: { rm: 0x28, eax: 0x2d, ext: 5 },
  xor: { rm: 0x30, eax: 0x35, ext: 6 },
  cmp: { rm: 0x38, eax: 0x3d, ext: 7 },
} as const;
export type AluOp = keyof typeof ALU;

export const SHIFT = { rol: 0, ror: 1, rcl: 2, rcr: 3, shl: 4, shr: 5, sar: 7 } as const;
export type ShiftOp = keyof typeof SHIFT;

export const CC = {
  o: 0, no: 1, b: 2, c: 2, nae: 2, ae: 3, nb: 3, nc: 3, e: 4, z: 4, ne: 5, nz: 5,
  be: 6, na: 6, a: 7, nbe: 7, s: 8, ns: 9, p: 10, pe: 10, np: 11, po: 11,
  l: 12, nge: 12, ge: 13, nl: 13, le: 14, ng: 14, g: 15, nle: 15,
} as const;
export type Cc = keyof typeof CC;

/** Segment override prefixes, indexed by segment register number (es cs ss ds fs gs). */
const SEG_PREFIX = [0x26, 0x2e, 0x36, 0x3e, 0x64, 0x65];
/** ModRM r/m encodings of the 16-bit base registers, indexed by register number (ax cx dx bx sp bp si di). */
const R16_RM: (number | undefined)[] = [undefined, undefined, undefined, 7, undefined, 6, 4, 5];

const fitsInt8 = (v: number): boolean => v >= -128 && v <= 127;

export interface AsmOptions {
  /** Absolute address of the first byte (default 0). */
  org?: number;
  /** Append to an existing image instead of creating one (shares labels). */
  image?: AsmImage;
}

export abstract class AsmBase {
  abstract readonly mode: 16 | 32 | 64;
  readonly img: AsmImage;

  constructor(opts: AsmOptions = {}) { this.img = opts.image ?? new AsmImage(opts.org ?? 0); }

  get org(): number { return this.img.org; }
  /** Current absolute address (org + offset). */
  get here(): number { return this.img.here; }

  // ---- directives -------------------------------------------------------
  label(name: string): this { this.img.label(name); return this; }
  db(...vals: number[]): this { for (const v of vals) this.byte(v); return this; }
  dw(...vals: number[]): this { for (const v of vals) this.word(v); return this; }
  dd(...vals: number[]): this { for (const v of vals) this.dword(v); return this; }
  dq(...vals: bigint[]): this { for (const v of vals) this.qword(v); return this; }
  /** NUL-terminated ASCII string. */
  asciz(s: string): this {
    for (const ch of s) {
      const c = ch.codePointAt(0)!;
      if (c > 0x7f) throw new Error(`non-ASCII char in asciz: ${ch}`);
      this.byte(c);
    }
    return this.byte(0);
  }
  /** dd <label address>: a 32-bit field filled in once the label is known. */
  ddLabel(label: string, addend = 0): this { this.img.fixup("abs32", label, addend); return this; }
  /** Pad with zeros until the image is `size` bytes long. */
  padTo(size: number): this { this.img.padTo(size); return this; }
  /** Pad with `fill` until the current address is a multiple of `n`. */
  align(n: number, fill = 0): this { this.img.align(n, fill); return this; }

  // ---- output -----------------------------------------------------------
  /** Resolve fixups and return the machine code. */
  finish(): Uint8Array { return this.img.finish(); }
  /** Label -> absolute address (debugging, tests). */
  symbols(): ReadonlyMap<string, number> { return this.img.symbols(); }

  // ---- mode-independent instructions ------------------------------------
  cli(): this { return this.byte(0xfa); }
  sti(): this { return this.byte(0xfb); }
  cld(): this { return this.byte(0xfc); }
  std(): this { return this.byte(0xfd); }
  hlt(): this { return this.byte(0xf4); }
  nop(): this { return this.byte(0x90); }
  lodsb(): this { return this.byte(0xac); }
  stosb(): this { return this.byte(0xaa); }
  movsb(): this { return this.byte(0xa4); }
  scasb(): this { return this.byte(0xae); }
  /** REP prefix (use before a string instruction). */
  rep(): this { return this.byte(0xf3); }
  /** REPNE/REPNZ prefix. */
  repnz(): this { return this.byte(0xf2); }
  ret(): this { return this.byte(0xc3); }
  retf(): this { return this.byte(0xcb); }
  leave(): this { return this.byte(0xc9); }
  pushf(): this { return this.byte(0x9c); }
  popf(): this { return this.byte(0x9d); }
  int(n: number): this { return this.byte(0xcd).byte(n); }
  int3(): this { return this.byte(0xcc); }
  cpuid(): this { return this.byte(0x0f).byte(0xa2); }
  rdmsr(): this { return this.byte(0x0f).byte(0x32); }
  wrmsr(): this { return this.byte(0x0f).byte(0x30); }
  rdtsc(): this { return this.byte(0x0f).byte(0x31); }
  /** out dx, al */
  outDxAl(): this { return this.byte(0xee); }
  /** in al, dx */
  inAlDx(): this { return this.byte(0xec); }
  /** out imm8, al */
  outImm8Al(port: number): this { return this.byte(0xe6).byte(port); }
  /** in al, imm8 */
  inAlImm8(port: number): this { return this.byte(0xe4).byte(port); }

  // ---- primitives -------------------------------------------------------
  protected byte(v: number): this { this.img.byte(v); return this; }
  protected word(v: number): this { this.img.word(v); return this; }
  protected dword(v: number): this { this.img.dword(v); return this; }
  protected qword(v: bigint): this { this.img.qword(v); return this; }
  protected imm(size: 8 | 16 | 32, v: number): this {
    if (size === 8) return this.byte(v);
    if (size === 16) return this.word(v);
    return this.dword(v);
  }

  /** 0x66 when the operand size differs from the mode's default (REX.W covers 64). */
  protected opSizePrefix(size: OpSize): this {
    if (size === 64 && this.mode !== 64) throw new Error(`64-bit operands need long mode`);
    if (size === 8 || size === 64) return this;
    if (size !== (this.mode === 16 ? 16 : 32)) this.byte(0x66);
    return this;
  }
  protected segPrefix(m: Mem): this {
    if (m.kind === "m16" && m.seg !== undefined) this.byte(SEG_PREFIX[m.seg]);
    return this;
  }
  /** REX prefix (long mode only): W from the operand size, R/B from the register numbers. */
  protected rex(size: OpSize, reg: number, rm: number | Mem): this {
    if (this.mode !== 64) return this;
    const r = reg >> 3;
    const b = typeof rm === "number" ? rm >> 3 : rm.base !== undefined ? rm.base >> 3 : 0;
    const w = size === 64 ? 1 : 0;
    // spl/bpl/sil/dil only exist when a REX prefix is present
    const byteReg = size === 8 && ((reg & 7) >= 4 || (typeof rm === "number" && (rm & 7) >= 4));
    if (w || r || b || byteReg) this.byte(0x40 | (w << 3) | (r << 2) | b);
    return this;
  }
  /** ModRM for two registers. */
  protected modrmRR(reg: number, rm: number): this { return this.byte(0xc0 | ((reg & 7) << 3) | (rm & 7)); }
  /** ModRM (+SIB, displacement) for a memory operand; returns the fixup of a RIP-relative one. */
  protected modrm(reg: number, m: Mem): Fixup | null {
    const r = (reg & 7) << 3;
    if (this.mode === 16) {
      if (m.kind !== "m16") throw new Error(`real mode needs a 16-bit memory operand, got ${m.kind}`);
      if (m.base === undefined) { this.byte(r | 0x06); return this.disp16(m.disp); }
      const rm = R16_RM[m.base];
      if (rm === undefined) throw new Error(`register ${m.base} cannot be a 16-bit base (use bx, si, di or bp)`);
      if (m.disp === 0) {
        if (m.base === R16.bp) this.byte(0x40 | r | rm).byte(0); // [bp] needs a displacement
        else this.byte(r | rm);
        return null;
      }
      if (typeof m.disp === "number" && fitsInt8(m.disp)) { this.byte(0x40 | r | rm).byte(m.disp); return null; }
      this.byte(0x80 | r | rm);
      return this.disp16(m.disp);
    }
    if (this.mode === 32) {
      if (m.kind !== "m32") throw new Error(`protected mode needs a 32-bit memory operand, got ${m.kind}`);
      if (m.base === undefined) {
        this.byte(r | 0x05);
        return m.label !== undefined ? this.img.fixup("abs32", m.label) : (this.dword(m.disp), null);
      }
      this.modrmBase(r, m.base & 7, m.disp);
      return null;
    }
    if (m.kind !== "m64") throw new Error(`long mode needs a 64-bit memory operand, got ${m.kind}`);
    if (m.rip !== undefined) { this.byte(r | 0x05); return this.img.fixup("rel32", m.rip.label, m.rip.addend); }
    if (m.base === undefined) throw new Error(`64-bit memory operand needs a base register or rip`);
    this.modrmBase(r, m.base & 7, m.disp);
    return null;
  }
  /** ModRM for `[base + disp]` with a 32/64-bit base register. */
  private modrmBase(r: number, base: number, disp: number): void {
    const mod = disp === 0 && base !== 5 ? 0x00 : fitsInt8(disp) ? 0x40 : 0x80;
    if (base === 4) this.byte(mod | r | 4).byte(0x24); // esp/rsp need a SIB byte
    else this.byte(mod | r | base);
    if (mod === 0x40) this.byte(disp);
    else if (mod === 0x80) this.dword(disp);
  }
  private disp16(disp: Disp): Fixup | null {
    if (typeof disp === "string") return this.img.fixup("abs16", disp);
    this.word(disp);
    return null;
  }
  /** Fix a RIP-relative displacement once the rest of the instruction was emitted. */
  protected endInsn(fix: Fixup | null): void { if (fix) fix.end = this.img.size; }

  // ---- data movement ----------------------------------------------------
  /** mov r/m, r */
  protected encMovRR(size: OpSize, dst: number, src: number): this {
    this.opSizePrefix(size); this.rex(size, src, dst);
    return this.byte(size === 8 ? 0x88 : 0x89).modrmRR(src, dst);
  }
  /** mov r, r/m */
  protected encMovRM(size: OpSize, dst: number, m: Mem): this {
    this.opSizePrefix(size); this.segPrefix(m); this.rex(size, dst, m);
    this.byte(size === 8 ? 0x8a : 0x8b).modrm(dst, m);
    return this;
  }
  /** mov r/m, r */
  protected encMovMR(size: OpSize, m: Mem, src: number): this {
    this.opSizePrefix(size); this.segPrefix(m); this.rex(size, src, m);
    this.byte(size === 8 ? 0x88 : 0x89).modrm(src, m);
    return this;
  }
  /** mov r, imm */
  protected encMovRI(size: OpSize, r: number, imm: number | bigint): this {
    this.opSizePrefix(size); this.rex(size, 0, r);
    this.byte((size === 8 ? 0xb0 : 0xb8) + (r & 7));
    if (size === 64) return this.qword(imm as bigint);
    return this.imm(size, imm as number);
  }
  /** mov r, <label address> */
  protected encMovRL(size: OpSize, r: number, label: string): this {
    this.opSizePrefix(size); this.rex(size, 0, r);
    this.byte(0xb8 + (r & 7));
    this.img.fixup(size === 64 ? "abs64" : size === 16 ? "abs16" : "abs32", label);
    return this;
  }
  /** mov r/m, imm */
  protected encMovMI(size: OpSize, m: Mem, imm: number): this {
    this.opSizePrefix(size); this.segPrefix(m); this.rex(size, 0, m);
    this.byte(size === 8 ? 0xc6 : 0xc7);
    const fix = this.modrm(0, m);
    if (size === 64 && !fitsInt32(imm)) throw new Error(`imm32 out of range: ${imm}`);
    this.imm(size === 8 ? 8 : size === 16 ? 16 : 32, imm);
    return this.endInsn(fix), this;
  }
  /** lea r, m */
  protected encLea(size: OpSize, r: number, m: Mem): this {
    this.opSizePrefix(size); this.segPrefix(m); this.rex(size, r, m);
    this.byte(0x8d).modrm(r, m);
    return this;
  }
  /** movzx r, r/m8|r/m16 */
  protected encMovzx(size: OpSize, dst: number, srcSize: 8 | 16, src: number): this {
    this.opSizePrefix(size); this.rex(size, dst, src);
    return this.byte(0x0f).byte(srcSize === 8 ? 0xb6 : 0xb7).modrmRR(dst, src);
  }
  /** movsx r, r/m8|r/m16 */
  protected encMovsx(size: OpSize, dst: number, srcSize: 8 | 16, src: number): this {
    this.opSizePrefix(size); this.rex(size, dst, src);
    return this.byte(0x0f).byte(srcSize === 8 ? 0xbe : 0xbf).modrmRR(dst, src);
  }
  /** movzx r, m8|m16 */
  protected encMovzxRM(size: OpSize, dst: number, srcSize: 8 | 16, m: Mem): this {
    this.opSizePrefix(size); this.segPrefix(m); this.rex(size, dst, m);
    this.byte(0x0f).byte(srcSize === 8 ? 0xb6 : 0xb7).modrm(dst, m);
    return this;
  }
  /** movsx r, m8|m16 */
  protected encMovsxRM(size: OpSize, dst: number, srcSize: 8 | 16, m: Mem): this {
    this.opSizePrefix(size); this.segPrefix(m); this.rex(size, dst, m);
    this.byte(0x0f).byte(srcSize === 8 ? 0xbe : 0xbf).modrm(dst, m);
    return this;
  }
  /** call r (FF /2) */
  protected encCallR(r: number): this { return this.rex(32, 0, r).byte(0xff).modrmRR(2, r); }
  /** jmp r (FF /4) */
  protected encJmpR(r: number): this { return this.rex(32, 0, r).byte(0xff).modrmRR(4, r); }
  /** xchg ax/eax/rax, r */
  protected encXchgAx(size: OpSize, r: number): this {
    this.opSizePrefix(size); this.rex(size, 0, r);
    return this.byte(0x90 + (r & 7));
  }

  // ---- arithmetic and logic ---------------------------------------------
  /** op r/m, r */
  protected encAluRR(op: AluOp, size: OpSize, dst: number, src: number): this {
    this.opSizePrefix(size); this.rex(size, src, dst);
    return this.byte(ALU[op].rm + (size === 8 ? 0 : 1)).modrmRR(src, dst);
  }
  /** op r, r/m */
  protected encAluRM(op: AluOp, size: OpSize, dst: number, m: Mem): this {
    this.opSizePrefix(size); this.segPrefix(m); this.rex(size, dst, m);
    this.byte(ALU[op].rm + (size === 8 ? 2 : 3)).modrm(dst, m);
    return this;
  }
  /** op r/m, r */
  protected encAluMR(op: AluOp, size: OpSize, m: Mem, src: number): this {
    this.opSizePrefix(size); this.segPrefix(m); this.rex(size, src, m);
    this.byte(ALU[op].rm + (size === 8 ? 0 : 1)).modrm(src, m);
    return this;
  }
  /** op r, imm (the immediate is sign-extended to the operand size) */
  protected encAluRI(op: AluOp, size: OpSize, r: number, imm: number): this {
    const o = ALU[op];
    this.opSizePrefix(size); this.rex(size, 0, r);
    if (size === 8) return this.byte(0x80).modrmRR(o.ext, r).byte(imm);
    const wide = size === 16 ? 16 : 32;
    if (size === 64 && !fitsInt32(imm)) throw new Error(`imm32 out of range: ${imm}`);
    if (fitsInt8(imm)) return this.byte(0x83).modrmRR(o.ext, r).byte(imm);
    if (r === 0) return this.byte(o.eax).imm(wide, imm); // op ax/eax/rax, imm
    return this.byte(0x81).modrmRR(o.ext, r).imm(wide, imm);
  }
  /** op r/m, imm (the immediate is sign-extended to the operand size) */
  protected encAluMI(op: AluOp, size: OpSize, m: Mem, imm: number): this {
    const o = ALU[op];
    this.opSizePrefix(size); this.segPrefix(m); this.rex(size, 0, m);
    const wide = size === 16 ? 16 : 32;
    if (size === 64 && !fitsInt32(imm)) throw new Error(`imm32 out of range: ${imm}`);
    const opcode = size === 8 ? 0x80 : fitsInt8(imm) ? 0x83 : 0x81;
    this.byte(opcode);
    const fix = this.modrm(o.ext, m);
    this.imm(size === 8 || opcode === 0x83 ? 8 : wide, imm);
    return this.endInsn(fix), this;
  }
  /** test r/m, r */
  protected encTestRR(size: OpSize, a: number, b: number): this {
    this.opSizePrefix(size); this.rex(size, a, b);
    return this.byte(size === 8 ? 0x84 : 0x85).modrmRR(a, b);
  }
  /**
   * test r, imm. There is no sign-extended imm8 form (83 /0 is `add`), so the
   * immediate is always as wide as the operand; al/ax/eax/rax use A8/A9.
   */
  protected encTestRI(size: OpSize, r: number, imm: number): this {
    this.opSizePrefix(size); this.rex(size, 0, r);
    if (size === 64 && !fitsInt32(imm)) throw new Error(`imm32 out of range: ${imm}`);
    if (size === 8) return r === 0 ? this.byte(0xa8).byte(imm) : this.byte(0xf6).modrmRR(0, r).byte(imm);
    const wide = size === 16 ? 16 : 32;
    return r === 0 ? this.byte(0xa9).imm(wide, imm) : this.byte(0xf7).modrmRR(0, r).imm(wide, imm);
  }
  /** test r/m, imm (see encTestRI for the immediate width) */
  protected encTestMI(size: OpSize, m: Mem, imm: number): this {
    this.opSizePrefix(size); this.segPrefix(m); this.rex(size, 0, m);
    if (size === 64 && !fitsInt32(imm)) throw new Error(`imm32 out of range: ${imm}`);
    this.byte(size === 8 ? 0xf6 : 0xf7);
    const fix = this.modrm(0, m);
    this.imm(size === 8 ? 8 : size === 16 ? 16 : 32, imm);
    return this.endInsn(fix), this;
  }
  /** shift/rotate r, imm8 (imm8 = 1 uses the one-byte form) */
  protected encShiftI(op: ShiftOp, size: OpSize, r: number, imm: number): this {
    this.opSizePrefix(size); this.rex(size, 0, r);
    if (imm === 1) return this.byte(size === 8 ? 0xd0 : 0xd1).modrmRR(SHIFT[op], r);
    return this.byte(size === 8 ? 0xc0 : 0xc1).modrmRR(SHIFT[op], r).byte(imm);
  }
  /** shift/rotate r/m, imm8 */
  protected encShiftMI(op: ShiftOp, size: OpSize, m: Mem, imm: number): this {
    this.opSizePrefix(size); this.segPrefix(m); this.rex(size, 0, m);
    if (imm === 1) { this.byte(size === 8 ? 0xd0 : 0xd1); this.modrm(SHIFT[op], m); return this; }
    this.byte(size === 8 ? 0xc0 : 0xc1);
    const fix = this.modrm(SHIFT[op], m);
    this.byte(imm);
    return this.endInsn(fix), this;
  }
  /** inc/dec r */
  protected encIncDec(inc: boolean, size: OpSize, r: number): this {
    this.opSizePrefix(size);
    if (size === 8) { this.rex(8, 0, r); return this.byte(0xfe).modrmRR(inc ? 0 : 1, r); }
    if (this.mode !== 64) return this.byte((inc ? 0x40 : 0x48) + (r & 7));
    this.rex(size, 0, r);
    return this.byte(0xff).modrmRR(inc ? 0 : 1, r);
  }
  /** inc/dec r/m */
  protected encIncDecM(inc: boolean, size: OpSize, m: Mem): this {
    this.opSizePrefix(size); this.segPrefix(m); this.rex(size, 0, m);
    this.byte(size === 8 ? 0xfe : 0xff).modrm(inc ? 0 : 1, m);
    return this;
  }

  // ---- stack ------------------------------------------------------------
  protected encPushR(size: OpSize, r: number): this {
    const def = this.mode === 16 ? 16 : this.mode === 32 ? 32 : 64;
    if (size === 32 && this.mode === 64) throw new Error(`push r32 does not exist in long mode`);
    if (size !== def) this.byte(0x66);
    if (this.mode === 64 && r >= 8) this.byte(0x41);
    return this.byte(0x50 + (r & 7));
  }
  protected encPopR(size: OpSize, r: number): this {
    const def = this.mode === 16 ? 16 : this.mode === 32 ? 32 : 64;
    if (size === 32 && this.mode === 64) throw new Error(`pop r32 does not exist in long mode`);
    if (size !== def) this.byte(0x66);
    if (this.mode === 64 && r >= 8) this.byte(0x41);
    return this.byte(0x58 + (r & 7));
  }
  /** push sreg / pop sreg (long mode can only push/pop fs and gs) */
  protected encPushSreg(s: number): this {
    if (s >= 4) return this.byte(0x0f).byte(s === 4 ? 0xa0 : 0xa8);
    if (this.mode === 64) throw new Error(`push of es/cs/ss/ds does not exist in long mode`);
    return this.byte(0x06 + 8 * s);
  }
  protected encPopSreg(s: number): this {
    if (s >= 4) return this.byte(0x0f).byte(s === 4 ? 0xa1 : 0xa9);
    if (this.mode === 64) throw new Error(`pop of es/cs/ss/ds does not exist in long mode`);
    return this.byte(0x07 + 8 * s);
  }

  // ---- control flow -----------------------------------------------------
  protected encJmp(label: string, near: boolean): this {
    if (!near) { this.byte(0xeb); this.img.fixup("rel8", label); return this; }
    this.byte(0xe9);
    this.img.fixup(this.mode === 16 ? "rel16" : "rel32", label);
    return this;
  }
  protected encJcc(cc: Cc, label: string, near: boolean): this {
    if (!near) { this.byte(0x70 + CC[cc]); this.img.fixup("rel8", label); return this; }
    this.byte(0x0f).byte(0x80 + CC[cc]);
    this.img.fixup(this.mode === 16 ? "rel16" : "rel32", label);
    return this;
  }
  /** near call */
  protected encCall(label: string): this {
    this.byte(0xe8);
    this.img.fixup(this.mode === 16 ? "rel16" : "rel32", label);
    return this;
  }
  /** loop rel8 (uses cx in real mode, ecx in protected mode, rcx in long mode) */
  protected encLoop(label: string): this { this.byte(0xe2); this.img.fixup("rel8", label); return this; }
  /** jmp far seg:off (the offset is the absolute address of `label`) */
  protected encJmpFar(selector: number, label: string): this {
    if (this.mode === 64) throw new Error(`far jumps do not exist in long mode`);
    if (this.mode === 16) this.byte(0x66); // 32-bit offset
    this.byte(0xea);
    this.img.fixup("abs32", label);
    return this.word(selector);
  }
  /** jmp far seg:off32 with a literal offset */
  protected encJmpFarAddr(selector: number, addr: number): this {
    if (this.mode === 64) throw new Error(`far jumps do not exist in long mode`);
    if (this.mode === 16) this.byte(0x66); // 32-bit offset
    return this.byte(0xea).dword(addr).word(selector);
  }

  // ---- system -----------------------------------------------------------
  /** lgdt m16&32 */
  protected encLgdt(m: Mem): this {
    if (this.mode === 16) this.byte(0x66);
    this.byte(0x0f).byte(0x01).modrm(2, m);
    return this;
  }
  /** mov r, cr (16 or 32 bits in real/protected mode, 64 in long mode) */
  protected encMovFromCR(cr: number, r: number, size: OpSize): this {
    this.opSizePrefix(size);
    if (size === 64) this.byte(0x48); // REX.W
    return this.byte(0x0f).byte(0x20).modrmRR(cr, r);
  }
  /** mov cr, r (see encMovFromCR) */
  protected encMovToCR(r: number, cr: number, size: OpSize): this {
    this.opSizePrefix(size);
    if (size === 64) this.byte(0x48);
    return this.byte(0x0f).byte(0x22).modrmRR(cr, r);
  }
}

function fitsInt32(v: number): boolean { return v >= -2147483648 && v <= 4294967295; }
