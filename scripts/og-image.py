"""Render public/brand/og-image.png (1200x630) for link previews.

Requires fontTools, rsvg-convert and Noto Serif/Sans CJK TC (system fonts).
Run: python scripts/og-image.py
"""
from pathlib import Path
from fontTools.ttLib import TTCollection
from fontTools.pens.svgPathPen import SVGPathPen
import subprocess, tempfile

ROOT = Path(__file__).resolve().parents[1]

def face(path, name):
    return next(f for f in TTCollection(path).fonts if f['name'].getDebugName(1) == name)

SERIF = face('/usr/share/fonts/noto-cjk/NotoSerifCJK-Bold.ttc', 'Noto Serif CJK TC')
SANS = face('/usr/share/fonts/noto-cjk/NotoSansCJK-Bold.ttc', 'Noto Sans CJK TC')

def text(font, s, x, baseline, size, color, spacing=0.0):
    glyphs, cmap, upm = font.getGlyphSet(), font.getBestCmap(), font['head'].unitsPerEm
    out = []
    for ch in s:
        name = cmap.get(ord(ch))
        if name is None:
            x += size * 0.3
            continue
        pen = SVGPathPen(glyphs)
        glyphs[name].draw(pen)
        out.append(f'<path transform="translate({x:g} {baseline:g}) scale({size/upm:g} {-size/upm:g})" d="{pen.getCommands()}"/>')
        x += glyphs[name].width * size / upm + spacing
    return f'<g fill="{color}">' + ''.join(out) + '</g>'

ink, accent, gold = '#EDEDED', '#FB923C', '#E5B971'
mark = (f'<g fill="none" stroke="{ink}" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round">'
        '<path d="M39.42 9.17a24 24 0 1 0 15.41 15.41"/><path d="M22.5 22H41.5M32 22V42M32 31.5H39.5M24.5 31.5V42"/>'
        f'<path d="M21 42H32.5" stroke="{accent}"/></g><circle cx="48.97" cy="15.03" r="4.25" fill="{accent}"/>')
body = ('<rect width="1200" height="630" fill="#101622"/>'
        f'<rect y="600" width="1200" height="30" fill="{gold}"/>'
        f'<g transform="translate(96 96) scale(3.4)">{mark}</g>'
        + text(SANS, '2026 九合一・即時', 96, 370, 34, gold, 2)
        + text(SERIF, '開票畫面觀測站', 92, 470, 104, ink, 2)
        + text(SANS, '六都市長開票：各台與中選會直播畫面的票數，每 5 秒比對', 96, 540, 32, '#BDB7AD')
        + text(SANS, 'tally.observe.tw', 860, 170, 34, '#BDB7AD'))
svg = f'<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">{body}</svg>'
with tempfile.NamedTemporaryFile('w', suffix='.svg', delete=False) as handle:
    handle.write(svg)
subprocess.run(['rsvg-convert', '-w', '1200', '-h', '630', '-o', str(ROOT / 'public/brand/og-image.png'), handle.name], check=True)
