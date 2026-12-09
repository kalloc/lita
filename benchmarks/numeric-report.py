"""Render the completed numeric benchmark. Does not rerun or alter measurements."""
import csv
from decimal import Decimal, ROUND_HALF_UP
import hashlib
import json
from pathlib import Path
from measured_sources import read_measured_bytes

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.ticker import PercentFormatter

ROOT = Path(__file__).resolve().parent
RESULTS = ROOT / "numeric-results"
PROJECT = ROOT.parent
load = lambda name: json.loads((RESULTS / name).read_text())
node, browser, sizes = load("node.json"), load("browser.json"), load("sizes.json")
cross, manifest = load("cross-runtime.json"), load("source-sha256.json")
assert node["runId"] == browser["runId"] == sizes["runId"] == cross["runId"] == manifest["runId"]
assert node["correctness"]["passed"] and browser["correctness"]["passed"] and cross["passed"]
for name, digest in manifest["sha256"].items():
    read_measured_bytes(ROOT / name, digest)

LABELS = {
    "query": "Query with DSL source", "cancel": "Cancel subscription",
    "order_small": "Order: 3 line items", "chat_open": "Chat: stream opened",
    "chat_item": "Chat message", "order_items10": "Order: 10 line items",
    "order_items100": "Order: 100 line items", "unicode_chat": "Long Unicode text",
}
ids = [r["id"] for r in node["settings"]["fixtureDescriptions"]]
size_index = {(r["fixture"], r["codec"]): r for r in sizes["results"]}
timings = {
    env: {(r["fixture"], r["codec"], r["operation"]): r for r in data["results"]}
    for env, data in [("node", node), ("browser", browser)]
}

def table(headers, rows):
    return "\n".join(["| " + " | ".join(headers) + " |", "|" + "|".join("---" for _ in headers) + "|"] +
                     ["| " + " | ".join(map(str, row)) + " |" for row in rows])

def number(value):
    rounded = Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    return f"{rounded:,.2f}".replace(",", " ")

def time_cell(env, fixture, codec, operation):
    row = timings[env][fixture, codec, operation]
    return f"{row['medianUs']:.3f} / {row['iqrUs']:.3f}"

def timing_table(env, json_encode, json_decode, binary_encode, binary_decode):
    return table(["Dataset", "JSON encode", "MP encode", "JSON decode", "MP decode"], [
        [LABELS[f], time_cell(env, f, "json", json_encode), time_cell(env, f, "msgpack", binary_encode),
         time_cell(env, f, "json", json_decode), time_cell(env, f, "msgpack", binary_decode)] for f in ids])

size_rows = []
summary = []
for f in ids:
    j, m = size_index[f, "json"], size_index[f, "msgpack"]
    saving = (1 - m["rawBytes"]["mean"] / j["rawBytes"]["mean"]) * 100
    size_rows.append([LABELS[f], number(j["rawBytes"]["mean"]), number(m["rawBytes"]["mean"]), f"{saving:.1f}%",
                      number(j["gzipBytes"]["mean"]), number(m["gzipBytes"]["mean"]),
                      number(j["brotliBytes"]["mean"]), number(m["brotliBytes"]["mean"])])
    summary.append({"fixture": f, "label": LABELS[f], "jsonRawBytesMean": j["rawBytes"]["mean"],
                    "msgpackRawBytesMean": m["rawBytes"]["mean"], "rawSavingPercent": saving,
                    "nodeEncodeRatioMpOverJson": timings["node"][f,"msgpack","encodeEndToEnd"]["medianUs"] / timings["node"][f,"json","encodeEndToEnd"]["medianUs"],
                    "browserDecodeRatioJsonTextOverMp": timings["browser"][f,"json","jsonTextDecodeEndToEnd"]["medianUs"] / timings["browser"][f,"msgpack","decodeEndToEnd"]["medianUs"]})

