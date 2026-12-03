// Memory map ABI shared by the loader and the kernel (spec/03 BootInfo).
// Written in the TSK subset style (plain constants and interfaces) so the same
// file can be imported by the host-side loader generator and, later, compiled
// into the kernel by tsk-cc.

/** One INT 15h AX=E820h entry, as stored by stage 2 (20 bytes + ACPI 3.0 attributes). */
export interface MemMapEntry {
  base: bigint;
  length: bigint;
  type: number;
  attrs: number;
}

/** Size of one stored E820 entry in bytes. */
export const MEMMAP_ENTRY_SIZE = 24;
/** Offset of the fields inside a stored entry. */
export const MEMMAP_BASE_OFF = 0;
export const MEMMAP_LENGTH_OFF = 8;
export const MEMMAP_TYPE_OFF = 16;
export const MEMMAP_ATTRS_OFF = 20;

/** 'SMAP': the signature INT 15h AX=E820h returns in EAX. */
export const E820_SMAP = 0x534d4150;
/** 'PAMS': what the signature looks like when a byte-swapped BIOS returns it. */
export const E820_PAMS = 0x50414d53;

/** E820 region types. */
export const E820_USABLE = 1;
export const E820_RESERVED = 2;
export const E820_ACPI_RECLAIMABLE = 3;
export const E820_ACPI_NVS = 4;
export const E820_BAD = 5;
/** Bit 0 of the attributes: the entry is valid (ACPI 3.0). */
export const E820_ATTR_VALID = 1;
/** Bit 1 of the attributes: the region is non-volatile. */
export const E820_ATTR_NONVOLATILE = 2;
