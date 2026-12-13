from PIL import Image
import os
root = os.getcwd()
for name in ["play-800x450", "play-1280x720"]:
    im = Image.open(os.path.join(root, "shots", "qa", name + ".png"))
    w, h = im.size
    crop = im.crop((int(w*0.62), 0, w, int(h*0.45)))
    scale = 2.2 if w < 1000 else 1.6
    crop = crop.resize((int(crop.width*scale), int(crop.height*scale)), Image.LANCZOS)
    crop.save(os.path.join(root, "shots", "qa", "crop-tr-" + name + ".png"))
    print(name, im.size, "->", crop.size)
