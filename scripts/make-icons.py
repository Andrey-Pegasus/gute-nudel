"""Erzeugt die App-Symbole aus der Pixel-Nudel: python3 scripts/make-icons.py"""
from pathlib import Path
from PIL import Image, ImageDraw

# Dasselbe Raster wie NUDEL in src/App.tsx
NUDEL = [
    '....kkkkkk....',
    '..kkyyyyyykk..',
    '.kyyykyyykyyyk',
    'kkkkkkkkkkkkkk',
    'kwwwwwwwwwwwwk',
    'kwwkwwwwwwkwwk',
    'kwwkwwwwwwkwwk',
    'kwpwwwwwwwwpwk',
    '.kwwkwwwwkwwk.',
    '.kwwwkkkkwwwk.',
    '..kwwwwwwwwk..',
    '...kkkkkkkk...',
]
PAL = {'k': '#0e1512', 'y': '#ffd23f', 'w': '#fffaf0', 'p': '#ff9aa2'}
BG = '#23322c'
OUT = Path(__file__).resolve().parent.parent / 'public'
COLS, ROWS = len(NUDEL[0]), len(NUDEL)


def png(size: int, cell: int) -> None:
    """cell = Kantenlänge eines Pixels; ganze Zahl, damit die Kanten scharf bleiben"""
    img = Image.new('RGB', (size, size), BG)
    d = ImageDraw.Draw(img)
    x0, y0 = (size - COLS * cell) // 2, (size - ROWS * cell) // 2
    for r, row in enumerate(NUDEL):
        for c, ch in enumerate(row):
            if ch != '.':
                x, y = x0 + c * cell, y0 + r * cell
                d.rectangle([x, y, x + cell - 1, y + cell - 1], fill=PAL[ch])
    img.save(OUT / f'icon-{size}.png')


def svg() -> None:
    rects = ''.join(
        f'<rect x="{c}" y="{r + 1}" width="1" height="1" fill="{PAL[ch]}"/>'
        for r, row in enumerate(NUDEL)
        for c, ch in enumerate(row)
        if ch != '.'
    )
    (OUT / 'icon.svg').write_text(
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {COLS} {COLS}" shape-rendering="crispEdges">{rects}</svg>\n'
    )


# 192 und 512 bleiben in der sicheren Zone für runde Masken, 180 (iPhone) darf größer sein
png(192, 8)
png(512, 22)
png(180, 9)
svg()
