// Stage 1 (spec/03): the 512-byte boot sector. The BIOS loads it at 0x7C00
// with DL = boot drive. It prints its marker on COM1 (what the tests read) and
// on the screen (INT 10h), reads stage 2 from the next sectors with the INT 13h
// extended read (AH=42h, LBA), and far-jumps to it.
import { Asm16, R16, R8, SREG, M16 } from "../../tools/asm/real16.ts";
import { COM1, COM1_LSR, SECTOR_SIZE, STAGE1_LOAD_ADDR, STAGE2_LBA, STAGE2_LOAD_ADDR, STAGE2_MAX_SECTORS } from "../layout.ts";
import { emitDap } from "../dap.ts";
import { MARKER_STAGE1, line } from "../markers.ts";

export const STAGE1_DISK_ERROR = "TSOS:stage1 disk error";

export interface Stage1Image {
  /** The 512-byte boot sector. */
  bytes: Uint8Array;
  /** Label -> absolute address. */
  symbols: ReadonlyMap<string, number>;
}

/**
 * Build the boot sector that loads `stage2Sectors` sectors of stage 2 from
 * STAGE2_LBA to STAGE2_LOAD_ADDR.
 */
export function buildStage1(stage2Sectors: number): Stage1Image {
  if (!Number.isInteger(stage2Sectors) || stage2Sectors < 1 || stage2Sectors > STAGE2_MAX_SECTORS) {
    throw new Error(`stage 2 must be 1..${STAGE2_MAX_SECTORS} sectors, got ${stage2Sectors}`);
  }
  const a = new Asm16({ org: STAGE1_LOAD_ADDR });

  a.cli();
  a.xorRR(R16.ax, R16.ax);
  a.movSR(SREG.ds, R16.ax);
  a.movSR(SREG.es, R16.ax);
  a.movSR(SREG.ss, R16.ax);
  a.movRI(R16.sp, STAGE1_LOAD_ADDR);     // stack grows down below the boot sector
  a.sti();
  a.cld();
  a.movMR8(M16.abs("boot_drive"), R8.dl); // the BIOS passes the boot drive in DL

  a.movRL(R16.si, "msg");
  a.call("print");

  // INT 13h AH=42h: extended read using a disk address packet at DS:SI.
  a.movRL(R16.si, "dap");
  a.movR8I(R8.ah, 0x42);
  a.movRM8(R8.dl, M16.abs("boot_drive"));
  a.int(0x13);
  a.jc("disk_error");
  a.jmpFarAddr(0x0000, STAGE2_LOAD_ADDR);

  a.label("disk_error");
  a.movRL(R16.si, "msg_error");
  a.call("print");
  a.label("halt");
  a.cli();
  a.hlt();
  a.jmp("halt");

  // print: DS:SI -> NUL-terminated string, on COM1 and via INT 10h teletype.
  // Clobbers SI, BX.
  a.label("print");
  a.label("print_loop");
  a.movRI(R16.dx, COM1_LSR);
  a.lodsb();
  a.orR8R8(R8.al, R8.al);
  a.jz("print_done");
  a.movR8R8(R8.ah, R8.al);               // keep the character while polling
  a.label("print_wait");
  a.inAlDx();                            // line status
  a.testR8I(R8.al, 0x20);                // transmit holding register empty?
  a.jz("print_wait");
  a.movR8R8(R8.al, R8.ah);
  a.movRI(R16.dx, COM1);                 // COM1 is above port 0xFF: use DX
  a.outDxAl();
  a.movR8I(R8.ah, 0x0e);                 // BIOS teletype output
  a.movRI(R16.bx, 0x0007);               // page 0, light grey
  a.int(0x10);
  a.jmp("print_loop");
  a.label("print_done");
  a.ret();

  a.label("msg").asciz(line(MARKER_STAGE1));
  a.label("msg_error").asciz(line(STAGE1_DISK_ERROR));
  a.label("boot_drive").db(0);
  emitDap(a, "dap", stage2Sectors, STAGE2_LOAD_ADDR, STAGE2_LBA);

  a.padTo(SECTOR_SIZE - 2).db(0x55, 0xaa);
  return { bytes: a.finish(), symbols: a.symbols() };
}
