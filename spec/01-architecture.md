# 01 — Architecture

- **Target:** x86-64 PC, long mode. Boot via legacy BIOS first (steps 3–6 are
  real mode → protected → long); UEFI/Limine-protocol boot is a later alternate
  front door that hands the kernel the same `BootInfo` struct.
- **Kernel model:** *modular monolithic*. Drivers are TSK modules linked into one
  image early on; the module interface (`DriverModule`) is designed so loadable
  modules (relocatable objects from our linker) can come later.
- **Address space:** higher-half kernel at `0xFFFF_FFFF_8000_0000`; direct map of
  physical memory at `0xFFFF_8000_0000_0000`; user space below `0x0000_8000_0000_0000`.
- **Boot contract:** every boot path ends by calling `kmain(info: Ptr<BootInfo>)`
  with a memory map, framebuffer description, RSDP pointer, initrd range, cmdline.
- **Layout of the repo (final):**
  ```
  tools/{asm,tskcc,link,image,qemu,purity}/   toolchain
  boot/{stage1,stage2}/                       DSL-built boot code
  kernel/{arch,mm,sched,fs,drivers,net,syscall}/
  user/{init,tsbox}/                          userland
  spec/ ROADMAP.md
  ```
- **Concurrency rule:** the kernel is non-preemptible at first; preemption and SMP
  arrive in steps 19 and 29 with spinlocks/atomics provided as compiler intrinsics.
