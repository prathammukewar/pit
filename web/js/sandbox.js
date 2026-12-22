// Runs visitor code where it can't hurt anyone. A bot can come from a
// stranger's link, and this page shares its origin with other sites, so bots
// never run here: they run in workers inside a sandboxed frame that has no
// storage, no network, and no way back to the page except the messages below.
// A bot stuck in a loop gets its worker stopped and the page never notices.

let box = null; // resolves to { frame, script, wasm }
let serial = 0;

async function load(path, how) {
  const res = await fetch(new URL(path, import.meta.url));
  if (!res.ok) throw new Error(`${path} did not load`);
  return res[how]();
}

/// The three files as one plain script. Nothing in the frame may fetch, so
/// they travel as text, and Chrome won't start a module worker from there, so
/// the import and export lines come off. The function around it all matters:
/// without it a bot could reach the engine by name and read the hidden price.
export function bundle(...files) {
  const body = files
    .join('\n')
    .replace(/^import .*$/gm, '')
    .replace(/^export \{.*$/gm, '')
    .replace(/^export (?=class|const|function)/gm, '')
    .replaceAll('import.meta.url', "''");
  return `(() => {\n'use strict';\n${body}\n})();`;
}

function open() {
  box ??= (async () => {
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.hidden = true;
    frame.title = 'bot sandbox';
    frame.src = new URL('../sandbox.html', import.meta.url).href;
    const ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('the bot sandbox did not start')), 10_000);
      addEventListener('message', function hear(e) {
        if (e.source !== frame.contentWindow) return;
        removeEventListener('message', hear);
        clearTimeout(timer);
        resolve();
      });
    });
    document.body.append(frame);
    const [glue, bot, worker, wasm] = await Promise.all([
      load('../pkg/pit_wasm.js', 'text'),
      load('./bot.js', 'text'),
      load('./bot-worker.js', 'text'),
      load('../pkg/pit_wasm_bg.wasm', 'arrayBuffer'),
      ready,
    ]);
    return { frame, script: bundle(glue, bot, worker), wasm };
  })();
  // Let the next try start over.
  box.catch(() => {
    box = null;
    document.querySelector('iframe[title="bot sandbox"]')?.remove();
  });
  return box;
}

export class Runner {
  static async start() {
    const { frame, script, wasm } = await open();
    const runner = new Runner(frame);
    const ready = runner.expect(0, 10_000, { silence: 'the bot sandbox did not start' });
    const { port1, port2 } = new MessageChannel();
    runner.port = port1;
    port1.onmessage = (e) => runner.hear(e.data);
    frame.contentWindow.postMessage({ start: runner.id, script, wasm }, '*', [port2]);
    await ready;
    return runner;
  }

  constructor(frame) {
    this.frame = frame;
    this.id = ++serial;
    this.calls = 0;
    this.waiting = new Map();
  }

  /// Ask the worker for something. Silence longer than `patience` means the
  /// code is stuck, so the worker is stopped and the call fails.
  call(kind, args, { patience, onProgress, transfer = [] }) {
    const id = ++this.calls;
    const silence = `no answer in ${patience / 1000} seconds. is there an endless loop?`;
    const reply = this.expect(id, patience, { silence, onProgress });
    this.port.postMessage({ ...args, kind, id }, transfer);
    return reply;
  }

  expect(id, patience, { silence, onProgress }) {
    return new Promise((resolve, reject) => {
      const arm = () =>
        setTimeout(() => {
          this.waiting.delete(id);
          reject(new Error(silence));
          this.stop();
        }, patience);
      this.waiting.set(id, { resolve, reject, onProgress, arm, timer: arm() });
    });
  }

  hear({ id, progress, result, error }) {
    const w = this.waiting.get(id);
    if (!w) return;
    clearTimeout(w.timer);
    if (progress !== undefined) {
      w.onProgress?.(progress);
      w.timer = w.arm();
      return;
    }
    this.waiting.delete(id);
    if (error !== undefined) w.reject(new Error(String(error)));
    else w.resolve(result);
  }

  stop() {
    this.frame.contentWindow?.postMessage({ stop: this.id }, '*');
    this.port?.close();
    for (const w of this.waiting.values()) {
      clearTimeout(w.timer);
      w.reject(new Error('stopped'));
    }
    this.waiting.clear();
  }
}

/// Run a list of jobs across a few workers, keeping the results in order.
export async function runAll(jobs, patience, onProgress) {
  const done = jobs.map(() => 0);
  const results = [];
  let next = 0;
  const lanes = Math.min(jobs.length, Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 2)));
  await Promise.all(
    Array.from({ length: lanes }, async () => {
      const runner = await Runner.start();
      try {
        while (next < jobs.length) {
          const i = next++;
          results[i] = await runner.call('season', jobs[i], {
            patience,
            onProgress: (p) => {
              done[i] = p;
              onProgress(done.reduce((a, b) => a + b, 0) / jobs.length);
            },
          });
          done[i] = 1;
        }
      } finally {
        next = jobs.length; // one lane failing ends the run for all of them
        runner.stop();
      }
    }),
  );
  return results;
}
