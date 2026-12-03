// x86 16-bit real-mode assembler: an instruction-builder DSL (spec/02 §2.1).
// No text parsing: boot code is TypeScript calling methods on `Asm16`.

export const R16 = { ax: 0, cx: 1, dx: 2, bx: 3, sp: 4, bp: 5, si: 6, di: 7 } as const;
export const R8 = { al: 0, cl: 1, dl: 2, bl: 3, ah: 4, ch: 5, dh: 6, bh: 7 } as const;
export const SREG = { es: 0, cs: 1, ss: 2, ds: 3 } as const;

export type Reg16 = (typeof R16)[keyof typeof R16];
export type Reg8 = (typeof R8)[keyof typeof R8];
export type SReg = (typeof SREG)[keyof typeof SREG];

type FixupKind = "rel8" | "rel16" | "abs16";
interface Fixup { at: number; label: string; kind: FixupKind }

export class Asm16 {
  readonly org: number;
  private bytes: number[] = [];
  private labels = new Map<string, number>(); // label -> offset from start
  private fixups: Fixup[] = [];

  constructor(opts: { org?: number } = {}) { this.org = opts.org ?? 0; }

  /** Current absolute address (org + offset). */
  get here(): number { return this.org + this.bytes.length; }

  // ---- directives -------------------------------------------------------
  label(name: string): this {
    if (this.labels.has(name)) throw new Error(`duplicate label: ${name}`);
    this.labels.set(name, this.bytes.length);
    return this;
  }
  db(...vals: number[]): this { for (const v of vals) this.byte(v); return this; }
  dw(...vals: number[]): this { for (const v of vals) { this.byte(v & 0xff); this.byte((v >> 8) & 0xff); } return this; }
  dwLabel(label: string): this {
    this.fixups.push({ at: this.bytes.length, label, kind: "abs16" });
    return this.word(0);
  }
  dd(...vals: number[]): this {
    for (const v of vals) {
      this.byte(v & 0xff).byte((v >>> 8) & 0xff).byte((v >>> 16) & 0xff).byte((v >>> 24) & 0xff);
    }
    return this;
  }
  dq(...vals: (number | bigint)[]): this {
    for (const v of vals) {
      const b = typeof v === "bigint" ? v : BigInt(v >>> 0);
      for (let i = 0; i < 8; i++) this.byte(Number((b >> BigInt(i * 8)) & 0xffn));
    }
    return this;
  }
  align(n: number, fill = 0): this {
    while (this.bytes.length % n !== 0) this.byte(fill);
    return this;
  }
  /** NUL-terminated ASCII string. */
  asciz(s: string): this {
    for (const ch of s) {
      const c = ch.codePointAt(0)!;
      if (c > 0x7f) throw new Error(`non-ASCII char in asciz: ${ch}`);
      this.byte(c);
    }
    return this.byte(0);
  }
  /** Pad with zeros until the image is `size` bytes long. */
  padTo(size: number): this {
    if (this.bytes.length > size) throw new Error(`image is ${this.bytes.length} B, exceeds ${size} B`);
    while (this.bytes.length < size) this.bytes.push(0);
    return this;
  }

  // ---- instructions -----------------------------------------------------
  cli(): this { return this.byte(0xfa); }
  sti(): this { return this.byte(0xfb); }
  cld(): this { return this.byte(0xfc); }
  hlt(): this { return this.byte(0xf4); }
  lodsb(): this { return this.byte(0xac); }
  int(n: number): this { return this.byte(0xcd).byte(n); }

  /** mov r16, imm16 */
  movRI(r: Reg16, imm: number): this { return this.byte(0xb8 + r).word(imm); }
  /** mov r16, <label address> (absolute, resolved at finish) */
  movRL(r: Reg16, label: string): this {
    this.byte(0xb8 + r);
    this.fixups.push({ at: this.bytes.length, label, kind: "abs16" });
    return this.word(0);
  }
  /** mov r8, imm8 */
  movR8I(r: Reg8, imm: number): this { return this.byte(0xb0 + r).byte(imm); }
  /** mov sreg, r16  (8E /r) */
  movSR(s: SReg, r: Reg16): this { return this.byte(0x8e).byte(0xc0 | (s << 3) | r); }
  /** xor dst, src (r16) (31 /r: src in reg field, dst in rm) */
  xorRR(dst: Reg16, src: Reg16): this { return this.byte(0x31).byte(0xc0 | (src << 3) | dst); }
  /** or dst, src (r8) (08 /r) */
  orR8R8(dst: Reg8, src: Reg8): this { return this.byte(0x08).byte(0xc0 | (src << 3) | dst); }
  /** out dx, al */
  outDxAl(): this { return this.byte(0xee); }
  /** in al, dx */
  inAlDx(): this { return this.byte(0xec); }
  /** in al, imm8 */
  inAlImm(port: number): this { return this.byte(0xe4).byte(port); }
  /** out imm8, al */
  outImmAl(port: number): this { return this.byte(0xe6).byte(port); }

  pushR(r: Reg16): this { return this.byte(0x50 + r); }
  popR(r: Reg16): this { return this.byte(0x58 + r); }
  incR(r: Reg16): this { return this.byte(0x40 + r); }
  decR(r: Reg16): this { return this.byte(0x48 + r); }

