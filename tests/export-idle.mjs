import { prepareExportRuntime } from "./support/runtime.mjs";
import path from "node:path";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { PDFDocument } from "pdf-lib";

const root = await prepareExportRuntime("export-idle");
const { RenderPool } = await import(path.join(root, "render-pool.mjs"));
const input = await PDFDocument.create();
input.addPage([595.28, 841.89]);
const source = await input.save();
const state = {
  tags: [],
  scoring: {},
  rotations: {},
  extraPages: 0,
  changes: [
    {
      page: 0,
      type: "Path",
      data: { path: "M 0 0 L 120 60", left: 80, top: 150, stroke: "#ff6600" },
    },
  ],
};
const idleMs = 1000;
const pool = new RenderPool(2, idleMs);
const live = () => pool.slots.filter((slot) => slot.worker).length;
const render = () => pool.run(source.slice(), state);
async function untilIdle() {
  const deadline = Date.now() + 10_000;
  while (live() && Date.now() < deadline) await delay(20);
  assert.equal(live(), 0, "idle workers are released");
}
try {
  // More tasks than threads: a queued task must reuse a worker, not lose it.
  const outputs = await Promise.all([render(), render(), render(), render()]);
  for (const bytes of outputs)
    assert.equal((await PDFDocument.load(bytes)).getPageCount(), 1);
  assert.equal(live(), 2, "workers stay warm right after an export");

  const [first] = pool.slots;
  const warm = first.worker;
  await render();
  assert.equal(first.worker, warm, "a warm worker is reused");
  const exited = new Promise((resolve) => warm.once("exit", resolve));
  await untilIdle();
  await exited;

  // Startup and rendering may outlast idleMs; a busy worker must survive it.
  const busy = new RenderPool(1, 1);
  try {
    assert.ok((await busy.run(source.slice(), state)).length);
  } finally {
    await busy.close();
  }

  assert.ok((await render()).length, "the pool restarts after going idle");
  assert.equal(live(), 1);
} finally {
  await pool.close();
}
assert.equal(live(), 0);
console.log("Export workers stop when idle and restart on demand.");
