# 05 — Memory

Layers (OSDev: Memory management, Paging, Page Frame Allocation, Memory Allocation):
1. **PMM:** bitmap allocator seeded from the E820/BootInfo map (step 15); upgrade to
   buddy allocator with zones (DMA16, DMA32, normal).
2. **VMM:** 4-level paging, recursive-free design using the direct map; `AddressSpace`
   objects with VMAs (start, len, prot, backing). Page-fault handler implements
   demand paging, copy-on-write (for `fork`) and guard pages.
3. **Kernel heap:** slab caches for fixed-size objects over the PMM; `kmalloc` large
   sizes go to the VMM. No GC: ownership is explicit; the TSK compiler offers
   `@owned`/`free()` lint checks (best effort, not a borrow checker).
4. **User memory:** `brk`/`mmap`/`munmap`/`mprotect` implemented on VMAs (needed by
   musl/BusyBox, see 10). `copy_from_user/copy_to_user` helpers use exception
   tables so faults become `-EFAULT`.
5. **Hardening (late):** NX, SMEP/SMAP, W^X, KASLR via loader-provided slide.
