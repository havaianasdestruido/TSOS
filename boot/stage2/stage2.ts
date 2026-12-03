// TSOS stage 2 (spec/03). Loaded by stage 1 at 0x7E00:0000 via INT 13h AH=42h.
//
// Step 04: enable the A20 gate (fast gate, port 0x92) and verify it with the
// classic wrap test; collect the BIOS memory map with INT 15h AX=E820 into a
// buffer at linear 0x50000 and print the entry count.
// Step 05: build the GDT, load the GDTR, set CR0.PE and far-jump into 32-bit
// protected mode, which reloads the data segments and prints its marker.
// Step 06: build the PML4 bootstrap (PML4/PDPT/PD with 2 MiB pages), enable
// PAE + LME + paging, far-jump into 64-bit mode, fill BootInfo and print the
// kmain marker. The real kmain (TSK kernel, step 11) is not built yet, so the
// 64-bit tail parks in an hlt loop once BootInfo is valid.
import { Asm16, R16, R8, SREG } from "../../tools/asm/real16.ts";
import { Asm32, R32 } from "../../tools/asm/prot32.ts";
import { Asm64, R64 } from "../../tools/asm/long64.ts";
import {
  GDT_NULL, GDT_CODE32, GDT_DATA32, GDT_CODE64,
  SEL_CODE32, SEL_DATA32, SEL_CODE64, encodeGdt,
} from "./gdt.ts";
import {
  BOOTINFO_ADDR, BOOTINFO_MAGIC, BOOTINFO_SIZE, BOOTINFO_FIELDS,
} from "../../kernel/abi/bootinfo.ts";

export const COM1 = 0x3f8;
export const STAGE2_BASE = 0x7e00;
export const STAGE2_MARKER = "TSOS:stage2";
export const PM32_MARKER = "TSOS:pm32";
export const KMAIN_MARKER = "TSOS:kmain";
export const A20_ON = "a20:on";
export const A20_OFF = "a20:off";
export const E820_MARKER = "e820:";

/** E820 descriptor buffer: linear 0x50000, up to 16 x 24-byte entries. */
export const E820_BUFFER_SEG = 0x5000;
/** Linear address of the E820 buffer (= E820_BUFFER_SEG << 4, what BootInfo
 *  reports as memmapPtr once the segment registers are flat). */
export const E820_BUFFER_LIN = E820_BUFFER_SEG * 16;
export const E820_ENTRY_SIZE = 24;
export const E820_MAX_ENTRIES = 16;
/** "SMAP" signature as a little-endian u32 (memory bytes 53 4D 41 50). */
export const SMAP_SIGNATURE = 0x50414d53;

/** A20 wrap-test scratch: linear 0x7DF0 (dead boot-sector area), alias of
 *  0x107DF0 when A20 is enabled. Reach 0x107DF0 via DS=0xF800 + [0xFDF0]. */
const A20_SCRATCH = 0x7df0;
const A20_ALIAS_DS = 0xf800;
const A20_ALIAS_OFF = 0xfdf0;

/** Step 06 page tables (linear, identity-mapped by themselves):
 *  PML4 -> PDPT -> PD, with PD carrying 2 MiB large pages. */
export const PML4 = 0x3000;
export const PDPT = 0x4000;
export const PD = 0x5000;
/** Number of PD entries to fill: 256 x 2 MiB = 512 MiB identity-mapped. */
export const PD_MAP_ENTRIES = 256;
/** 2 MiB page-directory entry: P | W | PS (Intel SDM Vol. 3A §4.5; matches
 *  the classic OSDev bootstrap — PAT defaults to write-back). */
export const PD_ENTRY_FLAGS = 0x83;
/** Paging-structure entry present+write bit (PML4/PDPT level). */
const PWT = 0x3;
/** Control bits: CR4.PAE, EFER.LME, CR0.PG. */
const CR4_PAE = 0x20;
const EFER_MSR = 0xc0000080;
const EFER_LME = 0x100;
const CR0_PG = 0x80000000;

