// Works around a Windows-only bug in Next.js 16.4 static export.
//
// The exporter names prefetch segment files with `__next${segmentPath.replace(/\//g, ".")}.txt`, expecting
// segmentPath to use "/" separators. On Windows it contains "\", so instead of `trades/__next.trades.__PAGE__.txt`
// it writes `trades/__next.trades/__PAGE__.txt`, and every link prefetch 404s. This flattens any such
// directories into the names the client requests. On macOS/Linux there is nothing to flatten and it's a no-op.
import { promises as fs } from "node:fs";
import path from "node:path";

const OUT = path.resolve(process.argv[2] ?? "out");
let moved = 0;

async function flatten(dir, prefix, destDir) {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const src = path.join(dir, entry.name);
    const name = `${prefix}.${entry.name}`;
    if (entry.isDirectory()) await flatten(src, name, destDir);
    else {
      await fs.rename(src, path.join(destDir, name));
      moved++;
    }
  }
  await fs.rmdir(dir);
}

async function walk(dir) {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const full = path.join(dir, entry.name);
    if (entry.name.startsWith("__next.")) await flatten(full, entry.name, dir);
    else if (entry.name !== "_next") await walk(full);
  }
}

try {
  await fs.access(OUT);
} catch {
  console.error(`fix-export-segments: ${OUT} not found — run next build first`);
  process.exit(1);
}
await walk(OUT);
console.log(`fix-export-segments: flattened ${moved} segment file(s)`);
