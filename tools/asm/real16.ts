// x86 16-bit real-mode assembler: an instruction-builder DSL (spec/02 §2.1).
// No text parsing: boot code is TypeScript calling methods on `Asm16`.

export const R16 = { ax: 0, cx: 1, dx: 2, bx: 3, sp: 4, bp: 5, si: 6, di: 7 } as const;
export const R8 = { al: 0, cl: 1, dl: 2, bl: 3, ah: 4, ch: 5, dh: 6, bh: 7 } as const;
export const SREG = { es: 0, cs: 1, ss: 2, ds: 3 } as const;
export const R32 = { eax: 0, ecx: 1, edx: 2, ebx: 3, esp: 4, ebp: 5, esi: 6, edi: 7 } as const;

export type Reg16 = (typeof R16)[keyof typeof R16];
export type Reg8 = (typeof R8)[keyof typeof R8];
export type SReg = (typeof SREG)[keyof typeof SREG];
export type Reg32 = (typeof R32)[keyof typeof R32];

type FixupKind = "rel8" | "rel16" | "rel32" | "abs16" | "abs32";
interface Fixup { at: number; label: string; kind: FixupKind }

export class Asm16 {
  readonly org: number;
  private bytes: number[] = [];
  private labels = new Map<string, number>(); // label -> offset from start
  private fixups: Fixup[] = [];

  constructor(opts: { org?: number } = {}) { this.org = opts.org ?? 0; }

  /** Current absolute address (org + offset). */
  get here(): number { return this.org + this.bytes.length; }
  /** Current offset from start (bytes.length) */
  get offset(): number { return this.bytes.length; }

  // ---- directives -------------------------------------------------------
  label(name: string): this {
    if (this.labels.has(name)) throw new Error(`duplicate label: ${name}`);
    this.labels.set(name, this.bytes.length);
    return this;
  }
  db(...vals: number[]): this { for (const v of vals) this.byte(v & 0xff); return this; }
  dw(...vals: number[]): this { for (const v of vals) { this.byte(v & 0xff); this.byte((v >> 8) & 0xff); } return this; }
  dd(...vals: number[]): this { for (const v of vals) { this.byte(v & 0xff); this.byte((v >> 8) & 0xff); this.byte((v >> 16) & 0xff); this.byte((v >> 24) & 0xff); } return this; }
  /** NUL-terminated ASCII string. */
  asciz(s: string): this {
    for (const ch of s) {
      const c = ch.codePointAt(0)!;
      if (c > 0x7f) throw new Error(`non-ASCII char in asciz: ${ch}`);
      this.byte(c);
    }
    return this.byte(0);
  }
  ascii(s: string): this {
    for (const ch of s) {
      const c = ch.codePointAt(0)!;
      if (c > 0x7f) throw new Error(`non-ASCII char in ascii: ${ch}`);
      this.byte(c);
    }
    return this;
  }
  /** Pad with zeros until the image is `size` bytes long. */
  padTo(size: number): this {
    if (this.bytes.length > size) throw new Error(`image is ${this.bytes.length} B, exceeds ${size} B`);
    while (this.bytes.length < size) this.bytes.push(0);
    return this;
  }
  align(n: number): this {
    while (this.bytes.length % n !== 0) this.bytes.push(0);
    return this;
  }

