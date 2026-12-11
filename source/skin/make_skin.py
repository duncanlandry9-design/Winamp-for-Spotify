#!/usr/bin/env python3
"""Generate "Midnight Amp", an original classic-format (Winamp 2.x) skin.

Every pixel is drawn here from scratch: frames, buttons, icons and the two
bitmap fonts are original designs. Sprite coordinates follow the classic
.wsz layout (the file format), as documented by Webamp's skinSprites.ts.

Output: midnight-amp.wsz (a zip of BMP files + PLEDIT.TXT + VISCOLOR.TXT).
"""
import io
import sys
import zipfile

from PIL import Image, ImageDraw

# ------------------------------------------------------------------ palette
FRAME_T = (40, 46, 61)
FRAME_B = (24, 28, 38)
HI = (74, 85, 106)
SH = (8, 10, 14)
LCD = (7, 10, 13)
LCD_GRID = (13, 18, 23)
AMBER = (255, 178, 36)
AMBER_DIM = (82, 58, 14)
TEAL = (52, 214, 200)
TEAL_DIM = (20, 70, 66)
ICON = (206, 214, 226)
ICON_DIM = (120, 130, 146)
BTN = (48, 56, 73)
BTN_HI = (86, 98, 121)
BTN_SH = (15, 18, 24)
BTN_DN = (31, 37, 49)
LABEL = (150, 160, 178)
TITLE_ON = (60, 70, 92)
TITLE_OFF = (34, 39, 51)

# ------------------------------------------------------------------- fonts
# 4x5 glyphs, '#' = lit. Lower-case input maps to these (Winamp text is caps).
G = {
    "A": ".##.|#..#|####|#..#|#..#", "B": "###.|#..#|###.|#..#|###.", "C": ".###|#...|#...|#...|.###",
    "D": "###.|#..#|#..#|#..#|###.", "E": "####|#...|###.|#...|####", "F": "####|#...|###.|#...|#...",
    "G": ".###|#...|#.##|#..#|.###", "H": "#..#|#..#|####|#..#|#..#", "I": "###.|.#..|.#..|.#..|###.",
    "J": "..##|...#|...#|#..#|.##.", "K": "#..#|#.#.|##..|#.#.|#..#", "L": "#...|#...|#...|#...|####",
    "M": "#..#|####|####|#..#|#..#", "N": "#..#|##.#|#.##|#..#|#..#", "O": ".##.|#..#|#..#|#..#|.##.",
    "P": "###.|#..#|###.|#...|#...", "Q": ".##.|#..#|#..#|#.#.|.#.#", "R": "###.|#..#|###.|#.#.|#..#",
    "S": ".###|#...|.##.|...#|###.", "T": "###.|.#..|.#..|.#..|.#..", "U": "#..#|#..#|#..#|#..#|.##.",
    "V": "#..#|#..#|#..#|.##.|.##.", "W": "#..#|#..#|####|####|#..#", "X": "#..#|.##.|.##.|.##.|#..#",
    "Y": "#..#|#..#|.##.|.#..|.#..", "Z": "####|..#.|.#..|#...|####",
    "0": ".##.|#.##|##.#|#..#|.##.", "1": ".#..|##..|.#..|.#..|###.", "2": "###.|...#|.##.|#...|####",
    "3": "###.|...#|.##.|...#|###.", "4": "#..#|#..#|####|...#|...#", "5": "####|#...|###.|...#|###.",
    "6": ".##.|#...|###.|#..#|.##.", "7": "####|...#|..#.|.#..|.#..", "8": ".##.|#..#|.##.|#..#|.##.",
    "9": ".##.|#..#|.###|...#|.##.",
    '"': "#.#.|#.#.|....|....|....", "@": ".##.|#.##|#.##|#...|.##.", "…": "....|....|....|....|#.#.",
    ".": "....|....|....|....|.#..", ":": "....|.#..|....|.#..|....", "(": "..#.|.#..|.#..|.#..|..#.",
    ")": ".#..|..#.|..#.|..#.|.#..", "-": "....|....|###.|....|....", "'": ".#..|.#..|....|....|....",
    "!": ".#..|.#..|.#..|....|.#..", "_": "....|....|....|....|####", "+": "....|.#..|###.|.#..|....",
    "\\": "#...|#...|.#..|..#.|..#.", "/": "..#.|..#.|.#..|#...|#...", "[": ".##.|.#..|.#..|.#..|.##.",
    "]": ".##.|..#.|..#.|..#.|.##.", "^": ".#..|#.#.|....|....|....", "&": ".#..|#.#.|.#..|#.#.|.#.#",
    "%": "#..#|..#.|.#..|#...|#..#", ",": "....|....|....|.#..|#...", "=": "....|###.|....|###.|....",
    "$": ".###|##..|.##.|..##|###.", "#": ".#.#|####|.#.#|####|.#.#", "Å": ".#..|.##.|#..#|####|#..#",
    "Ö": "#..#|.##.|#..#|#..#|.##.", "Ä": "#..#|.##.|#..#|####|#..#", "?": "###.|...#|.##.|....|.#..",
    "*": "....|#.#.|.#..|#.#.|....", " ": "....|....|....|....|....",
}

