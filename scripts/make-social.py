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
    W, H = 1080, 1920
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    pad = 96

    mark(d, pad, pad, 96)
    d.text((pad + 128, pad + 22), "raqib", font=font("Inter-600.ttf", 52), fill=WHITE)
    d.text((pad + 128, pad + 84), "SITE MONITORING", font=font("Inter-500.ttf", 24), fill=DIM)

    y = 420
    head = font("Anton-400.ttf", 132)
    y = block(d, ["YOUR SITE", "IS DOWN."], head, pad, y, WHITE, 138)
    y = block(d, ["YOU SHOULD", "KNOW FIRST."], head, pad, y + 8, LIME, 138)

    trace(d, pad, y + 74, 420, 74, LIME)

    sub = font("Inter-400.ttf", 40)
    body = ("raqib checks every site you run, every few minutes: uptime, "
            "certificate expiry, SEO and broken links. When one breaks, "
            "Telegram tells you. Not a customer.")
    y = block(d, wrap(d, body, sub, W - pad * 2 - 40), sub, pad, y + 210, GREY, 58)

    # url plate
    plate_y = H - 300
    d.line([(pad, plate_y - 40), (W - pad, plate_y - 40)], fill=(40, 40, 46), width=2)
    d.text((pad, plate_y), "START FREE", font=font("Inter-500.ttf", 26), fill=DIM)
    d.text((pad, plate_y + 44), "raqib.saiff.cyou", font=font("Inter-600.ttf", 58), fill=LIME)
    d.text((pad, plate_y + 128), "Three sites, no card, no server to pay for.", font=font("Inter-400.ttf", 30), fill=GREY)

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


if __name__ == "__main__":
    print(story(OUT / "ig-story.png"))
    print(post(OUT / "ig-post.png"))
