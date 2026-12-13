from PIL import Image
import os
root = os.getcwd()
im = Image.open(os.path.join(root, "shots", "qa", "fixed-play-800x450.png"))
w, h = im.size
crop = im.crop((int(w*0.60), 0, w, int(h*0.50)))
crop = crop.resize((int(crop.width*2.2), int(crop.height*2.2)), Image.LANCZOS)
crop.save(os.path.join(root, "shots", "qa", "crop-fixed-800x450.png"))
print("ok", crop.size)
