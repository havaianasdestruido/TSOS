// x86 32-bit protected-mode assembler: the same instruction-builder DSL as
// `real16`, with 32-bit operands and 32-bit addressing (spec/02 §2.1).
// Used by stage 2 once the GDT is loaded and CR0.PE is set.
import { AsmBase, M32, R32, R8, R16, SREG } from "./core.ts";
import type { AluOp, Cc, Mem32, Reg32, Reg8, Reg16, SReg } from "./core.ts";

export { R32, R8, R16, SREG, M32 };
export type { Reg32, Reg8, Reg16, SReg, Mem32 };

export class Asm32 extends AsmBase {
  readonly mode = 32 as const;

  // ---- data movement ----------------------------------------------------
  /** mov r32, imm32 */
  movRI(r: Reg32, imm: number): this { return this.encMovRI(32, r, imm); }
  /** mov r32, <label address> */
  movRL(r: Reg32, label: string): this { return this.encMovRL(32, r, label); }
  /** mov r8, imm8 */
  movR8I(r: Reg8, imm: number): this { return this.encMovRI(8, r, imm); }
  /** mov r32, r32 */
  movRR(dst: Reg32, src: Reg32): this { return this.encMovRR(32, dst, src); }
  /** mov r8, r8 */
  movR8R8(dst: Reg8, src: Reg8): this { return this.encMovRR(8, dst, src); }
  /** mov r32, m */
  movRM32(r: Reg32, m: Mem32): this { return this.encMovRM(32, r, m); }
  /** mov m, r32 */
  movMR32(m: Mem32, r: Reg32): this { return this.encMovMR(32, m, r); }
  /** mov r8, m */
  movRM8(r: Reg8, m: Mem32): this { return this.encMovRM(8, r, m); }
  /** mov m, r8 */
  movMR8(m: Mem32, r: Reg8): this { return this.encMovMR(8, m, r); }
  /** mov m, imm32 */
  movMI32(m: Mem32, imm: number): this { return this.encMovMI(32, m, imm); }
  /** mov m, imm16 */
  movMI16(m: Mem32, imm: number): this { return this.encMovMI(16, m, imm); }
  /** mov m, imm8 */
  movMI8(m: Mem32, imm: number): this { return this.encMovMI(8, m, imm); }
  /** mov sreg, r32  (8E /r) */
  movSR(s: SReg, r: Reg32): this { return this.byte(0x8e).modrmRR(s, r); }
  /** lea r32, m */
  leaR32(r: Reg32, m: Mem32): this { return this.encLea(32, r, m); }
  /** movzx r32, r8 */
  movzxR32R8(dst: Reg32, src: Reg8): this { return this.encMovzx(32, dst, 8, src); }
  /** movzx r32, r16 */
  movzxR32R16(dst: Reg32, src: Reg16): this { return this.encMovzx(32, dst, 16, src); }
  /** movsx r32, r8 */
  movsxR32R8(dst: Reg32, src: Reg8): this { return this.encMovsx(32, dst, 8, src); }
  /** movsx r32, r16 */
  movsxR32R16(dst: Reg32, src: Reg16): this { return this.encMovsx(32, dst, 16, src); }
  /** movzx r32, m8 */
  movzxR32M8(dst: Reg32, m: Mem32): this { return this.encMovzxRM(32, dst, 8, m); }
  /** movzx r32, m16 */
  movzxR32M16(dst: Reg32, m: Mem32): this { return this.encMovzxRM(32, dst, 16, m); }
  /** movsx r32, m8 */
  movsxR32M8(dst: Reg32, m: Mem32): this { return this.encMovsxRM(32, dst, 8, m); }
  /** movsx r32, m16 */
  movsxR32M16(dst: Reg32, m: Mem32): this { return this.encMovsxRM(32, dst, 16, m); }
  /** xchg eax, r32 */
  xchgEaxR(r: Reg32): this { return this.encXchgAx(32, r); }

