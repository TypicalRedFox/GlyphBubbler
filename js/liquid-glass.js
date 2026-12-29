/**
 * ColorOS 17 Liquid Glass + High-FPS Holographic Radiant Backdrop
 * - Lightweight 128x128 GPU-upscaled rotating holographic canvas (zero heavy CSS blur filters)
 * - rAF-coalesced pointer tracking (60/120fps, zero layout thrash)
 * - Focused holographic prism hover/tap glow on buttons + sharp proximity rainbow borders on glass divs
 * - Squishy, stretchy liquid-glass indicator pill for segmented controls
 * - Persistent empty-state OPPO Bubble bounce + outward ripples synced with upload prompt highlight
 */
(function (root) {
  const THEME_STORAGE_KEY = 'glyphbubble-theme';
  const BUTTON_SELECTOR = '.btn, .icon-btn, .text-link, .dropzone, .frame-thumb, .seg-btn, .bubble-notice, .nav-pill, .nav-help-btn';
  const SURFACE_SELECTOR = '.stage-card, .panel-card, .topbar, .json-popover';
  const EDGE_PROXIMITY_PX = 180;

  const tapTimers = new WeakMap();

  function getTheme() {
    return document.documentElement.dataset.theme === 'glass' ? 'glass' : 'nothing';
  }

  function isGlassTheme() {
    return getTheme() === 'glass';
  }

  function applyTheme(theme, persist) {
    const next = theme === 'glass' ? 'glass' : 'nothing';
    document.documentElement.dataset.theme = next;
    if (persist) {
      try {
        localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch (e) {}
    }

    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', next === 'glass' ? '#080c16' : '#050505');
    }

    const btn = document.getElementById('btnThemeToggle');
    const label = document.getElementById('themeToggleLabel');
    if (btn) {
      btn.setAttribute('aria-pressed', next === 'glass' ? 'true' : 'false');
      btn.setAttribute(
        'title',
        next === 'glass' ? 'Switch to Nothing industrial theme' : 'Switch to Liquid Glass theme'
      );
    }
    if (label) {
      label.textContent = next === 'glass' ? 'Nothing' : 'Glass';
    }

    window.dispatchEvent(new CustomEvent('gb:themechange', { detail: { theme: next } }));
  }

  function initThemeToggle() {
    let initial = document.documentElement.dataset.theme;
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === 'glass' || saved === 'nothing') initial = saved;
    } catch (e) {}
    applyTheme(initial === 'glass' ? 'glass' : 'nothing', false);

    const btn = document.getElementById('btnThemeToggle');
    if (!btn) return;
    btn.addEventListener('click', function () {
      applyTheme(isGlassTheme() ? 'nothing' : 'glass', true);
    });
  }

  function prefersReducedMotion() {
    return Boolean(
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }

  /**
   * Deep obsidian midnight backdrop for Liquid Glass theme (zero bright pastel wash)
   * so the holographic rainbow prism shimmers on glass tiles, pills, and edges gleam vividly.
   */
  function initHolographicBackdrop() {
    const canvas = document.getElementById('holoBg');
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    const W = 128;
    const H = 128;
    const CX = W * 0.5;
    const CY = H * 0.5;
    const R = W * 0.85;
    canvas.width = W;
    canvas.height = H;

    const FRAME_INTERVAL = 1000 / 20;
    let lastDraw = 0;
    let rafId = null;

    function drawFrame(timeMs) {
      const t = timeMs * 0.001;

      // Rich deep obsidian velvet base (#05070e)
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = '#05070e';
      ctx.fillRect(0, 0, W, H);

      // Whisper-subtle orbiting dark-indigo / obsidian ambient depth so the background stays pitch-dark
      ctx.globalCompositeOperation = 'screen';
      const blobs = [
        { a: t * 0.18, dist: 38, color: 'rgba(34, 58, 118, 0.14)' },
        { a: t * 0.18 + 2.1, dist: 40, color: 'rgba(62, 34, 108, 0.11)' },
        { a: t * 0.18 + 4.2, dist: 36, color: 'rgba(24, 68, 96, 0.11)' }
      ];
      for (let i = 0; i < blobs.length; i++) {
        const b = blobs[i];
        const bx = CX + Math.cos(b.a) * b.dist;
        const by = CY + Math.sin(b.a) * b.dist;
        const rg = ctx.createRadialGradient(bx, by, 4, bx, by, R * 0.72);
        rg.addColorStop(0, b.color);
        rg.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = rg;
        ctx.fillRect(0, 0, W, H);
      }
    }

    function loop(now) {
      if (document.hidden || !isGlassTheme()) {
        rafId = null;
        return;
      }
      if (now - lastDraw >= FRAME_INTERVAL) {
        lastDraw = now;
        drawFrame(now);
      }
      rafId = requestAnimationFrame(loop);
    }

    function syncBackdropLoop() {
      if (!isGlassTheme()) {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        return;
      }
      drawFrame(performance.now());
      if (!prefersReducedMotion() && !document.hidden && !rafId) {
        lastDraw = 0;
        rafId = requestAnimationFrame(loop);
      }
    }

    syncBackdropLoop();
    document.addEventListener('visibilitychange', syncBackdropLoop);
    window.addEventListener('gb:themechange', syncBackdropLoop);
  }

  function setPointerOpticalVars(el, rect, clientX, clientY, dispersionPx, edgeSpreadPx) {
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const cx = rect.width * 0.5;
    const cy = rect.height * 0.5;
    const rad = Math.atan2(y - cy, x - cx);
    const deg = (rad * 180) / Math.PI + 90;

    const cos = Math.cos(rad);
    const sin = Math.sin(rad);

    const shift = dispersionPx || 24;
    const hxC = x + cos * shift;
    const hyC = y + sin * shift;
    const hxM = x - cos * (shift * 0.95) - sin * (shift * 0.45);
    const hyM = y - sin * (shift * 0.95) + cos * (shift * 0.45);
    const hxG = x - sin * (shift * 0.85) + cos * (shift * 0.25);
    const hyG = y + cos * (shift * 0.85) + sin * (shift * 0.25);

    el.style.setProperty('--gx', x.toFixed(1) + 'px');
    el.style.setProperty('--gy', y.toFixed(1) + 'px');
    el.style.setProperty('--gangle', deg.toFixed(1) + 'deg');
    el.style.setProperty('--hx-c', hxC.toFixed(1) + 'px');
    el.style.setProperty('--hy-c', hyC.toFixed(1) + 'px');
    el.style.setProperty('--hx-m', hxM.toFixed(1) + 'px');
    el.style.setProperty('--hy-m', hyM.toFixed(1) + 'px');
    el.style.setProperty('--hx-g', hxG.toFixed(1) + 'px');
    el.style.setProperty('--hy-g', hyG.toFixed(1) + 'px');

    if (edgeSpreadPx) {
      const tx = -sin;
      const ty = cos;
      el.style.setProperty('--ex-c', (x + tx * edgeSpreadPx).toFixed(1) + 'px');
      el.style.setProperty('--ey-c', (y + ty * edgeSpreadPx).toFixed(1) + 'px');
      el.style.setProperty('--ex-g', (x + tx * (edgeSpreadPx * 0.25)).toFixed(1) + 'px');
      el.style.setProperty('--ey-g', (y + ty * (edgeSpreadPx * 0.25)).toFixed(1) + 'px');
      el.style.setProperty('--ex-m', (x - tx * edgeSpreadPx).toFixed(1) + 'px');
      el.style.setProperty('--ey-m', (y - ty * edgeSpreadPx).toFixed(1) + 'px');
    }
  }

  function distanceToRect(rect, clientX, clientY) {
    const dx = Math.max(rect.left - clientX, 0, clientX - rect.right);
    const dy = Math.max(rect.top - clientY, 0, clientY - rect.bottom);
    return Math.hypot(dx, dy);
  }

  function pulseTap(el, clientX, clientY, durationMs) {
    setPointerOpticalVars(el, el.getBoundingClientRect(), clientX, clientY, 26, 0);
    el.classList.add('is-glow-active', 'is-tapping');
    const prev = tapTimers.get(el);
    if (prev) clearTimeout(prev);

    const timer = setTimeout(function () {
      el.classList.remove('is-tapping');
      if (window.matchMedia && window.matchMedia('(hover: none)').matches) {
        el.classList.remove('is-glow-active');
      }
    }, durationMs || 420);
    tapTimers.set(el, timer);
  }

  function initPointerGlow() {
    const surfaces = Array.prototype.slice.call(document.querySelectorAll(SURFACE_SELECTOR));
    let activeButtons = new Set();
    let activeSurfaces = new Set();
    let activeEdges = new Set();

    let pendingMove = null;
    let moveRaf = null;

    function processSurfaces(clientX, clientY, target, isTouch) {
      const nextSurfaces = new Set();
      let node = target;
      while (node && node !== document.body) {
        if (node.matches && node.matches(SURFACE_SELECTOR)) {
          nextSurfaces.add(node);
        }
        node = node.parentElement;
      }

      const nextEdges = new Set();

      for (let i = 0; i < surfaces.length; i++) {
        const surf = surfaces[i];
        if (surf.hidden) continue;
        const rect = surf.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;

        const dist = distanceToRect(rect, clientX, clientY);
        const inside = nextSurfaces.has(surf);

        if (inside || dist <= EDGE_PROXIMITY_PX) {
          setPointerOpticalVars(surf, rect, clientX, clientY, 88, 48);
          surf.classList.add('is-edge-near');
          nextEdges.add(surf);

          if (inside) {
            surf.classList.add('is-surface-glow');
          }

          if (isTouch) {
            const prev = tapTimers.get(surf);
            if (prev) clearTimeout(prev);
            tapTimers.set(
              surf,
              setTimeout(function () {
                surf.classList.remove('is-surface-glow', 'is-edge-near');
              }, 560)
            );
          }
        }
      }

      if (!isTouch) {
        activeSurfaces.forEach(function (prevSurf) {
          if (!nextSurfaces.has(prevSurf)) {
            prevSurf.classList.remove('is-surface-glow');
          }
        });
        activeEdges.forEach(function (prevEdge) {
          if (!nextEdges.has(prevEdge)) {
            prevEdge.classList.remove('is-edge-near');
          }
        });
        activeSurfaces = nextSurfaces;
        activeEdges = nextEdges;
      }
    }

    function clearAllGlows() {
      pendingMove = null;
      activeButtons.forEach(function (b) { b.classList.remove('is-glow-active', 'is-tapping'); });
      activeSurfaces.forEach(function (s) { s.classList.remove('is-surface-glow'); });
      activeEdges.forEach(function (e) { e.classList.remove('is-edge-near'); });
      activeButtons.clear();
      activeSurfaces.clear();
      activeEdges.clear();
    }

    function flushPointerMove() {
      moveRaf = null;
      if (!pendingMove || !isGlassTheme()) return;
      const x = pendingMove.x;
      const y = pendingMove.y;
      const target = pendingMove.target;
      pendingMove = null;

      const nextButtons = new Set();
      const btn = target && target.closest ? target.closest(BUTTON_SELECTOR) : null;
      if (btn && !btn.disabled) {
        const isDrop = btn.classList.contains('dropzone');
        setPointerOpticalVars(btn, btn.getBoundingClientRect(), x, y, isDrop ? 46 : 24, 0);
        btn.classList.add('is-glow-active');
        nextButtons.add(btn);
      }
      activeButtons.forEach(function (prevBtn) {
        if (!nextButtons.has(prevBtn)) {
          prevBtn.classList.remove('is-glow-active');
        }
      });
      activeButtons = nextButtons;

      processSurfaces(x, y, target, false);
    }

    document.addEventListener(
      'pointermove',
      function (e) {
        if (e.pointerType === 'touch' || !isGlassTheme()) return;
        pendingMove = { x: e.clientX, y: e.clientY, target: e.target };
        if (!moveRaf) {
          moveRaf = requestAnimationFrame(flushPointerMove);
        }
      },
      { passive: true }
    );

    document.addEventListener('pointerleave', clearAllGlows, { passive: true });
    window.addEventListener('gb:themechange', function () {
      if (!isGlassTheme()) clearAllGlows();
    });

    document.addEventListener(
      'pointerdown',
      function (e) {
        if (!isGlassTheme()) return;
        const x = e.clientX;
        const y = e.clientY;

        const btn = e.target && e.target.closest ? e.target.closest(BUTTON_SELECTOR) : null;
        if (btn && !btn.disabled) {
          pulseTap(btn, x, y, 440);
        }

        processSurfaces(x, y, e.target, e.pointerType === 'touch');
      },
      { passive: true }
    );
  }

  /**
   * Persistent OPPO Bubble empty-state ripple:
   * 1. Sweeps a radial light wave directly through the OPPO Bubble LED matrix pixels (center -> rim)
   * 2. Hands off seamlessly to the pearl-white Bubble bounce + outward background ripples
   * 3. Smoothly highlights the prompt pill above the Bubble as the ripple reaches it
   */
  function initIdleBubbleRipple() {
    const bubbleWrap = document.getElementById('bubbleWrap');
    const bubbleHardware = document.getElementById('bubbleHardware');
    const bubbleNotice = document.getElementById('bubbleNotice');
    if (!bubbleWrap || !bubbleHardware || !bubbleNotice) return;

    const INITIAL_DELAY_MS = 2200;
    const REPEAT_DELAY_MS = 4800;
    const PIXEL_WAVE_DURATION_MS = 860;

    let cycleTimer = null;
    let handoffTimer = null;
    let promptOnTimer = null;
    let promptOffTimer = null;
    let rippleEndTimer = null;
    let pixelWaveRaf = null;

    function isWaitingForGlyph() {
      return (
        !prefersReducedMotion() &&
        !document.hidden &&
        bubbleHardware.classList.contains('is-idle') &&
        !bubbleNotice.hidden
      );
    }

    function clearRippleTimers() {
      if (pixelWaveRaf) cancelAnimationFrame(pixelWaveRaf);
      if (handoffTimer) clearTimeout(handoffTimer);
      if (promptOnTimer) clearTimeout(promptOnTimer);
      if (promptOffTimer) clearTimeout(promptOffTimer);
      if (rippleEndTimer) clearTimeout(rippleEndTimer);
      pixelWaveRaf = null;
      handoffTimer = null;
      promptOnTimer = null;
      promptOffTimer = null;
      rippleEndTimer = null;
    }

    function runPixelMatrixWave() {
      const NS = root.GlyphBubble;
      if (!NS || typeof NS.renderIdlePixelRipple !== 'function') return;

      const sharpMode = !isGlassTheme();
      const durationMs = sharpMode ? 620 : PIXEL_WAVE_DURATION_MS;
      const start = performance.now();

      function step(now) {
        if (!isWaitingForGlyph()) {
          pixelWaveRaf = null;
          return;
        }
        const t = Math.min(1, (now - start) / durationMs);
        const eased = sharpMode ? t : 1 - Math.pow(1 - t, 1.85);
        const radius = eased * (sharpMode ? 1.24 : 1.42);
        NS.renderIdlePixelRipple(radius, sharpMode ? 'sharp' : 'smooth');

        if (t < 1) {
          pixelWaveRaf = requestAnimationFrame(step);
        } else {
          pixelWaveRaf = null;
          NS.renderIdlePixelRipple(null, sharpMode ? 'sharp' : 'smooth');
        }
      }
      pixelWaveRaf = requestAnimationFrame(step);
    }

    function triggerRippleWave() {
      if (!isWaitingForGlyph()) return;

      const sharpMode = !isGlassTheme();
      clearRippleTimers();
      bubbleWrap.classList.remove('is-rippling');
      bubbleNotice.classList.remove('is-prompt-highlight');
      void bubbleWrap.offsetWidth;

      // Phase 1: Ripple through the LED pixels from center outward
      runPixelMatrixWave();

      // Phase 2: Hand off to outward rings (sharp radar hairlines in Nothing, flowy ripples + bounce in Glass)
      handoffTimer = setTimeout(function () {
        if (!isWaitingForGlyph()) return;
        bubbleWrap.classList.add('is-rippling');
      }, sharpMode ? 360 : 420);

      // Phase 3: Highlight the prompt pill right as the ring reaches it
      promptOnTimer = setTimeout(function () {
        if (!isWaitingForGlyph()) return;
        bubbleNotice.classList.add('is-prompt-highlight');
      }, sharpMode ? 520 : 760);

      promptOffTimer = setTimeout(function () {
        bubbleNotice.classList.remove('is-prompt-highlight');
      }, sharpMode ? 1480 : 2180);

      rippleEndTimer = setTimeout(function () {
        bubbleWrap.classList.remove('is-rippling');
        scheduleNext(REPEAT_DELAY_MS);
      }, sharpMode ? 1950 : 2750);
    }

    function scheduleNext(delayMs) {
      if (cycleTimer) clearTimeout(cycleTimer);
      if (!isWaitingForGlyph()) return;
      cycleTimer = setTimeout(triggerRippleWave, delayMs);
    }

    function stopRippleCompletely() {
      if (cycleTimer) clearTimeout(cycleTimer);
      clearRippleTimers();
      bubbleWrap.classList.remove('is-rippling');
      bubbleNotice.classList.remove('is-prompt-highlight');
      const NS = root.GlyphBubble;
      if (NS && typeof NS.renderIdlePixelRipple === 'function' && bubbleHardware.classList.contains('is-idle')) {
        NS.renderIdlePixelRipple(null);
      }
    }

    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && isWaitingForGlyph()) {
        scheduleNext(INITIAL_DELAY_MS);
      } else if (cycleTimer) {
        clearTimeout(cycleTimer);
      }
    });

    window.addEventListener('gb:themechange', function () {
      stopRippleCompletely();
      if (isWaitingForGlyph()) {
        scheduleNext(1400);
      }
    });

    const mo = new MutationObserver(function () {
      if (!bubbleHardware.classList.contains('is-idle')) {
        stopRippleCompletely();
      }
    });
    mo.observe(bubbleHardware, { attributes: true, attributeFilter: ['class'] });

    scheduleNext(INITIAL_DELAY_MS);
  }

  /**
   * Squishy, stretchy Liquid Glass pill indicator for every segmented control (.segmented, .view-toggle).
   */
  function initSegmentedLiquidPills() {
    const groups = document.querySelectorAll('.segmented, .view-toggle');
    const reduced = prefersReducedMotion();

    groups.forEach(function (group) {
      let indicator = group.querySelector('.seg-indicator');
      if (!indicator) {
        indicator = document.createElement('span');
        indicator.className = 'seg-indicator';
        indicator.setAttribute('aria-hidden', 'true');
        group.insertBefore(indicator, group.firstChild);
      }

      let lastLeft = null;
      let jellyAnim = null;

      function updateIndicator(animate) {
        const activeBtn = group.querySelector('.seg-btn.active');
        if (!activeBtn) {
          indicator.style.opacity = '0';
          return;
        }

        const left = activeBtn.offsetLeft;
        const top = activeBtn.offsetTop;
        const width = activeBtn.offsetWidth;
        const height = activeBtn.offsetHeight;

        if (width === 0 || height === 0) return;

        indicator.style.opacity = '1';
        indicator.style.top = top + 'px';
        indicator.style.height = height + 'px';

        if (!animate || lastLeft === null || reduced) {
          indicator.style.transition = 'none';
          indicator.style.left = left + 'px';
          indicator.style.width = width + 'px';
          void indicator.offsetWidth;
          indicator.style.transition = '';
          lastLeft = left;
          return;
        }

        const dist = Math.abs(left - lastLeft);
        indicator.style.left = left + 'px';
        indicator.style.width = width + 'px';

        if (isGlassTheme() && dist > 2 && typeof indicator.animate === 'function') {
          if (jellyAnim) jellyAnim.cancel();
          const stretchFactor = Math.min(1.3, 1.14 + (dist / Math.max(width, 60)) * 0.08);
          const squishY = Math.max(0.78, 1 - (stretchFactor - 1) * 0.65);

          jellyAnim = indicator.animate(
            [
              { transform: 'scaleX(1) scaleY(1)' },
              { transform: 'scaleX(' + stretchFactor.toFixed(3) + ') scaleY(' + squishY.toFixed(3) + ')', offset: 0.34 },
              { transform: 'scaleX(0.94) scaleY(1.06)', offset: 0.72 },
              { transform: 'scaleX(1.015) scaleY(0.99)', offset: 0.88 },
              { transform: 'scaleX(1) scaleY(1)' }
            ],
            {
              duration: 440,
              easing: 'cubic-bezier(0.22, 1, 0.36, 1)'
            }
          );
        }

        lastLeft = left;
      }

      group.addEventListener(
        'pointerdown',
        function (e) {
          const btn = e.target && e.target.closest ? e.target.closest('.seg-btn') : null;
          if (!btn || reduced || !isGlassTheme()) return;
          group.classList.add('is-squishing');
        },
        { passive: true }
      );

      ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (ev) {
        group.addEventListener(
          ev,
          function () {
            group.classList.remove('is-squishing');
          },
          { passive: true }
        );
      });

      const mo = new MutationObserver(function () {
        updateIndicator(true);
      });
      mo.observe(group, {
        subtree: true,
        attributes: true,
        attributeFilter: ['class']
      });

      if (typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver(function () {
          updateIndicator(false);
        });
        ro.observe(group);
      }

      window.addEventListener('gb:themechange', function () {
        requestAnimationFrame(function () {
          updateIndicator(false);
        });
      });

      requestAnimationFrame(function () {
        updateIndicator(false);
      });
    });
  }

  /**
   * Touch-safe horizontal-intent guard for all <input type="range"> sliders on mobile.
   * Prevents vertical page scrolls or accidental thumb taps from moving sliders;
   * only adjusts the slider when the user intentionally drags horizontally across its axis.
   */
  function initTouchSafeSliders() {
    const sliders = document.querySelectorAll('input[type="range"]');

    sliders.forEach(function (slider) {
      let touchId = null;
      let startX = 0;
      let startY = 0;
      let startValue = slider.value;
      let lockedAxis = null; // null | 'x' | 'y'
      let syntheticUpdate = false;

      function snapValueFromClientX(clientX) {
        const rect = slider.getBoundingClientRect();
        const min = Number(slider.min || 0);
        const max = Number(slider.max || 100);
        const step = Number(slider.step || 1);
        const thumbPad = 11;
        const usableW = Math.max(1, rect.width - thumbPad * 2);
        const ratio = Math.max(0, Math.min(1, (clientX - rect.left - thumbPad) / usableW));
        const raw = min + ratio * (max - min);
        const snapped = Math.round((raw - min) / step) * step + min;
        const clamped = Math.max(min, Math.min(max, snapped));
        // Avoid floating point noise like 1.5000000000000002
        const decimals = (String(step).split('.')[1] || '').length;
        return Number(clamped.toFixed(decimals));
      }

      // Suppress browser's immediate jump-on-touchstart before horizontal intent is confirmed
      slider.addEventListener(
        'input',
        function (e) {
          if (touchId !== null && lockedAxis !== 'x' && !syntheticUpdate) {
            slider.value = startValue;
            e.stopImmediatePropagation();
          }
        },
        true
      );

      slider.addEventListener(
        'touchstart',
        function (e) {
          if (slider.disabled || e.touches.length !== 1) return;
          const t = e.touches[0];
          touchId = t.identifier;
          startX = t.clientX;
          startY = t.clientY;
          startValue = slider.value;
          lockedAxis = null;
        },
        { passive: true }
      );

      slider.addEventListener(
        'touchmove',
        function (e) {
          if (touchId === null) return;
          let t = null;
          for (let i = 0; i < e.touches.length; i++) {
            if (e.touches[i].identifier === touchId) {
              t = e.touches[i];
              break;
            }
          }
          if (!t) return;

          const dx = Math.abs(t.clientX - startX);
          const dy = Math.abs(t.clientY - startY);

          if (lockedAxis === null) {
            if (dx < 8 && dy < 8) return;
            if (dx > dy * 1.25) {
              lockedAxis = 'x';
              slider.classList.add('is-slider-dragging');
            } else {
              lockedAxis = 'y';
              slider.value = startValue;
              return;
            }
          }

          if (lockedAxis === 'x') {
            e.preventDefault();
            const nextVal = String(snapValueFromClientX(t.clientX));
            if (slider.value !== nextVal) {
              syntheticUpdate = true;
              slider.value = nextVal;
              slider.dispatchEvent(new Event('input', { bubbles: true }));
              syntheticUpdate = false;
            }
          }
        },
        { passive: false }
      );

      function endTouch() {
        if (touchId === null) return;
        if (lockedAxis !== 'x') {
          slider.value = startValue;
        }
        touchId = null;
        lockedAxis = null;
        slider.classList.remove('is-slider-dragging');
      }

      slider.addEventListener('touchend', endTouch, { passive: true });
      slider.addEventListener('touchcancel', endTouch, { passive: true });
    });
  }

  /**
   * Floating Liquid Glass Tooltips for `.tip-btn[data-tip]` buttons.
   * Rendered in a document.body portal so tooltips are never clipped by card overflow
   * and stay cleanly inside the viewport on both desktop hover and mobile tap.
   */
  function initControlTooltips() {
    const triggers = document.querySelectorAll('.tip-btn[data-tip]');
    if (!triggers.length) return;

    const tipEl = document.createElement('div');
    tipEl.className = 'gb-tooltip';
    tipEl.setAttribute('role', 'tooltip');
    tipEl.hidden = true;
    document.body.appendChild(tipEl);

    let activeTrigger = null;
    let pinnedByClick = false;
    let hideTimer = null;

    function positionTooltip(trigger) {
      const rect = trigger.getBoundingClientRect();
      const pad = 12;
      const tipW = tipEl.offsetWidth;
      const tipH = tipEl.offsetHeight;

      let left = rect.left + rect.width * 0.5 - tipW * 0.5;
      left = Math.max(pad, Math.min(window.innerWidth - tipW - pad, left));

      let top = rect.top - tipH - 10;
      let placeBelow = false;
      if (top < pad) {
        top = rect.bottom + 10;
        placeBelow = true;
      }

      tipEl.style.left = Math.round(left) + 'px';
      tipEl.style.top = Math.round(top) + 'px';
      tipEl.dataset.placement = placeBelow ? 'bottom' : 'top';

      // Align little arrow directly with the ? icon center
      const arrowX = Math.max(14, Math.min(tipW - 14, rect.left + rect.width * 0.5 - left));
      tipEl.style.setProperty('--arrow-x', Math.round(arrowX) + 'px');
    }

    function showTip(trigger, isClick) {
      if (hideTimer) {
        clearTimeout(hideTimer);
        hideTimer = null;
      }
      const text = trigger.getAttribute('data-tip');
      if (!text) return;

      if (activeTrigger && activeTrigger !== trigger) {
        activeTrigger.classList.remove('is-tip-open');
        activeTrigger.setAttribute('aria-expanded', 'false');
      }

      activeTrigger = trigger;
      if (isClick) pinnedByClick = true;

      tipEl.textContent = text;
      tipEl.hidden = false;
      tipEl.classList.remove('is-visible');
      positionTooltip(trigger);
      void tipEl.offsetWidth;
      tipEl.classList.add('is-visible');

      trigger.classList.add('is-tip-open');
      trigger.setAttribute('aria-expanded', 'true');
    }

    function hideTip(immediate) {
      if (hideTimer) clearTimeout(hideTimer);
      if (activeTrigger) {
        activeTrigger.classList.remove('is-tip-open');
        activeTrigger.setAttribute('aria-expanded', 'false');
      }
      activeTrigger = null;
      pinnedByClick = false;
      tipEl.classList.remove('is-visible');
      if (immediate) {
        tipEl.hidden = true;
      } else {
        hideTimer = setTimeout(function () {
          if (!activeTrigger) tipEl.hidden = true;
        }, 180);
      }
    }

    triggers.forEach(function (btn) {
      btn.setAttribute('aria-expanded', 'false');

      btn.addEventListener('mouseenter', function () {
        if (window.matchMedia && window.matchMedia('(hover: none)').matches) return;
        if (!pinnedByClick) showTip(btn, false);
      });

      btn.addEventListener('mouseleave', function () {
        if (!pinnedByClick && activeTrigger === btn) {
          hideTip(false);
        }
      });

      btn.addEventListener('focus', function () {
        if (!pinnedByClick) showTip(btn, false);
      });

      btn.addEventListener('blur', function () {
        if (!pinnedByClick && activeTrigger === btn) {
          hideTip(false);
        }
      });

      btn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        if (activeTrigger === btn && pinnedByClick) {
          hideTip(false);
        } else {
          showTip(btn, true);
        }
      });
    });

    document.addEventListener('click', function (e) {
      if (!activeTrigger) return;
      if (e.target === tipEl || tipEl.contains(e.target)) return;
      if (e.target && e.target.closest && e.target.closest('.tip-btn')) return;
      hideTip(false);
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && activeTrigger) hideTip(false);
    });

    window.addEventListener(
      'scroll',
      function () {
        if (activeTrigger) {
          if (pinnedByClick) {
            positionTooltip(activeTrigger);
          } else {
            hideTip(true);
          }
        }
      },
      { passive: true }
    );

    window.addEventListener('resize', function () {
      if (activeTrigger) positionTooltip(activeTrigger);
    });
  }

  function boot() {
    initThemeToggle();
    initHolographicBackdrop();
    initPointerGlow();
    initSegmentedLiquidPills();
    initIdleBubbleRipple();
    initTouchSafeSliders();
    initControlTooltips();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(window);
