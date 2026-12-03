// Stage 1: 512-byte boot sector (spec/03 step 04)
// BIOS loads at 0x7C00, DL=boot drive.
// Loads stage2 via INT 13h AH=42h (LBA) then jumps to it.

import { Asm16, R16, SREG } from "../../tools/asm/real16.ts";

export const STAGE1_LOAD_ADDRESS = 0x7C00;
export const STAGE2_LOAD_ADDRESS = 0x7E00; // 512 bytes after MBR
export const STAGE1_BANNER = "TSOS:stage1\r\n";

export function buildStage1(opts: {
  stage2Sectors?: number; // number of sectors to load
  stage2Lba?: number; // starting LBA (default 1)
  banner?: string;
} = {}): Uint8Array {
  const stage2Sectors = opts.stage2Sectors ?? 32; // 16 KiB default
  const stage2Lba = opts.stage2Lba ?? 1;
  const banner = opts.banner ?? STAGE1_BANNER;

  const a = new Asm16({ org: STAGE1_LOAD_ADDRESS });

  // --- boot header ---
  a.cli();
  a.xorRR(R16.ax, R16.ax);
  a.movSR(SREG.ds, R16.ax);
  a.movSR(SREG.es, R16.ax);
  a.movSR(SREG.ss, R16.ax);
  a.movRI(R16.sp, 0x7C00);
  a.sti();
  a.cld();

  // save boot drive
  // we need a byte location [bootDrive] at 0x7C00 + offset where code knows address.
  // We'll emit mov [bootDrive], dl via direct mem op - but we need address; we'll use label fixup workaround:
  // We'll place bootDrive byte at end before DAP and use self-modifying immediate? Simpler: store dl to fixed addr 0x7A00? But we can't know.
  // Alternative: push dx, use DL from stack later.
  // For simplicity, push dx right after start and later pop.
  // But we have direct method movMem8Reg(addr, R8.dl) where addr is known absolute (org + label offset unknown at emit time?). We need fixup for that.
  // Our Asm16 now requires numeric addr, not label. We could allocate bootDrive at known fixed low memory 0x0500 (BDA area free).
  // Use 0x0500 as bootDrive storage.
  const BOOT_DRIVE_ADDR = 0x0500;
  a.movMem8Reg(BOOT_DRIVE_ADDR, 2 as any); // dl = 2 (bl? Actually R8.dl is 2) - need cast
  // The above op is 88 16 00 05 ? let's verify: we already implemented movMem8Reg(addr, reg) => 88 16 addr. That encodes correctly.

  // Print banner to serial COM1 0x3F8 to satisfy test harness
  // Copy hello.ts logic
  a.movRL(R16.si, "msg");
  a.movRI(R16.bx, 0x0007);
  a.movRI(R16.dx, 0x03F8);
  a.label("print1");
  a.lodsb();
  a.orR8R8(0 as any, 0 as any); // or al,al => need encoding 08 C0 . Our orR8R8(al,al) should be al=0 bl? Actually al is 0.
  a.jz("after_print1");
  a.outDxAl();
  a.movR8I(4 as any, 0x0E); // ah=0x0E
  a.int(0x10);
  a.jmp("print1");
  a.label("after_print1");

  // --- Prepare DAP for INT13 AH=42h ---
  // DAP at label "dap": 16 bytes
  // We will fill count, offset, segment, LBA low/high
  // Use mov instructions to fill DAP fields via direct memory writes.
  // Simplify: we pre-build DAP with correct values, then just load DS:SI = DAP and int
  // But stage2Sectors is known at build time, we can embed it in DAP.

  // Build DAP handling after code: we will place DAP after jump logic and patch LBA? Actually we can hardcode.
  // Instead emit code to load DAP pointer and call BIOS.

  // Load DAP address into SI
  a.movRL(R16.si, "dap");
  // BIOS read: ah=0x42, dl = bootDrive, int 0x13
  a.movReg8Mem(2 as any, BOOT_DRIVE_ADDR); // mov dl, [0x0500] => mov dl, [abs] 8A 16 00 05
  a.movR8I(4 as any, 0x42); // mov ah,0x42
  a.int(0x13);
  a.jc("disk_error");

  // Success: far jump to stage2 at 0x0000:0x7E00
  // Far jump encoding EA 00 7E 00 00
  a.jmpFar(STAGE2_LOAD_ADDRESS, 0x0000);

  // error path: print '!' and halt
  a.label("disk_error");
  a.movRI(R16.dx, 0x03F8);
  a.movR8I(0 as any, 0x45); // 'E'
  a.outDxAl(); // use al already? But need mov al,0x45 -> we have only movR8I al
  // Actually movR8I al, 'E'
  a.movR8I(0 as any, 0x21); // '!'
  a.outDxAl();
  // halt loop
  a.label("halt");
  a.cli();
  a.hlt();
  a.jmp("halt");

  // --- data ---
  a.label("msg").asciz(banner);
  // DAP: 16 bytes
  a.label("dap");
  a.db(0x10, 0x00); // size 16, reserved 0
  a.dw(stage2Sectors); // number of sectors
  a.dw(STAGE2_LOAD_ADDRESS); // offset
  a.dw(0x0000); // segment
  a.dd(stage2Lba); // LBA low 32
  a.dd(0); // LBA high 32

  a.label("bootDrive_unused"); // placeholder for compatibility
  a.db(0);

  return finishBootSector(a);
}

/** Pad to 510 and append boot signature */
function finishBootSector(a: Asm16): Uint8Array {
  a.padTo(510).db(0x55, 0xAA);
  return a.finish();
}

// Backwards compat alias for older tests expecting buildHelloBootSector? Provide similar builder that just prints and halts without loading.
export function buildHelloBootSector(): Uint8Array {
  return buildStage1({ stage2Sectors: 1, banner: "TSOS:stage1 Hello from TypeScript!\r\n" });
}
