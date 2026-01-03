from typing import Dict, Any, Tuple
import numpy as np
import cv2

# Yardımcı fonksiyonlar (Helper functions)

def _ensure_color(img: np.ndarray) -> np.ndarray:
	"""BGRA görselleri BGR'ye çevir (filtre hatalarını önler)"""
	if img is None:
		raise ValueError("Invalid image")
	if img.ndim == 3 and img.shape[2] == 4:
		return cv2.cvtColor(img, cv2.COLOR_BGRA2BGR)
	return img


def _get_center(img: np.ndarray) -> Tuple[float, float]:
	"""Görsel merkezini hesapla"""
	h, w = img.shape[:2]
	return (w / 2.0, h / 2.0)


def _apply_affine(img: np.ndarray, M: np.ndarray, dsize: Tuple[int, int] = None, border_value=(0, 0, 0)) -> np.ndarray:
	"""Affine dönüşüm matrisi uygula"""
	h, w = img.shape[:2]
	if dsize is None:
		dsize = (w, h)
	return cv2.warpAffine(img, M, dsize, flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=border_value)


# Affine dönüşümler (Affine transformations)

def op_translate(img: np.ndarray, params: Dict[str, Any]) -> np.ndarray:
	"""Görseli kaydır (dx, dy)"""
	dx = float(params.get("dx", 0))
	dy = float(params.get("dy", 0))
	M = np.array([[1, 0, dx], [0, 1, dy]], dtype=np.float32)
	return _apply_affine(img, M)


def op_rotate(img: np.ndarray, params: Dict[str, Any]) -> np.ndarray:
	"""Görseli döndür (angle, pivot noktası)"""
	angle = float(params.get("angle", 0))
	cx = params.get("cx")
	cy = params.get("cy")
	if cx is None or cy is None:
		cx, cy = _get_center(img)
	scale = float(params.get("scale", 1.0))
	M = cv2.getRotationMatrix2D((cx, cy), angle, scale)
	return _apply_affine(img, M)


def op_scale(img: np.ndarray, params: Dict[str, Any]) -> np.ndarray:
	"""Görseli ölçekle (sx, sy, aspect lock)"""
	sx = float(params.get("sx", 1.0))
	sy = float(params.get("sy", sx if params.get("lock", True) else params.get("sy", 1.0)))
	h, w = img.shape[:2]
	new_w = max(1, int(round(w * sx)))
	new_h = max(1, int(round(h * sy)))
	return cv2.resize(img, (new_w, new_h), interpolation=cv2.INTER_LINEAR)


def op_shear(img: np.ndarray, params: Dict[str, Any]) -> np.ndarray:
	"""Görseli eğ (shear X/Y)"""
	shear_x = float(params.get("shearX", 0))
	shear_y = float(params.get("shearY", 0))
	h, w = img.shape[:2]
	M = np.array([[1, np.tan(np.deg2rad(shear_x)), 0], [np.tan(np.deg2rad(shear_y)), 1, 0]], dtype=np.float32)
	return _apply_affine(img, M)


def op_flip(img: np.ndarray, params: Dict[str, Any]) -> np.ndarray:
	"""Görseli aynala (h: yatay, v: dikey, hv: her ikisi)"""
	axis = params.get("axis", "h")
	if axis == "h":
		code = 1
	elif axis == "v":
		code = 0
	else:
		code = -1
	return cv2.flip(img, code)


def op_crop(img: np.ndarray, params: Dict[str, Any]) -> np.ndarray:
	"""Görseli kırp (x, y, w, h)"""
	x = int(params.get("x", 0))
	y = int(params.get("y", 0))
	w = int(params.get("w", img.shape[1]))
	h = int(params.get("h", img.shape[0]))
	return img[max(0, y):max(0, y)+max(1, h), max(0, x):max(0, x)+max(1, w)]


# Non-affine dönüşümler (Non-affine transformations)

