/**
 * GlyphBubble Frontend Controller
 * Accepts Nothing Phone (3) Glyph Matrix JSON files, renders the 489-LED circular OLED matrix
 * frame by frame, automatically encodes an OPPO Bubble MP4, and provides instant downloads.
 */
(function (root) {
  const NS = root.GlyphBubble;

  const state = {
    animation: null,
    activeFrameIndex: 0,
    previewMode: 'mp4', // 'mp4' | 'frame'
    mp4Result: null,
    mp4ObjectUrl: null,
    mp4PlayFailed: false,
    canvasPlaying: false,
    canvasTimer: null,
    encodeAbort: null,
    debounceTimer: null,
    settings: {
      matrixMode: 'auto', // 'auto' | 'np3' | 'np4a'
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

  // DOM References
  const el = {
    btnStageUpload: document.getElementById('btnStageUpload'),
    bubbleNotice: document.getElementById('bubbleNotice'),
    jsonHelpWrap: document.getElementById('jsonHelpWrap'),
    btnJsonHelp: document.getElementById('btnJsonHelp'),
    statusPill: document.getElementById('statusPill'),
    statusText: document.getElementById('statusText'),
    modeMp4: document.getElementById('modeMp4'),
    modeFrame: document.getElementById('modeFrame'),
    bubbleHardware: document.getElementById('bubbleHardware'),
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
    btnDownloadMp4: document.getElementById('btnDownloadMp4'),
    downloadMp4Label: document.getElementById('downloadMp4Label'),
    btnDownloadPng: document.getElementById('btnDownloadPng'),
    filmstripSection: document.getElementById('filmstripSection'),
    filmstripMeta: document.getElementById('filmstripMeta'),
    filmstrip: document.getElementById('filmstrip'),
    dropzone: document.getElementById('dropzone'),
    fileInput: document.getElementById('fileInput'),
    btnTogglePaste: document.getElementById('btnTogglePaste'),
    pasteBox: document.getElementById('pasteBox'),
    jsonTextarea: document.getElementById('jsonTextarea'),
    btnParsePaste: document.getElementById('btnParsePaste'),
    btnCancelPaste: document.getElementById('btnCancelPaste'),
    errorBanner: document.getElementById('errorBanner'),
    metaCard: document.getElementById('metaCard'),
    metaTitle: document.getElementById('metaTitle'),
    metaFormat: document.getElementById('metaFormat'),
    metaDesc: document.getElementById('metaDesc'),
    metaAuthor: document.getElementById('metaAuthor'),
    metaFramesInfo: document.getElementById('metaFramesInfo'),
    btnResetLook: document.getElementById('btnResetLook'),
    segMatrix: document.getElementById('segMatrix'),
    valMatrixMode: document.getElementById('valMatrixMode'),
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

  function getEffectiveProfileId() {
    if (state.settings.matrixMode === 'np3' || state.settings.matrixMode === 'np4a') {
      return state.settings.matrixMode;
    }
    return state.animation ? state.animation.profileId : 'np3';
  }

  function getAdaptedFramePixels(frame) {
    if (!frame || !state.animation) return null;
    const targetId = getEffectiveProfileId();
    if (targetId === state.animation.profileId) return frame.pixels;
    return NS.resamplePixels(frame.pixels, state.animation.profileId, targetId);
  }

  function syncMatrixUI() {
    const profile = NS.getProfile(getEffectiveProfileId());
    const isAuto = state.settings.matrixMode === 'auto';
    if (isAuto) {
      el.valMatrixMode.textContent = 'Auto · ' + profile.totalLeds + ' LEDs';
    } else if (state.animation && state.animation.profileId !== profile.id) {
      el.valMatrixMode.textContent = 'Adapted → ' + profile.totalLeds + ' LEDs';
    } else {
      el.valMatrixMode.textContent = profile.name + ' · ' + profile.totalLeds;
    }
    el.specMatrix.textContent = profile.totalLeds + ' LEDs · ' + profile.shortName;
  }

  function getRenderOptions(overrideSize) {
    return {
      profileId: getEffectiveProfileId(),
      size: overrideSize || state.settings.size,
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
    setStatus('error', statusLabel || 'Could not process JSON');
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

  function getIdleRenderOptions(overrideSize) {
    const opts = getRenderOptions(overrideSize);
    // In Nothing hardware theme, show the faint unpowered physical LED grid when idle so the display isn't a black void
    if (document.documentElement.dataset.theme !== 'glass' && opts.unlitOpacity === 0) {
      opts.unlitOpacity = 0.13;
    }
    return opts;
  }

  function drawIdleMatrix() {
    el.glyphCanvas.width = 466;
    el.glyphCanvas.height = 466;
    NS.renderGlyphFrame(mainCtx, null, getIdleRenderOptions(466));
  }

  function drawActiveFrame() {
    if (!state.animation) {
      drawIdleMatrix();
      return;
    }
    const frame = state.animation.frames[state.activeFrameIndex] || state.animation.frames[0];
    el.glyphCanvas.width = 466;
    el.glyphCanvas.height = 466;
    NS.renderGlyphFrame(mainCtx, getAdaptedFramePixels(frame), getRenderOptions(466));
    el.frameCounter.textContent = (state.activeFrameIndex + 1) + ' / ' + state.animation.frames.length;
  }

  function stopCanvasPlayback() {
    state.canvasPlaying = false;
    if (state.canvasTimer) {
      clearTimeout(state.canvasTimer);
      state.canvasTimer = null;
    }
  }

  function stepCanvasPlayback() {
    if (!state.canvasPlaying || !state.animation || state.animation.frames.length < 2) {
      stopCanvasPlayback();
      return;
    }
    drawActiveFrame();
    updateFilmstripSelection();
    const frame = state.animation.frames[state.activeFrameIndex] || state.animation.frames[0];
    const delayMs = Math.max(16, Math.round(frame.durationMs / (state.settings.speed || 1)));
    state.canvasTimer = setTimeout(function () {
      if (!state.canvasPlaying || !state.animation) return;
      state.activeFrameIndex = (state.activeFrameIndex + 1) % state.animation.frames.length;
      stepCanvasPlayback();
    }, delayMs);
  }

  function startCanvasPlayback() {
    stopCanvasPlayback();
    if (!state.animation || state.animation.frames.length < 2) {
      drawActiveFrame();
      updatePlayPauseIcon();
      return;
    }
    state.canvasPlaying = true;
    stepCanvasPlayback();
    updatePlayPauseIcon();
  }

  function updatePreviewVisibility() {
    const canShowVideo = state.previewMode === 'mp4' && Boolean(state.mp4ObjectUrl) && !state.mp4PlayFailed;
    el.mp4Preview.hidden = !canShowVideo;
    el.glyphCanvas.hidden = canShowVideo;

    el.modeMp4.classList.toggle('active', state.previewMode === 'mp4');
    el.modeFrame.classList.toggle('active', state.previewMode === 'frame');

    if (canShowVideo) {
      stopCanvasPlayback();
      el.mp4Preview.play().catch(function () {});
    } else {
      el.mp4Preview.pause();
      if (state.previewMode === 'mp4' && state.animation && state.animation.frames.length > 1) {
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

  function renderFilmstrip() {
    el.filmstrip.innerHTML = '';
    if (!state.animation) {
      el.filmstripSection.hidden = true;
      return;
    }

    el.filmstripSection.hidden = false;
    el.filmstripMeta.textContent =
      state.animation.frames.length + ' frames · ' + (state.animation.totalDurationMs / 1000).toFixed(2) + 's per loop';

    const thumbRenderOpts = Object.assign({}, getRenderOptions(96), {
      glowStrength: state.settings.showGlow ? state.settings.glowStrength * 0.75 : 0
    });

    state.animation.frames.forEach(function (frame, idx) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'frame-thumb' + (idx === state.activeFrameIndex ? ' active' : '');
      btn.setAttribute('role', 'listitem');
      btn.title = 'Frame ' + (idx + 1) + ' (' + frame.durationMs + 'ms)';

      const c = document.createElement('canvas');
      c.width = 96;
      c.height = 96;
      const cctx = c.getContext('2d', { alpha: false });
      NS.renderGlyphFrame(cctx, getAdaptedFramePixels(frame), thumbRenderOpts);

      const label = document.createElement('span');
      label.textContent = '#' + (idx + 1);

      btn.appendChild(c);
      btn.appendChild(label);
      btn.addEventListener('click', function () {
        state.activeFrameIndex = idx;
        state.previewMode = 'frame';
        updateFilmstripSelection();
        updatePreviewVisibility();
      });

      el.filmstrip.appendChild(btn);
    });
  }

  function updateFilmstripSelection() {
    const thumbs = el.filmstrip.querySelectorAll('.frame-thumb');
    thumbs.forEach(function (node, idx) {
      node.classList.toggle('active', idx === state.activeFrameIndex);
    });
  }

  function updateMetadataCard() {
    if (!state.animation) {
      el.metaCard.hidden = true;
      return;
    }
    const anim = state.animation;
    el.metaCard.hidden = false;
    el.metaTitle.textContent = anim.meta.title || 'Untitled Glyph';
    el.metaFormat.textContent = anim.sourceFormat;
    el.metaDesc.textContent = anim.meta.description || '';
    el.metaAuthor.textContent = anim.meta.author ? 'by ' + anim.meta.author : 'Local JSON';
    const avgMs = Math.round(anim.totalDurationMs / anim.frames.length);
    el.metaFramesInfo.textContent = anim.frames.length + ' frames · ' + avgMs + 'ms/f';
  }

  async function autoBuildMp4() {
    if (!state.animation) return;

    if (state.encodeAbort) {
      state.encodeAbort.abort();
    }
    const controller = new AbortController();
    state.encodeAbort = controller;

    el.encodeOverlay.hidden = false;
    el.encodeOverlayText.textContent = 'Building MP4…';
    el.btnDownloadMp4.disabled = true;
    el.encodeProgressFill.style.width = '6%';
    setStatus('encoding', 'Encoding MP4 frame by frame…');

    try {
      const result = await NS.encodeGlyphToMp4(state.animation, {
        renderOptions: getRenderOptions(),
        loops: state.settings.loops,
        speed: state.settings.speed,
        fps: state.settings.fps,
        quality: state.settings.quality,
        signal: controller.signal,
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
      el.frameCounter.textContent = state.animation.frames.length + ' frames';

      el.btnDownloadMp4.disabled = false;
      el.btnDownloadPng.disabled = false;
      el.btnPlayPause.disabled = false;
      el.downloadMp4Label.textContent = 'Download MP4 (' + formatBytes(result.blob.size) + ')';

      setStatus('ready', 'MP4 Ready · ' + result.width + '×' + result.height + ' · ' + formatBytes(result.blob.size));

      state.previewMode = 'mp4';
      updatePreviewVisibility();
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      console.error('MP4 encode error:', err);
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

  function scheduleRebuild() {
    drawActiveFrame();
    if (!state.animation) return;
    renderFilmstrip();
    if (state.debounceTimer) clearTimeout(state.debounceTimer);
    state.debounceTimer = setTimeout(function () {
      autoBuildMp4();
    }, 180);
  }

  function loadGlyphData(input, fallbackName) {
    showError('');
    try {
      const animation = NS.parseGlyphJson(input, fallbackName);
      state.animation = animation;
      state.activeFrameIndex = 0;
      el.bubbleHardware.classList.remove('is-idle');
      el.bubbleHardware.removeAttribute('title');
      if (el.bubbleNotice) el.bubbleNotice.hidden = true;

      // Always return to Auto on new file load so the matrix automatically adapts to NP(3) or NP(4a) Pro
      state.settings.matrixMode = 'auto';
      syncSegmentedActive(el.segMatrix, 'auto');
      syncMatrixUI();

      // Smart default loop count so short animations loop smoothly on the OPPO Bubble
      const suggestedLoops = animation.totalDurationMs < 700 ? 5 : animation.totalDurationMs < 2000 ? 3 : 1;
      state.settings.loops = suggestedLoops;
      syncSegmentedActive(el.segLoops, String(suggestedLoops));

      updateMetadataCard();
      renderFilmstrip();
      el.btnPlayPause.disabled = false;
      el.btnDownloadPng.disabled = false;
      startCanvasPlayback();
      autoBuildMp4();
    } catch (err) {
      showError(err && err.message ? err.message : 'Invalid Glyph JSON file.');
    }
  }

  function handleFile(file) {
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      showError('Selected file is too large to be a Glyph Matrix JSON.');
      return;
    }
    const baseName = file.name.replace(/\.json$/i, '');
    const reader = new FileReader();
    reader.onload = function () {
      const text = String(reader.result || '').replace(/^\uFEFF/, '');
      loadGlyphData(text, baseName);
    };
    reader.onerror = function () {
      showError('Failed to read the selected file.');
    };
    reader.readAsText(file);
  }

  function downloadMp4() {
    if (!state.mp4Result || !state.mp4ObjectUrl) return;
    const title = state.animation && state.animation.meta ? state.animation.meta.title : 'glyph';
    const filename = sanitizeFilename(title) + '-glyph-bubble.mp4';
    const a = document.createElement('a');
    a.href = state.mp4ObjectUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function downloadPngFrame() {
    if (!state.animation) return;
    const frame = state.animation.frames[state.activeFrameIndex] || state.animation.frames[0];
    const size = state.settings.size;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const cctx = c.getContext('2d', { alpha: false });
    NS.renderGlyphFrame(cctx, getAdaptedFramePixels(frame), getRenderOptions(size));

    const title = state.animation.meta ? state.animation.meta.title : 'glyph';
    const a = document.createElement('a');
    a.href = c.toDataURL('image/png');
    a.download = sanitizeFilename(title) + '-frame-' + (state.activeFrameIndex + 1) + '.png';
    document.body.appendChild(a);
    a.click();
    a.remove();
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

  // Event Wiring
  if (el.btnStageUpload) {
    el.btnStageUpload.addEventListener('click', function () {
      el.fileInput.click();
    });
  }

  if (el.bubbleNotice) {
    el.bubbleNotice.addEventListener('click', function () {
      el.fileInput.click();
    });
  }

  el.bubbleHardware.addEventListener('click', function () {
    if (!state.animation) {
      el.fileInput.click();
    }
  });

  // Question-mark JSON help popover (tap/click toggle + outside/Escape close; desktop hover handled in CSS)
  if (el.btnJsonHelp && el.jsonHelpWrap) {
    function setHelpOpen(open) {
      el.jsonHelpWrap.classList.toggle('is-open', open);
      el.btnJsonHelp.setAttribute('aria-expanded', open ? 'true' : 'false');
    }

    el.btnJsonHelp.addEventListener('click', function (e) {
      e.stopPropagation();
      setHelpOpen(!el.jsonHelpWrap.classList.contains('is-open'));
    });

    document.addEventListener('click', function (e) {
      if (!el.jsonHelpWrap.contains(e.target)) {
        setHelpOpen(false);
      }
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') setHelpOpen(false);
    });
  }

  el.dropzone.addEventListener('click', function () {
    el.fileInput.click();
  });

  el.dropzone.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      el.fileInput.click();
    }
  });

  el.fileInput.addEventListener('change', function () {
    if (el.fileInput.files && el.fileInput.files[0]) {
      handleFile(el.fileInput.files[0]);
      el.fileInput.value = '';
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
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) handleFile(file);
  });

  // Also allow dropping a JSON anywhere on the window
  window.addEventListener('dragover', function (e) { e.preventDefault(); });
  window.addEventListener('drop', function (e) {
    e.preventDefault();
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file && (/\.json$/i.test(file.name) || file.type === 'application/json')) {
      handleFile(file);
    }
  });

  // Paste JSON panel
  el.btnTogglePaste.addEventListener('click', function () {
    el.pasteBox.hidden = !el.pasteBox.hidden;
    if (!el.pasteBox.hidden) el.jsonTextarea.focus();
  });

  el.btnCancelPaste.addEventListener('click', function () {
    el.pasteBox.hidden = true;
  });

  el.btnParsePaste.addEventListener('click', function () {
    loadGlyphData(el.jsonTextarea.value, 'pasted-glyph');
    if (!el.errorBanner.hidden) return;
    el.pasteBox.hidden = true;
  });

  // Preview mode toggle
  el.modeMp4.addEventListener('click', function () {
    state.previewMode = 'mp4';
    updatePreviewVisibility();
  });

  el.modeFrame.addEventListener('click', function () {
    state.previewMode = 'frame';
    updatePreviewVisibility();
  });

  // Play / Pause video (or animated canvas playback fallback)
  el.btnPlayPause.addEventListener('click', function () {
    if (!state.animation) return;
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

  // Download buttons
  el.btnDownloadMp4.addEventListener('click', downloadMp4);
  el.btnDownloadPng.addEventListener('click', downloadPngFrame);

  function syncSliderTrack(input) {
    if (!input) return;
    const min = Number(input.min || 0);
    const max = Number(input.max || 100);
    const val = Number(input.value || 0);
    const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
    input.style.setProperty('--fill', pct.toFixed(1) + '%');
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

  // Look controls
  el.toggleUnlit.addEventListener('change', function () {
    state.settings.showBackgroundMatrix = el.toggleUnlit.checked;
    syncUnlitControlUI();
    scheduleRebuild();
  });

  el.sliderUnlit.addEventListener('input', function () {
    const pct = Number(el.sliderUnlit.value);
    state.settings.unlitOpacity = pct / 100;
    if (!state.settings.showBackgroundMatrix) {
      state.settings.showBackgroundMatrix = true;
    }
    syncUnlitControlUI();
    scheduleRebuild();
  });

  el.toggleGlow.addEventListener('change', function () {
    state.settings.showGlow = el.toggleGlow.checked;
    syncGlowControlUI();
    scheduleRebuild();
  });

  el.sliderGlow.addEventListener('input', function () {
    const pct = Number(el.sliderGlow.value);
    state.settings.glowStrength = pct / 100;
    if (!state.settings.showGlow) {
      state.settings.showGlow = true;
    }
    syncGlowControlUI();
    scheduleRebuild();
  });

  el.btnResetLook.addEventListener('click', function () {
    state.settings.matrixMode = 'auto';
    state.settings.showBackgroundMatrix = false;
    state.settings.unlitOpacity = 0.11;
    state.settings.showGlow = false;
    state.settings.glowStrength = 0.42;
    state.settings.ledShape = 'square';
    syncSegmentedActive(el.segMatrix, 'auto');
    syncMatrixUI();
    el.sliderUnlit.value = '11';
    syncUnlitControlUI();
    el.sliderGlow.value = '42';
    syncGlowControlUI();
    syncSegmentedActive(el.segShape, 'square');
    scheduleRebuild();
  });

  bindSegmented(el.segMatrix, function (val) {
    state.settings.matrixMode = val;
    syncMatrixUI();
    scheduleRebuild();
  });

  bindSegmented(el.segShape, function (val) {
    state.settings.ledShape = val;
    scheduleRebuild();
  });

  bindSegmented(el.segSize, function (val) {
    state.settings.size = Number(val);
    el.specResolution.textContent = val + ' × ' + val + ' OLED';
    scheduleRebuild();
  });

  if (el.segQuality) {
    bindSegmented(el.segQuality, function (val) {
      state.settings.quality = val;
      scheduleRebuild();
    });
  }

  if (el.segFps) {
    bindSegmented(el.segFps, function (val) {
      state.settings.fps = val;
      if (el.valFps) el.valFps.textContent = val === 'auto' ? 'Auto' : val + ' fps';
      scheduleRebuild();
    });
  }

  // Register idle LED pixel ripple hook (sharp stepped ping in Nothing theme, flowy wave in Glass theme)
  NS.renderIdlePixelRipple = function (waveRadius, style) {
    if (state.animation) return false;
    el.glyphCanvas.width = 466;
    el.glyphCanvas.height = 466;
    const opts = getIdleRenderOptions(466);
    const builder = style === 'sharp' ? NS.buildSharpPixelRippleFrame : NS.buildPixelRippleFrame;
    const pixels = waveRadius != null ? builder(opts.profileId, waveRadius) : null;
    NS.renderGlyphFrame(mainCtx, pixels, opts);
    return true;
  };

  window.addEventListener('gb:themechange', function () {
    if (!state.animation) drawIdleMatrix();
  });

  bindSegmented(el.segLoops, function (val) {
    state.settings.loops = Number(val);
    scheduleRebuild();
  });

  bindSegmented(el.segSpeed, function (val) {
    state.settings.speed = Number(val);
    scheduleRebuild();
  });

  // Initial render: show the faint circular matrix on pure black OLED
  syncMatrixUI();
  syncUnlitControlUI();
  syncGlowControlUI();
  drawIdleMatrix();
})(window);
