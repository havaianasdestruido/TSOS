// x86 32-bit protected-mode assembler: instruction-builder DSL (spec/02 §2.1, spec/03).

export const R32 = { eax: 0, ecx: 1, edx: 2, ebx: 3, esp: 4, ebp: 5, esi: 6, edi: 7 } as const;
export const R8_32 = { al: 0, cl: 1, dl: 2, bl: 3, ah: 4, ch: 5, dh: 6, bh: 7 } as const;
export const SREG32 = { es: 0, cs: 1, ss: 2, ds: 3, fs: 4, gs: 5 } as const;

export type Reg32 = (typeof R32)[keyof typeof R32];
export type Reg8_32 = (typeof R8_32)[keyof typeof R8_32];
export type SReg32 = (typeof SREG32)[keyof typeof SREG32];

type FixupKind = "rel8" | "rel32" | "abs32";
interface Fixup { at: number; label: string; kind: FixupKind }

export class Asm32 {
  readonly org: number;
  private bytes: number[] = [];
  private labels = new Map<string, number>();
  private fixups: Fixup[] = [];

  constructor(opts: { org?: number } = {}) { this.org = opts.org ?? 0; }

  get here(): number { return this.org + this.bytes.length; }

  // ---- directives -------------------------------------------------------
  label(name: string): this {
    if (this.labels.has(name)) throw new Error(`duplicate label: ${name}`);
    this.labels.set(name, this.bytes.length);
    return this;
  }
  db(...vals: number[]): this { for (const v of vals) this.byte(v); return this; }
  dw(...vals: number[]): this { for (const v of vals) { this.byte(v & 0xff); this.byte((v >> 8) & 0xff); } return this; }
  dd(...vals: number[]): this { for (const v of vals) this.dword(v); return this; }
  dq(...vals: (number | bigint)[]): this {
    for (const v of vals) {
      const b = typeof v === "bigint" ? v : BigInt(v >>> 0);
      for (let i = 0; i < 8; i++) this.byte(Number((b >> BigInt(i * 8)) & 0xffn));
    }
    return this;
  }
  asciz(s: string): this {
    for (const ch of s) {
      const c = ch.codePointAt(0)!;
      if (c > 0x7f) throw new Error(`non-ASCII char in asciz: ${ch}`);
      this.byte(c);
    }
    return this.byte(0);
  }
  align(n: number, fill = 0): this {
    while (this.bytes.length % n !== 0) this.byte(fill);
    return this;
  }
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
  nop(): this { return this.byte(0x90); }
  lodsb(): this { return this.byte(0xac); }
  stosd(): this { return this.byte(0xab); }
  repStosd(): this { return this.byte(0xf3).byte(0xab); }
  outDxAl(): this { return this.byte(0xee); }
  inAlDx(): this { return this.byte(0xec); }

  pushR(r: Reg32): this { return this.byte(0x50 + r); }
  popR(r: Reg32): this { return this.byte(0x58 + r); }
  incR(r: Reg32): this { return this.byte(0x40 + r); }
  decR(r: Reg32): this { return this.byte(0x48 + r); }

