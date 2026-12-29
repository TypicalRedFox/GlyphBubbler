/**
 * Nothing Glyph Matrix geometries & OLED Canvas renderer for the circular OPPO Bubble display.
 *
 * Supported hardware matrices:
 * - Nothing Phone (3):       25x25 grid, 489 circular micro-LEDs (accepts 489 packed or 625 square)
 * - Nothing Phone (4a) Pro:  13x13 grid, 137 circular mini-LEDs  (accepts 137 packed or 169 square)
 */
(function (root) {
  const NS = (root.GlyphBubble = root.GlyphBubble || {});

  function createProfile(def) {
    const ledCoords = [];
    const gridToLed = new Int16Array(def.gridSize * def.gridSize).fill(-1);
    let idx = 0;

    for (let y = 0; y < def.gridSize; y++) {
      const w = def.rowWidths[y];
      const startX = (def.gridSize - w) / 2;
      for (let i = 0; i < w; i++) {
        const x = startX + i;
        ledCoords.push({ index: idx, x: x, y: y });
        gridToLed[y * def.gridSize + x] = idx;
        idx++;
      }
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
      cornerRatio: def.cornerRatio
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

  function getProfile(profileId) {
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
    unlitOpacity: 0.11,   // Faintly visible background matrix on pure black OLED
    glowStrength: 0.42,   // Subtle micro-LED white diffuser glow
    ledShape: 'rounded',  // 'rounded' | 'circle' | 'square'
    paddingRatio: 0.065,  // Safe circular margin inside the OPPO Bubble bezel
    gamma: 0.85           // Natural luminance lift so mid-brightness pixels read crisply
  };

  /**
   * Resample pixel intensities between matrix profiles (e.g. 489-LED 25x25 <-> 137-LED 13x13)
   * using area-weighted box filtering for centered, clean adaptation.
   */
  function resamplePixels(srcPixels, srcProfileId, dstProfileId) {
    if (!srcPixels || srcProfileId === dstProfileId) return srcPixels;

    const srcProfile = getProfile(srcProfileId);
    const dstProfile = getProfile(dstProfileId);
    const S = srcProfile.gridSize;
    const D = dstProfile.gridSize;

    // Unpack source circular LEDs into SxS 2D grid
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

    // Auto-detect device matrix from first frame and validate all frames match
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
   * Render a single frame onto a 2D canvas context for either Phone (3) [489 LEDs]
   * or Phone (4a) Pro [137 LEDs].
   */
  function renderGlyphFrame(ctx, pixels, userOptions) {
    const opts = Object.assign({}, DEFAULT_RENDER_OPTIONS, userOptions);
    const profile = getProfile(opts.profileId);
    const width = ctx.canvas.width;
    const height = ctx.canvas.height;
    const size = Math.min(width, height);

    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, height);

    const padding = size * opts.paddingRatio;
    const matrixSpan = size - padding * 2;
    const cellStep = matrixSpan / profile.gridSize;
    const gapRatio = opts.gapRatio != null ? opts.gapRatio : profile.gapRatio;
    const ledSize = cellStep * (1 - gapRatio);
    const ledOffset = (cellStep - ledSize) / 2;
    const originX = (width - matrixSpan) / 2;
    const originY = (height - matrixSpan) / 2;

    let radius = 0;
    if (opts.ledShape === 'rounded') {
      radius = ledSize * profile.cornerRatio;
    } else if (opts.ledShape === 'circle') {
      radius = ledSize * 0.5;
    }

    // Pass 1: Faint unlit background matrix across all LED positions for this profile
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

    // Pass 2: Subtle physical micro-LED white glow for active pixels
    const glow = Math.max(0, Math.min(1, opts.glowStrength));
    if (glow > 0.01 && pixels) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < profile.totalLeds; i++) {
        const norm = pixels[i];
        if (!norm || norm <= 0.02) continue;

        const intensity = Math.pow(norm, opts.gamma);
        const coord = profile.ledCoords[i];
        const cx = originX + (coord.x + 0.5) * cellStep;
        const cy = originY + (coord.y + 0.5) * cellStep;
        const haloRadius = ledSize * (0.95 + glow * 0.85);
        const alpha = intensity * glow * 0.3;

        const grad = ctx.createRadialGradient(cx, cy, ledSize * 0.12, cx, cy, haloRadius);
        grad.addColorStop(0, 'rgba(255,255,255,' + alpha.toFixed(4) + ')');
        grad.addColorStop(0.55, 'rgba(255,255,255,' + (alpha * 0.34).toFixed(4) + ')');
        grad.addColorStop(1, 'rgba(255,255,255,0)');

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(cx, cy, haloRadius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // Pass 3: Lit white pixels scaled cleanly from unlit background up to pure #FFFFFF
    if (pixels) {
      for (let i = 0; i < profile.totalLeds; i++) {
        const norm = pixels[i];
        if (!norm || norm <= 0.004) continue;

        const shaped = Math.pow(norm, opts.gamma);
        const whiteVal = Math.min(255, Math.round(unlitVal + (255 - unlitVal) * shaped));
        const coord = profile.ledCoords[i];
        const px = originX + coord.x * cellStep + ledOffset;
        const py = originY + coord.y * cellStep + ledOffset;

        ctx.fillStyle = 'rgb(' + whiteVal + ',' + whiteVal + ',' + whiteVal + ')';
        ctx.beginPath();
        addLedPath(ctx, px, py, ledSize, radius, opts.ledShape);
        ctx.fill();
      }
    }

    ctx.restore();
  }

  NS.MATRIX_PROFILES = MATRIX_PROFILES;
  NS.getProfile = getProfile;
  NS.detectProfileFromPixelCount = detectProfileFromPixelCount;
  NS.resamplePixels = resamplePixels;
  NS.DEFAULT_RENDER_OPTIONS = DEFAULT_RENDER_OPTIONS;
  NS.parseGlyphJson = parseGlyphJson;
  NS.renderGlyphFrame = renderGlyphFrame;

  // Backwards-compatible aliases for Phone (3)
  NS.GRID_SIZE = MATRIX_PROFILES.np3.gridSize;
  NS.ROW_WIDTHS = MATRIX_PROFILES.np3.rowWidths;
  NS.TOTAL_LEDS = MATRIX_PROFILES.np3.totalLeds;
  NS.LED_COORDS = MATRIX_PROFILES.np3.ledCoords;
  NS.GRID_TO_LED = MATRIX_PROFILES.np3.gridToLed;
})(window);
