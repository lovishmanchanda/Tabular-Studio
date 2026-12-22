# Tabular Studio brand assets

The mark is a **T built from table cells**. The three top cells are violet (the rows a model learns from), the middle cell is teal (validation rows) and the bottom cell is amber (the sealed test rows). The interface uses the same three colours for the same three things.

| File | Use |
|---|---|
| `tabular-studio-mark.svg` | The master mark. Sharp at any size, on light or dark |
| `tabular-studio-mark-mono.svg` | One colour (takes the text colour), for print or a single-ink background |
| `tabular-studio-mark.png` | 512 × 512, transparent |
| `lockup-light.png`, `lockup-dark.png` | Mark and name side by side, for slides and posts |
| `avatar.png` | 512 × 512 square, for profile pictures |
| `github-social.png` | 1280 × 640, for the repository's social preview (set by hand in the repository settings) |

The icons the site itself serves are in `apps/web/public/`: `favicon.svg`, `favicon.png`, `apple-touch-icon.png`, `icon-192.png`, `icon-512.png`, `icon-maskable-512.png` and `social-card.png`.

## Colour

| Role | Value |
|---|---|
| Violet (training, and the brand colour) | `#8B7CF6` |
| Teal (validation) | `#1FB5A4` |
| Amber (sealed test) | `#F2A93B` |
| Ink, for dark backgrounds | `#0B0F1C` |

Text and buttons use darker or lighter shades of these so that they stay readable; see `apps/web/src/styles/tokens.css`.

## Name

Write it "Tabular Studio": two words, both capitalised. In code and addresses it is `tabular-studio`.

## Rules

- Keep clear space around the mark of at least one cell.
- Do not recolour single cells, rotate the mark or add effects to it.
- Below 16 px use the favicon, which has tighter gaps.
