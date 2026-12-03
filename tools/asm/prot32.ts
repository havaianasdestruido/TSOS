// 32-bit protected-mode assembler: the same instruction-builder DSL as
// real16.ts, for the bootstrap that runs after the far jump into 32-bit mode
// (spec/02 §2.1 "mode 32").
//
// Flat-segment model: every GDT descriptor has base = 0, so a direct operand
// address IS the linear address.

export const R32 = { eax: 0, ecx: 1, edx: 2, ebx: 3, esp: 4, ebp: 5, esi: 6, edi: 7 } as const;
export const R8 = { al: 0, cl: 1, dl: 2, bl: 3, ah: 4, ch: 5, dh: 6, bh: 7 } as const;

export type Reg32 = (typeof R32)[keyof typeof R32];
export type Reg8 = (typeof R8)[keyof typeof R8];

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
  dw(...vals: number[]): this {
    for (const v of vals) {
      if (!Number.isInteger(v) || v < 0 || v > 0xffff) throw new Error(`word out of range: ${v}`);
      this.byte(v & 0xff).byte((v >> 8) & 0xff);
    }
    return this;
  }
  dd(...vals: number[]): this {
    for (const v of vals) {
      if (!Number.isInteger(v) || v < 0 || v > 0xffffffff) throw new Error(`dword out of range: ${v}`);
      this.byte(v & 0xff).byte((v >> 8) & 0xff).byte((v >> 16) & 0xff).byte((v >> 24) & 0xff);
    }
    return this;
  }
  dq(...vals: number[]): this {
    for (const v of vals) {
      if (!Number.isInteger(v) || v < 0 || v >= 2 ** 53) throw new Error(`qword out of range: ${v}`);
      for (let i = 0; i < 8; i++) this.byte(Math.floor(v / 256 ** i) % 256);
    }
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
  padTo(size: number): this {
    if (this.bytes.length > size) throw new Error(`image is ${this.bytes.length} B, exceeds ${size} B`);
    while (this.bytes.length < size) this.bytes.push(0);
    return this;
  }

  // ---- instructions: flags / control -------------------------------------
  cli(): this { return this.byte(0xfa); }
  sti(): this { return this.byte(0xfb); }
  cld(): this { return this.byte(0xfc); }
  hlt(): this { return this.byte(0xf4); }
  lodsb(): this { return this.byte(0xac); }
  /** out dx, al (port in DX/EDX) */
  outDxAl(): this { return this.byte(0xee); }
  /** or al, imm8 (0C ib) — `or al, 0` is the canonical ZF test after lodsb. */
  orALImm8(imm: number): this { return this.byte(0x0c).byte(imm); }
  cpuid(): this { return this.byte(0x0f).byte(0xa2); }
  /** rdmsr — MSR number in ecx, result in edx:eax. */
  rdmsr(): this { return this.byte(0x0f).byte(0x30); }
  /** wrmsr — MSR number in ecx, value in edx:eax. */
  wrmsr(): this { return this.byte(0x0f).byte(0x32); }
  /** lgdt [label] — 0F 01 /2, mod=00 rm=110 followed by a disp32 operand. */
  lgdt(label: string): this {
    this.byte(0x0f).byte(0x01).byte(0x16);
    this.fixups.push({ at: this.bytes.length, label, kind: "abs32" });
    return this.dword(0);
  }

  // ---- instructions: mov --------------------------------------------------
  /** mov r32, imm32 */
  movRI(r: Reg32, imm: number): this { return this.byte(0xb8 + r).dword(imm); }
  /** mov ax, imm16 (66 B8 iw) — operand-size prefix for the 16-bit form. */
  movAXImm16(imm: number): this { return this.byte(0x66).byte(0xb8).word(imm); }
  /** mov sreg, r16 (66 8E /r) — segment loads need the 16-bit operand form
   *  even in 32-bit mode. es=0 cs=1 ss=2 ds=3. */
  movSR(s: number, r: number): this {
    if (s < 0 || s > 3 || r < 0 || r > 7) throw new Error(`movSR out of range: ${s},${r}`);
    return this.byte(0x66).byte(0x8e).byte(0xc0 | (s << 3) | r);
  }
  /** mov r32, <label address> — absolute, resolved at finish() (B8+r id). */
  movRILabel(r: Reg32, label: string): this {
    this.byte(0xb8 + r);
    this.fixups.push({ at: this.bytes.length, label, kind: "abs32" });
    return this.dword(0);
  }
  /** mov [addr], r32  (A3 moffs32) */
  stoAM(label: string): this { return this.moffs(0xa3, label); }
  /** mov r32, [addr]  (A1 moffs32) */
  movAM(label: string): this { return this.moffs(0xa1, label); }
  /** mov [addr], r32 with a raw (non-label) address. */
  stoAMRaw(addr: number): this { return this.byte(0xa3).dword(addr); }
  /** mov word [addr], imm16  (66 C7 05 disp32 iw) */
  movM16I(label: string, imm: number): this {
    this.byte(0x66).byte(0xc7).byte(0x05);
    this.fixups.push({ at: this.bytes.length, label, kind: "abs32" });
    return this.dd(0).dw(imm);
  }
  /** mov crN, r32 (0F 22 /r, reg field = CR number) */
  movCRN(n: number, r: Reg32): this {
    if (n < 0 || n > 7) throw new Error(`bad CR index: ${n}`);
    return this.byte(0x0f).byte(0x22).byte(0xc0 | (n << 3) | r);
  }
  /** mov r32, crN (0F 20 /r) */
  movRNCR(r: Reg32, n: number): this {
    if (n < 0 || n > 7) throw new Error(`bad CR index: ${n}`);
    return this.byte(0x0f).byte(0x20).byte(0xc0 | (n << 3) | r);
  }

  // ---- instructions: arithmetic / logic -----------------------------------
  /** xor dst, src (r32) */
  xorRR(dst: Reg32, src: Reg32): this { return this.byte(0x31).byte(0xc0 | (src << 3) | dst); }
  /** or eax, imm32 (0D id) */
  orEAXImm32(imm: number): this { return this.byte(0x0d).dword(imm); }
  /** or r32, imm32 (81 /1 id) — the /1 group digit lives in the reg field. */
  orRImm32(r: Reg32, imm: number): this {
    return this.byte(0x81).byte(0xc0 | (1 << 3) | r).dword(imm);
  }
  /** mov ecx, imm32 (B9 id) — used for MSR numbers before wrmsr. */
  movECXImm32(imm: number): this { return this.byte(0xb9).dword(imm); }

  // ---- instructions: mov (memory forms) ------------------------------------
  /** mov r32, r32 (89 /r: src in reg field, dst in rm) */
  movRR(dst: Reg32, src: Reg32): this { return this.byte(0x89).byte(0xc0 | (src << 3) | dst); }
  /** mov dword [rawAddr], imm32 (C7 05 disp32 imm32) — absolute address. */
  movM32ImmRaw(addr: number, imm: number): this {
    return this.byte(0xc7).byte(0x05).dword(addr).dword(imm);
  }
  /** mov [base], r32 (89 /r, mod=00 rm=base — no SIB; base must not be esp) */
  stoRM32(base: Reg32, src: Reg32): this {
    if ((base & 7) === 4) throw new Error("stoRM32: esp needs SIB addressing (unsupported)");
    return this.byte(0x89).byte((src << 3) | base);
  }

  // ---- instructions: shifts / increments / compares -------------------------
  /** shl r32, imm8 (C1 /4 ib) */
  shlRI(r: Reg32, n: number): this {
    if (!Number.isInteger(n) || n < 1 || n > 31) throw new Error(`bad shift count: ${n}`);
    return this.byte(0xc1).byte(0xc0 | (4 << 3) | r).byte(n);
  }
  /** add r32, imm8 (83 /0 ib) */
  addRI(r: Reg32, imm: number): this {
    if (!Number.isInteger(imm) || imm < 0 || imm > 255) throw new Error(`imm8 out of range: ${imm}`);
    return this.byte(0x83).byte(0xc0 | (0 << 3) | r).byte(imm);
  }
  /** inc r32 (FF /0) */
  incR(r: Reg32): this { return this.byte(0xff).byte(0xc0 | (0 << 3) | r); }
  /** cmp eax, imm32 (3D id) */
  cmpEAXImm32(imm: number): this { return this.byte(0x3d).dword(imm); }

  // ---- instructions: control transfer ---------------------------------------
  /** jmp near rel8 */
  jmp(label: string): this { return this.rel8(0xeb, label); }
  /** jmp near rel32 */
  jmp32(label: string): this { return this.rel32(0xe9, label); }
  jz(label: string): this { return this.rel8(0x74, label); }
  jnz(label: string): this { return this.rel8(0x75, label); }
  jc(label: string): this { return this.rel8(0x72, label); }
  jnc(label: string): this { return this.rel8(0x73, label); }
  /** jl rel8 (7C) — signed less (loop counters stay positive here). */
  jl(label: string): this { return this.rel8(0x7c, label); }
  /** jmp far ptr16:32 — EA offset32 selector16. Used to enter long mode. */
  jmpFarImm(seg: number, off: number): this {
    return this.byte(0xea).dword(off).dw(seg);
  }

  // ---- output -----------------------------------------------------------
  finish(): Uint8Array {
    const out = Uint8Array.from(this.bytes);
    for (const f of this.fixups) {
      const target = this.labels.get(f.label);
      if (target === undefined) throw new Error(`undefined label: ${f.label}`);
      const abs = this.org + target;
      if (f.kind === "abs32") {
        out[f.at] = abs & 0xff;
        out[f.at + 1] = (abs >> 8) & 0xff;
        out[f.at + 2] = (abs >> 16) & 0xff;
        out[f.at + 3] = (abs >> 24) & 0xff;
      } else if (f.kind === "rel32") {
        // Relative fixups live in offset space: org cancels out.
        const rel = target - (f.at + 4);
        if (rel < -2147483648 || rel > 2147483647) throw new Error(`rel32 out of range to ${f.label}`);
        out[f.at] = rel & 0xff;
        out[f.at + 1] = (rel >> 8) & 0xff;
        out[f.at + 2] = (rel >> 16) & 0xff;
        out[f.at + 3] = (rel >> 24) & 0xff;
      } else {
        const rel = target - (f.at + 1);
        if (rel < -128 || rel > 127) throw new Error(`rel8 out of range to ${f.label}: ${rel}`);
        out[f.at] = rel & 0xff;
      }
    }
    return out;
  }

  private moffs(opcode: number, label: string): this {
    this.byte(opcode);
    this.fixups.push({ at: this.bytes.length, label, kind: "abs32" });
    return this.dword(0);
  }
  private rel8(opcode: number, label: string): this {
    this.byte(opcode);
    this.fixups.push({ at: this.bytes.length, label, kind: "rel8" });
    return this.byte(0);
  }
  private rel32(opcode: number, label: string): this {
    this.byte(opcode);
    this.fixups.push({ at: this.bytes.length, label, kind: "rel32" });
    return this.dword(0);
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
    if (!Number.isInteger(v) || v < 0 || v > 0xffffffff) throw new Error(`dword out of range: ${v}`);
    return this.byte(v & 0xff).byte((v >> 8) & 0xff).byte((v >> 16) & 0xff).byte((v >> 24) & 0xff);
  }
}