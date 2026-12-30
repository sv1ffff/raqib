#!/usr/bin/env python3
"""Instagram story (1080x1920) and feed post (1080x1080) for raqib."""
from PIL import Image, ImageDraw, ImageFont
import pathlib

F = pathlib.Path("/workspace/raqib/.fonts")
OUT = pathlib.Path("/workspace/raqib/docs")

BG = (11, 11, 11)
CARD = (18, 19, 25)
LIME = (198, 242, 106)
WHITE = (236, 235, 233)
GREY = (176, 176, 181)
DIM = (120, 120, 126)


def font(name, size):
    return ImageFont.truetype(str(F / name), size)


def wrap(draw, text, fnt, width):
    words, lines, line = text.split(), [], ""
    for w in words:
        trial = (line + " " + w).strip()
        if draw.textlength(trial, font=fnt) <= width:
            line = trial
        else:
            if line:
                lines.append(line)
            line = w
    if line:
        lines.append(line)
    return lines


def block(draw, lines, fnt, x, y, fill, leading):
    for line in lines:
        draw.text((x, y), line, font=fnt, fill=fill)
        y += leading
    return y


def mark(draw, x, y, size):
    """The lime tile with the r, same mark as the bot avatar."""
    draw.rounded_rectangle([x, y, x + size, y + size], radius=size * 0.26, fill=LIME)
    f = font("Anton-400.ttf", int(size * 0.66))
    bb = draw.textbbox((0, 0), "r", font=f)
    draw.text((x + (size - (bb[2] - bb[0])) / 2 - bb[0], y + (size - (bb[3] - bb[1])) / 2 - bb[1] - size * 0.06), "r", font=f, fill=BG)


def trace(draw, x, y, w, h, colour):
    """A heartbeat line, the same shape as the site's pulse mark."""
    pts = [(x, y + h * 0.5), (x + w * 0.26, y + h * 0.5), (x + w * 0.34, y + h * 0.34),
           (x + w * 0.42, y + h * 0.72), (x + w * 0.5, y), (x + w * 0.58, y + h * 0.64),
           (x + w * 0.66, y + h * 0.5), (x + w, y + h * 0.5)]
    draw.line(pts, fill=colour, width=max(3, int(h * 0.16)), joint="curve")


def story(path):
    """Story, no URL: the link goes in the caption, so the image carries none."""
    W, H = 1080, 1920
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    pad = 96

    # Instagram covers roughly the top and bottom 250px with its own UI,
    # so the mark starts below the top edge and nothing sits in the reply bar.
    mark(d, pad, 262, 96)
    d.text((pad + 128, 284), "raqib", font=font("Inter-600.ttf", 52), fill=WHITE)
    d.text((pad + 128, 346), "SITE MONITORING", font=font("Inter-500.ttf", 24), fill=DIM)

    y = 500
    head = font("Anton-400.ttf", 120)
    y = block(d, ["YOUR SITE", "IS DOWN."], head, pad, y, WHITE, 126)
    y = block(d, ["YOU SHOULD", "KNOW FIRST."], head, pad, y + 6, LIME, 126)

    trace(d, pad, y + 62, 400, 70, LIME)

    sub = font("Inter-400.ttf", 36)
    body = ("raqib checks every site you run, every few minutes: uptime, "
            "certificate expiry, SEO and broken links. When one breaks, "
            "Telegram tells you. Not a customer.")
    lines = wrap(d, body, sub, W - pad * 2 - 20)
    y = block(d, lines, sub, pad, y + 190, GREY, 52)

    rule_y = H - 470
    assert y < rule_y - 30, f"body collides with the footer rule: {y} vs {rule_y}"
    d.line([(pad, rule_y), (W - pad, rule_y)], fill=(40, 40, 46), width=2)
    d.text((pad, rule_y + 56), "Three sites, no card, no server to pay for.",
           font=font("Inter-400.ttf", 34), fill=GREY)

    img.save(path)
    return path


