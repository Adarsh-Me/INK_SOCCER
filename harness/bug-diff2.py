from PIL import Image, ImageChops
import os
root = os.getcwd()
crop = (330, 180, 570, 460)
ims = [Image.open(os.path.join(root, "shots/bugs", f"fix-shield-{i}.png")).crop(crop) for i in range(6)]
w, h = ims[0].size
sheet = Image.new("RGB", (w*3, h*2), (20,16,36))
for i, im in enumerate(ims):
    sheet.paste(im, ((i%3)*w, (i//3)*h))
sheet.save(os.path.join(root, "shots/bugs/fix-shield-sheet.png"))
# frame-to-frame delta inside the character crop
for i in range(1, 6):
    d = ImageChops.difference(ims[i], ims[i-1])
    stat = sum(d.convert("L").get_flattened_data()) / (w*h)
    print(i, "meanDiff=%.2f" % stat)
print("sheet", sheet.size)
