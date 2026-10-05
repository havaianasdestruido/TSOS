# 11 — Testing & debugging (OSDev: Testing and Debugging)

1. **Unit tests** (Node `node:test`) for pure toolchain logic: encoder byte-exactness,
   IR passes, linker relocation, FS image writers.
2. **Emulated integration tests:** build image → `qemu-system-*` → assert serial
   markers; per-step test file `tests/stepNN.test.ts`.
3. **Debug:** serial log, QEMU `-d int,cpu_reset`, gdbstub (`-s -S`) driven from
   `tools/qemu`, panic backtraces with embedded symbols.
4. **CI rule:** a step commit must pass its own tests and all earlier steps' tests.
5. **Own emulator (stretch):** a TS x86 interpreter for hermetic, QEMU-free tests.
