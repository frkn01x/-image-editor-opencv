# Görüntü Düzenleyici (OpenCV + Flask)

Modern, responsive bir web arayüzü ile affine ve non‑affine dönüşümler, denoise, netlik, kontrast/ton, morfoloji, inpainting ve edge-aware upscaling işlemlerini destekleyen örnek proje.

## Kurulum

1) Ortamı hazırlayın

```bash
python -m venv .venv
.venv\\Scripts\\activate  # Windows PowerShell
pip install -r requirements.txt
```

2) Çalıştırın

```bash
python app.py
```

Tarayıcıda: `http://localhost:5000`

## Özellikler
- Affine: Translate, Rotate (pivot), Scale (aspect lock), Shear, Flip
- Canvas resize, Crop, Kolaj (katman başına affine matris)
- Watermark/Logo (sadece affine konumlandırma)
- Non‑Affine: Perspektif düzeltme, Lens distortion düzeltme
- Denoise: Bilateral, NLM, Median
- Sharpness & Deconvolution: Unsharp, RL (opsiyonel)
- Kontrast/Ton: Histogram, CLAHE, Gamma
- Morfolojik işlemler: erode/dilate/open/close
- Inpainting: küçük leke/çizik giderme (maskeye göre)
- Edge‑aware upscaling (filtre tabanlı)

## Notlar
- API: `/api/process` → JSON: `{ image: dataURL, operation: string, params: object, outputExt?: ".png|.jpg|.jpeg|.webp" }`
- Dönüş: `{ image: dataURL }`
- Tüm işlemler OpenCV ile yapılır; görseller BGR/BGRA formatında işlenir.


