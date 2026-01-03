// DOM yardımcı fonksiyon
const $ = (sel) => document.querySelector(sel);

// Global state değişkenleri
let originalDataUrl = null; // Orijinal görsel
let editedDataUrl = null; // Düzenlenmiş görsel
let pivot = null; // Döndürme merkezi {x,y}
let pickingPivot = false;
const layers = []; // Kolaj katmanları
let wmState = { image: null, x: 50, y: 50, scale: 1, angle: 0 }; // Filigran durumu
let originalForWatermark = null; // Filigran öncesi görsel

// DOM elementleri
const imgOriginal = $('#imgOriginal');
const imgEdited = $('#imgEdited');
const overlay = $('#overlay');
const maskCanvas = $('#maskCanvas');
const joystick = document.querySelector('#joystick');
const cropRect = document.querySelector('#cropRect');

// Mask/çizim durumları
let drawingMask = false;
let currentMaskDataURL = null;
let fullMaskCanvas = null;
let freeMaskDrawing = false;
let freeMaskPath = [];
let inpaintDrawing = false;
let inpaintPath = [];
let inpaintMaskDataURL = null;

// Perspektif düzeltme elementleri ve durumu
const perspectiveStatus = $('#perspectiveStatus');
const perspectivePointsEl = $('#perspectivePoints');
const btnStartPerspective = $('#btnStartPerspective');
const btnResetPerspective = $('#btnResetPerspective');
const btnApplyPerspective = $('#btnApplyPerspective');
const perspectiveToolEl = $('#toolPerspective');
const perspectivePointLabels = ['Sol Üst', 'Sağ Üst', 'Sağ Alt', 'Sol Alt'];
let perspectivePoints = [];
let perspectiveSelecting = false;
let perspectivePointerHandler = null;
// Inpaint fırça boyutu kontrolü
const inpaintBrushInput = $('#inpaintBrushSize');
const inpaintBrushValueLabel = $('#inpaintBrushValue');
let inpaintBrushSize = inpaintBrushInput ? Number(inpaintBrushInput.value) : 28;

if (inpaintBrushInput && inpaintBrushValueLabel) {
	inpaintBrushValueLabel.textContent = `${inpaintBrushSize}px`;
	inpaintBrushInput.addEventListener('input', () => {
		inpaintBrushSize = Number(inpaintBrushInput.value);
		inpaintBrushValueLabel.textContent = `${inpaintBrushSize}px`;
	});
}

// ============================================
// EVENT LISTENERS (Olay dinleyicileri)
// ============================================

// Görsel yükleme
$('#fileInput').addEventListener('change', async (e) => {
	const f = e.target.files[0];
	if (!f) return;
	const url = await fileToDataURL(f);
	originalDataUrl = url;
	editedDataUrl = url;
	imgOriginal.src = url;
	imgEdited.src = url;
	// Tüm durumları sıfırla
	pivot = null;
	layers.length = 0;
	wmState = { image: null, x: null, y: null, scale: 1, angle: 0 };
	clearOverlay();
	imgEdited.onload = () => {
		positionOverlay();
		clearOverlay();
		if (pickingPivot || drawingMask || freeMaskDrawing) {
			overlay.style.display = 'block';
		}
	};
});

// Görseli indir
$('#btnDownload').addEventListener('click', () => {
	if (!editedDataUrl) return;
	const ext = $('#downloadFormat').value;
	downloadDataUrl(editedDataUrl, 'edited' + ext);
});

document.querySelectorAll('.tool button[data-op]').forEach(btn => {
	btn.addEventListener('click', async () => {
		if (!editedDataUrl) return;
		const op = btn.dataset.op;
		if (op === 'rotate') return; // handled separately
		if (op === 'crop') return; // handled separately
		if (op === 'canvas_resize') return; // handled separately
		if (op === 'translate') return; // handled via arrows/drag
		if (op === 'inpaint') {
			const params = await collectParams(op);
			if (!params) return;
			const outputExt = $('#downloadFormat').value;
			pushUndo(op);
			try {
				const data = await callProcess(editedDataUrl, op, params, outputExt);
				if (data?.image) {
					editedDataUrl = data.image;
					imgEdited.src = editedDataUrl;
					const toolEl = btn.closest('.tool');
					if (toolEl) markApplied(toolEl);
					inpaintPath = [];
					inpaintMaskDataURL = null;
					clearOverlay();
					overlay.style.pointerEvents = 'none';
					overlay.style.cursor = 'default';
				}
			} catch (error) {
				console.error('Inpaint error:', error);
				alert('İşlem sırasında hata oluştu (An error occurred)');
			}
			return;
		}
		if (op === 'free_mask') {
			// Handle free_mask with confirmation
			const params = await collectParams(op);
			if (!params) {
				return; // Alert already shown in collectParams
			}
			
			// Show confirmation modal
			showFreeMaskConfirmation(async () => {
				const outputExt = $('#downloadFormat').value;
				pushUndo(op);
				try {
					const data = await callProcess(editedDataUrl, op, params, outputExt);
					if (data?.image) {
						editedDataUrl = data.image;
						imgEdited.src = editedDataUrl;
						const toolEl = btn.closest('.tool');
						if (toolEl) markApplied(toolEl);
						// Clear mask data
						currentMaskDataURL = null;
						freeMaskPath = [];
						clearOverlay();
					}
				} catch (error) {
					console.error('Free mask error:', error);
					alert('İşlem sırasında hata oluştu (An error occurred)');
				}
			});
			return;
		}
		const params = await collectParams(op);
		const outputExt = $('#downloadFormat').value;
		pushUndo(op);
		const data = await callProcess(editedDataUrl, op, params, outputExt);
		if (data?.image) {
			editedDataUrl = data.image;
			imgEdited.src = editedDataUrl;
			markApplied(btn.closest('.tool'));
		}
	});
});

btnStartPerspective.addEventListener('click', () => {
	startPerspectiveSelection();
});

btnResetPerspective.addEventListener('click', () => {
	resetPerspectiveSelection();
});

btnApplyPerspective.addEventListener('click', async () => {
	if (perspectivePoints.length !== 4) {
		alert('Önce dört köşe noktası seçin (Select four corner points first)');
		return;
	}
	if (!editedDataUrl) return;
	pushUndo('perspective');
	try {
		const data = await callProcess(editedDataUrl, 'perspective', { points: perspectivePoints }, $('#downloadFormat').value);
		if (data?.image) {
			editedDataUrl = data.image;
			imgEdited.src = editedDataUrl;
			markApplied(document.querySelector('[data-undo="perspective"]').closest('.tool'));
		}
	} catch (error) {
		console.error('Perspective error:', error);
		alert('Perspektif uygulaması sırasında hata oluştu (Error applying perspective)');
	}
	resetPerspectiveSelection();
});

