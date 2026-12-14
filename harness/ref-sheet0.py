from PIL import Image, ImageDraw
import glob, os
root = os.getcwd()
files = sorted(glob.glob(os.path.join(root, "shots", "ref", "a_*.jpg")))
cols, rows = 4, 3
w, h = Image.open(files[0]).size
sheet = Image.new("RGB", (cols*w, rows*(h+18)), (18,14,30))
d = ImageDraw.Draw(sheet)
for i, p in enumerate(files[:12]):
    im = Image.open(p)
    x = (i % cols) * w; y = (i // cols) * (h+18)
    sheet.paste(im, (x, y+18))
    d.text((x+6, y+4), f"{i*0.5:.1f}s", fill=(255,212,59))
sheet.save(os.path.join(root, "shots", "ref", "sheet_0.png"))
print("sheet_0", sheet.size)
