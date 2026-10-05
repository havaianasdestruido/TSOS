# 06 — Tasks, scheduling, IPC

- **Task model:** `Process` (address space, fd table, cwd, credentials) owning one or
  more `Thread`s (kernel stack, saved context, state).
- **Context switch:** `@naked` function whose body is Asm DSL; saves callee-saved
  regs + `rsp`, swaps `cr3` when the address space changes, updates TSS.rsp0.
- **Scheduler:** step 18 cooperative round-robin → step 19 timer-driven preemptive,
  then MLFQ with priorities; per-CPU run queues at step 29 with work stealing.
- **Blocking:** wait queues (`WaitQueue.sleep(cond)` / `wake`), timed sleeps via
  timer wheel.
- **Synchronization:** spinlock (irq-safe), mutex, semaphore, futex (needed by musl).
- **IPC:** pipes, Unix-domain sockets, signals (subset: SIGINT, SIGCHLD, SIGKILL,
  SIGSEGV, SIGPIPE with default + handler delivery), shared memory via `mmap`.
