from PIL import Image, ImageDraw
import glob, os, math
root = os.getcwd()
files = sorted(glob.glob(os.path.join(root, "shots", "ref", "f_*.jpg")))
cols, rows = 4, 3
per = cols * rows
for s in range(0, len(files), per):
    chunk = files[s:s+per]
    ims = [Image.open(p) for p in chunk]
    w, h = ims[0].size
    sheet = Image.new("RGB", (cols*w, rows*(h+18)), (18,14,30))
    d = ImageDraw.Draw(sheet)
    for i, (p, im) in enumerate(zip(chunk, ims)):
        x = (i % cols) * w
        y = (i // cols) * (h+18)
        sheet.paste(im, (x, y+18))
        t = 6.0 + (s+i) * 0.5
        d.text((x+6, y+4), f"{t:.1f}s", fill=(255,212,59))
    out = os.path.join(root, "shots", "ref", f"sheet_{s//per+1}.png")
    sheet.save(out)
    print(out, sheet.size, len(chunk))
