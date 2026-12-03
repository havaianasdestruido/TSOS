// GDT descriptor encoding (spec/03, step 05).
//
// Flat-segment model: every descriptor has base = 0. The 32-bit code/data
// descriptors use 4 KiB granularity with limit 0xFFFFF, i.e. a 4 GiB flat
// segment, so a far jump / segment load only changes the code, never the
// addressing. The 64-bit code descriptor (step 06) has L=1, D/B=0; its limit
// and base are ignored by the processor in long mode.
//
// Descriptor layout (Intel SDM Vol. 3A §3.4.5.1), bytes 0..7:
//   [0..1]  limit bits 0..15
//   [2..4]  base bits 0..23
//   [5]     access byte: P(7) DPL(6..5) S(4) Type(3..0)
//   [6]     G(7) D/B(6) L(5) AVL(4) + limit bits 16..19
//   [7]     base bits 24..31

/** Null descriptor (must be present; selector 0x00 never used). */
export const GDT_NULL = Uint8Array.from([0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);

/** 32-bit code: limit 0xFFFFF + G=1 (4 GiB), base 0, access 0x9A (present,
 *  DPL 0, S=1, type 0xA = execute/read code), flags 0xCF (G=1, D/B=1).
 *  Byte order: [limit 0..15][base 0..23][access][flags+limit 16..19][base 24..31]. */
export const GDT_CODE32 = Uint8Array.from([0xff, 0xff, 0x00, 0x00, 0x00, 0x9a, 0xcf, 0x00]);

/** 32-bit data: access 0x92 (present, DPL 0, S=1, type 0x2 = writable data),
 *  flags 0xCF (G=1, B=1 → 4 GiB). */
export const GDT_DATA32 = Uint8Array.from([0xff, 0xff, 0x00, 0x00, 0x00, 0x92, 0xcf, 0x00]);

/** 64-bit code (step 06): access 0x9A, flags 0x2F (L=1, D/B=0; limit and base
 *  are ignored by the processor in long mode). */
export const GDT_CODE64 = Uint8Array.from([0xff, 0xff, 0x00, 0x00, 0x00, 0x9a, 0x2f, 0x00]);

/** Selectors (index × 8, TI=0 gdt). */
export const SEL_CODE32 = 0x08;
export const SEL_DATA32 = 0x10;
export const SEL_CODE64 = 0x18;

/** Serialize a descriptor table (array of 8-byte descriptors). */
export function encodeGdt(descriptors: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(descriptors.length * 8);
  descriptors.forEach((d, i) => {
    if (d.length !== 8) throw new Error(`descriptor ${i} is ${d.length} B, expected 8`);
    out.set(d, i * 8);
  });
  return out;
}