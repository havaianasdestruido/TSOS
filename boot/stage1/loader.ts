// Stage 1 boot sector (spec/03): loads Stage 2 from LBA 1 to 0x0000:0x8000
// using INT 13h AH=42h (extended read), prints TSOS:stage1 on COM1, and jumps.
import { Asm16, R16, R8, SREG } from "../../tools/asm/real16.ts";

export const STAGE1_MARKER = "TSOS:stage1\r\n";
export const STAGE2_LOAD_ADDR = 0x8000;

export function buildStage1Loader(stage2Sectors = 16): Uint8Array {
  const a = new Asm16({ org: 0x7c00 });

  a.cli();
  a.xorRR(R16.ax, R16.ax);
  a.movSR(SREG.ds, R16.ax);
  a.movSR(SREG.es, R16.ax);
  a.movSR(SREG.ss, R16.ax);
  a.movRI(R16.sp, 0x7c00);
  a.sti();
  a.cld();

  // Save boot drive (DL)
  a.pushR(R16.dx);

  // Print Stage 1 marker on COM1 + INT 10h
  a.movRL(R16.si, "msg_s1");
  a.call("print");

  // Restore boot drive into DL for INT 13h
  a.popR(R16.dx);
  a.pushR(R16.dx);

  // INT 13h AH=42h: Extended Read Sectors From Drive
  a.movR8I(R8.ah, 0x42);
  a.movRL(R16.si, "dap");
  a.int(0x13);
  a.jc("disk_err");

  // Restore DL (boot drive) and jump to Stage 2 at 0x0000:0x8000
  a.popR(R16.dx);
  a.jmpFar(0x0000, STAGE2_LOAD_ADDR);

  a.label("disk_err");
  a.movRL(R16.si, "msg_err");
  a.call("print");
  a.label("halt");
  a.cli();
  a.hlt();
  a.jmp("halt");

  // Subroutine: print NUL-terminated string at DS:SI to COM1 and INT 10h
  a.label("print");
  a.movRI(R16.bx, 0x0007);
  a.movRI(R16.dx, 0x03f8);
  a.label("print_loop");
  a.lodsb();
  a.orR8R8(R8.al, R8.al);
  a.jz("print_done");
  a.outDxAl();
  a.movR8I(R8.ah, 0x0e);
  a.int(0x10);
  a.jmp("print_loop");
  a.label("print_done");
  a.ret();

  // Disk Address Packet (16 bytes)
  a.align(4);
  a.label("dap");
  a.db(0x10, 0x00);                    // size = 16, reserved = 0
  a.dw(stage2Sectors);                 // number of sectors to transfer
  a.dw(STAGE2_LOAD_ADDR, 0x0000);      // offset, segment (0x0000:0x8000)
  a.dq(1n);                            // starting LBA = 1

  a.label("msg_s1").asciz(STAGE1_MARKER);
  a.label("msg_err").asciz("ERR:disk\r\n");

  a.padTo(510).db(0x55, 0xaa);
  return a.finish();
}
