import { test } from "node:test";
import assert from "node:assert/strict";
import { Asm64, R64, R32X, R16, R8X, SREG, M64 } from "../tools/asm/long64.ts";
import {
  buildBootstrapPageTables, HUGE_PAGE_SIZE, PAGE_TABLE_ENTRIES, PDPT_HIGHER_HALF_INDEX, PML4_DIRECT_MAP_INDEX,
  PML4_HIGHER_HALF_INDEX, PTE_ACCESSED, PTE_DIRTY, PTE_HUGE, PTE_PRESENT, PTE_WRITABLE, readEntry, translate,
} from "../tools/cpu/paging.ts";
import {
  BOOTINFO_BOOT_DRIVE_OFF, BOOTINFO_CMDLINE_PTR_OFF, BOOTINFO_FB_ADDR_OFF, BOOTINFO_FB_BPP_OFF,
  BOOTINFO_FB_HEIGHT_OFF, BOOTINFO_FB_PITCH_OFF, BOOTINFO_FB_WIDTH_OFF, BOOTINFO_INITRD_BASE_OFF,
  BOOTINFO_INITRD_SIZE_OFF, BOOTINFO_MAGIC, BOOTINFO_MAGIC_OFF, BOOTINFO_MEMMAP_COUNT_OFF,
  BOOTINFO_MEMMAP_PTR_OFF, BOOTINFO_RSDP_OFF, BOOTINFO_SIZE, E820_USABLE, MEMMAP_ENTRY_SIZE,
  decodeBootInfo, encodeBootInfo, type BootInfo,
} from "../kernel/abi/bootinfo.ts";
import { DIRECT_MAP_BASE, KERNEL_VIRTUAL_BASE } from "../kernel/abi/address-space.ts";
import { buildStage2 } from "../boot/stage2/stage2.ts";
import { buildKernel } from "../kernel/kmain.ts";
import { KERNEL_ENTRY_VADDR } from "../boot/stage2/long64.ts";
import { buildBootImage } from "../tools/image/build.ts";
import { dumpPhysical, expectSerial, qemuAvailable } from "../tools/qemu/run.ts";
import {
  BOOTINFO_ADDR, KERNEL_LBA, KERNEL_LOAD_ADDR, MEMMAP_ADDR, PD_ADDR, PDPT_ADDR, PML4_ADDR, SECTOR_SIZE,
} from "../boot/layout.ts";
import {
  MARKER_A20, MARKER_E820, MARKER_HALT, MARKER_KERNEL, MARKER_KMAIN, MARKER_LONG64, MARKER_PM32,
  MARKER_STAGE1, MARKER_STAGE2,
} from "../boot/markers.ts";

const ALL_MARKERS = [
  MARKER_STAGE1, MARKER_STAGE2, MARKER_A20, MARKER_E820, MARKER_KERNEL, MARKER_PM32, MARKER_LONG64,
  MARKER_KMAIN, MARKER_HALT,
];
const hex = (v: bigint | number, digits: number): string => v.toString(16).padStart(digits, "0");

test("step 06: the 64-bit assembler mode encodes long-mode instructions", () => {
  const a = new Asm64({ org: 0x100000 });
  a.label("entry");
  a.movRI(R64.rax, 0x1122334455667788n);          // movabs rax, imm64
  a.movRM64(R64.rcx, M64.rip("entry"));            // mov rcx, [rip + entry]
  a.leaR64(R64.rsi, M64.rip("entry"));             // lea rsi, [rip + entry]
  a.movMR64(M64.base(R64.rdi, 8), R64.rax);        // mov [rdi + 8], rax
  a.movzxR64M16(R64.rax, M64.base(R64.rdi, 0x10)); // movzx rax, word ptr [rdi + 0x10]
  a.movR32I(R32X.r9d, 0x1234);                     // mov r9d, 0x1234
  a.movR32I(R32X.eax, 0x10);                       // mov eax, 0x10
  a.movSR(SREG.ds, R16.ax);                        // mov ds, ax
  a.movFromCR(3, R64.rax);                         // mov rax, cr3
  a.movToCR(R64.rax, 3);                           // mov cr3, rax
  a.rolRI(R64.rax, 4);                             // rol rax, 4
  a.addRR(R64.r8, R64.r9);                         // add r8, r9
  a.pushR(R64.r12);                                // push r12
  a.popR(R64.r12);                                 // pop r12
  a.callR(R64.rax);                                // call rax
  a.iretq();                                       // iretq
  a.syscall();                                     // syscall
  a.sysretq();                                     // sysretq
  assert.deepEqual(
    [...a.finish()],
    [
      0x48, 0xb8, 0x88, 0x77, 0x66, 0x55, 0x44, 0x33, 0x22, 0x11,
      0x48, 0x8b, 0x0d, 0xef, 0xff, 0xff, 0xff, // rip - 0x11 -> entry
      0x48, 0x8d, 0x35, 0xe8, 0xff, 0xff, 0xff, // rip - 0x18 -> entry
      0x48, 0x89, 0x47, 0x08,
      0x48, 0x0f, 0xb7, 0x47, 0x10,
      0x41, 0xb9, 0x34, 0x12, 0x00, 0x00,
      0xb8, 0x10, 0x00, 0x00, 0x00,
      0x8e, 0xd8,
      0x48, 0x0f, 0x20, 0xd8,                         // REX.W + 0F 20 /r (Intel SDM)
      0x48, 0x0f, 0x22, 0xd8,                         // REX.W + 0F 22 /r
      0x48, 0xc1, 0xc0, 0x04,
      0x4d, 0x01, 0xc8,
      0x41, 0x54,
      0x41, 0x5c,
      0xff, 0xd0,
      0x48, 0xcf,
      0x0f, 0x05,
      0x48, 0x0f, 0x07,
    ],
  );
  assert.throws(() => new Asm64({ org: 0 }).pushSreg(SREG.ds), /long mode/);
});