/** GDT layout: null, code32, data32, code64 (step 06 appends code64). */
const GDT_DESCRIPTORS = [GDT_NULL, GDT_CODE32, GDT_DATA32, GDT_CODE64];

/** 16-bit body: setup, A20, E820, PM switch, then the GDTR/GDT data.
 *  `pm32At` is the absolute address of the 32-bit entry (the far-jump
 *  target); a placeholder value keeps instruction lengths stable for the
 *  measurement pass. Returns the image plus the absolute addresses of the
 *  data bytes the 64-bit tail reads back. */
function buildBody16(pm32At: number): {
  bytes: Uint8Array; drvAt: number; e820CountAt: number;
} {
  const a = new Asm16({ org: STAGE2_BASE });

  a.cli();
  a.xorRR(R16.ax, R16.ax);
  a.movSR(SREG.ds, R16.ax);
  a.movSR(SREG.es, R16.ax);
  a.movSR(SREG.ss, R16.ax);
  a.movRI(R16.sp, 0x7c00);          // stack below the (now dead) boot sector
  a.cld();
  a.movM8R8("drv", R8.dl);          // remember the boot drive (DL from stage 1)

  // --- print the stage-2 marker over COM1 ---
  a.movRI(R16.dx, COM1);
  a.movRL(R16.si, "msg_stage2");
  a.call("print_si");

  // --- A20: fast A20 gate via the system control port A (0x92) ---
  // Read-modify-write: set bit 1 (A20 enable), keep bit 0 (fast reset) clear.
  a.inALImm8(0x92);
  a.orALImm8(0x02);
  a.andALImm8(0xfe);
  a.outImmPort(0x92);
  a.movR8I(R8.al, 0xf1);            // ~10 us I/O delay via the POST port
  a.outImmPort(0x80);

  // --- A20 wrap test ---
  // Write P1 to 0x7DF0, then P2 through the 0x107DF0 alias. With A20 on, the
  // alias write lands above 1 MB and 0x7DF0 still holds P1; with A20 off it
  // wraps and 0x7DF0 holds P2. Restore the original word either way.
  a.movR16MRaw(A20_SCRATCH, R16.ax);
  a.push(R16.ax);
  a.movM16IRaw(A20_SCRATCH, 0x1234);
  a.movRI(R16.ax, A20_ALIAS_DS);
  a.movSR(SREG.ds, R16.ax);
  a.movM16IRaw(A20_ALIAS_OFF, 0x4321);
  a.xorRR(R16.ax, R16.ax);
  a.movSR(SREG.ds, R16.ax);
  a.movR16MRaw(A20_SCRATCH, R16.ax);
  a.pop(R16.bx);
  a.cmpR16Imm(R16.ax, 0x1234);
  a.jz("a20_on");
  a.stoRM16Raw(A20_SCRATCH, R16.bx);   // restore original (A20-off path)
  a.movRL(R16.si, "msg_a20_off");
  a.call("print_si");
  a.jmp("a20_done");
  a.label("a20_on");
  a.stoRM16Raw(A20_SCRATCH, R16.bx);   // restore original (A20-on path)
  a.movRL(R16.si, "msg_a20_on");
  a.call("print_si");
  a.label("a20_done");

  // --- memory map: INT 15h AX=E820 loop into ES:DI = 0x5000:0 ---
  a.xorRR(R16.bx, R16.bx);           // entry count
  a.xorRR32(R16.dx, R16.dx);         // EDX = continuation scanner = 0
  a.movRI(R16.ax, E820_BUFFER_SEG);
  a.movSR(SREG.es, R16.ax);
  a.xorRR(R16.di, R16.di);
  a.label("e820_loop");
  a.movEAXImm32(0xe820);
  a.movRI32(R16.cx, E820_ENTRY_SIZE);  // full 32-bit: ECX = buffer size
  a.int(0x15);
  a.jc("e820_done");                 // CF=1: error or finished
  a.cmpEAXImm32(SMAP_SIGNATURE);
  a.jne("e820_done");
  a.cmpR16Imm(R16.bx, E820_MAX_ENTRIES);
  a.jae("e820_done");                // buffer full
  a.addR16Imm(R16.di, E820_ENTRY_SIZE);
  a.incR16(R16.bx);
  a.orRR32(R16.dx, R16.dx);          // test EDX (scanner) for zero
  a.jz("e820_done");                 // last entry
  a.jmp("e820_loop");
  a.label("e820_done");
  a.movM8R8("e820_count", R8.bh);    // persist the count for the 64-bit tail

  // --- print "e820:<count hex>" ---
  a.movRI(R16.dx, COM1);
  a.movRL(R16.si, "msg_e820");
  a.call("print_si");
  a.movR8R8(R8.al, R8.bh);
  a.shrAL(4);
  a.andALImm8(0x0f);
  a.call("put_nibble");
  a.movR8R8(R8.al, R8.bl);
  a.andALImm8(0x0f);
  a.call("put_nibble");
  a.movRL(R16.si, "msg_crlf");
  a.call("print_si");

  // --- step 05: enter protected mode ---
  // NB: DS/ES/SS are deliberately NOT loaded here. A segment register loaded
  // in real mode keeps real-mode semantics in its hidden descriptor cache
  // (base = selector << 4) once CR0.PE flips; the data segments must be
  // reloaded from the GDT *after* the far jump, in 32-bit mode (see body32).
  a.lgdt("gdtr");
  a.cli();
  a.movEAXCR(0);                     // mov eax, cr0
  a.orEAXImm32(1);                   // or eax, 1 (PE)
  a.movCREAX(0);                     // mov cr0, eax
  a.jmpFarImm(SEL_CODE32, pm32At);   // the far jump flushes the PM pipeline
  a.label("pm_fail");
  a.cli();
  a.hlt();
  a.jmp("pm_fail");

  // --- print_si: NUL-terminated string at DS:SI over COM1 (clobbers AX) ---
  a.label("print_si");
  a.lodsb();
  a.orR8R8(R8.al, R8.al);
  a.jz("print_si_ret");
  a.outDxAl();
  a.jmp("print_si");
  a.label("print_si_ret");
  a.ret();

  // --- put_nibble: print AL (0-15) as one hex digit ---
  a.label("put_nibble");
  a.cmpALImm8(10);
  a.jae("put_nibble_sub");
  a.addALImm8(48);                   // '0'
  a.outDxAl();
  a.ret();
  a.label("put_nibble_sub");
  a.addALImm8(0x37);                 // 'A' - 10
  a.outDxAl();
  a.ret();

  // --- data: GDTR then GDT (adjacent: gdtr.base = the GDT's address) ---
  a.label("gdtr");
  a.dw(GDT_DESCRIPTORS.length * 8 - 1);   // limit = table size - 1
  a.dd(a.here + 4);                        // base = address of the GDT below
  a.label("gdt");
  a.db(...encodeGdt(GDT_DESCRIPTORS));

  // --- messages ---
  a.label("drv").db(0);
  a.label("e820_count").db(0);
  a.label("msg_stage2").asciz(`${STAGE2_MARKER}\r\n`);
  a.label("msg_a20_on").asciz(`${A20_ON}\r\n`);
  a.label("msg_a20_off").asciz(`${A20_OFF}\r\n`);
  a.label("msg_e820").asciz(E820_MARKER);
  a.label("msg_crlf").asciz("\r\n");

  return {
    bytes: a.finish(),
    drvAt: STAGE2_BASE + a.labelOffset("drv"),
    e820CountAt: STAGE2_BASE + a.labelOffset("e820_count"),
  };
}

