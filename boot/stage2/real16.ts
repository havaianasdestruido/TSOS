// Stage 2, real-mode part (spec/03). Runs at 0x7E00 with DL = boot drive:
// prints its marker, enables the A20 line, collects the E820 memory map and
// loads the kernel payload into a low buffer with the INT 13h extended read.
// Steps 05 and 06 add the switch to protected and long mode after this.
import { Asm16, R16, R8, SREG, M16 } from "../../tools/asm/real16.ts";
import { COM1, COM1_LSR, KERNEL_BUFFER_ADDR, KERNEL_LBA, MEMMAP_MAX_ENTRIES, MEMMAP_SEG, STACK_TOP } from "../layout.ts";
import { DAP_SECTORS_OFF, emitDap } from "../dap.ts";
import { E820_PAMS, E820_SMAP, MEMMAP_ATTRS_OFF, MEMMAP_ENTRY_SIZE, MEMMAP_LENGTH_OFF, MEMMAP_TYPE_OFF } from "../../kernel/abi/bootinfo.ts";
import { MARKER_A20, MARKER_E820, MARKER_HALT, MARKER_KERNEL, MARKER_STAGE2, line } from "../markers.ts";
import { GDT_SELECTORS } from "./gdt.ts";

export const A20_FAILED = "TSOS:a20 failed";
export const E820_UNSUPPORTED = "TSOS:e820 unsupported";
export const KERNEL_DISK_ERROR = "TSOS:kernel disk error";

export interface RealModeOptions {
  /** Size of the kernel payload on disk, in sectors (0 = no payload). */
  kernelSectors: number;
}

/** Emit the whole real-mode part of stage 2 into `a`. */
export function emitRealMode(a: Asm16, opts: RealModeOptions): void {
  emitEntry(a, opts);
  emitConsole(a);
  emitA20(a);
  emitE820(a);
  emitDisk(a, opts);
  emitData(a);
  emitModeSwitch(a);
}

function emitEntry(a: Asm16, opts: RealModeOptions): void {
  a.label("stage2_entry");
  a.cli();
  a.xorRR(R16.ax, R16.ax);
  a.movSR(SREG.ds, R16.ax);
  a.movSR(SREG.es, R16.ax);
  a.movSR(SREG.ss, R16.ax);
  a.movRI(R16.sp, STACK_TOP);            // our own stack in free conventional memory
  a.sti();
  a.cld();
  a.movMR8(M16.abs("boot_drive"), R8.dl); // stage 1 passes the boot drive in DL
  a.movRL(R16.si, "msg_stage2");
  a.call("print");
  a.call("a20_enable");
  a.call("e820_detect");
  if (opts.kernelSectors > 0) a.call("kernel_load");
  a.jmpNear("enter_pm");
}

/**
 * Console: COM1 (the test oracle) plus INT 10h teletype, and hex printers.
 * Every routine sets the operand size it needs, so callers may run in either.
 */
