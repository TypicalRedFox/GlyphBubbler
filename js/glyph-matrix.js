/**
 * Nothing Glyph Matrix geometries & OLED Canvas renderer for the circular OPPO Bubble display.
 *
 * Supports:
 * - Nothing Phone (3):       25x25 grid, 489 circular micro-LEDs
 * - Nothing Phone (4a) Pro:  13x13 grid, 137 circular mini-LEDs
 * - Dynamic circular matrix scaling from 13x13 (137 LEDs) up to 466x466 native OPPO Bubble OLED
 * - Both classic monochrome white LEDs and full RGB color LEDs
 */
(function (root) {
  const NS = (root.GlyphBubble = root.GlyphBubble || {});

  function createProfile(def) {
    const ledCoords = [];
    const gridToLed = new Int16Array(def.gridSize * def.gridSize).fill(-1);
    let idx = 0;

    for (let y = 0; y < def.gridSize; y++) {
      const w = def.rowWidths[y];
      const startX = Math.floor((def.gridSize - w) / 2);
      for (let i = 0; i < w; i++) {
        const x = startX + i;
        ledCoords.push({ index: idx, x: x, y: y });
        gridToLed[y * def.gridSize + x] = idx;
        idx++;
      }
    }

    const halfGrid = def.gridSize * 0.5;
    const inset = (def.gapRatio != null ? def.gapRatio : 0.17) * 0.5;
    let maxCornerDist = halfGrid;
    for (let i = 0; i < ledCoords.length; i++) {
      const c = ledCoords[i];
      const dx = Math.abs(c.x + 0.5 - halfGrid) + (0.5 - inset);
      const dy = Math.abs(c.y + 0.5 - halfGrid) + (0.5 - inset);
      const dist = Math.hypot(dx, dy);
      if (dist > maxCornerDist) maxCornerDist = dist;
    }

    return {
      id: def.id,
      name: def.name,
      shortName: def.shortName,
      gridSize: def.gridSize,
      squareCount: def.gridSize * def.gridSize,
      rowWidths: def.rowWidths,
      totalLeds: idx,
      ledCoords: ledCoords,
      gridToLed: gridToLed,
      gapRatio: def.gapRatio,
      cornerRatio: def.cornerRatio,
      maxCornerDist: maxCornerDist
    };
  }

  const MATRIX_PROFILES = {
    np3: createProfile({
      id: 'np3',
      name: 'Phone (3)',
      shortName: 'NP(3)',
      gridSize: 25,
      rowWidths: [
        7, 11, 15, 17, 19, 21, 21, 23, 23,
        25, 25, 25, 25, 25, 25, 25,
        23, 23, 21, 21, 19, 17, 15, 11, 7
      ],
      gapRatio: 0.17,
      cornerRatio: 0.24
    }),
    np4a: createProfile({
      id: 'np4a',
      name: 'Phone (4a) Pro',
      shortName: 'NP(4a) Pro',
      gridSize: 13,
      rowWidths: [
        5, 9, 11, 11,
        13, 13, 13, 13, 13,
        11, 11, 9, 5
      ],
      gapRatio: 0.17,
      cornerRatio: 0.24
    })
  };

  // Cache for dynamically generated circular matrix profiles (13..75)
  const dynamicProfileCache = {};

  /**
   * Build or fetch a circular matrix profile for any gridSize N (13..75).
   * Exact hardware masks are returned for N=13 (137 LEDs) and N=25 (489 LEDs).
   */
  function getDynamicCircularProfile(gridSize) {
    const N = Math.max(13, Math.round(gridSize));
    if (N === 13) return MATRIX_PROFILES.np4a;
    if (N === 25) return MATRIX_PROFILES.np3;
    if (dynamicProfileCache[N]) return dynamicProfileCache[N];

    const center = (N - 1) / 2;
    const radius = N / 2 + 0.08;
    const rowWidths = [];

    for (let y = 0; y < N; y++) {
      const dy = y - center;
      let count = 0;
      for (let x = 0; x < N; x++) {
        const dx = x - center;
        if (Math.hypot(dx, dy) <= radius) count++;
      }
      // Keep row width parity matching N so each row centers symmetrically
      if (count % 2 !== N % 2 && count > 1) {
        count = Math.min(N, count + 1);
      }
      rowWidths.push(Math.max(1, Math.min(N, count)));
    }

    const prof = createProfile({
      id: 'custom-' + N,
      name: N + '×' + N + ' Matrix',
      shortName: N + '×' + N,
      gridSize: N,
      rowWidths: rowWidths,
      gapRatio: N > 45 ? 0.12 : 0.17,
      cornerRatio: 0.24
    });

    dynamicProfileCache[N] = prof;
    return prof;
  }

  function getProfile(profileId) {
    if (typeof profileId === 'number') {
      return getDynamicCircularProfile(profileId);
    }
    if (typeof profileId === 'string' && profileId.indexOf('custom-') === 0) {
      return getDynamicCircularProfile(Number(profileId.slice(7)) || 25);
    }
    return MATRIX_PROFILES[profileId] || MATRIX_PROFILES.np3;
  }

  function detectProfileFromPixelCount(count) {
    if (count === MATRIX_PROFILES.np3.totalLeds) {
      return { profile: MATRIX_PROFILES.np3, packed: true };
    }
    if (count === MATRIX_PROFILES.np3.squareCount) {
      return { profile: MATRIX_PROFILES.np3, packed: false };
    }
    if (count === MATRIX_PROFILES.np4a.totalLeds) {
      return { profile: MATRIX_PROFILES.np4a, packed: true };
    }
    if (count === MATRIX_PROFILES.np4a.squareCount) {
      return { profile: MATRIX_PROFILES.np4a, packed: false };
    }
    return null;
  }

  const DEFAULT_RENDER_OPTIONS = {
    profileId: 'np3',
    size: 466,            // OPPO Bubble native OLED resolution (466x466)
    unlitOpacity: 0,      // Off by default (toggleable faint background matrix)
    glowStrength: 0,      // Sharp LEDs by default (toggleable LED glow)
    ledShape: 'square',   // Sharp squares by default ('square' | 'rounded' | 'circle')
    paddingRatio: 0.0215, // ~10px circular safety padding at 466px (scales proportionally for 720/1080px)
    gamma: 0.85,          // Natural luminance lift so mid-brightness pixels read crisply
    allowColor: false     // Classic white LEDs by default; true enables full RGB LEDs
  };

  /**
   * Resample monochrome pixel intensities between matrix profiles (e.g. 489-LED <-> 137-LED).
   */
  function resamplePixels(srcPixels, srcProfileId, dstProfileId) {
    if (!srcPixels || srcProfileId === dstProfileId) return srcPixels;

    const srcProfile = getProfile(srcProfileId);
    const dstProfile = getProfile(dstProfileId);
    const S = srcProfile.gridSize;
    const D = dstProfile.gridSize;

    const srcGrid = new Float32Array(S * S);
    for (let i = 0; i < srcProfile.totalLeds; i++) {
      const c = srcProfile.ledCoords[i];
      srcGrid[c.y * S + c.x] = srcPixels[i] || 0;
    }

    const out = new Float32Array(dstProfile.totalLeds);
    const scale = S / D;

    for (let i = 0; i < dstProfile.totalLeds; i++) {
      const dc = dstProfile.ledCoords[i];
      const sx0 = dc.x * scale;
      const sx1 = (dc.x + 1) * scale;
      const sy0 = dc.y * scale;
      const sy1 = (dc.y + 1) * scale;

      const xStart = Math.max(0, Math.floor(sx0));
      const xEnd = Math.min(S - 1, Math.ceil(sx1) - 1);
      const yStart = Math.max(0, Math.floor(sy0));
      const yEnd = Math.min(S - 1, Math.ceil(sy1) - 1);

      let weightedSum = 0;
      let totalArea = 0;

      for (let sy = yStart; sy <= yEnd; sy++) {
        const oy = Math.min(sy + 1, sy1) - Math.max(sy, sy0);
        if (oy <= 0) continue;
        for (let sx = xStart; sx <= xEnd; sx++) {
          const ox = Math.min(sx + 1, sx1) - Math.max(sx, sx0);
          if (ox <= 0) continue;
          const area = ox * oy;
          weightedSum += srcGrid[sy * S + sx] * area;
          totalArea += area;
        }
      }

      out[i] = totalArea > 0 ? Math.max(0, Math.min(1, weightedSum / totalArea)) : 0;
    }

    return out;
  }

  /**
   * Parse a Glyph Matrix JSON string or object and automatically adapt to
   * Nothing Phone (3) [489 / 625] or Nothing Phone (4a) Pro [137 / 169].
   */
  function parseGlyphJson(input, fallbackName) {
    const safeFallback = fallbackName || 'glyph-animation';
    let raw;
    if (typeof input === 'string') {
      const trimmed = input.trim();
      if (!trimmed) {
        throw new Error('JSON input is empty.');
      }
      try {
        raw = JSON.parse(trimmed);
      } catch (err) {
        throw new Error('Invalid JSON syntax: ' + err.message);
      }
    } else if (input && typeof input === 'object') {
      raw = input;
    } else {
      throw new Error('Expected a JSON file or pasted JSON text.');
    }

    let rawFrames = [];
    let meta = {
      title: safeFallback,
      description: '',
      author: '',
      url: '',
      postId: null
    };

    if (Array.isArray(raw)) {
      if (detectProfileFromPixelCount(raw.length)) {
        rawFrames = [{ p: raw, d: 100 }];
      } else if (raw.length > 0 && (Array.isArray(raw[0]) || typeof raw[0] === 'object')) {
        rawFrames = raw.map(function (item) {
          return Array.isArray(item)
            ? { p: item, d: 100 }
            : { p: item.p || item.pixels || item.data || item.frame, d: item.d ?? item.duration ?? 100 };
        });
      }
    } else if (raw && typeof raw === 'object') {
      if (raw.meta && typeof raw.meta === 'object') {
        meta = {
          title: raw.meta.title || raw.title || safeFallback,
          description: raw.meta.description || raw.description || '',
          author: raw.meta.author || raw.author || '',
          url: raw.meta.url || '',
          postId: raw.meta.postId ?? null
        };
      } else if (raw.title) {
        meta.title = String(raw.title);
      }

      if (Array.isArray(raw.frames)) {
        rawFrames = raw.frames.map(function (f) {
          if (Array.isArray(f)) {
            return { p: f, d: raw.d ?? raw.duration ?? 100 };
          }
          return {
            p: f.p || f.pixels || f.data || f.leds,
            d: f.d ?? f.duration ?? f.delay ?? raw.d ?? 100
          };
        });
      } else if (Array.isArray(raw.p || raw.pixels || raw.data)) {
        rawFrames = [{ p: raw.p || raw.pixels || raw.data, d: raw.d ?? raw.duration ?? 100 }];
      }
    }

    if (!rawFrames.length) {
      throw new Error('No frames found. Expected a Glyph JSON with a "frames" array containing "p" pixel data.');
    }

    const firstFrame = rawFrames[0];
    if (!Array.isArray(firstFrame.p)) {
      throw new Error('Frame 1 is missing a valid pixel array ("p").');
    }

    const detected = detectProfileFromPixelCount(firstFrame.p.length);
    if (!detected) {
      throw new Error(
        'Unexpected pixel count (' + firstFrame.p.length + '). Expected 489 or 625 (Phone 3), or 137 or 169 (Phone 4a Pro).'
      );
    }

    const profile = detected.profile;
    const expectedLen = firstFrame.p.length;
    let globalMax = 0;

    for (let f = 0; f < rawFrames.length; f++) {
      const frame = rawFrames[f];
      if (!Array.isArray(frame.p)) {
        throw new Error('Frame ' + (f + 1) + ' is missing a valid pixel array ("p").');
      }
      if (frame.p.length !== expectedLen) {
        throw new Error(
          'Frame ' + (f + 1) + ' has ' + frame.p.length + ' pixels, expected ' + expectedLen + ' to match frame 1.'
        );
      }
      for (let i = 0; i < frame.p.length; i++) {
        const val = Number(frame.p[i]) || 0;
        if (val > globalMax) globalMax = val;
      }
    }

    let scaleMax = 255;
    if (globalMax > 255) {
      scaleMax = 4095;
    } else if (globalMax > 0 && globalMax <= 1) {
      scaleMax = 1;
    }

    const frames = rawFrames.map(function (frame, frameIndex) {
      const src = frame.p;
      const pixels = new Float32Array(profile.totalLeds);

      if (detected.packed) {
        for (let i = 0; i < profile.totalLeds; i++) {
          const v = Number(src[i]) || 0;
          pixels[i] = Math.max(0, Math.min(1, v / scaleMax));
        }
      } else {
        for (let i = 0; i < profile.totalLeds; i++) {
          const coord = profile.ledCoords[i];
          const v = Number(src[coord.y * profile.gridSize + coord.x]) || 0;
          pixels[i] = Math.max(0, Math.min(1, v / scaleMax));
        }
      }

      const durationMs = Math.max(16, Math.round(Number(frame.d) || 80));
      return { index: frameIndex, pixels: pixels, durationMs: durationMs };
    });

    const totalDurationMs = frames.reduce(function (sum, f) { return sum + f.durationMs; }, 0);

    return {
      version: raw.v ?? 1,
      meta: meta,
      profileId: profile.id,
      profile: profile,
      frames: frames,
      totalDurationMs: totalDurationMs,
      sourceFormat: profile.shortName + ' · ' + (detected.packed ? profile.totalLeds + '-LED' : profile.gridSize + '×' + profile.gridSize),
      scaleMax: scaleMax
    };
  }

  function addLedPath(ctx, x, y, size, radius, shape) {
    if (shape === 'circle') {
      const r = size * 0.5;
      ctx.moveTo(x + size, y + r);
      ctx.arc(x + r, y + r, r, 0, Math.PI * 2);
      return;
    }
    if (shape === 'square' || radius <= 0.5) {
      ctx.rect(x, y, size, size);
      return;
    }
    const r = Math.min(radius, size * 0.5);
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + size - r, y);
    ctx.quadraticCurveTo(x + size, y, x + size, y + r);
    ctx.lineTo(x + size, y + size - r);
    ctx.quadraticCurveTo(x + size, y + size, x + size - r, y + size);
    ctx.lineTo(x + r, y + size);
    ctx.quadraticCurveTo(x, y + size, x, y + size - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  /**
   * Render a single discrete LED frame onto a 2D canvas context.
   * Accepts either:
   * - Float32Array (monochrome intensities 0..1)
   * - Frame object { pixels: Float32Array, colors?: Uint8ClampedArray (R,G,B per LED) }
   */
  function renderGlyphFrame(ctx, frameOrPixels, userOptions) {
    const opts = Object.assign({}, DEFAULT_RENDER_OPTIONS, userOptions);
    const profile = getProfile(opts.profileId);
    const width = ctx.canvas.width;
    const height = ctx.canvas.height;
    const size = Math.min(width, height);

    let pixels = null;
    let colors = null;
    if (frameOrPixels) {
      if (frameOrPixels instanceof Float32Array || Array.isArray(frameOrPixels)) {
        pixels = frameOrPixels;
      } else {
        pixels = frameOrPixels.pixels || null;
        colors = frameOrPixels.colors || null;
      }
    }
    const useColor = Boolean(opts.allowColor && colors);

    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, height);

    const marginPx = Math.max(1.5, size * opts.paddingRatio);
    const safeRadius = Math.max(1, size * 0.5 - marginPx);
    const cellStep = safeRadius / (profile.maxCornerDist || profile.gridSize * 0.5);
    const matrixSpan = cellStep * profile.gridSize;
    const gapRatio = opts.gapRatio != null ? opts.gapRatio : profile.gapRatio;
    const ledSize = Math.max(1, cellStep * (1 - gapRatio));
    const ledOffset = (cellStep - ledSize) / 2;
    const originX = (width - matrixSpan) / 2;
    const originY = (height - matrixSpan) / 2;

    let radius = 0;
    if (opts.ledShape === 'rounded') {
      radius = ledSize * profile.cornerRatio;
    } else if (opts.ledShape === 'circle') {
      radius = ledSize * 0.5;
    }

    // Pass 1: Faint unlit background matrix across all LED positions
    const unlitVal = Math.round(Math.max(0, Math.min(0.45, opts.unlitOpacity)) * 255);
    const unlitFill = 'rgb(' + unlitVal + ',' + unlitVal + ',' + Math.min(255, Math.round(unlitVal * 1.06)) + ')';

    if (unlitVal > 0) {
      ctx.fillStyle = unlitFill;
      ctx.beginPath();
      for (let i = 0; i < profile.totalLeds; i++) {
        const coord = profile.ledCoords[i];
        const px = originX + coord.x * cellStep + ledOffset;
        const py = originY + coord.y * cellStep + ledOffset;
        addLedPath(ctx, px, py, ledSize, radius, opts.ledShape);
      }
      ctx.fill();
    }

    // Pass 2: Optional physical micro-LED glow halo for active pixels
    const glow = Math.max(0, Math.min(1, opts.glowStrength));
    if (glow > 0.01 && (pixels || useColor)) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < profile.totalLeds; i++) {
        const norm = pixels ? pixels[i] : 0;
        if (!norm || norm <= 0.02) continue;

        const intensity = Math.pow(norm, opts.gamma);
        const coord = profile.ledCoords[i];
        const cx = originX + (coord.x + 0.5) * cellStep;
        const cy = originY + (coord.y + 0.5) * cellStep;
        const haloRadius = ledSize * (0.95 + glow * 0.85);
        const alpha = intensity * glow * 0.3;

        let gr = 255;
        let gg = 255;
        let gb = 255;
        if (useColor) {
          gr = colors[i * 3];
          gg = colors[i * 3 + 1];
          gb = colors[i * 3 + 2];
        }

        const grad = ctx.createRadialGradient(cx, cy, ledSize * 0.12, cx, cy, haloRadius);
        grad.addColorStop(0, 'rgba(' + gr + ',' + gg + ',' + gb + ',' + alpha.toFixed(4) + ')');
        grad.addColorStop(0.55, 'rgba(' + gr + ',' + gg + ',' + gb + ',' + (alpha * 0.34).toFixed(4) + ')');
        grad.addColorStop(1, 'rgba(' + gr + ',' + gg + ',' + gb + ',0)');

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(cx, cy, haloRadius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // Pass 3: Lit LED pixels (monochrome white or full RGB color)
    if (pixels) {
      for (let i = 0; i < profile.totalLeds; i++) {
        const norm = pixels[i];
        if (!norm || norm <= 0.004) continue;

        const coord = profile.ledCoords[i];
        const px = originX + coord.x * cellStep + ledOffset;
        const py = originY + coord.y * cellStep + ledOffset;

        if (useColor) {
          const r = Math.max(unlitVal, colors[i * 3]);
          const g = Math.max(unlitVal, colors[i * 3 + 1]);
          const b = Math.max(unlitVal, colors[i * 3 + 2]);
          ctx.fillStyle = 'rgb(' + r + ',' + g + ',' + b + ')';
        } else {
          const shaped = Math.pow(norm, opts.gamma);
          const whiteVal = Math.min(255, Math.round(unlitVal + (255 - unlitVal) * shaped));
          ctx.fillStyle = 'rgb(' + whiteVal + ',' + whiteVal + ',' + whiteVal + ')';
        }

        ctx.beginPath();
        addLedPath(ctx, px, py, ledSize, radius, opts.ledShape);
        ctx.fill();
      }
    }

    ctx.restore();
  }

  /**
   * Render a media source frame (canvas/ImageBitmap/HTMLImageElement) onto an OPPO Bubble canvas
   * at ANY circular matrix density from 13x13 (137 LEDs, Phone 4a Pro) through 25x25 (489 LEDs,
   * Phone 3) all the way up to 466x466 native circular OLED!
   */
  const sampleHelperCanvas = document.createElement('canvas');
  const sampleHelperCtx = sampleHelperCanvas.getContext('2d', { willReadFrequently: true });

  function drawMediaFitted(targetCtx, source, dim, fitMode, zoom, offsetX, offsetY) {
    const sw = source.naturalWidth || source.videoWidth || source.width;
    const sh = source.naturalHeight || source.videoHeight || source.height;
    if (!sw || !sh) return;

    targetCtx.save();
    targetCtx.fillStyle = '#000000';
    targetCtx.fillRect(0, 0, dim, dim);

    const scaleBase =
      fitMode === 'contain'
        ? Math.min(dim / sw, dim / sh)
        : Math.max(dim / sw, dim / sh);
    const scale = scaleBase * (zoom || 1);
    const dw = sw * scale;
    const dh = sh * scale;
    const dx = (dim - dw) * 0.5 + (offsetX || 0) * dim;
    const dy = (dim - dh) * 0.5 + (offsetY || 0) * dim;

    targetCtx.imageSmoothingEnabled = true;
    targetCtx.imageSmoothingQuality = 'high';
    targetCtx.drawImage(source, dx, dy, dw, dh);
    targetCtx.restore();
  }

  function applyContrastAndThreshold(r, g, b, contrast, blackCutoff) {
    const c = contrast != null ? contrast : 1;
    const cut = blackCutoff != null ? blackCutoff : 0;

    // Leave pixels completely untouched when contrast=100% and blackCutoff=0%
    if (Math.abs(c - 1) < 1e-4 && cut <= 0) {
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      return {
        lum: Math.max(0, Math.min(1, lum)),
        r: Math.max(0, Math.min(255, Math.round(r))),
        g: Math.max(0, Math.min(255, Math.round(g))),
        b: Math.max(0, Math.min(255, Math.round(b)))
      };
    }

    // Contrast around mid-grey (contrast in 0.5..2.0)
    const rc = Math.max(0, Math.min(255, (r - 128) * c + 128));
    const gc = Math.max(0, Math.min(255, (g - 128) * c + 128));
    const bc = Math.max(0, Math.min(255, (b - 128) * c + 128));
    const lum = (0.299 * rc + 0.587 * gc + 0.114 * bc) / 255;

    if (lum <= cut) {
      return { lum: 0, r: 0, g: 0, b: 0 };
    }
    const normLum = Math.max(0, Math.min(1, (lum - cut) / Math.max(0.01, 1 - cut)));
    const scale = lum > 0.001 ? normLum / lum : 0;
    return {
      lum: normLum,
      r: Math.min(255, Math.round(rc * scale)),
      g: Math.min(255, Math.round(gc * scale)),
      b: Math.min(255, Math.round(bc * scale))
    };
  }

  /**
   * Sample a media image/canvas into a discrete circular matrix frame { pixels, colors, profile }.
   */
  function sampleMediaToMatrixFrame(source, gridSize, mediaOpts) {
    const opts = mediaOpts || {};
    const profile = getDynamicCircularProfile(gridSize);
    const N = profile.gridSize;

    sampleHelperCanvas.width = N;
    sampleHelperCanvas.height = N;
    drawMediaFitted(
      sampleHelperCtx,
      source,
      N,
      opts.fitMode || 'cover',
      opts.zoom || 1,
      opts.offsetX || 0,
      opts.offsetY || 0
    );

    const imgData = sampleHelperCtx.getImageData(0, 0, N, N).data;
    const pixels = new Float32Array(profile.totalLeds);
    const colors = new Uint8ClampedArray(profile.totalLeds * 3);

    for (let i = 0; i < profile.totalLeds; i++) {
      const coord = profile.ledCoords[i];
      const off = (coord.y * N + coord.x) * 4;
      const alpha = imgData[off + 3] / 255;
      const r = imgData[off] * alpha;
      const g = imgData[off + 1] * alpha;
      const b = imgData[off + 2] * alpha;
      const adj = applyContrastAndThreshold(r, g, b, opts.contrast, opts.blackCutoff);
      pixels[i] = adj.lum;
      colors[i * 3] = adj.r;
      colors[i * 3 + 1] = adj.g;
      colors[i * 3 + 2] = adj.b;
    }

    return { pixels: pixels, colors: colors, profile: profile };
  }

  /**
   * Render a media frame at any matrix resolution (13..466).
   * - gridSize <= 65: discrete physical micro-LED matrix (gaps, shapes, faint unlit background, optional glow)
   * - gridSize > 65 (up to 466px native OLED): ultra-fast pixel-grid circular OLED sampling
   */
  function renderMediaMatrixFrame(ctx, source, userOptions) {
    const opts = Object.assign({}, DEFAULT_RENDER_OPTIONS, userOptions);
    const gridSize = Math.max(13, Math.min(466, Math.round(opts.gridSize || 25)));
    const width = ctx.canvas.width;
    const height = ctx.canvas.height;
    const size = Math.min(width, height);

    if (!source) {
      const idleProfile = gridSize <= 65 ? getDynamicCircularProfile(gridSize) : MATRIX_PROFILES.np3;
      renderGlyphFrame(ctx, null, Object.assign({}, opts, { profileId: idleProfile.id }));
      return;
    }

    if (gridSize <= 65) {
      const sampled = sampleMediaToMatrixFrame(source, gridSize, opts);
      renderGlyphFrame(ctx, sampled, Object.assign({}, opts, { profileId: sampled.profile.id }));
      return;
    }

    // High-density matrix / native 466px circular OLED mode
    sampleHelperCanvas.width = gridSize;
    sampleHelperCanvas.height = gridSize;
    drawMediaFitted(
      sampleHelperCtx,
      source,
      gridSize,
      opts.fitMode || 'cover',
      opts.zoom || 1,
      opts.offsetX || 0,
      opts.offsetY || 0
    );

    const img = sampleHelperCtx.getImageData(0, 0, gridSize, gridSize);
    const d = img.data;
    const unlitVal = Math.round(Math.max(0, Math.min(0.45, opts.unlitOpacity)) * 255);
    const allowColor = Boolean(opts.allowColor);
    const contrast = opts.contrast != null ? opts.contrast : 1;
    const cutoff = opts.blackCutoff != null ? opts.blackCutoff : 0;
    const gamma = opts.gamma != null ? opts.gamma : 0.85;

    const half = (gridSize - 1) * 0.5;
    const radSq = Math.pow(gridSize * 0.5, 2);

    for (let y = 0; y < gridSize; y++) {
      const dy = y - half;
      const dySq = dy * dy;
      for (let x = 0; x < gridSize; x++) {
        const dx = x - half;
        const off = (y * gridSize + x) * 4;
        if (dx * dx + dySq > radSq) {
          d[off] = 0;
          d[off + 1] = 0;
          d[off + 2] = 0;
          d[off + 3] = 255;
          continue;
        }
        const alpha = d[off + 3] / 255;
        const adj = applyContrastAndThreshold(
          d[off] * alpha,
          d[off + 1] * alpha,
          d[off + 2] * alpha,
          contrast,
          cutoff
        );

        if (adj.lum <= 0.004) {
          d[off] = unlitVal;
          d[off + 1] = unlitVal;
          d[off + 2] = Math.min(255, Math.round(unlitVal * 1.06));
          d[off + 3] = 255;
        } else if (allowColor) {
          d[off] = Math.max(unlitVal, adj.r);
          d[off + 1] = Math.max(unlitVal, adj.g);
          d[off + 2] = Math.max(unlitVal, adj.b);
          d[off + 3] = 255;
        } else {
          const wv = Math.min(255, Math.round(unlitVal + (255 - unlitVal) * Math.pow(adj.lum, gamma)));
          d[off] = wv;
          d[off + 1] = wv;
          d[off + 2] = wv;
          d[off + 3] = 255;
        }
      }
    }

    sampleHelperCtx.putImageData(img, 0, 0);

    ctx.save();
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, height);

    const padding = Math.max(1.5, size * opts.paddingRatio);
    const span = size - padding * 2;
    const ox = (width - span) * 0.5;
    const oy = (height - span) * 0.5;

    ctx.beginPath();
    ctx.arc(width * 0.5, height * 0.5, span * 0.5, 0, Math.PI * 2);
    ctx.clip();

    // Crisp pixelated scaling below 320, smooth native rendering at 466
    ctx.imageSmoothingEnabled = gridSize >= 320;
    ctx.drawImage(sampleHelperCanvas, ox, oy, span, span);
    ctx.restore();
  }

  /**
   * Build a radial pixel-wave Float32Array for any circular matrix profile.
   * waveRadius in [0..1.35] sweeps a crisp circular pulse from center LEDs to outer ring.
   */
  function buildPixelRippleFrame(profileId, waveRadius) {
    const profile = getProfile(profileId);
    const pixels = new Float32Array(profile.totalLeds);
    const center = (profile.gridSize - 1) * 0.5;
    const maxR = Math.max(1, profile.gridSize * 0.5);
    const bandWidth = profile.gridSize <= 15 ? 0.24 : 0.16;

    // Gentle fade-in at center and fade-out past outer edge
    const envelope =
      waveRadius < 0.1
        ? waveRadius / 0.1
        : waveRadius > 1.05
          ? Math.max(0, 1 - (waveRadius - 1.05) / 0.35)
          : 1;

    const trailRadius = waveRadius - 0.34;
    const trailEnvelope =
      trailRadius < 0
        ? 0
        : trailRadius > 1.0
          ? Math.max(0, 1 - (trailRadius - 1.0) / 0.35)
          : 0.42;

    for (let i = 0; i < profile.totalLeds; i++) {
      const c = profile.ledCoords[i];
      const d = Math.hypot(c.x - center, c.y - center) / maxR;
      const w1 = Math.exp(-Math.pow((d - waveRadius) / bandWidth, 2)) * 0.88 * envelope;
      const w2 =
        trailEnvelope > 0
          ? Math.exp(-Math.pow((d - trailRadius) / (bandWidth * 1.15), 2)) * trailEnvelope
          : 0;
      const val = Math.min(1, Math.max(w1, w2));
      pixels[i] = val > 0.015 ? val : 0;
    }

    return pixels;
  }

  /**
   * Crisp, stepped industrial radar-ring pulse for the Nothing × Teenage Engineering theme.
   * Quantizes the expanding radius onto discrete LED ring steps with zero soft gradient mush.
   */
  function buildSharpPixelRippleFrame(profileId, waveRadius) {
    const profile = getProfile(profileId);
    const pixels = new Float32Array(profile.totalLeds);
    const center = (profile.gridSize - 1) * 0.5;
    const maxR = Math.max(1, profile.gridSize * 0.5);
    const steps = profile.gridSize <= 15 ? 7 : 12;
    const snappedR = Math.floor(waveRadius * steps) / steps;
    const ringThickness = 1 / steps;

    if (snappedR > 1.18) return pixels;

    for (let i = 0; i < profile.totalLeds; i++) {
      const c = profile.ledCoords[i];
      const d = Math.hypot(c.x - center, c.y - center) / maxR;
      const diff = d - snappedR;
      if (Math.abs(diff) <= ringThickness * 0.62) {
        pixels[i] = snappedR > 0.96 ? 0.65 : 1.0;
      } else if (diff < 0 && diff >= -ringThickness * 1.65 && snappedR > ringThickness) {
        pixels[i] = 0.28;
      }
    }

    return pixels;
  }

  NS.MATRIX_PROFILES = MATRIX_PROFILES;
  NS.getProfile = getProfile;
  NS.getDynamicCircularProfile = getDynamicCircularProfile;
  NS.detectProfileFromPixelCount = detectProfileFromPixelCount;
  NS.resamplePixels = resamplePixels;
  NS.DEFAULT_RENDER_OPTIONS = DEFAULT_RENDER_OPTIONS;
  NS.parseGlyphJson = parseGlyphJson;
  NS.renderGlyphFrame = renderGlyphFrame;
  NS.sampleMediaToMatrixFrame = sampleMediaToMatrixFrame;
  NS.renderMediaMatrixFrame = renderMediaMatrixFrame;
  NS.buildPixelRippleFrame = buildPixelRippleFrame;
  NS.buildSharpPixelRippleFrame = buildSharpPixelRippleFrame;

  NS.GRID_SIZE = MATRIX_PROFILES.np3.gridSize;
  NS.ROW_WIDTHS = MATRIX_PROFILES.np3.rowWidths;
  NS.TOTAL_LEDS = MATRIX_PROFILES.np3.totalLeds;
  NS.LED_COORDS = MATRIX_PROFILES.np3.ledCoords;
  NS.GRID_TO_LED = MATRIX_PROFILES.np3.gridToLed;
})(window);