/** 32-bit body: reloads the data segments from the GDT, prints the PM marker,
 *  then runs the step-06 PML4 bootstrap and far-jumps into 64-bit mode.
 *  `org` must be the body's absolute runtime address so that label-based
 *  operands resolve to linear addresses; `long64At` is the 64-bit entry. */
function buildBody32(org: number, long64At: number): Uint8Array {
  const a = new Asm32({ org });

  // Reload the data segments from the GDT now that we are in protected mode
  // (a real-mode-loaded DS would still address through base = selector << 4).
  // sreg codes: es=0, ss=2, ds=3; operand is ax (register code 0).
  a.movAXImm16(SEL_DATA32);          // mov ax, SEL_DATA32
  a.movSR(3, R32.eax);               // mov ds, ax
  a.movSR(0, R32.eax);               // mov es, ax
  a.movSR(2, R32.eax);               // mov ss, ax

  // --- print the PM marker over COM1 ---
  a.movRI(R32.edx, COM1);
  a.movRILabel(R32.esi, "msg_pm32");
  a.label("print_loop");
  a.lodsb();
  a.orALImm8(0);                     // ZF test (or al, 0)
  a.jz("print_done");
  a.outDxAl();
  a.jmp("print_loop");
  a.label("print_done");

  // --- step 06: PML4 bootstrap -------------------------------------------
  // PML4[0] -> PDPT, PDPT[0] -> PD; then fill the PD with 256 2 MiB large
  // pages identity-mapping the first 512 MiB (covers stage 2, the page
  // tables themselves, the E820 buffer and BootInfo).
  a.movM32ImmRaw(PML4, PDPT | PWT);
  a.movM32ImmRaw(PDPT, PD | PWT);
  a.movRI(R32.edi, PD);
  a.xorRR(R32.eax, R32.eax);
  a.label("pd_loop");
  a.movRR(R32.edx, R32.eax);
  a.shlRI(R32.edx, 21);              // i * 2 MiB
  a.orRImm32(R32.edx, PD_ENTRY_FLAGS);
  a.stoRM32(R32.edi, R32.edx);       // PD[i]
  a.addRI(R32.edi, 8);
  a.incR(R32.eax);
  a.cmpEAXImm32(PD_MAP_ENTRIES);
  a.jl("pd_loop");

  // Enable paging: CR4.PAE, CR3 = PML4, EFER.LME, then CR0.PG last. The far
  // jump into the 64-bit code descriptor synchronizes the mode switch.
  a.movRNCR(R32.eax, 4);             // mov eax, cr4
  a.orEAXImm32(CR4_PAE);
  a.movCRN(4, R32.eax);              // mov cr4, eax
  a.movRI(R32.eax, PML4);
  a.movCRN(3, R32.eax);              // mov cr3, eax
  a.movECXImm32(EFER_MSR);
  a.rdmsr();                         // edx:eax = EFER
  a.orEAXImm32(EFER_LME);
  a.wrmsr();
  a.movRNCR(R32.eax, 0);             // mov eax, cr0
  a.orEAXImm32(CR0_PG);
  a.movCRN(0, R32.eax);              // mov cr0, eax
  a.jmpFarImm(SEL_CODE64, long64At); // enter long mode
  a.label("lm_fail");
  a.cli();
  a.hlt();
  a.jmp("lm_fail");

  a.label("msg_pm32").asciz(`${PM32_MARKER}\r\n`);
  return a.finish();
}

