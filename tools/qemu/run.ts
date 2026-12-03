// QEMU runner (spec/02 §2.6): boots a raw disk image headless and returns
// everything the guest wrote to COM1.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type Arch = "i386" | "x86_64";

export interface RunOptions {
  /** Emulator flavour (default "i386"; a 64-bit QEMU runs 32-bit boot code too). */
  arch?: Arch;
  /** Give up after this many milliseconds (default 4000). */
  timeoutMs?: number;
  /** Stop as soon as this text has been received. */
  untilSerial?: string;
  /** Guest memory in MiB (default 64). */
  memoryMb?: number;
}

/** Candidate binaries, most specific first. `TSOS_QEMU` overrides the lookup. */
function candidates(arch: Arch): string[] {
  const names = arch === "i386" ? ["qemu-system-i386", "qemu-system-x86_64"] : ["qemu-system-x86_64", "qemu-system-i386"];
  return process.env.TSOS_QEMU ? [process.env.TSOS_QEMU, ...names] : names;
}

function onPath(bin: string): string | null {
  if (bin.includes("/")) return existsSync(bin) ? bin : null;
  const r = spawnSync("sh", ["-c", `command -v ${bin}`], { encoding: "utf8" });
  const found = r.stdout?.trim();
  return found ? found : null;
}

/** Absolute path of the QEMU binary for `arch`, or null when none is installed. */
export function qemuBinary(arch: Arch = "i386"): string | null {
  for (const c of candidates(arch)) {
    const p = onPath(c);
    if (p) return p;
  }
  return null;
}

export function qemuAvailable(arch: Arch = "i386"): boolean {
  return qemuBinary(arch) !== null;
}

export function bootImage(image: Uint8Array, opts: RunOptions = {}): Promise<string> {
  const bin = qemuBinary(opts.arch ?? "i386");
  if (!bin) return Promise.reject(new Error("QEMU is not installed (set TSOS_QEMU or put qemu-system-* on PATH)"));
  const dir = mkdtempSync(join(tmpdir(), "tsos-"));
  const path = join(dir, "disk.img");
  writeFileSync(path, image);
  const args = [
    "-machine", "pc",
    "-drive", `format=raw,file=${path}`,
    "-display", "none", "-serial", "stdio", "-monitor", "none",
    "-no-reboot", "-m", String(opts.memoryMb ?? 64),
  ];
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      p.kill("SIGKILL");
      rmSync(dir, { recursive: true, force: true });
      resolve(out);
    };
    const timer = setTimeout(finish, opts.timeoutMs ?? 4000);
    p.stdout.on("data", (d: Buffer) => {
      out += d.toString("latin1");
      if (opts.untilSerial && out.includes(opts.untilSerial)) finish();
    });
    p.on("error", (e) => { clearTimeout(timer); reject(e); });
    p.on("close", finish); // the guest may exit on its own (e.g. -no-reboot after a triple fault)
  });
}

/**
 * Boot `image` and check that `markers` appear on COM1 in this order.
 * Returns everything the guest printed; throws when a marker is missing or
 * out of order.
 */
export async function expectSerial(image: Uint8Array, markers: readonly string[], opts: RunOptions = {}): Promise<string> {
  if (markers.length === 0) throw new Error("expectSerial needs at least one marker");
  const serial = await bootImage(image, { ...opts, untilSerial: markers[markers.length - 1] });
  let at = 0;
  for (const m of markers) {
    const i = serial.indexOf(m, at);
    if (i < 0) throw new Error(`COM1 is missing ${JSON.stringify(m)} after offset ${at}; got ${JSON.stringify(serial)}`);
    at = i + m.length;
  }
  return serial;
}
