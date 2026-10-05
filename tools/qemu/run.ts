// QEMU runner (spec/02 §2.6): boots a raw disk image headless and returns
// everything the guest wrote to COM1.
import { spawn } from "node:child_process";
import { existsSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface RunOptions { arch?: "i386" | "x86_64"; timeoutMs?: number; untilSerial?: string }

export function qemuAvailable(arch: "i386" | "x86_64" = "i386"): boolean {
  return ["/usr/bin", "/usr/local/bin"].some((d) => existsSync(join(d, `qemu-system-${arch}`)));
}

export function bootImage(image: Uint8Array, opts: RunOptions = {}): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "tsos-"));
  const path = join(dir, "disk.img");
  writeFileSync(path, image);
  const args = [
    "-drive", `format=raw,file=${path}`,
    "-display", "none", "-serial", "stdio", "-monitor", "none",
    "-no-reboot", "-m", "64",
  ];
  return new Promise((resolve, reject) => {
    const p = spawn(`qemu-system-${opts.arch ?? "i386"}`, args, { stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    const finish = () => { clearTimeout(timer); p.kill("SIGKILL"); resolve(out); };
    const timer = setTimeout(finish, opts.timeoutMs ?? 4000);
    p.stdout.on("data", (d: Buffer) => {
      out += d.toString("latin1");
      if (opts.untilSerial && out.includes(opts.untilSerial)) finish();
    });
    p.on("error", (e) => { clearTimeout(timer); reject(e); });
  });
}