/** 64-bit body (the "kmain" stub): fills BootInfo at BOOTINFO_ADDR, prints
 *  the kmain marker over COM1 and parks. The real TSK kernel (step 11) will
 *  replace the park with a jump to the kernel entry point, passing
 *  &BootInfo per the boot contract (spec/01).
 *  `drvAt` / `e820CountAt` are the absolute addresses of the bytes body16
 *  saved; with rcx = 0 they are read through [rcx + disp32]. */
function buildBody64(org: number, drvAt: number, e820CountAt: number): Uint8Array {
  const a = new Asm64({ org });

  a.cld();
  a.xorRR(R64.rax, R64.rax);
  a.xorRR(R64.rcx, R64.rcx);         // rcx = 0: [rcx+disp32] = absolute address

  // --- fill BootInfo: zero the whole struct, then write the known fields ---
  for (let off = 0; off < BOOTINFO_SIZE; off += 8) {
    a.movRM32(R64.rcx, BOOTINFO_ADDR + off, R64.rax);
  }
  a.movR64Imm(R64.rax, BOOTINFO_MAGIC);
  a.movRM32(R64.rcx, BOOTINFO_ADDR + BOOTINFO_FIELDS.magic, R64.rax);
  a.movR64Imm(R64.rax, E820_BUFFER_LIN);
  a.movRM32(R64.rcx, BOOTINFO_ADDR + BOOTINFO_FIELDS.memmapPtr, R64.rax);
  // memmapCount = the E820 entry count body16 saved (zero-extended via rax).
  a.xorRR(R64.rax, R64.rax);
  a.movR8M32(R64.rcx, e820CountAt, R8.al);
  a.movRM32(R64.rcx, BOOTINFO_ADDR + BOOTINFO_FIELDS.memmapCount, R64.rax);
  // bootDrive = the INT 13h drive number body16 saved.
  a.xorRR(R64.rax, R64.rax);
  a.movR8M32(R64.rcx, drvAt, R8.al);
  a.stoRM8M32(R64.rcx, BOOTINFO_ADDR + BOOTINFO_FIELDS.bootDrive, R8.al);

  // --- print the kmain marker over COM1 ---
  a.movR32Imm(R64.rdx, COM1);         // mov edx, COM1 (zero-extends to rdx)
  a.movR64Label(R64.rsi, "msg_kmain");
  a.label("print64");
  a.lodsb();                         // [DS:RSI]; DS base is forced to 0 in long mode
  a.testR8R8(R8.al, R8.al);          // ZF test (test al, al — `test al, 0` would
                                     // always set ZF)
  a.jz("kmain64_done");
  a.outDxAl();
  a.jmp("print64");
  a.label("kmain64_done");

  // Park. Interrupts stay off (no IDT yet); the real kernel takes over here.
  a.label("kmain64_loop");
  a.cli();
  a.hlt();
  a.jmp("kmain64_loop");

  a.label("msg_kmain").asciz(`${KMAIN_MARKER}\r\n`);
  return a.finish();
}