def _order_points_clockwise(pts):
	"""4 noktayı saat yönünde sırala (TL, TR, BR, BL)"""
	pts = np.array(pts, dtype=np.float32)
	s = pts.sum(axis=1)
	diff = np.diff(pts, axis=1).reshape(-1)
	tl = pts[np.argmin(s)]
	br = pts[np.argmax(s)]
	tr = pts[np.argmin(diff)]
	bl = pts[np.argmax(diff)]
	return [tl.tolist(), tr.tolist(), br.tolist(), bl.tolist()]


def op_perspective(img: np.ndarray, params: Dict[str, Any]) -> np.ndarray:
	"""Perspektif düzeltme (4 köşe noktası ile)"""
	points = params.get("points") or []
	if len(points) != 4:
		raise ValueError("4 köşe noktası sağlayın (Provide 4 corner points)")
	ordered = _order_points_clockwise([(float(pt["x"] if isinstance(pt, dict) else pt[0]),
		float(pt["y"] if isinstance(pt, dict) else pt[1])) for pt in points])
	ordered = np.array(ordered, dtype=np.float32)
	tl, tr, br, bl = ordered
	width_top = np.linalg.norm(tr - tl)
	width_bottom = np.linalg.norm(br - bl)
	height_left = np.linalg.norm(bl - tl)
	height_right = np.linalg.norm(br - tr)
	width = max(1, int(round(max(width_top, width_bottom))))
	height = max(1, int(round(max(height_left, height_right))))
	destination = np.float32([[0, 0], [width - 1, 0], [width - 1, height - 1], [0, height - 1]])
	matrix = cv2.getPerspectiveTransform(ordered, destination)
	return cv2.warpPerspective(img, matrix, (width, height), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)