  /** mov dst, src (r16) */
  movRR(dst: Reg16, src: Reg16): this { return this.byte(0x89).byte(0xc0 | (src << 3) | dst); }
  /** add r16, imm16 */
  addRI(r: Reg16, imm: number): this { return this.byte(0x81).byte(0xc0 | r).word(imm); }
  /** cmp r16, imm16 */
  cmpRI(r: Reg16, imm: number): this { return this.byte(0x81).byte(0xf8 | r).word(imm); }
  /** cmp r8, imm8 */
  cmpR8I(r: Reg8, imm: number): this { return this.byte(0x80).byte(0xf8 | r).byte(imm); }
  /** test r8, imm8 */
  testR8I(r: Reg8, imm: number): this { return this.byte(0xf6).byte(0xc0 | r).byte(imm); }
  /** and r8, imm8 */
  andR8I(r: Reg8, imm: number): this { return this.byte(0x80).byte(0xe0 | r).byte(imm); }
  /** or r8, imm8 */
  orR8I(r: Reg8, imm: number): this { return this.byte(0x80).byte(0xc8 | r).byte(imm); }

  /** 32-bit operand-size prefix helpers for real-mode E820 / CR0 */
  movR32I(r: Reg16, imm: number): this { return this.byte(0x66).byte(0xb8 + r).dd(imm); }
  xorR32R32(dst: Reg16, src: Reg16): this { return this.byte(0x66).byte(0x31).byte(0xc0 | (src << 3) | dst); }
  cmpR32I(r: Reg16, imm: number): this { return this.byte(0x66).byte(0x81).byte(0xf8 | r).dd(imm); }
  testR32R32(dst: Reg16, src: Reg16): this { return this.byte(0x66).byte(0x85).byte(0xc0 | (src << 3) | dst); }
  movR32Cr0(r: Reg16): this { return this.byte(0x0f).byte(0x20).byte(0xc0 | r); }
  movCr0R32(r: Reg16): this { return this.byte(0x0f).byte(0x22).byte(0xc0 | r); }
  orR32I(r: Reg16, imm: number): this { return this.byte(0x66).byte(0x81).byte(0xc8 | r).dd(imm); }

  /** lgdt [label] */
  lgdtLabel(label: string): this {
    this.byte(0x0f).byte(0x01).byte(0x16);
    this.fixups.push({ at: this.bytes.length, label, kind: "abs16" });
    return this.word(0);
  }
  /** jmp seg:off16 */
  jmpFar(seg: number, off: number): this { return this.byte(0xea).word(off).word(seg); }
  /** jmp seg:label (16-bit offset) */
  jmpFarLabel(seg: number, label: string): this {
    this.byte(0xea);
    this.fixups.push({ at: this.bytes.length, label, kind: "abs16" });
    return this.word(0).word(seg);
  }

  jmp(label: string): this { return this.rel8(0xeb, label); }
  jz(label: string): this { return this.rel8(0x74, label); }
  jnz(label: string): this { return this.rel8(0x75, label); }
  jc(label: string): this { return this.rel8(0x72, label); }
  jnc(label: string): this { return this.rel8(0x73, label); }
  call(label: string): this {
    this.byte(0xe8);
    this.fixups.push({ at: this.bytes.length, label, kind: "rel16" });
    return this.word(0);
  }
  ret(): this { return this.byte(0xc3); }

  // ---- output -----------------------------------------------------------
  /** Resolve fixups and return the machine code. */
  finish(): Uint8Array {
    const out = Uint8Array.from(this.bytes);
    for (const f of this.fixups) {
      const target = this.labels.get(f.label);
      if (target === undefined) throw new Error(`undefined label: ${f.label}`);
      if (f.kind === "abs16") {
        const v = this.org + target;
        out[f.at] = v & 0xff; out[f.at + 1] = (v >> 8) & 0xff;
      } else if (f.kind === "rel16") {
        const rel = target - (f.at + 2);
        if (rel < -32768 || rel > 32767) throw new Error(`rel16 out of range for ${f.label}: ${rel}`);
        out[f.at] = rel & 0xff; out[f.at + 1] = (rel >> 8) & 0xff;
      } else {
        const rel = target - (f.at + 1); // relative to end of the 1-byte displacement
        if (rel < -128 || rel > 127) throw new Error(`rel8 out of range to ${f.label}: ${rel}`);
        out[f.at] = rel & 0xff;
      }
    }
    return out;
  }

  private rel8(opcode: number, label: string): this {
    this.byte(opcode);
    this.fixups.push({ at: this.bytes.length, label, kind: "rel8" });
    return this.byte(0);
  }
  private byte(v: number): this {
    if (!Number.isInteger(v) || v < -128 || v > 255) throw new Error(`byte out of range: ${v}`);
    this.bytes.push(v & 0xff);
    return this;
  }
  private word(v: number): this {
    if (!Number.isInteger(v) || v < -32768 || v > 65535) throw new Error(`word out of range: ${v}`);
    return this.byte(v & 0xff).byte((v >> 8) & 0xff);
  }
}
