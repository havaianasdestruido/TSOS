// Low-memory layout shared by stage 1, stage 2, the image builder and the
// tests (spec/03 "Legacy BIOS path"). Everything here is a physical address
// in the first megabyte unless noted; the loader identity-maps it later.
//
//   0x0000_0500  scratch byte for the A20 test (0x0500 <-> 0xFFFF:0x0510)
//   0x0000_1000  PML4   (step 06)          0x0000_2000  PDPT (step 06)
//   0x0000_3000  PD     (step 06)          0x0000_5000  BootInfo (step 06)
//   0x0000_6000 - 0x0000_8FFF  stage 2 stack (grows down from STACK_TOP)
//   0x0000_7C00  stage 1 (loaded by the BIOS)
//   0x0000_7E00  stage 2 (loaded by stage 1, up to 32 KiB; holds the loader GDT)
//   0x0001_0000  E820 memory map (MEMMAP_MAX_ENTRIES * 24 bytes)
//   0x0002_0000  kernel read buffer (real mode), 64 KiB
//   0x0010_0000  kernel (flat binary until the linker arrives in step 09)

/** Disk sector size in bytes. */
export const SECTOR_SIZE = 512;

/** Stage 1 is one sector: the boot sector. */
export const STAGE1_LOAD_ADDR = 0x7c00;
/** Stage 2 is loaded right behind the boot sector. */
export const STAGE2_LOAD_ADDR = 0x7e00;
/** First sector of stage 2 on disk (sector 0 is the boot sector). */
export const STAGE2_LBA = 1;
/** Stage 2 may use up to 64 sectors = 32 KiB (spec/03). */
export const STAGE2_MAX_SECTORS = 64;
/** The kernel starts after the whole stage 2 region, whatever its size. */
export const KERNEL_LBA = STAGE2_LBA + STAGE2_MAX_SECTORS;

/** Top of the stage 2 stack (it grows down into free conventional memory). */
export const STACK_TOP = 0x9000;

export const PML4_ADDR = 0x1000;
export const PDPT_ADDR = 0x2000;
export const PD_ADDR = 0x3000;
export const BOOTINFO_ADDR = 0x5000;

/** E820 memory map collected by stage 2 (spec/03 BootInfo.memmapPtr). */
export const MEMMAP_ADDR = 0x10000;
/** Real-mode segment of the map: ES = MEMMAP_SEG, DI = 0 addresses MEMMAP_ADDR. */
export const MEMMAP_SEG = MEMMAP_ADDR >>> 4;
export const MEMMAP_MAX_ENTRIES = 256;

/** The kernel is a flat binary loaded at 1 MiB until the ELF loader exists. */
export const KERNEL_LOAD_ADDR = 0x100000;
/** Real-mode buffer stage 2 reads the kernel into (it copies it to 1 MiB later). */
export const KERNEL_BUFFER_ADDR = 0x20000;
/** Largest kernel payload stage 2 can read (the buffer is 64 KiB). */
export const KERNEL_MAX_SECTORS = 128;

/** COM1: the serial port every boot marker is printed on (spec/03). */
export const COM1 = 0x3f8;
/** COM1 line status register: bit 5 (0x20) = transmit holding register empty. */
export const COM1_LSR = 0x3fd;
/** COM1 interrupt enable register: all interrupts disabled. */
export const COM1_IER = 0x3f9;
/** COM1 line control register: 8N1, DLAB = 0. */
export const COM1_LCR = 0x3fb;
