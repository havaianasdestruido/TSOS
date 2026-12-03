// TSOS stage 1, loader variant (spec/03, step 04): a 512-byte boot sector
// that prints the stage-1 marker on COM1 (+ INT 10h teletype), loads stage 2
// with the INT 13h AH=42h extended-read (LBA) interface, and far-jumps to it
// at 0x7E00:0000 with DL = boot drive.
//
// Disk layout this sector assumes:
//   sector 0    : this boot sector
//   sector 1..  : stage 2 (contiguous, `sectors` sectors long)
import { Asm16, R16, R8, SREG } from "../../tools/asm/real16.ts";

export const STAGE1_MARKER = "TSOS:stage1";
export const STAGE1_READ_FAIL = "TSOS:stage1 read fail";
export const COM1 = 0x3f8;

/** Stage 2 is loaded at linear 0x7E00, i.e. the real-mode pointer 0x07E0:0000
 *  (the DAP segment field is a real-mode segment, multiplied by 16). */
export const STAGE2_LOAD_SEG = 0x07e0;
export const STAGE2_LOAD_OFF = 0x0000;
export const STAGE2_FIRST_LBA = 1;
export const MAX_STAGE2_SECTORS = 64;

export function stage2SectorCount(stage2: Uint8Array): number {
  if (stage2.length === 0) throw new Error("stage 2 is empty");
  if (stage2.length > MAX_STAGE2_SECTORS * 512) {
    throw new Error(`stage 2 is ${stage2.length} B, exceeds ${MAX_STAGE2_SECTORS * 512} B`);
  }
  return Math.ceil(stage2.length / 512);
}

/** Absolute addresses of the loader's data section (layout is deterministic). */
interface DataOffsets { org: number; drv: number; msgOk: number; msgFail: number; dap: number }

/**
 * Emit the loader into `a` (two-pass: pass 1 measures with placeholder
 * offsets, pass 2 re-emits with the real data addresses; instruction lengths
 * do not depend on the offsets, so both passes agree).
 */
function emit(a: Asm16, sectors: number, o: DataOffsets | null): void {
  const drv = o ? o.drv : 0x7c00; // placeholder; only used for raw stores
  const msgOk = o ? o.msgOk : 0;
  const msgFail = o ? o.msgFail : 0;
  const dap = o ? o.dap : 0;
  void msgOk; void msgFail; void dap; // label-based operands resolve via fixups

  a.cli();
  a.xorRR(R16.ax, R16.ax);
  a.movSR(SREG.ds, R16.ax);
  a.movSR(SREG.es, R16.ax);
  a.movSR(SREG.ss, R16.ax);
  a.movRI(R16.sp, 0x7c00);          // stack grows down, below the boot sector
  a.cld();
  a.stoM8Raw(drv, R8.dl);           // remember the BIOS boot drive

  // --- print the stage-1 marker: serial first (tests read COM1) ---
  a.movRI(R16.dx, COM1);
  a.movRL(R16.si, "msg_ok");
  a.call("print_si");
  // --- ...then INT 10h teletype (spec/03: serial + screen) ---
  a.movRL(R16.si, "msg_ok");
  a.label("tt_loop");
  a.lodsb();
  a.orR8R8(R8.al, R8.al);
  a.jz("tt_done");
  a.movR8I(R8.ah, 0x0e);
  a.int(0x10);
  a.jmp("tt_loop");
  a.label("tt_done");

  // --- INT 13h AH=42h: read stage 2 (LBA 1..sectors) into 0x7E00:0000 ---
  a.movR8MRaw(drv, R8.dl);          // DL = boot drive (INT 10h may clobber)
  a.movRL(R16.si, "dap");           // DS:SI -> disk address packet
  a.movR8I(R8.ah, 0x42);
  a.int(0x13);
  a.jc("load_fail");

  // --- success: far jump to stage 2 with DL = boot drive ---
  a.movR8MRaw(drv, R8.dl);
  a.jmpFarImm(0x07e0, 0x0000);

  // --- failure path: report over serial and halt ---
  a.label("load_fail");
  a.movRI(R16.dx, COM1);
  a.movRL(R16.si, "msg_fail");
  a.call("print_si");
  a.label("fail_halt");
  a.cli();
  a.hlt();
  a.jmp("fail_halt");

  // --- print_si: print the NUL-terminated string at DS:SI over COM1 ---
  // Clobbers AX and advances SI; DX must be the port.
  a.label("print_si");
  a.lodsb();
  a.orR8R8(R8.al, R8.al);
  a.jz("print_si_ret");
  a.outDxAl();
  a.jmp("print_si");
  a.label("print_si_ret");
  a.ret();

  // --- data section ---
  a.label("drv").db(0);
  a.label("msg_ok").asciz(`${STAGE1_MARKER}\r\n`);
  a.label("msg_fail").asciz(`${STAGE1_READ_FAIL}\r\n`);
  // Disk Address Packet (INT 13h AH=42h):
  //   u8 size=16, u8 reserved, u16 sectors, u16 offset, u16 segment,
  //   u64 startLBA.
  a.label("dap");
  a.db(16, 0);
  a.dw(sectors);
  a.dw(STAGE2_LOAD_OFF);             // offset within the segment
  a.dw(STAGE2_LOAD_SEG);
  a.dd(STAGE2_FIRST_LBA, 0, 0);     // start LBA = 1
}

/**
 * Build the 512-byte loader boot sector for the given stage-2 image.
 */
export function buildLoaderBootSector(stage2: Uint8Array): Uint8Array {
  const sectors = stage2SectorCount(stage2);

  // Pass 1: measure data-section offsets (placeholder addresses don't change
  // instruction lengths — raw stores are always disp16).
  const probe = new Asm16({ org: 0x7c00 });
  emit(probe, sectors, null);
  const org = 0x7c00;
  const offsets: DataOffsets = {
    org,
    drv: org + probe.labelOffset("drv"),
    msgOk: org + probe.labelOffset("msg_ok"),
    msgFail: org + probe.labelOffset("msg_fail"),
    dap: org + probe.labelOffset("dap"),
  };

  // Pass 2: emit with real addresses, pad, sign.
  const a = new Asm16({ org });
  emit(a, sectors, offsets);
  a.padTo(510).db(0x55, 0xaa);
  return a.finish();
}