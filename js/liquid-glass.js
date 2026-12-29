/**
 * ColorOS 17 Liquid Glass + Optical Holographic Prism Refraction
 * - Focused prismatic dispersion + beveled iridescent rim on buttons & controls
 * - Wide, ultra-subtle surface refraction + razor-sharp proximity rainbow edge line on glass divs
 * - Squishy, stretchy liquid-glass indicator pill for segmented controls
 */
(function (root) {
  const BUTTON_SELECTOR = '.btn, .icon-btn, .text-link, .dropzone, .frame-thumb, .seg-btn';
  const SURFACE_SELECTOR = '.stage-card, .panel-card, .topbar, .meta-card, .sub-slider';
  const EDGE_PROXIMITY_PX = 180;

  const tapTimers = new WeakMap();

  function setPointerOpticalVars(el, clientX, clientY, dispersionPx, edgeSpreadPx) {
    const rect = el.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const cx = rect.width * 0.5;
    const cy = rect.height * 0.5;
    const rad = Math.atan2(y - cy, x - cx);
    const deg = (rad * 180) / Math.PI + 90;

    const cos = Math.cos(rad);
    const sin = Math.sin(rad);

    // Surface chromatic dispersion lobes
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

    // Tangential edge spectrum split (spreads rainbow crisply along the nearest border edge)
    if (edgeSpreadPx) {
      const tx = -sin;
      const ty = cos;
      const exC = x + tx * edgeSpreadPx;
      const eyC = y + ty * edgeSpreadPx;
      const exG = x + tx * (edgeSpreadPx * 0.25);
      const eyG = y + ty * (edgeSpreadPx * 0.25);
      const exM = x - tx * edgeSpreadPx;
      const eyM = y - ty * edgeSpreadPx;

      el.style.setProperty('--ex-c', exC.toFixed(1) + 'px');
      el.style.setProperty('--ey-c', eyC.toFixed(1) + 'px');
      el.style.setProperty('--ex-g', exG.toFixed(1) + 'px');
      el.style.setProperty('--ey-g', eyG.toFixed(1) + 'px');
      el.style.setProperty('--ex-m', exM.toFixed(1) + 'px');
      el.style.setProperty('--ey-m', eyM.toFixed(1) + 'px');
    }
  }

  function distanceToRect(rect, clientX, clientY) {
    const dx = Math.max(rect.left - clientX, 0, clientX - rect.right);
    const dy = Math.max(rect.top - clientY, 0, clientY - rect.bottom);
    return Math.hypot(dx, dy);
  }

  function pulseTap(el, clientX, clientY, durationMs) {
    setPointerOpticalVars(el, clientX, clientY, 26, 0);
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
    let activeButtons = new Set();
    let activeSurfaces = new Set();
    let activeEdges = new Set();

    function updateSurfacesAt(clientX, clientY, target, isTouch) {
      // Surface interior glow (only for elements actually containing the pointer)
      const nextSurfaces = new Set();
      let node = target;
      while (node && node !== document.body) {
        if (node.matches && node.matches(SURFACE_SELECTOR)) {
          nextSurfaces.add(node);
        }
        node = node.parentElement;
      }

      // Sharp localized rainbow border edge for all glass divs within proximity (including adjacent edges)
      const allSurfaces = document.querySelectorAll(SURFACE_SELECTOR);
      const nextEdges = new Set();

      for (let i = 0; i < allSurfaces.length; i++) {
        const surf = allSurfaces[i];
        if (surf.hidden) continue;
        const rect = surf.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;

        const dist = distanceToRect(rect, clientX, clientY);
        const inside = nextSurfaces.has(surf);

        if (inside || dist <= EDGE_PROXIMITY_PX) {
          setPointerOpticalVars(surf, clientX, clientY, 88, 48);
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

    document.addEventListener(
      'pointermove',
      function (e) {
        if (e.pointerType === 'touch') return;
        const x = e.clientX;
        const y = e.clientY;

        // 1. Focused holographic prism glow on button under cursor
        const nextButtons = new Set();
        const btn = e.target && e.target.closest ? e.target.closest(BUTTON_SELECTOR) : null;
        if (btn && !btn.disabled) {
          const isDrop = btn.classList.contains('dropzone');
          setPointerOpticalVars(btn, x, y, isDrop ? 46 : 24, 0);
          btn.classList.add('is-glow-active');
          nextButtons.add(btn);
        }
        activeButtons.forEach(function (prevBtn) {
          if (!nextButtons.has(prevBtn)) {
            prevBtn.classList.remove('is-glow-active');
          }
        });
        activeButtons = nextButtons;

        // 2. Wide subtle interior glow + sharp localized rainbow border edge on nearby glass divs
        updateSurfacesAt(x, y, e.target, false);
      },
      { passive: true }
    );

    document.addEventListener(
      'pointerleave',
      function () {
        activeButtons.forEach(function (b) { b.classList.remove('is-glow-active'); });
        activeSurfaces.forEach(function (s) { s.classList.remove('is-surface-glow'); });
        activeEdges.forEach(function (e) { e.classList.remove('is-edge-near'); });
        activeButtons.clear();
        activeSurfaces.clear();
        activeEdges.clear();
      },
      { passive: true }
    );

    document.addEventListener(
      'pointerdown',
      function (e) {
        const x = e.clientX;
        const y = e.clientY;

        const btn = e.target && e.target.closest ? e.target.closest(BUTTON_SELECTOR) : null;
        if (btn && !btn.disabled) {
          pulseTap(btn, x, y, 440);
        }

        updateSurfacesAt(x, y, e.target, e.pointerType === 'touch');
      },
      { passive: true }
    );
  }

  /**
   * Squishy, stretchy Liquid Glass pill indicator for every segmented control (.segmented, .view-toggle).
   */
  function initSegmentedLiquidPills() {
    const groups = document.querySelectorAll('.segmented, .view-toggle');
    const prefersReduced =
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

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

        if (!animate || lastLeft === null || prefersReduced) {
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

        if (dist > 2 && typeof indicator.animate === 'function') {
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
          if (!btn || prefersReduced) return;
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

      requestAnimationFrame(function () {
        updateIndicator(false);
      });
    });
  }

  function boot() {
    initPointerGlow();
    initSegmentedLiquidPills();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(window);