test("step 06: the bootstrap page tables map identity, direct map and the higher half", () => {
  const t = buildBootstrapPageTables();
  const table = PTE_PRESENT | PTE_WRITABLE;
  const present = (page: Uint8Array): number[] =>
    [...Array(PAGE_TABLE_ENTRIES).keys()].filter((i) => (readEntry(page, i) & PTE_PRESENT) !== 0n);

  assert.deepEqual(present(t.pml4), [0, PML4_DIRECT_MAP_INDEX, PML4_HIGHER_HALF_INDEX]);
  assert.deepEqual(present(t.pdpt), [0, PDPT_HIGHER_HALF_INDEX]);
  assert.equal(present(t.pd).length, PAGE_TABLE_ENTRIES);
  for (const i of [0, PML4_DIRECT_MAP_INDEX, PML4_HIGHER_HALF_INDEX]) {
    assert.equal(readEntry(t.pml4, i), BigInt(PDPT_ADDR) | table);
  }
  assert.equal(readEntry(t.pdpt, 0), BigInt(PD_ADDR) | table);
  assert.equal(readEntry(t.pdpt, PDPT_HIGHER_HALF_INDEX), BigInt(PD_ADDR) | table);
  for (let i = 0; i < PAGE_TABLE_ENTRIES; i++) {
    assert.equal(readEntry(t.pd, i), BigInt(i) * HUGE_PAGE_SIZE | table | PTE_HUGE);
  }

  // identity: the first GiB, and nothing above it
  assert.equal(translate(t, 0x0n), 0x0n);
  assert.equal(translate(t, BigInt(KERNEL_LOAD_ADDR)), BigInt(KERNEL_LOAD_ADDR));
  assert.equal(translate(t, 0x3fff_ffffn), 0x3fff_ffffn);
  assert.equal(translate(t, 0x4000_0000n), null);
  // direct map of the same GiB
  assert.equal(translate(t, DIRECT_MAP_BASE + BigInt(PML4_ADDR)), BigInt(PML4_ADDR));
  assert.equal(translate(t, DIRECT_MAP_BASE + 0x3fff_ffffn), 0x3fff_ffffn);
  assert.equal(translate(t, DIRECT_MAP_BASE + 0x4000_0000n), null);
  // higher-half kernel window, and the hole below it
  assert.equal(translate(t, KERNEL_VIRTUAL_BASE), 0x0n);
  assert.equal(translate(t, KERNEL_ENTRY_VADDR), BigInt(KERNEL_LOAD_ADDR));
  assert.equal(translate(t, KERNEL_VIRTUAL_BASE + 0x3fff_ffffn), 0x3fff_ffffn);
  assert.equal(translate(t, KERNEL_VIRTUAL_BASE + 0x4000_0000n), null);
  assert.equal(translate(t, KERNEL_VIRTUAL_BASE - 1n), null);
  // canonical user space is not mapped
  assert.equal(translate(t, 0x0000_7fff_ffff_ffffn), null);
});