$('#wmInput').addEventListener('change', async () => {
    const f = $('#wmInput').files[0];
    if (!f) return;
    wmState.image = await fileToDataURL(f);
    wmState.x = 50; wmState.y = 50; // reset position
    // Store current image as base for watermark
    originalForWatermark = editedDataUrl;
});
// Watermark movement with arrows
document.querySelectorAll('.move-wm').forEach(btn => {
	btn.addEventListener('click', async () => {
		if (!wmState.image) { alert('Önce logo yükleyin (Please load logo first)'); return; }
		if (!editedDataUrl) return;
		const dir = btn.dataset.dir;
		const step = 20; // pixels
		const imgW = imgEdited.naturalWidth, imgH = imgEdited.naturalHeight;
		if (dir === 'up') wmState.y = Math.max(0, wmState.y - step);
		if (dir === 'down') wmState.y = Math.min(imgH - 50, wmState.y + step);
		if (dir === 'left') wmState.x = Math.max(0, wmState.x - step);
		if (dir === 'right') wmState.x = Math.min(imgW - 50, wmState.x + step);
		// Apply watermark on base image (not on already watermarked image)
		const baseImg = originalForWatermark || editedDataUrl;
		const M = [[1, 0, wmState.x], [0, 1, wmState.y]];
		const data = await callProcess(baseImg, 'watermark', { image: wmState.image, M }, $('#downloadFormat').value);
		if (data?.image) { editedDataUrl = data.image; imgEdited.src = editedDataUrl; }
	});
});
$('#wmPlace').addEventListener('click', async () => {
    if (!wmState.image || !editedDataUrl) return;
    // Use current position on base image
    const baseImg = originalForWatermark || editedDataUrl;
    const M = [[1, 0, wmState.x], [0, 1, wmState.y]];
    pushUndo('watermark');
    originalForWatermark = baseImg; // Update base for next watermark
    const data = await callProcess(baseImg, 'watermark', { image: wmState.image, M }, $('#downloadFormat').value);
    if (data?.image) { editedDataUrl = data.image; imgEdited.src = editedDataUrl; markApplied(document.querySelector('.tool [data-undo="watermark"]').closest('.tool')); }
});

// Crop interactive only

// Pivot selection removed per request

// ============================================
// OVERLAY FONKSİYONLARI (Overlay functions)
// ============================================

function setOverlayPicking(mode) {
	// Overlay'de nokta/alan seçimi başlat (pivot, watermark, translate)
	if (!imgEdited || !imgEdited.complete || imgEdited.naturalWidth === 0) {
		alert('Görsel yüklenmedi veya hazır değil (Image not loaded or ready)');
		return;
	}
	positionOverlay();
	overlay.style.pointerEvents = 'auto';
	overlay.style.display = 'block';
	const ctx = overlay.getContext('2d');
	clearOverlay();
	
	// Remove any existing click handlers
	overlay.onclick = null;
	
	// Set up new click handler
	const onClickHandler = function(ev) {
		ev.preventDefault();
		ev.stopPropagation();
		console.log('Overlay clicked at:', ev.clientX, ev.clientY);
		const pt = eventToImagePoint(ev);
		console.log('Image point:', pt);
		if (mode === 'pivot') {
			pivot = pt; pickingPivot = false; 
			overlay.style.pointerEvents = 'none';
			overlay.removeEventListener('click', onClickHandler);
			drawPivot(ctx, pt);
        } else if (mode === 'wm') {
            wmState.x = pt.x; wmState.y = pt.y;
            overlay.style.pointerEvents = 'none';
            overlay.removeEventListener('click', onClickHandler);
            drawPivot(ctx, pt);
        } else if (mode === 'translate') {
            // Start drag vector
            let start = pt;
            const onMove = (e) => {
                const p2 = eventToImagePoint(e);
                ctx.clearRect(0,0,overlay.width, overlay.height);
                ctx.strokeStyle = '#21c7a8';
                ctx.beginPath();
                const a = imageToOverlayPoint(start);
                const b = imageToOverlayPoint(p2);
                ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
            };
            const onUp = async (e) => {
                document.removeEventListener('mousemove', onMove);
                document.removeEventListener('mouseup', onUp);
                overlay.style.pointerEvents = 'none';
                overlay.removeEventListener('click', onClickHandler);
                const end = eventToImagePoint(e);
                const dx = end.x - start.x; const dy = end.y - start.y;
                pushUndo('translate');
                const data = await callProcess(editedDataUrl, 'translate', { dx, dy }, $('#downloadFormat').value);
                if (data?.image) { editedDataUrl = data.image; imgEdited.src = editedDataUrl; markApplied(document.querySelector('.tool [data-op="translate"]').closest('.tool')); }
            };
            document.addEventListener('mousemove', onMove);
            document.addEventListener('mouseup', onUp);
		}
	};
	
	// Add event listener
	overlay.addEventListener('click', onClickHandler, { once: false });
}

function positionOverlay() {
	// Overlay canvas'ı görselin üzerine tam hizala
	const rect = imgEdited.getBoundingClientRect();
	const panel = imgEdited.closest('.panel');
	const panelRect = panel ? panel.getBoundingClientRect() : rect;
	
	// Position overlay exactly over the image
	overlay.style.left = (rect.left - panelRect.left + 10) + 'px';
	overlay.style.top = (rect.top - panelRect.top + 36) + 'px';
	overlay.style.width = rect.width + 'px';
	overlay.style.height = rect.height + 'px';
	overlay.width = rect.width;
	overlay.height = rect.height;
	
	console.log('Overlay positioned:', {
		left: overlay.style.left,
		top: overlay.style.top,
		width: overlay.width,
		height: overlay.height,
		imgRect: { width: rect.width, height: rect.height }
	});
}

function eventToImagePoint(ev) {
	// Mouse/touch koordinatını görsel koordinatına çevir
	const imgRect = imgEdited.getBoundingClientRect();
	const x = ev.clientX - imgRect.left;
	const y = ev.clientY - imgRect.top;
	// map to natural size
	const sx = imgEdited.naturalWidth / imgRect.width;
	const sy = imgEdited.naturalHeight / imgRect.height;
	return { x: Math.round(x * sx), y: Math.round(y * sy) };
}

function clearOverlay() {
	// Overlay'i temizle
	const ctx = overlay.getContext('2d');
	ctx.clearRect(0,0,overlay.width, overlay.height);
	overlay.style.pointerEvents = 'none';
}

function drawPivot(ctx, pt) {
	// Pivot noktasını çiz
	clearOverlay();
	ctx.fillStyle = '#21c7a8';
	const p = imageToOverlayPoint(pt);
	ctx.beginPath(); ctx.arc(p.x, p.y, 6, 0, Math.PI*2); ctx.fill();
}

function imageToOverlayPoint(pt) {
	// Görsel koordinatını overlay koordinatına çevir
	const imgRect = imgEdited.getBoundingClientRect();
	const sx = overlay.width / imgRect.width;
	const sy = overlay.height / imgRect.height;
	return { x: pt.x / (imgEdited.naturalWidth / imgRect.width) * sx, y: pt.y / (imgEdited.naturalHeight / imgRect.height) * sy };
}

