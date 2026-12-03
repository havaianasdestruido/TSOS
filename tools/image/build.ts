// Image builder (spec/02 §2.5): lays the boot chain out on a raw disk image.
//
//   sector 0          stage 1 (boot sector, 0x55AA)
//   sectors 1..64     stage 2 (padded to STAGE2_MAX_SECTORS)
//   sector 65..       kernel payload (flat binary until the linker exists)
import {
  KERNEL_LBA,
  KERNEL_MAX_SECTORS,
  SECTOR_SIZE,
  STAGE2_LBA,
  STAGE2_MAX_SECTORS,
} from "../../boot/layout.ts";
import { buildStage1 } from "../../boot/stage1/boot.ts";
import { buildStage2 } from "../../boot/stage2/stage2.ts";

export interface BootImageOptions {
  /**
   * Flat kernel image. Defaults to one zeroed sector: until step 11 there is
   * no kernel, but the loader path (read -> copy) is exercised all the same.
   */
  kernel?: Uint8Array;
}

export interface BootImage {
  bytes: Uint8Array;
  stage2Sectors: number;
  kernelSectors: number;
}

export function buildBootImage(opts: BootImageOptions = {}): BootImage {
  const kernel = opts.kernel ?? new Uint8Array(SECTOR_SIZE);
  if (kernel.length === 0) throw new Error("kernel payload is empty");
  const kernelSectors = Math.ceil(kernel.length / SECTOR_SIZE);
  if (kernelSectors > KERNEL_MAX_SECTORS) {
    throw new Error(`kernel is ${kernelSectors} sectors, the limit is ${KERNEL_MAX_SECTORS}`);
  }
  const stage2 = buildStage2({ kernelSectors });
  if (stage2.sectors > STAGE2_MAX_SECTORS) throw new Error("stage 2 does not fit its region");

  const out = new Uint8Array((KERNEL_LBA + kernelSectors) * SECTOR_SIZE);
  out.set(buildStage1(stage2.sectors).bytes, 0);
  out.set(stage2.bytes, STAGE2_LBA * SECTOR_SIZE);
  out.set(kernel, KERNEL_LBA * SECTOR_SIZE);
  return { bytes: out, stage2Sectors: stage2.sectors, kernelSectors };
}
