# Markdown playground

Streaming **bold**, *italic*, ~~strike~~, `inline code`, a [link](https://svelte.dev), and an autolink https://pi.dev.

## Lists

1. First item
2. Second item with a nested list
   - nested *bullet*
   - another one
3. Third

- [x] Done task
- [ ] Open task

> A blockquote with a gradient edge, spanning
> more than one line.

> [!TIP]
> GitHub-style alerts work too.

> [!WARNING]
> Mind the gap.

## Table

| Station | Departure | Platform | Delay |
| :------ | :-------: | -------: | ----- |
| Plaiul Nou Nord | 08:15 | 2 | +5 min |
| Valea Rece | 09:02 | 1 | on time |
| Orașul Nou | 10:48 | 7 | +12 min |

## Code

```ts
export function greet(name: string): string {
	// Highlighted with Shiki
	return `Hello, ${name}!`;
}
```

```bash
cfr route --from Sinaia --to "București Nord" --date tomorrow
```

## Math

Inline math $e^{i\pi} + 1 = 0$ and \(a^2 + b^2 = c^2\), then a display block:

$$
\int_0^\infty e^{-x^2}\,dx = \frac{\sqrt{\pi}}{2}
$$

\[
\nabla \cdot \vec{E} = \frac{\rho}{\varepsilon_0}
\]

## Diagram

```mermaid
flowchart LR
  A[Phone] -->|SSE| B(SvelteKit)
  B --> C{pi SDK}
  C --> D[llama-swap]
  C --> E[Cloud models]
```

Footnote reference[^1] and a horizontal rule:

---

Final paragraph with <kbd>Ctrl</kbd> + <kbd>Enter</kbd>.

[^1]: This is the footnote.
