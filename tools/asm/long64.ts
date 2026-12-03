// x86-64 long-mode assembler: instruction-builder DSL (spec/02 §2.1, spec/03).

export const R64 = {
  rax: 0, rcx: 1, rdx: 2, rbx: 3, rsp: 4, rbp: 5, rsi: 6, rdi: 7,
  r8: 8, r9: 9, r10: 10, r11: 11, r12: 12, r13: 13, r14: 14, r15: 15,
} as const;
export const R8_64 = { al: 0, cl: 1, dl: 2, bl: 3, ah: 4, ch: 5, dh: 6, bh: 7 } as const;

export type Reg64 = (typeof R64)[keyof typeof R64];
export type Reg8_64 = (typeof R8_64)[keyof typeof R8_64];

type FixupKind = "rel8" | "rel32" | "abs64";
interface Fixup { at: number; label: string; kind: FixupKind }

export class Asm64 {
  readonly org: bigint;
  private bytes: number[] = [];
  private labels = new Map<string, number>();
  private fixups: Fixup[] = [];

  constructor(opts: { org?: number | bigint } = {}) {
    this.org = typeof opts.org === "bigint" ? opts.org : BigInt(opts.org ?? 0);
  }

  get here(): bigint { return this.org + BigInt(this.bytes.length); }

  // ---- directives -------------------------------------------------------
  label(name: string): this {
    if (this.labels.has(name)) throw new Error(`duplicate label: ${name}`);
    this.labels.set(name, this.bytes.length);
    return this;
  }
  db(...vals: number[]): this { for (const v of vals) this.byte(v); return this; }
  dw(...vals: number[]): this { for (const v of vals) { this.byte(v & 0xff); this.byte((v >> 8) & 0xff); } return this; }
  dd(...vals: number[]): this { for (const v of vals) this.dword(v); return this; }
  dq(...vals: (number | bigint)[]): this { for (const v of vals) this.qword(v); return this; }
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

  // ---- instructions -----------------------------------------------------
  cli(): this { return this.byte(0xfa); }
  sti(): this { return this.byte(0xfb); }
  cld(): this { return this.byte(0xfc); }
  hlt(): this { return this.byte(0xf4); }
  nop(): this { return this.byte(0x90); }
  lodsb(): this { return this.byte(0xac); }
  outDxAl(): this { return this.byte(0xee); }
  inAlDx(): this { return this.byte(0xec); }
  syscall(): this { return this.byte(0x0f).byte(0x05); }
  sysretq(): this { return this.byte(0x48).byte(0x0f).byte(0x07); }

  pushR(r: Reg64): this {
    if (r >= 8) this.byte(0x41);
    return this.byte(0x50 + (r & 7));
  }
  popR(r: Reg64): this {
    if (r >= 8) this.byte(0x41);
    return this.byte(0x58 + (r & 7));
  }

  /** mov r64, imm64 */
  movRI64(r: Reg64, imm: number | bigint): this {
    this.byte(0x48 | (r >= 8 ? 1 : 0));
    this.byte(0xb8 + (r & 7));
    return this.qword(imm);
  }
  /** mov r64, <label abs64> */
  movRL64(r: Reg64, label: string): this {
    this.byte(0x48 | (r >= 8 ? 1 : 0));
    this.byte(0xb8 + (r & 7));
    this.fixups.push({ at: this.bytes.length, label, kind: "abs64" });
    return this.qword(0n);
  }
  /** mov r32, imm32 (zero-extends to r64) */
  movRI32(r: Reg64, imm: number): this {
    if (r >= 8) this.byte(0x41);
    return this.byte(0xb8 + (r & 7)).dword(imm);
  }
  /** mov dst, src (r64) */
  movRR(dst: Reg64, src: Reg64): this {
    return this.rexW(src, dst).byte(0x89).byte(0xc0 | ((src & 7) << 3) | (dst & 7));
  }
  /** xor dst, src (r64) */
  xorRR(dst: Reg64, src: Reg64): this {
    return this.rexW(src, dst).byte(0x31).byte(0xc0 | ((src & 7) << 3) | (dst & 7));
  }
  /** or dst, src (r8) */
  orR8R8(dst: Reg8_64, src: Reg8_64): this {
    return this.byte(0x08).byte(0xc0 | (src << 3) | dst);
  }
  /** add r64, imm32 (sign-extended) */
  addRI(r: Reg64, imm: number): this {
    return this.rexW(0, r).byte(0x81).byte(0xc0 | (r & 7)).dword(imm);
  }
  /** sub r64, imm32 (sign-extended) */
  subRI(r: Reg64, imm: number): this {
    return this.rexW(0, r).byte(0x81).byte(0xe8 | (r & 7)).dword(imm);
  }
  /** cmp r64, imm32 (sign-extended) */
  cmpRI(r: Reg64, imm: number): this {
    return this.rexW(0, r).byte(0x81).byte(0xf8 | (r & 7)).dword(imm);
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
      if (f.kind === "abs64") {
        const v = this.org + BigInt(target);
        for (let i = 0; i < 8; i++) out[f.at + i] = Number((v >> BigInt(i * 8)) & 0xffn);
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

  private rexW(reg: number, rm: number): this {
    return this.byte(0x48 | (reg >= 8 ? 4 : 0) | (rm >= 8 ? 1 : 0));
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
  private dword(v: number): this {
    const u = v >>> 0;
    return this.byte(u & 0xff).byte((u >>> 8) & 0xff).byte((u >>> 16) & 0xff).byte((u >>> 24) & 0xff);
  }
  private qword(v: number | bigint): this {
    const b = typeof v === "bigint" ? v : BigInt(v >>> 0);
    for (let i = 0; i < 8; i++) this.byte(Number((b >> BigInt(i * 8)) & 0xffn));
    return this;
  }
}
