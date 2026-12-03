// x86-64 long-mode assembler: the same instruction-builder DSL as `real16`
// and `prot32`, with REX prefixes, 64-bit operands and RIP-relative addressing
// (spec/02 §2.1). Used by stage 2's 64-bit entry and by the kernel entry stub.
import { AsmBase, M64, R64, R32X, R8X, R16, SREG } from "./core.ts";
import type { AluOp, Cc, Mem64, Reg64, Reg32X, Reg8X, Reg16, SReg } from "./core.ts";

export { R64, R32X, R8X, R16, SREG, M64 };
export type { Reg64, Reg32X, Reg8X, Reg16, SReg, Mem64 };

export class Asm64 extends AsmBase {
  readonly mode = 64 as const;

  // ---- data movement ----------------------------------------------------
  /** mov r64, imm64 (movabs) */
  movRI(r: Reg64, imm: bigint): this { return this.encMovRI(64, r, imm); }
  /** mov r64, imm32 (sign-extended) */
  movR64I32(r: Reg64, imm: number): this { return this.rex(64, 0, r).byte(0xc7).modrmRR(0, r).dword(imm); }
  /** mov r32, imm32 */
  movR32I(r: Reg32X, imm: number): this { return this.encMovRI(32, r, imm); }
  /** mov r64, <label address> */
  movRL(r: Reg64, label: string): this { return this.encMovRL(64, r, label); }
  /** mov r64, r64 */
  movRR(dst: Reg64, src: Reg64): this { return this.encMovRR(64, dst, src); }
  /** mov r32, r32 */
  movRR32(dst: Reg32X, src: Reg32X): this { return this.encMovRR(32, dst, src); }
  /** mov r8, imm8 */
  movR8I(r: Reg8X, imm: number): this { return this.encMovRI(8, r, imm); }
  /** mov r8, r8 */
  movR8R8(dst: Reg8X, src: Reg8X): this { return this.encMovRR(8, dst, src); }
  /** mov r64, m */
  movRM64(r: Reg64, m: Mem64): this { return this.encMovRM(64, r, m); }
  /** mov m, r64 */
  movMR64(m: Mem64, r: Reg64): this { return this.encMovMR(64, m, r); }
  /** mov r32, m */
  movRM32(r: Reg32X, m: Mem64): this { return this.encMovRM(32, r, m); }
  /** mov m, r32 */
  movMR32(m: Mem64, r: Reg32X): this { return this.encMovMR(32, m, r); }
  /** mov r8, m */
  movRM8(r: Reg8X, m: Mem64): this { return this.encMovRM(8, r, m); }
  /** mov m, r8 */
  movMR8(m: Mem64, r: Reg8X): this { return this.encMovMR(8, m, r); }
  /** mov m, imm32 (sign-extended to 64 bits) */
  movMI64(m: Mem64, imm: number): this { return this.encMovMI(64, m, imm); }
  /** mov m, imm32 */
  movMI32(m: Mem64, imm: number): this { return this.encMovMI(32, m, imm); }
  /** mov m, imm16 */
  movMI16(m: Mem64, imm: number): this { return this.encMovMI(16, m, imm); }
  /** mov m, imm8 */
  movMI8(m: Mem64, imm: number): this { return this.encMovMI(8, m, imm); }
  /** mov sreg, r16  (8E /r; the operand is always 16-bit in long mode) */
  movSR(s: SReg, r: Reg16): this { return this.byte(0x8e).modrmRR(s, r); }
  /** lea r64, m */
  leaR64(r: Reg64, m: Mem64): this { return this.encLea(64, r, m); }
  /** lea r32, m */
  leaR32(r: Reg32X, m: Mem64): this { return this.encLea(32, r, m); }
  /** movzx r64, r8 */
  movzxR64R8(dst: Reg64, src: Reg8X): this { return this.encMovzx(64, dst, 8, src); }
  /** movzx r32, r8 */
  movzxR32R8(dst: Reg32X, src: Reg8X): this { return this.encMovzx(32, dst, 8, src); }
  /** movzx r32, r16 */
  movzxR32R16(dst: Reg32X, src: Reg16): this { return this.encMovzx(32, dst, 16, src); }
  /** movsx r64, r8 */
  movsxR64R8(dst: Reg64, src: Reg8X): this { return this.encMovsx(64, dst, 8, src); }
  /** movsx r32, r8 */
  movsxR32R8(dst: Reg32X, src: Reg8X): this { return this.encMovsx(32, dst, 8, src); }
  /** movzx r64, m8 */
  movzxR64M8(dst: Reg64, m: Mem64): this { return this.encMovzxRM(64, dst, 8, m); }
  /** movzx r64, m16 */
  movzxR64M16(dst: Reg64, m: Mem64): this { return this.encMovzxRM(64, dst, 16, m); }
  /** movzx r32, m8 */
  movzxR32M8(dst: Reg32X, m: Mem64): this { return this.encMovzxRM(32, dst, 8, m); }
  /** movzx r32, m16 */
  movzxR32M16(dst: Reg32X, m: Mem64): this { return this.encMovzxRM(32, dst, 16, m); }
  /** movsx r64, m8 */
  movsxR64M8(dst: Reg64, m: Mem64): this { return this.encMovsxRM(64, dst, 8, m); }
  /** movsx r64, m16 */
  movsxR64M16(dst: Reg64, m: Mem64): this { return this.encMovsxRM(64, dst, 16, m); }
  /** movsx r32, m8 */
  movsxR32M8(dst: Reg32X, m: Mem64): this { return this.encMovsxRM(32, dst, 8, m); }
  /** movsx r32, m16 */
  movsxR32M16(dst: Reg32X, m: Mem64): this { return this.encMovsxRM(32, dst, 16, m); }
  /** xchg rax, r64 */
  xchgRaxR(r: Reg64): this { return this.encXchgAx(64, r); }