function emitConsole(a: Asm16): void {
  // putc: AL = character -> COM1 and the screen. Preserves AX, BX, DX.
  a.label("putc");
  a.pushR(R16.ax);
  a.pushR(R16.bx);
  a.pushR(R16.dx);
  a.movR8R8(R8.ah, R8.al);               // keep the character while polling
  a.movRI(R16.dx, COM1_LSR);
  a.label("putc_wait");
  a.inAlDx();
  a.testR8I(R8.al, 0x20);                // transmit holding register empty?
  a.jz("putc_wait");
  a.movR8R8(R8.al, R8.ah);
  a.movRI(R16.dx, COM1);
  a.outDxAl();
  a.movR8I(R8.ah, 0x0e);                 // BIOS teletype output
  a.movRI(R16.bx, 0x0007);               // page 0, light grey
  a.int(0x10);
  a.popR(R16.dx);
  a.popR(R16.bx);
  a.popR(R16.ax);
  a.ret();

  // print: DS:SI -> NUL-terminated string. Clobbers SI.
  a.label("print");
  a.lodsb();
  a.orR8R8(R8.al, R8.al);
  a.jz("print_done");
  a.call("putc");
  a.jmp("print");
  a.label("print_done");
  a.ret();

  // print_nibble: AL = 0..15 -> one hex digit (tail-calls putc).
  a.label("print_nibble");
  a.addR8I(R8.al, 0x30);                 // '0'
  a.cmpR8I(R8.al, 0x3a);                 // '9' + 1
  a.jb("putc");
  a.addR8I(R8.al, 0x27);                 // 'a' - '0' - 10
  a.jmp("putc");

  // print_hex8: AL -> two hex digits.
  a.label("print_hex8");
  a.use16();
  a.pushR(R16.ax);
  a.shrR8I(R8.al, 4);                    // AL = high nibble
  a.call("print_nibble");
  a.popR(R16.ax);
  a.andR8I(R8.al, 0x0f);
  a.jmp("print_nibble");

  // print_hex16: AX -> four hex digits.
  a.label("print_hex16");
  a.use16();
  a.pushR(R16.ax);
  a.movR8R8(R8.al, R8.ah);
  a.call("print_hex8");
  a.popR(R16.ax);
  a.jmp("print_hex8");

  // print_hex32: EAX -> eight hex digits. Clobbers EAX, ECX.
  a.label("print_hex32");
  a.use32();
  a.movRI(R16.cx, 8);
  a.label("print_hex32_loop");
  a.rolRI(R16.ax, 4);                    // next nibble into AL[3:0]
  a.pushR(R16.ax);
  a.andR8I(R8.al, 0x0f);
  a.call("print_nibble");
  a.popR(R16.ax);
  a.loop("print_hex32_loop");
  a.ret();

  // print_hex64: EBX:EAX -> sixteen hex digits.
  a.label("print_hex64");
  a.use32();
  a.pushR(R16.ax);
  a.movRR(R16.ax, R16.bx);
  a.call("print_hex32");
  a.popR(R16.ax);
  a.jmp("print_hex32");

  // print_qword_es: ES:SI -> little-endian qword as 16 hex digits; SI += 8.
  // Clobbers EAX, EBX, ECX.
  a.label("print_qword_es");
  a.movRI(R16.ax, MEMMAP_SEG);          // (INT 10h may clobber ES)
  a.movSR(SREG.es, R16.ax);
  a.use32().movRM(R16.ax, M16.base(R16.si, 0, SREG.es));  // EAX = low dword
  a.use32().movRM(R16.bx, M16.base(R16.si, 4, SREG.es));  // EBX = high dword
  a.call("print_hex64");
  a.use16();
  a.addRI(R16.si, 8);
  a.ret();

  // print_dword_es: ES:SI -> little-endian dword as 8 hex digits; SI += 4.
  // Clobbers EAX, ECX.
  a.label("print_dword_es");
  a.movRI(R16.ax, MEMMAP_SEG);
  a.movSR(SREG.es, R16.ax);
  a.use32().movRM(R16.ax, M16.base(R16.si, 0, SREG.es));
  a.call("print_hex32");
  a.use16();
  a.addRI(R16.si, 4);
  a.ret();
}

/** A20: BIOS first, then the 8042 keyboard controller, then the fast A20 port. */
function emitA20(a: Asm16): void {
  a.label("a20_enable");
  a.movRI(R16.ax, 0x2401);               // INT 15h AX=2401h: enable A20
  a.int(0x15);                           // (failure is fine: we verify below)
  a.call("a20_check");
  a.jnz("a20_done");
  a.call("a20_kbc");
  a.call("a20_check");
  a.jnz("a20_done");
  a.inAlImm8(0x92);                      // "fast A20" port
  a.orR8I(R8.al, 0x02);
  a.andR8I(R8.al, 0xfe);                 // bit 0 would reset the machine
  a.outImm8Al(0x92);
  a.call("a20_check");
  a.jnz("a20_done");
  a.movRL(R16.si, "msg_a20_failed");
  a.call("print");
  a.jmpNear("halt");
  a.label("a20_done");
  a.movRL(R16.si, "msg_a20");
  a.call("print");
  a.ret();

  // a20_check: ZF = 1 when the A20 line is still masked. With A20 off,
  // 0xFFFF:0x0510 is the same byte as 0x0000:0x0500.
  a.label("a20_check");
  a.pushR(R16.ax);
  a.pushSreg(SREG.es);
  a.xorRR(R16.ax, R16.ax);
  a.movSR(SREG.es, R16.ax);
  a.movMI8(M16.abs(0x0500), 0x00);
  a.movRI(R16.ax, 0xffff);
  a.movSR(SREG.es, R16.ax);
  a.movMI8(M16.abs(0x0510, SREG.es), 0xff);
  a.xorRR(R16.ax, R16.ax);
  a.movSR(SREG.es, R16.ax);
  a.cmpMI8(M16.abs(0x0500), 0xff);       // aliased -> A20 is off
  a.popSreg(SREG.es);
  a.popR(R16.ax);
  a.ret();

  // a20_kbc: enable A20 through the 8042 keyboard controller.
  a.label("a20_kbc");
  a.movR8I(R8.al, 0xad);                 // disable the keyboard
  a.call("kbc_cmd");
  a.movR8I(R8.al, 0xd0);                 // read the output port
  a.call("kbc_cmd");
  a.call("kbc_wait_output");
  a.inAlImm8(0x60);
  a.pushR(R16.ax);                       // keep the original value
  a.orR8I(R8.al, 0x02);                  // set the A20 bit
  a.pushR(R16.ax);
  a.movR8I(R8.al, 0xd1);                 // write the output port
  a.call("kbc_cmd");
  a.popR(R16.ax);
  a.call("kbc_wait");
  a.outImm8Al(0x60);
  a.movR8I(R8.al, 0xae);                 // re-enable the keyboard
  a.call("kbc_cmd");
  a.popR(R16.ax);
  a.ret();

  // kbc_cmd: send AL to the 8042 command port.
  a.label("kbc_cmd");
  a.pushR(R16.ax);
  a.call("kbc_wait");
  a.popR(R16.ax);
  a.outImm8Al(0x64);
  a.ret();

  // kbc_wait: wait until the 8042 input buffer is empty. Preserves AX, DX.
  a.label("kbc_wait");
  a.pushR(R16.ax);
  a.pushR(R16.dx);
  a.movRI(R16.dx, 0x64);
  a.label("kbc_wait_loop");
  a.inAlDx();
  a.testR8I(R8.al, 0x02);
  a.jnz("kbc_wait_loop");
  a.popR(R16.dx);
  a.popR(R16.ax);
  a.ret();

  // kbc_wait_output: wait until the 8042 output buffer is full. Preserves AX, DX.
  a.label("kbc_wait_output");
  a.pushR(R16.ax);
  a.pushR(R16.dx);
  a.movRI(R16.dx, 0x64);
  a.label("kbc_wait_output_loop");
  a.inAlDx();
  a.testR8I(R8.al, 0x01);
  a.jz("kbc_wait_output_loop");
  a.popR(R16.dx);
  a.popR(R16.ax);
  a.ret();
}

