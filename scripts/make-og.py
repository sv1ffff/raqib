"""Render the Open Graph card for raqib (1200x630).

Needs Anton and Inter as TTF in .fonts/ next to the repo root:
  curl -s "https://fonts.googleapis.com/css2?family=Anton&family=Inter:wght@400;500;600;700" \
    | grep -o "https://[^)]*\.ttf" | xargs -n1 curl -sO
and rename them Anton-400.ttf, Inter-400.ttf and so on.
"""

from PIL import Image, ImageDraw, ImageFont, ImageFilter
import pathlib

W, H = 1200, 630
BG = (11, 11, 11)
CARD = (22, 22, 22)
LINE = (255, 255, 255, 18)
TEXT = (242, 242, 242)
MUTED = (150, 150, 150)
LIME = (201, 241, 108)
LIME_BG_TOP = (232, 250, 188)
LIME_BG_MID = (211, 239, 151)
LIME_BG_BOT = (194, 232, 120)

F = pathlib.Path(__file__).parent.parent / ".fonts"
anton = lambda size: ImageFont.truetype(str(F / "Anton-400.ttf"), size)
inter = lambda size, w=400: ImageFont.truetype(str(F / f"Inter-{w}.ttf"), size)

DASH = Image.open(pathlib.Path(__file__).parent.parent / "docs" / "dashboard.png").convert("RGB")


