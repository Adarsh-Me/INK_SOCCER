from PIL import Image
import os
root = os.getcwd()
for name in ["play-907x510", "play-800x450"]:
    im = Image.open(os.path.join(root, "shots", "qa", name + ".png"))
    w, h = im.size
    crop = im.crop((w - 260, h - 240, w, h)).resize((520, 480), Image.LANCZOS)
    crop.save(os.path.join(root, "shots", "qa", "crop-" + name + ".png"))
    print(name, im.size)
