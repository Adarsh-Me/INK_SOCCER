from PIL import Image
import os
root = os.getcwd()
r = os.path.join(root, "shots", "ref")
im = Image.open(os.path.join(r, "home_280.jpg"))
print("full", im.size)
im.crop((1300, 120, 1920, 960)).resize((620*2, 840*2), Image.LANCZOS).save(os.path.join(r, "crop-card-zoom.png"))
im.crop((0, 780, 1920, 1080)).save(os.path.join(r, "crop-tabs-zoom.png"))
im.crop((0, 0, 1920, 200)).save(os.path.join(r, "crop-topbar-zoom.png"))
print("done")
