// Step 06 — long mode: PML4 bootstrap, 64-bit assembler mode (spec/02 §2.1,
// spec/03). Verifies the BootInfo ABI, the new prot32/long64 encodings
// (byte-exact against hand-decoded SDM forms), and that the stage-2 image
// carries a complete paging bootstrap ending in a far jump to the code64
// descriptor. The QEMU-gated test asserts the full marker sequence.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildStage2Image, STAGE2_BASE, PM32_MARKER, KMAIN_MARKER,
  PML4, PDPT, PD, PD_MAP_ENTRIES, PD_ENTRY_FLAGS, E820_BUFFER_LIN,
} from "../boot/stage2/stage2.ts";
import {
  GDT_NULL, GDT_CODE32, GDT_DATA32, GDT_CODE64, SEL_CODE64, encodeGdt,
} from "../boot/stage2/gdt.ts";
import { Asm32, R32 } from "../tools/asm/prot32.ts";
import { Asm64, R64, R8 } from "../tools/asm/long64.ts";
import {
  BOOTINFO_ADDR, BOOTINFO_MAGIC, BOOTINFO_SIZE, BOOTINFO_FIELDS,
} from "../kernel/abi/bootinfo.ts";
import { buildLoaderBootSector } from "../boot/stage1/loader.ts";
import { bootImage, qemuAvailable } from "../tools/qemu/run.ts";

