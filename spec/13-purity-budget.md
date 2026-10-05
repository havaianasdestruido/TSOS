# 13 — Purity budget (the "99.9% TypeScript" rule)

Measured by `npm run purity`: bytes of tracked **source** files by language
(docs `.md` and lockfiles excluded).

| Allowed | Why |
|---|---|
| `.ts` | everything |
| `package.json`, `tsconfig.json` | configuration, not code |
| ≤ 0.1% other (shell/CI glue) | only if no TS alternative is sane |

External, not part of the repo source: Node (host runtime), QEMU (test emulator),
the pinned BusyBox payload (Tier A), the `typescript` npm package (itself TS).
Generated machine code in `disk.img` is build output, not source.
No `.c`, `.h`, `.s`, `.S`, `.asm` files, ever: low-level code is Asm-DSL TypeScript.
