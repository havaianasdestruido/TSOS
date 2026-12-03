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

// ---------------------------------------------------------------------------
// BootInfo (spec/03): the stable ABI between the loader and the kernel.
// ---------------------------------------------------------------------------

/** Linear framebuffer description; `addr` is 0 when there is none. */
export interface Framebuffer {
  addr: bigint;
  width: number;
  height: number;
  pitch: number;
  bpp: number;
}

/** What every boot path hands to `kmain(info: Ptr<BootInfo>)`. */
export interface BootInfo {
  /** BOOTINFO_MAGIC. */
  magic: bigint;
  /** Physical address of `memmapCount` MemMapEntry records. */
  memmapPtr: bigint;
  memmapCount: bigint;
  fb: Framebuffer;
  /** Physical address of the ACPI RSDP, or 0. */
  rsdp: bigint;
  initrdBase: bigint;
  initrdSize: bigint;
  /** Physical address of a NUL-terminated command line (empty = ""). */
  cmdlinePtr: bigint;
  /** BIOS drive number the loader booted from (0x80 = first hard disk). */
  bootDrive: bigint;
}

/** The ASCII bytes "TSOSBOOT", read as a little-endian u64. */
export const BOOTINFO_MAGIC = 0x544f4f42534f5354n;

/** Size of the struct in bytes. */
export const BOOTINFO_SIZE = 0x58;
/** Offsets of the fields. */
export const BOOTINFO_MAGIC_OFF = 0x00;
export const BOOTINFO_MEMMAP_PTR_OFF = 0x08;
export const BOOTINFO_MEMMAP_COUNT_OFF = 0x10;
export const BOOTINFO_FB_ADDR_OFF = 0x18;
export const BOOTINFO_FB_WIDTH_OFF = 0x20;
export const BOOTINFO_FB_HEIGHT_OFF = 0x24;
export const BOOTINFO_FB_PITCH_OFF = 0x28;
export const BOOTINFO_FB_BPP_OFF = 0x2c;
export const BOOTINFO_RSDP_OFF = 0x30;
export const BOOTINFO_INITRD_BASE_OFF = 0x38;
export const BOOTINFO_INITRD_SIZE_OFF = 0x40;
export const BOOTINFO_CMDLINE_PTR_OFF = 0x48;
export const BOOTINFO_BOOT_DRIVE_OFF = 0x50;

const U64_FIELDS = [
  BOOTINFO_MAGIC_OFF, BOOTINFO_MEMMAP_PTR_OFF, BOOTINFO_MEMMAP_COUNT_OFF, BOOTINFO_FB_ADDR_OFF,
  BOOTINFO_RSDP_OFF, BOOTINFO_INITRD_BASE_OFF, BOOTINFO_INITRD_SIZE_OFF, BOOTINFO_CMDLINE_PTR_OFF,
  BOOTINFO_BOOT_DRIVE_OFF,
] as const;
const U32_FIELDS = [BOOTINFO_FB_WIDTH_OFF, BOOTINFO_FB_HEIGHT_OFF, BOOTINFO_FB_PITCH_OFF, BOOTINFO_FB_BPP_OFF] as const;

/** Serialize a BootInfo into its 88-byte little-endian layout. */
export function encodeBootInfo(info: BootInfo): Uint8Array {
  const out = new Uint8Array(BOOTINFO_SIZE);
  const view = new DataView(out.buffer);
  const u64 = [
    info.magic, info.memmapPtr, info.memmapCount, info.fb.addr,
    info.rsdp, info.initrdBase, info.initrdSize, info.cmdlinePtr, info.bootDrive,
  ];
  U64_FIELDS.forEach((off, i) => {
    const v = u64[i];
    if (v < 0n || v > 0xffff_ffff_ffff_ffffn) throw new Error(`BootInfo field at 0x${off.toString(16)} does not fit u64: ${v}`);
    view.setBigUint64(off, v, true);
  });
  const u32 = [info.fb.width, info.fb.height, info.fb.pitch, info.fb.bpp];
  U32_FIELDS.forEach((off, i) => {
    const v = u32[i];
    if (!Number.isInteger(v) || v < 0 || v > 0xffff_ffff) throw new Error(`BootInfo field at 0x${off.toString(16)} does not fit u32: ${v}`);
    view.setUint32(off, v, true);
  });
  return out;
}

/** Parse a BootInfo out of `bytes` at offset `at`. */
export function decodeBootInfo(bytes: Uint8Array, at = 0): BootInfo {
  if (at < 0 || at + BOOTINFO_SIZE > bytes.length) throw new Error(`BootInfo needs ${BOOTINFO_SIZE} bytes at ${at}`);
  const view = new DataView(bytes.buffer, bytes.byteOffset + at, BOOTINFO_SIZE);
  const u64 = U64_FIELDS.map((off) => view.getBigUint64(off, true));
  const u32 = U32_FIELDS.map((off) => view.getUint32(off, true));
  return {
    magic: u64[0],
    memmapPtr: u64[1],
    memmapCount: u64[2],
    fb: { addr: u64[3], width: u32[0], height: u32[1], pitch: u32[2], bpp: u32[3] },
    rsdp: u64[4],
    initrdBase: u64[5],
    initrdSize: u64[6],
    cmdlinePtr: u64[7],
    bootDrive: u64[8],
  };
}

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
