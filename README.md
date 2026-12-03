# TSOS — an operating system written (99.9%) in TypeScript

Everything that ships in this repo is TypeScript: the kernel, drivers, userland,
and the **toolchain that builds them** (assembler, compiler, linker, image
builder, test harness). Only the *host runtime* (Node) and the *test emulator*
(QEMU) are external.

The git history is the tutorial. Each commit is one step of an osdev-style
step-by-step guide (`step NN: ...`). Check out any step commit to see the OS
exactly as it was at that point of the guide.

- `spec/`      — how all the pieces wire together (read `spec/00-overview.md`)
- `ROADMAP.md` — the full list of steps / commits
- `tools/`     — the toolchain (TypeScript)
- `kernel/`, `user/` — appear as the steps reach them

Run tests: `npm test`   ·   Purity report: `npm run purity`

The boot tests run the image in `qemu-system-*` from `PATH`, or in the binary
named by `TSOS_QEMU`; without an emulator those tests are skipped.
