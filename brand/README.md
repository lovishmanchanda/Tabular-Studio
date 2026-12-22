# Tabular Studio brand assets

The mark is a **T built from table cells**. The three top cells are ink (the rows a model learns from), the middle cell is green (validation rows) and the bottom cell is amber (the sealed test rows). The interface uses the same three colours for the same three things.

| File | Use |
|---|---|
| `tabular-studio-mark.svg` | The master mark. Follows the reader's light or dark setting |
| `tabular-studio-mark-mono.svg` | One colour (takes the text colour), for print or a single-ink background |
| `tabular-studio-mark.png` | 512 × 512, transparent, for light backgrounds |
| `lockup-light.png`, `lockup-dark.png` | Mark and name side by side, for slides and posts |
| `avatar.png` | 512 × 512 square, for profile pictures |
| `github-social.png` | 1280 × 640, for the repository's social preview (set by hand in the repository settings) |

The icons the site itself serves are in `apps/web/public/`: `favicon.svg`, `favicon.png`, `apple-touch-icon.png`, `icon-192.png`, `icon-512.png`, `icon-maskable-512.png` and `social-card.png`.

## Colour

| Role | On light | On dark |
|---|---|---|
| Ink: text, main button, training rows | `#1A1917` | `#EDEBE4` |
| Green: validation, and anything healthy | `#2F8F5B` | `#5CBF8A` |
| Amber: sealed test rows | `#E09A2B` | `#E6AC55` |
| Background | `#F7F6F3` (warm paper) | `#121211` |

Colour is kept for meaning: buttons and links are ink, not a brand colour. Text uses darker or lighter shades of green, amber and red so that it stays readable; see `apps/web/src/styles/tokens.css`. No gradients and no glows.

## Name

Write it "Tabular Studio": two words, both capitalised. In code and addresses it is `tabular-studio`.

## Rules

- Keep clear space around the mark of at least one cell.
- Do not recolour single cells, rotate the mark or add effects to it.
- Below 16 px use the favicon, which has tighter gaps.