  // ---- instructions -----------------------------------------------------
  cli(): this { return this.byte(0xfa); }
  sti(): this { return this.byte(0xfb); }
  cld(): this { return this.byte(0xfc); }
  hlt(): this { return this.byte(0xf4); }
  nop(): this { return this.byte(0x90); }
  lodsb(): this { return this.byte(0xac); }
  ret(): this { return this.byte(0xc3); }
  retf(): this { return this.byte(0xcb); }
  int(n: number): this { return this.byte(0xcd).byte(n); }
  iret(): this { return this.byte(0xcf); }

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
  /** mov sreg, r16  alternative: mov r16, sreg (8C /r) */
  movRMSR(dst: Reg16, s: SReg): this { return this.byte(0x8c).byte(0xc0 | (s << 3) | dst); }
  /** xor dst, src (r16) (31 /r: src in reg field, dst in rm) */
  xorRR(dst: Reg16, src: Reg16): this { return this.byte(0x31).byte(0xc0 | (src << 3) | dst); }
  /** or dst, src (r8) (08 /r) */
  orR8R8(dst: Reg8, src: Reg8): this { return this.byte(0x08).byte(0xc0 | (src << 3) | dst); }
  /** out dx, al */
  outDxAl(): this { return this.byte(0xee); }
  inAlDx(): this { return this.byte(0xec); }
  /** out imm8, al (E6 ib) */
  outImmAl(port: number): this { return this.byte(0xe6).byte(port); }
  /** in al, imm8 (E4 ib) */
  inAlImm(port: number): this { return this.byte(0xe4).byte(port); }
  /** out dx, ax (EF) */
  outDxAx(): this { return this.byte(0xef); }
  /** in ax, dx (ED) */
  inAxDx(): this { return this.byte(0xed); }

  // ---- 32-bit ops with operand-size prefix (66h) ----
  /** mov r32, imm32 in 16-bit mode: 66 B8+rd id */
  movRI32(r: Reg32, imm: number): this { return this.byte(0x66).byte(0xb8 + r).dword(imm); }
  /** mov r32, r32 : 66 89 /r */
  movRR32(dst: Reg32, src: Reg32): this { return this.byte(0x66).byte(0x89).byte(0xc0 | (src << 3) | dst); }
  /** mov r32, r/m32: 66 8B /r - src in rm, dst in reg */
  movRR32FromMem(dst: Reg32, src: Reg32): this { return this.byte(0x66).byte(0x8b).byte(0xc0 | (dst << 3) | src); }
  /** xor r32, r32 : 66 31 /r */
  xorRR32(dst: Reg32, src: Reg32): this { return this.byte(0x66).byte(0x31).byte(0xc0 | (src << 3) | dst); }
  /** or r32, r32 : 66 09 /r */
  orRR32(dst: Reg32, src: Reg32): this { return this.byte(0x66).byte(0x09).byte(0xc0 | (src << 3) | dst); }
  /** and r32, r32 : 66 21 /r */
  andRR32(dst: Reg32, src: Reg32): this { return this.byte(0x66).byte(0x21).byte(0xc0 | (src << 3) | dst); }
  /** add r32, imm32 : 66 81 /0 id */
  addRI32(r: Reg32, imm: number): this { return this.byte(0x66).byte(0x81).byte(0xc0 | r).dword(imm); }
  /** add r32, r32 : 66 01 /r */
  addRR32(dst: Reg32, src: Reg32): this { return this.byte(0x66).byte(0x01).byte(0xc0 | (src << 3) | dst); }
  /** sub r32, r32 : 66 29 /r */
  subRR32(dst: Reg32, src: Reg32): this { return this.byte(0x66).byte(0x29).byte(0xc0 | (src << 3) | dst); }
  /** cmp r32, imm32 : 66 81 /7 id */
  cmpRI32(r: Reg32, imm: number): this { return this.byte(0x66).byte(0x81).byte(0xf8 | r).dword(imm); }
  /** cmp r32, r32 : 66 39 /r */
  cmpRR32(dst: Reg32, src: Reg32): this { return this.byte(0x66).byte(0x39).byte(0xc0 | (src << 3) | dst); }
  /** test r32, r32 : 66 85 /r */
  testRR32(a: Reg32, b: Reg32): this { return this.byte(0x66).byte(0x85).byte(0xc0 | (b << 3) | a); }
  /** shl r32, imm8 : 66 C1 /4 ib */
  shlRI32(r: Reg32, cnt: number): this { return this.byte(0x66).byte(0xc1).byte(0xe0 | r).byte(cnt); }
  /** shr r32, imm8 : 66 C1 /5 ib */
  shrRI32(r: Reg32, cnt: number): this { return this.byte(0x66).byte(0xc1).byte(0xe8 | r).byte(cnt); }