  /** mov r32, imm32 */
  movRI(r: Reg32, imm: number): this { return this.byte(0xb8 + r).dword(imm); }
  /** mov r32, <label abs32> */
  movRL(r: Reg32, label: string): this {
    this.byte(0xb8 + r);
    this.fixups.push({ at: this.bytes.length, label, kind: "abs32" });
    return this.dword(0);
  }
  /** mov dst, src (r32) */
  movRR(dst: Reg32, src: Reg32): this { return this.byte(0x89).byte(0xc0 | (src << 3) | dst); }
  /** mov [r32], imm32 */
  movMemImm32(base: Reg32, imm: number): this {
    if (base === R32.esp || base === R32.ebp) throw new Error("movMemImm32: esp/ebp not supported without SIB/disp8");
    return this.byte(0xc7).byte(base).dword(imm);
  }
  /** mov [r32 + disp32], imm32 */
  movMemDisp32Imm32(base: Reg32, disp: number, imm: number): this {
    if (base === R32.esp) return this.byte(0xc7).byte(0x84).byte(0x24).dword(disp).dword(imm);
    return this.byte(0xc7).byte(0x80 | base).dword(disp).dword(imm);
  }
  /** mov sreg, r32 */
  movSR(s: SReg32, r: Reg32): this { return this.byte(0x8e).byte(0xc0 | (s << 3) | r); }
  /** xor dst, src (r32) */
  xorRR(dst: Reg32, src: Reg32): this { return this.byte(0x31).byte(0xc0 | (src << 3) | dst); }
  /** or r8, r8 */
  orR8R8(dst: Reg8_32, src: Reg8_32): this { return this.byte(0x08).byte(0xc0 | (src << 3) | dst); }
  /** or r32, imm32 */
  orRI(r: Reg32, imm: number): this { return this.byte(0x81).byte(0xc8 | r).dword(imm); }
  /** and r32, imm32 */
  andRI(r: Reg32, imm: number): this { return this.byte(0x81).byte(0xe0 | r).dword(imm); }
  /** add r32, imm32 */
  addRI(r: Reg32, imm: number): this { return this.byte(0x81).byte(0xc0 | r).dword(imm); }
  /** cmp r32, imm32 */
  cmpRI(r: Reg32, imm: number): this { return this.byte(0x81).byte(0xf8 | r).dword(imm); }

  /** Control registers & MSRs */
  movR32Cr0(r: Reg32): this { return this.byte(0x0f).byte(0x20).byte(0xc0 | r); }
  movCr0R32(r: Reg32): this { return this.byte(0x0f).byte(0x22).byte(0xc0 | r); }
  movCr3R32(r: Reg32): this { return this.byte(0x0f).byte(0x22).byte(0xd8 | r); }
  movR32Cr4(r: Reg32): this { return this.byte(0x0f).byte(0x20).byte(0xe0 | r); }
  movCr4R32(r: Reg32): this { return this.byte(0x0f).byte(0x22).byte(0xe0 | r); }
  rdmsr(): this { return this.byte(0x0f).byte(0x32); }
  wrmsr(): this { return this.byte(0x0f).byte(0x30); }

  /** Far jump: jmp seg:off32 */
  jmpFar(seg: number, off: number): this { return this.byte(0xea).dword(off).word(seg); }
  jmpFarLabel(seg: number, label: string): this {
    this.byte(0xea);
    this.fixups.push({ at: this.bytes.length, label, kind: "abs32" });
    return this.dword(0).word(seg);
  }

  jmp(label: string): this { return this.rel8(0xeb, label); }
  jz(label: string): this { return this.rel8(0x74, label); }
  jnz(label: string): this { return this.rel8(0x75, label); }
  call(label: string): this {
    this.byte(0xe8);
    this.fixups.push({ at: this.bytes.length, label, kind: "rel32" });
    return this.dword(0);
  }
  ret(): this { return this.byte(0xc3); }

  // ---- output -----------------------------------------------------------
  finish(): Uint8Array {
    const out = Uint8Array.from(this.bytes);
    for (const f of this.fixups) {
      const target = this.labels.get(f.label);
      if (target === undefined) throw new Error(`undefined label: ${f.label}`);
      if (f.kind === "abs32") {
        const v = (this.org + target) >>> 0;
        out[f.at] = v & 0xff;
        out[f.at + 1] = (v >>> 8) & 0xff;
        out[f.at + 2] = (v >>> 16) & 0xff;
        out[f.at + 3] = (v >>> 24) & 0xff;
      } else if (f.kind === "rel32") {
        const rel = target - (f.at + 4);
        out[f.at] = rel & 0xff;
        out[f.at + 1] = (rel >>> 8) & 0xff;
        out[f.at + 2] = (rel >>> 16) & 0xff;
        out[f.at + 3] = (rel >>> 24) & 0xff;
      } else {
        const rel = target - (f.at + 1);
        if (rel < -128 || rel > 127) throw new Error(`rel8 out of range for ${f.label}: ${rel}`);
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
  private dword(v: number): this {
    const u = v >>> 0;
    return this.byte(u & 0xff).byte((u >>> 8) & 0xff).byte((u >>> 16) & 0xff).byte((u >>> 24) & 0xff);
  }
}