  // ---- arithmetic and logic ---------------------------------------------
  addRR(dst: Reg32, src: Reg32): this { return this.encAluRR("add", 32, dst, src); }
  orRR(dst: Reg32, src: Reg32): this { return this.encAluRR("or", 32, dst, src); }
  adcRR(dst: Reg32, src: Reg32): this { return this.encAluRR("adc", 32, dst, src); }
  sbbRR(dst: Reg32, src: Reg32): this { return this.encAluRR("sbb", 32, dst, src); }
  andRR(dst: Reg32, src: Reg32): this { return this.encAluRR("and", 32, dst, src); }
  subRR(dst: Reg32, src: Reg32): this { return this.encAluRR("sub", 32, dst, src); }
  xorRR(dst: Reg32, src: Reg32): this { return this.encAluRR("xor", 32, dst, src); }
  cmpRR(dst: Reg32, src: Reg32): this { return this.encAluRR("cmp", 32, dst, src); }

  addR8R8(dst: Reg8, src: Reg8): this { return this.encAluRR("add", 8, dst, src); }
  orR8R8(dst: Reg8, src: Reg8): this { return this.encAluRR("or", 8, dst, src); }
  adcR8R8(dst: Reg8, src: Reg8): this { return this.encAluRR("adc", 8, dst, src); }
  sbbR8R8(dst: Reg8, src: Reg8): this { return this.encAluRR("sbb", 8, dst, src); }
  andR8R8(dst: Reg8, src: Reg8): this { return this.encAluRR("and", 8, dst, src); }
  subR8R8(dst: Reg8, src: Reg8): this { return this.encAluRR("sub", 8, dst, src); }
  xorR8R8(dst: Reg8, src: Reg8): this { return this.encAluRR("xor", 8, dst, src); }
  cmpR8R8(dst: Reg8, src: Reg8): this { return this.encAluRR("cmp", 8, dst, src); }

  addRI(r: Reg32, imm: number): this { return this.encAluRI("add", 32, r, imm); }
  orRI(r: Reg32, imm: number): this { return this.encAluRI("or", 32, r, imm); }
  adcRI(r: Reg32, imm: number): this { return this.encAluRI("adc", 32, r, imm); }
  sbbRI(r: Reg32, imm: number): this { return this.encAluRI("sbb", 32, r, imm); }
  andRI(r: Reg32, imm: number): this { return this.encAluRI("and", 32, r, imm); }
  subRI(r: Reg32, imm: number): this { return this.encAluRI("sub", 32, r, imm); }
  xorRI(r: Reg32, imm: number): this { return this.encAluRI("xor", 32, r, imm); }
  cmpRI(r: Reg32, imm: number): this { return this.encAluRI("cmp", 32, r, imm); }

  addR8I(r: Reg8, imm: number): this { return this.encAluRI("add", 8, r, imm); }
  orR8I(r: Reg8, imm: number): this { return this.encAluRI("or", 8, r, imm); }
  adcR8I(r: Reg8, imm: number): this { return this.encAluRI("adc", 8, r, imm); }
  sbbR8I(r: Reg8, imm: number): this { return this.encAluRI("sbb", 8, r, imm); }
  andR8I(r: Reg8, imm: number): this { return this.encAluRI("and", 8, r, imm); }
  subR8I(r: Reg8, imm: number): this { return this.encAluRI("sub", 8, r, imm); }
  xorR8I(r: Reg8, imm: number): this { return this.encAluRI("xor", 8, r, imm); }
  cmpR8I(r: Reg8, imm: number): this { return this.encAluRI("cmp", 8, r, imm); }

  /** op m, r */
  aluMR(op: AluOp, size: 8 | 16 | 32, m: Mem32, r: Reg32 | Reg8): this { return this.encAluMR(op, size, m, r); }
  /** op r, m */
  aluRM(op: AluOp, size: 8 | 16 | 32, r: Reg32 | Reg8, m: Mem32): this { return this.encAluRM(op, size, r, m); }
  /** op m, imm */
  aluMI(op: AluOp, size: 8 | 16 | 32, m: Mem32, imm: number): this { return this.encAluMI(op, size, m, imm); }

  /** test r32, r32 */
  testRR(a: Reg32, b: Reg32): this { return this.encTestRR(32, a, b); }
  /** test r8, r8 */
  testR8R8(a: Reg8, b: Reg8): this { return this.encTestRR(8, a, b); }
  /** test r32, imm32 */
  testRI(r: Reg32, imm: number): this { return this.encTestRI(32, r, imm); }
  /** test r8, imm8 */
  testR8I(r: Reg8, imm: number): this { return this.encTestRI(8, r, imm); }
  /** test m, imm */
  testMI(size: 8 | 16 | 32, m: Mem32, imm: number): this { return this.encTestMI(size, m, imm); }

