// 64-bit long-mode assembler: the same instruction-builder DSL as real16.ts,
// for kernel code running after CR4.PAE / EFER.LME / CR0.PG are enabled and
// the far jump into 64-bit mode has completed (spec/02 §2.1 "mode 64").
//
// In 64-bit mode RIP-relative addressing is the normal way to reach data, but
// the kernel image here is linked at a fixed address; `mov r64, imm64` uses
// the REX.W + B8+rd form.

export const R64 = { rax: 0, rcx: 1, rdx: 2, rbx: 3, rsp: 4, rbp: 5, rsi: 6, rdi: 7, r8: 8, r9: 9, r10: 10, r11: 11 } as const;
export const R8 = { al: 0, cl: 1, dl: 2, bl: 3, ah: 4, ch: 5, dh: 6, bh: 7 } as const;

export type Reg64 = (typeof R64)[keyof typeof R64];
export type Reg8 = (typeof R8)[keyof typeof R8];

type FixupKind = "rel8" | "rel32" | "abs32";
interface Fixup { at: number; label: string; kind: FixupKind }

export class Asm64 {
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
  /** NUL-terminated ASCII string stored at an absolute 64-bit address (for BootInfo). */
  ascizAt(s: string, addr: number): this {
    if (!Number.isInteger(addr) || addr < 0 || addr >= 2 ** 32) throw new Error(`addr out of range: ${addr}`);
    for (const ch of s) {
      const c = ch.codePointAt(0)!;
      if (c > 0x7f) throw new Error(`non-ASCII char in ascizAt: ${ch}`);
      this.byte(c);
    }
    // The caller supplies the address; we only emit the string bytes.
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
  cpuid(): this { return this.byte(0x0f).byte(0xa2); }
  rdmsr(): this { return this.byte(0x0f).byte(0x30); }
  wrmsr(): this { return this.byte(0x0f).byte(0x32); }
  /** lgdt [label] — 0F 01 /2 with a 64-bit operand (moffs64). */
  lgdt(label: string): this {
    this.byte(0x0f).byte(0x01).byte(0x16);
    this.fixups.push({ at: this.bytes.length, label, kind: "abs32" });
    return this.dq(0);
  }
  syscall(): this { return this.byte(0x0f).byte(0x05); }
  /** iretq — 48 CF (REX.W + IRET). */
  iretq(): this { return this.byte(0x48).byte(0xcf); }

  // ---- instructions: mov --------------------------------------------------
  /** mov r64, imm64 (REX.W + B8+rd; exact for imm < 2^63). */
  movR64Imm(r: Reg64, imm: number): this {
    if (!Number.isInteger(imm) || imm < 0 || imm >= 2 ** 63) throw new Error(`imm64 out of range: ${imm}`);
    this.byte(0x48 | (r >= 8 ? 1 : 0));
    this.byte(0xb8 + (r & 7));
    for (let i = 0; i < 8; i++) this.byte(Math.floor(imm / 256 ** i) % 256);
    return this;
  }
  /** mov r8, imm8 */
  movR8I(r: Reg8, imm: number): this { return this.byte(0xb0 + r).byte(imm); }
  /** mov al, imm8 (legacy alias for serial-output code). */
  movALImm8(imm: number): this { return this.byte(0xb0).byte(imm); }
  /** mov r32, imm32 (no REX.W) — used for 32-bit values like 0x3F8. */
  movR32Imm(r: Reg64, imm: number): this {
    if (r >= 8) throw new Error("32-bit mov only for r0-r7");
    if (!Number.isInteger(imm) || imm < 0 || imm > 0xffffffff) throw new Error(`imm32 out of range: ${imm}`);
    this.byte(0xb8 + r);
    this.byte(imm & 0xff).byte((imm >> 8) & 0xff).byte((imm >> 16) & 0xff).byte((imm >> 24) & 0xff);
    return this;
  }
  /** mov r64, <label address> — REX.W + B8+rd imm64; the fixup patches the
   *  low 4 bytes (all TSOS addresses are < 4 GiB). */
  movR64Label(r: Reg64, label: string): this {
    this.byte(0x48 | (r >= 8 ? 1 : 0));
    this.byte(0xb8 + (r & 7));
    this.fixups.push({ at: this.bytes.length, label, kind: "abs32" });
    return this.qword(0);
  }
  /** mov r8, [base+disp32] (8A /r, mod=10). With rcx = 0 the disp IS the
   *  absolute address (64-bit mode has no disp-only memory form). */
  movR8M32(base: Reg64, disp: number, dst: Reg8): this {
    if ((base & 7) === 4) throw new Error("movR8M32: rsp/r12 needs SIB addressing (unsupported)");
    if (dst >= 8) throw new Error("movR8M32: extended 8-bit regs unsupported");
    this.byte(0x40 | (base >= 8 ? 0x01 : 0));
    return this.byte(0x8a).byte(0x80 | ((dst & 7) << 3) | (base & 7)).dword(disp);
  }
  /** mov [base+disp32], r8 (88 /r, mod=10) — rcx = 0 gives an absolute store. */
  stoRM8M32(base: Reg64, disp: number, src: Reg8): this {
    if ((base & 7) === 4) throw new Error("stoRM8M32: rsp/r12 needs SIB addressing (unsupported)");
    if (src >= 8) throw new Error("stoRM8M32: extended 8-bit regs unsupported");
    this.byte(0x40 | (base >= 8 ? 0x01 : 0));
    return this.byte(0x88).byte(0x80 | ((src & 7) << 3) | (base & 7)).dword(disp);
  }
  /** mov [label], r64 — 64-bit absolute store via moffs64. */
  stoAM64(label: string): this { return this.moffs64(0xa3, label); }
  /** mov r64, [label] */
  movAM64(label: string): this { return this.moffs64(0xa1, label); }
  /** mov [base+disp32], r64 (REX.W + 89 /r, mod=10 rm=base, no SIB) */
  movRM32(base: Reg64, disp: number, src: Reg64): this {
    if ((base & 7) === 4) throw new Error("movRM32: rsp/r12 needs SIB addressing (unsupported)");
    if (!Number.isInteger(disp) || disp < 0 || disp > 0xffffffff) throw new Error(`disp32 out of range: ${disp}`);
    this.byte(0x48 | (src >= 8 ? 0x04 : 0) | (base >= 8 ? 0x01 : 0));
    this.byte(0x89).byte(0x80 | ((src & 7) << 3) | (base & 7));
    this.byte(disp & 0xff).byte((disp >> 8) & 0xff).byte((disp >> 16) & 0xff).byte((disp >> 24) & 0xff);
    return this;
  }
  /** mov crN, r64 (REX.W + 0F 22 /r, reg field = CR number, rm = dest reg) */
  movCRN(n: number, r: Reg64): this {
    if (n < 0 || n > 7) throw new Error(`bad CR index: ${n}`);
    this.byte(0x48 | (r >= 8 ? 0x01 : 0)); // REX.B extends the rm field
    return this.byte(0x0f).byte(0x22).byte(0xc0 | (n << 3) | (r & 7));
  }
  /** mov r64, crN (REX.W + 0F 20 /r) */
  movRNCR(r: Reg64, n: number): this {
    if (n < 0 || n > 7) throw new Error(`bad CR index: ${n}`);
    this.byte(0x48 | (r >= 8 ? 1 : 0));
    return this.byte(0x0f).byte(0x20).byte(0xc0 | (n << 3) | (r & 7));
  }
  /** mov r64, [base+disp32] (REX.W + 8B /r, mod=10 rm=base, no SIB) */
  movR64M(base: Reg64, disp: number, dst: Reg64): this {
    if ((base & 7) === 4) throw new Error("movR64M: rsp/r12 needs SIB addressing (unsupported)");
    if (!Number.isInteger(disp) || disp < 0 || disp > 0xffffffff) throw new Error(`disp32 out of range: ${disp}`);
    this.byte(0x48 | (dst >= 8 ? 0x04 : 0) | (base >= 8 ? 0x01 : 0));
    this.byte(0x8b).byte(0x80 | ((dst & 7) << 3) | (base & 7));
    this.byte(disp & 0xff).byte((disp >> 8) & 0xff).byte((disp >> 16) & 0xff).byte((disp >> 24) & 0xff);
    return this;
  }

  // ---- instructions: string / I/O -------------------------------------------
  lodsb(): this { return this.byte(0xac); }
  /** out dx, al */
  outDxAl(): this { return this.byte(0xee); }
  /** in al, dx */
  inDxAl(): this { return this.byte(0xec); }

  // ---- instructions: arithmetic / logic -----------------------------------
  xorRR(dst: Reg64, src: Reg64): this {
    this.byte(0x48 | (src >= 8 ? 0x04 : 0) | (dst >= 8 ? 0x01 : 0));
    return this.byte(0x31).byte(0xc0 | ((src & 7) << 3) | (dst & 7));
  }
  /** add r64, imm32 (sign-extended) (REX.W + 81 /0 id) */
  addR64Imm32(r: Reg64, imm: number): this {
    if (!Number.isInteger(imm) || imm < -2147483648 || imm > 2147483647) throw new Error(`imm32 out of range: ${imm}`);
    this.byte(0x48 | (r >= 8 ? 1 : 0));
    this.byte(0x81).byte(0xc0 | (r & 7));
    this.byte(imm & 0xff).byte((imm >> 8) & 0xff).byte((imm >> 16) & 0xff).byte((imm >> 24) & 0xff);
    return this;
  }
  /** sub r64, imm32 (REX.W + 81 /5 id) */
  subR64Imm32(r: Reg64, imm: number): this {
    if (!Number.isInteger(imm) || imm < -2147483648 || imm > 2147483647) throw new Error(`imm32 out of range: ${imm}`);
    this.byte(0x48 | (r >= 8 ? 1 : 0));
    this.byte(0x81).byte(0xe8 | (r & 7));
    this.byte(imm & 0xff).byte((imm >> 8) & 0xff).byte((imm >> 16) & 0xff).byte((imm >> 24) & 0xff);
    return this;
  }
  /** and eax, imm32 (25 id) */
  andEAXImm32(imm: number): this { return this.byte(0x25).dd(imm); }
  /** test r8, r8 (84 /r) — the canonical ZF test after lodsb. NB: `test al, 0`
   *  (A8 00) ANDs with zero and therefore ALWAYS sets ZF; test al, al is the
   *  zero test. */
  testR8R8(dst: Reg8, src: Reg8): this {
    if (dst >= 8) this.byte(0x41);
    return this.byte(0x84).byte(0xc0 | ((src & 7) << 3) | (dst & 7));
  }

  // ---- instructions: control transfer ----------------------------------------
  jmp(label: string): this { return this.rel8(0xeb, label); }
  jmp32(label: string): this { return this.rel32(0xe9, label); }
  jz(label: string): this { return this.rel8(0x74, label); }
  jnz(label: string): this { return this.rel8(0x75, label); }
  call(label: string): this { return this.rel32(0xe8, label); }
  ret(): this { return this.byte(0xc3); }

  // ---- output -----------------------------------------------------------
  finish(): Uint8Array {
    const out = Uint8Array.from(this.bytes);
    for (const f of this.fixups) {
      const target = this.labels.get(f.label);
      if (target === undefined) throw new Error(`undefined label: ${f.label}`);
      const abs = this.org + target;
      if (f.kind === "abs32") {
        // For moffs64 the low 32 bits are what we emit (address < 4 GiB).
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

  private moffs64(opcode: number, label: string): this {
    this.byte(opcode);
    this.fixups.push({ at: this.bytes.length, label, kind: "abs32" });
    // Emit 8 bytes of address space; finish() only patches the low 4.
    return this.qword(0);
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
  private qword(v: number): this {
    if (!Number.isInteger(v) || v < 0 || v >= 2 ** 53) throw new Error(`qword out of range: ${v}`);
    for (let i = 0; i < 8; i++) this.byte(Math.floor(v / 256 ** i) % 256);
    return this;
  }
}