def op_canvas_resize(img: np.ndarray, params: Dict[str, Any]) -> np.ndarray:
	"""Canvas boyutunu değiştir (görseli ortala)"""
	new_w = int(params.get("width", img.shape[1]))
	new_h = int(params.get("height", img.shape[0]))
	bg = params.get("bg", [0, 0, 0])
	bg = tuple(int(v) for v in bg)
	out = np.full((new_h, new_w, img.shape[2] if img.ndim == 3 else 1), bg, dtype=img.dtype)
	# Görseli ortala
	y_off = max(0, (new_h - img.shape[0]) // 2)
	x_off = max(0, (new_w - img.shape[1]) // 2)
	hh = min(img.shape[0], new_h)
	ww = min(img.shape[1], new_w)
	out[y_off:y_off+hh, x_off:x_off+ww] = img[:hh, :ww]
	return out


def op_collage(img: np.ndarray, params: Dict[str, Any]) -> np.ndarray:
	"""Kolaj oluştur (katmanları affine matris ile yerleştir)"""
	size = params.get("size", [img.shape[1], img.shape[0]])
	out_w, out_h = int(size[0]), int(size[1])
	layers = params.get("layers", [])
	canvas = np.zeros((out_h, out_w, 3), dtype=np.uint8)
	
	for layer in layers:
		b64 = layer.get("image")
		if b64 is None:
			continue
		lay = _b64_to_image(b64)
		
		# Alpha kanalı yoksa ekle
		if lay.ndim == 3 and lay.shape[2] == 3:
			alpha = np.ones((lay.shape[0], lay.shape[1], 1), dtype=lay.dtype) * 255
			lay = np.concatenate([lay, alpha], axis=2)
		
		M = np.array(layer.get("M", [[1, 0, 0], [0, 1, 0]]), dtype=np.float32)
		# BORDER_CONSTANT ile transparent border
		warped = cv2.warpAffine(lay, M, (out_w, out_h), flags=cv2.INTER_LINEAR, 
		                        borderMode=cv2.BORDER_CONSTANT, borderValue=(0, 0, 0, 0))
		
		if warped.ndim == 3 and warped.shape[2] == 4:
			# Alpha blending ile katmanı ekle
			alpha = warped[:, :, 3:4].astype(np.float32) / 255.0
			canvas = (alpha * warped[:, :, :3] + (1 - alpha) * canvas).astype(np.uint8)
		else:
			# Fallback
			mask = (cv2.cvtColor(warped, cv2.COLOR_BGR2GRAY) > 0).astype(np.uint8)
			canvas[mask == 1] = warped[mask == 1]
	return canvas


def op_watermark(img: np.ndarray, params: Dict[str, Any]) -> np.ndarray:
	"""Filigran/logo ekle (affine matris ile konumlandır)"""
	wm_b64 = params.get("image")
	if wm_b64 is None:
		return img
	wm = _b64_to_image(wm_b64)
	M = np.array(params.get("M", [[1, 0, 0], [0, 1, 0]]), dtype=np.float32)
	out = img.copy()
	warped = cv2.warpAffine(wm, M, (img.shape[1], img.shape[0]), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_TRANSPARENT)
	if warped.ndim == 3 and warped.shape[2] == 4:
		# Alpha blending
		alpha = warped[:, :, 3:4].astype(np.float32) / 255.0
		out = (alpha * warped[:, :, :3] + (1 - alpha) * out).astype(np.uint8)
	else:
		mask = (cv2.cvtColor(warped, cv2.COLOR_BGR2GRAY) > 0).astype(np.uint8)
		out[mask == 1] = warped[mask == 1]
	return out


def op_lens_correction(img: np.ndarray, params: Dict[str, Any]) -> np.ndarray:
	"""Lens distorsiyon düzeltme (k1-k5 parametreleri)"""
	h, w = img.shape[:2]
	f = float(params.get("f", max(w, h)))
	cx = float(params.get("cx", w / 2.0))
	cy = float(params.get("cy", h / 2.0))
	fx = float(params.get("fx", f))
	fy = float(params.get("fy", f))
	K = np.array([[fx, 0, cx], [0, fy, cy], [0, 0, 1]], dtype=np.float64)
	d = np.array([float(params.get("k1", 0)), float(params.get("k2", 0)), float(params.get("p1", 0)), float(params.get("p2", 0)), float(params.get("k3", 0))], dtype=np.float64)
	newK, _ = cv2.getOptimalNewCameraMatrix(K, d, (w, h), 1)
	return cv2.undistort(img, K, d, None, newK)


# Görüntü iyileştirme (Image enhancement)

def op_denoise(img: np.ndarray, params: Dict[str, Any]) -> np.ndarray:
	"""Gürültü giderme (bilateral, NLM, median)"""
	method = params.get("method", "bilateral")
	if method == "bilateral":
		# diameter, sigmaColor, sigmaSpace
		d = int(params.get("d", 11))
		sc = float(params.get("sigmaColor", 100))
		ss = float(params.get("sigmaSpace", 100))
		return cv2.bilateralFilter(img, d, sc, ss)
	elif method == "nlm":
		h = float(params.get("h", 12))
		temp = float(params.get("templateWindowSize", 7))
		search = float(params.get("searchWindowSize", 21))
		if img.ndim == 3 and img.shape[2] == 3:
			return cv2.fastNlMeansDenoisingColored(img, None, h, h, int(temp), int(search))
		return cv2.fastNlMeansDenoising(img, None, h, int(temp), int(search))
	else:
		ks = int(params.get("ksize", 5))
		ks = max(1, ks | 1)
		return cv2.medianBlur(img, ks)


def op_unsharp(img: np.ndarray, params: Dict[str, Any]) -> np.ndarray:
	"""Unsharp mask ile keskinleştirme"""
	amount = float(params.get("amount", 1.0))
	sigma = float(params.get("sigma", 1.0))
	blur = cv2.GaussianBlur(img, (0, 0), sigma)
	sharp = cv2.addWeighted(img, 1 + amount, blur, -amount, 0)
	return sharp


def op_wiener_rl(img: np.ndarray, params: Dict[str, Any]) -> np.ndarray:
	"""Richardson-Lucy deconvolution (bulanıklık giderme)"""
	iterations = int(params.get("iterations", 10))
	psf_size = int(params.get("psf", 5))
	psf = cv2.getGaussianKernel(psf_size, 0)
	psf = psf @ psf.T
	psf = psf / psf.sum()
	img_f = img.astype(np.float32) / 255.0
	if img.ndim == 3:
		channels = cv2.split(img_f)
		restored = [richardson_lucy(ch, psf, iterations) for ch in channels]
		out = cv2.merge(restored)
	else:
		out = richardson_lucy(img_f, psf, iterations)
	return np.clip(out * 255.0, 0, 255).astype(np.uint8)


def richardson_lucy(image: np.ndarray, psf: np.ndarray, iterations: int) -> np.ndarray:
	"""RL deconvolution algoritması (iteratif)"""
	est = np.full_like(image, 0.5)
	psf_mirror = cv2.flip(psf, -1)
	for _ in range(max(1, iterations)):
		conv = cv2.filter2D(est, -1, psf, borderType=cv2.BORDER_REPLICATE)
		ratio = image / (conv + 1e-6)
		est *= cv2.filter2D(ratio, -1, psf_mirror, borderType=cv2.BORDER_REPLICATE)
	return est


def op_contrast(img: np.ndarray, params: Dict[str, Any]) -> np.ndarray:
	"""Kontrast/ton ayarı (CLAHE, histogram eq, gamma, auto)"""
	method = params.get("method", "clahe")
	if method == "hist_eq":
		if img.ndim == 2:
			return cv2.equalizeHist(img)
		lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB)
		l, a, b = cv2.split(lab)
		l = cv2.equalizeHist(l)
		return cv2.cvtColor(cv2.merge([l, a, b]), cv2.COLOR_LAB2BGR)
	elif method == "gamma":
		gamma = float(params.get("gamma", 1.3))
		inv = 1.0 / max(1e-6, gamma)
		lut = np.array([((i / 255.0) ** inv) * 255 for i in range(256)]).astype("uint8")
		return cv2.LUT(img, lut)
	elif method == "auto":
		# Auto contrast by percentile stretching on L channel
		if img.ndim == 2:
			low, high = np.percentile(img, [1, 99])
			scaled = np.clip((img - low) * (255.0 / max(1e-6, (high - low))), 0, 255)
			return scaled.astype(np.uint8)
		lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB)
		l, a, b = cv2.split(lab)
		low, high = np.percentile(l, [1, 99])
		l = np.clip((l.astype(np.float32) - low) * (255.0 / max(1e-6, (high - low))), 0, 255).astype(np.uint8)
		return cv2.cvtColor(cv2.merge([l, a, b]), cv2.COLOR_LAB2BGR)
	else:
		clip = float(params.get("clip", 3.5))
		tile = int(params.get("tile", 8))
		clahe = cv2.createCLAHE(clipLimit=clip, tileGridSize=(tile, tile))
		if img.ndim == 2:
			return clahe.apply(img)
		lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB)
		l, a, b = cv2.split(lab)
		l = clahe.apply(l)
		return cv2.cvtColor(cv2.merge([l, a, b]), cv2.COLOR_LAB2BGR)