// Rotate buttons
document.querySelectorAll('.rotate-btn').forEach(btn => {
	btn.addEventListener('click', async () => {
		if (!editedDataUrl) return;
		const angle = parseFloat(btn.dataset.angle);
		const params = { angle, scale: 1 };
		if (pivot) { params.cx = pivot.x; params.cy = pivot.y; }
		pushUndo('rotate');
		const data = await callProcess(editedDataUrl, 'rotate', params, $('#downloadFormat').value);
		if (data?.image) { editedDataUrl = data.image; imgEdited.src = editedDataUrl; markApplied(btn.closest('.tool')); }
	});
});

// Translate drag button removed per request

// Translate by arrow buttons
document.querySelectorAll('.move-arrow').forEach(btn => {
	btn.addEventListener('click', async () => {
		if (!editedDataUrl) return;
		const dir = btn.dataset.dir;
		const baseStep = 20; // px
		let dx = 0, dy = 0;
		if (dir === 'up') dy = -baseStep;
		if (dir === 'down') dy = baseStep;
		if (dir === 'left') dx = -baseStep;
		if (dir === 'right') dx = baseStep;
		pushUndo('translate');
		const data = await callProcess(editedDataUrl, 'translate', { dx, dy }, $('#downloadFormat').value);
		if (data?.image) { editedDataUrl = data.image; imgEdited.src = editedDataUrl; markApplied(btn.closest('.tool')); }
	});
});

// Interactive crop rectangle
const cropInteractBtn = document.querySelector('#btnCrop');
if (cropInteractBtn && cropRect) {
    cropInteractBtn.addEventListener('click', () => {
		if (!editedDataUrl) return;
        const imgRect = imgEdited.getBoundingClientRect();
        const panelRect = imgEdited.closest('.panel').getBoundingClientRect();
        cropRect.style.display = 'block';
        // Start full image area
        cropRect.style.left = (imgRect.left - panelRect.left) + 'px';
        cropRect.style.top = (imgRect.top - panelRect.top) + 'px';
        cropRect.style.width = imgRect.width + 'px';
        cropRect.style.height = imgRect.height + 'px';
		
		// Show dimmed overlay outside crop area
		showCropOverlay();
		
		cropRect.onmousedown = startDragCrop;
		cropRect.ontouchstart = startDragCrop;
		cropRect.querySelectorAll('.crop-handle').forEach(h => {
			h.onmousedown = startResizeCrop;
			h.ontouchstart = startResizeCrop;
		});
		
		// Show instruction hint
		showCropInstruction();
	});
}

// ============================================
// KIRPMA FONKSİYONLARI (Crop functions)
// ============================================

function startDragCrop(ev) {
	// Kırpma dikdörtgenini sürükle
	ev.preventDefault();
	const touch = ev.touches ? ev.touches[0] : ev;
	const startX = touch.clientX, startY = touch.clientY;
	const startLeft = parseInt(cropRect.style.left), startTop = parseInt(cropRect.style.top);
	const onMove = (e) => {
		const t = e.touches ? e.touches[0] : e;
		cropRect.style.left = (startLeft + (t.clientX - startX)) + 'px';
		cropRect.style.top = (startTop + (t.clientY - startY)) + 'px';
		updateCropOverlay();
	};
	const onUp = () => {
		document.removeEventListener('mousemove', onMove);
		document.removeEventListener('mouseup', onUp);
		document.removeEventListener('touchmove', onMove);
		document.removeEventListener('touchend', onUp);
		
		// Show confirmation animation
		showCropConfirmation(() => {
			applyCropFromRect();
			cropRect.style.display = 'none';
			hideCropOverlay();
		});
	};
	document.addEventListener('mousemove', onMove);
	document.addEventListener('mouseup', onUp);
	document.addEventListener('touchmove', onMove);
	document.addEventListener('touchend', onUp);
}

async function applyCropFromRect() {
	// Kırpma dikdörtgenini uygula
    const imgRect = imgEdited.getBoundingClientRect();
    const rect = cropRect.getBoundingClientRect();
    const left = rect.left - imgRect.left;
    const top = rect.top - imgRect.top;
    const w = rect.width;
    const h = rect.height;
    const sx = imgEdited.naturalWidth / imgRect.width;
    const sy = imgEdited.naturalHeight / imgRect.height;
    const params = { x: Math.round(left*sx), y: Math.round(top*sy), w: Math.round(w*sx), h: Math.round(h*sy) };
	pushUndo('crop');
	const data = await callProcess(editedDataUrl, 'crop', params, $('#downloadFormat').value);
	if (data?.image) { editedDataUrl = data.image; imgEdited.src = editedDataUrl; markApplied(document.querySelector('[data-op="crop"]').closest('.tool')); }
}

let cropOverlayDiv = null;

function showCropOverlay() {
	// Kırpma alanı dışını karart
	const panel = imgEdited.closest('.panel');
	if (!panel) return;
	
	if (!cropOverlayDiv) {
		cropOverlayDiv = document.createElement('div');
		cropOverlayDiv.className = 'crop-dim-overlay';
		panel.appendChild(cropOverlayDiv);
	}
	
	cropOverlayDiv.style.display = 'block';
	updateCropOverlay();
}

function updateCropOverlay() {
	// Kırpma overlay'ini güncelle
	if (!cropOverlayDiv || !cropRect) return;
	const imgRect = imgEdited.getBoundingClientRect();
	const panel = imgEdited.closest('.panel');
	const panelRect = panel.getBoundingClientRect();
	const rect = cropRect.getBoundingClientRect();
	
	// Position overlay to cover entire image
	cropOverlayDiv.style.left = (imgRect.left - panelRect.left) + 'px';
	cropOverlayDiv.style.top = (imgRect.top - panelRect.top) + 'px';
	cropOverlayDiv.style.width = imgRect.width + 'px';
	cropOverlayDiv.style.height = imgRect.height + 'px';
	
	// Create clip path to exclude crop rect area
	const clipX = rect.left - imgRect.left;
	const clipY = rect.top - imgRect.top;
	const clipW = rect.width;
	const clipH = rect.height;
	
	cropOverlayDiv.style.clipPath = `polygon(
		0% 0%, 
		0% 100%, 
		${clipX}px 100%, 
		${clipX}px ${clipY}px, 
		${clipX + clipW}px ${clipY}px, 
		${clipX + clipW}px ${clipY + clipH}px, 
		${clipX}px ${clipY + clipH}px, 
		${clipX}px 100%, 
		100% 100%, 
		100% 0%
	)`;
}

function hideCropOverlay() {
	if (cropOverlayDiv) {
		cropOverlayDiv.style.display = 'none';
	}
}

function showCropInstruction() {
	const panel = imgEdited.closest('.panel');
	if (!panel) return;
	
	const isMobile = window.innerWidth <= 768;
	const message = isMobile 
		? 'Alanı ayarlayın, bırakınca kırpılacak 📱' 
		: 'Alanı ayarlayın, bırakınca kırpılacak 🖱️';
	
	const hint = document.createElement('div');
	hint.className = 'crop-instruction-hint';
	hint.textContent = message;
	panel.appendChild(hint);
	
	setTimeout(() => hint.classList.add('show'), 50);
	setTimeout(() => {
		hint.classList.remove('show');
		setTimeout(() => hint.remove(), 300);
	}, 3000);
}

