# 07 — System calls and ABI

## Native TSOS ABI (steps 20–21)
`SYSCALL`/`SYSRET` with `STAR/LSTAR/SFMASK` MSRs set up by the kernel.
Register convention matches Linux x86-64 on purpose: `rax` = number,
args `rdi rsi rdx r10 r8 r9`, return in `rax`, negative errno on failure.
Starter set: `read write open close exit fork execve wait4 getpid brk mmap`.

## Linux compatibility layer (step 26)
Instead of inventing a libc, TSOS speaks the **Linux x86-64 syscall ABI** for the
subset real static programs use, so unmodified binaries run:
- numbers/semantics from the Linux table (`read=0 write=1 open=2 … clone=56
  fork=57 execve=59 exit=60 wait4=61 …`), `struct stat`, `dirent64`, `termios`
  layouts bit-identical.
- Must-haves for musl+BusyBox: `brk mmap munmap mprotect rt_sigaction
  rt_sigprocmask ioctl(TCGETS/TCSETS/TIOCGWINSZ) writev readv getdents64 stat
  fstat lstat newfstatat openat lseek dup dup2 dup3 pipe pipe2 fcntl getcwd chdir
  clone fork vfork execve wait4 exit_group set_tid_address arch_prctl(SET_FS)
  futex clock_gettime nanosleep uname getuid/geteuid/getgid/getegid
  select/poll sigreturn`.
- Process start follows the SysV ABI: stack with `argc, argv, envp, auxv`
  (`AT_PHDR AT_PHENT AT_PHNUM AT_PAGESZ AT_ENTRY AT_RANDOM`).
- Unimplemented calls return `-ENOSYS` and are logged once — the log is the
  to-do list for compatibility.