/**
 * E820: INT 15h AX=E820h; entries are stored at MEMMAP_ADDR and printed.
 *
 * The BIOS returns the entry size in ECX and the continuation token in EBX,
 * so the entry counter lives in memory and only DI is saved across the call.
 */
function emitE820(a: Asm16): void {
  a.label("e820_detect");
  a.cli();                               // some BIOSes want interrupts off here
  a.movMI(M16.abs("memmap_count"), 0);
  a.movRI(R16.ax, MEMMAP_SEG);
  a.movSR(SREG.es, R16.ax);              // ES:DI = MEMMAP_SEG:0000 = MEMMAP_ADDR
  a.xorRR(R16.di, R16.di);
  a.use32().xorRR(R16.bx, R16.bx);       // EBX = 0: start of the map
  a.use16();
  a.label("e820_loop");
  a.aluMI("cmp", 16, M16.abs("memmap_count"), MEMMAP_MAX_ENTRIES);
  a.jae("e820_done");
  a.use32().movMI(M16.base(R16.di, MEMMAP_ATTRS_OFF), 0); // 20-byte entries have none
  a.use16();
  a.pushR(R16.di);
  a.use32().movRI(R16.ax, 0xe820);
  a.use32().movRI(R16.dx, E820_SMAP);    // 'SMAP'
  a.use32().movRI(R16.cx, MEMMAP_ENTRY_SIZE);
  a.int(0x15);
  a.use16();
  a.popR(R16.di);
  a.jc("e820_done");                     // no more entries (or no E820 at all)
  a.use32().cmpRI(R16.ax, E820_SMAP);
  a.jz("e820_ok");
  a.use32().cmpRI(R16.ax, E820_PAMS);    // byte-swapped BIOSes
  a.jnz("e820_done");
  a.use16();
  a.label("e820_ok");
  a.use32().cmpRI(R16.cx, 20);           // only ACPI 2.0+ entries (>= 20 bytes)
  a.use16();
  a.jb("e820_done");
  a.incM(16, M16.abs("memmap_count"));
  a.addRI(R16.di, MEMMAP_ENTRY_SIZE);
  a.use32().cmpRI(R16.bx, 0);            // EBX = 0: that was the last entry
  a.use16();
  a.jnz("e820_loop");
  a.label("e820_done");
  a.xorRR(R16.ax, R16.ax);
  a.movSR(SREG.es, R16.ax);
  a.sti();
  a.aluMI("cmp", 16, M16.abs("memmap_count"), 0);
  a.jnz("e820_print");
  a.movRL(R16.si, "msg_e820_unsupported");
  a.call("print");
  a.jmpNear("halt");

  a.label("e820_print");
  a.movRL(R16.si, "msg_e820");
  a.call("print");
  a.movRM(R16.ax, M16.abs("memmap_count"));
  a.call("print_hex16");
  a.movRL(R16.si, "msg_crlf");
  a.call("print");
  a.movRM(R16.cx, M16.abs("memmap_count"));
  a.xorRR(R16.bp, R16.bp);               // offset of the entry inside the map
  a.label("e820_print_loop");
  a.pushR(R16.cx);
  a.movRR(R16.si, R16.bp);
  a.call("print_e820_entry");
  a.addRI(R16.bp, MEMMAP_ENTRY_SIZE);
  a.popR(R16.cx);
  a.loop("e820_print_loop");
  a.ret();

  // print_e820_entry: SI = offset of one entry inside the map, printed as
  // `E820 base=0x.. len=0x.. type=0x.. attrs=0x..`. Clobbers SI, EAX, EBX, ECX.
  a.label("print_e820_entry");
  a.use16();
  a.movRR(R16.bp, R16.si);
  a.movRL(R16.si, "msg_base");
  a.call("print");
  a.movRR(R16.si, R16.bp);
  a.call("print_qword_es");
  a.movRL(R16.si, "msg_len");
  a.call("print");
  a.movRR(R16.si, R16.bp);
  a.addRI(R16.si, MEMMAP_LENGTH_OFF);
  a.call("print_qword_es");
  a.movRL(R16.si, "msg_type");
  a.call("print");
  a.movRR(R16.si, R16.bp);
  a.addRI(R16.si, MEMMAP_TYPE_OFF);
  a.call("print_dword_es");
  a.movRL(R16.si, "msg_attrs");
  a.call("print");
  a.movRR(R16.si, R16.bp);
  a.addRI(R16.si, MEMMAP_ATTRS_OFF);
  a.call("print_dword_es");
  a.movRL(R16.si, "msg_crlf");
  a.call("print");
  a.ret();
}

