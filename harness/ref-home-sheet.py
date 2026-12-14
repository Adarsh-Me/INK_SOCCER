from PIL import Image, ImageDraw
import glob, os
root = os.getcwd()
files = sorted(glob.glob(os.path.join(root, "shots", "ref", "home_*.jpg")))
cols = 2; rows = 3
w, h = 960, 540
sheet = Image.new("RGB", (cols*w, rows*(h+18)), (18,14,30))
d = ImageDraw.Draw(sheet)
for i, p in enumerate(files[:6]):
    im = Image.open(p).resize((w, h), Image.LANCZOS)
    x = (i % cols) * w; y = (i // cols) * (h+18)
    sheet.paste(im, (x, y+18))
    d.text((x+6, y+4), os.path.basename(p), fill=(255,212,59))
sheet.save(os.path.join(root, "shots", "ref", "sheet_home.png"))
print("ok", sheet.size)
