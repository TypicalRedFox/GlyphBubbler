/**
 * GlyphBubble — Media to GIF Studio Controller
 * - Click, drag, scroll/pinch to pan & crop directly on the OPPO Bubble
 * - Independent per-frame properties (color, fit, zoom, pan crop X/Y, contrast, cutoff, duration)
 * - Continuous matrix scaler from 137 LEDs (Phone 4a Pro) up to 466px native OLED
 * - Configurable MP4 FPS (Auto / 15 / 24 / 30 / 60)
 */
(function (root) {
  const NS = root.GlyphBubble;

  const MATRIX_STEPS = [13, 15, 17, 19, 21, 25, 29, 35, 41, 49, 61, 77, 101, 141, 201, 299, 466];

  function createDefaultFrameProps() {
    return {
      allowColor: false,
      fitMode: 'cover',
      zoom: 1,
      offsetX: 0,
      offsetY: 0,
      contrast: 1,
      blackCutoff: 0
    };
  }

  const state = {
    title: 'custom-glyph',
    frames: [], // [{ canvas, durationMs, fromGif, label, props }]
    activeFrameIndex: 0,
    previewMode: 'mp4',
    mp4Result: null,
    mp4ObjectUrl: null,
    mp4PlayFailed: false,
    canvasPlaying: false,
    canvasTimer: null,
    encodeAbort: null,
    debounceTimer: null,
    defaultFrameProps: createDefaultFrameProps(),
    settings: {
      scaleIndex: 5, // 25x25 (489 LEDs)
      showBackgroundMatrix: false,
      unlitOpacity: 0.11,
      showGlow: false,
      glowStrength: 0.42,
      ledShape: 'square',
      size: 466,
      quality: 'crisp',
      fps: 'auto',
      loops: 3,
      speed: 1
    }
  };

  const el = {
    statusPill: document.getElementById('statusPill'),
    statusText: document.getElementById('statusText'),
    modeMp4: document.getElementById('modeMp4'),
    modeFrame: document.getElementById('modeFrame'),
    bubbleNotice: document.getElementById('bubbleNotice'),
    cropHintBar: document.getElementById('cropHintBar'),
    cropHintText: document.getElementById('cropHintText'),
    btnCenterCrop: document.getElementById('btnCenterCrop'),
    bubbleHardware: document.getElementById('bubbleHardware'),
    bubbleScreen: document.getElementById('bubbleScreen'),
    mp4Preview: document.getElementById('mp4Preview'),
    glyphCanvas: document.getElementById('glyphCanvas'),
    encodeOverlay: document.getElementById('encodeOverlay'),
    encodeOverlayText: document.getElementById('encodeOverlayText'),
    specResolution: document.getElementById('specResolution'),
    specMatrix: document.getElementById('specMatrix'),
    specDuration: document.getElementById('specDuration'),
    specFileSize: document.getElementById('specFileSize'),
    btnPlayPause: document.getElementById('btnPlayPause'),
    iconPause: document.getElementById('iconPause'),
    iconPlay: document.getElementById('iconPlay'),
    encodeProgressFill: document.getElementById('encodeProgressFill'),
    frameCounter: document.getElementById('frameCounter'),
    btnStageUpload: document.getElementById('btnStageUpload'),
    btnDownloadMp4: document.getElementById('btnDownloadMp4'),
    downloadMp4Label: document.getElementById('downloadMp4Label'),
    btnDownloadPng: document.getElementById('btnDownloadPng'),
    filmstripSection: document.getElementById('filmstripSection'),
    filmstripMeta: document.getElementById('filmstripMeta'),
    filmstrip: document.getElementById('filmstrip'),
    btnAddFrames: document.getElementById('btnAddFrames'),
    btnClearFrames: document.getElementById('btnClearFrames'),
    btnExportJson: document.getElementById('btnExportJson'),
    dropzone: document.getElementById('dropzone'),
    fileInput: document.getElementById('fileInput'),
    addFilesInput: document.getElementById('addFilesInput'),
    errorBanner: document.getElementById('errorBanner'),
    frameEditBadge: document.getElementById('frameEditBadge'),
    btnApplyAll: document.getElementById('btnApplyAll'),
    btnResetFrame: document.getElementById('btnResetFrame'),
    toggleColor: document.getElementById('toggleColor'),
    segFit: document.getElementById('segFit'),
    sliderZoom: document.getElementById('sliderZoom'),
    valZoom: document.getElementById('valZoom'),
    sliderContrast: document.getElementById('sliderContrast'),
    valContrast: document.getElementById('valContrast'),
    sliderCutoff: document.getElementById('sliderCutoff'),
    valCutoff: document.getElementById('valCutoff'),
    sliderFrameDelay: document.getElementById('sliderFrameDelay'),
    valFrameDelay: document.getElementById('valFrameDelay'),
    durationTicks: document.getElementById('durationTicks'),
    sliderMatrixScale: document.getElementById('sliderMatrixScale'),
    matrixScaleTicks: document.getElementById('matrixScaleTicks'),
    valMatrixScale: document.getElementById('valMatrixScale'),
    segScalePresets: document.getElementById('segScalePresets'),
    toggleUnlit: document.getElementById('toggleUnlit'),
    unlitSliderWrap: document.getElementById('unlitSliderWrap'),
    sliderUnlit: document.getElementById('sliderUnlit'),
    valUnlit: document.getElementById('valUnlit'),
    toggleGlow: document.getElementById('toggleGlow'),
    glowSliderWrap: document.getElementById('glowSliderWrap'),
    sliderGlow: document.getElementById('sliderGlow'),
    valGlow: document.getElementById('valGlow'),
    segShape: document.getElementById('segShape'),
    segSize: document.getElementById('segSize'),
    segQuality: document.getElementById('segQuality'),
    segFps: document.getElementById('segFps'),
    valFps: document.getElementById('valFps'),
    segLoops: document.getElementById('segLoops'),
    segSpeed: document.getElementById('segSpeed')
  };

  const mainCtx = el.glyphCanvas.getContext('2d', { alpha: false });

  function getGridSize() {
    return MATRIX_STEPS[state.settings.scaleIndex] || 25;
  }

  function getActiveFrame() {
    return state.frames[state.activeFrameIndex] || null;
  }

  function getActiveProps() {
    const f = getActiveFrame();
    return f ? f.props : state.defaultFrameProps;
  }

  function describeGridSize(n) {
    if (n === 13) return '13×13 · 137 LEDs (4a Pro)';
    if (n === 25) return '25×25 · 489 LEDs (NP 3)';
    if (n >= 466) return '466×466 · Native OLED';
    if (n <= 65) {
      const p = NS.getDynamicCircularProfile(n);
      return n + '×' + n + ' · ' + p.totalLeds + ' LEDs';
    }
    return n + '×' + n + 'px Matrix';
  }

  function describeShortGrid(n) {
    if (n === 13) return '137 LEDs · 4a Pro';
    if (n === 25) return '489 LEDs · NP(3)';
    if (n >= 466) return '466px Native';
    return n + '×' + n + ' Matrix';
  }

  function getRenderOptionsForFrame(frameItem, overrideSize) {
    const props = frameItem && frameItem.props ? frameItem.props : state.defaultFrameProps;
    return {
      gridSize: getGridSize(),
      size: overrideSize || state.settings.size,
      allowColor: props.allowColor,
      fitMode: props.fitMode,
      zoom: props.zoom,
      offsetX: props.offsetX,
      offsetY: props.offsetY,
      contrast: props.contrast,
      blackCutoff: props.blackCutoff,
      unlitOpacity: state.settings.showBackgroundMatrix ? state.settings.unlitOpacity : 0,
      glowStrength: state.settings.showGlow ? state.settings.glowStrength : 0,
      ledShape: state.settings.ledShape
    };
  }

  function setStatus(kind, message) {
    el.statusPill.dataset.state = kind;
    el.statusText.textContent = message;
  }

  function showError(message, statusLabel) {
    if (!message) {
      el.errorBanner.hidden = true;
      el.errorBanner.textContent = '';
      return;
    }
    el.errorBanner.hidden = false;
    el.errorBanner.textContent = message;
    setStatus('error', statusLabel || 'Could not read media');
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
  }

  function sanitizeFilename(name) {
    return (name || 'glyph-bubble')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'glyph-bubble';
  }

  function syncSliderTrack(input) {
    if (!input) return;
    const min = Number(input.min || 0);
    const max = Number(input.max || 100);
    const val = Number(input.value || 0);
    const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
    input.style.setProperty('--fill', pct.toFixed(1) + '%');
  }

  function syncSegmentedActive(container, value) {
    const buttons = container.querySelectorAll('.seg-btn');
    buttons.forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.value === String(value));
    });
  }

  function bindSegmented(container, onChange) {
    container.addEventListener('click', function (e) {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      syncSegmentedActive(container, btn.dataset.value);
      onChange(btn.dataset.value);
    });
  }

  function formatFrameDuration(ms) {
    if (ms < 500) return ms + 'ms';
    const secs = ms / 1000;
    return (Number.isInteger(secs) ? secs.toFixed(0) : secs.toFixed(1)) + 's';
  }

  function buildDurationTicks() {
    if (!el.durationTicks) return;
    el.durationTicks.innerHTML = '';
    // 20 precision tick marks from 0.5s to 10.0s in exact 0.5s increments
    for (let i = 1; i <= 20; i++) {
      const sec = i * 0.5;
      const tick = document.createElement('span');
      tick.className = 'slider-tick' + (i % 2 === 0 ? ' is-major' : '');
      tick.dataset.sec = sec.toFixed(1);
      el.durationTicks.appendChild(tick);
    }
  }

  function buildMatrixScaleTicks() {
    if (!el.matrixScaleTicks) return;
    el.matrixScaleTicks.innerHTML = '';
    // 17 incremental click tick marks across 13x13 (4a Pro) -> 25x25 (NP3) -> 466px Native
    for (let i = 0; i < MATRIX_STEPS.length; i++) {
      const tick = document.createElement('span');
      const isMajor = i === 0 || i === 5 || i === 10 || i === MATRIX_STEPS.length - 1;
      tick.className = 'slider-tick' + (isMajor ? ' is-major' : '');
      tick.dataset.index = String(i);
      el.matrixScaleTicks.appendChild(tick);
    }
  }

  function syncActiveFrameControlsUI() {
    const frame = getActiveFrame();
    const props = getActiveProps();

    if (frame) {
      el.frameEditBadge.textContent = 'Frame #' + (state.activeFrameIndex + 1) + ' / ' + state.frames.length;
      el.cropHintBar.hidden = false;
      el.cropHintText.textContent =
        'Drag Bubble to pan · Scroll to zoom (Frame #' + (state.activeFrameIndex + 1) + ')';
      el.btnApplyAll.hidden = state.frames.length < 2;
      el.bubbleHardware.classList.add('can-crop');
    } else {
      el.frameEditBadge.textContent = 'Default';
      el.cropHintBar.hidden = true;
      el.btnApplyAll.hidden = true;
      el.bubbleHardware.classList.remove('can-crop');
    }

    el.toggleColor.checked = Boolean(props.allowColor);
    syncSegmentedActive(el.segFit, props.fitMode);

    const zoomPct = Math.round(props.zoom * 100);
    el.sliderZoom.value = String(zoomPct);
    el.valZoom.textContent = zoomPct + '%';
    syncSliderTrack(el.sliderZoom);

    const contrastPct = Math.round(props.contrast * 100);
    el.sliderContrast.value = String(contrastPct);
    el.valContrast.textContent = contrastPct + '%';
    syncSliderTrack(el.sliderContrast);

    const cutoffPct = Math.round(props.blackCutoff * 100);
    el.sliderCutoff.value = String(cutoffPct);
    el.valCutoff.textContent = cutoffPct + '%';
    syncSliderTrack(el.sliderCutoff);

    const durMs = frame ? frame.durationMs : 500;
    const snappedSec = Math.max(0.5, Math.min(10, Math.round((durMs / 1000) * 2) / 2));
    el.sliderFrameDelay.value = snappedSec.toFixed(1);
    el.valFrameDelay.textContent = formatFrameDuration(durMs);
    syncSliderTrack(el.sliderFrameDelay);

    if (el.durationTicks) {
      const ticks = el.durationTicks.querySelectorAll('.slider-tick');
      ticks.forEach(function (t) {
        t.classList.toggle('is-active', Number(t.dataset.sec) <= snappedSec + 0.001);
      });
    }
  }

  function syncMatrixScaleUI() {
    const n = getGridSize();
    el.valMatrixScale.textContent = describeGridSize(n);
    el.specMatrix.textContent = describeShortGrid(n);
    syncSliderTrack(el.sliderMatrixScale);

    if (el.matrixScaleTicks) {
      const ticks = el.matrixScaleTicks.querySelectorAll('.slider-tick');
      ticks.forEach(function (t) {
        t.classList.toggle('is-active', Number(t.dataset.index) <= state.settings.scaleIndex);
      });
    }

    const presetVal = String(state.settings.scaleIndex);
    const buttons = el.segScalePresets.querySelectorAll('.seg-btn');
    buttons.forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.value === presetVal);
    });

    el.btnExportJson.hidden = !(state.frames.length > 0 && (n === 13 || n === 25));
  }

  function syncUnlitControlUI() {
    const enabled = state.settings.showBackgroundMatrix;
    el.toggleUnlit.checked = enabled;
    el.sliderUnlit.disabled = !enabled;
    el.unlitSliderWrap.classList.toggle('disabled', !enabled);
    el.valUnlit.textContent = enabled ? Math.round(state.settings.unlitOpacity * 100) + '%' : 'Off';
    syncSliderTrack(el.sliderUnlit);
  }

  function syncGlowControlUI() {
    const enabled = state.settings.showGlow;
    el.toggleGlow.checked = enabled;
    el.sliderGlow.disabled = !enabled;
    el.glowSliderWrap.classList.toggle('disabled', !enabled);
    el.valGlow.textContent = enabled ? Math.round(state.settings.glowStrength * 100) + '%' : 'Off';
    syncSliderTrack(el.sliderGlow);
  }

  function getIdleUnlitOpacity() {
    const base = state.settings.showBackgroundMatrix ? state.settings.unlitOpacity : 0;
    if (document.documentElement.dataset.theme !== 'glass' && base === 0) {
      return 0.13;
    }
    return base;
  }

  function drawActiveFrame() {
    el.glyphCanvas.width = 466;
    el.glyphCanvas.height = 466;
    const frame = getActiveFrame();
    const opts = getRenderOptionsForFrame(frame, 466);
    if (!frame) opts.unlitOpacity = getIdleUnlitOpacity();
    NS.renderMediaMatrixFrame(mainCtx, frame ? frame.canvas : null, opts);
    el.frameCounter.textContent = state.frames.length
      ? (state.activeFrameIndex + 1) + ' / ' + state.frames.length
      : '0 / 0';
  }

  function stopCanvasPlayback() {
    state.canvasPlaying = false;
    if (state.canvasTimer) {
      clearTimeout(state.canvasTimer);
      state.canvasTimer = null;
    }
  }

  function stepCanvasPlayback() {
    if (!state.canvasPlaying || state.frames.length < 2) {
      stopCanvasPlayback();
      return;
    }
    drawActiveFrame();
    updateFilmstripSelection();
    const frame = state.frames[state.activeFrameIndex] || state.frames[0];
    const delayMs = Math.max(16, Math.round(frame.durationMs / (state.settings.speed || 1)));
    state.canvasTimer = setTimeout(function () {
      if (!state.canvasPlaying || !state.frames.length) return;
      state.activeFrameIndex = (state.activeFrameIndex + 1) % state.frames.length;
      stepCanvasPlayback();
    }, delayMs);
  }

  function startCanvasPlayback() {
    stopCanvasPlayback();
    if (state.frames.length < 2) {
      drawActiveFrame();
      updatePlayPauseIcon();
      return;
    }
    state.canvasPlaying = true;
    stepCanvasPlayback();
    updatePlayPauseIcon();
  }

  function updatePreviewVisibility() {
    const canShowVideo =
      state.previewMode === 'mp4' && Boolean(state.mp4ObjectUrl) && !state.mp4PlayFailed && state.frames.length > 0;
    el.mp4Preview.hidden = !canShowVideo;
    el.glyphCanvas.hidden = canShowVideo;

    el.modeMp4.classList.toggle('active', state.previewMode === 'mp4');
    el.modeFrame.classList.toggle('active', state.previewMode === 'frame');

    if (canShowVideo) {
      stopCanvasPlayback();
      el.mp4Preview.play().catch(function () {});
    } else {
      el.mp4Preview.pause();
      if (state.previewMode === 'mp4' && state.frames.length > 1) {
        startCanvasPlayback();
      } else {
        stopCanvasPlayback();
        drawActiveFrame();
      }
    }
    updatePlayPauseIcon();
  }

  function updatePlayPauseIcon() {
    const videoPlaying =
      state.previewMode === 'mp4' && !state.mp4PlayFailed && !el.mp4Preview.paused && Boolean(state.mp4ObjectUrl);
    const playing = videoPlaying || state.canvasPlaying;
    el.iconPause.hidden = !playing;
    el.iconPlay.hidden = playing;
  }

  function updateSingleThumb(idx) {
    const frame = state.frames[idx];
    const thumbs = el.filmstrip.querySelectorAll('.frame-thumb canvas');
    const c = thumbs[idx];
    if (!frame || !c) return;
    const thumbOpts = Object.assign({}, getRenderOptionsForFrame(frame, 96), {
      glowStrength: state.settings.showGlow ? state.settings.glowStrength * 0.7 : 0
    });
    NS.renderMediaMatrixFrame(c.getContext('2d', { alpha: false }), frame.canvas, thumbOpts);
  }

  function renderFilmstrip() {
    el.filmstrip.innerHTML = '';
    if (!state.frames.length) {
      el.filmstripSection.hidden = true;
      return;
    }

    el.filmstripSection.hidden = false;
    const totalMs = state.frames.reduce(function (s, f) { return s + f.durationMs; }, 0);
    el.filmstripMeta.textContent = state.frames.length + ' frames · ' + (totalMs / 1000).toFixed(2) + 's';

    const maxThumbs = Math.min(state.frames.length, 60);
    for (let idx = 0; idx < maxThumbs; idx++) {
      const frame = state.frames[idx];
      const wrap = document.createElement('div');
      wrap.className = 'frame-thumb-wrap';
      wrap.setAttribute('role', 'listitem');

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'frame-thumb' + (idx === state.activeFrameIndex ? ' active' : '');
      btn.title = 'Edit Frame #' + (idx + 1) + ' (' + formatFrameDuration(frame.durationMs) + ')';

      const c = document.createElement('canvas');
      c.width = 96;
      c.height = 96;
      const thumbOpts = Object.assign({}, getRenderOptionsForFrame(frame, 96), {
        glowStrength: state.settings.showGlow ? state.settings.glowStrength * 0.7 : 0
      });
      NS.renderMediaMatrixFrame(c.getContext('2d', { alpha: false }), frame.canvas, thumbOpts);

      const label = document.createElement('span');
      label.textContent = '#' + (idx + 1);

      btn.appendChild(c);
      btn.appendChild(label);
      btn.addEventListener('click', function () {
        state.activeFrameIndex = idx;
        state.previewMode = 'frame';
        syncActiveFrameControlsUI();
        updateFilmstripSelection();
        updatePreviewVisibility();
      });

      wrap.appendChild(btn);

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'frame-del-btn';
      del.title = 'Remove frame #' + (idx + 1);
      del.setAttribute('aria-label', 'Remove frame ' + (idx + 1));
      del.textContent = '−';
      del.addEventListener('click', function (e) {
        e.stopPropagation();
        state.frames.splice(idx, 1);
        if (state.frames.length === 0) {
          clearAllMedia();
          return;
        }
        if (state.activeFrameIndex >= state.frames.length) {
          state.activeFrameIndex = Math.max(0, state.frames.length - 1);
        }
        syncActiveFrameControlsUI();
        scheduleRebuild(false);
      });
      wrap.appendChild(del);

      el.filmstrip.appendChild(wrap);
    }
  }

  function updateFilmstripSelection() {
    const thumbs = el.filmstrip.querySelectorAll('.frame-thumb');
    thumbs.forEach(function (node, idx) {
      node.classList.toggle('active', idx === state.activeFrameIndex);
    });
  }

  async function autoBuildMp4() {
    if (!state.frames.length) return;

    if (state.encodeAbort) {
      state.encodeAbort.abort();
    }
    const controller = new AbortController();
    state.encodeAbort = controller;

    el.encodeOverlay.hidden = false;
    el.encodeOverlayText.textContent = 'Building MP4…';
    el.btnDownloadMp4.disabled = true;
    el.encodeProgressFill.style.width = '6%';
    setStatus('encoding', 'Rendering matrix & encoding MP4…');

    try {
      const encFrames = state.frames;

      const result = await NS.encodeFramesToMp4(encFrames, {
        renderOptions: { size: state.settings.size },
        loops: state.frames.length === 1 ? 1 : state.settings.loops,
        speed: state.settings.speed,
        fps: state.settings.fps,
        quality: state.settings.quality,
        signal: controller.signal,
        renderFrameFn: function (ctx, frameItem, rOpts) {
          NS.renderMediaMatrixFrame(ctx, frameItem.canvas, getRenderOptionsForFrame(frameItem, rOpts.size));
        },
        onProgress: function (p) {
          const pct = Math.max(5, Math.min(100, Math.round(p.progress * 100)));
          el.encodeProgressFill.style.width = pct + '%';
          el.encodeOverlayText.textContent = p.stage;
        }
      });

      if (controller.signal.aborted) return;

      if (state.mp4ObjectUrl) {
        URL.revokeObjectURL(state.mp4ObjectUrl);
      }

      state.mp4Result = result;
      state.mp4ObjectUrl = URL.createObjectURL(result.blob);
      state.mp4PlayFailed = false;

      el.mp4Preview.src = state.mp4ObjectUrl;
      el.mp4Preview.load();

      el.specResolution.textContent = result.width + ' × ' + result.height + ' OLED';
      el.specDuration.textContent = (result.durationMs / 1000).toFixed(2) + 's · ' + result.fps + ' fps';
      el.specFileSize.textContent = formatBytes(result.blob.size);
      el.frameCounter.textContent = state.frames.length + (state.frames.length === 1 ? ' frame' : ' frames');

      el.btnDownloadMp4.disabled = false;
      el.btnDownloadPng.disabled = false;
      el.btnPlayPause.disabled = false;
      el.downloadMp4Label.textContent = 'Download MP4 (' + formatBytes(result.blob.size) + ')';

      setStatus('ready', 'MP4 Ready · ' + result.width + '×' + result.height + ' · ' + result.fps + ' fps · ' + formatBytes(result.blob.size));

      // Respect Frame Inspect mode if user is actively editing individual frames
      if (state.previewMode === 'mp4') {
        updatePreviewVisibility();
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      console.error('Media MP4 encode error:', err);
      showError(err && err.message ? err.message : 'Failed to encode MP4.', 'MP4 export issue');
      el.btnDownloadPng.disabled = false;
      el.btnPlayPause.disabled = false;
      state.previewMode = 'mp4';
      updatePreviewVisibility();
    } finally {
      if (state.encodeAbort === controller) {
        el.encodeOverlay.hidden = true;
      }
    }
  }

  function scheduleRebuild(onlyActiveThumb) {
    syncMatrixScaleUI();
    drawActiveFrame();
    if (!state.frames.length) return;
    if (onlyActiveThumb) {
      updateSingleThumb(state.activeFrameIndex);
    } else {
      renderFilmstrip();
    }
    if (state.debounceTimer) clearTimeout(state.debounceTimer);
    state.debounceTimer = setTimeout(function () {
      autoBuildMp4();
    }, 220);
  }

  async function handleMediaFiles(fileList) {
    if (!fileList || !fileList.length) return;
    showError('');
    setStatus('encoding', 'Decoding media frames…');
    el.encodeOverlay.hidden = false;
    el.encodeOverlayText.textContent = 'Decoding media…';

    try {
      const decoded = await NS.decodeMediaFiles(fileList, 500);
      const wrappedFrames = decoded.frames.map(function (f) {
        return {
          canvas: f.canvas,
          durationMs: f.durationMs,
          fromGif: f.fromGif,
          label: f.label,
          props: Object.assign({}, state.defaultFrameProps)
        };
      });

      // Always append newly added media to the existing sequence instead of wiping previous frames
      if (state.frames.length) {
        const firstNewIdx = state.frames.length;
        state.frames = state.frames.concat(wrappedFrames);
        state.activeFrameIndex = firstNewIdx;
      } else {
        state.frames = wrappedFrames;
        state.title = decoded.title;
        state.activeFrameIndex = 0;
      }

      el.bubbleHardware.classList.remove('is-idle');
      el.bubbleHardware.removeAttribute('title');
      if (el.bubbleNotice) el.bubbleNotice.hidden = true;

      const totalMs = state.frames.reduce(function (s, f) { return s + f.durationMs; }, 0);
      const suggestedLoops = state.frames.length === 1 ? 1 : totalMs < 700 ? 5 : totalMs < 2000 ? 3 : 1;
      state.settings.loops = suggestedLoops;
      syncSegmentedActive(el.segLoops, String(suggestedLoops));

      state.previewMode = 'mp4';
      syncActiveFrameControlsUI();
      syncMatrixScaleUI();
      renderFilmstrip();
      drawActiveFrame();
      autoBuildMp4();
    } catch (err) {
      el.encodeOverlay.hidden = true;
      showError(err && err.message ? err.message : 'Could not decode uploaded media.');
    }
  }

  function clearAllMedia() {
    stopCanvasPlayback();
    if (state.encodeAbort) state.encodeAbort.abort();
    if (state.mp4ObjectUrl) URL.revokeObjectURL(state.mp4ObjectUrl);
    state.frames = [];
    state.activeFrameIndex = 0;
    state.mp4Result = null;
    state.mp4ObjectUrl = null;
    el.mp4Preview.removeAttribute('src');
    el.bubbleHardware.classList.add('is-idle');
    el.bubbleHardware.title = 'Click to upload GIF or images';
    if (el.bubbleNotice) el.bubbleNotice.hidden = false;
    el.btnDownloadMp4.disabled = true;
    el.btnDownloadPng.disabled = true;
    el.btnPlayPause.disabled = true;
    el.downloadMp4Label.textContent = 'Download MP4';
    el.specDuration.textContent = '—';
    el.specFileSize.textContent = '—';
    el.encodeProgressFill.style.width = '0%';
    setStatus('idle', 'Upload a GIF or images to build a Glyph MP4');
    syncActiveFrameControlsUI();
    syncMatrixScaleUI();
    renderFilmstrip();
    updatePreviewVisibility();
  }

  function downloadMp4() {
    if (!state.mp4Result || !state.mp4ObjectUrl) return;
    const a = document.createElement('a');
    a.href = state.mp4ObjectUrl;
    a.download = sanitizeFilename(state.title) + '-glyph-bubble.mp4';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function downloadPngFrame() {
    const frame = getActiveFrame();
    if (!frame) return;
    const size = state.settings.size;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const cctx = c.getContext('2d', { alpha: false });
    NS.renderMediaMatrixFrame(cctx, frame.canvas, getRenderOptionsForFrame(frame, size));

    const a = document.createElement('a');
    a.href = c.toDataURL('image/png');
    a.download = sanitizeFilename(state.title) + '-frame-' + (state.activeFrameIndex + 1) + '.png';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function exportGlyphJson() {
    const n = getGridSize();
    if (!state.frames.length || (n !== 13 && n !== 25)) return;
    const outFrames = state.frames.map(function (f) {
      const sampled = NS.sampleMediaToMatrixFrame(f.canvas, n, getRenderOptionsForFrame(f));
      const p = new Array(sampled.pixels.length);
      for (let i = 0; i < sampled.pixels.length; i++) {
        p[i] = Math.round(sampled.pixels[i] * 255);
      }
      return { p: p, d: f.durationMs };
    });

    const payload = {
      v: n === 13 ? 4 : 1,
      meta: {
        title: state.title,
        description: 'Created with GlyphBubble Media to Bubble',
        author: 'GlyphBubble'
      },
      frames: outFrames
    };

    const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = sanitizeFilename(state.title) + '-' + (n === 13 ? '4a-pro' : 'np3') + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }

  /**
   * Direct Click-and-Drag Pan & Scroll/Pinch Zoom Crop on the OPPO Bubble Screen!
   */
  function initBubbleDragCrop() {
    let dragging = false;
    let pointerId = null;
    let startX = 0;
    let startY = 0;
    let startOffX = 0;
    let startOffY = 0;
    let moved = false;

    // Track multi-touch pinch zoom on phones
    const activeTouches = new Map();
    let pinchStartDist = 0;
    let pinchStartZoom = 1;

    function clampOffset(v) {
      return Math.max(-1.25, Math.min(1.25, v));
    }

    function beginInteractiveCanvas() {
      el.mp4Preview.hidden = true;
      el.glyphCanvas.hidden = false;
      el.mp4Preview.pause();
      drawActiveFrame();
    }

    el.bubbleScreen.addEventListener('pointerdown', function (e) {
      const frame = getActiveFrame();
      if (!frame) return;

      activeTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (activeTouches.size === 2) {
        const pts = Array.from(activeTouches.values());
        pinchStartDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        pinchStartZoom = frame.props.zoom;
        dragging = false;
        el.bubbleHardware.classList.add('is-dragging-crop');
        beginInteractiveCanvas();
        return;
      }

      if (e.button !== 0 && e.pointerType === 'mouse') return;
      dragging = true;
      moved = false;
      pointerId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      startOffX = frame.props.offsetX || 0;
      startOffY = frame.props.offsetY || 0;

      if (el.bubbleScreen.setPointerCapture) {
        try { el.bubbleScreen.setPointerCapture(e.pointerId); } catch (err) {}
      }
      el.bubbleHardware.classList.add('is-dragging-crop');
      beginInteractiveCanvas();
      e.preventDefault();
    });

    el.bubbleScreen.addEventListener('pointermove', function (e) {
      const frame = getActiveFrame();
      if (!frame) return;

      if (activeTouches.has(e.pointerId)) {
        activeTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }

      // Pinch zoom
      if (activeTouches.size === 2 && pinchStartDist > 0) {
        const pts = Array.from(activeTouches.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const nextZoom = Math.max(1, Math.min(3.2, pinchStartZoom * (dist / pinchStartDist)));
        frame.props.zoom = nextZoom;
        syncActiveFrameControlsUI();
        drawActiveFrame();
        moved = true;
        return;
      }

      if (!dragging || e.pointerId !== pointerId) return;

      const rect = el.bubbleScreen.getBoundingClientRect();
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) moved = true;

      frame.props.offsetX = clampOffset(startOffX + dx / Math.max(1, rect.width));
      frame.props.offsetY = clampOffset(startOffY + dy / Math.max(1, rect.height));
      drawActiveFrame();
    });

    function finishDrag(e) {
      activeTouches.delete(e.pointerId);
      if (activeTouches.size < 2) pinchStartDist = 0;

      if (!dragging && !moved) return;
      if (dragging && e.pointerId !== pointerId && activeTouches.size > 0) return;

      dragging = false;
      pointerId = null;
      el.bubbleHardware.classList.remove('is-dragging-crop');

      if (moved) {
        moved = false;
        scheduleRebuild(true);
      } else {
        updatePreviewVisibility();
      }
    }

    el.bubbleScreen.addEventListener('pointerup', finishDrag);
    el.bubbleScreen.addEventListener('pointercancel', finishDrag);

    // Wheel zoom directly over the OPPO Bubble
    el.bubbleScreen.addEventListener(
      'wheel',
      function (e) {
        const frame = getActiveFrame();
        if (!frame) return;
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.1 : -0.1;
        frame.props.zoom = Math.max(1, Math.min(3.2, Number((frame.props.zoom + delta).toFixed(2))));
        syncActiveFrameControlsUI();
        beginInteractiveCanvas();
        scheduleRebuild(true);
      },
      { passive: false }
    );
  }

  // Register idle LED pixel ripple hook (sharp stepped ping in Nothing theme, flowy wave in Glass theme)
  NS.renderIdlePixelRipple = function (waveRadius, style) {
    if (state.frames.length > 0) return false;
    el.glyphCanvas.width = 466;
    el.glyphCanvas.height = 466;
    const n = getGridSize();
    const profile = n <= 65 ? NS.getDynamicCircularProfile(n) : NS.MATRIX_PROFILES.np3;
    const builder = style === 'sharp' ? NS.buildSharpPixelRippleFrame : NS.buildPixelRippleFrame;
    const pixels = waveRadius != null ? builder(profile.id, waveRadius) : null;
    NS.renderGlyphFrame(mainCtx, pixels, {
      profileId: profile.id,
      size: 466,
      unlitOpacity: getIdleUnlitOpacity(),
      glowStrength: state.settings.showGlow ? state.settings.glowStrength : 0,
      ledShape: state.settings.ledShape
    });
    return true;
  };

  window.addEventListener('gb:themechange', function () {
    if (!state.frames.length) drawActiveFrame();
  });

  // Event Wiring
  el.btnStageUpload.addEventListener('click', function () { el.fileInput.click(); });
  el.bubbleNotice.addEventListener('click', function () { el.fileInput.click(); });
  el.dropzone.addEventListener('click', function () { el.fileInput.click(); });
  el.dropzone.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      el.fileInput.click();
    }
  });

  el.bubbleHardware.addEventListener('click', function () {
    if (!state.frames.length) el.fileInput.click();
  });

  el.btnCenterCrop.addEventListener('click', function () {
    const frame = getActiveFrame();
    if (!frame) return;
    frame.props.offsetX = 0;
    frame.props.offsetY = 0;
    frame.props.zoom = 1;
    syncActiveFrameControlsUI();
    scheduleRebuild(true);
  });

  el.btnAddFrames.addEventListener('click', function () { el.addFilesInput.click(); });
  el.btnClearFrames.addEventListener('click', clearAllMedia);
  el.btnExportJson.addEventListener('click', exportGlyphJson);

  el.fileInput.addEventListener('change', function () {
    if (el.fileInput.files && el.fileInput.files.length) {
      handleMediaFiles(el.fileInput.files);
      el.fileInput.value = '';
    }
  });

  el.addFilesInput.addEventListener('change', function () {
    if (el.addFilesInput.files && el.addFilesInput.files.length) {
      handleMediaFiles(el.addFilesInput.files);
      el.addFilesInput.value = '';
    }
  });

  ['dragenter', 'dragover'].forEach(function (evtName) {
    el.dropzone.addEventListener(evtName, function (e) {
      e.preventDefault();
      e.stopPropagation();
      el.dropzone.classList.add('drag-over');
    });
  });

  ['dragleave', 'drop'].forEach(function (evtName) {
    el.dropzone.addEventListener(evtName, function (e) {
      e.preventDefault();
      e.stopPropagation();
      el.dropzone.classList.remove('drag-over');
    });
  });

  el.dropzone.addEventListener('drop', function (e) {
    const files = e.dataTransfer && e.dataTransfer.files;
    if (files && files.length) handleMediaFiles(files);
  });

  window.addEventListener('dragover', function (e) { e.preventDefault(); });
  window.addEventListener('drop', function (e) {
    e.preventDefault();
    const files = e.dataTransfer && e.dataTransfer.files;
    if (files && files.length) handleMediaFiles(files);
  });

  // Preview mode & playback
  el.modeMp4.addEventListener('click', function () {
    state.previewMode = 'mp4';
    updatePreviewVisibility();
  });

  el.modeFrame.addEventListener('click', function () {
    state.previewMode = 'frame';
    updatePreviewVisibility();
  });

  el.btnPlayPause.addEventListener('click', function () {
    if (!state.frames.length) return;
    if (state.mp4ObjectUrl && !state.mp4PlayFailed) {
      if (state.previewMode !== 'mp4') {
        state.previewMode = 'mp4';
        updatePreviewVisibility();
        return;
      }
      if (el.mp4Preview.paused) {
        el.mp4Preview.play().catch(function () {});
      } else {
        el.mp4Preview.pause();
      }
      updatePlayPauseIcon();
      return;
    }

    if (state.canvasPlaying) {
      stopCanvasPlayback();
    } else {
      state.previewMode = 'mp4';
      startCanvasPlayback();
    }
    updatePlayPauseIcon();
  });

  el.mp4Preview.addEventListener('play', updatePlayPauseIcon);
  el.mp4Preview.addEventListener('pause', updatePlayPauseIcon);
  el.mp4Preview.addEventListener('error', function () {
    if (!state.mp4ObjectUrl) return;
    state.mp4PlayFailed = true;
    updatePreviewVisibility();
  });

  el.btnDownloadMp4.addEventListener('click', downloadMp4);
  el.btnDownloadPng.addEventListener('click', downloadPngFrame);

  // Per-Frame Controls (edit ONLY the selected frame!)
  el.toggleColor.addEventListener('change', function () {
    getActiveProps().allowColor = el.toggleColor.checked;
    scheduleRebuild(true);
  });

  bindSegmented(el.segFit, function (val) {
    getActiveProps().fitMode = val;
    scheduleRebuild(true);
  });

  el.sliderZoom.addEventListener('input', function () {
    const pct = Number(el.sliderZoom.value);
    getActiveProps().zoom = pct / 100;
    el.valZoom.textContent = pct + '%';
    syncSliderTrack(el.sliderZoom);
    scheduleRebuild(true);
  });

  el.sliderContrast.addEventListener('input', function () {
    const pct = Number(el.sliderContrast.value);
    getActiveProps().contrast = pct / 100;
    el.valContrast.textContent = pct + '%';
    syncSliderTrack(el.sliderContrast);
    scheduleRebuild(true);
  });

  el.sliderCutoff.addEventListener('input', function () {
    const pct = Number(el.sliderCutoff.value);
    getActiveProps().blackCutoff = pct / 100;
    el.valCutoff.textContent = pct + '%';
    syncSliderTrack(el.sliderCutoff);
    scheduleRebuild(true);
  });

  el.sliderFrameDelay.addEventListener('input', function () {
    const secs = Math.max(0.5, Math.min(10, Math.round(Number(el.sliderFrameDelay.value) * 2) / 2));
    const ms = Math.round(secs * 1000);
    el.sliderFrameDelay.value = secs.toFixed(1);
    el.valFrameDelay.textContent = formatFrameDuration(ms);
    syncSliderTrack(el.sliderFrameDelay);
    if (el.durationTicks) {
      const ticks = el.durationTicks.querySelectorAll('.slider-tick');
      ticks.forEach(function (t) {
        t.classList.toggle('is-active', Number(t.dataset.sec) <= secs + 0.001);
      });
    }
    const frame = getActiveFrame();
    if (frame) {
      frame.durationMs = ms;
      scheduleRebuild(false);
    }
  });

  // Optional convenience: Copy selected frame's settings to all frames
  el.btnApplyAll.addEventListener('click', function () {
    const active = getActiveFrame();
    if (!active || state.frames.length < 2) return;
    state.frames.forEach(function (f) {
      f.props = Object.assign({}, active.props);
      f.durationMs = active.durationMs;
    });
    scheduleRebuild(false);
  });

  el.btnResetFrame.addEventListener('click', function () {
    const frame = getActiveFrame();
    const fresh = createDefaultFrameProps();
    if (frame) {
      frame.props = fresh;
      frame.durationMs = frame.fromGif ? frame.durationMs : 500;
    } else {
      state.defaultFrameProps = fresh;
    }
    syncActiveFrameControlsUI();
    scheduleRebuild(true);
  });

  // Matrix scaler & OLED Look
  el.sliderMatrixScale.addEventListener('input', function () {
    const idx = Math.max(0, Math.min(MATRIX_STEPS.length - 1, Math.round(Number(el.sliderMatrixScale.value))));
    state.settings.scaleIndex = idx;
    el.sliderMatrixScale.value = String(idx);
    scheduleRebuild(false);
  });

  bindSegmented(el.segScalePresets, function (val) {
    state.settings.scaleIndex = Number(val);
    el.sliderMatrixScale.value = String(val);
    scheduleRebuild(false);
  });

  el.toggleUnlit.addEventListener('change', function () {
    state.settings.showBackgroundMatrix = el.toggleUnlit.checked;
    syncUnlitControlUI();
    scheduleRebuild(false);
  });

  el.sliderUnlit.addEventListener('input', function () {
    const pct = Number(el.sliderUnlit.value);
    state.settings.unlitOpacity = pct / 100;
    if (!state.settings.showBackgroundMatrix) state.settings.showBackgroundMatrix = true;
    syncUnlitControlUI();
    scheduleRebuild(false);
  });

  el.toggleGlow.addEventListener('change', function () {
    state.settings.showGlow = el.toggleGlow.checked;
    syncGlowControlUI();
    scheduleRebuild(false);
  });

  el.sliderGlow.addEventListener('input', function () {
    const pct = Number(el.sliderGlow.value);
    state.settings.glowStrength = pct / 100;
    if (!state.settings.showGlow) state.settings.showGlow = true;
    syncGlowControlUI();
    scheduleRebuild(false);
  });

  bindSegmented(el.segShape, function (val) {
    state.settings.ledShape = val;
    scheduleRebuild(false);
  });

  // Export settings (Resolution, FPS, Loops, Speed)
  bindSegmented(el.segSize, function (val) {
    state.settings.size = Number(val);
    el.specResolution.textContent = val + ' × ' + val + ' OLED';
    scheduleRebuild(false);
  });

  if (el.segQuality) {
    bindSegmented(el.segQuality, function (val) {
      state.settings.quality = val;
      scheduleRebuild(false);
    });
  }

  bindSegmented(el.segFps, function (val) {
    state.settings.fps = val;
    el.valFps.textContent = val === 'auto' ? 'Auto' : val + ' fps';
    scheduleRebuild(false);
  });

  bindSegmented(el.segLoops, function (val) {
    state.settings.loops = Number(val);
    scheduleRebuild(false);
  });

  bindSegmented(el.segSpeed, function (val) {
    state.settings.speed = Number(val);
    scheduleRebuild(false);
  });

  // Init
  buildDurationTicks();
  buildMatrixScaleTicks();
  initBubbleDragCrop();
  syncActiveFrameControlsUI();
  syncMatrixScaleUI();
  syncUnlitControlUI();
  syncGlowControlUI();
  drawActiveFrame();
})(window);
