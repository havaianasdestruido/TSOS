# 04 — CPU, exceptions, interrupts

- **GDT:** null, kernel code/data, user code/data, TSS (16-byte descriptor). Built by
  a typed `GdtBuilder` in TS; same builder used by stage 2 and the kernel.
- **IDT:** 256 gates; stubs are `@interrupt` TSK functions (compiler emits full
  register save/restore + `iretq`); exceptions 0–31 route to `onException` with a
  decoded frame; double fault/NMI/MCE use IST stacks.
- **Controllers:** legacy 8259 PIC remapped then masked; LAPIC + IOAPIC discovered
  via ACPI MADT (own minimal ACPI table parser, step 13). MSI/MSI-X for PCI later.
- **Timers:** PIT (calibration), LAPIC timer (tick), TSC (clock), HPET (optional).
- **CPU features:** CPUID feature table → `cpu.has("xsave")`; FPU/SSE state saved
  lazily (`#NM`) then via XSAVE.
- **Panic:** prints regs + stack walk (frame pointers kept on; symbol table embedded
  by the linker for `addr → name`) to serial and framebuffer.