export interface Stage2Image {
  /** Raw stage-2 image, to be loaded at 0x7E00 (linear STAGE2_BASE). */
  bytes: Uint8Array;
  /** Number of 512-byte sectors stage 2 occupies on disk. */
  sectors: number;
  /** Absolute address of the 32-bit entry point (end of the 16-bit body). */
  pm32At: number;
  /** Absolute address of the 64-bit entry point (end of the 32-bit body). */
  long64At: number;
}

/** Build the stage-2 image.
 *
 *  Multiple passes: body16 is measured with a placeholder far-jump target
 *  (instruction lengths do not depend on it), then body32 is measured with a
 *  placeholder 64-bit target, and finally all three bodies are emitted with
 *  the real addresses. Every far jump is fixed-width, so the lengths are
 *  stable across passes — the assertions below enforce that. */
export function buildStage2Image(): Stage2Image {
  const probe = buildBody16(0);
  const pm32At = STAGE2_BASE + probe.bytes.length;
  const b32probe = buildBody32(pm32At, 0);
  const long64At = pm32At + b32probe.length;
  const b32 = buildBody32(pm32At, long64At);
  if (b32.length !== b32probe.length) {
    throw new Error(`body32 length changed between passes: ${b32probe.length} -> ${b32.length}`);
  }
  const b16 = buildBody16(pm32At);
  if (b16.bytes.length !== probe.bytes.length) {
    throw new Error(`body16 length changed between passes: ${probe.bytes.length} -> ${b16.bytes.length}`);
  }
  const b64 = buildBody64(long64At, b16.drvAt, b16.e820CountAt);
  const bytes = new Uint8Array(b16.bytes.length + b32.length + b64.length);
  bytes.set(b16.bytes, 0);
  bytes.set(b32, b16.bytes.length);
  bytes.set(b64, b16.bytes.length + b32.length);
  if (bytes.length > 32 * 1024) throw new Error(`stage 2 is ${bytes.length} B, exceeds 32 KiB`);
  return { bytes, sectors: Math.ceil(bytes.length / 512), pm32At, long64At };
}