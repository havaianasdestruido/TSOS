# 10 — Userland and BusyBox integration

BusyBox is C; TSOS is TypeScript. The spec resolves this with **three tiers**, so the
OS stays honest about its purity (see 13):

## Tier A — run a real BusyBox (steps 26–27)
- Prebuilt **static** BusyBox (musl, x86-64) is fetched at image-build time by
  `tools/image` with a pinned SHA-256, placed at `/bin/busybox`, applets symlinked
  (`/bin/sh -> busybox`, …).
- It runs because TSOS implements the Linux syscall ABI subset (07), ELF64 loading
  with SysV auxv, TTY ioctls, `fork/exec/wait`, pipes, signals, `/dev`, `/proc` bits.
- Counted as a *payload artifact*, not repository source. Milestone test: boot, spawn
  `/bin/sh -c 'echo hi | cat'`, assert `hi` on serial.

## Tier B — native TS userland (`tsbox`, step 30)
Programs in TSK against a tiny TS libc-like layer (`user/lib`): `sh`, `ls`, `cat`,
`echo`, `mkdir`, `rm`, `cp`, `mv`, `ps`, `mount`, `init`. Replaces BusyBox without any
non-TS binary in the image.

## Tier C — build BusyBox from source (steps 31–32, stretch)
A **C front end for tsk-cc** (C99 subset: preprocessor, declarations, structs,
function pointers, varargs) so musl + BusyBox compile with our own toolchain. Largest
single piece of work; kept last, optional.

## init
PID 1 (`user/init`) mounts `/proc /dev`, opens `/dev/console` as fds 0-2, execs
`/bin/sh` (Tier A) or `tsbox sh` (Tier B).
