// INT 13h AH=42h disk address packet, shared by stage 1 and stage 2.
import type { AsmBase } from "../tools/asm/core.ts";

/** Size of a disk address packet. */
export const DAP_SIZE = 0x10;
/** Offsets of the fields inside the packet. */
export const DAP_SECTORS_OFF = 2;
export const DAP_OFFSET_OFF = 4;
export const DAP_SEGMENT_OFF = 6;
export const DAP_LBA_OFF = 8;

/**
 * Emit a disk address packet at `label`: read `sectors` sectors starting at
 * `lba` to the physical address `addr` (encoded as segment:offset).
 */
export function emitDap(a: AsmBase, label: string, sectors: number, addr: number, lba: number): void {
  if (!Number.isInteger(sectors) || sectors < 1 || sectors > 0x7f) {
    throw new Error(`disk address packet: bad sector count ${sectors}`);
  }
  if (!Number.isInteger(addr) || addr < 0 || addr > 0xfffff) {
    throw new Error(`disk address packet: bad buffer address ${addr}`);
  }
  a.label(label)
    .db(DAP_SIZE, 0)
    .dw(sectors)
    .dw(addr & 0x0f)
    .dw(addr >>> 4)
    .dq(BigInt(lba));
}