function showCropConfirmation(onConfirm) {
	const panel = imgEdited.closest('.panel');
	if (!panel) {
		onConfirm();
		return;
	}
	
	const modal = document.createElement('div');
	modal.className = 'crop-confirm-modal';
	modal.innerHTML = `
		<div class="crop-confirm-content">
			<div class="crop-confirm-icon">✂️</div>
			<p>Seçili alanı kırpmak istiyor musunuz?</p>
			<p class="crop-confirm-subtitle">Crop selected area?</p>
			<div class="crop-confirm-buttons">
				<button class="crop-confirm-yes">Evet / Yes</button>
				<button class="crop-confirm-no">Hayır / No</button>
			</div>
		</div>
	`;
	
	panel.appendChild(modal);
	setTimeout(() => modal.classList.add('show'), 50);
	
	modal.querySelector('.crop-confirm-yes').onclick = () => {
		modal.classList.remove('show');
		setTimeout(() => {
			modal.remove();
			onConfirm();
		}, 300);
	};
	
	modal.querySelector('.crop-confirm-no').onclick = () => {
		modal.classList.remove('show');
		setTimeout(() => {
			modal.remove();
			cropRect.style.display = 'none';
			hideCropOverlay();
		}, 300);
	};
}

function startResizeCrop(ev) {
	// Kırpma dikdörtgenini yeniden boyutlandır
	ev.stopPropagation(); ev.preventDefault();
	const dir = ev.target.dataset.dir;
	const touch = ev.touches ? ev.touches[0] : ev;
	const startX = touch.clientX, startY = touch.clientY;
	const startLeft = parseInt(cropRect.style.left), startTop = parseInt(cropRect.style.top);
	const startW = parseInt(cropRect.style.width), startH = parseInt(cropRect.style.height);
	const onMove = (e) => {
		const t = e.touches ? e.touches[0] : e;
		let dx = t.clientX - startX; let dy = t.clientY - startY;
		let left = startLeft, top = startTop, w = startW, h = startH;
		if (dir.includes('e')) { w = Math.max(10, startW + dx); }
		if (dir.includes('s')) { h = Math.max(10, startH + dy); }
		if (dir.includes('w')) { w = Math.max(10, startW - dx); left = startLeft + dx; }
		if (dir.includes('n')) { h = Math.max(10, startH - dy); top = startTop + dy; }
		cropRect.style.left = left + 'px';
		cropRect.style.top = top + 'px';
		cropRect.style.width = w + 'px';
		cropRect.style.height = h + 'px';
		updateCropOverlay();
	};
	const onUp = () => {
		document.removeEventListener('mousemove', onMove);
		document.removeEventListener('mouseup', onUp);
		document.removeEventListener('touchmove', onMove);
		document.removeEventListener('touchend', onUp);
	};
	document.addEventListener('mousemove', onMove);
	document.addEventListener('mouseup', onUp);
	document.addEventListener('touchmove', onMove);
	document.addEventListener('touchend', onUp);
}

// ============================================
// UNDO/REDO FONKSİYONLARI (Undo/redo functions)
// ============================================

const undoStacks = {};
function pushUndo(op) {
	// İşlem öncesi durumu kaydet
	if (!undoStacks[op]) undoStacks[op] = [];
	undoStacks[op].push(editedDataUrl);
}
document.querySelectorAll('.tool .undo').forEach(btn => {
	btn.addEventListener('click', () => {
		const op = btn.dataset.undo;
		if (undoStacks[op] && undoStacks[op].length) {
			editedDataUrl = undoStacks[op].pop();
			imgEdited.src = editedDataUrl;
			if (!undoStacks[op].length) markApplied(btn.closest('.tool'), false);
		}
	});
});
function markApplied(toolEl, applied = true) {
	// Aracı "uygulandı" olarak işaretle
	if (!toolEl) return;
	toolEl.classList.toggle('applied', applied);
}

// ============================================
// API FONKSİYONLARI (API functions)
// ============================================

async function callProcess(imageDataUrl, operation, params = {}, outputExt = '.png') {
	// Backend'e işlem isteği gönder
	const res = await fetch('/api/process', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ image: imageDataUrl, operation, params, outputExt })
	});
	const data = await res.json();
	if (!res.ok || data?.error) {
		alert(data?.error || 'İşlem sırasında hata oluştu (An error occurred)');
		throw new Error(data?.error || 'process_failed');
	}
	return data;
}

async function collectParams(op) {
	// İşlem için parametreleri topla
	switch (op) {
		case 'translate':
			return { dx: +$('#tx').value, dy: +$('#ty').value };
		case 'rotate':
			return { angle: +$('#angle').value, scale: +$('#rotScale').value };
		case 'scale': {
			const lock = $('#lockAspect').checked;
			return { sx: +$('#sx').value, sy: +$('#sy').value, lock };
		}
		case 'shear':
			return { shearX: +$('#shearX').value, shearY: +$('#shearY').value };
		case 'flip':
			return { axis: $('#flipAxis').value };
		case 'lens_correction':
			return { k1: +$('#k1').value, k2: +$('#k2').value, p1: +$('#p1').value, p2: +$('#p2').value, k3: +$('#k3').value };
		case 'denoise':
			return { method: $('#denoiseMethod').value };
		case 'unsharp':
			return { amount: +$('#sharpAmount').value, sigma: +$('#sharpSigma').value };
		case 'contrast':
			return { method: $('#contrastMethod').value };
		case 'morphology':
			return { op: $('#morphOp').value };
		case 'inpaint': {
			if (inpaintMaskDataURL) {
				return { mask: inpaintMaskDataURL, method: 'ns', radius: 0 };
			}
			alert('Lütfen onarılacak alanı kalemle işaretleyin');
			return null;
		}
		case 'edge_upscale':
			return { scale: +$('#upScale').value };
		case 'fisheye':
			return {
				strength: +$('#fishStrength').value,
				zoom: +$('#fishZoom').value
			};
		case 'free_mask': {
			if (!currentMaskDataURL) {
				alert('Önce serbest maske alanı çizin (Draw freehand area first)');
				return null;
			}
			return {
				mask: currentMaskDataURL,
				outside: $('#freeMaskOutside').value
			};
		}
		default:
			return {};
	}
}

// ============================================
// YARDIMCI FONKSİYONLAR (Helper functions)
// ============================================

async function fileToDataURL(file) {
	// Dosyayı base64 dataURL'e çevir
	return new Promise((resolve, reject) => {
		const r = new FileReader();
		r.onload = () => resolve(r.result);
		r.onerror = reject;
		r.readAsDataURL(file);
	});
}

function downloadDataUrl(dataUrl, filename) {
	// DataURL'i dosya olarak indir
	const a = document.createElement('a');
	a.href = dataUrl;
	a.download = filename;
	document.body.appendChild(a);
	a.click();
	a.remove();
}

async function imageSizeFromDataURL(dataUrl) {
	// DataURL'den görsel boyutunu al
	return new Promise((resolve) => {
		const img = new Image();
		img.onload = () => resolve({ width: img.width, height: img.height });
		img.src = dataUrl;
	});
}

