import * as core from './core.mjs';
import * as fidelity from './fidelity.mjs';

function renderResults(result) {
  const body = document.querySelector('#results');
  body.replaceChildren();
  for (const row of result.results) {
    const tr = document.createElement('tr');
    for (const value of [row.fixture, row.codec, row.operation, row.medianUs.toFixed(3), row.iqrUs.toFixed(3), row.rawBytesMean.toFixed(0)]) {
      const td = document.createElement('td'); td.textContent = value; tr.append(td);
    }
    body.append(tr);
  }
}

async function run(options = {}) {
  const status = document.querySelector('#status');
  const result = await core.runBenchmarks({ ...options, progress(message) {
    status.textContent = typeof message === 'string' ? message : JSON.stringify(message);
    console.log('BENCH_PROGRESS ' + status.textContent);
  } });
  const wrapped = { environment: { runtime: 'browser', userAgent: navigator.userAgent,
    hardwareConcurrency: navigator.hardwareConcurrency, crossOriginIsolated: globalThis.crossOriginIsolated },
    recordedAt: new Date().toISOString(), ...result };
  globalThis.lastBenchmarkResult = wrapped;
  renderResults(result);
  status.textContent = 'Done. These are codec timings for this runtime, excluding the network and application UI.';
  return wrapped;
}

async function gate(codecId, token) {
  const codec = core.makeCodecs().find(c => c.id === codecId);
  if (!codec) throw new Error('Unknown codec');
  const started = performance.now();
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 15000);
  let pending = new Uint8Array(0), released = false, firstMs = null;
  const events = [];
  try {
    const response = await fetch(`/gate?codec=${encodeURIComponent(codecId)}&token=${encodeURIComponent(token)}`, { signal: abort.signal });
    if (!response.ok || !response.body) throw new Error('Gate response unavailable');
    const reader = response.body.getReader();
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      const joined = new Uint8Array(pending.length + part.value.length);
      joined.set(pending); joined.set(part.value, pending.length); pending = joined;
      while (pending.length >= 4) {
        const size = new DataView(pending.buffer, pending.byteOffset, pending.byteLength).getUint32(0, false);
        if (size > 1024 * 1024) throw new Error('Frame exceeds limit');
        if (pending.length < size + 4) break;
        const event = codec.decode(pending.subarray(4, size + 4));
        pending = pending.slice(size + 4);
        if (firstMs === null) firstMs = performance.now() - started;
        events.push(event);
        if (events.length === 9) {
          if (!events.every((e, i) => e.kind === 'data' && e.entity === i)) throw new Error('Unexpected fast results');
          const release = await fetch('/release?token=' + encodeURIComponent(token), { method: 'POST', signal: abort.signal });
          if (!release.ok) throw new Error('Gate release failed');
          released = true;
        }
      }
    }
    if (pending.length) throw new Error('Truncated frame');
    if (!released || events.length !== 11 || events[9].entity !== 9 || events[10].kind !== 'complete') throw new Error('Unexpected gate completion');
    return { codec: codecId, passed: true, fastResultsBeforeRelease: 9, events: events.length,
      firstObservedMs: firstMs, elapsedMs: performance.now() - started,
      note: 'Deterministic delivery check over loopback HTTP; timings are not codec ranking.' };
  } finally { clearTimeout(timeout); }
}

globalThis.LitaBench = { ...core, ...fidelity, run, gate };
document.querySelector('#run').addEventListener('click', () => run().catch(error => { document.querySelector('#status').textContent = String(error); }));
document.querySelector('#download').addEventListener('click', () => {
  if (!globalThis.lastBenchmarkResult) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(globalThis.lastBenchmarkResult, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a'); a.href = url; a.download = 'browser.json'; a.click(); URL.revokeObjectURL(url);
});
