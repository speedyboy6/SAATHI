(() => {
  'use strict';

  const FRAME_SIZE = 1024;
  // Exact center and clip radius of the circular cutout in the 1024x1024 frame artwork
  const CUTOUT_CX = 506;
  const CUTOUT_CY = 434;
  const CUTOUT_CLIP_R = 288;

  const MIN_ZOOM = 1;
  const MAX_ZOOM = 4;
  const EXPORT_FILENAME = 'camporee-2026-frame.png';
  const SHARE_TITLE = '24th State Camporee 2026';
  const SHARE_CAPTION = 'Together for a Greener Tomorrow! #StateCamporee2026 #Saathi';

  // DOM Elements
  const previewStage = document.getElementById('previewStage');
  const previewCanvas = document.getElementById('previewCanvas');
  const previewCtx = previewCanvas.getContext('2d');
  const photoInput = document.getElementById('photoInput');
  const uploadBtn = document.getElementById('uploadBtn');
  const uploadBtnLabel = document.getElementById('uploadBtnLabel');
  const emptyStateTrigger = document.getElementById('emptyStateTrigger');
  const loadingOverlay = document.getElementById('loadingOverlay');
  const gestureHint = document.getElementById('gestureHint');

  const zoomOutBtn = document.getElementById('zoomOutBtn');
  const zoomInBtn = document.getElementById('zoomInBtn');
  const zoomSlider = document.getElementById('zoomSlider');
  const zoomValue = document.getElementById('zoomValue');
  const resetBtn = document.getElementById('resetBtn');
  const downloadBtn = document.getElementById('downloadBtn');
  const shareBtn = document.getElementById('shareBtn');

  const shareModal = document.getElementById('shareModal');
  const closeModalBtn = document.getElementById('closeModalBtn');
  const copyCaptionBtn = document.getElementById('copyCaptionBtn');
  const copyCaptionLabel = document.getElementById('copyCaptionLabel');
  const toastEl = document.getElementById('toast');

  // Offscreen canvases
  const frameOverlayCanvas = document.createElement('canvas');
  frameOverlayCanvas.width = FRAME_SIZE;
  frameOverlayCanvas.height = FRAME_SIZE;
  const frameOverlayCtx = frameOverlayCanvas.getContext('2d', { willReadFrequently: true });

  const exportCanvas = document.createElement('canvas');
  exportCanvas.width = FRAME_SIZE;
  exportCanvas.height = FRAME_SIZE;
  const exportCtx = exportCanvas.getContext('2d');

  const state = {
    frameReady: false,
    userImage: null,
    userImageUrl: null,
    baseScale: 1,
    zoom: 1,
    offsetX: 0,
    offsetY: 0,
    dragDepth: 0,
  };

  // Active pointer tracking for mouse drag, single-finger pan, and two-finger pinch
  const activePointers = new Map();
  let lastPinchDist = null;
  let lastPinchMid = null;
  let toastTimer = null;
  let renderQueued = false;

  function clamp(val, min, max) {
    return Math.min(max, Math.max(min, val));
  }

  function showToast(message, duration = 3000) {
    toastEl.textContent = message;
    toastEl.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
    }, duration);
  }

  function loadImageElement(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Failed to load image'));
      img.src = src;
    });
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.onload = resolve;
      script.onerror = () => reject(new Error(`Failed to load script: ${src}`));
      document.head.appendChild(script);
    });
  }

  /**
   * Builds a transparent circular cutout inside the unmodified frame artwork
   * while preserving the inner "24TH STATE CAMPOREE 2026" arc lettering and wreath edges.
   */
  function prepareFrameOverlay(frameImg) {
    frameOverlayCtx.clearRect(0, 0, FRAME_SIZE, FRAME_SIZE);
    frameOverlayCtx.drawImage(frameImg, 0, 0, FRAME_SIZE, FRAME_SIZE);

    const imgData = frameOverlayCtx.getImageData(0, 0, FRAME_SIZE, FRAME_SIZE);
    const data = imgData.data;
    const totalPixels = FRAME_SIZE * FRAME_SIZE;

    const cutoutMask = new Uint8Array(totalPixels);
    const queue = new Int32Array(totalPixels);
    let head = 0;
    let tail = 0;

    const startIdx = CUTOUT_CY * FRAME_SIZE + CUTOUT_CX;
    // If the frame artwork already has a transparent circular cutout (e.g. RGBA PNG),
    // preserve its native anti-aliased alpha channel untouched.
    if (data[startIdx * 4 + 3] < 128) {
      return;
    }

    cutoutMask[startIdx] = 1;
    queue[tail++] = startIdx;

    // 1. Flood-fill connected pure/near-black pixels from the circle center
    const FLOOD_THRESHOLD = 32;
    while (head < tail) {
      const p = queue[head++];
      const x = p % FRAME_SIZE;
      const y = (p / FRAME_SIZE) | 0;

      if (x + 1 < FRAME_SIZE) {
        const np = p + 1;
        if (!cutoutMask[np]) {
          const i = np * 4;
          if (Math.max(data[i], data[i + 1], data[i + 2]) < FLOOD_THRESHOLD) {
            cutoutMask[np] = 1;
            queue[tail++] = np;
          }
        }
      }
      if (x - 1 >= 0) {
        const np = p - 1;
        if (!cutoutMask[np]) {
          const i = np * 4;
          if (Math.max(data[i], data[i + 1], data[i + 2]) < FLOOD_THRESHOLD) {
            cutoutMask[np] = 1;
            queue[tail++] = np;
          }
        }
      }
      if (y + 1 < FRAME_SIZE) {
        const np = p + FRAME_SIZE;
        if (!cutoutMask[np]) {
          const i = np * 4;
          if (Math.max(data[i], data[i + 1], data[i + 2]) < FLOOD_THRESHOLD) {
            cutoutMask[np] = 1;
            queue[tail++] = np;
          }
        }
      }
      if (y - 1 >= 0) {
        const np = p - FRAME_SIZE;
        if (!cutoutMask[np]) {
          const i = np * 4;
          if (Math.max(data[i], data[i + 1], data[i + 2]) < FLOOD_THRESHOLD) {
            cutoutMask[np] = 1;
            queue[tail++] = np;
          }
        }
      }
    }

    // 2. Also punch out enclosed black letter counters (e.g. '4', 'A', 'O', 'P', 'R', '0', '6')
    // inside the "24TH STATE CAMPOREE 2026" upper-right arc
    const visitedIsland = new Uint8Array(totalPixels);
    const islandQueue = new Int32Array(2048);
    const maxArcRSq = 274 * 274;

    for (let y = 170; y <= 425; y++) {
      for (let x = 380; x <= 775; x++) {
        const p = y * FRAME_SIZE + x;
        if (cutoutMask[p] || visitedIsland[p]) continue;
        const dx = x - CUTOUT_CX;
        const dy = y - CUTOUT_CY;
        if (dx * dx + dy * dy >= maxArcRSq) continue;

        const idx4 = p * 4;
        if (Math.max(data[idx4], data[idx4 + 1], data[idx4 + 2]) >= 28) continue;

        // Collect small isolated dark pocket
        let iHead = 0;
        let iTail = 0;
        visitedIsland[p] = 1;
        islandQueue[iTail++] = p;
        let validCounter = true;

        while (iHead < iTail) {
          const cp = islandQueue[iHead++];
          const cx = cp % FRAME_SIZE;
          const cy = (cp / FRAME_SIZE) | 0;
          const neighbors = [cp + 1, cp - 1, cp + FRAME_SIZE, cp - FRAME_SIZE];
          for (let n = 0; n < 4; n++) {
            const np = neighbors[n];
            if (np < 0 || np >= totalPixels) continue;
            const nx = np % FRAME_SIZE;
            const ny = (np / FRAME_SIZE) | 0;
            if (Math.abs(nx - cx) + Math.abs(ny - cy) !== 1) continue;
            if (cutoutMask[np] || visitedIsland[np]) continue;
            const ni = np * 4;
            if (Math.max(data[ni], data[ni + 1], data[ni + 2]) < 28) {
              const ndx = nx - CUTOUT_CX;
              const ndy = ny - CUTOUT_CY;
              if (ndx * ndx + ndy * ndy >= maxArcRSq || iTail >= 350) {
                validCounter = false;
                break;
              }
              visitedIsland[np] = 1;
              islandQueue[iTail++] = np;
            }
          }
          if (!validCounter) break;
        }

        if (validCounter) {
          for (let k = 0; k < iTail; k++) {
            cutoutMask[islandQueue[k]] = 1;
          }
        }
      }
    }

    // 3. Identify 2px perimeter ring around cutoutMask for clean anti-aliased blending
    const edgeDist = new Uint8Array(totalPixels);
    for (let y = 155; y <= 715; y++) {
      for (let x = 215; x <= 795; x++) {
        const p = y * FRAME_SIZE + x;
        if (cutoutMask[p]) continue;
        if (
          cutoutMask[p - 1] ||
          cutoutMask[p + 1] ||
          cutoutMask[p - FRAME_SIZE] ||
          cutoutMask[p + FRAME_SIZE]
        ) {
          edgeDist[p] = 1;
        }
      }
    }
    for (let y = 155; y <= 715; y++) {
      for (let x = 215; x <= 795; x++) {
        const p = y * FRAME_SIZE + x;
        if (cutoutMask[p] || edgeDist[p]) continue;
        if (
          edgeDist[p - 1] === 1 ||
          edgeDist[p + 1] === 1 ||
          edgeDist[p - FRAME_SIZE] === 1 ||
          edgeDist[p + FRAME_SIZE] === 1
        ) {
          edgeDist[p] = 2;
        }
      }
    }

    // 4. Apply transparency to cutout and smooth anti-aliased edge pixels
    for (let p = 0; p < totalPixels; p++) {
      const i = p * 4;
      if (cutoutMask[p]) {
        data[i + 3] = 0;
      } else if (edgeDist[p] > 0) {
        const maxC = Math.max(data[i], data[i + 1], data[i + 2]);
        if (maxC < 84) {
          const alphaNorm = clamp((maxC - 20) / (84 - 20), 0, 1);
          // Un-premultiply dark edge against black to eliminate dark halo over bright photos
          const inv = Math.max(alphaNorm, 0.22);
          data[i] = Math.min(255, Math.round(data[i] / inv));
          data[i + 1] = Math.min(255, Math.round(data[i + 1] / inv));
          data[i + 2] = Math.min(255, Math.round(data[i + 2] / inv));
          data[i + 3] = Math.round(alphaNorm * 255);
        }
      }
    }

    frameOverlayCtx.putImageData(imgData, 0, 0);
  }

  async function initFrameAsset() {
    try {
      let frameSource = 'assets/frame.png';
      if (window.location.protocol === 'file:') {
        await loadScript('assets/frame-inline.js');
        if (window.__CAMPOREE_FRAME_DATA_URL__) {
          frameSource = window.__CAMPOREE_FRAME_DATA_URL__;
        }
      }
      const img = await loadImageElement(frameSource);
      prepareFrameOverlay(img);
      state.frameReady = true;
      loadingOverlay.hidden = true;
      requestRender();
    } catch (err) {
      console.error(err);
      loadingOverlay.querySelector('span:last-child').textContent = 'Unable to load frame image.';
      showToast('Could not load the frame artwork. Please reload.', 4500);
    }
  }

  function getEffectiveScale() {
    return state.baseScale * state.zoom;
  }

  function clampOffsets() {
    if (!state.userImage) return;
    const scale = getEffectiveScale();
    const halfW = (state.userImage.naturalWidth * scale) / 2;
    const halfH = (state.userImage.naturalHeight * scale) / 2;
    const limitX = Math.max(40, halfW - 70);
    const limitY = Math.max(40, halfH - 70);
    state.offsetX = clamp(state.offsetX, -limitX, limitX);
    state.offsetY = clamp(state.offsetY, -limitY, limitY);
  }

  function renderComposite(ctx) {
    ctx.clearRect(0, 0, FRAME_SIZE, FRAME_SIZE);
    ctx.fillStyle = '#f7f2e4';
    ctx.fillRect(0, 0, FRAME_SIZE, FRAME_SIZE);

    // Draw user photo clipped cleanly behind the circular opening
    ctx.save();
    ctx.beginPath();
    ctx.arc(CUTOUT_CX, CUTOUT_CY, CUTOUT_CLIP_R, 0, Math.PI * 2);
    ctx.clip();

    ctx.fillStyle = '#0c231c';
    ctx.fillRect(
      CUTOUT_CX - CUTOUT_CLIP_R,
      CUTOUT_CY - CUTOUT_CLIP_R,
      CUTOUT_CLIP_R * 2,
      CUTOUT_CLIP_R * 2
    );

    if (state.userImage) {
      const scale = getEffectiveScale();
      const drawW = state.userImage.naturalWidth * scale;
      const drawH = state.userImage.naturalHeight * scale;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(
        state.userImage,
        CUTOUT_CX + state.offsetX - drawW / 2,
        CUTOUT_CY + state.offsetY - drawH / 2,
        drawW,
        drawH
      );
    }
    ctx.restore();

    // Draw unmodified frame artwork cleanly on top
    if (state.frameReady) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(frameOverlayCanvas, 0, 0, FRAME_SIZE, FRAME_SIZE);
    }
  }

  function requestRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => {
      renderQueued = false;
      renderComposite(previewCtx);
    });
  }

  function syncControlsUI() {
    const hasPhoto = Boolean(state.userImage);
    zoomSlider.disabled = !hasPhoto;
    zoomOutBtn.disabled = !hasPhoto;
    zoomInBtn.disabled = !hasPhoto;
    resetBtn.disabled = !hasPhoto;
    downloadBtn.disabled = !hasPhoto;
    shareBtn.disabled = !hasPhoto;

    emptyStateTrigger.hidden = hasPhoto;
    gestureHint.hidden = !hasPhoto;
    previewStage.classList.toggle('has-photo', hasPhoto);
    uploadBtnLabel.textContent = hasPhoto
      ? 'Change Photo · Drop or Click'
      : 'Drag & Drop or Click to Upload';

    zoomSlider.value = state.zoom.toFixed(2);
    zoomValue.textContent = `${Math.round(state.zoom * 100)}%`;
  }

  function resetTransform() {
    if (!state.userImage) return;
    const minSide = Math.min(state.userImage.naturalWidth, state.userImage.naturalHeight);
    state.baseScale = (CUTOUT_CLIP_R * 2 + 8) / minSide;
    state.zoom = 1;
    state.offsetX = 0;
    state.offsetY = 0;
    syncControlsUI();
    requestRender();
  }

  function setZoom(nextZoom, anchorX = 0, anchorY = 0) {
    if (!state.userImage) return;
    const prevZoom = state.zoom;
    const clampedZoom = clamp(nextZoom, MIN_ZOOM, MAX_ZOOM);
    if (clampedZoom === prevZoom) return;

    const ratio = clampedZoom / prevZoom;
    state.offsetX = anchorX - (anchorX - state.offsetX) * ratio;
    state.offsetY = anchorY - (anchorY - state.offsetY) * ratio;
    state.zoom = clampedZoom;
    clampOffsets();
    syncControlsUI();
    requestRender();
  }

  async function handleFileSelected(file) {
    if (!file) return;
    const validTypes = ['image/jpeg', 'image/png', 'image/webp'];
    const validExt = /\.(jpe?g|png|webp)$/i.test(file.name || '');
    if (!validTypes.includes(file.type) && !validExt) {
      showToast('Please select a JPG, PNG, or WEBP image.');
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await loadImageElement(objectUrl);
      if (state.userImageUrl) {
        URL.revokeObjectURL(state.userImageUrl);
      }
      state.userImage = img;
      state.userImageUrl = objectUrl;
      resetTransform();
      showToast('Photo placed in frame! Drag or pinch to adjust.');
    } catch {
      URL.revokeObjectURL(objectUrl);
      showToast('Could not read that image. Try another photo.');
    }
  }

  function clientToCanvasOffset(clientX, clientY) {
    const rect = previewCanvas.getBoundingClientRect();
    const canvasX = ((clientX - rect.left) / rect.width) * FRAME_SIZE;
    const canvasY = ((clientY - rect.top) / rect.height) * FRAME_SIZE;
    return {
      x: canvasX - CUTOUT_CX,
      y: canvasY - CUTOUT_CY,
    };
  }

  function getTwoPointerMetrics() {
    const pts = Array.from(activePointers.values());
    const dx = pts[1].x - pts[0].x;
    const dy = pts[1].y - pts[0].y;
    return {
      dist: Math.hypot(dx, dy),
      midX: (pts[0].x + pts[1].x) / 2,
      midY: (pts[0].y + pts[1].y) / 2,
    };
  }

  // Pointer & Touch Gestures (Pan + Two-finger Pinch-to-Zoom)
  previewStage.addEventListener('pointerdown', (e) => {
    if (!state.userImage) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    previewStage.setPointerCapture(e.pointerId);
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 1) {
      previewStage.classList.add('is-dragging');
      lastPinchDist = null;
      lastPinchMid = null;
    } else if (activePointers.size === 2) {
      const metrics = getTwoPointerMetrics();
      lastPinchDist = metrics.dist;
      lastPinchMid = { x: metrics.midX, y: metrics.midY };
    }
  });

  previewStage.addEventListener('pointermove', (e) => {
    if (!state.userImage || !activePointers.has(e.pointerId)) return;

    const prev = activePointers.get(e.pointerId);
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const rect = previewCanvas.getBoundingClientRect();
    const pxToCanvas = FRAME_SIZE / rect.width;

    if (activePointers.size === 1) {
      const dx = (e.clientX - prev.x) * pxToCanvas;
      const dy = (e.clientY - prev.y) * pxToCanvas;
      state.offsetX += dx;
      state.offsetY += dy;
      clampOffsets();
      requestRender();
    } else if (activePointers.size === 2) {
      const metrics = getTwoPointerMetrics();
      if (lastPinchDist && lastPinchMid && metrics.dist > 0) {
        const anchor = clientToCanvasOffset(metrics.midX, metrics.midY);
        const panDx = (metrics.midX - lastPinchMid.x) * pxToCanvas;
        const panDy = (metrics.midY - lastPinchMid.y) * pxToCanvas;

        state.offsetX += panDx;
        state.offsetY += panDy;
        setZoom(state.zoom * (metrics.dist / lastPinchDist), anchor.x, anchor.y);
      }
      lastPinchDist = metrics.dist;
      lastPinchMid = { x: metrics.midX, y: metrics.midY };
    }
  });

  function releasePointer(e) {
    activePointers.delete(e.pointerId);
    if (activePointers.size < 2) {
      lastPinchDist = null;
      lastPinchMid = null;
    }
    if (activePointers.size === 0) {
      previewStage.classList.remove('is-dragging');
    }
  }

  previewStage.addEventListener('pointerup', releasePointer);
  previewStage.addEventListener('pointercancel', releasePointer);

  // Mouse wheel zoom
  previewStage.addEventListener(
    'wheel',
    (e) => {
      if (!state.userImage) return;
      e.preventDefault();
      const anchor = clientToCanvasOffset(e.clientX, e.clientY);
      const factor = Math.exp(-e.deltaY * 0.0015);
      setZoom(state.zoom * factor, anchor.x, anchor.y);
    },
    { passive: false }
  );

  // Drag & Drop File Upload (on preview stage and upload dropzone)
  function bindDropTarget(el) {
    let depth = 0;
    el.addEventListener('dragenter', (e) => {
      e.preventDefault();
      depth += 1;
      el.classList.add('is-dragover');
    });

    el.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'copy';
      }
    });

    el.addEventListener('dragleave', (e) => {
      e.preventDefault();
      depth = Math.max(0, depth - 1);
      if (depth === 0) {
        el.classList.remove('is-dragover');
      }
    });

    el.addEventListener('drop', (e) => {
      e.preventDefault();
      depth = 0;
      el.classList.remove('is-dragover');
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) {
        handleFileSelected(file);
      }
    });
  }

  bindDropTarget(previewStage);
  bindDropTarget(uploadBtn);

  // Upload triggers
  uploadBtn.addEventListener('click', () => photoInput.click());
  emptyStateTrigger.addEventListener('click', () => photoInput.click());
  photoInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) {
      handleFileSelected(file);
    }
    e.target.value = '';
  });

  // Slider & Zoom buttons
  zoomSlider.addEventListener('input', (e) => {
    setZoom(parseFloat(e.target.value), 0, 0);
  });

  zoomInBtn.addEventListener('click', () => {
    setZoom(state.zoom + 0.15, 0, 0);
  });

  zoomOutBtn.addEventListener('click', () => {
    setZoom(state.zoom - 0.15, 0, 0);
  });

  resetBtn.addEventListener('click', () => {
    resetTransform();
    showToast('Photo position and zoom reset.');
  });

  // High-res offscreen export helper
  function renderExportBlob(mimeType = 'image/png', quality = 0.95) {
    return new Promise((resolve, reject) => {
      renderComposite(exportCtx);
      exportCanvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error('Canvas export failed'));
        },
        mimeType,
        quality
      );
    });
  }

  function triggerBlobDownload(blob, filename = EXPORT_FILENAME) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  // Download Action
  downloadBtn.addEventListener('click', async () => {
    if (!state.userImage || !state.frameReady) return;
    downloadBtn.disabled = true;
    try {
      const blob = await renderExportBlob('image/png');
      triggerBlobDownload(blob, EXPORT_FILENAME);
      showToast('Frame downloaded as camporee-2026-frame.png!');
    } catch (err) {
      console.error(err);
      showToast('Unable to export image. Please try again.');
    } finally {
      downloadBtn.disabled = false;
    }
  });

  // Share / Share to Instagram Action
  function openShareModal() {
    copyCaptionLabel.textContent = 'Copy Caption';
    shareModal.hidden = false;
    closeModalBtn.focus();
  }

  function closeShareModal() {
    shareModal.hidden = true;
    shareBtn.focus();
  }

  shareBtn.addEventListener('click', async () => {
    if (!state.userImage || !state.frameReady) return;
    shareBtn.disabled = true;

    try {
      const blob = await renderExportBlob('image/png');
      const imageFile = new File([blob], EXPORT_FILENAME, { type: 'image/png' });

      const canNativeFileShare =
        typeof navigator.share === 'function' &&
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [imageFile] });

      if (canNativeFileShare) {
        try {
          await navigator.share({
            files: [imageFile],
            title: SHARE_TITLE,
            text: SHARE_CAPTION,
          });
          showToast('Shared! Thanks for celebrating Camporee 2026.');
          return;
        } catch (shareErr) {
          if (shareErr && shareErr.name === 'AbortError') {
            return;
          }
          // Fall through to desktop/unsupported fallback below
        }
      }

      // Graceful fallback: download image and prompt user to upload to Instagram
      triggerBlobDownload(blob, EXPORT_FILENAME);
      openShareModal();
    } catch (err) {
      console.error(err);
      showToast('Unable to prepare share image. Please try Download instead.');
    } finally {
      shareBtn.disabled = false;
    }
  });

  closeModalBtn.addEventListener('click', closeShareModal);
  shareModal.addEventListener('click', (e) => {
    if (e.target === shareModal) {
      closeShareModal();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !shareModal.hidden) {
      closeShareModal();
    }
  });

  copyCaptionBtn.addEventListener('click', async () => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(SHARE_CAPTION);
      } else {
        const tempInput = document.createElement('textarea');
        tempInput.value = SHARE_CAPTION;
        tempInput.setAttribute('readonly', '');
        tempInput.style.position = 'absolute';
        tempInput.style.left = '-9999px';
        document.body.appendChild(tempInput);
        tempInput.select();
        document.execCommand('copy');
        tempInput.remove();
      }
      copyCaptionLabel.textContent = 'Copied!';
      showToast('Caption copied to clipboard!');
    } catch {
      showToast('Please select and copy the caption manually.');
    }
  });

  // Boot
  syncControlsUI();
  initFrameAsset();
})();
