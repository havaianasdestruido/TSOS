# 00 — Overview

## Goal
A bootable x86-64 operating system whose kernel, drivers, userland and build
toolchain are written in TypeScript. No handwritten C, no handwritten `.S`.

## The central problem and the answer
TypeScript normally needs a JS engine (GC, dynamic objects, closures). A kernel
has none of that at boot. So TSOS defines **TSK**, a strict, statically
compilable *subset* of TypeScript, and ships its own compiler **tsk-cc**.

| Layer | Language | Runs on |
|---|---|---|
| tools (asm, tsk-cc, linker, image, runner) | TypeScript | Node (host) |
| boot sector / stage 2 | TypeScript DSL → machine code via our assembler | bare metal |
| kernel, drivers, userland | TSK (TS subset) → machine code via tsk-cc | bare metal |

Machine code is never hand-written as a text file; instruction sequences that
must be exact (boot stubs, context switch, syscall entry) are TypeScript
functions that call the assembler DSL (`spec/02-toolchain.md`).

## Document map
01 architecture · 02 toolchain · 03 boot · 04 cpu & interrupts · 05 memory ·
06 scheduling & IPC · 07 syscall ABI · 08 drivers · 09 filesystems ·
10 userland & BusyBox · 11 testing · 12 git history rules · 13 purity budget

## Non-goals (for now)
UEFI-only machines, non-x86 ports, GPU acceleration, a POSIX-complete libc
written from scratch (see 10 for the BusyBox strategy).
