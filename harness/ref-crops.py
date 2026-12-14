from PIL import Image
import os
root = os.getcwd()
r = os.path.join(root, "shots", "ref")
# home page: center card + bottom bar crops
im = Image.open(os.path.join(r, "key-home.jpg"))
im.crop((620, 280, 1240, 900)).save(os.path.join(r, "crop-home-card.png"))
im.crop((480, 880, 1500, 1010)).save(os.path.join(r, "crop-home-tabs.png"))
# paint panel (right side)
p = Image.open(os.path.join(r, "key-paint.jpg"))
p.crop((1180, 90, 1560, 900)).save(os.path.join(r, "crop-paint-panel.png"))
# hats panel
h = Image.open(os.path.join(r, "key-hats.jpg"))
h.crop((1180, 90, 1560, 900)).save(os.path.join(r, "crop-hats-panel.png"))
# clothes panel
c = Image.open(os.path.join(r, "key-clothes.jpg"))
c.crop((1180, 90, 1560, 900)).save(os.path.join(r, "crop-clothes-panel.png"))
print("crops written")