$('#btnSelectInpaint').addEventListener('click', () => {
	if (!editedDataUrl) { alert('Önce bir görsel yükleyin (Please load an image first)'); return; }
	if (!imgEdited.complete || imgEdited.naturalWidth === 0) {
		alert('Görsel henüz yüklenmedi (Image not loaded yet)');
		return;
	}
	startInpaintBrush();
});

$('#btnClearInpaint').addEventListener('click', () => {
	inpaintPath = [];
	inpaintMaskDataURL = null;
	inpaintDrawing = false;
	clearOverlay();
	overlay.style.pointerEvents = 'none';
	overlay.style.cursor = 'default';
});

document.querySelector('[data-op="inpaint"]').addEventListener('click', () => {
	if (!inpaintMaskDataURL) {
		alert('Önce kalemle onarılacak alanı boyayın');
	}
});

// ============================================
// INPAINT FONKSİYONLARI (Inpaint functions)
// ============================================

function startInpaintBrush() {
	// Inpaint fırçasını başlat
	showInpaintBrushInstruction();
	positionOverlay();
	const ctx = overlay.getContext('2d');
	clearOverlay();
	ctx.save();
	ctx.fillStyle = 'rgba(10, 10, 15, 0.55)';
	ctx.fillRect(0, 0, overlay.width, overlay.height);
	ctx.restore();
	overlay.style.display = 'block';
	overlay.style.pointerEvents = 'auto';
	overlay.style.cursor = 'crosshair';
	inpaintPath = [];
	inpaintMaskDataURL = null;
	inpaintDrawing = true;
	const brushPx = Math.max(6, Number(inpaintBrushSize) || 24);
	let drawing = false;
	const getPoint = (ev) => {
		const rect = overlay.getBoundingClientRect();
		const point = ev.touches ? ev.touches[0] : ev;
		return {
			x: point.clientX - rect.left,
			y: point.clientY - rect.top
		};
	};
	const startDraw = (ev) => {
		ev.preventDefault();
		const p = getPoint(ev);
		drawing = true;
		inpaintPath = [p];
		ctx.lineWidth = brushPx;
		ctx.lineCap = 'round';
		ctx.lineJoin = 'round';
		ctx.strokeStyle = '#ff6b6b';
		ctx.shadowColor = 'rgba(255,107,107,0.6)';
		ctx.shadowBlur = 8;
		ctx.beginPath();
		ctx.moveTo(p.x, p.y);
	};
	const moveDraw = (ev) => {
		if (!drawing) return;
		ev.preventDefault();
		const p = getPoint(ev);
		inpaintPath.push(p);
		ctx.lineTo(p.x, p.y);
		ctx.stroke();
	};
	const endDraw = () => {
		if (!drawing) return;
		drawing = false;
		overlay.removeEventListener('mousedown', startDraw);
		overlay.removeEventListener('mousemove', moveDraw);
		document.removeEventListener('mouseup', endDraw);
		overlay.removeEventListener('touchstart', startDraw);
		overlay.removeEventListener('touchmove', moveDraw);
		document.removeEventListener('touchend', endDraw);
		ctx.shadowBlur = 0;
		ctx.closePath();
		inpaintMaskDataURL = createInpaintMaskFromPath(inpaintPath, brushPx);
		inpaintDrawing = false;
		overlay.style.pointerEvents = 'none';
		overlay.style.cursor = 'default';
	};
	overlay.addEventListener('mousedown', startDraw);
	overlay.addEventListener('mousemove', moveDraw);
	document.addEventListener('mouseup', endDraw);
	overlay.addEventListener('touchstart', startDraw, { passive: false });
	overlay.addEventListener('touchmove', moveDraw, { passive: false });
	document.addEventListener('touchend', endDraw);
}

function createInpaintMaskFromPath(path, brushPx) {
	// Çizilen yoldan inpaint maskesi oluştur
	if (!path.length || !imgEdited || imgEdited.naturalWidth === 0) return null;
	const maskCanvas = document.createElement('canvas');
	maskCanvas.width = imgEdited.naturalWidth;
	maskCanvas.height = imgEdited.naturalHeight;
	const mctx = maskCanvas.getContext('2d');
	mctx.fillStyle = 'black';
	mctx.fillRect(0, 0, maskCanvas.width, maskCanvas.height);
	const sx = imgEdited.naturalWidth / overlay.width;
	const sy = imgEdited.naturalHeight / overlay.height;
	mctx.lineWidth = brushPx * ((imgEdited.naturalWidth / overlay.width + imgEdited.naturalHeight / overlay.height) / 2);
	mctx.lineCap = 'round';
	mctx.lineJoin = 'round';
	mctx.strokeStyle = 'white';
	mctx.beginPath();
	path.forEach((pt, idx) => {
		const x = pt.x * sx;
		const y = pt.y * sy;
		if (idx === 0) mctx.moveTo(x, y);
		else mctx.lineTo(x, y);
	});
	mctx.stroke();
	return maskCanvas.toDataURL('image/png');
}

function showInpaintBrushInstruction() {
	const panel = imgEdited.closest('.panel');
	if (!panel) return;
	const hint = document.createElement('div');
	hint.className = 'crop-instruction-hint inpaint-hint';
	hint.textContent = 'Kalemle onarılacak alanı boyayın';
	panel.appendChild(hint);
	setTimeout(() => hint.classList.add('show'), 50);
	setTimeout(() => {
		hint.classList.remove('show');
		setTimeout(() => hint.remove(), 300);
	}, 2500);
}