def op_morphology(img: np.ndarray, params: Dict[str, Any]) -> np.ndarray:
	"""Morfolojik işlemler (erode, dilate, open, close)"""
	op = params.get("op", "open")
	ks = int(params.get("ksize", 3))
	ks = max(1, ks | 1)
	kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (ks, ks))
	if op == "erode":
		return cv2.erode(img, kernel, iterations=int(params.get("iter", 1)))
	if op == "dilate":
		return cv2.dilate(img, kernel, iterations=int(params.get("iter", 1)))
	if op == "close":
		return cv2.morphologyEx(img, cv2.MORPH_CLOSE, kernel, iterations=int(params.get("iter", 1)))
	return cv2.morphologyEx(img, cv2.MORPH_OPEN, kernel, iterations=int(params.get("iter", 1)))


def op_inpaint(img: np.ndarray, params: Dict[str, Any]) -> np.ndarray:
	"""Nesne silme/onarma (mask ile işaretli bölgeyi doldur)"""
	mask_b64 = params.get("mask")
	if mask_b64 is None:
		raise ValueError("mask is required for inpaint")
	mask = _b64_to_image(mask_b64)
	if mask.ndim == 3:
		mask = cv2.cvtColor(mask, cv2.COLOR_BGR2GRAY)
	h, w = img.shape[:2]
	if mask.shape[:2] != (h, w):
		mask = cv2.resize(mask, (w, h), interpolation=cv2.INTER_NEAREST)
	mask = (mask > 0).astype(np.uint8) * 255
	
	# Maskeyi genişlet (tam kapsama için)
	mask = cv2.dilate(mask, np.ones((5, 5), np.uint8), iterations=2)
	
	# Çok büyük görselleri küçült (hafıza tasarrufu)
	max_dim = 2000
	if max(h, w) > max_dim:
		scale = max_dim / max(h, w)
		new_w = int(w * scale)
		new_h = int(h * scale)
		img_small = cv2.resize(img, (new_w, new_h), interpolation=cv2.INTER_AREA)
		mask_small = cv2.resize(mask, (new_w, new_h), interpolation=cv2.INTER_NEAREST)
		
		# Küçük görselde inpaint yap
		result_small = _inpaint_core(img_small, mask_small)
		
		# Orijinal boyuta geri getir
		result = cv2.resize(result_small, (w, h), interpolation=cv2.INTER_CUBIC)
		return result
	else:
		return _inpaint_core(img, mask)