(RESULTS / "summary.json").write_text(json.dumps({"runId": node["runId"], "results": summary}, ensure_ascii=False, indent=2) + "\n")
with (RESULTS / "timings.csv").open("w", newline="") as out:
    fields = ["environment", "fixture", "codec", "operation", "medianUs", "iqrUs", "iterations", "rawBytesMean", "corpusSize"]
    writer = csv.DictWriter(out, fieldnames=fields)
    writer.writeheader()
    for env, data in [("node", node), ("browser", browser)]:
        for r in data["results"]:
            writer.writerow({"environment": env, **{k: r[k] for k in fields[1:]}})

# Two comparable views: traffic savings and same semantic client output.
plt.rcParams.update({"font.family": "DejaVu Sans", "font.size": 10, "axes.spines.top": False,
                     "axes.spines.right": False, "axes.spines.left": False})
fig, axes = plt.subplots(1, 2, figsize=(13.6, 6.8), gridspec_kw={"width_ratios": [1, 1.15]})
ys = list(range(len(ids)))
raw_savings = [r["rawSavingPercent"] / 100 for r in summary]
gzip_savings = [1 - size_index[f,"msgpack"]["gzipBytes"]["mean"] / size_index[f,"json"]["gzipBytes"]["mean"] for f in ids]
axes[0].barh([y - .18 for y in ys], raw_savings, height=.33, color="#156f9e", label="Uncompressed")
axes[0].barh([y + .18 for y in ys], gzip_savings, height=.33, color="#8bbccc", label="gzip, each message independently")
axes[0].set_yticks(ys, [LABELS[f] for f in ids]); axes[0].invert_yaxis()
axes[0].set_xlim(0, .80); axes[0].xaxis.set_major_formatter(PercentFormatter(1))
axes[0].set_title("Payload size reduction", loc="left", fontweight="bold", pad=15)
axes[0].set_xlabel("Fewer bytes than named JSON")
axes[0].grid(axis="x", color="#e4e9ef"); axes[0].set_axisbelow(True); axes[0].tick_params(axis="y", length=0)
for y, value in enumerate(raw_savings):
    axes[0].text(value + .012, y - .18, f"{value:.0%}", va="center", fontsize=9)
axes[0].legend(loc="lower center", bbox_to_anchor=(.5, -.25), frameon=False, fontsize=9)

ratios = [r["browserDecodeRatioJsonTextOverMp"] for r in summary]
colors = ["#156f9e" if value >= 1 else "#cb6b36" for value in ratios]
axes[1].barh(ys, ratios, color=colors, height=.58)
axes[1].set_yticks(ys, [""] * len(ids)); axes[1].invert_yaxis(); axes[1].tick_params(axis="y", length=0)
axes[1].set_xlim(0, max(1.7, max(ratios) + .25)); axes[1].axvline(1, color="#53606f", linestyle="--", linewidth=1)
axes[1].set_title("Full decoding in Chromium", loc="left", fontweight="bold", pad=15)
axes[1].set_xlabel("JSON text time / MessagePack time\nAbove 1: MessagePack is faster")
axes[1].grid(axis="x", color="#e4e9ef"); axes[1].set_axisbelow(True)
for y, ratio in enumerate(ratios):
    marker = "*" if ids[y] == "chat_item" else ""
    axes[1].text(ratio + .035, y, f"{ratio:.2f}×{marker}", va="center", fontsize=10)
fig.suptitle("Lita: numeric MessagePack and named JSON", x=.02, ha="left", fontsize=17, fontweight="bold")
fig.text(.02, .90, "Size: dataset mean · Decoding: median of 7 batches, restoring names and types", color="#53606f", fontsize=10)
fig.text(.61, .085, "* The chat-message difference is close to the observed variation.", color="#53606f", fontsize=9)
fig.text(.02, .025, "2026-12-09 · Linux x64 / AMD EPYC 9V74 · Chromium 158 · Synthetic data · Network and WebSocket transport not measured", color="#53606f", fontsize=9)
fig.subplots_adjust(left=.195, right=.97, top=.82, bottom=.22, wspace=.28)
fig.savefig(PROJECT / "numeric-benchmark.png", dpi=170, facecolor="white")
fig.savefig(PROJECT / "numeric-benchmark.svg", facecolor="white")
plt.close(fig)