/** Disk: INT 13h AH=42h extended read of the kernel payload. */
function emitDisk(a: Asm16, opts: RealModeOptions): void {
  a.label("kernel_load");
  a.movRL(R16.si, "dap_kernel");
  a.movR8I(R8.ah, 0x42);
  a.movRM8(R8.dl, M16.abs("boot_drive"));
  a.int(0x13);
  a.jc("kernel_error");
  a.movRL(R16.si, "msg_kernel");
  a.call("print");
  a.movRL(R16.si, "dap_kernel");
  a.movRM(R16.ax, M16.base(R16.si, DAP_SECTORS_OFF));
  a.call("print_hex16");
  a.movRL(R16.si, "msg_crlf");
  a.call("print");
  a.ret();
  a.label("kernel_error");
  a.movRL(R16.si, "msg_kernel_error");
  a.call("print");
  a.jmpNear("halt");

  emitDap(a, "dap_kernel", opts.kernelSectors, KERNEL_BUFFER_ADDR, KERNEL_LBA);
}

function emitData(a: Asm16): void {
  a.label("msg_stage2").asciz(line(MARKER_STAGE2));
  a.label("msg_a20").asciz(line(MARKER_A20));
  a.label("msg_a20_failed").asciz(line(A20_FAILED));
  a.label("msg_e820").asciz(`${MARKER_E820} entries=0x`);
  a.label("msg_e820_unsupported").asciz(line(E820_UNSUPPORTED));
  a.label("msg_kernel").asciz(`${MARKER_KERNEL} sectors=0x`);
  a.label("msg_kernel_error").asciz(line(KERNEL_DISK_ERROR));
  a.label("msg_base").asciz("E820 base=0x");
  a.label("msg_len").asciz(" len=0x");
  a.label("msg_type").asciz(" type=0x");
  a.label("msg_attrs").asciz(" attrs=0x");
  a.label("msg_crlf").asciz("\r\n");
  a.label("msg_halt").asciz(line(MARKER_HALT));
  a.label("boot_drive").db(0);
  a.label("memmap_count").dw(0);

  // The last thing stage 2 does when it cannot continue.
  a.label("halt");
  a.movRL(R16.si, "msg_halt");
  a.call("print");
  a.label("halt_loop");
  a.cli();
  a.hlt();
  a.jmp("halt_loop");
}

/**
 * Real mode -> protected mode (spec/03): load the GDT built by tools/cpu/gdt,
 * set CR0.PE and far-jump into the 32-bit code segment. The far jump is what
 * actually loads CS and flushes the prefetch queue.
 */
function emitModeSwitch(a: Asm16): void {
  a.label("enter_pm");
  a.cli();
  a.lgdt(M16.abs("gdt_ptr"));
  a.movFromCR(0, R16.ax, 32);            // mov eax, cr0
  a.use32().orRI(R16.ax, 1);             // or eax, 1 (PE)
  a.use16();
  a.movToCR(R16.ax, 0, 32);              // mov cr0, eax
  a.jmpFar(GDT_SELECTORS.code32, "pm32_entry");
}
