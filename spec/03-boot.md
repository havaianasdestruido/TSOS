# 03 — Boot

Mirrors OSDev "Boot Sequence", "BabyStep", "GDT", "Limine Bare Bones".

## Legacy BIOS path
1. **Stage 1** (512 B, `boot/stage1`): BIOS loads it at `0x7C00`, DL = boot drive.
   Sets segments/stack, prints via INT 10h + COM1 (serial is what tests read),
   loads stage 2 with INT 13h AH=42h (LBA), jumps to it. Signature `0x55AA`.
2. **Stage 2** (`boot/stage2`, up to ~32 KiB): enables A20, gets the E820 memory
   map, optionally VESA mode, loads the kernel ELF + initrd from the boot filesystem,
   builds GDT, enters protected mode, builds identity + higher-half page tables,
   enables PAE/LME/paging, far-jumps to 64-bit code, fills `BootInfo`, calls `kmain`.
3. Stage 1 and 2 are generated from TypeScript functions per CPU mode
   (`real16`, `prot32`, `long64`), so the *same assembler* serves the whole chain.

## Alternate: UEFI / Limine protocol
Later, `boot/uefi` produces a PE32+ application with our own PE writer; it fills the
same `BootInfo`. Not required for steps 1–32.

## BootInfo (stable ABI between loader and kernel)
`magic u64, memmapPtr, memmapCount, fb{addr,w,h,pitch,bpp}, rsdp, initrdBase,
initrdSize, cmdlinePtr, bootDrive`. Defined once in `kernel/abi/bootinfo.ts` and
imported by both the loader generator and the kernel.

## Verification
Every boot step prints a fixed marker over COM1 (`TSOS:stage1`, `TSOS:stage2`,
`TSOS:kmain`). Integration tests assert the marker sequence in QEMU.
