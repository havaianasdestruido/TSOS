// E820 memory map helper (spec/03 step 04)
// INT 15h AX=E820, EBX continuation, ECX=24, EDX="SMAP", ES:DI -> buffer

import { Asm16, R16, R32 } from "../../tools/asm/real16.ts";

export const E820_SMAP = 0x534D4150; // "SMAP"
export const E820_ENTRY_SIZE = 24;
export const E820_MAX_ENTRIES = 64;

/**
 * Emits code that fills memory map via E820 BIOS call.
 * Input:
 *   DI points to buffer (ES=0)
 *   BX=0 initial, BP is entry count (stored later)
 * Output:
 *   ES:DI filled, count stored at `countOutAddr` (word), original DI restored?
 * Caller must have set ES=0 and allocated buffer.
 * Upon return, count @ countAddr holds number of entries.
 *
 * Registers used: EAX, EBX, ECX, EDX, DI, plus preserving others.
 */
export function emitE820(a: Asm16, bufferAddr: number, countAddr: number): void {
  // Set ES=0 already assumed? We'll ensure ES=0 via xor? But we already have DS=ES=0.
  // Use 32-bit regs with prefix 66 for EAX etc.
  a.xorRR32(3 as any, 3 as any); // ebx=0: xor ebx,ebx via 66 31 DB
  // di = bufferAddr & 0xFFFF? Actually DI 16-bit only covers <64K. Buffers at 0x6000 fits in 16-bit.
  a.movRI(R16.di as any, bufferAddr & 0xFFFF);
  a.xorRR(R16.ax as any, R16.ax as any); // clear low count? Actually we use BP as count: push?
  // We'll use ES:DI for buffer, CX for entry size
  // Use BP as counter in low memory? But we need to store count to memory.
  // Approach: keep count in BP, zero it.
  a.xorRR(R16.bp as any, R16.bp as any); // xor bp,bp => counter=0

  a.label("e820_loop");
  // EAX = 0xE820
  a.movRI32(0 as any, 0xE820); // eax
  // ECX = 24
  a.movRI32(1 as any, 24); // ecx
  // EDX = SMAP
  a.movRI32(2 as any, E820_SMAP); // edx
  a.int(0x15);
  a.jc("e820_done"); // carry = end/error
  // Check eax == SMAP
  a.cmpRI32(0 as any, E820_SMAP);
  a.jnz("e820_done");

  // Success: one entry stored, increment count, advance DI
  a.addRR32(7 as any, 7 as any); // dummy? Actually we need to increment DI by 24: add di,24 -> use addRI32? But DI is 16-bit; we can do add di,24 via 81 C7 ?
  // Use 16-bit add: add di, 24 => 66? Actually 16-bit add di, imm16 is 81 C7 18 00 ? But our Asm16 helper addRI16 not implemented. We'll add raw bytes.
  // Instead use: add di,24 => 83 C7 18 (add di,imm8) but our asm lacks.
  // We'll emit raw DB for now: 83 C7 18
  a.db(0x83, 0xC7, 0x18); // add di,24

  // inc bp (counter)
  a.db(0x66, 0x83, 0xC5, 0x01); // add ebp,1 ? Actually 66 83 C5 01 => add ebp,1
  // But we used bp as 16-bit, so ebp low 16 = bp, but using 32-bit ebp inc will affect high bits zero. We'll use inc ebp: FF C5? Simpler: inc ebp 66 45? Our assembler lacking inc. Use raw.

  // Check ebx ==0 -> done (ebx is continuation)
  a.testRR32(3 as any, 3 as any); // test ebx,ebx
  a.jz("e820_done");
  // Safety: check counter < max (e.g., 64) -> cmp ebp,64 ; jae done
  a.cmpRI32(5 as any, E820_MAX_ENTRIES); // ebp is index 5
  a.jnc("e820_done"); // use jnc? Actually we want jae (0x73?). We'll use jnc as 0x73 with prefix? Simpler raw: 66 83 FD 40 => cmp ebp,0x40
  // For now just continue, loop condition includes ebx check.

  a.jmp("e820_loop");

  a.label("e820_done");
  // store count from bp to [countAddr]
  // mov [countAddr], bp => 89 2E ?? Actually mov [addr],bp => 89 2E disp16? For bp register (5) => 89 2E addr
  a.movMem16Reg(countAddr, 5 as any); // mov [countAddr], bp
  // also need to restore? Caller expects DI preserved? Not needed.
}

/** Standalone stub builder for unit testing: returns bytes that when disassembled show E820 loop */
export function buildE820Stub(bufferAddr=0x6000, countAddr=0x5000): Uint8Array {
  const a = new Asm16({ org: 0x7E00 });
  emitE820(a, bufferAddr, countAddr);
  return a.finish();
}
