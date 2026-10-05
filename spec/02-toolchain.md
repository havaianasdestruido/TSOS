# 02 — Toolchain (all TypeScript)

```
 .ts (TSK)  ──► front end ──► TSK-IR ──► x86 back end ──► Asm DSL ──► object (TSO)
                (typescript API)                         (encoder)        │
 boot DSL (.ts) ─────────────────────────────────────────►┘              ▼
                                         link.config.ts ──► linker ──► ELF64 / flat bin
                                                                          │
                                                       image builder ◄────┘
                                                (MBR/GPT, FAT32/ext2, initrd)
                                                          │
                                                   qemu runner (test)
```

## 2.1 Assembler (`tools/asm`)
An **instruction-builder DSL**, not a text parser: `a.mov(r16.ax, imm(0x7c00))`.
Modes: `real16`, `prot32`, `long64`. Provides labels, forward-reference fixups
(rel8/rel16/rel32/abs), sections, `org`, alignment, data directives, and a
disassembler used only by tests/debugging. A text `.asm` front end is optional
and last.

## 2.2 TSK language (the compiled subset)
- Types: `u8 u16 u32 u64 i8 i16 i32 i64 usize bool` (branded `number`/`bigint`
  aliases), `Ptr<T>`, fixed-size arrays, `struct`-like `interface` +
  `@packed`/`@align(n)` layout metadata, `enum` (const), string literals as
  `(Ptr<u8>, usize)`.
- Control flow: `if/while/for/switch`, functions, direct calls, early return.
- Excluded in v1: closures, `any`, classes with virtual dispatch, exceptions,
  `async`, GC objects, dynamic property access. Interfaces-as-vtables arrive
  with the driver model.
- Intrinsics declared in `tsk/intrinsics.d.ts`: `inb/outb/inl/outl`, `cli/sti/hlt`,
  `rdmsr/wrmsr`, `readCr3/writeCr3`, `invlpg`, `cpuid`, `atomicAdd/cas`, `syscall`.
- Front end uses the official `typescript` package (itself TypeScript) for parsing and
  type checking, then **rejects** any construct outside the subset with a located
  error. Typing is therefore real TS typing; layout and codegen are ours.

## 2.3 IR and back end
Three-address IR with explicit stack slots first (simple, correct), then linear-scan
register allocation. ABI: System V-like for TSK↔TSK calls; custom prologues for
interrupt handlers (`@interrupt`) and syscall entry (`@naked`, body in Asm DSL).

## 2.4 Linker (`tools/link`)
Consumes TSO objects + a **TypeScript link config** (sections, base addresses,
symbols like `__kernel_end`). Emits flat binary (boot code) or ELF64 (kernel,
user programs). Relocation kinds: abs64, abs32, rel32, plt-less only.

## 2.5 Image builder (`tools/image`)
Boot sector writer, MBR/GPT partitioning, FAT32 and ext2 *writers* (reused by the
kernel drivers' tests), initrd packer. Everything produces `disk.img`.

## 2.6 Runner (`tools/qemu`)
Spawns `qemu-system-{i386,x86_64}`, captures `-serial stdio`, enforces timeouts,
exposes `expectSerial("...")` for integration tests and a gdbstub helper.

## 2.7 Allowed non-TypeScript dependencies (the "0.1%")
Node (host runtime), QEMU (emulator). Nothing else. See `13-purity-budget.md`.