  // ---- arithmetic and logic (64-bit; immediates are sign-extended imm32) ---
  addRR(dst: Reg64, src: Reg64): this { return this.encAluRR("add", 64, dst, src); }
  orRR(dst: Reg64, src: Reg64): this { return this.encAluRR("or", 64, dst, src); }
  adcRR(dst: Reg64, src: Reg64): this { return this.encAluRR("adc", 64, dst, src); }
  sbbRR(dst: Reg64, src: Reg64): this { return this.encAluRR("sbb", 64, dst, src); }
  andRR(dst: Reg64, src: Reg64): this { return this.encAluRR("and", 64, dst, src); }
  subRR(dst: Reg64, src: Reg64): this { return this.encAluRR("sub", 64, dst, src); }
  xorRR(dst: Reg64, src: Reg64): this { return this.encAluRR("xor", 64, dst, src); }
  cmpRR(dst: Reg64, src: Reg64): this { return this.encAluRR("cmp", 64, dst, src); }

  addRI(r: Reg64, imm: number): this { return this.encAluRI("add", 64, r, imm); }
  orRI(r: Reg64, imm: number): this { return this.encAluRI("or", 64, r, imm); }
  adcRI(r: Reg64, imm: number): this { return this.encAluRI("adc", 64, r, imm); }
  sbbRI(r: Reg64, imm: number): this { return this.encAluRI("sbb", 64, r, imm); }
  andRI(r: Reg64, imm: number): this { return this.encAluRI("and", 64, r, imm); }
  subRI(r: Reg64, imm: number): this { return this.encAluRI("sub", 64, r, imm); }
  xorRI(r: Reg64, imm: number): this { return this.encAluRI("xor", 64, r, imm); }
  cmpRI(r: Reg64, imm: number): this { return this.encAluRI("cmp", 64, r, imm); }

  // ---- arithmetic and logic (32-bit) ---------------------------------------
  addRR32(dst: Reg32X, src: Reg32X): this { return this.encAluRR("add", 32, dst, src); }
  orRR32(dst: Reg32X, src: Reg32X): this { return this.encAluRR("or", 32, dst, src); }
  adcRR32(dst: Reg32X, src: Reg32X): this { return this.encAluRR("adc", 32, dst, src); }
  sbbRR32(dst: Reg32X, src: Reg32X): this { return this.encAluRR("sbb", 32, dst, src); }
  andRR32(dst: Reg32X, src: Reg32X): this { return this.encAluRR("and", 32, dst, src); }
  subRR32(dst: Reg32X, src: Reg32X): this { return this.encAluRR("sub", 32, dst, src); }
  xorRR32(dst: Reg32X, src: Reg32X): this { return this.encAluRR("xor", 32, dst, src); }
  cmpRR32(dst: Reg32X, src: Reg32X): this { return this.encAluRR("cmp", 32, dst, src); }

