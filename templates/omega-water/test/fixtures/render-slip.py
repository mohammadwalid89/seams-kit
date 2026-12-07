"""Render synthetic Omega Water delivery slips (printed template + handwriting-style fields).

Reads route-day truth files, writes one PNG per slip to <split>/images/ and the template layout to layout.json.
Writer style (font) is the split key: dev and test use different fonts, so the test set has unseen handwriting.
Usage: python3 -I lab/pod/render.py <data/pod/split> <fonts comma list> <seed>
"""
import json, os, random, sys, hashlib
from PIL import Image, ImageDraw, ImageFont, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
PRINT = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
PRINT_B = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
W, H = 900, 640
SKUS = [("refill-19l", "19 L refill", 250), ("bottle-6l", "6 L bottle", 220), ("case-1_5l", "1.5 L x12", 720), ("case-500ml", "500 ml x24", 720)]
# Field boxes (x0, y0, x1, y1). The layout is the printed form's geometry, shared with readers as a form template.
LAYOUT = {"slip_no": (690, 28, 880, 72), "customer": (170, 92, 860, 132)}
for i, (sku, _, _) in enumerate(SKUS):
    y = 200 + i * 52
    LAYOUT[f"qty:{sku}"] = (390, y, 520, y + 46)
    LAYOUT[f"empties:{sku}"] = (540, y, 670, y + 46)
LAYOUT.update({"total": (690, 412, 880, 458), "cash": (130, 478, 300, 520), "credit": (420, 478, 590, 520),
               "recovery": (720, 478, 880, 520), "cheque_no": (170, 532, 420, 574), "cheque_amt": (560, 532, 720, 574),
               "signature": (170, 586, 520, 632)})


def render(slip, font_path, rnd):
    img = Image.new("L", (W, H), 250)
    d = ImageDraw.Draw(img)
    pf, pb = ImageFont.truetype(PRINT, 18), ImageFont.truetype(PRINT_B, 26)
    d.text((24, 30), "OMEGA WATER", font=pb, fill=20)
    d.text((24, 62), "Delivery slip", font=pf, fill=40)
    d.text((560, 40), "Slip No.", font=pf, fill=40)
    d.text((24, 102), "Customer", font=pf, fill=40)
    d.text((24, 160), "Item", font=pf, fill=40); d.text((250, 160), "Rate", font=pf, fill=40)
    d.text((390, 160), "Delivered", font=pf, fill=40); d.text((540, 160), "Empties", font=pf, fill=40)
    for i, (_, name, rate) in enumerate(SKUS):
        y = 200 + i * 52
        d.text((24, y + 12), name, font=pf, fill=30); d.text((250, y + 12), str(rate), font=pf, fill=30)
        d.line((20, y + 48, 880, y + 48), fill=170)
    d.text((560, 424), "Total", font=pf, fill=40)
    d.text((24, 490), "Cash", font=pf, fill=40); d.text((320, 490), "Credit", font=pf, fill=40); d.text((610, 490), "Recovery", font=pf, fill=40)
    d.text((24, 544), "Cheque No.", font=pf, fill=40); d.text((440, 544), "Amount", font=pf, fill=40)
    d.text((24, 598), "Signature", font=pf, fill=40)
    for k, (x0, y0, x1, y1) in LAYOUT.items():
        if k != "customer":
            d.rectangle((x0, y0, x1, y1), outline=200)
    d.text((LAYOUT["slip_no"][0] + 10, LAYOUT["slip_no"][1] + 8), slip["slip_no"], font=ImageFont.truetype(PRINT_B, 24), fill=25)  # printed
    hf = lambda sz: ImageFont.truetype(font_path, sz)

    def hand(key, text):
        x0, y0, x1, y1 = LAYOUT[key]
        sz = rnd.randint(28, 36)
        dx, dy = rnd.randint(6, 30), rnd.randint(-4, 4)
        f = hf(sz)
        layer = Image.new("L", (x1 - x0 + 40, y1 - y0 + 40), 0)
        top = f.getbbox(text)[1]  # fonts differ in ascent: align the ink, not the em box
        ImageDraw.Draw(layer).text((dx, 12 + dy - top), text, font=f, fill=255)
        layer = layer.rotate(rnd.uniform(-4, 4), resample=Image.BICUBIC)
        ink = rnd.randint(10, 70)
        img.paste(ink, (x0 - 10, y0 - 8), layer)

    hand("customer", slip["customer"])
    for sku, _, _ in SKUS:
        q = sum(l["delivered"] for l in slip["lines"] if l["sku"] == sku)
        e = sum(l["empties"] for l in slip["lines"] if l["sku"] == sku)
        if q: hand(f"qty:{sku}", str(q))
        if e: hand(f"empties:{sku}", str(e))
    hand("total", str(slip["total_written"]))
    if slip["cash"]: hand("cash", str(slip["cash"]))
    if slip["credit"]: hand("credit", str(slip["credit"]))
    if slip["recovery"]: hand("recovery", str(slip["recovery"]))
    if slip.get("cheque"):
        hand("cheque_no", slip["cheque"]["no"]); hand("cheque_amt", str(slip["cheque"]["amount"]))
    if slip["signature"]:
        x0, y0, x1, y1 = LAYOUT["signature"]
        pts = [(x0 + 20 + i * 18, y0 + 22 + rnd.randint(-14, 14)) for i in range(rnd.randint(8, 16))]
        d.line(pts, fill=rnd.randint(10, 60), width=3)
    # phone-photo degradations
    img = img.rotate(rnd.uniform(-2.0, 2.0), resample=Image.BICUBIC, fillcolor=235)
    if rnd.random() < 0.5:
        img = img.filter(ImageFilter.GaussianBlur(rnd.uniform(0.3, 1.2)))
    px = img.load()
    for _ in range(4000):
        x, y = rnd.randrange(W), rnd.randrange(H)
        px[x, y] = max(0, min(255, px[x, y] + rnd.randint(-60, 60)))
    return img



if __name__ == "__main__":
    import base64
    slip=json.load(sys.stdin)
    font=sys.argv[1] if len(sys.argv)>1 else "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
    image=render(slip,font,random.Random(int(sys.argv[2]) if len(sys.argv)>2 else 1))
    print(json.dumps({"width":image.width,"height":image.height,"gray_b64":base64.b64encode(image.tobytes()).decode()}))