  // ---- shifts, inc/dec ---------------------------------------------------
  shlRI(r: Reg32, imm: number): this { return this.encShiftI("shl", 32, r, imm); }
  shrRI(r: Reg32, imm: number): this { return this.encShiftI("shr", 32, r, imm); }
  sarRI(r: Reg32, imm: number): this { return this.encShiftI("sar", 32, r, imm); }
  rolRI(r: Reg32, imm: number): this { return this.encShiftI("rol", 32, r, imm); }
  rorRI(r: Reg32, imm: number): this { return this.encShiftI("ror", 32, r, imm); }
  incR(r: Reg32): this { return this.encIncDec(true, 32, r); }
  decR(r: Reg32): this { return this.encIncDec(false, 32, r); }
  incR8(r: Reg8): this { return this.encIncDec(true, 8, r); }
  decR8(r: Reg8): this { return this.encIncDec(false, 8, r); }
  /** inc/dec m */
  incM(size: 8 | 16 | 32, m: Mem32): this { return this.encIncDecM(true, size, m); }
  decM(size: 8 | 16 | 32, m: Mem32): this { return this.encIncDecM(false, size, m); }

  // ---- stack -------------------------------------------------------------
  pushR(r: Reg32): this { return this.encPushR(32, r); }
  popR(r: Reg32): this { return this.encPopR(32, r); }
  /** push imm32 */
  pushImm32(imm: number): this { return this.byte(0x68).dword(imm); }
  /** push imm8 (sign-extended) */
  pushImm8(imm: number): this { return this.byte(0x6a).byte(imm); }
  pushSreg(s: SReg): this { return this.encPushSreg(s); }
  popSreg(s: SReg): this { return this.encPopSreg(s); }
  pusha(): this { return this.byte(0x60); }
  popa(): this { return this.byte(0x61); }

  // ---- string instructions ------------------------------------------------
  lodsw(): this { return this.byte(0x66).byte(0xad); }
  lodsd(): this { return this.byte(0xad); }
  stosw(): this { return this.byte(0x66).byte(0xab); }
  stosd(): this { return this.byte(0xab); }
  movsw(): this { return this.byte(0x66).byte(0xa5); }
  movsd(): this { return this.byte(0xa5); }
  scasd(): this { return this.byte(0xaf); }
  cbw(): this { return this.byte(0x66).byte(0x98); }
  cwd(): this { return this.byte(0x66).byte(0x99); }
  cwde(): this { return this.byte(0x98); }
  cdq(): this { return this.byte(0x99); }

  // ---- control flow -------------------------------------------------------
  /** jmp rel8 */
  jmp(label: string): this { return this.encJmp(label, false); }
  /** jmp rel32 */
  jmpNear(label: string): this { return this.encJmp(label, true); }
  /** jcc rel8 */
  jcc(cc: Cc, label: string): this { return this.encJcc(cc, label, false); }
  /** jcc rel32 */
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
  /** call rel32 */
  call(label: string): this { return this.encCall(label); }
  /** loop rel8 (uses ecx) */
  loop(label: string): this { return this.encLoop(label); }
  /** jmp far seg:off32 */
  jmpFar(selector: number, label: string): this { return this.encJmpFar(selector, label); }
  /** jmp far seg:off32 with a literal offset */
  jmpFarAddr(selector: number, addr: number): this { return this.encJmpFarAddr(selector, addr); }
  /** call r32 (FF /2) */
  callR(r: Reg32): this { return this.encCallR(r); }
  /** jmp r32 (FF /4) */
  jmpR(r: Reg32): this { return this.encJmpR(r); }
  iret(): this { return this.byte(0xcf); }

  // ---- I/O and system -----------------------------------------------------
  /** out dx, eax */
  outDxEax(): this { return this.byte(0xef); }
  /** in eax, dx */
  inEaxDx(): this { return this.byte(0xed); }
  /** lgdt m16&32 */
  lgdt(m: Mem32): this { return this.encLgdt(m); }
  /** mov r32, cr */
  movFromCR(cr: number, r: Reg32): this { return this.encMovFromCR(cr, r, 32); }
  /** mov cr, r32 */
  movToCR(r: Reg32, cr: number): this { return this.encMovToCR(r, cr, 32); }
}