// Freehand mask drawing for free_mask operation
$('#btnStartFreeMask').addEventListener('click', () => {
	if (!editedDataUrl) { alert('Önce bir görsel yükleyin (Please load an image first)'); return; }
	if (!imgEdited.complete || imgEdited.naturalWidth === 0) {
		alert('Görsel henüz yüklenmedi (Image not loaded yet)');
		return;
	}
	
	// Show instruction first
	showFreeMaskInstruction();
	
	positionOverlay();
	const ctx = overlay.getContext('2d');
	clearOverlay();
	overlay.style.display = 'block';
	overlay.style.pointerEvents = 'auto';
	overlay.style.cursor = 'crosshair';
	// Dim entire area initially to highlight upcoming selection
	ctx.save();
	ctx.fillStyle = 'rgba(10, 10, 15, 0.6)';
	ctx.fillRect(0, 0, overlay.width, overlay.height);
	ctx.restore();
	freeMaskDrawing = true;
	freeMaskPath = [];

	let drawing = false;

	const startDraw = (ev) => {
		ev.preventDefault();
		const touch = ev.touches ? ev.touches[0] : ev;
		const rect = overlay.getBoundingClientRect();
		const x = touch.clientX - rect.left;
		const y = touch.clientY - rect.top;
		drawing = true;
		freeMaskPath = [{ x, y }];
		
		// Initial draw - just show the starting point
		ctx.clearRect(0, 0, overlay.width, overlay.height);
		ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
		ctx.fillRect(0, 0, overlay.width, overlay.height);
		
		// Draw starting point
		ctx.save();
		ctx.fillStyle = '#ff8c5f';
		ctx.shadowColor = 'rgba(255, 140, 95, 0.8)';
		ctx.shadowBlur = 12;
		ctx.beginPath();
		ctx.arc(x, y, 5, 0, Math.PI * 2);
		ctx.fill();
		ctx.restore();
	};

	const moveDraw = (ev) => {
		if (!drawing) return;
		ev.preventDefault();
		const touch = ev.touches ? ev.touches[0] : ev;
		const rect = overlay.getBoundingClientRect();
		const x = touch.clientX - rect.left;
		const y = touch.clientY - rect.top;
		freeMaskPath.push({ x, y });
		
		// Clear canvas completely
		ctx.clearRect(0, 0, overlay.width, overlay.height);
		ctx.globalCompositeOperation = 'source-over';
		
		// Step 1: Draw the border line FIRST (so it won't be cut)
		ctx.strokeStyle = '#ff8c5f';
		ctx.lineWidth = 4;
		ctx.setLineDash([12, 6]);
		ctx.lineJoin = 'round';
		ctx.lineCap = 'round';
		ctx.shadowColor = 'rgba(255, 140, 95, 0.9)';
		ctx.shadowBlur = 15;
		ctx.beginPath();
		freeMaskPath.forEach((p, idx) => {
			if (idx === 0) ctx.moveTo(p.x, p.y); 
			else ctx.lineTo(p.x, p.y);
		});
		ctx.stroke();
		ctx.shadowColor = 'transparent';
		ctx.shadowBlur = 0;
		
		// Step 2: Draw dark overlay over entire canvas
		ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
		ctx.fillRect(0, 0, overlay.width, overlay.height);
		
		// Step 3: Cut out the drawn path area (make it transparent/bright)
		// Use a thicker line for the cut to create a buffer around the path
		if (freeMaskPath.length > 1) {
			ctx.globalCompositeOperation = 'destination-out';
			
			// Cut with a thick stroke to create clear area
			ctx.lineWidth = 40;
			ctx.lineJoin = 'round';
			ctx.lineCap = 'round';
			ctx.beginPath();
			freeMaskPath.forEach((p, idx) => {
				if (idx === 0) ctx.moveTo(p.x, p.y); 
				else ctx.lineTo(p.x, p.y);
			});
			ctx.stroke();
		}
		
		// Step 4: Draw the border line AGAIN on top
		ctx.globalCompositeOperation = 'source-over';
		ctx.strokeStyle = '#ff8c5f';
		ctx.lineWidth = 4;
		ctx.setLineDash([12, 6]);
		ctx.lineJoin = 'round';
		ctx.lineCap = 'round';
		ctx.shadowColor = 'rgba(255, 140, 95, 0.9)';
		ctx.shadowBlur = 15;
		ctx.beginPath();
		freeMaskPath.forEach((p, idx) => {
			if (idx === 0) ctx.moveTo(p.x, p.y); 
			else ctx.lineTo(p.x, p.y);
		});
		ctx.stroke();
		ctx.shadowColor = 'transparent';
		ctx.shadowBlur = 0;
	};

	const endDraw = () => {
		if (!drawing) return;
		drawing = false;
		overlay.removeEventListener('mousedown', startDraw);
		overlay.removeEventListener('mousemove', moveDraw);
		overlay.removeEventListener('mouseup', endDraw);
		overlay.removeEventListener('touchstart', startDraw);
		overlay.removeEventListener('touchmove', moveDraw);
		overlay.removeEventListener('touchend', endDraw);
		
		// Close the path and redraw final state
		if (freeMaskPath.length > 2) {
			ctx.clearRect(0, 0, overlay.width, overlay.height);
			ctx.globalCompositeOperation = 'source-over';
			
			// Step 1: Draw dark overlay
			ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
			ctx.fillRect(0, 0, overlay.width, overlay.height);
			
			// Step 2: Cut out selected area with thick stroke
			ctx.globalCompositeOperation = 'destination-out';
			ctx.lineWidth = 40;
			ctx.lineJoin = 'round';
			ctx.lineCap = 'round';
			ctx.beginPath();
			freeMaskPath.forEach((p, idx) => {
				if (idx === 0) ctx.moveTo(p.x, p.y); 
				else ctx.lineTo(p.x, p.y);
			});
			ctx.closePath();
			ctx.stroke();
			
			// Also fill the closed path
			ctx.fill();
			
			// Step 3: Draw final border (solid, brighter) on top
			ctx.globalCompositeOperation = 'source-over';
			ctx.strokeStyle = '#ff8c5f';
			ctx.lineWidth = 4;
			ctx.setLineDash([]);
			ctx.lineJoin = 'round';
			ctx.lineCap = 'round';
			ctx.shadowColor = 'rgba(255, 140, 95, 1)';
			ctx.shadowBlur = 18;
			ctx.beginPath();
			freeMaskPath.forEach((p, idx) => {
				if (idx === 0) ctx.moveTo(p.x, p.y); 
				else ctx.lineTo(p.x, p.y);
			});
			ctx.closePath();
			ctx.stroke();
			
			// Reset
			ctx.shadowColor = 'transparent';
			ctx.shadowBlur = 0;
			
			createFreeMaskFromPath();
		}
		
		overlay.style.pointerEvents = 'none';
		overlay.style.cursor = 'default';
		freeMaskDrawing = false;
		
		// Show hint but KEEP overlay visible
		showSelectionHint();
		// DON'T clear overlay - keep it visible until user applies or clears
	};

	overlay.addEventListener('mousedown', startDraw);
	overlay.addEventListener('mousemove', moveDraw);
	overlay.addEventListener('mouseup', endDraw);
	overlay.addEventListener('touchstart', startDraw);
	overlay.addEventListener('touchmove', moveDraw);
	overlay.addEventListener('touchend', endDraw);
});

$('#btnClearFreeMask').addEventListener('click', () => {
	// Clear overlay with fade effect
	overlay.style.transition = 'opacity 0.3s ease';
	overlay.style.opacity = '0';
	setTimeout(() => {
		clearOverlay();
		overlay.style.opacity = '1';
		overlay.style.transition = '';
	}, 300);
	currentMaskDataURL = null;
	freeMaskPath = [];
});

// ============================================
// SERBEST MASKE FONKSİYONLARI (Free mask functions)
// ============================================

function createFreeMaskFromPath() {
	// Çizilen yoldan serbest maske oluştur
	if (!freeMaskPath.length || !imgEdited.naturalWidth || !imgEdited.naturalHeight) return;
	// Create mask in image natural resolution
	const imgRect = imgEdited.getBoundingClientRect();
	const maskCanvasLocal = document.createElement('canvas');
	maskCanvasLocal.width = imgEdited.naturalWidth;
	maskCanvasLocal.height = imgEdited.naturalHeight;
	const mctx = maskCanvasLocal.getContext('2d');
	mctx.fillStyle = 'black';
	mctx.fillRect(0, 0, maskCanvasLocal.width, maskCanvasLocal.height);
	// Map overlay path points to image coords
	const sx = imgEdited.naturalWidth / overlay.width;
	const sy = imgEdited.naturalHeight / overlay.height;
	mctx.fillStyle = 'white';
	mctx.beginPath();
	freeMaskPath.forEach((p, idx) => {
		const x = p.x * sx;
		const y = p.y * sy;
		if (idx === 0) mctx.moveTo(x, y); else mctx.lineTo(x, y);
	});
	mctx.closePath();
	mctx.fill();
	currentMaskDataURL = maskCanvasLocal.toDataURL('image/png');
}