environment = node["environment"]
env_table = table(["Parameter", "Value"], [
    ["OS / CPU", f"{environment['platform']} {environment['arch']} / {environment['cpu']}"],
    ["Available parallelism", environment["availableParallelism"]],
    ["Node.js / V8", f"{environment['node']} / {environment['v8']}"],
    ["Browser", f"Headless Chromium {browser['environment']['browserVersion']}"],
    ["msgpackr", environment["packages"]["msgpackr"]],
    ["Playwright / esbuild", f"{environment['packages']['playwright']} / {environment['packages']['esbuild']}"],
    ["Settings", "7 batches; 60 ms target batch; 80 ms warmup per task"],
    ["Datasets", "8 datasets, 344 variants: 64 for small messages, 8 for large messages"],
    ["Run ID", node["runId"]],
])

variance_rows = []
for env, data in [("Node.js", node), ("Chromium", browser)]:
    for r in data["results"]:
        ratio = r["iqrUs"] / r["medianUs"]
        if ratio > .2:
            variance_rows.append([env, r["fixture"], r["codec"], r["operation"], f"{ratio:.1%}"])

report = f"""# Lita: completed numeric MessagePack and JSON benchmark

**Date:** 2026-12-09. **Status:** completed experiment for binary wire 0.4 and named JSON lita-0.3. Values are calculated from saved results; hypothetical optimizations are not included in the tables.

**Source provenance after the English-only update:** published source hashes identify the original files preserved in [measured-source-snapshot.zip](benchmarks/measured-source-snapshot.zip). Current presentation text and Unicode-literal spelling may differ. The report builder verifies the original bytes against the recorded hashes. Raw measurements and timing values are unchanged; no performance measurements were rerun for this translation.

## 1. Results

Numeric MessagePack reduced the size of structured order/chat messages by **50–61.5%** without compression, and cancellation messages by **68.6%**. The reduction is **10.0%** for a query containing DSL source and **4.8%** for long Unicode text. Removing field names does not shorten the text payload itself.

There is no universal CPU winner. In Node.js, full MessagePack decoding has a lower median than JSON UTF-8 in seven of the eight datasets; long Unicode text is the exception. Full MessagePack encoding wins in four datasets, while nested orders and initial chat data take longer to encode than JSON.

For an order with 100 line items in Node.js: **JSON encode 53.483 µs, MessagePack 92.404 µs**; decode is **103.101 versus 54.871 µs**. In the browser's JSON text API, full decode is **58.914 versus 49.758 µs**. Both paths produce the same named, typed result, including restoration of binary output slots.

The measurement boundary matters in the browser: numeric decode has a lower median than JSON UTF-8 in all eight datasets, but a WebSocket application receives a JSON text string. Against JSON text, JSON is faster for the long message: **11.747 versus 17.907 µs**, about **1.52 times** faster. For a short chat message, **1.509 versus 1.463 µs** is a small difference with overlapping IQRs; this does not establish a stable winner.

![Size and decoding](numeric-benchmark.png)

The practical decision is to keep numeric binary as a compact representation, while optimizing and measuring server-side encoding separately. Reduced traffic is demonstrated; this experiment does not establish an overall speedup for Lita.

## 2. What was compared

The same named event object is passed to two adapters. [Binary 0.4](spec/NUMERIC_WIRE.md) converts envelope fields and [projections](spec/NUMERIC_PROJECTIONS.md) to numeric Maps and uses msgpackr without records/shared structures. [JSON lita-0.3](spec/JSON_STREAM.md) keeps names and uses native JSON.stringify/JSON.parse. I64/U64 use exact extensions / JSON tags; StreamRef is also preserved as a distinct type. JSON encoding avoids an extra deep copy of ordinary branches: special wrappers implement toJSON. JSON decoding restores tags in place.

The comparison includes a representation change: numeric keys, numeric protocol enums, and different representations of typed values. The entire size reduction cannot be attributed solely to removing key names. The name requestId is a key only in JSON, while the identifier's string value is preserved in both representations. The DSL source is identical.

Small datasets contain 64 variants and large datasets contain 8. `order_items10` and `order_items100` mean **one Order with 10/100 line items**, not 10/100 separate orders or events. Chat includes participant profiles, nullable fields, I64/U64, and a stream reference. The long message includes Russian, English and Chinese test text, emoji, quotes, backslashes and newlines. All data is synthetic.

## 3. Environment and methodology

{env_table}

Node.js and Chromium ran sequentially on the same host. Node UTC interval: {node['startedAt']} — {node['finishedAt']}; browser interval: {browser['startedAt']} — {browser['finishedAt']}. This is one run in a shared environment, without a fixed CPU frequency or a dedicated physical core. Cgroup CPU/memory limits could not be obtained. Browser crossOriginIsolated: {str(browser['environment']['crossOriginIsolated']).lower()}; the timer is performance.now, measuring long batches rather than individual calls.

Each task performs warmup, calibration, and seven batches with a fixed iteration count that is a multiple of the dataset size. The order of metrics/codecs rotates between batches. Encoder/decoder instances are reused; retained buffers are copied before timing. Full equality checks are outside the timer; the timed loop only observes results in O(1). Source SHA-256 hashes were identical before and after the original run.

CPU tables show **median / IQR, microseconds per complete message**; lower is better. The median is taken over seven mean batch times; IQR is the difference between the 75th and 25th percentiles of those means. These are not p50/p95 network-request latencies. Garbage collection was not forced.

`EndToEnd` means the complete representation-adapter path: named typed object → bytes, or bytes → the same kind of object. The selection plan is prepared in advance. DSL parsing, plan construction, API validation, strict validation of untrusted wire data, resolvers, transport, networking and compression are outside the CPU timer.

## 4. Message sizes

Mean size across all dataset variants, in **bytes**. gzip level 6 and Brotli quality 5 compress each message independently, with no shared dictionary between messages. This is not a configuration or benchmark of WebSocket permessage-deflate. Compression CPU cost is not measured.

{table(['Dataset','JSON raw','MP raw','Raw reduction','JSON gzip','MP gzip','JSON Brotli','MP Brotli'],size_rows)}

For 100 line items, raw size falls from **12,359 to 4,761 bytes**; after gzip, from **986.75 to 879**; after Brotli, from **746.63 to 665.38**. The compressed reduction is about **11%**, because JSON's repeated structure compresses well. A small cancellation message becomes larger than its raw payload after independent gzip compression in both representations; transport and compression headers matter for small messages.

## 5. Server: Node.js, complete adapter path

JSON includes UTF-8 bytes; both decoders return the same named, typed object.

{timing_table('node','encodeEndToEnd','decodeEndToEnd','encodeEndToEnd','decodeEndToEnd')}

Binary encoding of large structured messages is currently more expensive: about **1.60 times** as long for an order with 10 line items and **1.73 times** for 100. Intermediate Map construction alone does not explain this: the prepared-representation table below also shows higher encoding cost for large binary objects in the selected implementation with extensions. Profiling is needed to identify the costs; a directly generated writer without intermediate Maps was not measured here.

## 6. Browser: complete path for the WebSocket API

JSON text encode/decode works with a JS string, while binary works with bytes. Both return the same semantic values. Explicit UTF-8 conversion in JavaScript is excluded for JSON here. Browser-engine work to process a text network message is also outside the timer, so this table does not give total network-delivery time.

{timing_table('browser','jsonTextEncodeEndToEnd','jsonTextDecodeEndToEnd','encodeEndToEnd','decodeEndToEnd')}

Binary decoding of structured data is often faster, but not universally or always by a large margin. JSON text encoding has a lower median in seven of the eight datasets; long Unicode text is the exception. The previous table is relevant to a Node.js server; browser encoding cost applies to client-side JavaScript.

### Browser: when both inputs and outputs are bytes

This additional view includes TextEncoder/TextDecoder for JSON and helps evaluate byte transports. It should not replace the WebSocket text API table.

{timing_table('browser','encodeEndToEnd','decodeEndToEnd','encodeEndToEnd','decodeEndToEnd')}

## 7. Prepared trees: separate codec diagnostics

For encodeWire, numeric Maps and JSON tags are already prepared. DecodeWire returns the codec tree: MP already materializes the registered I64/U64/StreamRef extensions, whereas JSON still contains tag objects. These rows therefore do not replace the semantic EndToEnd comparison above. There are no separate schemas/records shared between messages.

### Node.js: UTF-8 JSON and MessagePack

{timing_table('node','encodeWire','decodeWire','encodeWire','decodeWire')}

### Chromium: JSON text and MessagePack

{timing_table('browser','jsonTextEncodeWire','jsonTextDecodeWire','encodeWire','decodeWire')}

For 100 line items, browser MP decodeWire takes **30.900 µs**, compared with **49.758 µs** when restoring named objects. This confirms that converting the response to the application's ordinary object model cannot be omitted from the main comparison. If a future SDK can operate directly on slots or lazy views, that separate mode will need its own measurements.

## 8. Variation and limits

The following tasks have an IQR above 20% of their median:

{table(['Runtime','Dataset','Codec','Metric','IQR / median'],variance_rows)}

Close values are not treated as a stable ranking; in particular, browser decodeEndToEnd for the short chat message is similar in both representations. Large size differences do not depend on CPU variation. Rerunning on the target device is preferable when decisions depend on small timing differences.

The measured datasets cover safe generic integers, I64, U64, StreamRef, strings, arrays, models and null. Float64, Decimal, bytes and arbitrary BigInt are not covered by the CPU dataset; dynamic meta, malformed input and a complete executor lifecycle were not measured either. Objects and tags in this test are valid. The harness is not a complete safe decoder for external input.

Results apply to Node.js and the specified Chromium on Linux x64. They do not predict Rust/Go, Safari, Firefox, mobile CPUs or the user's Mac. msgpackr uses the available Node acceleration; native JSON is also built into V8 even though it has no separate addon.

## 9. Checks and reproduction

In **each** runtime: {node['correctness']['semanticChecks']} semantic checks before/after timing, {node['correctness']['numericTreesChecked']} numeric-key tree checks, and a selfTest with {node['correctness']['selfTest']['checks']} checks, including I64/U64 boundaries, a duplicate alias, and a golden 19-byte cancellation message. Between Node and the browser, **{cross['checks']}/{cross['checks']}** directed checks passed for the first variant of each dataset and codec. All results share the same runId.

[Instructions and commands](benchmarks/NUMERIC_README.md). Sources: [adapters and datasets](benchmarks/numeric-core.mjs), [shared timing harness](benchmarks/numeric-browser.mjs), [runner](benchmarks/numeric-run.mjs), [build](benchmarks/numeric-build.mjs), [report generator](benchmarks/numeric-report.py).

Complete data: [Node](benchmarks/numeric-results/node.json), [Chromium](benchmarks/numeric-results/browser.json), [sizes](benchmarks/numeric-results/sizes.json), [cross-runtime](benchmarks/numeric-results/cross-runtime.json), [environment](benchmarks/numeric-results/environment.json), [settings](benchmarks/numeric-results/settings.json), [SHA-256](benchmarks/numeric-results/source-sha256.json), [CSV of all timings](benchmarks/numeric-results/timings.csv), [summary](benchmarks/numeric-results/summary.json). The chart is also available as [SVG](numeric-benchmark.svg).

Statistics and conclusions in this report come from the linked local measurement results. Earlier draft-0.3 results are not mixed into them.
"""
(PROJECT / "NUMERIC_BENCHMARKS.md").write_text(report, encoding="utf-8")
print(json.dumps({"report": str(PROJECT / "NUMERIC_BENCHMARKS.md"), "chart": str(PROJECT / "numeric-benchmark.png"), "runId": node["runId"], "rows": len(node["results"]) + len(browser["results"])}, ensure_ascii=False))
