// x86 16-bit real-mode assembler: an instruction-builder DSL (spec/02 §2.1).
// No text parsing: boot code is TypeScript calling methods on `Asm16`.
//
// Encodings follow the Intel SDM. Tricky ones, for the reader:
//  - `lgdt` is 0F 01 /2 (reg field = 2), NOT /3 (that is `lidt`).
//  - MOV-to/from-CR (0F 20 /r, 0F 22 /r) is always a 32-bit operand in
//    16/32-bit modes: no 0x66 prefix is needed (or wanted).
//  - In 16-bit addressing there is no "absolute" ModRM mode: a direct address
//    is mod=00, rm=110 followed by a disp16 (e.g. `mov ax,[m]` is A1 disp16).

export const R16 = { ax: 0, cx: 1, dx: 2, bx: 3, sp: 4, bp: 5, si: 6, di: 7 } as const;
export const R8 = { al: 0, cl: 1, dl: 2, bl: 3, ah: 4, ch: 5, dh: 6, bh: 7 } as const;
export const SREG = { es: 0, cs: 1, ss: 2, ds: 3 } as const;

export type Reg16 = (typeof R16)[keyof typeof R16];
export type Reg8 = (typeof R8)[keyof typeof R8];
export type SReg = (typeof SREG)[keyof typeof SREG];

/** Registers usable as a 16-bit base register with an 8-bit displacement. */
export type Base16 = "bx" | "bp" | "si" | "di";
const BASE_RM: Record<Base16, number> = { bx: 3, bp: 5, si: 6, di: 7 };

