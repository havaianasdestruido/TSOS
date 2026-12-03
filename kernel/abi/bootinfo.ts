// BootInfo stable ABI between loader and kernel (spec/03 BootInfo)
// Defined once and imported by loader and kernel.

export const BOOT_MAGIC = 0x54534f53_424f4f4en; // "TSOSBOOT" ascii? Use numeric.

export interface MemMapEntry {
  base: bigint;   // u64
  length: bigint; // u64
  type: number;   // u32: 1=usable, 2=reserved, etc per E820
  acpi: number;   // u32 extended attributes
}

export interface FramebufferInfo {
  addr: bigint; // phys address of linear FB
  width: number;
  height: number;
  pitch: number;
  bpp: number; // bits per pixel
}

export interface BootInfo {
  magic: bigint;            // u64 - BOOT_MAGIC
  memmapPtr: bigint;        // Ptr<MemMapEntry> physical address
  memmapCount: number;      // usize
  framebuffer: FramebufferInfo;
  rsdp: bigint;             // physical address of RSDP (ACPI)
  initrdBase: bigint;
  initrdSize: bigint;
  cmdlinePtr: bigint;
  bootDrive: number;        // u8 drive number (0x80 etc)
  // padding to 64 bytes?
}

// Size and offsets (for serialization)
// magic 8, memmapPtr 8, memmapCount 8, fb addr 8+ w4 h4 pitch4 bpp4 = 24, rsdp 8, initrdBase 8, initrdSize 8, cmdline 8, bootDrive 1 + pad 7 => total 64? Let's compute
export const BOOTINFO_SIZE = 80;

export function createBootInfo(memmapPtr=0n, memmapCount=0, bootDrive=0x80): BootInfo {
  return {
    magic: BOOT_MAGIC,
    memmapPtr: BigInt(memmapPtr),
    memmapCount,
    framebuffer: { addr: 0n, width: 0, height: 0, pitch: 0, bpp: 0 },
    rsdp: 0n,
    initrdBase: 0n,
    initrdSize: 0n,
    cmdlinePtr: 0n,
    bootDrive,
  };
}

export function serializeBootInfo(info: BootInfo): Uint8Array {
  const out = new Uint8Array(BOOTINFO_SIZE);
  const dv = new DataView(out.buffer);
  let off = 0;
  dv.setBigUint64(off, info.magic, true); off+=8;
  dv.setBigUint64(off, info.memmapPtr, true); off+=8;
  dv.setBigUint64(off, BigInt(info.memmapCount), true); off+=8;
  dv.setBigUint64(off, info.framebuffer.addr, true); off+=8;
  dv.setUint32(off, info.framebuffer.width, true); off+=4;
  dv.setUint32(off, info.framebuffer.height, true); off+=4;
  dv.setUint32(off, info.framebuffer.pitch, true); off+=4;
  dv.setUint32(off, info.framebuffer.bpp, true); off+=4;
  dv.setBigUint64(off, info.rsdp, true); off+=8;
  dv.setBigUint64(off, info.initrdBase, true); off+=8;
  dv.setBigUint64(off, info.initrdSize, true); off+=8;
  dv.setBigUint64(off, info.cmdlinePtr, true); off+=8;
  dv.setUint8(off, info.bootDrive); off+=1;
  // 7 bytes padding already zero
  return out;
}
