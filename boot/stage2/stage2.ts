// Stage 2 loader (spec/03, steps 04–06):
//   0x8000 (16-bit real mode):  TSOS:stage2, A20 gate, E820 memory map, GDT + CR0.PE -> 0x8200
//   0x8200 (32-bit prot mode):  TSOS:prot32, PML4/PDPT/PD (2 MiB identity), PAE+LME+PG -> 0x8400
//   0x8400 (64-bit long mode):  TSOS:long64, halt
import { Asm16, R16, R8, SREG } from "../../tools/asm/real16.ts";
import { Asm32, R32, R8_32, SREG32 } from "../../tools/asm/prot32.ts";
import { Asm64, R64, R8_64 } from "../../tools/asm/long64.ts";

export const STAGE2_ORG = 0x8000;
export const PROT32_ORG = 0x8200;
export const LONG64_ORG = 0x8400;

export const E820_COUNT_ADDR = 0x8ffe;
export const E820_BUF_ADDR = 0x9000;
export const PML4_ADDR = 0x10000;

export const STAGE2_MARKER = "TSOS:stage2\r\n";
export const E820_MARKER = "TSOS:e820\r\n";
export const PROT32_MARKER = "TSOS:prot32\r\n";
export const LONG64_MARKER = "TSOS:long64\r\n";

function buildStage2Real16(): Uint8Array {
  const a = new Asm16({ org: STAGE2_ORG });

  // Print Stage 2 marker
  a.movRL(R16.si, "msg_s2");
  a.call("print16");

  // Enable A20 via Fast A20 gate (port 0x92)
  a.inAlImm(0x92);
  a.orR8I(R8.al, 0x02);
  a.andR8I(R8.al, 0xfe); // clear bit 0 (fast reset)
  a.outImmAl(0x92);

  // Query E820 memory map -> E820_BUF_ADDR, count -> E820_COUNT_ADDR
  a.movRI(R16.di, E820_BUF_ADDR);
  a.xorR32R32(R16.bx, R16.bx); // EBX = 0 continuation
  a.xorRR(R16.bp, R16.bp);      // BP = entry count

  a.label("e820_loop");
  a.movR32I(R16.ax, 0xe820);
  a.movR32I(R16.dx, 0x534d4150); // "SMAP"
  a.movR32I(R16.cx, 24);
  a.int(0x15);
  a.jc("e820_done");
  a.cmpR32I(R16.ax, 0x534d4150);
  a.jnz("e820_done");
  a.incR(R16.bp);
  a.addRI(R16.di, 24);
  a.testR32R32(R16.bx, R16.bx);
  a.jnz("e820_loop");

  a.label("e820_done");
  // Store BP (count) at E820_COUNT_ADDR: mov [E820_COUNT_ADDR], bp (89 2E addr16)
  a.db(0x89, 0x2e, E820_COUNT_ADDR & 0xff, (E820_COUNT_ADDR >> 8) & 0xff);

  a.movRL(R16.si, "msg_e820");
  a.call("print16");

  // Enter 32-bit Protected Mode
  a.cli();
  a.lgdtLabel("gdt_ptr");
  a.movR32Cr0(R16.ax);
  a.orR32I(R16.ax, 0x00000001); // CR0.PE = 1
  a.movCr0R32(R16.ax);
  a.jmpFar(0x08, PROT32_ORG);

  // 16-bit COM1 print subroutine
  a.label("print16");
  a.movRI(R16.dx, 0x03f8);
  a.label("print16_loop");
  a.lodsb();
  a.orR8R8(R8.al, R8.al);
  a.jz("print16_done");
  a.outDxAl();
  a.jmp("print16_loop");
  a.label("print16_done");
  a.ret();

  // GDT: null (0x00), code32 (0x08), data32 (0x10), code64 (0x18), data64 (0x20)
  a.align(8);
  a.label("gdt_start");
  a.dq(0x0000000000000000n); // 0x00: null
  a.dq(0x00cf9a000000ffffn); // 0x08: 32-bit code (base=0, limit=4G, RX)
  a.dq(0x00cf92000000ffffn); // 0x10: 32-bit data (base=0, limit=4G, RW)
  a.dq(0x00af9a000000ffffn); // 0x18: 64-bit code (L=1, D=0)
  a.dq(0x00af92000000ffffn); // 0x20: 64-bit data
  a.label("gdt_end");

  a.label("gdt_ptr");
  a.dw(5 * 8 - 1);
  a.dwLabel("gdt_start").dw(0);
  a.label("msg_s2").asciz(STAGE2_MARKER);
  a.label("msg_e820").asciz(E820_MARKER);

  a.padTo(PROT32_ORG - STAGE2_ORG);
  return a.finish();
}