type FixupKind = "rel8" | "rel16" | "abs16" | "abs32";
interface Fixup { at: number; label: string; kind: FixupKind; orFlags: number }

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
  /** Offset (from `org`) of a label defined so far; throws if undefined. */
  labelOffset(name: string): number {
    const off = this.labels.get(name);
    if (off === undefined) throw new Error(`undefined label: ${name}`);
    return off;
  }
  db(...vals: number[]): this { for (const v of vals) this.byte(v); return this; }
  dw(...vals: number[]): this {
    for (const v of vals) {
      if (!Number.isInteger(v) || v < 0 || v > 0xffff) throw new Error(`word out of range: ${v}`);
      this.byte(v & 0xff).byte((v >> 8) & 0xff);
    }
    return this;
  }
  /** Little-endian 32-bit constant. */
  dd(...vals: number[]): this {
    for (const v of vals) {
      if (!Number.isInteger(v) || v < 0 || v > 0xffffffff) throw new Error(`dword out of range: ${v}`);
      this.byte(v & 0xff).byte((v >> 8) & 0xff).byte((v >> 16) & 0xff).byte((v >> 24) & 0xff);
    }
    return this;
  }
  /** Little-endian 64-bit constant (exact for values < 2^53). */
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
  /** Emit n zero bytes in-stream (e.g. reserve a buffer). */
  zeroes(n: number): this {
    if (n < 0) throw new Error(`negative zeroes: ${n}`);
    for (let i = 0; i < n; i++) this.bytes.push(0);
    return this;
  }
  /** Pad with zeros until the image is `size` bytes long. */
  padTo(size: number): this {
    if (this.bytes.length > size) throw new Error(`image is ${this.bytes.length} B, exceeds ${size} B`);
    while (this.bytes.length < size) this.bytes.push(0);
    return this;
  }

  // ---- instructions: flags / control -------------------------------------
  cli(): this { return this.byte(0xfa); }
  sti(): this { return this.byte(0xfb); }
  cld(): this { return this.byte(0xfc); }
  stc(): this { return this.byte(0xf9); }
  clc(): this { return this.byte(0xf8); }
  hlt(): this { return this.byte(0xf4); }
  lodsb(): this { return this.byte(0xac); }
  int(n: number): this { return this.byte(0xcd).byte(n); }

  // ---- instructions: mov --------------------------------------------------
  /** mov r16, imm16 */
  movRI(r: Reg16, imm: number): this { return this.byte(0xb8 + r).word(imm); }
  /** mov r16, <label address> (absolute, resolved at finish) */
  movRL(r: Reg16, label: string): this {
    this.byte(0xb8 + r);
    this.fixups.push({ at: this.bytes.length, label, kind: "abs16", orFlags: 0 });
    return this.word(0);
  }
  /** mov r8, imm8 */
  movR8I(r: Reg8, imm: number): this { return this.byte(0xb0 + r).byte(imm); }
  /** mov sreg, r16  (8E /r) */
  movSR(s: SReg, r: Reg16): this { return this.byte(0x8e).byte(0xc0 | (s << 3) | r); }
  /** mov eax, imm32 (66 B8+id) — the 0x66 prefix is required in real mode. */
  movEAXImm32(imm: number): this {
    if (!Number.isInteger(imm) || imm < 0 || imm > 0xffffffff) throw new Error(`imm32 out of range: ${imm}`);
    return this.byte(0x66).byte(0xb8).dd(imm);
  }
  /** mov r32, imm32 (66 B8+rd) for eax..edi — zeroes the full 32-bit register.
   *  Use instead of movRI whenever the 32-bit value matters (e.g. ECX for
   *  INT 15h,E820); a 16-bit `mov cx, imm` leaves the upper half untouched. */
  movRI32(r: Reg16, imm: number): this {
    if (r > 7) throw new Error("movRI32: 32-bit regs limited to eax..edi in 16-bit mode");
    if (!Number.isInteger(imm) || imm < 0 || imm > 0xffffffff) throw new Error(`imm32 out of range: ${imm}`);
    return this.byte(0x66).byte(0xb8 + r).dd(imm);
  }
  /** mov r8, r8 (8A /r: reg=dst, rm=src) */
  movR8R8(dst: Reg8, src: Reg8): this { return this.byte(0x8a).byte(0xc0 | (dst << 3) | src); }
  /** mov ax, [addr]  (A1 disp16) */
  movAM(label: string): this { return this.moffs(0xa1, label); }
  /** mov [addr], ax  (A3 disp16) */
  stoAM(label: string): this { return this.moffs(0xa3, label); }
  /** mov ax, [disp16] with a raw (non-label) address. */
  movAMRaw(disp: number): this { return this.byte(0xa1).word(disp); }
  /** mov [disp16], ax with a raw address. */
  stoAMRaw(disp: number): this { return this.byte(0xa3).word(disp); }
  /** mov word [addr], imm16  (C7 06 disp16 iw) — label resolved at finish(). */
  movM16I(label: string, imm: number): this {
    this.byte(0xc7).byte(0x06);
    this.fixups.push({ at: this.bytes.length, label, kind: "abs16", orFlags: 0 });
    return this.word(0).word(imm);
  }
  /** mov word [disp16], imm16 (C7 06 disp16 iw) — raw address variant. */
  movM16IRaw(disp: number, imm: number): this {
    return this.byte(0xc7).byte(0x06).word(disp).word(imm);
  }
  /** mov [addr], r8  (88 /r, mod=00 rm=110 disp16) — label resolved at finish(). */
  movM8R8(label: string, r: Reg8): this {
    this.byte(0x88).byte((r << 3) | 0x06);
    this.fixups.push({ at: this.bytes.length, label, kind: "abs16", orFlags: 0 });
    return this.word(0);
  }
  /** mov r8, [addr]  (8A /r, mod=00 rm=110 disp16) — label resolved at finish(). */
  movR8M(label: string, r: Reg8): this {
    this.byte(0x8a).byte((r << 3) | 0x06);
    this.fixups.push({ at: this.bytes.length, label, kind: "abs16", orFlags: 0 });
    return this.word(0);
  }
  /** mov r16, [base+disp8]  (8B /r, mod=01) */
  movR16M(base: Base16, disp: number, r: Reg16): this {
    if (disp < 0 || disp > 255) throw new Error(`disp8 out of range: ${disp}`);
    const modrm = 0x40 | (r << 3) | BASE_RM[base];
    return this.byte(0x8b).byte(modrm).byte(disp);
  }
  /** mov r16, [disp16]  (8B /r, mod=00 rm=110) — generic, any 16-bit reg. */
  movR16MRaw(disp: number, r: Reg16): this {
    return this.byte(0x8b).byte((r << 3) | 0x06).word(disp);
  }
  /** mov [disp16], r16  (89 /r, mod=00 rm=110) — generic, any 16-bit reg. */
  stoRM16Raw(disp: number, r: Reg16): this {
    return this.byte(0x89).byte((r << 3) | 0x06).word(disp);
  }
  /** mov r8, [disp16]  (8A /r, mod=00 rm=110) — generic, any 8-bit reg. */
  movR8MRaw(disp: number, r: Reg8): this {
    return this.byte(0x8a).byte((r << 3) | 0x06).word(disp);
  }
  /** mov [disp16], r8  (88 /r, mod=00 rm=110) — generic, any 8-bit reg. */
  stoM8Raw(disp: number, r: Reg8): this {
    return this.byte(0x88).byte((r << 3) | 0x06).word(disp);
  }
  /** mov eax, crN (0F 20 /r) — 32-bit operand, no prefix needed in real mode. */
  movEAXCR(n: number): this {
    if (n < 0 || n > 7) throw new Error(`bad CR index: ${n}`);
    return this.byte(0x0f).byte(0x20).byte(0xc0 | (n << 3));
  }
  /** mov crN, eax (0F 22 /r) */
  movCREAX(n: number): this {
    if (n < 0 || n > 7) throw new Error(`bad CR index: ${n}`);
    return this.byte(0x0f).byte(0x22).byte(0xc0 | (n << 3));
  }
  /** or eax, imm32 (66 0D id) — the 0x66 prefix is REQUIRED in real mode:
   *  bare `0D id` decodes as the 16-bit `or ax, imm16`. */
  orEAXImm32(imm: number): this {
    if (!Number.isInteger(imm) || imm < 0 || imm > 0xffffffff) throw new Error(`imm32 out of range: ${imm}`);
    return this.byte(0x66).byte(0x0d).dd(imm);
  }

  // ---- instructions: arithmetic / logic -----------------------------------
  /** xor dst, src (r16) (31 /r: src in reg field, dst in rm) */
  xorRR(dst: Reg16, src: Reg16): this { return this.byte(0x31).byte(0xc0 | (src << 3) | dst); }
  /** or dst, src (r8) (08 /r) */
  orR8R8(dst: Reg8, src: Reg8): this { return this.byte(0x08).byte(0xc0 | (src << 3) | dst); }
  /** or al, imm8 (04 ib) */
  orALImm8(imm: number): this { return this.byte(0x0c).byte(imm); }
  /** and al, imm8 (24 ib) */
  andALImm8(imm: number): this { return this.byte(0x24).byte(imm); }
  /** add al, imm8 (04 ib) */
  addALImm8(imm: number): this { return this.byte(0x04).byte(imm); }
  /** cmp al, imm8 (3C ib) */
  cmpALImm8(imm: number): this { return this.byte(0x3c).byte(imm); }
  /** cmp eax, imm32 (66 3D id) — operand-size prefix required in real mode. */
  cmpEAXImm32(imm: number): this {
    if (!Number.isInteger(imm) || imm < 0 || imm > 0xffffffff) throw new Error(`imm32 out of range: ${imm}`);
    return this.byte(0x66).byte(0x3d).dd(imm);
  }
  /** or r32, r32 (66 09 /r) — e.g. `or edx, edx` to test for zero.
   *  Without REX (16-bit mode) only eax..edi (0-7) are encodable. */
  orRR32(dst: Reg16, src: Reg16): this {
    if (dst > 7 || src > 7) throw new Error("orRR32: 32-bit regs limited to eax..edi in 16-bit mode");
    return this.byte(0x66).byte(0x09).byte(0xc0 | (src << 3) | dst);
  }
  /** xor r32, r32 (66 31 /r) — e.g. `xor edx, edx` to zero the full register. */
  xorRR32(dst: Reg16, src: Reg16): this {
    if (dst > 7 || src > 7) throw new Error("xorRR32: 32-bit regs limited to eax..edi in 16-bit mode");
    return this.byte(0x66).byte(0x31).byte(0xc0 | (src << 3) | dst);
  }
  /** inc r16 (FF /0) */
  incR16(r: Reg16): this { return this.byte(0xff).byte(0xc0 | r); }
  /** shr al, imm8 (C0 /5 ib) */
  shrAL(imm: number): this {
    if (!Number.isInteger(imm) || imm < 1 || imm > 63) throw new Error(`shift out of range: ${imm}`);
    return this.byte(0xc0).byte(0xe8).byte(imm);
  }
  /** add r16, imm16 (81 /0 iw) */
  addR16Imm(r: Reg16, imm: number): this { return this.byte(0x81).byte(0xc0 | r).word(imm); }
  /** cmp r16, imm16 (81 /7 iw) */
  cmpR16Imm(r: Reg16, imm: number): this { return this.byte(0x81).byte(0xf8 | r).word(imm); }
  /** add r16, r/m16 (03 /r: reg=dst) */
  addR16Reg(dst: Reg16, src: Reg16): this { return this.byte(0x03).byte(0xc0 | (dst << 3) | src); }
  /** cmp r/m16, r16 (39 /r: reg=src, rm=first operand) */
  cmpR16Reg(rm: Reg16, src: Reg16): this { return this.byte(0x39).byte(0xc0 | (src << 3) | rm); }
  /** inc r8 (FE /0) */
  incR8(r: Reg8): this { return this.byte(0xfe).byte(0xc0 | r); }
  /** rol r16, imm8 (C1 /0 ib) */
  rolR16(r: Reg16, imm: number): this { return this.byte(0xc1).byte(0xc0 | r).byte(imm); }

  // ---- instructions: stack / control transfer ------------------------------
  push(r: Reg16): this { return this.byte(0x50 + r); }
  pop(r: Reg16): this { return this.byte(0x58 + r); }
  /** call rel16 (E8 cw) */
  call(label: string): this { return this.rel16(0xe8, label); }
  ret(): this { return this.byte(0xc3); }
  /** jmp far ptr16:16 — EA offset16 segment16. Used for the mode switches. */
  jmpFarImm(seg: number, off: number): this {
    return this.byte(0xea).word(off).word(seg);
  }

  // ---- instructions: jumps --------------------------------------------------
  jmp(label: string): this { return this.rel8(0xeb, label); }
  jz(label: string): this { return this.rel8(0x74, label); }
  jnz(label: string): this { return this.rel8(0x75, label); }
  /** jne — alias of jnz (same opcode 0x75). */
  jne(label: string): this { return this.rel8(0x75, label); }
  jc(label: string): this { return this.rel8(0x72, label); }
  jnc(label: string): this { return this.rel8(0x73, label); }
  jae(label: string): this { return this.rel8(0x73, label); }
  jb(label: string): this { return this.rel8(0x72, label); }
  /** loop rel8 (E2: dec cx, jump if cx != 0) */
  loop(label: string): this { return this.rel8(0xe2, label); }

  // ---- instructions: port I/O -------------------------------------------------
  /** out dx, al */
  outDxAl(): this { return this.byte(0xee); }
  /** in al, imm8 (E4 ib) */
  inALImm8(port: number): this { return this.byte(0xe4).byte(port); }
  /** out imm8, al (E6 ib) */
  outImmPort(port: number): this { return this.byte(0xe6).byte(port); }

  // ---- instructions: system ---------------------------------------------------
  /** lgdt [addr] — 0F 01 /2 with mod=00 rm=110 (disp16). Not /3 (that is lidt)! */
  lgdt(label: string): this {
    this.byte(0x0f).byte(0x01).byte(0x16);
    this.fixups.push({ at: this.bytes.length, label, kind: "abs16", orFlags: 0 });
    return this.word(0);
  }

  /** Emit a 32-bit little-endian data field holding the absolute address of
   *  `label`, OR'ed with `orFlags` at resolve time (e.g. page-table entries). */
  ddPtr(label: string, orFlags = 0): this {
    this.fixups.push({ at: this.bytes.length, label, kind: "abs32", orFlags });
    return this.byte(0).byte(0).byte(0).byte(0);
  }

  // ---- output -----------------------------------------------------------
  /** Resolve fixups and return the machine code. */
  finish(): Uint8Array {
    const out = Uint8Array.from(this.bytes);
    for (const f of this.fixups) {
      const target = this.labels.get(f.label);
      if (target === undefined) throw new Error(`undefined label: ${f.label}`);
      const abs = this.org + target;
      if (f.kind === "abs16") {
        const v = (abs | f.orFlags) & 0xffff;
        out[f.at] = v & 0xff; out[f.at + 1] = (v >> 8) & 0xff;
      } else if (f.kind === "abs32") {
        const v = abs | f.orFlags;
        out[f.at] = v & 0xff;
        out[f.at + 1] = (v >> 8) & 0xff;
        out[f.at + 2] = (v >> 16) & 0xff;
        out[f.at + 3] = (v >> 24) & 0xff;
      } else {
        const dispSize = f.kind === "rel16" ? 2 : 1;
        const rel = target - (f.at + dispSize); // relative to end of the displacement
        const max = f.kind === "rel16" ? 32767 : 127;
        if (rel < -(dispSize === 2 ? 32768 : 128) || rel > max) {
          throw new Error(`${f.kind} out of range to ${f.label}: ${rel}`);
        }
        out[f.at] = rel & 0xff;
        if (dispSize === 2) out[f.at + 1] = (rel >> 8) & 0xff;
      }
    }
    return out;
  }

  private moffs(opcode: number, label: string): this {
    this.byte(opcode);
    this.fixups.push({ at: this.bytes.length, label, kind: "abs16", orFlags: 0 });
    return this.word(0);
  }
  private rel8(opcode: number, label: string): this {
    this.byte(opcode);
    this.fixups.push({ at: this.bytes.length, label, kind: "rel8", orFlags: 0 });
    return this.byte(0);
  }
  private rel16(opcode: number, label: string): this {
    this.byte(opcode);
    this.fixups.push({ at: this.bytes.length, label, kind: "rel16", orFlags: 0 });
    return this.word(0);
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