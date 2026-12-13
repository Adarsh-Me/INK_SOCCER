"""Compose the CrazyGames cover set from an in-game screenshot.

Rules from docs.crazygames.com/requirements/game-covers:
  - 1920x1080 (16:9), 800x1200 (2:3), 800x800 (1:1)
  - ONLY the game title as text, no borders, no icons/logos, no "Play now"
  - not blurry / pixelated
So: crop, add a soft vignette for legibility, draw the title in the game's own
ink + gold palette.
"""
from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageEnhance
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "covers", "raw", "volley2.png")
OUT = os.path.join(ROOT, "covers")
GOLD = (255, 212, 59)
INK = (23, 16, 43)

FONTS = [
    r"C:\Windows\Fonts\ariblk.ttf",
    r"C:\Windows\Fonts\arialbd.ttf",
    r"C:\Windows\Fonts\segoeuib.ttf",
]


def font(size):
    for f in FONTS:
        if os.path.exists(f):
            return ImageFont.truetype(f, size)
    return ImageFont.load_default()


def cover(src, size, focus, title_xy, title_size, shade, zoom=1.0):
    """Crop `src` around `focus` (0..1, 0..1) to `size`, shade one edge, title."""
    tw, th = size
    sw, sh = src.size
    scale = max(tw / sw, th / sh) * zoom
    nw, nh = int(sw * scale + 0.5), int(sh * scale + 0.5)
    big = src.resize((nw, nh), Image.LANCZOS)

    # focus point in the scaled image, then clamp the crop window inside it
    fx, fy = int(nw * focus[0] - tw / 2), int(nh * focus[1] - th / 2)
    fx = max(0, min(nw - tw, fx))
    fy = max(0, min(nh - th, fy))
    img = big.crop((fx, fy, fx + tw, fy + th)).convert("RGB")

    # legibility shade: a soft gradient from one edge
    shade_layer = Image.new("L", (tw, th), 0)
    sd = ImageDraw.Draw(shade_layer)
    band = int(th * 0.55)
    for i in range(band):
        # darkest at the edge the title sits on, fading away from it
        edge = i if title_xy[1] > th * 0.5 else (band - 1 - i)
        a = int(shade * 255 * (edge / band) ** 1.6)
        y = th - band + i if title_xy[1] > th * 0.5 else i
        sd.line([(0, y), (tw, y)], fill=a)
    img = Image.composite(Image.new("RGB", (tw, th), INK), img, shade_layer)

    # slight contrast/saturation lift so it does not read as a raw screenshot
    img = ImageEnhance.Contrast(img).enhance(1.06)
    img = ImageEnhance.Color(img).enhance(1.08)

    # title: ink outline under gold fill, tracked out
    draw = ImageDraw.Draw(img)
    f = font(title_size)
    text = "INK STRIKER"
    track = int(title_size * 0.06)
    widths = [draw.textlength(ch, font=f) for ch in text]
    total = sum(widths) + track * (len(text) - 1)
    x = title_xy[0] - total / 2
    y = title_xy[1]
    outline = max(3, title_size // 11)
    for ch, w in zip(text, widths):
        for ox in range(-outline, outline + 1, 2):
            for oy in range(-outline, outline + 1, 2):
                draw.text((x + ox, y + oy), ch, font=f, fill=INK)
        draw.text((x, y), ch, font=f, fill=GOLD)
        x += w + track
    return img


def main():
    src = Image.open(SRC).convert("RGB")
    os.makedirs(OUT, exist_ok=True)

    # landscape: player is centred around (0.5, 0.62) in the frame
    cover(src, (1920, 1080), (0.50, 0.62), (960, 850), 132, 0.85, zoom=1.45).save(os.path.join(OUT, "cover-1920x1080.png"))
    # portrait: tight on the striker + ball, title up top
    cover(src, (800, 1200), (0.55, 0.47), (400, 120), 74, 0.8, zoom=1.35).save(os.path.join(OUT, "cover-800x1200.png"))
    # square
    cover(src, (800, 800), (0.52, 0.52), (400, 660), 62, 0.85, zoom=1.35).save(os.path.join(OUT, "cover-800x800.png"))
    print("wrote", ", ".join(sorted(os.listdir(OUT))))


if __name__ == "__main__":
    main()