  addRI32(r: Reg32X, imm: number): this { return this.encAluRI("add", 32, r, imm); }
  orRI32(r: Reg32X, imm: number): this { return this.encAluRI("or", 32, r, imm); }
  adcRI32(r: Reg32X, imm: number): this { return this.encAluRI("adc", 32, r, imm); }
  sbbRI32(r: Reg32X, imm: number): this { return this.encAluRI("sbb", 32, r, imm); }
  andRI32(r: Reg32X, imm: number): this { return this.encAluRI("and", 32, r, imm); }
  subRI32(r: Reg32X, imm: number): this { return this.encAluRI("sub", 32, r, imm); }
  xorRI32(r: Reg32X, imm: number): this { return this.encAluRI("xor", 32, r, imm); }
  cmpRI32(r: Reg32X, imm: number): this { return this.encAluRI("cmp", 32, r, imm); }

  // ---- arithmetic and logic (8-bit) ----------------------------------------
  addR8R8(dst: Reg8X, src: Reg8X): this { return this.encAluRR("add", 8, dst, src); }
  orR8R8(dst: Reg8X, src: Reg8X): this { return this.encAluRR("or", 8, dst, src); }
  adcR8R8(dst: Reg8X, src: Reg8X): this { return this.encAluRR("adc", 8, dst, src); }
  sbbR8R8(dst: Reg8X, src: Reg8X): this { return this.encAluRR("sbb", 8, dst, src); }
  andR8R8(dst: Reg8X, src: Reg8X): this { return this.encAluRR("and", 8, dst, src); }
  subR8R8(dst: Reg8X, src: Reg8X): this { return this.encAluRR("sub", 8, dst, src); }
  xorR8R8(dst: Reg8X, src: Reg8X): this { return this.encAluRR("xor", 8, dst, src); }
  cmpR8R8(dst: Reg8X, src: Reg8X): this { return this.encAluRR("cmp", 8, dst, src); }

  addR8I(r: Reg8X, imm: number): this { return this.encAluRI("add", 8, r, imm); }
  orR8I(r: Reg8X, imm: number): this { return this.encAluRI("or", 8, r, imm); }
  adcR8I(r: Reg8X, imm: number): this { return this.encAluRI("adc", 8, r, imm); }
  sbbR8I(r: Reg8X, imm: number): this { return this.encAluRI("sbb", 8, r, imm); }
  andR8I(r: Reg8X, imm: number): this { return this.encAluRI("and", 8, r, imm); }
  subR8I(r: Reg8X, imm: number): this { return this.encAluRI("sub", 8, r, imm); }
  xorR8I(r: Reg8X, imm: number): this { return this.encAluRI("xor", 8, r, imm); }
  cmpR8I(r: Reg8X, imm: number): this { return this.encAluRI("cmp", 8, r, imm); }

  /** op m, r */
  aluMR(op: AluOp, size: 8 | 16 | 32 | 64, m: Mem64, r: Reg64 | Reg32X | Reg8X): this { return this.encAluMR(op, size, m, r); }
  /** op r, m */
  aluRM(op: AluOp, size: 8 | 16 | 32 | 64, r: Reg64 | Reg32X | Reg8X, m: Mem64): this { return this.encAluRM(op, size, r, m); }
  /** op m, imm */
  aluMI(op: AluOp, size: 8 | 16 | 32 | 64, m: Mem64, imm: number): this { return this.encAluMI(op, size, m, imm); }