def post(path):
    W = H = 1080
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    pad = 84

    mark(d, pad, pad, 76)
    d.text((pad + 100, pad + 14), "raqib", font=font("Inter-600.ttf", 42), fill=WHITE)

    y = 236
    head = font("Anton-400.ttf", 94)
    y = block(d, ["FIND OUT YOUR", "SITE IS DOWN"], head, pad, y, WHITE, 98)
    y = block(d, ["BEFORE YOUR", "CUSTOMER TELLS YOU."], head, pad, y + 4, LIME, 98)

    y = trace(d, pad, y + 34, 300, 52, LIME) or y + 34 + 52

    sub = font("Inter-400.ttf", 30)
    body = ("Uptime, certificates, SEO and broken links checked around the clock, "
            "with one alert on Telegram when something breaks.")
    lines = wrap(d, body, sub, W - pad * 2 - 40)
    rule_y = H - 150
    y = block(d, lines, sub, pad, y + 62, GREY, 42)
    assert y < rule_y - 16, f"body collides with the url rule: {y} vs {rule_y}"

    d.line([(pad, rule_y), (W - pad, rule_y)], fill=(40, 40, 46), width=2)
    d.text((pad, rule_y + 34), "raqib.saiff.cyou", font=font("Inter-600.ttf", 46), fill=LIME)
    d.text((W - pad, rule_y + 44), "FREE", font=font("Inter-500.ttf", 26), fill=DIM, anchor="ra")

    img.save(path)
    return path


def face_layer(size, tilt, look=(-0.05, -0.08)):
    """The bot face: a lime head, two uneven eyes, a short mouth. Drawn flat, on alpha."""
    layer = Image.new("RGBA", (size * 2, size * 2), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    c = size
    half_w, half_h = size * 0.72, size * 0.66
    d.rounded_rectangle([c - half_w, c - half_h, c + half_w, c + half_h],
                        radius=size * 0.26, fill=LIME + (255,))
    eye_r = size * 0.165
    for (ex, ey), r in (((c - size * 0.25, c - size * 0.05), eye_r),
                        ((c + size * 0.23, c - size * 0.11), eye_r * 0.9)):
        d.ellipse([ex - r, ey - r, ex + r, ey + r], fill=BG + (255,))
        d.ellipse([ex - r * 0.34 + look[0] * size, ey - r * 0.46 + look[1] * size,
                   ex + r * 0.06 + look[0] * size, ey - r * 0.08 + look[1] * size], fill=LIME + (255,))
    mw = size * 0.12
    my = c + size * 0.30
    d.line([(c - mw, my), (c + mw * 0.65, my + size * 0.035)], fill=BG + (255,),
           width=int(size * 0.06), joint="curve")
    for pt in ((c - mw, my), (c + mw * 0.65, my + size * 0.035)):
        rr = size * 0.03
        d.ellipse([pt[0] - rr, pt[1] - rr, pt[0] + rr, pt[1] + rr], fill=BG + (255,))
    return layer.rotate(tilt, resample=Image.BICUBIC, center=(c, c), fillcolor=(0, 0, 0, 0))


def story_face(path):
    """The character carries the story: big and tilted, with the pulse running behind it."""
    W, H = 1080, 1920
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    pad = 96

    # the pulse runs across the frame and the face sits on top of it; the spike
    # is kept out to the left so the face does not swallow it
    trace(d, -540, 700, 1380, 190, LIME)
    d.line([(760, 795), (W + 20, 795)], fill=LIME, width=int(190 * 0.16), joint="curve")

    size = 320
    face = face_layer(size, -7)
    img.paste(face, (540 - size, 700 - size), face)
    d = ImageDraw.Draw(img)

    mark(d, pad, 262, 84)
    d.text((pad + 108, 278), "raqib", font=font("Inter-600.ttf", 46), fill=WHITE)

    y = 1000
    head = font("Anton-400.ttf", 92)
    y = block(d, ["YOUR SITE IS DOWN."], head, pad, y, WHITE, 96)
    y = block(d, ["YOU SHOULD", "KNOW FIRST."], head, pad, y + 6, LIME, 96)

    sub = font("Inter-400.ttf", 34)
    body = ("raqib checks every site you run, every few minutes: uptime, "
            "certificate expiry, SEO and broken links. When one breaks, "
            "Telegram tells you. Not a customer.")
    lines = wrap(d, body, sub, W - pad * 2 - 20)
    y = block(d, lines, sub, pad, y + 74, GREY, 50)

    rule_y = H - 330
    assert y < rule_y - 24, f"body collides with the footer rule: {y} vs {rule_y}"
    d.line([(pad, rule_y), (W - pad, rule_y)], fill=(40, 40, 46), width=2)
    d.text((pad, rule_y + 54), "Three sites, no card, no server to pay for.",
           font=font("Inter-400.ttf", 32), fill=GREY)

    img.save(path)
    return path


if __name__ == "__main__":
    print(story(OUT / "ig-story-nourl.png"))
    print(story_face(OUT / "ig-story-face.png"))
    print(post(OUT / "ig-post.png"))