def rounded(size, radius, fill, outline=None, width=1):
    img = Image.new("RGBA", size, (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([0, 0, size[0] - 1, size[1] - 1], radius=radius, fill=fill,
                        outline=outline, width=width)
    return img


def shadow(canvas, box, radius, blur=28, alpha=120, offset=(0, 18)):
    layer = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    d.rounded_rectangle(
        [box[0] + offset[0], box[1] + offset[1], box[2] + offset[0], box[3] + offset[1]],
        radius=radius, fill=(0, 0, 0, alpha),
    )
    canvas.alpha_composite(layer.filter(ImageFilter.GaussianBlur(blur)))


def tracked(draw, xy, text, font, fill, tracking=0):
    x, y = xy
    for ch in text:
        draw.text((x, y), ch, font=font, fill=fill)
        x += draw.textlength(ch, font=font) + tracking
    return x


def logo_chip(size=66, radius=20):
    chip = rounded((size, size), radius, LIME)
    d = ImageDraw.Draw(chip)
    f = anton(int(size * 0.62))
    b = d.textbbox((0, 0), "r", font=f)
    d.text(((size - (b[2] - b[0])) / 2 - b[0], (size - (b[3] - b[1])) / 2 - b[1] - size * 0.04),
           "r", font=f, fill=(11, 11, 11))
    return chip


def dash_card(width, height, radius=20, border=(255, 255, 255, 26)):
    # Inside the lime page margin of the screenshot.
    src_w, src_h = 1340, 880
    ratio = width / height
    take_h = min(src_h, int(src_w / ratio))
    crop = DASH.crop((50, 46, 50 + src_w, 46 + take_h))
    crop = crop.resize((width, height), Image.LANCZOS)
    mask = Image.new("L", (width, height), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, width - 1, height - 1], radius=radius, fill=255)
    card = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    card.paste(crop, (0, 0), mask)
    d = ImageDraw.Draw(card)
    d.rounded_rectangle([0, 0, width - 1, height - 1], radius=radius, outline=border, width=2)
    return card


def glow(size, center, radius, color, alpha=90):
    layer = Image.new("RGBA", size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    d.ellipse([center[0] - radius, center[1] - radius, center[0] + radius, center[1] + radius],
              fill=color + (alpha,))
    return layer.filter(ImageFilter.GaussianBlur(radius // 2))


def dot_grid(draw, x0, y0, cols, rows, step=18, color=(255, 255, 255, 16)):
    for c in range(cols):
        for r in range(rows):
            draw.ellipse([x0 + c * step, y0 + r * step, x0 + c * step + 3, y0 + r * step + 3],
                         fill=color)


def pill(img, xy, text, font, pad=(18, 10)):
    """Draw one lime pill on its own layer so the fill actually blends."""
    x, y = xy
    d0 = ImageDraw.Draw(img)
    w = d0.textlength(text, font=font)
    h = font.size + pad[1] * 2 - 2
    layer = Image.new("RGBA", img.size, (0, 0, 0, 0))
    ld = ImageDraw.Draw(layer)
    ld.rounded_rectangle([x, y, x + w + pad[0] * 2, y + h], radius=h // 2,
                         fill=LIME + (26,), outline=LIME + (90,), width=1)
    ld.text((x + pad[0], y + pad[1] - 2), text, font=font, fill=LIME + (255,))
    img.alpha_composite(layer)
    return x + w + pad[0] * 2


# ---------------------------------------------------------------- direction A
def direction_a(path):
    img = Image.new("RGBA", (W, H), BG + (255,))
    img.alpha_composite(glow((W, H), (980, 40), 520, LIME, 34))
    img.alpha_composite(glow((W, H), (240, 620), 420, LIME, 14))
    d = ImageDraw.Draw(img)
    dot_grid(d, 74, 470, 10, 3)

    img.alpha_composite(logo_chip(), (72, 74))
    tracked(d, (158, 62), "RAQIB", anton(96), TEXT, tracking=2)

    tag = inter(31, 500)
    d.text((74, 214), "Watching your sites, so you", font=tag, fill=TEXT)
    d.text((74, 256), "find out before anyone else does.", font=tag, fill=TEXT)

    pf = inter(17, 600)
    x = 74
    for label in ["UPTIME · 5 MIN", "TLS", "SEO", "BROKEN LINKS"]:
        x = pill(img, (x, 330), label, pf) + 10

    d.text((74, 528), "raqib.saiff.cyou", font=inter(22, 600), fill=LIME)

    card = dash_card(660, 440, radius=22).rotate(-4.2, expand=True, resample=Image.BICUBIC)
    pos = (664, 96)
    shadow(img, (pos[0], pos[1], pos[0] + card.width, pos[1] + card.height), 26, blur=30, alpha=150)
    img.alpha_composite(card, pos)
    img.convert("RGB").save(path, quality=95)
    return path


# ---------------------------------------------------------------- direction B
def direction_b(path):
    img = Image.new("RGBA", (W, H), LIME_BG_MID + (255,))
    top = Image.new("RGBA", (W, H), LIME_BG_TOP + (255,))
    grad = Image.linear_gradient("L").resize((W, H))
    img = Image.composite(top, img, grad.point(lambda v: int(v * 0.75)))

    card = rounded((W - 88, H - 88), 34, CARD + (255,), outline=(255, 255, 255, 20), width=2)
    shadow(img, (44, 44, W - 44, H - 44), 34, blur=34, alpha=90)
    img.alpha_composite(card, (44, 44))
    d = ImageDraw.Draw(img)

    img.alpha_composite(logo_chip(60, 18), (104, 104))
    tracked(d, (182, 96), "RAQIB", anton(74), TEXT, tracking=2)

    tag = inter(27, 500)
    d.text((106, 200), "Watching your sites, so you find out", font=tag, fill=TEXT)
    d.text((106, 238), "before anyone else does.", font=tag, fill=TEXT)

    pf = inter(16, 600)
    x = 106
    for label in ["UPTIME", "TLS", "SEO", "LINKS"]:
        x = pill(img, (x, 300), label, pf) + 9

    d.text((106, 396), "raqib.saiff.cyou", font=inter(20, 600), fill=LIME)

    shot = dash_card(520, 360, radius=18)
    pos = (612, 120)
    shadow(img, (pos[0], pos[1], pos[0] + shot.width, pos[1] + shot.height), 22, blur=26, alpha=110)
    img.alpha_composite(shot, pos)
    img.convert("RGB").save(path, quality=95)
    return path


if __name__ == "__main__":
    out = pathlib.Path(__file__).parent.parent / "docs"
    out.mkdir(exist_ok=True)
    print(direction_a(out / "og-a.png"))
    print(direction_b(out / "og-b.png"))