function indexOf(hay: Uint8Array, needle: Uint8Array): number {
  outer: for (let i = 0; i + needle.length <= hay.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (hay[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

const hex = (b: Uint8Array): string =>
  Buffer.from(b).toString("hex").replace(/(..)/g, "$1 ").trim();

test("step 06: BootInfo ABI layout is stable", () => {
  const f = BOOTINFO_FIELDS;
  // Field order and offsets (spec/03: magic, memmapPtr, memmapCount,
  // fb{addr,w,h,pitch,bpp}, rsdp, initrdBase, initrdSize, cmdlinePtr, bootDrive).
  assert.equal(f.magic, 0);
  assert.equal(f.memmapPtr, 8);
  assert.equal(f.memmapCount, 16);
  assert.equal(f.fbAddr, 24);
  assert.equal(f.fbW, 32);
  assert.equal(f.fbH, 36);
  assert.equal(f.fbPitch, 40);
  assert.equal(f.fbBpp, 44);
  assert.equal(f.rsdp, 48);
  assert.equal(f.initrdBase, 56);
  assert.equal(f.initrdSize, 64);
  assert.equal(f.cmdlinePtr, 72);
  assert.equal(f.bootDrive, 80);
  // The u32 framebuffer sub-struct is contiguous, and everything fits.
  assert.equal(f.fbW + 4, f.fbH);
  assert.equal(f.fbH + 4, f.fbPitch);
  assert.equal(f.fbPitch + 4, f.fbBpp);
  assert.equal(f.fbBpp + 4, f.rsdp);
  assert.equal(BOOTINFO_SIZE, 88);
  assert.equal(BOOTINFO_SIZE % 8, 0, "struct must be u64-aligned");
  assert.ok(f.bootDrive + 1 <= BOOTINFO_SIZE);
  // Magic: ASCII "TSOSBI" in the first six bytes, little-endian u64.
  const magicBytes = Buffer.alloc(8);
  magicBytes.writeBigUInt64LE(BigInt(BOOTINFO_MAGIC));
  assert.equal(magicBytes.toString("ascii", 0, 6), "TSOSBI");
  assert.equal(magicBytes[6], 0);
  assert.equal(magicBytes[7], 0);
  // The loader writes it at the fixed address.
  assert.ok(BOOTINFO_ADDR >= 0x1000 && BOOTINFO_ADDR < 0x7e00,
    "BOOTINFO_ADDR must sit below stage 2");
});

test("step 06: prot32 paging-bootstrap encodings are byte-exact", () => {
  const a = new Asm32({ org: 0 });
  a.movM32ImmRaw(PML4, PDPT | 3);      // mov dword [0x3000], 0x4003
  a.movM32ImmRaw(PDPT, PD | 3);        // mov dword [0x4000], 0x5003
  a.movRI(R32.edi, PD);                // BF 00 50 00 00
  a.xorRR(R32.eax, R32.eax);           // 31 C0
  a.label("pd");
  a.movRR(R32.edx, R32.eax);           // 89 C2
  a.shlRI(R32.edx, 21);                // C1 E2 15
  a.orRImm32(R32.edx, PD_ENTRY_FLAGS); // 81 CA 83 00 00 00
  a.stoRM32(R32.edi, R32.edx);         // 89 17  (mov [edi], edx)
  a.addRI(R32.edi, 8);                 // 83 C7 08
  a.incR(R32.eax);                     // FF C0
  a.cmpEAXImm32(PD_MAP_ENTRIES);       // 3D 00 01 00 00
  a.jl("pd");                          // 7C FB
  // CR4.PAE, CR3 = PML4, EFER.LME, CR0.PG, far jump to code64.
  a.movRNCR(R32.eax, 4);               // 0F 20 E0
  a.orEAXImm32(0x20);                  // 0D 20 00 00 00
  a.movCRN(4, R32.eax);                // 0F 22 E0
  a.movRI(R32.eax, PML4);              // B8 00 30 00 00
  a.movCRN(3, R32.eax);                // 0F 22 D8
  a.movECXImm32(0xc0000080);           // B9 80 00 00 C0
  a.rdmsr();                           // 0F 30
  a.orEAXImm32(0x100);                 // 0D 00 01 00 00
  a.wrmsr();                           // 0F 32
  a.movRNCR(R32.eax, 0);               // 0F 20 C0
  a.orEAXImm32(0x80000000);            // 0D 00 00 00 80
  a.movCRN(0, R32.eax);                // 0F 22 C0
  a.jmpFarImm(SEL_CODE64, 0x2000);     // EA 00 20 00 00 18 00
  assert.equal(hex(a.finish()), [
    "c7 05 00 30 00 00 03 40 00 00",
    "c7 05 00 40 00 00 03 50 00 00",
    "bf 00 50 00 00", "31 c0",
    "89 c2", "c1 e2 15", "81 ca 83 00 00 00", "89 17", "83 c7 08",
    "ff c0", "3d 00 01 00 00", "7c e7",
    "0f 20 e0", "0d 20 00 00 00", "0f 22 e0",
    "b8 00 30 00 00", "0f 22 d8",
    "b9 80 00 00 c0", "0f 30", "0d 00 01 00 00", "0f 32",
    "0f 20 c0", "0d 00 00 00 80", "0f 22 c0",
    "ea 00 20 00 00 18 00",
  ].join(" "));
});

test("step 06: long64 encodings are byte-exact", () => {
  const a = new Asm64({ org: 0 });
  a.cld();                             // FC
  a.xorRR(R64.rax, R64.rax);           // 48 31 C0
  a.xorRR(R64.rcx, R64.rcx);           // 48 31 C9
  a.movRM32(R64.rcx, BOOTINFO_ADDR, R64.rax);   // 48 89 81 00 70 00 00
  a.movR64Imm(R64.rax, BOOTINFO_MAGIC);         // 48 B8 54 53 4F 53 42 49 00 00
  a.movR8M32(R64.rcx, 0x7f07, R8.al);           // 40 8A 81 07 7F 00 00
  a.stoRM8M32(R64.rcx, BOOTINFO_ADDR + BOOTINFO_FIELDS.bootDrive, R8.al);
  a.movR32Imm(R64.rdx, 0x3f8);         // BA F8 03 00 00
  a.testR8R8(R8.al, R8.al);           // 84 C0  (test al, al)
  a.lodsb();                           // AC
  a.outDxAl();                         // EE
  a.cli();                             // FA
  a.hlt();                             // F4
  // Label-based 64-bit immediate: fixup patches the low 4 bytes.
  a.label("msg");
  a.asciz("hi");
  a.movR64Label(R64.rsi, "msg");       // 48 BE <offset as imm64>
  assert.equal(hex(a.finish()), [
    "fc",
    "48 31 c0", "48 31 c9",
    "48 89 81 00 70 00 00",
    "48 b8 54 53 4f 53 42 49 00 00",
    "40 8a 81 07 7f 00 00",
    "40 88 81 50 70 00 00",
    "ba f8 03 00 00", "84 c0", "ac", "ee", "fa", "f4",
    "68 69 00",                     // asciz "hi" — the msg bytes themselves
    "48 be 31 00 00 00 00 00 00 00",   // movabs rsi, msg (offset 0x31)
  ].join(" "));
});

test("step 06: stage 2 carries the complete long-mode bootstrap", () => {
  const s2 = buildStage2Image();
  const b = s2.bytes;

  // 64-bit entry: cld; xor rax,rax; xor rcx,rcx (the BootInfo-fill preamble).
  const off = s2.long64At - STAGE2_BASE;
  assert.ok(off > 0 && off < b.length, "long64At outside the image");
  assert.deepEqual(
    [...b.subarray(off, off + 1 + 3 + 3)],
    [0xfc, 0x48, 0x31, 0xc0, 0x48, 0x31, 0xc9],
    "long64At does not point at the 64-bit body's preamble",
  );

  // Page-table seeds: PML4[0] = PDPT|3 and PDPT[0] = PD|3.
  assert.ok(indexOf(b, Uint8Array.from([0xc7, 0x05, 0x00, 0x30, 0x00, 0x00, 0x03, 0x40, 0x00, 0x00])) >= 0,
    "PML4[0] seed not found");
  assert.ok(indexOf(b, Uint8Array.from([0xc7, 0x05, 0x00, 0x40, 0x00, 0x00, 0x03, 0x50, 0x00, 0x00])) >= 0,
    "PDPT[0] seed not found");

  // Far jump into long mode: EA <long64At LE32> 18 00.
  const fj = Uint8Array.from([
    0xea,
    s2.long64At & 0xff, (s2.long64At >> 8) & 0xff, (s2.long64At >> 16) & 0xff, (s2.long64At >> 24) & 0xff,
    0x18, 0x00,
  ]);
  assert.ok(indexOf(b, fj) >= 0, "far jump to code64 not found");

  // The GDT now has 4 descriptors and the GDTR limit says so.
  const gdt = encodeGdt([GDT_NULL, GDT_CODE32, GDT_DATA32, GDT_CODE64]);
  const g = indexOf(b, gdt);
  assert.ok(g >= 6, "4-descriptor GDT not found in stage 2");
  assert.equal(b[g - 6] | (b[g - 5] << 8), gdt.length - 1, "GDTR limit != 4*8-1");

  // The E820 count is persisted for the 64-bit tail (mov [e820_count], bh).
  const cnt = indexOf(b, Uint8Array.from([0x88, 0x3e]));
  assert.ok(cnt >= 0, "e820_count store not found");
  const cntAddr = b[cnt + 2] | (b[cnt + 3] << 8);
  assert.ok(cntAddr >= STAGE2_BASE && cntAddr < STAGE2_BASE + b.length,
    `e820_count address out of range: ${cntAddr}`);

  // kmain marker string is in the image.
  assert.ok(indexOf(b, Uint8Array.from(Buffer.from(`${KMAIN_MARKER}\r\n\0`, "ascii"))) >= 0,
    "kmain marker string not found");

  // Budgets: 32 KiB image cap (stage 2) and the loader's 64-sector cap.
  assert.ok(b.length <= 32 * 1024);
  assert.ok(s2.sectors <= 64);
  assert.equal(E820_BUFFER_LIN, 0x50000);
  const boot = buildLoaderBootSector(b);
  assert.equal(boot.length, 512);
  assert.equal(boot[511], 0xaa);
});

test("step 06: boots in QEMU: stage1 -> stage2 -> pm32 -> kmain markers", {
  skip: !qemuAvailable() && "qemu-system-i386 not installed",
}, async () => {
  const s2 = buildStage2Image();
  const boot = buildLoaderBootSector(s2.bytes);
  const disk = new Uint8Array(512 + s2.sectors * 512);
  disk.set(boot, 0);
  disk.set(s2.bytes, 512);
  const serial = await bootImage(disk, { timeoutMs: 3000 });
  const marks = ["TSOS:stage1", "TSOS:stage2", PM32_MARKER, KMAIN_MARKER];
  let prev = -1;
  for (const m of marks) {
    const i = serial.indexOf(m);
    assert.ok(i > prev, `marker ${m} missing or out of order, serial: ${JSON.stringify(serial)}`);
    prev = i;
  }
});