  /** test r64, r64 */
  testRR(a: Reg64, b: Reg64): this { return this.encTestRR(64, a, b); }
  /** test r32, r32 */
  testRR32(a: Reg32X, b: Reg32X): this { return this.encTestRR(32, a, b); }
  /** test r8, r8 */
  testR8R8(a: Reg8X, b: Reg8X): this { return this.encTestRR(8, a, b); }
  /** test r64, imm32 (sign-extended) */
  testRI(r: Reg64, imm: number): this { return this.encTestRI(64, r, imm); }
  /** test r32, imm32 */
  testRI32(r: Reg32X, imm: number): this { return this.encTestRI(32, r, imm); }
  /** test r8, imm8 */
  testR8I(r: Reg8X, imm: number): this { return this.encTestRI(8, r, imm); }
  /** test m, imm */
  testMI(size: 8 | 16 | 32 | 64, m: Mem64, imm: number): this { return this.encTestMI(size, m, imm); }

  // ---- shifts, inc/dec ---------------------------------------------------
  shlRI(r: Reg64, imm: number): this { return this.encShiftI("shl", 64, r, imm); }
  shrRI(r: Reg64, imm: number): this { return this.encShiftI("shr", 64, r, imm); }
  sarRI(r: Reg64, imm: number): this { return this.encShiftI("sar", 64, r, imm); }
  rolRI(r: Reg64, imm: number): this { return this.encShiftI("rol", 64, r, imm); }
  shlRI32(r: Reg32X, imm: number): this { return this.encShiftI("shl", 32, r, imm); }
  shrRI32(r: Reg32X, imm: number): this { return this.encShiftI("shr", 32, r, imm); }
  sarRI32(r: Reg32X, imm: number): this { return this.encShiftI("sar", 32, r, imm); }
  rolRI32(r: Reg32X, imm: number): this { return this.encShiftI("rol", 32, r, imm); }
  incR(r: Reg64): this { return this.encIncDec(true, 64, r); }
  decR(r: Reg64): this { return this.encIncDec(false, 64, r); }
  incR32(r: Reg32X): this { return this.encIncDec(true, 32, r); }
  decR32(r: Reg32X): this { return this.encIncDec(false, 32, r); }
  incR8(r: Reg8X): this { return this.encIncDec(true, 8, r); }
  decR8(r: Reg8X): this { return this.encIncDec(false, 8, r); }
  /** inc/dec m */
  incM(size: 8 | 16 | 32 | 64, m: Mem64): this { return this.encIncDecM(true, size, m); }
  decM(size: 8 | 16 | 32 | 64, m: Mem64): this { return this.encIncDecM(false, size, m); }

  // ---- stack -------------------------------------------------------------
  pushR(r: Reg64): this { return this.encPushR(64, r); }
  popR(r: Reg64): this { return this.encPopR(64, r); }
  /** push imm8 (sign-extended) */
  pushImm8(imm: number): this { return this.byte(0x6a).byte(imm); }
  /** push imm32 (sign-extended) */
  pushImm32(imm: number): this { return this.byte(0x68).dword(imm); }
  pushSreg(s: SReg): this { return this.encPushSreg(s); }
  popSreg(s: SReg): this { return this.encPopSreg(s); }

  // ---- string instructions ------------------------------------------------
  lodsq(): this { return this.byte(0x48).byte(0xad); }
  stosq(): this { return this.byte(0x48).byte(0xab); }
  movsq(): this { return this.byte(0x48).byte(0xa5); }
  cwde(): this { return this.byte(0x98); }
  cdq(): this { return this.byte(0x99); }
  cdqe(): this { return this.byte(0x48).byte(0x98); }
  cqo(): this { return this.byte(0x48).byte(0x99); }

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
  /** loop rel8 (uses rcx) */
  loop(label: string): this { return this.encLoop(label); }
  /** call r64 (FF /2) */
  callR(r: Reg64): this { return this.encCallR(r); }
  /** jmp r64 (FF /4) */
  jmpR(r: Reg64): this { return this.encJmpR(r); }
  /** iretq */
  iretq(): this { return this.byte(0x48).byte(0xcf); }

  // ---- system -------------------------------------------------------------
  /** mov r64, cr */
  movFromCR(cr: number, r: Reg64): this { return this.encMovFromCR(cr, r, 64); }
  /** mov cr, r64 */
  movToCR(r: Reg64, cr: number): this { return this.encMovToCR(r, cr, 64); }
  /** syscall */
  syscall(): this { return this.byte(0x0f).byte(0x05); }
  /** sysretq */
  sysretq(): this { return this.byte(0x48).byte(0x0f).byte(0x07); }
}