  /** pusha (60) / popa (61) in 16-bit mode */
  pusha(): this { return this.byte(0x60); }
  popa(): this { return this.byte(0x61); }
  pushf(): this { return this.byte(0x9c); }
  popf(): this { return this.byte(0x9d); }

  /** push r16 */
  pushR(r: Reg16): this { return this.byte(0x50 + r); }
  popR(r: Reg16): this { return this.byte(0x58 + r); }
  /** push imm16 */
  pushI(imm: number): this { return this.byte(0x68).word(imm); }
  /** push imm8 sign-extended */
  pushI8(imm: number): this { return this.byte(0x6a).byte(imm); }

  /** test al, imm8 : A8 ib */
  testAlImm(imm: number): this { return this.byte(0xa8).byte(imm); }
  /** test r8, r8 : 84 /r */
  testR8R8(a: Reg8, b: Reg8): this { return this.byte(0x84).byte(0xc0 | (b << 3) | a); }
  /** cmp al, imm8 : 3C ib */
  cmpAlImm(imm: number): this { return this.byte(0x3c).byte(imm); }
  /** cmp r16, imm16 : 81 /7 id? Actually F8? Let's implement generic: 83? Simpler: use 81 with /7 and word */
  cmpRI16(r: Reg16, imm: number): this { return this.byte(0x81).byte(0xf8 | r).word(imm); }
  /** and r16, imm16 : 81 /4 */
  andRI16(r: Reg16, imm: number): this { return this.byte(0x81).byte(0xe0 | r).word(imm); }
  /** or r16, imm8? We'll do or r8, imm */
  orRI8(r: Reg8, imm: number): this { return this.byte(0x80).byte(0xc8 | r).byte(imm); }
  /** or al, imm8 : 0C ib */
  orAlImm(imm: number): this { return this.byte(0x0c).byte(imm); }
  /** and al, imm8 : 24 ib */
  andAlImm(imm: number): this { return this.byte(0x24).byte(imm); }

  /** mov [direct16], r8 : 88 /r with mod 00 rm110 */
  movMem8Reg(addr: number, reg: Reg8): this { return this.byte(0x88).byte(0x06 | (reg << 3)).word(addr); }
  /** mov r8, [direct16] : 8A /r */
  movReg8Mem(reg: Reg8, addr: number): this { return this.byte(0x8a).byte(0x06 | (reg << 3)).word(addr); }
  /** mov [direct16], r16 : 89 /r mod 00 rm110 */
  movMem16Reg(addr: number, reg: Reg16): this { return this.byte(0x89).byte(0x06 | (reg << 3)).word(addr); }
  /** mov r16, [direct16] */
  movReg16Mem(reg: Reg16, addr: number): this { return this.byte(0x8b).byte(0x06 | (reg << 3)).word(addr); }

  /** lgdt m16:16 [disp16] : 0F 01 16 disp16 */
  lgdtDirect(addr: number): this { return this.byte(0x0f).byte(0x01).byte(0x16).word(addr); }
  /** lgdt with label (abs16) */
  lgdtLabel(label: string): this {
    this.byte(0x0f).byte(0x01).byte(0x16);
    this.fixups.push({ at: this.bytes.length, label, kind: "abs16" });
    return this.word(0);
  }
  /** lidt similarly */
  lidtDirect(addr: number): this { return this.byte(0x0f).byte(0x01).byte(0x1e).word(addr); }

  /** mov eax, cr0 : 0F 20 C0 (with 66 prefix for 32-bit in 16-bit mode) - we need prefix */
  movEaxCr0(): this { return this.byte(0x66).byte(0x0f).byte(0x20).byte(0xc0); }
  movCr0Eax(): this { return this.byte(0x66).byte(0x0f).byte(0x22).byte(0xc0); }
  movEaxCr3(): this { return this.byte(0x66).byte(0x0f).byte(0x20).byte(0xd8); }
  movCr3Eax(): this { return this.byte(0x66).byte(0x0f).byte(0x22).byte(0xd8); }
  movEaxCr4(): this { return this.byte(0x66).byte(0x0f).byte(0x20).byte(0xe0); }
  movCr4Eax(): this { return this.byte(0x66).byte(0x0f).byte(0x22).byte(0xe0); }

