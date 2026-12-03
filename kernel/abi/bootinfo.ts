// TSOS BootInfo — the stable ABI between the boot loaders and the kernel
// (spec/03-boot.md §BootInfo).
//
// Every boot path (BIOS legacy and, later, UEFI/Limine) writes this struct at
// the fixed physical address BOOTINFO_ADDR before calling kmain; the kernel
// reads it back from there. All fields are little-endian, u64 unless noted.
//
// Fields the loader cannot fill yet stay zero: fb* until the framebuffer
// probe lands, rsdp until ACPI discovery, initrd*/cmdline* until the module
// loader. The struct is u64-aligned end to end so the kernel can read any
// field with a single aligned access.

/** Fixed linear address of the BootInfo struct (identity-mapped from boot).
 *  Sits between the step-06 page tables (0x3000–0x5FFF) and stage 2 (0x7E00);
 *  the dead boot sector (0x7C00–0x7DFF) is above it. */
export const BOOTINFO_ADDR = 0x7000;

/** Magic written last, once every other field is valid: ASCII "TSOSBI" in
 *  bytes 0..5, zero-padded to u64 (little-endian value 0x00004942534F5354). */
export const BOOTINFO_MAGIC = 0x00004942534f5354;

/** Byte offset of each field within the struct (spec/03 order). */
export const BOOTINFO_FIELDS = {
  /** u64 — magic, written last. */
  magic: 0,
  /** u64 — physical address of the E820 descriptor array (24 B per entry). */
  memmapPtr: 8,
  /** u64 — number of valid E820 descriptors. */
  memmapCount: 16,
  /** u64 — framebuffer physical address (0 until the FB probe lands). */
  fbAddr: 24,
  /** u32 — framebuffer width in pixels. */
  fbW: 32,
  /** u32 — framebuffer height in pixels. */
  fbH: 36,
  /** u32 — framebuffer row pitch in bytes. */
  fbPitch: 40,
  /** u32 — framebuffer bits per pixel. */
  fbBpp: 44,
  /** u64 — ACPI RSDP physical address (0 until discovered). */
  rsdp: 48,
  /** u64 — initrd base address (0 when no initrd). */
  initrdBase: 56,
  /** u64 — initrd size in bytes. */
  initrdSize: 64,
  /** u64 — NUL-terminated kernel command line (0 when absent). */
  cmdlinePtr: 72,
  /** u8 — INT 13h drive number the system booted from. */
  bootDrive: 80,
} as const;

/** Total struct size in bytes: the bootDrive byte plus padding, rounded up
 *  to an 8-byte boundary so the struct never straddles a cache line pair. */
export const BOOTINFO_SIZE = 88;