test("step 06: BootInfo is a stable 88-byte little-endian ABI", () => {
  assert.equal(BOOTINFO_SIZE, 88);
  const zero = encodeBootInfo({
    magic: BOOTINFO_MAGIC, memmapPtr: 0n, memmapCount: 0n,
    fb: { addr: 0n, width: 0, height: 0, pitch: 0, bpp: 0 },
    rsdp: 0n, initrdBase: 0n, initrdSize: 0n, cmdlinePtr: 0n, bootDrive: 0n,
  });
  assert.equal(Buffer.from(zero.subarray(0, 8)).toString("latin1"), "TSOSBOOT");
  assert.ok(zero.subarray(8).every((b) => b === 0));
  const info: BootInfo = {
    magic: BOOTINFO_MAGIC,
    memmapPtr: 0x10000n,
    memmapCount: 7n,
    fb: { addr: 0xfd000000n, width: 1024, height: 768, pitch: 4096, bpp: 32 },
    rsdp: 0xf58e0n,
    initrdBase: 0x200000n,
    initrdSize: 0x1234n,
    cmdlinePtr: 0x8234n,
    bootDrive: 0x80n,
  };
  const bytes = encodeBootInfo(info);
  assert.equal(bytes.length, BOOTINFO_SIZE);
  assert.deepEqual(decodeBootInfo(bytes), info);
  const view = new DataView(bytes.buffer);
  assert.equal(view.getBigUint64(BOOTINFO_MAGIC_OFF, true), BOOTINFO_MAGIC);
  assert.equal(view.getBigUint64(BOOTINFO_MEMMAP_PTR_OFF, true), 0x10000n);
  assert.equal(view.getBigUint64(BOOTINFO_MEMMAP_COUNT_OFF, true), 7n);
  assert.equal(view.getBigUint64(BOOTINFO_FB_ADDR_OFF, true), 0xfd000000n);
  assert.equal(view.getUint32(BOOTINFO_FB_WIDTH_OFF, true), 1024);
  assert.equal(view.getUint32(BOOTINFO_FB_HEIGHT_OFF, true), 768);
  assert.equal(view.getUint32(BOOTINFO_FB_PITCH_OFF, true), 4096);
  assert.equal(view.getUint32(BOOTINFO_FB_BPP_OFF, true), 32);
  assert.equal(view.getBigUint64(BOOTINFO_RSDP_OFF, true), 0xf58e0n);
  assert.equal(view.getBigUint64(BOOTINFO_INITRD_BASE_OFF, true), 0x200000n);
  assert.equal(view.getBigUint64(BOOTINFO_INITRD_SIZE_OFF, true), 0x1234n);
  assert.equal(view.getBigUint64(BOOTINFO_CMDLINE_PTR_OFF, true), 0x8234n);
  assert.equal(view.getBigUint64(BOOTINFO_BOOT_DRIVE_OFF, true), 0x80n);
  assert.throws(() => encodeBootInfo({ ...info, memmapCount: -1n }), /u64/);
  assert.throws(() => encodeBootInfo({ ...info, fb: { ...info.fb, bpp: -1 } }), /u32/);
  assert.throws(() => decodeBootInfo(bytes.subarray(0, 87)), /needs 88 bytes/);
});

test("step 06: stage 2 holds the long-mode switch and the image holds the kernel entry", () => {
  const img = buildBootImage();
  const s2 = buildStage2({ kernelSectors: img.kernelSectors });
  for (const label of ["enter_long_mode", "build_page_tables", "long64_entry", "long64_cmdline"]) {
    assert.ok(s2.symbols.has(label), `stage 2 must define ${label}`);
  }
  assert.equal(s2.symbols.get("gdt_ptr")! < s2.symbols.get("long64_entry")!, true);

  const kernel = buildKernel();
  assert.equal(kernel.symbols.get("kmain"), KERNEL_LOAD_ADDR);
  assert.ok(Buffer.from(kernel.bytes).toString("latin1").includes(MARKER_KMAIN));
  assert.equal(img.kernelSectors, Math.ceil(kernel.bytes.length / SECTOR_SIZE));
  assert.deepEqual(img.bytes.subarray(KERNEL_LBA * SECTOR_SIZE, KERNEL_LBA * SECTOR_SIZE + kernel.bytes.length), kernel.bytes);
  assert.equal(KERNEL_ENTRY_VADDR, KERNEL_VIRTUAL_BASE + BigInt(KERNEL_LOAD_ADDR));
});

const qemu = qemuAvailable();