  /** cpuid : 0F A2 */
  cpuid(): this { return this.byte(0x0f).byte(0xa2); }
  /** rdmsr : 0F 32 */
  rdmsr(): this { return this.byte(0x0f).byte(0x32); }
  /** wrmsr : 0F 30 */
  wrmsr(): this { return this.byte(0x0f).byte(0x30); }
  /** wbinvd : 0F 09 */
  wbinvd(): this { return this.byte(0x0f).byte(0x09); }

  /** jmp far ptr16:16 : EA offset16 segment16 */
  jmpFar(offset: number, seg: number): this { return this.byte(0xea).word(offset).word(seg); }
  /** jmp far via label: we need fixups for offset? For transition we use absolute far jmp to protected code: EA 00 00 08 00 */
  jmpFarLabel(label: string, seg: number): this {
    this.byte(0xea);
    this.fixups.push({ at: this.bytes.length, label, kind: "abs16" });
    this.word(0);
    return this.word(seg);
  }

  /** call rel16? Actually near call in 16-bit: E8 rel16 */
  callRel(label: string): this {
    this.byte(0xe8);
    this.fixups.push({ at: this.bytes.length, label, kind: "rel16" });
    return this.word(0);
  }

  jmp(label: string): this { return this.rel8(0xeb, label); }
  jz(label: string): this { return this.rel8(0x74, label); }
  jnz(label: string): this { return this.rel8(0x75, label); }
  jc(label: string): this { return this.rel8(0x72, label); }
  jnc(label: string): this { return this.rel8(0x73, label); }
  jo(label: string): this { return this.rel8(0x70, label); }
  jbe(label: string): this { return this.rel8(0x76, label); }
  ja(label: string): this { return this.rel8(0x77, label); }
  jae(label: string): this { return this.rel8(0x73, label); }
  jl(label: string): this { return this.rel8(0x7c, label); }
  jge(label: string): this { return this.rel8(0x7d, label); }

  /** near jmp rel32 for 32-bit in 16-bit mode with prefix 66 E9 cd */
  jmp32(label: string): this {
    this.byte(0x66).byte(0xe9);
    this.fixups.push({ at: this.bytes.length, label, kind: "rel32" });
    return this.dword(0);
  }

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
      } else if (f.kind === "abs32") {
        const v = this.org + target;
        out[f.at] = v & 0xff; out[f.at + 1] = (v >> 8) & 0xff; out[f.at + 2] = (v >> 16) & 0xff; out[f.at + 3] = (v >> 24) & 0xff;
      } else if (f.kind === "rel8") {
        const rel = target - (f.at + 1); // relative to end of the 1-byte displacement
        if (rel < -128 || rel > 127) throw new Error(`rel8 out of range to ${f.label}: ${rel}`);
        out[f.at] = rel & 0xff;
      } else if (f.kind === "rel16") {
        const rel = target - (f.at + 2);
        if (rel < -32768 || rel > 32767) throw new Error(`rel16 out of range to ${f.label}: ${rel}`);
        out[f.at] = rel & 0xff; out[f.at + 1] = (rel >> 8) & 0xff;
      } else if (f.kind === "rel32") {
        const rel = target - (f.at + 4);
        out[f.at] = rel & 0xff; out[f.at + 1] = (rel >> 8) & 0xff; out[f.at + 2] = (rel >> 16) & 0xff; out[f.at + 3] = (rel >> 24) & 0xff;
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
    if (!Number.isInteger(v)) throw new Error(`dword out of range: ${v}`);
    const u = v >>> 0;
    return this.byte(u & 0xff).byte((u >> 8) & 0xff).byte((u >> 16) & 0xff).byte((u >> 24) & 0xff);
  }
}
