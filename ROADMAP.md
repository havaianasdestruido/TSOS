# Roadmap — one step = one commit

Status: [x] done · [ ] specified, not yet implemented. Order follows the
OSDev wiki flow (Getting Started → Bare Bones → Booting → Interrupts →
Memory → Scheduling → Syscalls → Filesystems → Drivers → Userland).

## Part A — Toolchain & boot (Required Knowledge, Getting Started, BabyStep)
- [x] step 01  repo scaffold, test runner, purity meter
- [x] step 02  x86 assembler core (real mode encoder, labels, fixups)
- [x] step 03  BabyStep: 512-byte boot sector, runs in QEMU (serial-verified)
- [x] step 04  stage 2 loader: INT 13h extended read, A20, memory map (E820)
- [ ] step 05  GDT + protected mode (32-bit assembler mode)
- [ ] step 06  long mode: PML4 bootstrap, 64-bit assembler mode
## Part B — The TypeScript compiler (Compiler Development)
- [ ] step 07  TSK front end: TS AST → typed TSK-IR (via `typescript` API)
- [ ] step 08  TSK back end: IR → x86-64 through our assembler
- [ ] step 09  linker + ELF64 writer, link configs written in TS
- [ ] step 10  runtime intrinsics (port I/O, MSRs, cr*, atomics)
## Part C — Kernel (Bare Bones → Interrupts → Memory)
- [ ] step 11  Bare Bones kernel in TSK: serial + framebuffer text
- [ ] step 12  IDT, exceptions, PIC → APIC/IOAPIC
- [ ] step 13  timers: PIT, LAPIC timer, HPET/TSC
- [ ] step 14  PS/2 keyboard
- [ ] step 15  physical memory manager (page frame allocator)
- [ ] step 16  paging / VMM, higher-half kernel
- [ ] step 17  kernel heap (slab + buddy)
## Part D — Tasks & user mode (Scheduling, System Calls)
- [ ] step 18  context switch, kernel threads
- [ ] step 19  scheduler (round-robin → MLFQ), sleep/wakeup
- [ ] step 20  SYSCALL/SYSRET, user mode, TSS
- [ ] step 21  ELF64 loader, processes, fork/exec/wait
## Part E — Storage & files (File Systems)
- [ ] step 22  VFS, devfs, initrd/ramfs
- [ ] step 23  PCI enumeration, virtio-blk (then AHCI/NVMe)
- [ ] step 24  FAT32 + ext2 drivers, writable disk-image tool
- [ ] step 25  TTY layer, line discipline, pseudo-terminals
## Part F — Real userland
- [ ] step 26  Linux x86-64 syscall ABI compatibility layer
- [ ] step 27  boot a prebuilt static BusyBox (`sh`, `ls`, `cat`) on TSOS
- [ ] step 28  virtio-net, ARP/IP/UDP/TCP stack
- [ ] step 29  SMP bring-up, per-CPU scheduling
- [ ] step 30  `tsbox`: native TS replacement userland (BusyBox-free)
- [ ] step 31  stretch: C front end in TSK-CC to build musl + BusyBox from source
- [ ] step 32  stretch: self-hosting — tsk-cc runs inside TSOS
