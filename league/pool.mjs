// Spreads jobs over a few worker threads and hands the answers back in order.

import { cpus } from 'node:os';
import { isMainThread, parentPort, Worker } from 'node:worker_threads';

export const LANES = Math.max(1, Math.min(4, cpus().length - 1));

export async function pool(jobs, onProgress = () => {}) {
  const results = new Array(jobs.length);
  let next = 0;
  let done = 0;
  await Promise.all(
    Array.from({ length: Math.min(LANES, jobs.length) }, () => {
      const worker = new Worker(new URL(import.meta.url));
      return new Promise((resolve, reject) => {
        const feed = () => {
          if (next >= jobs.length) return resolve();
          const i = next++;
          worker.once('message', (result) => {
            results[i] = result;
            onProgress(++done, jobs.length);
            feed();
          });
          worker.postMessage(jobs[i]);
        };
        worker.once('error', reject);
        feed();
      }).finally(() => worker.terminate());
    }),
  );
  return results;
}

if (!isMainThread) {
  const { alone, together } = await import('./play.mjs');
  parentPort.on('message', (job) => {
    parentPort.postMessage(job.codes ? together(job.seed, job.codes) : alone(job.seed, job.code));
  });
}
