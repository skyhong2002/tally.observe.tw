"""Generate the tally.observe.tw SVG and PNG brand assets (concept D: the stroke being written).

Requires fontTools, Pillow, rsvg-convert and Noto Serif CJK TC SemiBold, matching the
observe.tw family wordmarks (see traffic.observe.tw tools/brand-assets.py).
Run: python scripts/brand-assets.py [NotoSerifCJK-SemiBold.ttc]
"""
from pathlib import Path
from fontTools.ttLib import TTCollection
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.boundsPen import BoundsPen
import shutil, subprocess, sys, tempfile

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'public/brand'
OUT.mkdir(parents=True, exist_ok=True)
collection = TTCollection(sys.argv[1] if len(sys.argv) > 1 else '/usr/share/fonts/noto-cjk/NotoSerifCJK-SemiBold.ttc')
font = next(f for f in collection.fonts if f['name'].getDebugName(1) == 'Noto Serif CJK TC SemiBold')
glyphs, cmap = font.getGlyphSet(), font.getBestCmap()
U = font['head'].unitsPerEm
NAME = '開票畫面觀測站'
TITLE = '開票畫面觀測站'

def advance(ch, size):
    return glyphs[cmap[ord(ch)]].width * size / U

def outlined(text, x, baseline, size, color, spacing=.3):
    paths = []
    for ch in text:
        pen = SVGPathPen(glyphs)
        glyphs[cmap[ord(ch)]].draw(pen)
        paths.append(f'<path transform="translate({x:g} {baseline:g}) scale({size/U:g} {-size/U:g})" d="{pen.getCommands()}"/>')
        x += advance(ch, size) + spacing
    return f'<g fill="{color}">' + ''.join(paths) + '</g>'

def mark(ink, accent, small=False):
    """Open observation ring + 正 written up to its fifth stroke, which is half drawn in the accent colour."""
    weight = 5 if small else 4.5
    return (f'<g fill="none" stroke="{ink}" stroke-width="{weight}" stroke-linecap="round" stroke-linejoin="round">'
            '<path d="M39.42 9.17a24 24 0 1 0 15.41 15.41"/>'
            '<path d="M22.5 22H41.5M32 22V42M32 31.5H39.5M24.5 31.5V42"/>'
            f'<path d="M21 42H32.5" stroke="{accent}"/></g>'
            f'<circle cx="48.97" cy="15.03" r="4.25" fill="{accent}"/>')

def svg(name, width, height, body):
    value = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}" '
             f'role="img" aria-labelledby="title"><title id="title">{TITLE}</title>{body}</svg>\n')
    (OUT / name).write_text(value)

boxes = []
for ch in NAME:
    pen = BoundsPen(glyphs)
    glyphs[cmap[ord(ch)]].draw(pen)
    boxes.append(pen.bounds)
midline = (min(b[1] for b in boxes) + max(b[3] for b in boxes)) / 2
name_width = lambda size: sum(advance(ch, size) for ch in NAME) + .3 * (len(NAME) - 1)
horizontal_width = round(58 + name_width(30) + 4, 1)
stacked_width = round(max(284, name_width(36) + 32))

for variant, ink, accent in [('dark', '#EDEDED', '#FB923C'), ('light', '#18181B', '#C2410C'),
                             ('black', '#18181B', '#18181B'), ('white', '#FFFFFF', '#FFFFFF')]:
    svg(f'logo-mark-{variant}.svg', 64, 64, mark(ink, accent))
    body = '<g transform="translate(0 3) scale(.75)">' + mark(ink, accent) + '</g>'
    body += outlined(NAME, 58, 27 + midline * 30 / U, 30, ink)
    svg(f'logo-horizontal-{variant}.svg', horizontal_width, 54, body)
    body = f'<g transform="translate({(stacked_width - 104) / 2:g} 10) scale(1.625)">' + mark(ink, accent) + '</g>'
    body += outlined(NAME, (stacked_width - name_width(36)) / 2, 152 + midline * 36 / U, 36, ink)
    svg(f'logo-stacked-{variant}.svg', stacked_width, 190, body)

# Small optical size: heavier strokes on a charcoal tile; no wordmark.
svg('favicon.svg', 64, 64, '<rect width="64" height="64" rx="14" fill="#18181B"/><g transform="translate(2 2) scale(.9375)">' + mark('#EDEDED', '#FB923C', True) + '</g>')
# Platforms apply their own mask: keep the app icon full-bleed.
svg('app-icon.svg', 512, 512, '<rect width="512" height="512" fill="#18181B"/><g transform="translate(48 48) scale(6.5)">' + mark('#EDEDED', '#FB923C') + '</g>')

def png(source, width, target):
    subprocess.run(['rsvg-convert', '-w', str(width), '-o', str(target), str(source)], check=True)

for variant in ['dark', 'light']:
    png(OUT / f'logo-horizontal-{variant}.svg', round(horizontal_width * 4), OUT / f'logo-horizontal-{variant}.png')
    png(OUT / f'logo-stacked-{variant}.svg', stacked_width * 4, OUT / f'logo-stacked-{variant}.png')
    png(OUT / f'logo-mark-{variant}.svg', 1024, OUT / f'logo-mark-{variant}.png')
for size, name in [(180, 'apple-touch-icon.png'), (192, 'icon-192.png'), (512, 'icon-512.png')]:
    png(OUT / 'app-icon.svg', size, OUT / name)
from PIL import Image
with tempfile.TemporaryDirectory() as tmp:
    png(OUT / 'favicon.svg', 64, Path(tmp) / 'favicon.png')
    Image.open(Path(tmp) / 'favicon.png').save(OUT / 'favicon.ico', sizes=[(16, 16), (32, 32), (48, 48), (64, 64)])
license_file = Path('/usr/share/licenses/noto-fonts-cjk/LICENSE')
if license_file.exists():
    shutil.copyfile(license_file, OUT / 'FONT-LICENSE.txt')
print(horizontal_width, stacked_width)
