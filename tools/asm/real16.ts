// x86 16-bit real-mode assembler: an instruction-builder DSL (spec/02 §2.1).
// No text parsing: boot code is TypeScript calling methods on `Asm16`.
//
// Real-mode code often has to speak 32-bit to the BIOS (INT 15h E820 uses
// EAX/EBX/ECX/EDX), so every operand-size-dependent method follows the
// `use32()` / `use16()` state: `a.use32().movRI(R16.ax, 0x534d4150)` is
// `mov eax, 0x534d4150` (66 B8 50 4D 53 53). The register numbers are the
// same; only the 0x66 prefix and the immediate width change.
import { AsmBase, M16, R16, R8, SREG } from "./core.ts";
import type { AluOp, Cc, Mem16, Reg16, Reg8, SReg } from "./core.ts";

export { R16, R8, SREG, M16 };
export type { Reg16, Reg8, SReg, Mem16 };

export class Asm16 extends AsmBase {
  readonly mode = 16 as const;
  private opsz: 16 | 32 = 16;

  /** Following instructions use 32-bit operands (0x66 prefix) until `use16()`. */
  use32(): this { this.opsz = 32; return this; }
  /** Following instructions use 16-bit operands (the default). */
  use16(): this { this.opsz = 16; return this; }

  // ---- data movement ----------------------------------------------------
  /** mov r16, imm16 (mov r32, imm32 after use32()) */
  movRI(r: Reg16, imm: number): this { return this.encMovRI(this.opsz, r, imm); }
  /** mov r16, <label address> (absolute, resolved at finish) */
  movRL(r: Reg16, label: string): this { return this.encMovRL(this.opsz, r, label); }
  /** mov r8, imm8 */
  movR8I(r: Reg8, imm: number): this { return this.encMovRI(8, r, imm); }
  /** mov r16, r16 */
  movRR(dst: Reg16, src: Reg16): this { return this.encMovRR(this.opsz, dst, src); }
  /** mov r8, r8 */
  movR8R8(dst: Reg8, src: Reg8): this { return this.encMovRR(8, dst, src); }
  /** mov r16, m (mov r32, m after use32()) */
  movRM(r: Reg16, m: Mem16): this { return this.encMovRM(this.opsz, r, m); }
  /** mov m, r16 (mov m, r32 after use32()) */
  movMR(m: Mem16, r: Reg16): this { return this.encMovMR(this.opsz, m, r); }
  /** mov r8, m */
  movRM8(r: Reg8, m: Mem16): this { return this.encMovRM(8, r, m); }
  /** mov m, r8 */
  movMR8(m: Mem16, r: Reg8): this { return this.encMovMR(8, m, r); }
  /** mov m, imm16 (mov m, imm32 after use32()) */
  movMI(m: Mem16, imm: number): this { return this.encMovMI(this.opsz, m, imm); }
  /** mov m, imm8 */
  movMI8(m: Mem16, imm: number): this { return this.encMovMI(8, m, imm); }
  /** mov sreg, r16  (8E /r) */
  movSR(s: SReg, r: Reg16): this { return this.byte(0x8e).modrmRR(s, r); }
  /** lea r16, m (lea r32, m after use32()) */
  leaR(r: Reg16, m: Mem16): this { return this.encLea(this.opsz, r, m); }
  /** movzx r16, r8 */
  movzxR16R8(dst: Reg16, src: Reg8): this { return this.encMovzx(16, dst, 8, src); }
  /** movzx r32, r8 */
  movzxR32R8(dst: Reg16, src: Reg8): this { return this.encMovzx(32, dst, 8, src); }
  /** movzx r32, r16 */
  movzxR32R16(dst: Reg16, src: Reg16): this { return this.encMovzx(32, dst, 16, src); }
  /** xchg ax, r16 */
  xchgAxR(r: Reg16): this { return this.encXchgAx(16, r); }

  // ---- arithmetic and logic (register forms follow use32()/use16()) -----
  addRR(dst: Reg16, src: Reg16): this { return this.encAluRR("add", this.opsz, dst, src); }
  orRR(dst: Reg16, src: Reg16): this { return this.encAluRR("or", this.opsz, dst, src); }
  adcRR(dst: Reg16, src: Reg16): this { return this.encAluRR("adc", this.opsz, dst, src); }
  sbbRR(dst: Reg16, src: Reg16): this { return this.encAluRR("sbb", this.opsz, dst, src); }
  andRR(dst: Reg16, src: Reg16): this { return this.encAluRR("and", this.opsz, dst, src); }
  subRR(dst: Reg16, src: Reg16): this { return this.encAluRR("sub", this.opsz, dst, src); }
  /** xor dst, src (r16) (31 /r: src in reg field, dst in rm) */
  xorRR(dst: Reg16, src: Reg16): this { return this.encAluRR("xor", this.opsz, dst, src); }
  cmpRR(dst: Reg16, src: Reg16): this { return this.encAluRR("cmp", this.opsz, dst, src); }

