from PIL import Image, ImageChops
import os
root = os.getcwd()
base = Image.open(os.path.join(root, "shots/bugs/shield-off.png")).convert("RGB")
files = [f"shield-{i}.png" for i in range(6)]
prev = None
for f in files:
    im = Image.open(os.path.join(root, "shots/bugs", f)).convert("RGB")
    d = ImageChops.difference(im, prev if prev else base)
    bbox = d.getbbox()
    stat = sum(d.convert("L").getdata()) / (d.width * d.height)
    print(f, "meanDiff=%.2f" % stat, "bbox=", bbox)
    prev = im
# side-by-side of two shield frames
a = Image.open(os.path.join(root, "shots/bugs/shield-0.png"))
c = Image.open(os.path.join(root, "shots/bugs/shield-3.png"))
crop = (330, 180, 570, 460)
w = crop[2]-crop[0]; h = crop[3]-crop[1]
sheet = Image.new("RGB", (w*3, h), (20,16,36))
sheet.paste(a.crop(crop), (0,0)); sheet.paste(c.crop(crop), (w,0))
sheet.paste(base.crop(crop), (w*2,0))
sheet.save(os.path.join(root, "shots/bugs/shield-compare.png"))
print("sheet", sheet.size)
