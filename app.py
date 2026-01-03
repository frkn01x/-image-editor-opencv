from flask import Flask, request, jsonify, send_from_directory
from flask_cors import CORS
import base64
import numpy as np
import cv2
import io
from ops import process_image

# Flask uygulaması ve CORS ayarları
app = Flask(__name__, static_folder="static", static_url_path="/")
CORS(app)

# ============================================
# YARDIMCI FONKSİYONLAR (Helper functions)
# ============================================

def decode_image_from_base64(b64_data: str) -> np.ndarray:
	"""Base64 string'i OpenCV görsel array'ine çevir"""
	if b64_data.startswith("data:"):
		b64_data = b64_data.split(",", 1)[1]
	binary = base64.b64decode(b64_data)
	image_array = np.frombuffer(binary, dtype=np.uint8)
	img = cv2.imdecode(image_array, cv2.IMREAD_UNCHANGED)
	return img


def encode_image_to_base64(img: np.ndarray, ext: str = ".png") -> str:
	"""OpenCV görsel array'ini base64 string'e çevir"""
	if ext.lower() not in [".png", ".jpg", ".jpeg", ".webp"]:
		ext = ".png"
	encode_ext = ".jpg" if ext.lower() == ".jpeg" else ext.lower()
	success, buf = cv2.imencode(encode_ext, img)
	if not success:
		raise ValueError("Failed to encode image")
	b64 = base64.b64encode(buf.tobytes()).decode("ascii")
	mime = {
		".png": "image/png",
		".jpg": "image/jpeg",
		".jpeg": "image/jpeg",
		".webp": "image/webp",
	}[encode_ext]
	return f"data:{mime};base64,{b64}"


# ============================================
# ROUTE'LAR (Routes)
# ============================================

@app.route("/")
def index():
	"""Ana sayfa"""
	return send_from_directory(app.static_folder, "index.html")


@app.post("/api/process")
def api_process():
	"""Görsel işleme API endpoint'i"""
	data = request.get_json(force=True)
	if not data or "image" not in data or "operation" not in data:
		return jsonify({"error": "Missing required fields: image, operation"}), 400

	try:
		# Görseli decode et
		img = decode_image_from_base64(data["image"])  # BGR or BGRA
		if img is None:
			raise ValueError("Görsel çözümlenemedi (Failed to decode image)")
		# Çok büyük görselleri küçült (stabilite için)
		h, w = img.shape[:2]
		max_dim = 3000
		max_mp = 12_000_000
		if max(h, w) > max_dim or (h * w) > max_mp:
			ratio = min(max_dim / max(h, w), (max_mp / (h * w)) ** 0.5)
			new_w = max(1, int(w * ratio))
			new_h = max(1, int(h * ratio))
			img = cv2.resize(img, (new_w, new_h), interpolation=cv2.INTER_AREA)
		# İşlemi uygula
		operation = data["operation"]
		params = data.get("params", {})
		result = process_image(img, operation, params)
		# Sonucu encode et ve gönder
		ext = data.get("outputExt", ".png")
		b64 = encode_image_to_base64(result, ext=ext)
		return jsonify({"image": b64})
	except Exception as e:
		return jsonify({"error": str(e)}), 500


if __name__ == "__main__":
	app.run(host="0.0.0.0", port=5000, debug=True)


