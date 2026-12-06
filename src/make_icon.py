# Draws the 16x16 pixel icon (night sky, crescent moon, stars) and saves pxw.ico
import sys
from PIL import Image

ART = [
    "................",
    ".....ooooo......",
    "...oowwwwwoo..*.",
    "..owwwwwwo.....",
    ".owwwwwwo.......",
    ".owwwwwo....+...",
    "owwwwwwo........",
    "owwwwwwo........",
    "owwwwwwwo.......",
    "owwwwwwwwo......",
    ".owwwwwwwwoo..*.",
    ".owwwwwwwwwwwo..",
    "..owwwwwwwwwo...",
    "...oowwwwwoo....",
    ".+...ooooo......",
    "................",
]
PAL = {"o": (214, 196, 140, 255), "w": (255, 244, 200, 255),
       "*": (255, 255, 255, 255), "+": (150, 190, 255, 255)}
BG_TOP, BG_BOT = (16, 20, 60), (40, 30, 90)

img = Image.new("RGBA", (16, 16))
for y in range(16):
    t = y / 15
    bg = tuple(round(BG_TOP[i] + (BG_BOT[i] - BG_TOP[i]) * t) for i in range(3)) + (255,)
    row = ART[y].ljust(16, ".")
    for x in range(16):
        img.putpixel((x, y), PAL.get(row[x], bg))
# rounded corners
for x, y in [(0, 0), (15, 0), (0, 15), (15, 15)]:
    img.putpixel((x, y), (0, 0, 0, 0))

out = sys.argv[1]
sizes = [16, 24, 32, 48, 64, 128, 256]
big = img.resize((256, 256), Image.NEAREST)
big.save(out, sizes=[(s, s) for s in sizes])
img.resize((128, 128), Image.NEAREST).save(out.replace(".ico", "-preview.png"))
