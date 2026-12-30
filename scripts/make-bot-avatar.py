"""Three character directions for the raqib Telegram bot avatar (512x512, flat)."""

from PIL import Image, ImageDraw, ImageFont
import pathlib

OUT = 512
SCALE = 4
S = OUT * SCALE

BG = (11, 11, 11)
CARD = (22, 22, 22)
LIME = (201, 241, 108)
ORANGE = (255, 159, 28)

F = pathlib.Path(__file__).parent.parent / ".fonts"


def anton(size):
    return ImageFont.truetype(str(F / "Anton-400.ttf"), size)


def canvas(color=BG):
    img = Image.new("RGB", (S, S), color)
    return img, ImageDraw.Draw(img)


def r_glyph(draw, box_top, size, color=LIME):
    """The 'r' from the wordmark, centred on x, top-aligned near box_top."""
    f = anton(int(size))
    b = draw.textbbox((0, 0), "r", font=f)
    x = (S - (b[2] - b[0])) / 2 - b[0]
    draw.text((x, box_top - b[1]), "r", font=f, fill=color)
    return b


# ------------------------------------------------------------------ 1. pulse
def direction_pulse(path):
    img, d = canvas()
    glyph_h = int(S * 0.56)
    r_glyph(d, S * 0.09, glyph_h)

    # one heartbeat trace under the mark, kept simple so it survives at 40px
    y = S * 0.80
    w = int(S * 0.05)
    x0, x1 = S * 0.13, S * 0.87
    step = (x1 - x0)
    pts = [
        (x0, y),
        (x0 + step * 0.30, y),
        (x0 + step * 0.38, y - S * 0.045),
        (x0 + step * 0.47, y + S * 0.10),
        (x0 + step * 0.56, y - S * 0.185),
        (x0 + step * 0.65, y + S * 0.03),
        (x0 + step * 0.72, y),
        (x1, y),
    ]
    d.line(pts, fill=LIME, width=w, joint="curve")
    for p in (pts[0], pts[-1]):
        d.ellipse([p[0] - w / 2, p[1] - w / 2, p[0] + w / 2, p[1] + w / 2], fill=LIME)

    img.resize((OUT, OUT), Image.LANCZOS).save(path)
    return path


# ------------------------------------------------------------------- 2. face
def direction_face(path):
    img, d = canvas()

    # a slightly uneven lime head, drawn by hand rather than from a rounded rect
    cx, cy = S / 2, S / 2
    half_w, half_h = S * 0.335, S * 0.315
    radius = S * 0.135
    head = Image.new("RGB", (S, S), BG)
    hd = ImageDraw.Draw(head)
    hd.rounded_rectangle(
        [cx - half_w, cy - half_h, cx + half_w, cy + half_h],
        radius=radius, fill=LIME,
    )
    img.paste(head.rotate(-3, resample=Image.BICUBIC, center=(cx, cy), fillcolor=BG))
    d = ImageDraw.Draw(img)

    # two eyes, one a shade bigger, set a little off centre: it is looking at you
    eye_r = S * 0.062
    left = (cx - S * 0.105, cy - S * 0.03)
    right = (cx + S * 0.098, cy - S * 0.045)
    for (ex, ey), r in ((left, eye_r), (right, eye_r * 0.92)):
        d.ellipse([ex - r, ey - r, ex + r, ey + r], fill=BG)
        d.ellipse([ex - r * 0.28, ey - r * 0.42, ex + r * 0.1, ey - r * 0.05], fill=LIME)

    # a short mouth, low and a little to the left
    mw = S * 0.055
    my = cy + S * 0.115
    d.line([(cx - mw, my), (cx + mw * 0.55, my + S * 0.012)], fill=BG, width=int(S * 0.026), joint="curve")
    for p in ((cx - mw, my), (cx + mw * 0.55, my + S * 0.012)):
        d.ellipse([p[0] - S * 0.013, p[1] - S * 0.013, p[0] + S * 0.013, p[1] + S * 0.013], fill=BG)

    img.resize((OUT, OUT), Image.LANCZOS).save(path)
    return path


# ----------------------------------------------------------------- 3. status
def direction_status(path):
    img, d = canvas(BG)

    # the card the mark sits in
    pad = S * 0.125
    d.rounded_rectangle([pad, pad, S - pad, S - pad], radius=S * 0.15, fill=CARD)

    glyph_h = int(S * 0.50)
    f = anton(glyph_h)
    b = d.textbbox((0, 0), "r", font=f)
    gx = (S - (b[2] - b[0])) / 2 - b[0]
    gy = (S - (b[3] - b[1])) / 2 - b[1]
    d.text((gx, gy), "r", font=f, fill=LIME)

    # a live dot on the card corner, ringed in the page colour so it reads as a badge
    dx, dy = S * 0.775, S * 0.205
    dot = S * 0.052
    d.ellipse([dx - dot * 1.65, dy - dot * 1.65, dx + dot * 1.65, dy + dot * 1.65], fill=BG)
    d.ellipse([dx - dot, dy - dot, dx + dot, dy + dot], fill=LIME)

    img.resize((OUT, OUT), Image.LANCZOS).save(path)
    return path


if __name__ == "__main__":
    out = pathlib.Path(__file__).parent.parent / "docs"
    out.mkdir(exist_ok=True)
    print(direction_pulse(out / "bot-pulse.png"))
    print(direction_face(out / "bot-face.png"))
    print(direction_status(out / "bot-status.png"))