# TEXT.BMP cell layout (row, col) for each character, as read by players.
TEXT_CELLS = {}
for i, ch in enumerate("abcdefghijklmnopqrstuvwxyz"):
    TEXT_CELLS[ch] = (0, i)
TEXT_CELLS.update({'"': (0, 26), "@": (0, 27), " ": (0, 30)})
for i, ch in enumerate("0123456789….:()-'!_+\\/[]^&%,=$#"):
    TEXT_CELLS[ch] = (1, i)
for i, ch in enumerate("ÅÖÄ?*"):
    TEXT_CELLS[ch] = (2, i)


def glyph(ch):
    g = G.get(ch.upper(), G.get(ch))
    if g is None:
        g = G["?"]
    return [row for row in g.split("|")]


def text(img, x, y, s, color, spacing=1):
    px = img.load()
    for ch in s:
        for gy, row in enumerate(glyph(ch)):
            for gx, c in enumerate(row):
                if c == "#":
                    xx, yy = x + gx, y + gy
                    if 0 <= xx < img.width and 0 <= yy < img.height:
                        px[xx, yy] = color
        x += 4 + spacing
    return x


def text_width(s, spacing=1):
    return len(s) * (4 + spacing) - spacing


# ------------------------------------------------------------- primitives
def new(w, h, color=(0, 0, 0)):
    return Image.new("RGB", (w, h), color)


def vgrad(img, x, y, w, h, top, bot):
    d = ImageDraw.Draw(img)
    for i in range(h):
        t = i / max(1, h - 1)
        c = tuple(round(top[k] + (bot[k] - top[k]) * t) for k in range(3))
        d.line([(x, y + i), (x + w - 1, y + i)], fill=c)


def bevel(img, x, y, w, h, fill, hi, sh, pressed=False):
    d = ImageDraw.Draw(img)
    d.rectangle([x, y, x + w - 1, y + h - 1], fill=fill)
    a, b = (sh, hi) if pressed else (hi, sh)
    d.line([(x, y), (x + w - 1, y)], fill=a)
    d.line([(x, y), (x, y + h - 1)], fill=a)
    d.line([(x, y + h - 1), (x + w - 1, y + h - 1)], fill=b)
    d.line([(x + w - 1, y), (x + w - 1, y + h - 1)], fill=b)


def lcd(img, x, y, w, h, grid=True):
    """Sunken display well."""
    d = ImageDraw.Draw(img)
    d.rectangle([x, y, x + w - 1, y + h - 1], fill=LCD)
    if grid:
        for gx in range(x + 2, x + w - 1, 2):
            for gy in range(y + 2, y + h - 1, 2):
                img.putpixel((gx, gy), LCD_GRID)
    d.line([(x, y), (x + w - 1, y)], fill=SH)
    d.line([(x, y), (x, y + h - 1)], fill=SH)
    d.line([(x, y + h - 1), (x + w - 1, y + h - 1)], fill=HI)
    d.line([(x + w - 1, y), (x + w - 1, y + h - 1)], fill=HI)


def frame_bg(img, x, y, w, h):
    vgrad(img, x, y, w, h, FRAME_T, FRAME_B)
    d = ImageDraw.Draw(img)
    d.line([(x, y), (x + w - 1, y)], fill=HI)
    d.line([(x, y), (x, y + h - 1)], fill=HI)
    d.line([(x, y + h - 1), (x + w - 1, y + h - 1)], fill=SH)
    d.line([(x + w - 1, y), (x + w - 1, y + h - 1)], fill=SH)


def poly(img, pts, color):
    ImageDraw.Draw(img).polygon(pts, fill=color)


def rect(img, x, y, w, h, color):
    ImageDraw.Draw(img).rectangle([x, y, x + w - 1, y + h - 1], fill=color)


