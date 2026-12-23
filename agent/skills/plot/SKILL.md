---
name: plot
description: Generate publication-quality charts (line, scatter, bar, etc.) using matplotlib. Dark theme by default. Always self-review the output image before presenting it to the user with show_image.
---

# Plotting Skill

Generate clean, modern charts using matplotlib with a dark theme.

## Path resolution

Resolve all relative paths in this skill against the skill directory (the directory containing this `SKILL.md`), not the user's working directory.

## Setup

matplotlib is not available system-wide. Create a venv and install it:

```bash
python3 -m venv ./plot_venv
./plot_venv/bin/pip install matplotlib --quiet
```

Run plots with:
```bash
./plot_venv/bin/python3 script.py
```

## Workflow

1. **Write the plot script** using the template below.
2. **Run it** to generate a PNG.
3. **Read the output image** with the `read` tool — **always** before showing it to the user.
4. **Check for these common failures** (see checklist below). If any fail, fix and re-run.
5. Only present the image after it passes self-review: show it with the `show_image` tool (the user cannot see images you read, or a path you name).

## Self-Review Checklist

After generating a plot, read the image and verify:

- [ ] **All data points are visible** — not crushed at edges or below the axis
- [ ] **The curve/lines are clearly visible** against the background
- [ ] **Text labels don't overlap** each other or data points
- [ ] **X-axis range fits the data** — no huge empty margins (set `xlim` tight around data)
- [ ] **Y-axis range fits the data** — on log scale, check that small values aren't below `ylim`
- [ ] **Title and axis labels are readable** and not clipped
- [ ] **Annotations and arrows point to the right locations**
- [ ] **Color contrast is sufficient** — text and data are legible on the dark background

## Design Rules

- **Dark background**: `#1a1a2e` for figure and axes
- **Primary accent**: `#e94560` (red/pink) for main data curves
- **Highlight color**: `#53d8fb` (cyan) for special points/zones
- **Text**: `#ffffff` for titles, `#a0a0b0` for labels, `#e8e8f8` for data labels
- **Grid**: white, `alpha=0.08`
- **Spines**: `#333355`, left + bottom only
- **DPI**: 200, `bbox_inches='tight'`
- **Font sizes**: title 16-18, axis labels 13-14, tick labels 9-10, annotations 10-12

## Critical: Axis Range Rules

1. **Use the data's native units as the primary axis**. If USDA data is in °F, make °F the bottom axis and °C the top secondary axis. Don't convert everything to °C and lose the natural spread.

2. **Set `xlim` and `ylim` tight around the actual data**, not round numbers far outside it. Add ~10% padding, not 50%.

3. **On log scale, `ylim` lower bound must be below your smallest data point**. If your smallest value is 0.17 min, set `ylim` bottom to 0.1 or lower.

4. **For secondary axes**, use fewer ticks (only at data points or major intervals) to avoid label crowding.

## Template

```python
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
import matplotlib.ticker as ticker
import numpy as np

# ── Data ──
x = np.array([...])
y = np.array([...])

# ── Figure ──
fig, ax = plt.subplots(figsize=(11, 6.5))
fig.patch.set_facecolor('#1a1a2e')
ax.set_facecolor('#1a1a2e')

# ── Plot ──
ax.plot(x, y, color='#e94560', linewidth=3, zorder=3)
ax.scatter(x, y, color='#ffffff', s=150, zorder=5, edgecolors='#e94560', linewidths=2.5)

# ── Annotations ──
# Stagger labels above/below to avoid overlap:
offsets = [(12, 10), (12, -16), (12, 10), (12, -16)]
for (xi, yi), (dx, dy) in zip(zip(x, y), offsets):
    ax.annotate(f'{yi:.1f}', (xi, yi), textcoords="offset points",
                xytext=(dx, dy), ha='left', fontsize=9.5, color='#e8e8f8', fontweight='bold')

# ── Axes ──
ax.set_xlabel('X Label', fontsize=14, color='#a0a0b0', fontweight='bold')
ax.set_ylabel('Y Label', fontsize=14, color='#a0a0b0', fontweight='bold')
ax.set_title('Chart Title', fontsize=17, color='#ffffff', fontweight='bold', pad=15)

# Tight limits — 10% padding around data
ax.set_xlim(x.min() * 0.97, x.max() * 1.03)
ax.set_ylim(y.min() * 0.5, y.max() * 1.2)  # adjust for log scale

ax.set_yscale('log')  # if data spans orders of magnitude
ax.grid(True, alpha=0.08, color='#ffffff', linestyle='-')

for spine in ['left', 'bottom']:
    ax.spines[spine].set_color('#333355')
    ax.spines[spine].set_linewidth(1.5)
ax.spines['right'].set_visible(False)
ax.spines['top'].set_visible(False)
ax.tick_params(colors='#a0a0b0', labelsize=10)

# ── Save ──
plt.tight_layout()
plt.savefig('output.png', dpi=200, bbox_inches='tight', facecolor=fig.get_facecolor())
```

## Log-Linear Interpolation

For curves that follow exponential decay (pasteurization, half-life, etc.):

```python
def interp_log(t0, p0, t1, p1, t):
    """Log-linear interpolation between two points."""
    frac = (t - t0) / (t1 - t0)
    return 10 ** (np.log10(p0) + frac * (np.log10(p1) - np.log10(p0)))
```

## Common Pitfalls (Learned from Field)

| Mistake | Fix |
|---|---|
| Axis range too wide → data bunched on one side | Set `xlim`/`ylim` tight around data |
| °C primary axis for °F data → compressed x-range | Use data's native units as primary axis |
| Log scale crushes small values below visible area | Set `ylim` bottom below smallest value |
| All labels on same side → overlap | Stagger labels above/below with alternating offsets |
| Secondary axis too many ticks → crowded labels | Only place ticks at data points or major intervals |
| Never checking output → presenting broken charts | **Always read the image before presenting** |
