// x86 16-bit real-mode assembler: an instruction-builder DSL (spec/02 §2.1).
// No text parsing: boot code is TypeScript calling methods on `Asm16`.

export const R16 = { ax: 0, cx: 1, dx: 2, bx: 3, sp: 4, bp: 5, si: 6, di: 7 } as const;
export const R8 = { al: 0, cl: 1, dl: 2, bl: 3, ah: 4, ch: 5, dh: 6, bh: 7 } as const;
export const SREG = { es: 0, cs: 1, ss: 2, ds: 3 } as const;

export type Reg16 = (typeof R16)[keyof typeof R16];
export type Reg8 = (typeof R8)[keyof typeof R8];
export type SReg = (typeof SREG)[keyof typeof SREG];

type FixupKind = "rel8" | "abs16";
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
  dw(...vals: number[]): this { for (const v of vals) { this.byte(v); this.byte(v >> 8); } return this; }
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

  jmp(label: string): this { return this.rel8(0xeb, label); }
  jz(label: string): this { return this.rel8(0x74, label); }
  jnz(label: string): this { return this.rel8(0x75, label); }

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