def _inpaint_core(img: np.ndarray, mask: np.ndarray) -> np.ndarray:
	"""Inpaint core işlemi (optimize edilmiş)"""
	h, w = img.shape[:2]
	
	# Basit inpaint (hafıza dostu)
	diagonal = np.sqrt(w * w + h * h)
	radius = max(5.0, diagonal * 0.015)  # Daha küçük radius
	
	# Tek geçiş inpaint
	result = cv2.inpaint(img, mask, radius, cv2.INPAINT_NS)
	
	# Hafif bilateral filter (daha az hafıza)
	result = cv2.bilateralFilter(result, 5, 50, 50)
	
	# Basit blending
	mask_float = (mask / 255.0).astype(np.float32)
	if img.ndim == 3:
		mask_float = mask_float[:, :, np.newaxis]
	
	img_float = img.astype(np.float32)
	result_float = result.astype(np.float32)
	
	final = img_float * (1 - mask_float) + result_float * mask_float
	return np.clip(final, 0, 255).astype(np.uint8)


def op_upscale_edge_aware(img: np.ndarray, params: Dict[str, Any]) -> np.ndarray:
	"""Edge-aware upscaling (kenar koruyarak büyütme)"""
	scale = float(params.get("scale", 2.0))
	max_scale = 3.0
	max_pixels = 8_000_000  # 8MP limit
	scale = min(scale, max_scale)
	h, w = img.shape[:2]
	new_w = max(1, int(round(w * scale)))
	new_h = max(1, int(round(h * scale)))
	if new_w * new_h > max_pixels:
		scale = (max_pixels / (w * h)) ** 0.5
		new_w = max(1, int(round(w * scale)))
		new_h = max(1, int(round(h * scale)))
	# Bicubic ile büyüt, sonra kenar koruma filtresi uygula
	up = cv2.resize(img, (new_w, new_h), interpolation=cv2.INTER_CUBIC)
	return cv2.edgePreservingFilter(up, flags=1, sigma_s=60, sigma_r=0.4)


def _b64_to_image(b64_data: str) -> np.ndarray:
	"""Base64 string'i OpenCV görsel array'ine çevir"""
	import base64
	if b64_data.startswith("data:"):
		b64_data = b64_data.split(",", 1)[1]
	binary = base64.b64decode(b64_data)
	arr = np.frombuffer(binary, dtype=np.uint8)
	img = cv2.imdecode(arr, cv2.IMREAD_UNCHANGED)
	return img