  addR8R8(dst: Reg8, src: Reg8): this { return this.encAluRR("add", 8, dst, src); }
  /** or dst, src (r8) (08 /r) */
  orR8R8(dst: Reg8, src: Reg8): this { return this.encAluRR("or", 8, dst, src); }
  adcR8R8(dst: Reg8, src: Reg8): this { return this.encAluRR("adc", 8, dst, src); }
  sbbR8R8(dst: Reg8, src: Reg8): this { return this.encAluRR("sbb", 8, dst, src); }
  andR8R8(dst: Reg8, src: Reg8): this { return this.encAluRR("and", 8, dst, src); }
  subR8R8(dst: Reg8, src: Reg8): this { return this.encAluRR("sub", 8, dst, src); }
  xorR8R8(dst: Reg8, src: Reg8): this { return this.encAluRR("xor", 8, dst, src); }
  cmpR8R8(dst: Reg8, src: Reg8): this { return this.encAluRR("cmp", 8, dst, src); }

  addRI(r: Reg16, imm: number): this { return this.encAluRI("add", this.opsz, r, imm); }
  orRI(r: Reg16, imm: number): this { return this.encAluRI("or", this.opsz, r, imm); }
  adcRI(r: Reg16, imm: number): this { return this.encAluRI("adc", this.opsz, r, imm); }
  sbbRI(r: Reg16, imm: number): this { return this.encAluRI("sbb", this.opsz, r, imm); }
  andRI(r: Reg16, imm: number): this { return this.encAluRI("and", this.opsz, r, imm); }
  subRI(r: Reg16, imm: number): this { return this.encAluRI("sub", this.opsz, r, imm); }
  xorRI(r: Reg16, imm: number): this { return this.encAluRI("xor", this.opsz, r, imm); }
  cmpRI(r: Reg16, imm: number): this { return this.encAluRI("cmp", this.opsz, r, imm); }

  addR8I(r: Reg8, imm: number): this { return this.encAluRI("add", 8, r, imm); }
  orR8I(r: Reg8, imm: number): this { return this.encAluRI("or", 8, r, imm); }
  adcR8I(r: Reg8, imm: number): this { return this.encAluRI("adc", 8, r, imm); }
  sbbR8I(r: Reg8, imm: number): this { return this.encAluRI("sbb", 8, r, imm); }
  andR8I(r: Reg8, imm: number): this { return this.encAluRI("and", 8, r, imm); }
  subR8I(r: Reg8, imm: number): this { return this.encAluRI("sub", 8, r, imm); }
  xorR8I(r: Reg8, imm: number): this { return this.encAluRI("xor", 8, r, imm); }
  cmpR8I(r: Reg8, imm: number): this { return this.encAluRI("cmp", 8, r, imm); }

  // ---- arithmetic and logic with a memory operand ------------------------
  /** op m, r */
  aluMR(op: AluOp, size: 8 | 16 | 32, m: Mem16, r: Reg16 | Reg8): this { return this.encAluMR(op, size, m, r); }
  /** op r, m */
  aluRM(op: AluOp, size: 8 | 16 | 32, r: Reg16 | Reg8, m: Mem16): this { return this.encAluRM(op, size, r, m); }
  /** op m, imm */
  aluMI(op: AluOp, size: 8 | 16 | 32, m: Mem16, imm: number): this { return this.encAluMI(op, size, m, imm); }
  /** cmp m, imm8 */
  cmpMI8(m: Mem16, imm: number): this { return this.encAluMI("cmp", 8, m, imm); }

  /** test r16, r16 */
  testRR(a: Reg16, b: Reg16): this { return this.encTestRR(this.opsz, a, b); }
  /** test r8, r8 */
  testR8R8(a: Reg8, b: Reg8): this { return this.encTestRR(8, a, b); }
  /** test r16, imm16 */
  testRI(r: Reg16, imm: number): this { return this.encTestRI(this.opsz, r, imm); }
  /** test r8, imm8 */
  testR8I(r: Reg8, imm: number): this { return this.encTestRI(8, r, imm); }
  /** test m, imm */
  testMI(size: 8 | 16 | 32, m: Mem16, imm: number): this { return this.encTestMI(size, m, imm); }

