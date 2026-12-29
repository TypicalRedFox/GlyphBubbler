/**
 * Client-side frame-by-frame MP4 encoder for Nothing Glyph Matrix -> OPPO Bubble.
 *
 * Mobile-hardened encoding pipeline:
 * 1. WebCodecs VideoEncoder (H.264 AVC1) + pure-JS faststart MP4 muxer.
 *    - Tries all supported codec/acceleration combinations with runtime fallback
 *      (handles mobile hardware encoders that reject non-16-aligned dimensions like 466px).
 *    - If 466px fails on every hardware/software WebCodecs encoder, retries at 480px (16-aligned).
 * 2. MediaRecorder (video/mp4) fallback if WebCodecs H.264 is unavailable.
 */
(function (root) {
  const NS = (root.GlyphBubble = root.GlyphBubble || {});
  const MEDIA_TIMESCALE = 90000;

  const AUTO_FPS_CANDIDATES = [1, 2, 4, 5, 8, 10, 12, 15, 20, 24, 25, 30, 50, 60];

  /**
   * Pick the absolute lowest standard integer FPS that represents every frame's duration
   * cleanly without timing drift (e.g. 1 fps for 1s-10s stills, 2 fps for 0.5s steps,
   * 5 fps for 200ms photos, 10 fps for 100ms GIFs, 25 fps for 80ms glyphs, 50 fps for 20ms).
   */
  function pickOptimalFps(frames, speedMultiplier) {
    const scaledDurations = frames.map(function (f) {
      return Math.max(12, Math.round(f.durationMs / speedMultiplier));
    });
    const minDur = Math.min.apply(null, scaledDurations);

    for (let i = 0; i < AUTO_FPS_CANDIDATES.length; i++) {
      const fps = AUTO_FPS_CANDIDATES[i];
      const stepMs = 1000 / fps;
      // Don't pick an FPS slower than the shortest frame
      if (stepMs > minDur + 1.5) continue;

      const fitsAll = scaledDurations.every(function (d) {
        const count = Math.round(d / stepMs);
        return count >= 1 && Math.abs(d - count * stepMs) <= 1.5;
      });
      if (fitsAll) return fps;
    }

    if (minDur < 30) return 60;
    return 30;
  }

  function buildTimeline(frames, loops, speedMultiplier, fps) {
    const frameDurationMs = 1000 / fps;
    const singleLoopEntries = [];
    let cursorMs = 0;

    for (let i = 0; i < frames.length; i++) {
      const durMs = Math.max(12, frames[i].durationMs / speedMultiplier);
      singleLoopEntries.push({
        item: frames[i],
        startMs: cursorMs,
        endMs: cursorMs + durMs
      });
      cursorMs += durMs;
    }

    const singleLoopTotalMs = Math.max(frameDurationMs, cursorMs);
    const totalDurationMs = singleLoopTotalMs * loops;
    const totalVideoFrames = Math.max(1, Math.round(totalDurationMs / frameDurationMs));

    const timeline = [];
    for (let i = 0; i < totalVideoFrames; i++) {
      const tMs = (i * frameDurationMs) % singleLoopTotalMs;
      let chosen = singleLoopEntries[singleLoopEntries.length - 1];
      for (let j = 0; j < singleLoopEntries.length; j++) {
        if (tMs < singleLoopEntries[j].endMs - 0.001) {
          chosen = singleLoopEntries[j];
          break;
        }
      }
      timeline.push(chosen.item);
    }

    return {
      timeline: timeline,
      fps: fps,
      totalDurationMs: totalVideoFrames * frameDurationMs
    };
  }

  async function findSupportedH264Configs(width, height, fps, quality) {
    const mode = quality || 'crisp';
    const isLarge = width > 720 || height > 720;
    const isMed = width > 520 || height > 520;
    const safeFps = Math.max(1, fps || 20);

    let bitrate;
    if (mode === 'compact') {
      bitrate = isLarge ? 3500000 : 1800000;
    } else {
      // Crisp mode: generous Level-4.0-compliant bitrate scaled cleanly for low FPS
      // (~150 KB/frame at 466px, ~250 KB/frame at 720px, ~430 KB/frame at 1080px)
      // so WebCodecs never rejects low-FPS exports while keeping LED edges razor sharp.
      const maxCap = isLarge ? 35000000 : isMed ? 22000000 : 14000000;
      const perFrameBudget = isLarge ? 3500000 : isMed ? 2000000 : 1200000;
      bitrate = Math.min(maxCap, Math.max(4000000, Math.round(safeFps * perFrameBudget)));
    }

    // Crisp prefers software OpenH264 with explicit per-frame QP=4 FIRST because
    // hardware CBR/VBR encoders start Frame 0 at muddy QP 26-28 regardless of target bitrate!
    const codecs =
      mode === 'compact'
        ? isLarge
          ? ['avc1.42E028', 'avc1.4D4028', 'avc1.640028', 'avc1.420028']
          : ['avc1.42E01F', 'avc1.42E028', 'avc1.4D401F', 'avc1.64001F', 'avc1.42001E']
        : ['avc1.640028', 'avc1.4D4028', 'avc1.42E028', 'avc1.64001F', 'avc1.42E01F'];

    const isAligned16 = width % 16 === 0 && height % 16 === 0;
    const accelerations =
      mode === 'crisp'
        ? ['prefer-software', 'no-preference', 'prefer-hardware']
        : isAligned16
          ? ['no-preference', 'prefer-software', 'prefer-hardware']
          : ['prefer-software', 'no-preference', 'prefer-hardware'];

    const profiles =
      mode === 'compact'
        ? [{ latencyMode: 'realtime', bitrateMode: 'variable' }]
        : [
            { latencyMode: 'quality', bitrateMode: 'quantizer', quantizer: 4 },
            { latencyMode: 'realtime', bitrateMode: 'quantizer', quantizer: 4 },
            { latencyMode: 'quality', bitrateMode: 'variable' },
            { latencyMode: 'realtime', bitrateMode: 'variable' }
          ];

    const supported = [];
    const seen = new Set();

    for (let p = 0; p < profiles.length; p++) {
      const prof = profiles[p];
      for (let a = 0; a < accelerations.length; a++) {
        for (let c = 0; c < codecs.length; c++) {
          const config = {
            codec: codecs[c],
            width: width,
            height: height,
            framerate: fps,
            latencyMode: prof.latencyMode,
            bitrateMode: prof.bitrateMode,
            hardwareAcceleration: accelerations[a],
            avc: { format: 'avc' }
          };
          if (prof.bitrateMode !== 'quantizer') {
            config.bitrate = bitrate;
          }
          try {
            const support = await VideoEncoder.isConfigSupported(config);
            if (support && support.supported) {
              const finalCfg = Object.assign({}, support.config || config);
              if (prof.quantizer != null && finalCfg.bitrateMode === 'quantizer') {
                finalCfg._quantizer = prof.quantizer;
              }
              const key =
                finalCfg.codec +
                '|' +
                (finalCfg.hardwareAcceleration || accelerations[a]) +
                '|' +
                (finalCfg.latencyMode || prof.latencyMode) +
                '|' +
                (finalCfg.bitrateMode || prof.bitrateMode) +
                '|' +
                width;
              if (!seen.has(key)) {
                seen.add(key);
                supported.push(finalCfg);
              }
            }
          } catch (err) {
            // Try next codec/acceleration/profile combination
          }
        }
      }
    }
    return supported;
  }

  async function encodeFramesToMp4(frames, options) {
    const opts = options || {};
    const renderOptions = opts.renderOptions || {};
    const renderFrameFn =
      opts.renderFrameFn ||
      function (ctx, frameItem, rOpts) {
        NS.renderGlyphFrame(ctx, frameItem, rOpts);
      };
    const loops = opts.loops || 1;
    const speed = opts.speed || 1;
    const quality = opts.quality || 'crisp'; // 'compact' | 'crisp' | 'lossless'
    const requestedFps = opts.fps && opts.fps !== 'auto' ? Number(opts.fps) : 0;
    const onProgress = opts.onProgress || function () {};
    const signal = opts.signal || null;

    const rawSize = Math.round(renderOptions.size || 466);
    const size = rawSize % 2 === 0 ? rawSize : rawSize + 1;
    const baseRenderOpts = Object.assign({}, renderOptions, { size: size });

    const fps =
      requestedFps > 0
        ? Math.max(1, Math.min(60, Math.round(requestedFps)))
        : pickOptimalFps(frames, speed);
    const built = buildTimeline(frames, loops, speed, fps);

    const candidateSizes = [size];
    if (size % 16 !== 0) {
      candidateSizes.push(Math.ceil(size / 16) * 16);
    }

    const forceJsEncoder =
      quality === 'lossless' ||
      (typeof location !== 'undefined' && /[?&]encoder=js\b/i.test(location.search || ''));

    if (!forceJsEncoder && typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined') {
      for (let sIdx = 0; sIdx < candidateSizes.length; sIdx++) {
        const trySize = candidateSizes[sIdx];
        const tryRenderOpts = Object.assign({}, baseRenderOpts, { size: trySize });
        const configs = await findSupportedH264Configs(trySize, trySize, fps, quality);

        for (let i = 0; i < configs.length; i++) {
          if (signal && signal.aborted) {
            throw new DOMException('Encoding aborted', 'AbortError');
          }
          try {
            return await encodeWithWebCodecs({
              timeline: built.timeline,
              size: trySize,
              fps: fps,
              quality: quality,
              totalDurationMs: built.totalDurationMs,
              config: configs[i],
              renderOptions: tryRenderOpts,
              renderFrameFn: renderFrameFn,
              onProgress: onProgress,
              signal: signal
            });
          } catch (err) {
            if (err && err.name === 'AbortError') throw err;
            console.warn('WebCodecs attempt failed, trying fallback:', configs[i].codec, trySize, err);
          }
        }
      }
    }

    // Universal pure-JS H.264 Constrained Baseline fallback (works on Firefox Android, Desktop Firefox, etc.)
    if (typeof NS.encodeWithJsH264 === 'function') {
      return await NS.encodeWithJsH264({
        timeline: built.timeline,
        size: size,
        fps: fps,
        totalDurationMs: built.totalDurationMs,
        timescale: MEDIA_TIMESCALE,
        renderOptions: baseRenderOpts,
        renderFrameFn: renderFrameFn,
        onProgress: onProgress,
        signal: signal
      });
    }

    return await encodeWithMediaRecorder({
      timeline: built.timeline,
      size: size,
      fps: fps,
      totalDurationMs: built.totalDurationMs,
      renderOptions: baseRenderOpts,
      renderFrameFn: renderFrameFn,
      onProgress: onProgress,
      signal: signal
    });
  }

  async function encodeGlyphToMp4(animation, options) {
    const opts = options || {};
    const renderOptions = opts.renderOptions || {};
    const targetProfileId = renderOptions.profileId || animation.profileId || 'np3';
    const sourceProfileId = animation.profileId || 'np3';

    const adaptedFrames =
      sourceProfileId === targetProfileId
        ? animation.frames
        : animation.frames.map(function (f) {
            return {
              index: f.index,
              durationMs: f.durationMs,
              pixels: NS.resamplePixels(f.pixels, sourceProfileId, targetProfileId),
              colors: f.colors || null
            };
          });

    return await encodeFramesToMp4(
      adaptedFrames,
      Object.assign({}, opts, {
        renderOptions: Object.assign({}, renderOptions, { profileId: targetProfileId }),
        renderFrameFn: function (ctx, frameItem, rOpts) {
          NS.renderGlyphFrame(ctx, frameItem, rOpts);
        }
      })
    );
  }

  async function encodeWithWebCodecs(params) {
    const timeline = params.timeline;
    const size = params.size;
    const fps = params.fps;
    const quality = params.quality || 'crisp';
    const totalDurationMs = params.totalDurationMs;
    const config = params.config;
    const renderOptions = params.renderOptions;
    const onProgress = params.onProgress;
    const signal = params.signal;

    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: false });

    const samples = [];
    let avcC = null;
    let encoderError = null;

    const frameDurationUs = Math.round(1000000 / fps);
    const frameDurationTicks = Math.round(MEDIA_TIMESCALE / fps);

    const encoder = new VideoEncoder({
      output: function (chunk, meta) {
        if (meta && meta.decoderConfig && meta.decoderConfig.description && !avcC) {
          const desc = meta.decoderConfig.description;
          avcC = ArrayBuffer.isView(desc)
            ? new Uint8Array(desc.buffer.slice(desc.byteOffset, desc.byteOffset + desc.byteLength))
            : new Uint8Array(desc.slice(0));
        }
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        samples.push({
          data: data,
          duration: frameDurationTicks,
          isKeyframe: chunk.type === 'key'
        });
      },
      error: function (err) {
        encoderError = err;
      }
    });

    const quantizer = config._quantizer;
    const cleanConfig = Object.assign({}, config);
    delete cleanConfig._quantizer;
    encoder.configure(cleanConfig);

    // Compact: long GOP (~2s) for tiny files.
    // Crisp: force a fresh keyframe on every unique visual frame change to eliminate
    // P-frame ghosting/smearing when sharp LED squares blink on and off!
    const keyframeInterval = Math.max(10, Math.min(fps * 2, 60));
    const intraOnChange = quality === 'crisp';

    try {
      for (let i = 0; i < timeline.length; i++) {
        if (signal && signal.aborted) {
          encoder.close();
          throw new DOMException('Encoding aborted', 'AbortError');
        }
        if (encoderError) throw encoderError;

        while (encoder.encodeQueueSize > 8) {
          await new Promise(function (r) { setTimeout(r, 4); });
          if (encoderError) throw encoderError;
        }

        params.renderFrameFn(ctx, timeline[i], renderOptions);

        const frame = new VideoFrame(canvas, {
          timestamp: i * frameDurationUs,
          duration: frameDurationUs
        });

        const isVisualChange = i === 0 || timeline[i] !== timeline[i - 1];
        const isKey = intraOnChange ? isVisualChange : i === 0 || i % keyframeInterval === 0;
        const encodeOpts =
          quantizer != null
            ? { keyFrame: isKey, avc: { quantizer: quantizer } }
            : { keyFrame: isKey };
        encoder.encode(frame, encodeOpts);
        frame.close();

        if (i % 2 === 0 || i === timeline.length - 1) {
          onProgress({
            progress: ((i + 1) / timeline.length) * 0.9,
            stage: 'Encoding frame ' + (i + 1) + ' / ' + timeline.length
          });
          await new Promise(function (r) { setTimeout(r, 0); });
        }
      }

      onProgress({ progress: 0.94, stage: 'Muxing MP4 container…' });
      await encoder.flush();
    } finally {
      if (encoder.state !== 'closed') {
        encoder.close();
      }
    }

    if (encoderError) throw encoderError;
    if (!samples.length || !avcC) {
      throw new Error('Encoder produced incomplete H.264 stream.');
    }

    const blob = NS.muxH264ToMp4({
      width: size,
      height: size,
      timescale: MEDIA_TIMESCALE,
      avcC: avcC,
      samples: samples
    });

    onProgress({ progress: 1, stage: 'MP4 Ready' });

    return {
      blob: blob,
      mimeType: 'video/mp4',
      width: size,
      height: size,
      fps: fps,
      frameCount: timeline.length,
      durationMs: totalDurationMs,
      engine: 'webcodecs-h264',
      codec: config.codec
    };
  }

  async function encodeWithMediaRecorder(params) {
    const timeline = params.timeline;
    const size = params.size;
    const fps = params.fps;
    const quality = params.quality || 'crisp';
    const totalDurationMs = params.totalDurationMs;
    const renderOptions = params.renderOptions;
    const onProgress = params.onProgress;
    const signal = params.signal;

    if (typeof MediaRecorder === 'undefined') {
      throw new Error('This browser does not support WebCodecs or MediaRecorder MP4 export.');
    }

    const mimeCandidates = [
      'video/mp4;codecs=avc1.42E01E',
      'video/mp4;codecs=avc1',
      'video/mp4'
    ];

    const mimeType = mimeCandidates.find(function (m) {
      return MediaRecorder.isTypeSupported(m);
    });

    if (!mimeType) {
      throw new Error(
        'MP4 export requires Chrome, Edge, or Safari over HTTPS (such as GitHub Pages) or localhost.'
      );
    }

    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { alpha: false });

    params.renderFrameFn(ctx, timeline[0], renderOptions);
    const stream = canvas.captureStream(fps);
    const recorder = new MediaRecorder(stream, {
      mimeType: mimeType,
      videoBitsPerSecond: size > 720 ? 3500000 : 1800000
    });

    const chunks = [];
    recorder.ondataavailable = function (e) {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    const stopped = new Promise(function (resolve, reject) {
      recorder.onstop = resolve;
      recorder.onerror = function (e) { reject(e.error || new Error('MediaRecorder error')); };
    });

    recorder.start();
    const stepMs = 1000 / fps;

    for (let i = 0; i < timeline.length; i++) {
      if (signal && signal.aborted) {
        recorder.stop();
        throw new DOMException('Encoding aborted', 'AbortError');
      }
      params.renderFrameFn(ctx, timeline[i], renderOptions);
      onProgress({
        progress: ((i + 1) / timeline.length) * 0.95,
        stage: 'Recording frame ' + (i + 1) + ' / ' + timeline.length
      });
      await new Promise(function (r) { setTimeout(r, stepMs); });
    }

    recorder.stop();
    await stopped;

    const blob = new Blob(chunks, { type: 'video/mp4' });
    onProgress({ progress: 1, stage: 'MP4 Ready' });

    return {
      blob: blob,
      mimeType: 'video/mp4',
      width: size,
      height: size,
      fps: fps,
      frameCount: timeline.length,
      durationMs: totalDurationMs,
      engine: 'mediarecorder-mp4',
      codec: mimeType
    };
  }

  NS.encodeFramesToMp4 = encodeFramesToMp4;
  NS.encodeGlyphToMp4 = encodeGlyphToMp4;
})(window);