def op_liquify(img: np.ndarray, params: Dict[str, Any]) -> np.ndarray:
	"""Local radial liquify effect using a single center, radius and strength.

	params:
	- cx, cy: center in pixels (image coordinates). Default: image center.
	- radius: effect radius in pixels. Default: 25% of min(width, height).
	- strength: -1..1 (positive pushes outward, negative pulls inward).
	"""
	img = _ensure_color(img)
	h, w = img.shape[:2]
	cx = float(params.get("cx", w / 2.0))
	cy = float(params.get("cy", h / 2.0))
	radius = float(params.get("radius", min(w, h) * 0.25))
	strength = float(params.get("strength", 0.5))
	if radius <= 1 or abs(strength) < 1e-3:
		return img
	
	# Build coordinate grid
	y_coords, x_coords = np.indices((h, w), dtype=np.float32)
	dx = x_coords - cx
	dy = y_coords - cy
	dist = np.sqrt(dx * dx + dy * dy)
	mask = dist < radius
	if not np.any(mask):
		return img
	
	norm = dist / radius
	norm[norm < 1e-6] = 1e-6
	falloff = 1.0 - norm
	falloff = np.clip(falloff, 0.0, 1.0)
	falloff = falloff * falloff
	# Compute displacement: move points toward/away from center
	scale = 1.0 + strength * falloff
	scale[~mask] = 1.0
	new_dx = dx * scale
	new_dy = dy * scale
	map_x = (cx + new_dx).astype(np.float32)
	map_y = (cy + new_dy).astype(np.float32)
	# Keep outside region identity
	map_x[~mask] = x_coords[~mask]
	map_y[~mask] = y_coords[~mask]
	return cv2.remap(img, map_x, map_y, interpolation=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)


def op_little_planet(img: np.ndarray, params: Dict[str, Any]) -> np.ndarray:
	"""Little planet / tunnel effect using polar transform.

	params:
	- mode: "planet" or "tunnel".
	- angle: rotation in degrees.
	- radius_scale: scale factor for radius (0.5..2.0).
	"""
	img = _ensure_color(img)
	h, w = img.shape[:2]
	# Make image square by padding
	size = max(h, w)
	pad_top = (size - h) // 2
	pad_bottom = size - h - pad_top
	pad_left = (size - w) // 2
	pad_right = size - w - pad_left
	img_sq = cv2.copyMakeBorder(img, pad_top, pad_bottom, pad_left, pad_right, borderType=cv2.BORDER_REFLECT)
	mode = params.get("mode", "planet")
	angle = float(params.get("angle", 0.0))
	radius_scale = float(params.get("radius_scale", 1.0))
	radius_scale = max(0.3, min(radius_scale, 3.0))
	center = (size / 2.0, size / 2.0)
	max_radius = size / 2.0 * radius_scale
	flags = cv2.WARP_FILL_OUTLIERS + cv2.INTER_LINEAR
	if mode == "tunnel":
		polar = cv2.warpPolar(img_sq, (size, size), center, max_radius, flags | cv2.WARP_POLAR_LINEAR)
	else:
		polar = cv2.warpPolar(img_sq, (size, size), center, max_radius, flags | cv2.WARP_POLAR_LINEAR + cv2.WARP_POLAR_LOG)
	# Rotate result if requested
	if abs(angle) > 1e-3:
		M = cv2.getRotationMatrix2D(center, angle, 1.0)
		polar = cv2.warpAffine(polar, M, (size, size), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)
	return polar