function showSelectionHint() {
	// Create a subtle ripple and tooltip at the center of the edited image panel
	const panel = imgEdited.closest('.panel');
	if (!panel) return;
	const panelRect = panel.getBoundingClientRect();
	const centerX = panelRect.width / 2;
	const centerY = panelRect.height / 2;

	// Ripple element
	const ripple = document.createElement('div');
	ripple.style.position = 'absolute';
	ripple.style.left = `${centerX - 12}px`;
	ripple.style.top = `${centerY - 12}px`;
	ripple.style.width = '24px';
	ripple.style.height = '24px';
	ripple.style.borderRadius = '50%';
	ripple.style.border = '2px solid rgba(255, 140, 95, 0.9)';
	ripple.style.pointerEvents = 'none';
	ripple.style.opacity = '0.9';
	ripple.style.transform = 'scale(0.7)';
	ripple.style.transition = 'transform 0.4s ease-out, opacity 0.4s ease-out';
	panel.appendChild(ripple);
	// Trigger animation
	requestAnimationFrame(() => {
		ripple.style.transform = 'scale(1.6)';
		ripple.style.opacity = '0';
	});

	// Tooltip element
	const tooltip = document.createElement('div');
	tooltip.textContent = ("ontouchstart" in window)
		? 'Seçim hazır. Uygula butonuna dokunun.'
		: 'Seçim hazır. Uygula butonuna tıklayın.';
	tooltip.style.position = 'absolute';
	tooltip.style.left = `${centerX - 120}px`;
	tooltip.style.top = `${centerY + 20}px`;
	tooltip.style.minWidth = '180px';
	tooltip.style.maxWidth = '240px';
	tooltip.style.padding = '6px 10px';
	tooltip.style.borderRadius = '8px';
	tooltip.style.fontSize = '12px';
	tooltip.style.background = 'rgba(15, 17, 25, 0.9)';
	tooltip.style.color = '#f5f5f7';
	tooltip.style.border = '1px solid rgba(255, 140, 95, 0.6)';
	tooltip.style.textAlign = 'center';
	tooltip.style.pointerEvents = 'none';
	tooltip.style.opacity = '0';
	tooltip.style.transition = 'opacity 0.25s ease-out';
	panel.appendChild(tooltip);
	requestAnimationFrame(() => {
		tooltip.style.opacity = '1';
	});

	setTimeout(() => {
		tooltip.style.opacity = '0';
	}, 800);
	setTimeout(() => {
		tooltip.remove();
		ripple.remove();
	}, 1200);
}

// ============================================
// PERSPEKTİF FONKSİYONLARI (Perspective functions)
// ============================================

function startPerspectiveSelection() {
	// Perspektif düzeltme için 4 nokta seçimini başlat
	if (!editedDataUrl || !imgEdited.complete || imgEdited.naturalWidth === 0) {
		alert('Önce bir görsel yükleyin (Please load an image first)');
		return;
	}
	resetPerspectiveSelection();
	perspectiveStatus.textContent = 'Sol üstten başlayarak saat yönünde 4 köşe seçin';
	positionOverlay();
	overlay.style.display = 'block';
	clearOverlay();
	overlay.style.pointerEvents = 'auto';
	overlay.style.cursor = 'crosshair';
	perspectiveSelecting = true;
	perspectivePointerHandler = (ev) => {
		ev.preventDefault();
		ev.stopPropagation();
		const pt = eventToImagePoint(ev);
		perspectivePoints.push({ x: pt.x, y: pt.y });
		updatePerspectivePointsUI();
		drawPerspectiveMarkers();
		if (perspectivePoints.length >= 4) {
			helpStopPerspectiveSelection();
			perspectiveStatus.textContent = 'Hazır. Uygula ya da sıfırla.';
			showPerspectiveInstruction();
		} else {
			const remaining = 4 - perspectivePoints.length;
			perspectiveStatus.textContent = `${remaining} nokta kaldı`;
		}
	};
	overlay.addEventListener('click', perspectivePointerHandler);
}

function helpStopPerspectiveSelection() {
	if (perspectivePointerHandler) {
		overlay.removeEventListener('click', perspectivePointerHandler);
		perspectivePointerHandler = null;
	}
	overlay.style.pointerEvents = 'none';
	overlay.style.cursor = 'default';
	perspectiveSelecting = false;
}

function resetPerspectiveSelection() {
	// Perspektif seçimini sıfırla
	perspectivePoints = [];
	btnApplyPerspective.disabled = true;
	perspectiveStatus.textContent = 'Alan seçmek için başla';
	perspectivePointsEl.innerHTML = '';
	clearOverlay();
	helpStopPerspectiveSelection();
}

function updatePerspectivePointsUI() {
	// Seçilen noktaları UI'da göster
	perspectivePointsEl.innerHTML = '';
	perspectivePoints.forEach((pt, i) => {
		const row = document.createElement('div');
		row.className = 'perspective-point';
		row.innerHTML = `<span class="perspective-point-label">${perspectivePointLabels[i]}</span>${pt.x}, ${pt.y}`;
		perspectivePointsEl.appendChild(row);
	});
	btnApplyPerspective.disabled = perspectivePoints.length !== 4;
	if (perspectivePoints.length < 4) {
		const remaining = 4 - perspectivePoints.length;
		perspectiveStatus.textContent = `${remaining} nokta kaldı`;
	} else {
		perspectiveStatus.textContent = 'Hazır. Uygula ya da yeniden çiz';
	}
}

function drawPerspectiveMarkers() {
	// Perspektif noktalarını overlay'de çiz
	const ctx = overlay.getContext('2d');
	ctx.clearRect(0, 0, overlay.width, overlay.height);
	perspectivePoints.forEach((pt, i) => {
		const p = imageToOverlayPoint(pt);
		ctx.fillStyle = '#21c7a8';
		ctx.beginPath();
		ctx.arc(p.x, p.y, 6, 0, Math.PI * 2);
		ctx.fill();
		ctx.font = 'bold 12px system-ui';
		ctx.fillStyle = '#ffffff';
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		ctx.fillText(`${i + 1}`, p.x, p.y);
	});
}

function updatePerspectivePointsFromRect() {
	if (!perspectiveRect || perspectiveRect.style.display === 'none') return;
	const rect = perspectiveRect.getBoundingClientRect();
	const imgRect = imgEdited.getBoundingClientRect();
	const left = Math.max(0, rect.left - imgRect.left);
	const top = Math.max(0, rect.top - imgRect.top);
	const width = Math.min(rect.width, imgRect.width - left);
	const height = Math.min(rect.height, imgRect.height - top);
	const sx = imgEdited.naturalWidth / imgRect.width;
	const sy = imgEdited.naturalHeight / imgRect.height;
	perspectivePoints = [
		{ x: Math.round(left * sx), y: Math.round(top * sy) },
		{ x: Math.round((left + width) * sx), y: Math.round(top * sy) },
		{ x: Math.round((left + width) * sx), y: Math.round((top + height) * sy) },
		{ x: Math.round(left * sx), y: Math.round((top + height) * sy) }
	];
	updatePerspectivePointsUI();
	drawPerspectiveMarkers();
}