# Transport icons (drawn centred in a box).
def icon(img, kind, cx, cy, color, s=1):
    if kind == "play":
        poly(img, [(cx - 2 * s, cy - 4 * s), (cx - 2 * s, cy + 4 * s), (cx + 3 * s, cy)], color)
    elif kind == "pause":
        rect(img, cx - 3 * s, cy - 4 * s, 2 * s, 9 * s, color)
        rect(img, cx + 1 * s, cy - 4 * s, 2 * s, 9 * s, color)
    elif kind == "stop":
        rect(img, cx - 3 * s, cy - 3 * s, 7 * s, 7 * s, color)
    elif kind == "prev":
        rect(img, cx - 5 * s, cy - 3 * s, 1 * s, 7 * s, color)
        poly(img, [(cx, cy - 3 * s), (cx, cy + 3 * s), (cx - 4 * s, cy)], color)
        poly(img, [(cx + 4 * s, cy - 3 * s), (cx + 4 * s, cy + 3 * s), (cx, cy)], color)
    elif kind == "next":
        poly(img, [(cx - 4 * s, cy - 3 * s), (cx - 4 * s, cy + 3 * s), (cx, cy)], color)
        poly(img, [(cx, cy - 3 * s), (cx, cy + 3 * s), (cx + 4 * s, cy)], color)
        rect(img, cx + 4 * s, cy - 3 * s, 1 * s, 7 * s, color)
    elif kind == "eject":
        poly(img, [(cx - 4 * s, cy + 1 * s), (cx + 4 * s, cy + 1 * s), (cx, cy - 3 * s)], color)
        rect(img, cx - 4 * s, cy + 3 * s, 9 * s, 2 * s, color)


def small_icon(img, kind, x, y, color):
    """5x5-ish icons for the playlist mini transport and shade mode."""
    pts = {
        "prev": ["#...#", "#..##", "#.###", "#..##", "#...#"],
        "play": ["#....", "##...", "###..", "##...", "#...."],
        "pause": ["##.##", "##.##", "##.##", "##.##", "##.##"],
        "stop": ["#####", "#####", "#####", "#####", "#####"],
        "next": ["#...#", "##..#", "###.#", "##..#", "#...#"],
        "eject": ["..#..", ".###.", "#####", ".....", "#####"],
    }[kind]
    for yy, row in enumerate(pts):
        for xx, c in enumerate(row):
            if c == "#":
                img.putpixel((x + xx, y + yy), color)


def small_btn(img, x, y, w, h, pressed):
    bevel(img, x, y, w, h, BTN_DN if pressed else BTN, BTN_HI, BTN_SH, pressed)


def glyph_btn(img, x, y, kind, pressed, fg=ICON):
    """9x9 title bar buttons."""
    small_btn(img, x, y, 9, 9, pressed)
    o = 1 if pressed else 0
    px = img.load()
    if kind == "close":
        for i in range(5):
            px[x + 2 + i + o, y + 2 + i + o] = fg
            px[x + 6 - i + o, y + 2 + i + o] = fg
    elif kind == "min":
        rect(img, x + 2 + o, y + 6 + o, 5, 1, fg)
    elif kind == "shade":
        rect(img, x + 2 + o, y + 2 + o, 5, 1, fg)
        rect(img, x + 2 + o, y + 4 + o, 5, 1, fg)
    elif kind == "unshade":
        rect(img, x + 2 + o, y + 2 + o, 5, 5, fg)
        rect(img, x + 3 + o, y + 3 + o, 3, 3, BTN_DN if pressed else BTN)
    elif kind == "menu":
        rect(img, x + 2 + o, y + 2 + o, 5, 1, fg)
        rect(img, x + 2 + o, y + 4 + o, 5, 1, fg)
        rect(img, x + 2 + o, y + 6 + o, 5, 1, fg)


def grip(img, x, y, w, color_a, color_b):
    """Horizontal ridged grip lines used on title bars."""
    for i in range(0, w):
        if i % 2 == 0:
            img.putpixel((x + i, y), color_a)
            img.putpixel((x + i, y + 2), color_a)
            img.putpixel((x + i, y + 4), color_a)
        else:
            img.putpixel((x + i, y + 1), color_b)
            img.putpixel((x + i, y + 3), color_b)


def titlebar(img, x, y, w, title, focused, buttons=True):
    base = TITLE_ON if focused else TITLE_OFF
    vgrad(img, x, y, w, 14, tuple(min(255, c + 10) for c in base), base)
    d = ImageDraw.Draw(img)
    d.line([(x, y), (x + w - 1, y)], fill=HI)
    d.line([(x, y + 13), (x + w - 1, y + 13)], fill=SH)
    tw = text_width(title)
    tx = x + (w - tw) // 2
    ga, gb = ((110, 124, 150), (24, 28, 38)) if focused else ((70, 78, 96), (20, 23, 31))
    grip(img, x + 18, y + 4, max(0, tx - 4 - (x + 18)), ga, gb)
    grip(img, tx + tw + 4, y + 4, max(0, x + w - 36 - (tx + tw + 4)), ga, gb)
    text(img, tx, y + 4, title, AMBER if focused else ICON_DIM)


