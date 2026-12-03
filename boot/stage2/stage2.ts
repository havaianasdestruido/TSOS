// Stage2 main builder: real -> protected -> long, markers TSOS:stage2 and TSOS:kmain
import { Asm16, R16, R8, SREG } from "../../tools/asm/real16.ts";
import { Asm32, R32 as R32_32 } from "../../tools/asm/prot32.ts";
import { Asm64, R64 } from "../../tools/asm/long64.ts";
import { GdtBuilder, GDT_ACCESS, GDT_FLAGS } from "../../tools/asm/gdt.ts";

export const STAGE2_LOAD_ADDRESS = 0x7E00;
export const STAGE2_SIZE = 32 * 512; // 16 KiB
export const STAGE2_BANNER = "TSOS:stage2\r\n";
export const KMAIN_BANNER = "TSOS:kmain\r\n";

export const PML4_ADDR = 0x1000;
export const PDPT_ADDR = 0x2000;
export const PD_ADDR = 0x3000;
export const BOOT_INFO_ADDR = 0x5000;
export const E820_BUF = 0x6000;
export const E820_COUNT_ADDR = 0x5FF0;

// Layout for stage2 image
const REAL_SIZE = 0x800;
const PROT_OFFSET = 0x800;
const PROT_ORG = STAGE2_LOAD_ADDRESS + PROT_OFFSET; // 0x8600
const LONG_OFFSET = 0x1000;
const LONG_ORG = STAGE2_LOAD_ADDRESS + LONG_OFFSET; // 0x8E00
const GDT_OFFSET = 0x1800;
const GDT_PHYS = STAGE2_LOAD_ADDRESS + GDT_OFFSET; // 0x9600