function showPerspectiveInstruction() {
	const panel = imgEdited.closest('.panel');
	if (!panel) return;
	const hint = document.createElement('div');
	hint.className = 'crop-instruction-hint perspective-hint';
	hint.textContent = 'Seçilen kare alana göre perspektif uygulandı.';
	panel.appendChild(hint);
	setTimeout(() => hint.classList.add('show'), 50);
	setTimeout(() => {
		hint.classList.remove('show');
		setTimeout(() => hint.remove(), 300);
	}, 3200);
}



function showFreeMaskInstruction() {
	const panel = imgEdited.closest('.panel');
	if (!panel) return;
	
	const isMobile = window.innerWidth <= 768;
	const message = isMobile 
		? 'Parmağınızla alanı çizin ✏️📱' 
		: 'Fare ile alanı çizin ✏️🖱️';
	
	const hint = document.createElement('div');
	hint.className = 'crop-instruction-hint freemask-hint';
	hint.textContent = message;
	panel.appendChild(hint);
	
	setTimeout(() => hint.classList.add('show'), 50);
	setTimeout(() => {
		hint.classList.remove('show');
		setTimeout(() => hint.remove(), 300);
	}, 3500);
}

function showFreeMaskConfirmation(onConfirm) {
	const panel = imgEdited.closest('.panel');
	if (!panel) {
		onConfirm();
		return;
	}
	
	const modal = document.createElement('div');
	modal.className = 'crop-confirm-modal';
	modal.innerHTML = `
		<div class="crop-confirm-content freemask-confirm">
			<div class="crop-confirm-icon">✂️</div>
			<p>Çizdiğiniz alanı kırpmak istiyor musunuz?</p>
			<p class="crop-confirm-subtitle">Crop the drawn area?</p>
			<div class="crop-confirm-buttons">
				<button class="crop-confirm-yes">Evet / Yes</button>
				<button class="crop-confirm-no">Hayır / No</button>
			</div>
		</div>
	`;
	
	panel.appendChild(modal);
	setTimeout(() => modal.classList.add('show'), 50);
	
	modal.querySelector('.crop-confirm-yes').onclick = () => {
		modal.classList.remove('show');
		setTimeout(() => {
			modal.remove();
			// Clear overlay with fade before applying
			overlay.style.transition = 'opacity 0.3s ease';
			overlay.style.opacity = '0';
			setTimeout(() => {
				clearOverlay();
				overlay.style.opacity = '1';
				overlay.style.transition = '';
				onConfirm();
			}, 300);
		}, 300);
	};
	
	modal.querySelector('.crop-confirm-no').onclick = () => {
		modal.classList.remove('show');
		setTimeout(() => {
			modal.remove();
			// Clear the mask and overlay
			currentMaskDataURL = null;
			freeMaskPath = [];
			overlay.style.transition = 'opacity 0.3s ease';
			overlay.style.opacity = '0';
			setTimeout(() => {
				clearOverlay();
				overlay.style.opacity = '1';
				overlay.style.transition = '';
			}, 300);
		}, 300);
	};
}




// Mobile drawer/sidebar toggle functionality
const btnToggleTools = document.getElementById('btnToggleTools');
const btnCloseTools = document.getElementById('btnCloseTools');
const drawerBackdrop = document.getElementById('drawerBackdrop');
const bodyEl = document.body;

// ============================================
// MOBİL DRAWER FONKSİYONLARI (Mobile drawer functions)
// ============================================

function openToolsDrawer() {
	// Araç çekmecesini aç (mobil)
	bodyEl.classList.add('tools-open');
	// Prevent body scroll when drawer is open on mobile
	if (window.innerWidth <= 1024) {
		bodyEl.style.overflow = 'hidden';
	}
}

function closeToolsDrawer() {
	// Araç çekmecesini kapat (mobil)
	bodyEl.classList.remove('tools-open');
	bodyEl.style.overflow = '';
}

if (btnToggleTools) {
	btnToggleTools.addEventListener('click', (e) => {
		e.preventDefault();
		e.stopPropagation();
		openToolsDrawer();
	});
}

if (btnCloseTools) {
	btnCloseTools.addEventListener('click', (e) => {
		e.preventDefault();
		e.stopPropagation();
		closeToolsDrawer();
	});
}

if (drawerBackdrop) {
	drawerBackdrop.addEventListener('click', (e) => {
		e.preventDefault();
		e.stopPropagation();
		closeToolsDrawer();
	});
}

// Close drawer on ESC key
document.addEventListener('keydown', (e) => {
	if (e.key === 'Escape' && bodyEl.classList.contains('tools-open')) {
		closeToolsDrawer();
	}
});

// Handle window resize - close drawer if resizing to desktop
let resizeTimer;
window.addEventListener('resize', () => {
	clearTimeout(resizeTimer);
	resizeTimer = setTimeout(() => {
		if (window.innerWidth > 1024 && bodyEl.classList.contains('tools-open')) {
			closeToolsDrawer();
		}
	}, 250);
});

// Tool collapse/expand functionality for mobile
document.querySelectorAll('.tool-header').forEach(header => {
	const collapseBtn = header.querySelector('.tool-collapse');
	if (collapseBtn) {
		header.addEventListener('click', (e) => {
			// Only work on mobile/tablet
			if (window.innerWidth <= 1024) {
				e.preventDefault();
				e.stopPropagation();
				const tool = header.closest('.tool');
				if (tool) {
					tool.classList.toggle('collapsed');
					
					// Smooth scroll to tool if expanding
					if (!tool.classList.contains('collapsed')) {
						setTimeout(() => {
							tool.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
						}, 100);
					}
				}
			}
		});
	}
});

// ============================================
// BAŞLATMA (Initialization)
// ============================================

function initializeMobileTools() {
	// Mobilde araçları daraltılmış başlat
	if (window.innerWidth <= 1024) {
		document.querySelectorAll('.tool').forEach(tool => {
			// Collapse all except the first one (Translate)
			const isFirstTool = tool === document.querySelector('.tool');
			if (!isFirstTool) {
				tool.classList.add('collapsed');
			}
		});
	}
}

// Run on page load
initializeMobileTools();

// Re-initialize on window resize
let toolResizeTimer;
window.addEventListener('resize', () => {
	clearTimeout(toolResizeTimer);
	toolResizeTimer = setTimeout(() => {
		if (window.innerWidth > 1024) {
			// Remove all collapsed classes on desktop
			document.querySelectorAll('.tool.collapsed').forEach(tool => {
				tool.classList.remove('collapsed');
			});
		} else {
			// Re-collapse on mobile if needed
			initializeMobileTools();
		}
	}, 250);
});

console.log('Mobile drawer functionality initialized');