  // ---- shifts, inc/dec ---------------------------------------------------
  shlRI(r: Reg16, imm: number): this { return this.encShiftI("shl", this.opsz, r, imm); }
  shrRI(r: Reg16, imm: number): this { return this.encShiftI("shr", this.opsz, r, imm); }
  sarRI(r: Reg16, imm: number): this { return this.encShiftI("sar", this.opsz, r, imm); }
  rolRI(r: Reg16, imm: number): this { return this.encShiftI("rol", this.opsz, r, imm); }
  rorRI(r: Reg16, imm: number): this { return this.encShiftI("ror", this.opsz, r, imm); }
  /** 8-bit shifts: `shr al, 4` leaves AH alone, `shr ax, 4` does not. */
  shlR8I(r: Reg8, imm: number): this { return this.encShiftI("shl", 8, r, imm); }
  shrR8I(r: Reg8, imm: number): this { return this.encShiftI("shr", 8, r, imm); }
  incR(r: Reg16): this { return this.encIncDec(true, this.opsz, r); }
  decR(r: Reg16): this { return this.encIncDec(false, this.opsz, r); }
  incR8(r: Reg8): this { return this.encIncDec(true, 8, r); }
  decR8(r: Reg8): this { return this.encIncDec(false, 8, r); }
  /** inc/dec m */
  incM(size: 8 | 16 | 32, m: Mem16): this { return this.encIncDecM(true, size, m); }
  decM(size: 8 | 16 | 32, m: Mem16): this { return this.encIncDecM(false, size, m); }

  // ---- stack -------------------------------------------------------------
  /** push r16 (push r32 after use32()) */
  pushR(r: Reg16): this { return this.encPushR(this.opsz, r); }
  /** pop r16 (pop r32 after use32()) */
  popR(r: Reg16): this { return this.encPopR(this.opsz, r); }
  /** push imm16 */
  pushImm(imm: number): this { return this.byte(0x68).word(imm); }
  pushSreg(s: SReg): this { return this.encPushSreg(s); }
  popSreg(s: SReg): this { return this.encPopSreg(s); }
  pusha(): this { return this.byte(0x60); }
  popa(): this { return this.byte(0x61); }

  // ---- string instructions (explicit width, independent of use32()) ------
  lodsw(): this { return this.byte(0xad); }
  lodsd(): this { return this.byte(0x66).byte(0xad); }
  stosw(): this { return this.byte(0xab); }
  stosd(): this { return this.byte(0x66).byte(0xab); }
  movsw(): this { return this.byte(0xa5); }
  movsd(): this { return this.byte(0x66).byte(0xa5); }
  scasd(): this { return this.byte(0x66).byte(0xaf); }
  cbw(): this { return this.byte(0x98); }
  cwd(): this { return this.byte(0x99); }
  cwde(): this { return this.byte(0x66).byte(0x98); }
  cdq(): this { return this.byte(0x66).byte(0x99); }

  // ---- control flow -------------------------------------------------------
  /** jmp rel8 */
  jmp(label: string): this { return this.encJmp(label, false); }
  /** jmp rel16 */
  jmpNear(label: string): this { return this.encJmp(label, true); }
  /** jcc rel8 */
  jcc(cc: Cc, label: string): this { return this.encJcc(cc, label, false); }
  /** jcc rel16 */
  jccNear(cc: Cc, label: string): this { return this.encJcc(cc, label, true); }
  jz(label: string): this { return this.encJcc("z", label, false); }
  jnz(label: string): this { return this.encJcc("nz", label, false); }
  jc(label: string): this { return this.encJcc("c", label, false); }
  jnc(label: string): this { return this.encJcc("nc", label, false); }
  jb(label: string): this { return this.encJcc("b", label, false); }
  jae(label: string): this { return this.encJcc("ae", label, false); }
  jbe(label: string): this { return this.encJcc("be", label, false); }
  ja(label: string): this { return this.encJcc("a", label, false); }
  jl(label: string): this { return this.encJcc("l", label, false); }
  jge(label: string): this { return this.encJcc("ge", label, false); }
  jle(label: string): this { return this.encJcc("le", label, false); }
  jg(label: string): this { return this.encJcc("g", label, false); }
  /** call rel16 */
  call(label: string): this { return this.encCall(label); }
  /** loop rel8 (uses cx) */
  loop(label: string): this { return this.encLoop(label); }
  /** jmp far seg:off32 */
  jmpFar(selector: number, label: string): this { return this.encJmpFar(selector, label); }
  /** jmp far seg:off32 with a literal offset */
  jmpFarAddr(selector: number, addr: number): this { return this.encJmpFarAddr(selector, addr); }
  iret(): this { return this.byte(0xcf); }

  // ---- I/O and system -----------------------------------------------------
  /** out dx, ax */
  outDxAx(): this { return this.byte(0xef); }
  /** in ax, dx */
  inAxDx(): this { return this.byte(0xed); }
  /** lgdt m16&32 */
  lgdt(m: Mem16): this { return this.encLgdt(m); }
  /** mov r16, cr */
  /** mov r, cr (size 32 gives `mov eax, cr0` in real mode) */
  movFromCR(cr: number, r: Reg16, size: 16 | 32 = 16): this { return this.encMovFromCR(cr, r, size); }
  /** mov cr, r16 */
  /** mov cr, r (size 32 gives `mov cr0, eax` in real mode) */
  movToCR(r: Reg16, cr: number, size: 16 | 32 = 16): this { return this.encMovToCR(r, cr, size); }
}
