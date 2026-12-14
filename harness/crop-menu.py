from PIL import Image
import os
r = os.path.join(os.getcwd(), "shots", "menu")
im = Image.open(os.path.join(r, "01-home.png"))
im.crop((430, 360, 860, 470)).resize((430*2, 110*2), Image.LANCZOS).save(os.path.join(r, "crop-slots.png"))
im.crop((0, 0, 400, 90)).resize((400*2, 90*2), Image.LANCZOS).save(os.path.join(r, "crop-topbar.png"))
print("ok")