# ------------------------------------------------------------------ sheets
def make_main():
    img = new(275, 116)
    frame_bg(img, 0, 0, 275, 116)
    titlebar(img, 0, 0, 275, "MIDNIGHT AMP", True)
    # Left display: clutter bar, status, time, visualizer.
    lcd(img, 8, 20, 98, 42)
    # Time colon (between the minute and second digits).
    rect(img, 72, 29, 2, 2, AMBER)
    rect(img, 72, 34, 2, 2, AMBER)
    # Marquee well and info wells.
    lcd(img, 108, 21, 160, 15)
    lcd(img, 108, 40, 20, 11)
    lcd(img, 153, 40, 16, 11)
    text(img, 130, 43, "KBPS", LABEL)
    text(img, 171, 43, "KHZ", LABEL)
    # Slider wells behind volume/balance.
    lcd(img, 106, 56, 70, 15, grid=False)
    lcd(img, 176, 56, 40, 15, grid=False)
    # Seek bar well.
    lcd(img, 15, 71, 250, 12, grid=False)
    # Transport plate.
    d = ImageDraw.Draw(img)
    d.line([(8, 86), (266, 86)], fill=SH)
    d.line([(8, 87), (266, 87)], fill=HI)
    # Logo badge (bottom right): a small original "amp" mark.
    lcd(img, 252, 90, 15, 17, grid=False)
    for i, h in enumerate([3, 7, 11, 5, 9]):
        rect(img, 254 + i * 2 + (i > 2), 105 - h, 1, h, TEAL if i % 2 == 0 else AMBER)
    return img


def make_titlebar():
    img = new(344, 87)
    # Buttons column.
    glyph_btn(img, 0, 0, "menu", False)
    glyph_btn(img, 0, 9, "menu", True)
    glyph_btn(img, 9, 0, "min", False)
    glyph_btn(img, 9, 9, "min", True)
    glyph_btn(img, 18, 0, "close", False)
    glyph_btn(img, 18, 9, "close", True)
    glyph_btn(img, 0, 18, "shade", False)
    glyph_btn(img, 9, 18, "shade", True)
    glyph_btn(img, 0, 27, "unshade", False)
    glyph_btn(img, 9, 27, "unshade", True)
    # Title bars (focused / unfocused, plus the "easter egg" pair).
    for y, foc in ((0, True), (15, False), (57, True), (72, False)):
        titlebar(img, 27, y, 275, "MIDNIGHT AMP", foc)
    # Shade-mode main window (focused at y=29, unfocused at y=42).
    for y, foc in ((29, True), (42, False)):
        titlebar(img, 27, y, 275, "", foc)
        # mini wells for the time + visualizer, and mini transport icons
        lcd(img, 27 + 124, y + 2, 30, 10, grid=False)
        lcd(img, 27 + 78, y + 3, 40, 8, grid=False)
        for kind, x in (("prev", 170), ("play", 178), ("pause", 187), ("stop", 196), ("next", 205), ("eject", 216)):
            small_icon(img, kind, 27 + x, y + 4, ICON if foc else ICON_DIM)
        lcd(img, 27 + 226, y + 4, 17, 7, grid=False)
    # Shade position bar background + thumbs.
    lcd(img, 0, 36, 17, 7, grid=False)
    for x, c in ((17, TEAL_DIM), (20, TEAL), (23, TEAL_DIM)):
        rect(img, x, 36, 3, 7, c)
    # Clutter bar (enabled / disabled) and selected letters.
    for x, col in ((304, LABEL), (312, (70, 76, 90))):
        rect(img, x, 0, 8, 43, LCD)
        for i, ch in enumerate("OAIDV"):
            text(img, x + 2, 4 + i * 8, ch, col)
    for ch, (x, y, h) in zip("OAIDV", ((304, 47, 8), (312, 55, 7), (320, 62, 7), (328, 69, 8), (336, 77, 7))):
        rect(img, x, y, 8, h, LCD)
        text(img, x + 2, y + 1, ch, AMBER)
    return img