test("step 06: boots in QEMU into long mode and kmain reads its BootInfo", { skip: !qemu && "QEMU is not installed" }, async () => {
  const img = buildBootImage();
  const serial = await expectSerial(img.bytes, ALL_MARKERS, { timeoutMs: 10000 });
  assert.doesNotMatch(serial, /failed|error|unsupported|bad-magic/);

  const entries = [...serial.matchAll(/E820 base=0x([0-9a-f]{16}) len=0x([0-9a-f]{16}) type=0x([0-9a-f]{8})/g)];
  const usable = entries.filter((m) => Number.parseInt(m[3], 16) === E820_USABLE).reduce((s, m) => s + BigInt(`0x${m[2]}`), 0n);
  // the kernel's first qword read through the higher half, PML4[0] read through the direct map
  const first = new DataView(buildKernel().bytes.buffer).getBigUint64(0, true);
  // (the CPU sets the accessed bit of PML4[0] when it walks the identity map)
  const pml4e0 = BigInt(PDPT_ADDR) | 3n;
  assert.match(serial, new RegExp(`TSOS:long64 hi=0x${hex(first, 16)} dm=0x(?:${hex(pml4e0, 16)}|${hex(pml4e0 | PTE_ACCESSED, 16)})\\r\\n`));
  // kmain sums the usable memory itself, from BootInfo.memmapPtr/memmapCount
  assert.match(serial, new RegExp(`TSOS:kmain memmap=0x${hex(entries.length, 16)} usable=0x${hex(usable, 16)} drive=0x${hex(0x80n, 16)}\\r\\n`));
});

test("step 06: the booted guest's page tables and BootInfo match the reference model", { skip: !qemu && "QEMU is not installed" }, async () => {
  const img = buildBootImage();
  const s2 = buildStage2({ kernelSectors: img.kernelSectors });
  const { serial, dumps } = await dumpPhysical(
    img.bytes,
    [
      { addr: PML4_ADDR, length: 3 * 4096 },
      { addr: BOOTINFO_ADDR, length: BOOTINFO_SIZE },
      { addr: MEMMAP_ADDR, length: 64 * MEMMAP_ENTRY_SIZE },
    ],
    { untilSerial: MARKER_HALT, timeoutMs: 10000 },
  );

  const t = buildBootstrapPageTables();
  const tables = new Uint8Array(3 * 4096);
  tables.set(t.pml4, 0);
  tables.set(t.pdpt, 4096);
  tables.set(t.pd, 8192);
  // The CPU sets the accessed (and, on writes, dirty) bits as it walks, so
  // compare everything else bit for bit.
  const mask = ~(PTE_ACCESSED | PTE_DIRTY);
  for (let i = 0; i < tables.length; i += 8) {
    assert.equal(
      readEntry(dumps[0], i / 8) & mask,
      readEntry(tables, i / 8) & mask,
      `page-table entry ${i / 8} at 0x${hex(PML4_ADDR + i, 4)}`,
    );
  }

  const count = Number.parseInt(/TSOS:e820 entries=0x([0-9a-f]{4})/.exec(serial)![1], 16);
  const bootDrive = BigInt(`0x${/drive=0x([0-9a-f]{16})/.exec(serial)![1]}`);
  const expected: BootInfo = {
    magic: BOOTINFO_MAGIC,
    memmapPtr: BigInt(MEMMAP_ADDR),
    memmapCount: BigInt(count),
    fb: { addr: 0n, width: 0, height: 0, pitch: 0, bpp: 0 },
    rsdp: 0n,
    initrdBase: 0n,
    initrdSize: 0n,
    cmdlinePtr: BigInt(s2.symbols.get("long64_cmdline")!),
    bootDrive,
  };
  assert.deepEqual(dumps[1], encodeBootInfo(expected), "BootInfo in guest memory");
  assert.equal(decodeBootInfo(dumps[1]).magic, BOOTINFO_MAGIC);

  // the stored map is exactly what stage 2 printed
  const map = dumps[2].subarray(0, count * MEMMAP_ENTRY_SIZE);
  const printed = [...serial.matchAll(/E820 base=0x([0-9a-f]{16}) len=0x([0-9a-f]{16}) type=0x([0-9a-f]{8}) attrs=0x([0-9a-f]{8})/g)];
  assert.equal(printed.length, count);
  const view = new DataView(map.buffer, map.byteOffset, map.byteLength);
  printed.forEach((m, i) => {
    assert.equal(view.getBigUint64(i * MEMMAP_ENTRY_SIZE, true), BigInt(`0x${m[1]}`), `entry ${i} base`);
    assert.equal(view.getBigUint64(i * MEMMAP_ENTRY_SIZE + 8, true), BigInt(`0x${m[2]}`), `entry ${i} length`);
    assert.equal(view.getUint32(i * MEMMAP_ENTRY_SIZE + 16, true), Number.parseInt(m[3], 16), `entry ${i} type`);
    assert.equal(view.getUint32(i * MEMMAP_ENTRY_SIZE + 20, true), Number.parseInt(m[4], 16), `entry ${i} attrs`);
  });
});