def op_fisheye(img: np.ndarray, params: Dict[str, Any]) -> np.ndarray:
	"""Simple radial fisheye/barrel distortion effect.

	params:
	- strength: -1..1 (positive: barrel/fisheye, negative: pincushion).
	- zoom: 0.5..2.0 zoom factor.
	"""
	img = _ensure_color(img)
	h, w = img.shape[:2]
	strength = float(params.get("strength", 0.5))
	zoom = float(params.get("zoom", 1.0))
	zoom = max(0.5, min(zoom, 2.0))
	if abs(strength) < 1e-3 and abs(zoom - 1.0) < 1e-3:
		return img
	
	cx, cy = w / 2.0, h / 2.0
	y_coords, x_coords = np.indices((h, w), dtype=np.float32)
	x = (x_coords - cx) / cx
	y = (y_coords - cy) / cy
	r = np.sqrt(x * x + y * y)
	# Avoid division by zero
	r_safe = np.maximum(r, 1e-6)
	# Radial distortion model
	k = strength
	factor = 1.0 + k * (r * r)
	factor = np.where(r < 1.0, factor, 1.0)
	new_r = r * factor / zoom
	new_r = np.clip(new_r, 0.0, 1.5)
	new_x = (x / r_safe) * new_r
	new_y = (y / r_safe) * new_r
	map_x = (new_x * cx + cx).astype(np.float32)
	map_y = (new_y * cy + cy).astype(np.float32)
	return cv2.remap(img, map_x, map_y, interpolation=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)


def op_free_mask(img: np.ndarray, params: Dict[str, Any]) -> np.ndarray:
	"""Freehand mask/crop: keep inside mask, darken outside.

	params:
	- mask: base64-encoded image (single channel or RGB) same size as img; non-zero = keep.
	- outside: 'black' | 'white' | 'blur' (default 'black').
	"""
	mask_b64 = params.get("mask")
	if not mask_b64:
		raise ValueError("mask is required for free_mask")
	mask = _b64_to_image(mask_b64)
	if mask is None:
		raise ValueError("Invalid mask image")
	if mask.ndim == 3:
		mask = cv2.cvtColor(mask, cv2.COLOR_BGR2GRAY)
	h, w = img.shape[:2]
	if mask.shape[:2] != (h, w):
		mask = cv2.resize(mask, (w, h), interpolation=cv2.INTER_NEAREST)
	mask_bin = (mask > 0).astype(np.uint8)
	if img.ndim == 3:
		mask_3 = mask_bin[:, :, None]
	else:
		mask_3 = mask_bin
	inside = (img.astype(np.float32) * mask_3).astype(np.uint8)
	outside_mode = params.get("outside", "black")
	if outside_mode == "white":
		bg = np.full_like(img, 255)
	elif outside_mode == "blur":
		bg = cv2.GaussianBlur(img, (0, 0), sigmaX=5, sigmaY=5)
	else:
		bg = np.zeros_like(img)
	out = (inside + bg.astype(np.float32) * (1 - mask_3)).astype(np.uint8)
	return out


# Ana işlem router (Main operation router)

def process_image(img: np.ndarray, operation: str, params: Dict[str, Any]) -> np.ndarray:
	"""İşlem adına göre ilgili fonksiyonu çağır"""
	img = _ensure_color(img)
	op = operation.lower()
	if op == "translate":
		return op_translate(img, params)
	if op == "rotate":
		return op_rotate(img, params)
	if op == "scale":
		return op_scale(img, params)
	if op == "shear":
		return op_shear(img, params)
	if op == "flip":
		return op_flip(img, params)
	if op == "crop":
		return op_crop(img, params)
	if op == "canvas_resize":
		return op_canvas_resize(img, params)
	if op == "collage":
		return op_collage(img, params)
	if op == "watermark":
		return op_watermark(img, params)
	if op == "lens_correction":
		return op_lens_correction(img, params)
	if op == "denoise":
		return op_denoise(img, params)
	if op == "unsharp":
		return op_unsharp(img, params)
	if op == "deconvolution":
		return op_wiener_rl(img, params)
	if op == "contrast":
		return op_contrast(img, params)
	if op == "morphology":
		return op_morphology(img, params)
	if op == "inpaint":
		return op_inpaint(img, params)
	if op == "edge_upscale":
		return op_upscale_edge_aware(img, params)
	if op == "liquify":
		return op_liquify(img, params)
	if op == "little_planet":
		return op_little_planet(img, params)
	if op == "fisheye":
		return op_fisheye(img, params)
	if op == "free_mask":
		return op_free_mask(img, params)
	if op == "perspective":
		return op_perspective(img, params)
	raise ValueError(f"Unknown operation: {operation}")


