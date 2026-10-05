// BabyStep (spec/03): a 512-byte boot sector that prints a banner on the
// screen (INT 10h) and on COM1 (so tests can read it), then halts.
import { Asm16, R16, R8, SREG } from "../../tools/asm/real16.ts";

export const BANNER = "TSOS:stage1 Hello from TypeScript!\r\n";

export function buildHelloBootSector(): Uint8Array {
  const a = new Asm16({ org: 0x7c00 });

  a.cli();
  a.xorRR(R16.ax, R16.ax);
  a.movSR(SREG.ds, R16.ax);
  a.movSR(SREG.es, R16.ax);
  a.movSR(SREG.ss, R16.ax);
  a.movRI(R16.sp, 0x7c00);          // stack grows down below the boot sector
  a.sti();
  a.cld();

  a.movRL(R16.si, "msg");
  a.movRI(R16.bx, 0x0007);          // BH = page 0, BL = light grey
  a.movRI(R16.dx, 0x03f8);          // COM1 data port
  a.label("print");
  a.lodsb();
  a.orR8R8(R8.al, R8.al);
  a.jz("halt");
  a.outDxAl();                      // serial first: AL is still intact
  a.movR8I(R8.ah, 0x0e);            // BIOS teletype output
  a.int(0x10);
  a.jmp("print");

  a.label("halt");
  a.cli();
  a.hlt();
  a.jmp("halt");

  a.label("msg").asciz(BANNER);
  return finishBootSector(a);
}

/** Pad to 510 bytes and append the 0x55AA boot signature. */
function finishBootSector(a: Asm16): Uint8Array {
  a.padTo(510).db(0x55, 0xaa);
  return a.finish();
}
