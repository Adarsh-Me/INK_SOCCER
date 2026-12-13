from PIL import Image
import os, glob
root = os.getcwd()
fs = sorted(glob.glob(os.path.join(root, "videos", "frames", "l-*.png")))
ims = [Image.open(f) for f in fs]
if ims:
    w = sum(i.width for i in ims); h = max(i.height for i in ims)
    sheet = Image.new("RGB", (w, h), (20, 16, 36))
    x = 0
    for i in ims:
        sheet.paste(i, (x, 0)); x += i.width
    sheet.save(os.path.join(root, "videos", "frames", "sheet-landscape.png"))
    print("sheet", sheet.size, len(ims))
