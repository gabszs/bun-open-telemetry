"""Plot measured mixed-workload overhead. Requires matplotlib==3.9.4."""
import glob
import json
import statistics
from pathlib import Path
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

rows = [json.loads(line) for name in glob.glob("artifacts/macro-*.jsonl") for line in open(name)]
rows = [row for row in rows if row["workload"] == "mixed" and row["concurrency"] == 64 and row["errors"] == 0]
base = {row["repetition"]: row for row in rows if row["variant"] == "baseline"}
labels = ["sdk", "pg", "redis", "s3", "fetch", "runtime", "http", "host", "all"]
fig, axes = plt.subplots(1, 3, figsize=(13, 5.7), sharey=True)
fields = [
    ("CPU / request", "% vs baseline", lambda r, b: 100 * (r["cpuUsPerRequest"] / b["cpuUsPerRequest"] - 1)),
    ("Throughput loss", "% vs baseline", lambda r, b: 100 * (1 - r["throughput"] / b["throughput"])),
    ("Sampled peak RSS", "MiB vs baseline", lambda r, b: (r["rssPeak"] - b["rssPeak"]) / 1048576),
]
for axis, (title, unit, measure) in zip(axes, fields):
    values = [[measure(row, base[row["repetition"]]) for row in rows if row["variant"] == label] for label in labels]
    medians = [statistics.median(value) for value in values]
    errors = [[median - min(value) for median, value in zip(medians, values)], [max(value) - median for median, value in zip(medians, values)]]
    colors = ["#d05a37" if label == "all" else "#3574a8" for label in labels]
    axis.barh(labels, medians, color=colors, xerr=errors, capsize=3, alpha=.9)
    axis.axvline(0, color="#777", linewidth=.8)
    axis.set_title(title, fontsize=12, fontweight="bold")
    axis.set_xlabel(unit)
    axis.grid(axis="x", alpha=.2)
    axis.set_axisbelow(True)
    axis.spines[["top", "right"]].set_visible(False)
axes[0].invert_yaxis()
fig.suptitle("Bun instrumentation overhead · real mixed CRUD/cache/S3/HTTP", fontsize=15, fontweight="bold")
fig.text(.5, .015, "64 concurrent clients · 3 repetitions · median + min/max · traces 100% · metrics every 1 s\nLinux VM, 2-CPU application container; negative deltas may be noise. Diagnostic profiling is a separate pass.", ha="center", fontsize=9, color="#555")
fig.tight_layout(rect=[0, .08, 1, .94])
Path("artifacts/charts").mkdir(parents=True, exist_ok=True)
fig.savefig("artifacts/charts/mixed-overhead.svg", bbox_inches="tight")
fig.savefig("artifacts/charts/mixed-overhead.png", dpi=160, bbox_inches="tight")
