// Disk image builder (spec/02 §2.5) - MBR/GPT, FAT32/ext2 writers omitted, we build raw disk with MBR + stage2

import { buildStage1 } from "../../boot/stage1/stage1.ts";
import { buildStage2, STAGE2_SIZE } from "../../boot/stage2/stage2.ts";

export function buildDiskImage(): Uint8Array {
  const stage2 = buildStage2();
  const sectors = Math.ceil(stage2.length / 512);
  const stage1 = buildStage1({ stage2Sectors: sectors, stage2Lba: 1 });
  const totalSectors = 1 + sectors;
  const totalBytes = totalSectors * 512;
  const img = new Uint8Array(totalBytes);
  img.set(stage1, 0);
  img.set(stage2, 512);
  return img;
}

export function buildImageWithPadding(totalSectors = 2880): Uint8Array { // 1.44M floppy size
  const base = buildDiskImage();
  if (base.length > totalSectors*512) throw new Error(`image ${base.length} exceeds ${totalSectors} sectors`);
  const out = new Uint8Array(totalSectors*512);
  out.set(base);
  return out;
}

// CLI: node tools/image/disk.ts -> writes disk.img
if (import.meta.main) {
  import("node:fs").then(fs => {
    const img = buildDiskImage();
    fs.writeFileSync("disk.img", img);
    console.log(`Wrote disk.img ${img.length} bytes (${img.length/512} sectors)`);
  });
}
