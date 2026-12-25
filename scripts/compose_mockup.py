#!/usr/bin/env python3
"""
Higgsfield 그린스크린 기기 목업에 앱 스크린샷을 합성한다 (README·소개 이미지용).

  python3 scripts/compose_mockup.py <mockup.webp> <screenshot.png> <out.webp> [--fit cover|contain]

- 목업: docs/assets/mockups/{laptop,tablet}-greenscreen.webp  (사용자 Higgsfield 라이브러리, Nano Banana 2)
- 녹색 화면 영역을 찾아 스크린샷을 그 영역 크기로 맞춘 뒤, 녹색 정도를 알파로 써서 가장자리·반사를 자연스럽게 합성한다.
필요: Pillow
"""
import sys
from PIL import Image, ImageFilter


def green_mask(img: Image.Image) -> Image.Image:
    rgb = img.convert("RGB")
    r, g, b = rgb.split()
    # 녹색이 다른 채널보다 확연히 큰 정도 → 0..255
    gr = Image.eval(Image.merge("RGB", (r, g, b)).convert("RGB").split()[1], lambda v: v)
    px_r, px_g, px_b = r.load(), g.load(), b.load()
    w, h = img.size
    mask = Image.new("L", (w, h), 0)
    m = mask.load()
    for y in range(h):
        for x in range(w):
            rv, gv, bv = px_r[x, y], px_g[x, y], px_b[x, y]
            d = gv - max(rv, bv)
            if d > 40 and gv > 90:
                m[x, y] = 255 if d > 110 else int((d - 40) * 255 / 70)
    del gr
    return mask


def main() -> None:
    if len(sys.argv) < 4:
        print(__doc__)
        sys.exit(1)
    mockup_path, shot_path, out_path = sys.argv[1:4]
    fit = "cover"
    if "--fit" in sys.argv:
        fit = sys.argv[sys.argv.index("--fit") + 1]
    mockup = Image.open(mockup_path).convert("RGB")
    shot = Image.open(shot_path).convert("RGB")
    mask = green_mask(mockup)
    bbox = mask.getbbox()
    if not bbox:
        raise SystemExit("green screen not found")
    x0, y0, x1, y1 = bbox
    bw, bh = x1 - x0, y1 - y0
    sw, sh = shot.size
    scale = max(bw / sw, bh / sh) if fit == "cover" else min(bw / sw, bh / sh)
    resized = shot.resize((max(1, round(sw * scale)), max(1, round(sh * scale))), Image.LANCZOS)
    # 상단 기준 맞춤 (앱 상단이 보이도록)
    ox = (resized.width - bw) // 2
    crop = resized.crop((ox, 0, ox + bw, bh)) if fit == "cover" else resized
    layer = Image.new("RGB", mockup.size)
    layer.paste(crop, (x0, y0))
    soft = mask.filter(ImageFilter.GaussianBlur(0.8))
    out = Image.composite(layer, mockup, soft)
    out.save(out_path, quality=88)
    print(f"composited into {bbox} → {out_path}")


if __name__ == "__main__":
    main()
