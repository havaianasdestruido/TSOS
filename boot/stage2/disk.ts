// Disk I/O helper for Stage2 (optional, stage2 may load kernel from disk)
// Reuses INT 13h AH=42h DAP logic

import { Asm16, R16 } from "../../tools/asm/real16.ts";

export const DAP_SIZE = 16;

export interface DapOpts {
  lba: number | bigint; // 64-bit LBA
  sectors: number; // count
  loadAddr: number; // offset
  loadSeg: number; // segment
}

/**
 * Emit code that performs INT 13h AH=42h read using DAP at label `dapLabel`
 * Assumes DS=0, DL=bootDrive already saved, SI points to DAP.
 * On error, jumps to `errorLabel`.
 */
export function emitDiskRead(a: Asm16, dapLabel: string, errorLabel: string): void {
  a.movRL(R16.si, dapLabel);
  // dl already has boot drive? But we load from [0x0500] just in case
  a.movReg8Mem(2 as any, 0x0500); // mov dl, [0x0500]
  a.movR8I(4 as any, 0x42); // ah=0x42
  a.int(0x13);
  a.jc(errorLabel);
}

/** Build DAP bytes (16) for given opts */
export function buildDap(opts: DapOpts): Uint8Array {
  const out = new Uint8Array(16);
  out[0] = 0x10; out[1]=0x00;
  out[2] = opts.sectors & 0xff; out[3] = (opts.sectors>>8)&0xff;
  out[4] = opts.loadAddr & 0xff; out[5] = (opts.loadAddr>>8)&0xff;
  out[6] = opts.loadSeg & 0xff; out[7] = (opts.loadSeg>>8)&0xff;
  const lba = typeof opts.lba === 'bigint' ? opts.lba : BigInt(opts.lba);
  for(let i=0;i<8;i++) out[8+i] = Number((lba>>BigInt(i*8)) & 0xFFn);
  return out;
}

export function emitDap(a: Asm16, label: string, opts: DapOpts): void {
  a.label(label);
  const d = buildDap(opts);
  a.db(...d);
}