def make_cbuttons():
    img = new(136, 36)
    kinds = ["prev", "play", "pause", "stop", "next"]
    for i, k in enumerate(kinds):
        x = i * 23
        w = 23 if i < 4 else 22
        for row, pressed in ((0, False), (18, True)):
            small_btn(img, x, row, w, 18, pressed)
            o = 1 if pressed else 0
            icon(img, k, x + w // 2 + o, row + 9 + o, AMBER if pressed else ICON)
    for row, pressed in ((0, False), (16, True)):
        small_btn(img, 114, row, 22, 16, pressed)
        o = 1 if pressed else 0
        icon(img, "eject", 114 + 11 + o, row + 7 + o, AMBER if pressed else ICON)
    return img


def toggle_btn(img, x, y, w, h, label, lit, pressed):
    small_btn(img, x, y, w, h, pressed)
    o = 1 if pressed else 0
    # status LED
    rect(img, x + 3 + o, y + h // 2 - 1 + o, 3, 3, TEAL if lit else TEAL_DIM)
    text(img, x + 8 + o, y + (h - 5) // 2 + o, label, ICON if not pressed else AMBER)


def make_shufrep():
    img = new(92, 85)
    for i, (lit, pressed) in enumerate(((False, False), (False, True), (True, False), (True, True))):
        toggle_btn(img, 0, i * 15, 28, 15, "REP", lit, pressed)
        toggle_btn(img, 28, i * 15, 47, 15, "SHUFFLE", lit, pressed)
    # EQ / PL buttons.
    for (x, y, lab, lit, pressed) in (
        (0, 61, "EQ", False, False), (0, 73, "EQ", True, False), (46, 61, "EQ", False, True), (46, 73, "EQ", True, True),
        (23, 61, "PL", False, False), (23, 73, "PL", True, False), (69, 61, "PL", False, True), (69, 73, "PL", True, True),
    ):
        toggle_btn(img, x, y, 23, 12, lab, lit, pressed)
    return img


def make_posbar():
    img = new(307, 10)
    lcd(img, 0, 0, 248, 10, grid=False)
    rect(img, 2, 4, 244, 2, (26, 32, 40))
    for x, active in ((248, False), (278, True)):
        bevel(img, x, 0, 29, 10, BTN_DN if active else BTN, BTN_HI, BTN_SH, active)
        rect(img, x + 6, 4, 17, 2, AMBER if active else TEAL)
    return img


def level_color(t):
    """teal -> amber -> red as t goes 0..1"""
    if t < 0.6:
        u = t / 0.6
        a, b = TEAL, AMBER
    else:
        u = (t - 0.6) / 0.4
        a, b = AMBER, (240, 64, 40)
    return tuple(round(a[k] + (b[k] - a[k]) * u) for k in range(3))


def make_volume(balance=False):
    img = new(68, 433)
    for i in range(28):
        y = i * 15
        x0, w = (9, 38) if balance else (0, 68)
        lcd(img, x0, y, w, 13, grid=False)
        t = i / 27
        if balance:
            # centred: the further from centre, the warmer
            rect(img, x0 + 2, y + 5, w - 4, 3, (26, 32, 40))
            rect(img, x0 + w // 2 - 1, y + 4, 2, 5, level_color(t))
        else:
            fill = round((w - 4) * t)
            rect(img, x0 + 2, y + 5, w - 4, 3, (26, 32, 40))
            if fill > 0:
                for xx in range(fill):
                    rect(img, x0 + 2 + xx, y + 5, 1, 3, level_color(xx / max(1, w - 5)))
    for x, active in ((15, False), (0, True)):
        bevel(img, x, 422, 14, 11, BTN_DN if active else BTN, BTN_HI, BTN_SH, active)
        rect(img, x + 6, 424, 2, 7, AMBER if active else ICON)
    return img


def make_playpaus():
    img = new(48, 9, LCD)
    icon_px = {
        0: ["#........", "##.......", "###......", "####.....", "#####....", "####.....", "###......", "##.......", "#........"],
        9: ["..##.##..", "..##.##..", "..##.##..", "..##.##..", "..##.##..", "..##.##..", "..##.##..", "..##.##..", "..##.##.."],
        18: [".........", ".#######.", ".#######.", ".#######.", ".#######.", ".#######.", ".#######.", ".#######.", "........."],
    }
    colors = {0: TEAL, 9: AMBER, 18: (200, 70, 50)}
    for x0, rows in icon_px.items():
        for yy, row in enumerate(rows):
            for xx, c in enumerate(row):
                if c == "#":
                    img.putpixel((x0 + xx, yy), colors[x0])
    # work indicators (3px wide): 36 = idle, 39 = working
    rect(img, 36, 0, 3, 9, LCD)
    rect(img, 39, 2, 2, 5, AMBER)
    return img


def make_monoster():
    img = new(56, 24, LCD)
    # STEREO is exactly 29px wide in this font; keep each label inside its cell.
    text(img, 0, 3, "STEREO", AMBER)
    text(img, 0, 15, "STEREO", AMBER_DIM)
    text(img, 29 + 4, 3, "MONO", AMBER)
    text(img, 29 + 4, 15, "MONO", AMBER_DIM)
    return img


SEG = {  # 7-segment map: a b c d e f g
    "0": "abcdef", "1": "bc", "2": "abged", "3": "abgcd", "4": "fgbc", "5": "afgcd",
    "6": "afgedc", "7": "abc", "8": "abcdefg", "9": "abcdfg",
}


def seven(img, x, y, digit, on, off):
    segs = SEG.get(digit, "")
    # 9x13 cell; segments 2px thick-ish. Middle bar sits on row 6, x 2..6.
    parts = {
        "a": (2, 0, 5, 2), "d": (2, 11, 5, 2), "g": (2, 6, 5, 1),
        "f": (0, 1, 2, 5), "b": (7, 1, 2, 5), "e": (0, 7, 2, 5), "c": (7, 7, 2, 5),
    }
    for k, (px, py, w, h) in parts.items():
        rect(img, x + px, y + py, w, h, on if k in segs else off)


def make_numbers(ex=False):
    w = 108 if ex else 99
    img = new(w, 13, LCD)
    for i in range(10):
        seven(img, i * 9, 0, str(i), AMBER, (22, 18, 10))
    # cell 10 = blank; NUMS_EX adds a minus sign glyph in cell 11
    seven(img, 90, 0, "", AMBER, (22, 18, 10))
    if ex:
        seven(img, 99, 0, "", AMBER, (22, 18, 10))
        rect(img, 101, 6, 5, 1, AMBER)
    return img


def make_text():
    img = new(155, 18, LCD)
    for ch, (r, c) in TEXT_CELLS.items():
        text(img, c * 5, r * 6, ch, AMBER)
    # unused cells stay as background (they are drawn for any unmapped char)
    return img


def make_eqmain():
    img = new(275, 315)
    frame_bg(img, 0, 0, 275, 116)
    titlebar(img, 0, 0, 275, "EQUALIZER", True)
    # graph well and slider wells
    lcd(img, 85, 16, 115, 21, grid=False)
    lcd(img, 18, 36, 20, 67, grid=False)
    lcd(img, 75, 36, 183, 67, grid=False)
    text(img, 46, 37, "+12", LABEL)
    text(img, 50, 65, "0", LABEL)
    text(img, 46, 96, "-12", LABEL)
    text(img, 16, 106, "PRE", LABEL)
    for i, lab in enumerate(["60", "170", "310", "600", "1K", "3K", "6K", "12K", "14K", "16K"]):
        cx = 78 + i * 18 + 7
        text(img, cx - text_width(lab) // 2, 106, lab, LABEL)
    # close button 9x9 at (0,116) and active (0,125)
    glyph_btn(img, 0, 116, "close", False)
    glyph_btn(img, 0, 125, "close", True)
    # ON / AUTO buttons in their four states
    for x, lit, pressed in ((10, False, False), (128, False, True), (69, True, False), (187, True, True)):
        toggle_btn(img, x, 119, 26, 12, "ON", lit, pressed)
    for x, lit, pressed in ((36, False, False), (154, False, True), (95, True, False), (213, True, True)):
        toggle_btn(img, x, 119, 32, 12, "AUTO", lit, pressed)
    # title bars
    titlebar(img, 0, 134, 275, "EQUALIZER", True)
    titlebar(img, 0, 149, 275, "EQUALIZER", False)
    # maximize fallback button
    glyph_btn(img, 254, 152, "unshade", True)
    # slider thumbs
    for y, active in ((164, False), (176, True)):
        bevel(img, 0, y, 11, 11, BTN_DN if active else BTN, BTN_HI, BTN_SH, active)
        rect(img, 2, y + 5, 7, 1, AMBER if active else ICON)
    # 28 slider backgrounds (14x63), sprite 0 = bottom (-12dB) .. 27 = top (+12dB)
    for n in range(28):
        x = 13 + (n % 14) * 15
        y = 164 + (n // 14) * 65
        rect(img, x, y, 14, 63, LCD)
        rect(img, x + 6, y + 2, 2, 59, (26, 32, 40))
        # lit portion from the centre line towards the thumb
        level = n / 27  # 0..1
        centre = y + 31
        tip = y + 2 + round((1 - level) * 57)
        top, bot = (tip, centre) if tip < centre else (centre, tip)
        col = level_color(abs(level - 0.5) * 2)
        rect(img, x + 6, top, 2, max(1, bot - top + 1), col)
    # graph background, line colours, preamp line
    rect(img, 0, 294, 113, 19, LCD)
    for gy in range(0, 19, 3):
        for gx in range(0, 113, 2):
            img.putpixel((gx, 294 + gy), LCD_GRID)
    rect(img, 0, 294 + 9, 113, 1, (30, 38, 48))
    for i in range(19):
        img.putpixel((115, 294 + i), level_color(abs(i - 9) / 9))
    rect(img, 0, 314, 113, 1, (90, 100, 120))
    # presets button
    for y, pressed in ((164, False), (176, True)):
        small_btn(img, 224, y, 44, 12, pressed)
        text(img, 224 + 6 + (1 if pressed else 0), y + 4 + (1 if pressed else 0), "PRESETS", AMBER if pressed else ICON)
    return img


def make_eq_ex():
    img = new(275, 82)
    for y, foc in ((0, True), (15, False)):
        titlebar(img, 0, y, 275, "", foc)
        lcd(img, 60, y + 3, 99, 8, grid=False)
        lcd(img, 163, y + 3, 45, 8, grid=False)
        text(img, 8, y + 4, "EQ", AMBER if foc else ICON_DIM)
    for x, c in ((1, TEAL_DIM), (4, TEAL), (7, TEAL_DIM), (11, TEAL_DIM), (14, TEAL), (17, TEAL_DIM)):
        rect(img, x, 30, 3, 7, c)
    glyph_btn(img, 1, 38, "unshade", True)
    glyph_btn(img, 1, 47, "shade", True)
    glyph_btn(img, 11, 38, "close", False)
    glyph_btn(img, 11, 47, "close", True)
    return img


def pl_top(img, x, y, w, foc, kind):
    base = TITLE_ON if foc else TITLE_OFF
    vgrad(img, x, y, w, 20, tuple(min(255, c + 10) for c in base), base)
    d = ImageDraw.Draw(img)
    d.line([(x, y), (x + w - 1, y)], fill=HI)
    ga, gb = ((110, 124, 150), (24, 28, 38)) if foc else ((70, 78, 96), (20, 23, 31))
    if kind == "title":
        tw = text_width("PLAYLIST")
        tx = x + (w - tw) // 2
        grip(img, x, y + 4, tx - x - 4, ga, gb)
        grip(img, tx + tw + 4, y + 4, x + w - (tx + tw + 4), ga, gb)
        text(img, tx, y + 4, "PLAYLIST", AMBER if foc else ICON_DIM)
    else:
        grip(img, x, y + 4, w, ga, gb)
    # inner frame edge that the list sits against
    d.line([(x, y + 19), (x + w - 1, y + 19)], fill=SH)
    if kind == "left":
        d.line([(x, y), (x, y + 19)], fill=HI)
        rect(img, x + 11, y + 14, 14, 6, FRAME_B)
        d.line([(x + 11, y + 19), (x + 24, y + 19)], fill=SH)
    if kind == "tile":
        rect(img, x, y + 14, w, 6, FRAME_B)
        d.line([(x, y + 19), (x + w - 1, y + 19)], fill=SH)
    if kind == "right":
        rect(img, x, y + 14, w - 5, 6, FRAME_B)
        glyph_btn(img, x + 4, y + 3, "shade", False)
        glyph_btn(img, x + 14, y + 3, "close", False)


def make_pledit():
    img = new(280, 186)
    for y, foc in ((0, True), (21, False)):
        pl_top(img, 0, y, 25, foc, "left")
        pl_top(img, 26, y, 100, foc, "title")
        pl_top(img, 127, y, 25, foc, "tile")
        pl_top(img, 153, y, 25, foc, "right")
    # left/right side tiles
    # side tiles repeat vertically: flat colour, or the gradient shows as bands
    rect(img, 0, 42, 12, 29, tuple((FRAME_T[k] + FRAME_B[k]) // 2 for k in range(3)))
    ImageDraw.Draw(img).line([(0, 42), (0, 70)], fill=HI)
    ImageDraw.Draw(img).line([(11, 42), (11, 70)], fill=SH)
    rect(img, 31, 42, 20, 29, tuple((FRAME_T[k] + FRAME_B[k]) // 2 for k in range(3)))
    ImageDraw.Draw(img).line([(31, 42), (31, 70)], fill=HI)
    rect(img, 31 + 5, 42, 8, 29, LCD)
    ImageDraw.Draw(img).line([(50, 42), (50, 70)], fill=SH)
    # scroll handles
    for x, active in ((52, False), (61, True)):
        bevel(img, x, 53, 8, 18, BTN_DN if active else BTN, BTN_HI, BTN_SH, active)
        rect(img, x + 2, 61, 4, 1, AMBER if active else ICON)
        rect(img, x + 2, 63, 4, 1, AMBER if active else ICON)
    # selected close / collapse / expand
    glyph_btn(img, 52, 42, "close", True)
    glyph_btn(img, 62, 42, "shade", True)
    glyph_btn(img, 150, 42, "unshade", True)
    # shade mode bars
    for y, foc in ((42, True), (57, False)):
        titlebar(img, 72, y, 25, "", foc)
        titlebar(img, 99, y, 50, "", foc)
        glyph_btn(img, 99 + 50 - 21, y + 3, "unshade", False)
        glyph_btn(img, 99 + 50 - 11, y + 3, "close", False)
    # bottom tile and corners: one continuous strip (no side bevels, which
    # would show as a row of empty "buttons" when the tile repeats)
    def strip(x, y, w, h, left_edge=False, right_edge=False):
        vgrad(img, x, y, w, h, FRAME_T, FRAME_B)
        d = ImageDraw.Draw(img)
        d.line([(x, y), (x + w - 1, y)], fill=SH)          # meets the list above
        d.line([(x, y + 1), (x + w - 1, y + 1)], fill=HI)
        d.line([(x, y + h - 1), (x + w - 1, y + h - 1)], fill=SH)
        if left_edge:
            d.line([(x, y), (x, y + h - 1)], fill=HI)
        if right_edge:
            d.line([(x + w - 1, y), (x + w - 1, y + h - 1)], fill=SH)
    strip(179, 0, 25, 38)
    strip(0, 72, 125, 38, left_edge=True)
    strip(126, 72, 150, 38, right_edge=True)
    lcd(img, 205, 0, 75, 38, grid=True)
    # bottom-left: four menu buttons with labels
    for i, lab in enumerate(["ADD", "REM", "SEL", "MISC"]):
        bx = 14 + i * 29
        small_btn(img, bx, 72 + 8, 22, 18, False)
        text(img, bx + (22 - text_width(lab)) // 2, 72 + 8 + 7, lab, ICON)
    # bottom-right: running time well, LIST button, mini transport, mini time, grip
    rx = 126
    lcd(img, rx + 6, 72 + 8, 58, 11, grid=False)
    small_btn(img, rx + 106, 72 + 8, 22, 18, False)
    text(img, rx + 106 + (22 - text_width("LIST")) // 2, 72 + 15, "LIST", ICON)
    for i, k in enumerate(["prev", "play", "pause", "stop", "next", "eject"]):
        small_icon(img, k, rx + 3 + i * 10 + 2, 72 + 22 + 2, ICON)
    lcd(img, rx + 64, 72 + 21, 32, 10, grid=False)
    for i in range(4):
        for j in range(4 - i):
            img.putpixel((rx + 145 - j * 3, 72 + 34 - i * 3), HI)
            img.putpixel((rx + 146 - j * 3, 72 + 35 - i * 3), SH)
    # menu items (normal / selected) for ADD, REM, SEL, MISC, LIST
    menus = [
        (0, ["URL", "DIR", "FILE"]),
        (54, ["ALL", "CROP", "SEL", "MISC"]),
        (104, ["INV", "NONE", "ALL"]),
        (154, ["SORT", "INFO", "OPTS"]),
        (204, ["NEW", "SAVE", "LOAD"]),
    ]
    for x, labels in menus:
        for i, lab in enumerate(labels):
            y = 111 + i * 19
            for xx, sel in ((x, False), (x + 23, True)):
                small_btn(img, xx, y, 22, 18, sel)
                text(img, xx + (22 - text_width(lab)) // 2 + (1 if sel else 0), y + 7 + (1 if sel else 0), lab, AMBER if sel else ICON)
    for x, h in ((48, 54), (100, 72), (150, 54), (200, 54), (250, 54)):
        rect(img, x, 111, 3, h, TEAL_DIM)
        rect(img, x + 1, 111, 1, h, TEAL)
    return img


PLEDIT_TXT = """[Text]
Normal=#FFB224
Current=#FFFFFF
NormalBG=#07090D
SelectedBG=#2C3854
Font=Arial
mbBG=#07090D
mbFG=#FFB224
"""


def viscolor():
    rows = [(7, 10, 13), (24, 30, 38)]
    # 16 spectrum colours, top (hot) -> bottom (cool)
    for i in range(16):
        rows.append(level_color(1 - i / 15))
    for c in [(255, 210, 120), (255, 190, 80), (255, 178, 36), (220, 150, 30), (180, 120, 20)]:
        rows.append(c)
    rows.append((255, 255, 255))
    return "".join(f"{r},{g},{b}\r\n" for (r, g, b) in rows)


def bmp_bytes(img):
    buf = io.BytesIO()
    img.save(buf, format="BMP")
    return buf.getvalue()


def build(out_path):
    sheets = {
        "MAIN.BMP": make_main(),
        "TITLEBAR.BMP": make_titlebar(),
        "CBUTTONS.BMP": make_cbuttons(),
        "SHUFREP.BMP": make_shufrep(),
        "POSBAR.BMP": make_posbar(),
        "VOLUME.BMP": make_volume(False),
        "BALANCE.BMP": make_volume(True),
        "PLAYPAUS.BMP": make_playpaus(),
        "MONOSTER.BMP": make_monoster(),
        "NUMBERS.BMP": make_numbers(False),
        "TEXT.BMP": make_text(),
        "EQMAIN.BMP": make_eqmain(),
        "EQ_EX.BMP": make_eq_ex(),
        "PLEDIT.BMP": make_pledit(),
    }
    with zipfile.ZipFile(out_path, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for name, img in sheets.items():
            z.writestr(name, bmp_bytes(img))
        z.writestr("PLEDIT.TXT", PLEDIT_TXT)
        z.writestr("VISCOLOR.TXT", viscolor())
        z.writestr("README.TXT", "Midnight Amp - original skin made for Winamp for Spotify.\r\n")
    return sheets


if __name__ == "__main__":
    out = sys.argv[1] if len(sys.argv) > 1 else "midnight-amp.wsz"
    sheets = build(out)
    if "--png" in sys.argv:
        for name, img in sheets.items():
            img.resize((img.width * 2, img.height * 2), Image.NEAREST).save(f"/tmp/skin_{name[:-4].lower()}.png")
    print("wrote", out)