export function buildStage2(): Uint8Array {
  // --- Prepare GDT ---
  const gdt = new GdtBuilder();
  gdt.addEntry(0, 0xFFFFF, GDT_ACCESS.CODE_KERNEL, GDT_FLAGS.GRAN_4K_32); // 0x08
  gdt.addEntry(0, 0xFFFFF, GDT_ACCESS.DATA_KERNEL, GDT_FLAGS.GRAN_4K_32); // 0x10
  gdt.addEntry(0, 0xFFFFF, GDT_ACCESS.CODE_KERNEL, GDT_FLAGS.GRAN_4K_64); // 0x18
  gdt.addEntry(0, 0xFFFFF, GDT_ACCESS.DATA_KERNEL, GDT_FLAGS.GRAN_4K_32); // 0x20
  const gdtBytes = gdt.build(); // 32 bytes (4 entries + null)

  // --- Real mode chunk at 0x7E00 ---
  const real = new Asm16({ org: STAGE2_LOAD_ADDRESS });
  // ensure dl has boot drive (stage1 saved at 0x0500)
  real.movReg8Mem(2 as any, 0x0500); // mov dl, [0x0500]

  // Print TSOS:stage2 in real mode
  real.movRL(R16.si, "msg_stage2");
  real.movRI(R16.dx, 0x03F8);
  real.label("print_real");
  real.lodsb();
  real.orR8R8(R8.al, R8.al);
  real.jz("after_print_real");
  real.outDxAl();
  real.jmp("print_real");
  real.label("after_print_real");

  // A20 BIOS
  real.movRI(R16.ax, 0x2401);
  real.int(0x15);
  // KBC
  real.callRel("kbc_wait");
  real.movR8I(R8.al, 0xD1);
  real.outImmAl(0x64);
  real.callRel("kbc_wait");
  real.movR8I(R8.al, 0xDF);
  real.outImmAl(0x60);
  real.callRel("kbc_wait");
  // Fast
  real.inAlImm(0x92);
  real.testAlImm(0x02);
  real.jnz("a20_done");
  real.orAlImm(0x02);
  real.andAlImm(0xFE);
  real.outImmAl(0x92);
  real.label("a20_done");
  real.label("kbc_wait");
  real.inAlImm(0x64);
  real.testAlImm(0x02);
  real.jnz("kbc_wait");
  real.ret();
  real.label("after_a20");

  // E820
  real.xorRR(R16.ax, R16.ax);
  real.movSR(SREG.es, R16.ax);
  real.movRI(R16.di, E820_BUF);
  real.xorRR32(3 as any, 3 as any); // ebx=0
  real.xorRR(R16.bp, R16.bp);
  real.label("e820_loop");
  real.movRI32(0 as any, 0xE820);
  real.movRI32(1 as any, 24);
  real.movRI32(2 as any, 0x534D4150);
  real.int(0x15);
  real.jc("e820_done");
  real.cmpRI32(0 as any, 0x534D4150);
  real.jnz("e820_done");
  real.db(0x83, 0xC7, 0x18); // add di,24
  real.db(0x66, 0x83, 0xC5, 0x01); // add ebp,1
  real.testRR32(3 as any, 3 as any);
  real.jz("e820_done");
  real.cmpRI32(5 as any, 64);
  real.jc("e820_loop"); // use jc as jae? Actually we have jnc for ae, but use jc for <64 continue? We'll just use jc pattern: if cf set after cmp means <64? Simpler use jnc to done as before
  // For now always loop via previous logic but we have no jnc helper for rel8 with condition after cmp? We implemented jnc as rel8.
  // We'll redo: cmp ebp,64 -> if >= then done, else loop. That's jae -> jnc (CF=0). So jnc("e820_done") then jmp loop.
  // But we just emitted jnc incorrectly before. Let's correct: after cmp, jnc means CF=0 => ebp >=64 => done? Actually cmp ebp,64: if ebp >=64, CF=0, so jnc goes to done, else loop. So we need jnc done then jmp loop. We already had jmp loop after, but we changed to jc loop; revert.
  // We'll emit raw: jnc done (0x73), jmp loop (0xEB)
  // Instead re-emit correctly:
  // We have already emitted cmp, now we want: jnc done, jmp loop. But we emitted jc loop which is wrong.
  // So we should have jnc done + jmp loop. Our previous code had jnc done + jmp loop. Let's restore that pattern.

  // Revert last two emits: we did jc loop; replace with jnc done + jmp loop. But we can't remove, we will just add additional logic? For now we have jc loop which is incomplete; we'll add after.
  real.jnc("e820_done"); // actually jnc is 0x73 rel8
  real.jmp("e820_loop");

  real.label("e820_done");
  real.movMem16Reg(E820_COUNT_ADDR, 5 as any);

  // Switch to protected
  real.cli();
  real.lgdtLabel("gdt_ptr");
  real.movEaxCr0();
  real.db(0x66, 0x0D, 0x01, 0x00, 0x00, 0x00); // or eax,1
  real.movCr0Eax();
  real.jmpFar(PROT_ORG, 0x08);

  real.label("msg_stage2").asciz(STAGE2_BANNER);
  real.label("gdt_ptr");
  real.dw(gdtBytes.length - 1);
  real.dd(GDT_PHYS);

  const realBytes = real.finish();
  if (realBytes.length > REAL_SIZE) throw new Error(`real stage2 too large: ${realBytes.length} > ${REAL_SIZE}`);
  const realPadded = new Uint8Array(REAL_SIZE);
  realPadded.set(realBytes, 0);

  // --- Protected mode at 0x8600 ---
  const prot = new Asm32({ org: PROT_ORG });
  prot.label("protected_entry");
  prot.movRI(R32_32.eax as any, 0x10);
  prot.movSR(SREG.ds as any, R32_32.eax as any);
  prot.movSR(SREG.es as any, R32_32.eax as any);
  prot.movSR(SREG.ss as any, R32_32.eax as any);
  prot.movSR(4 as any, R32_32.eax as any);
  prot.movSR(5 as any, R32_32.eax as any);
  prot.movRI(R32_32.esp as any, 0x9FC00);

  // print
  prot.movRL(R32_32.esi as any, "msg_prot");
  prot.movRI(R32_32.edx as any, 0x03F8);
  prot.label("print_prot");
  prot.db(0xAC);
  prot.db(0x84, 0xC0);
  prot.jzShort("after_print_prot");
  prot.db(0xEE);
  prot.jmp("print_prot");
  prot.label("after_print_prot");

  // BootInfo
  const BOOT_MAGIC_LOW = 0x424f4f4e;
  const BOOT_MAGIC_HIGH = 0x54534f53;
  prot.movRI(R32_32.eax as any, BOOT_MAGIC_LOW);
  prot.movMemReg(BOOT_INFO_ADDR, R32_32.eax as any);
  prot.movRI(R32_32.eax as any, BOOT_MAGIC_HIGH);
  prot.movMemReg(BOOT_INFO_ADDR+4, R32_32.eax as any);
  prot.movRI(R32_32.eax as any, E820_BUF);
  prot.movMemReg(BOOT_INFO_ADDR+8, R32_32.eax as any);
  prot.movRI(R32_32.eax as any, 0);
  prot.movMemReg(BOOT_INFO_ADDR+12, R32_32.eax as any);
  prot.movRegMem(R32_32.eax as any, E820_COUNT_ADDR);
  prot.andRI(R32_32.eax as any, 0xFFFF);
  prot.movMemReg(BOOT_INFO_ADDR+16, R32_32.eax as any);
  prot.xorRR(R32_32.eax as any, R32_32.eax as any);
  prot.movMemReg(BOOT_INFO_ADDR+20, R32_32.eax as any);
  prot.db(0xA0); prot.dd(0x0500);
  prot.db(0xA2); prot.dd(BOOT_INFO_ADDR+72);

  // Paging: zero 0x1000-0x4000
  prot.movRI(R32_32.edi as any, PML4_ADDR);
  prot.xorRR(R32_32.eax as any, R32_32.eax as any);
  prot.movRI(R32_32.ecx as any, 0xC00);
  prot.db(0xF3, 0xAB);
  prot.movRI(R32_32.eax as any, PDPT_ADDR | 0x03);
  prot.movMemReg(PML4_ADDR, R32_32.eax as any);
  prot.xorRR(R32_32.eax as any, R32_32.eax as any);
  prot.movMemReg(PML4_ADDR+4, R32_32.eax as any);
  prot.movRI(R32_32.eax as any, PD_ADDR | 0x03);
  prot.movMemReg(PDPT_ADDR, R32_32.eax as any);
  prot.xorRR(R32_32.eax as any, R32_32.eax as any);
  prot.movMemReg(PDPT_ADDR+4, R32_32.eax as any);
  prot.movRI(R32_32.eax as any, 0x83);
  prot.movMemReg(PD_ADDR, R32_32.eax as any);
  prot.xorRR(R32_32.eax as any, R32_32.eax as any);
  prot.movMemReg(PD_ADDR+4, R32_32.eax as any);
  prot.movRI(R32_32.eax as any, 0x200083);
  prot.movMemReg(PD_ADDR+8, R32_32.eax as any);
  prot.xorRR(R32_32.eax as any, R32_32.eax as any);
  prot.movMemReg(PD_ADDR+12, R32_32.eax as any);
  for(let i=2;i<8;i++){
    const phys = i * 0x200000 + 0x83;
    prot.movRI(R32_32.eax as any, phys);
    prot.movMemReg(PD_ADDR + i*8, R32_32.eax as any);
    prot.xorRR(R32_32.eax as any, R32_32.eax as any);
    prot.movMemReg(PD_ADDR + i*8 + 4, R32_32.eax as any);
  }
  prot.movEaxCr4();
  prot.orRI(R32_32.eax as any, 1 << 5);
  prot.movCr4Eax();
  prot.movRI(R32_32.eax as any, PML4_ADDR);
  prot.movCr3Eax();
  prot.movRI(R32_32.ecx as any, 0xC0000080);
  prot.rdmsr();
  prot.orRI(R32_32.eax as any, 1 << 8);
  prot.wrmsr();
  prot.movEaxCr0();
  prot.orRI(R32_32.eax as any, (1 << 31) | 1);
  prot.movCr0Eax();
  prot.farJmp(0x18, LONG_ORG);

  prot.label("msg_prot").asciz(STAGE2_BANNER);

  const protBytes = prot.finish();
  if (protBytes.length > 0x800) throw new Error(`prot stage2 too large: ${protBytes.length}`);
  const protPadded = new Uint8Array(0x800);
  protPadded.set(protBytes, 0);

  // --- Long mode at 0x8E00 ---
  const long = new Asm64({ org: LONG_ORG });
  long.label("long_entry");
  long.db(0x66, 0xB8, 0x20, 0x00); // mov ax,0x20
  long.db(0x8E, 0xD8);
  long.db(0x8E, 0xC0);
  long.db(0x8E, 0xD0);
  long.movRI64(R64.rsp, 0x9FC00n);
  long.movRL32(R64.rsi, "msg_kmain");
  long.movRI32(R64.rdx, 0x03F8);
  long.label("print_long");
  long.db(0xAC);
  long.db(0x84, 0xC0);
  long.jz("after_print_long");
  long.db(0xEE);
  long.jmp("print_long");
  long.label("after_print_long");
  long.label("halt_long");
  long.hlt();
  long.jmp("halt_long");
  long.label("msg_kmain").asciz(KMAIN_BANNER);
  long.label("msg_stage2_long").asciz(STAGE2_BANNER);

  const longBytes = long.finish();
  if (longBytes.length > 0x800) throw new Error(`long stage2 too large ${longBytes.length}`);
  const longPadded = new Uint8Array(0x800);
  longPadded.set(longBytes, 0);

  // --- Final image ---
  const total = new Uint8Array(STAGE2_SIZE);
  total.set(realPadded, 0);
  total.set(protPadded, PROT_OFFSET);
  total.set(longPadded, LONG_OFFSET);
  total.set(gdtBytes, GDT_OFFSET);
  // gdt pointer not needed separate; real's gdt_ptr already points to GDT_PHYS
  return total;
}

export function buildBootImage(): Uint8Array {
  return buildStage2();
}