function buildStage2Prot32(): Uint8Array {
  const a = new Asm32({ org: PROT32_ORG });

  // Reload 32-bit data segments (0x10) and stack
  a.movRI(R32.eax, 0x10);
  a.movSR(SREG32.ds, R32.eax);
  a.movSR(SREG32.es, R32.eax);
  a.movSR(SREG32.fs, R32.eax);
  a.movSR(SREG32.gs, R32.eax);
  a.movSR(SREG32.ss, R32.eax);
  a.movRI(R32.esp, 0x90000);

  // Print TSOS:prot32 on COM1
  a.movRL(R32.esi, "msg_p32");
  a.call("print32");

  // Zero 4 pages (16 KiB = 4096 dwords) at PML4_ADDR (0x10000)
  a.movRI(R32.edi, PML4_ADDR);
  a.xorRR(R32.eax, R32.eax);
  a.movRI(R32.ecx, 4096);
  a.repStosd();

  // Identity map first 2 MiB using a 2 MiB page:
  //   PML4[0] (0x10000) = 0x11003 (PDPT | P | RW)
  //   PDPT[0] (0x11000) = 0x12003 (PD   | P | RW)
  //   PD[0]   (0x12000) = 0x000083 (2 MiB page | P | RW | PS)
  a.movRI(R32.edi, PML4_ADDR);
  a.movMemImm32(R32.edi, PML4_ADDR + 0x1003);
  a.movRI(R32.edi, PML4_ADDR + 0x1000);
  a.movMemImm32(R32.edi, PML4_ADDR + 0x2003);
  a.movRI(R32.edi, PML4_ADDR + 0x2000);
  a.movMemImm32(R32.edi, 0x00000083);

  // Load CR3 = PML4_ADDR
  a.movRI(R32.eax, PML4_ADDR);
  a.movCr3R32(R32.eax);

  // Enable CR4.PAE (bit 5)
  a.movR32Cr4(R32.eax);
  a.orRI(R32.eax, 1 << 5);
  a.movCr4R32(R32.eax);

  // Enable IA32_EFER.LME (MSR 0xC0000080, bit 8)
  a.movRI(R32.ecx, 0xc0000080);
  a.rdmsr();
  a.orRI(R32.eax, 1 << 8);
  a.wrmsr();

  // Enable CR0.PG (bit 31)
  a.movR32Cr0(R32.eax);
  a.orRI(R32.eax, 0x80000000);
  a.movCr0R32(R32.eax);

  // Far jump to 64-bit code segment (0x18:LONG64_ORG)
  a.jmpFar(0x18, LONG64_ORG);

  // 32-bit COM1 print subroutine
  a.label("print32");
  a.movRI(R32.edx, 0x03f8);
  a.label("print32_loop");
  a.lodsb();
  a.orR8R8(R8_32.al, R8_32.al);
  a.jz("print32_done");
  a.outDxAl();
  a.jmp("print32_loop");
  a.label("print32_done");
  a.ret();

  a.label("msg_p32").asciz(PROT32_MARKER);
  a.padTo(LONG64_ORG - PROT32_ORG);
  return a.finish();
}

function buildStage2Long64(): Uint8Array {
  const a = new Asm64({ org: LONG64_ORG });

  // Print TSOS:long64 on COM1
  a.movRL64(R64.rsi, "msg_l64");
  a.movRI32(R64.rdx, 0x03f8);
  a.label("print64_loop");
  a.lodsb();
  a.orR8R8(R8_64.al, R8_64.al);
  a.jz("halt64");
  a.outDxAl();
  a.jmp("print64_loop");

  a.label("halt64");
  a.cli();
  a.hlt();
  a.jmp("halt64");

  a.label("msg_l64").asciz(LONG64_MARKER);
  return a.finish();
}

export function buildStage2(): Uint8Array {
  const s16 = buildStage2Real16();
  const s32 = buildStage2Prot32();
  const s64 = buildStage2Long64();
  const total = s16.length + s32.length + s64.length;
  const padded = Math.ceil(total / 512) * 512;
  const out = new Uint8Array(padded);
  out.set(s16, 0);
  out.set(s32, s16.length);
  out.set(s64, s16.length + s32.length);
  return out;
}

export function buildBootDisk(stage1: Uint8Array, stage2: Uint8Array): Uint8Array {
  if (stage1.length !== 512) throw new Error(`stage1 must be 512 bytes, got ${stage1.length}`);
  const out = new Uint8Array(512 + stage2.length);
  out.set(stage1, 0);
  out.set(stage2, 512);
  return out;
}
