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

  function pickOptimalFps(frames, speedMultiplier) {
    const scaledDurations = frames.map(function (f) {
      return Math.max(12, Math.round(f.durationMs / speedMultiplier));
    });
    const minDur = Math.min.apply(null, scaledDurations);

    if (minDur >= 40 && scaledDurations.every(function (d) { return d % 40 === 0; })) return 25;
    if (scaledDurations.every(function (d) { return d % 20 === 0; })) return 50;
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
        pixels: frames[i].pixels,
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
      timeline.push(chosen.pixels);
    }

    return {
      timeline: timeline,
      fps: fps,
      totalDurationMs: totalVideoFrames * frameDurationMs
    };
  }

  async function findSupportedH264Configs(width, height, fps) {
    const isLarge = width > 720 || height > 720;
    const bitrate = isLarge ? 3500000 : 1800000;

    // Prefer Constrained Baseline (zero B-frames, universal Android/OPPO/iOS playback)
    const codecs = isLarge
      ? ['avc1.42E028', 'avc1.4D4028', 'avc1.640028', 'avc1.420028']
      : ['avc1.42E01F', 'avc1.42E028', 'avc1.4D401F', 'avc1.64001F', 'avc1.42001E'];

    // Prefer software first for non-16-aligned dimensions (like 466px) so mobile hardware
    // encoders that reject odd macroblock alignment don't stall before falling back.
    const isAligned16 = width % 16 === 0 && height % 16 === 0;
    const accelerations = isAligned16
      ? ['no-preference', 'prefer-software', 'prefer-hardware']
      : ['prefer-software', 'no-preference', 'prefer-hardware'];

    const supported = [];
    const seen = new Set();

    for (let c = 0; c < codecs.length; c++) {
      for (let a = 0; a < accelerations.length; a++) {
        const config = {
          codec: codecs[c],
          width: width,
          height: height,
          bitrate: bitrate,
          framerate: fps,
          latencyMode: 'realtime',
          hardwareAcceleration: accelerations[a],
          avc: { format: 'avc' }
        };
        try {
          const support = await VideoEncoder.isConfigSupported(config);
          if (support && support.supported) {
            const finalCfg = support.config || config;
            const key = finalCfg.codec + '|' + (finalCfg.hardwareAcceleration || accelerations[a]) + '|' + width;
            if (!seen.has(key)) {
              seen.add(key);
              supported.push(finalCfg);
            }
          }
        } catch (err) {
          // Try next codec/acceleration combination
        }
      }
    }
    return supported;
  }

  async function encodeGlyphToMp4(animation, options) {
    const opts = options || {};
    const renderOptions = opts.renderOptions || {};
    const loops = opts.loops || 1;
    const speed = opts.speed || 1;
    const onProgress = opts.onProgress || function () {};
    const signal = opts.signal || null;

    const rawSize = Math.round(renderOptions.size || 466);
    const size = rawSize % 2 === 0 ? rawSize : rawSize + 1;
    const targetProfileId = renderOptions.profileId || animation.profileId || 'np3';
    const baseRenderOpts = Object.assign({}, renderOptions, {
      size: size,
      profileId: targetProfileId
    });

    const sourceProfileId = animation.profileId || 'np3';
    const adaptedFrames =
      sourceProfileId === targetProfileId
        ? animation.frames
        : animation.frames.map(function (f) {
            return {
              index: f.index,
              durationMs: f.durationMs,
              pixels: NS.resamplePixels(f.pixels, sourceProfileId, targetProfileId)
            };
          });

    const fps = pickOptimalFps(adaptedFrames, speed);
    const built = buildTimeline(adaptedFrames, loops, speed, fps);

    // Build list of candidate sizes: requested size first, then 16-aligned fallback if needed on mobile
    const candidateSizes = [size];
    if (size % 16 !== 0) {
      candidateSizes.push(Math.ceil(size / 16) * 16); // e.g. 466 -> 480
    }

    if (typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined') {
      for (let sIdx = 0; sIdx < candidateSizes.length; sIdx++) {
        const trySize = candidateSizes[sIdx];
        const tryRenderOpts = Object.assign({}, baseRenderOpts, { size: trySize });
        const configs = await findSupportedH264Configs(trySize, trySize, fps);

        for (let i = 0; i < configs.length; i++) {
          if (signal && signal.aborted) {
            throw new DOMException('Encoding aborted', 'AbortError');
          }
          try {
            return await encodeWithWebCodecs({
              timeline: built.timeline,
              size: trySize,
              fps: fps,
              totalDurationMs: built.totalDurationMs,
              config: configs[i],
              renderOptions: tryRenderOpts,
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

    return await encodeWithMediaRecorder({
      timeline: built.timeline,
      size: size,
      fps: fps,
      totalDurationMs: built.totalDurationMs,
      renderOptions: baseRenderOpts,
      onProgress: onProgress,
      signal: signal
    });
  }

  async function encodeWithWebCodecs(params) {
    const timeline = params.timeline;
    const size = params.size;
    const fps = params.fps;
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

    encoder.configure(config);

    const keyframeInterval = Math.max(1, Math.min(fps, 30));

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

        NS.renderGlyphFrame(ctx, timeline[i], renderOptions);

        const frame = new VideoFrame(canvas, {
          timestamp: i * frameDurationUs,
          duration: frameDurationUs
        });

        const isKey = i === 0 || i % keyframeInterval === 0;
        encoder.encode(frame, { keyFrame: isKey });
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

    NS.renderGlyphFrame(ctx, timeline[0], renderOptions);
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
      NS.renderGlyphFrame(ctx, timeline[i], renderOptions);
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

  NS.encodeGlyphToMp4 = encodeGlyphToMp4;
})(window);
