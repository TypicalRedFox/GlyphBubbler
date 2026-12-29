/**
 * Pure-JavaScript H.264 Constrained Baseline (avc1.42C01F / 42C028) Encoder Fallback.
 *
 * Ensures MP4 video export works on 100% of browsers — including Firefox on Android,
 * Firefox on Desktop, older WebViews, and non-WebCodecs environments — with zero
 * external WASM or CDN dependencies.
 *
 * Uses spec-compliant ITU-T H.264 Baseline I_PCM macroblocks (TV-range BT.601 YUV 4:2:0)
 * on IDR keyframes and temporal P_Skip (mb_skip_run) + I_PCM delta updates on P-frames,
 * producing universal faststart MP4 files via GlyphBubble.muxH264ToMp4.
 */
(function (root) {
  const NS = (root.GlyphBubble = root.GlyphBubble || {});

  function BitWriter(initialBytes) {
    this.buf = new Uint8Array(initialBytes || 1024);
    this.bytePos = 0;
    this.bitBuf = 0;
    this.bitCount = 0;
  }

  BitWriter.prototype.ensure = function (extra) {
    if (this.bytePos + extra <= this.buf.length) return;
    let nextLen = this.buf.length * 2;
    while (nextLen < this.bytePos + extra) nextLen *= 2;
    const grown = new Uint8Array(nextLen);
    grown.set(this.buf.subarray(0, this.bytePos));
    this.buf = grown;
  };

  BitWriter.prototype.writeBits = function (val, count) {
    for (let i = count - 1; i >= 0; i--) {
      this.bitBuf = (this.bitBuf << 1) | ((val >>> i) & 1);
      this.bitCount++;
      if (this.bitCount === 8) {
        this.ensure(1);
        this.buf[this.bytePos++] = this.bitBuf;
        this.bitBuf = 0;
        this.bitCount = 0;
      }
    }
  };

  BitWriter.prototype.writeBit = function (bit) {
    this.bitBuf = (this.bitBuf << 1) | (bit & 1);
    this.bitCount++;
    if (this.bitCount === 8) {
      this.ensure(1);
      this.buf[this.bytePos++] = this.bitBuf;
      this.bitBuf = 0;
      this.bitCount = 0;
    }
  };

  BitWriter.prototype.writeUE = function (val) {
    const v = (val >>> 0) + 1;
    let bits = 0;
    let t = v;
    while (t > 0) {
      bits++;
      t >>>= 1;
    }
    if (bits > 1) this.writeBits(0, bits - 1);
    this.writeBits(v, bits);
  };

  BitWriter.prototype.writeSE = function (val) {
    const mapped = val <= 0 ? -2 * val : 2 * val - 1;
    this.writeUE(mapped);
  };

  BitWriter.prototype.alignZero = function () {
    if (this.bitCount > 0) {
      this.ensure(1);
      this.buf[this.bytePos++] = (this.bitBuf << (8 - this.bitCount)) & 0xff;
      this.bitBuf = 0;
      this.bitCount = 0;
    }
  };

  BitWriter.prototype.writeBytesAligned = function (bytes, offset, length) {
    this.alignZero();
    this.ensure(length);
    this.buf.set(bytes.subarray(offset, offset + length), this.bytePos);
    this.bytePos += length;
  };

  BitWriter.prototype.writeRbspTrailingBits = function () {
    this.writeBit(1);
    this.alignZero();
  };

  BitWriter.prototype.toUint8Array = function () {
    return this.buf.subarray(0, this.bytePos);
  };

  /**
   * Wrap an RBSP payload into an H.264 NAL unit with 0x00 0x00 0x03 emulation prevention.
   */
  function rbspToNal(nalHeaderByte, rbsp) {
    // Fast scan to count needed emulation prevention bytes
    let extra = 0;
    let zeros = 0;
    for (let i = 0; i < rbsp.length; i++) {
      const b = rbsp[i];
      if (zeros === 2 && b <= 3) {
        extra++;
        zeros = 0;
      }
      zeros = b === 0 ? zeros + 1 : 0;
    }

    const out = new Uint8Array(1 + rbsp.length + extra);
    out[0] = nalHeaderByte;
    if (extra === 0) {
      out.set(rbsp, 1);
      return out;
    }

    let w = 1;
    zeros = 0;
    for (let i = 0; i < rbsp.length; i++) {
      const b = rbsp[i];
      if (zeros === 2 && b <= 3) {
        out[w++] = 0x03;
        zeros = 0;
      }
      out[w++] = b;
      zeros = b === 0 ? zeros + 1 : 0;
    }
    return out;
  }

  function lengthPrefixNal(nal) {
    const out = new Uint8Array(4 + nal.length);
    const len = nal.length >>> 0;
    out[0] = (len >>> 24) & 0xff;
    out[1] = (len >>> 16) & 0xff;
    out[2] = (len >>> 8) & 0xff;
    out[3] = len & 0xff;
    out.set(nal, 4);
    return out;
  }

  function buildSpsNal(width, height) {
    const mbW = Math.ceil(width / 16);
    const mbH = Math.ceil(height / 16);
    const codedW = mbW * 16;
    const codedH = mbH * 16;
    const cropRight = (codedW - width) >> 1;
    const cropBottom = (codedH - height) >> 1;
    const hasCrop = cropRight > 0 || cropBottom > 0;
    const levelIdc = codedW * codedH > 921600 ? 40 : 31;

    const bw = new BitWriter(64);
    bw.writeBits(66, 8);        // profile_idc = Baseline (66)
    bw.writeBits(0xc0, 8);      // constraint_set0=1, constraint_set1=1 (Constrained Baseline)
    bw.writeBits(levelIdc, 8);  // level_idc (3.1 or 4.0)
    bw.writeUE(0);              // seq_parameter_set_id
    bw.writeUE(4);              // log2_max_frame_num_minus4 = 4 => frame_num is 8 bits (0..255)
    bw.writeUE(2);              // pic_order_cnt_type = 2 (no POC fields in slice header)
    bw.writeUE(1);              // max_num_ref_frames = 1
    bw.writeBit(0);             // gaps_in_frame_num_value_allowed_flag = 0
    bw.writeUE(mbW - 1);        // pic_width_in_mbs_minus1
    bw.writeUE(mbH - 1);        // pic_height_in_map_units_minus1
    bw.writeBit(1);             // frame_mbs_only_flag = 1
    bw.writeBit(1);             // direct_8x8_inference_flag = 1
    bw.writeBit(hasCrop ? 1 : 0);
    if (hasCrop) {
      bw.writeUE(0);            // frame_crop_left_offset
      bw.writeUE(cropRight);    // frame_crop_right_offset
      bw.writeUE(0);            // frame_crop_top_offset
      bw.writeUE(cropBottom);   // frame_crop_bottom_offset
    }
    bw.writeBit(0);             // vui_parameters_present_flag = 0
    bw.writeRbspTrailingBits();

    return rbspToNal(0x67, bw.toUint8Array());
  }

  function buildPpsNal() {
    const bw = new BitWriter(32);
    bw.writeUE(0);   // pic_parameter_set_id
    bw.writeUE(0);   // seq_parameter_set_id
    bw.writeBit(0);  // entropy_coding_mode_flag = 0 (CAVLC)
    bw.writeBit(0);  // bottom_field_pic_order_in_frame_present_flag = 0
    bw.writeUE(0);   // num_slice_groups_minus1 = 0
    bw.writeUE(0);   // num_ref_idx_l0_default_active_minus1 = 0
    bw.writeUE(0);   // num_ref_idx_l1_default_active_minus1 = 0
    bw.writeBit(0);  // weighted_pred_flag = 0
    bw.writeBits(0, 2); // weighted_bipred_idc = 0
    bw.writeSE(0);   // pic_init_qp_minus26 = 0
    bw.writeSE(0);   // pic_init_qs_minus26 = 0
    bw.writeSE(0);   // chroma_qp_index_offset = 0
    bw.writeBit(1);  // deblocking_filter_control_present_flag = 1
    bw.writeBit(0);  // constrained_intra_pred_flag = 0
    bw.writeBit(0);  // redundant_pic_cnt_present_flag = 0
    bw.writeRbspTrailingBits();

    return rbspToNal(0x68, bw.toUint8Array());
  }

  function buildAvcC(spsNal, ppsNal) {
    const out = new Uint8Array(11 + spsNal.length + ppsNal.length);
    let o = 0;
    out[o++] = 1;           // configurationVersion
    out[o++] = spsNal[1];   // AVCProfileIndication
    out[o++] = spsNal[2];   // profile_compatibility
    out[o++] = spsNal[3];   // AVCLevelIndication
    out[o++] = 0xff;        // lengthSizeMinusOne = 3 (4-byte NAL length prefix)
    out[o++] = 0xe1;        // numOfSequenceParameterSets = 1
    out[o++] = (spsNal.length >> 8) & 0xff;
    out[o++] = spsNal.length & 0xff;
    out.set(spsNal, o);
    o += spsNal.length;
    out[o++] = 1;           // numOfPictureParameterSets = 1
    out[o++] = (ppsNal.length >> 8) & 0xff;
    out[o++] = ppsNal.length & 0xff;
    out.set(ppsNal, o);
    return out;
  }

  /**
   * Convert an RGBA ImageData buffer into packed per-macroblock TV-range YUV 4:2:0 blocks
   * (384 bytes per 16x16 macroblock: 256 Y + 64 Cb + 64 Cr).
   * Clamping Y to [16..235] and Cb/Cr to [16..240] matches standard BT.601 H.264 range
   * and guarantees zero 0x00 bytes inside I_PCM data.
   */
  function rgbaToMacroblocks(rgba, width, height, mbW, mbH, targetBuf) {
    const totalMbs = mbW * mbH;
    const out = targetBuf && targetBuf.length === totalMbs * 384
      ? targetBuf
      : new Uint8Array(totalMbs * 384);

    let mbOffset = 0;
    for (let mby = 0; mby < mbH; mby++) {
      const baseY = mby * 16;
      for (let mbx = 0; mbx < mbW; mbx++) {
        const baseX = mbx * 16;
        const yOff = mbOffset;
        const cbOff = mbOffset + 256;
        const crOff = mbOffset + 320;

        // 16x16 Luma (Y)
        let yi = 0;
        for (let py = 0; py < 16; py++) {
          const sy = baseY + py < height ? baseY + py : height - 1;
          const rowBase = sy * width * 4;
          for (let px = 0; px < 16; px++) {
            const sx = baseX + px < width ? baseX + px : width - 1;
            const p = rowBase + sx * 4;
            const r = rgba[p];
            const g = rgba[p + 1];
            const b = rgba[p + 2];
            const yVal = ((66 * r + 129 * g + 25 * b + 128) >> 8) + 16;
            out[yOff + yi++] = yVal < 16 ? 16 : yVal > 235 ? 235 : yVal;
          }
        }

        // 8x8 Chroma (Cb, Cr) averaged over 2x2 pixel blocks
        let ci = 0;
        for (let cy = 0; cy < 8; cy++) {
          const sy0 = baseY + cy * 2 < height ? baseY + cy * 2 : height - 1;
          const sy1 = baseY + cy * 2 + 1 < height ? baseY + cy * 2 + 1 : height - 1;
          const r0Base = sy0 * width * 4;
          const r1Base = sy1 * width * 4;
          for (let cx = 0; cx < 8; cx++) {
            const sx0 = baseX + cx * 2 < width ? baseX + cx * 2 : width - 1;
            const sx1 = baseX + cx * 2 + 1 < width ? baseX + cx * 2 + 1 : width - 1;
            const p00 = r0Base + sx0 * 4;
            const p01 = r0Base + sx1 * 4;
            const p10 = r1Base + sx0 * 4;
            const p11 = r1Base + sx1 * 4;

            const r = (rgba[p00] + rgba[p01] + rgba[p10] + rgba[p11] + 2) >> 2;
            const g = (rgba[p00 + 1] + rgba[p01 + 1] + rgba[p10 + 1] + rgba[p11 + 1] + 2) >> 2;
            const b = (rgba[p00 + 2] + rgba[p01 + 2] + rgba[p10 + 2] + rgba[p11 + 2] + 2) >> 2;

            const cbVal = ((-38 * r - 74 * g + 112 * b + 128) >> 8) + 128;
            const crVal = ((112 * r - 94 * g - 18 * b + 128) >> 8) + 128;
            out[cbOff + ci] = cbVal < 16 ? 16 : cbVal > 240 ? 240 : cbVal;
            out[crOff + ci] = crVal < 16 ? 16 : crVal > 240 ? 240 : crVal;
            ci++;
          }
        }

        mbOffset += 384;
      }
    }
    return out;
  }

  function macroblocksEqual(a, b, mbIndex) {
    const start = mbIndex * 384;
    const end = start + 384;
    for (let i = start; i < end; i++) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }

  function encodeIdrSlice(mbs, totalMbs, idrPicId) {
    const bw = new BitWriter(totalMbs * 388 + 64);
    bw.writeUE(0);          // first_mb_in_slice = 0
    bw.writeUE(7);          // slice_type = 7 (all-I slice)
    bw.writeUE(0);          // pic_parameter_set_id = 0
    bw.writeBits(0, 8);     // frame_num = 0
    bw.writeUE(idrPicId);   // idr_pic_id
    bw.writeBit(0);         // no_output_of_prior_pics_flag = 0
    bw.writeBit(0);         // long_term_reference_flag = 0
    bw.writeSE(0);          // slice_qp_delta = 0
    bw.writeUE(1);          // disable_deblocking_filter_idc = 1 (sharp edges)

    for (let mb = 0; mb < totalMbs; mb++) {
      bw.writeUE(25);       // mb_type = 25 (I_PCM)
      bw.writeBytesAligned(mbs, mb * 384, 384);
    }

    bw.writeRbspTrailingBits();
    return lengthPrefixNal(rbspToNal(0x65, bw.toUint8Array()));
  }

  function encodePSlice(mbs, prevMbs, totalMbs, frameNum, allSkip) {
    const bw = new BitWriter(allSkip ? 32 : totalMbs * 96 + 64);
    bw.writeUE(0);               // first_mb_in_slice = 0
    bw.writeUE(5);               // slice_type = 5 (all-P slice)
    bw.writeUE(0);               // pic_parameter_set_id = 0
    bw.writeBits(frameNum & 0xff, 8); // frame_num (8-bit)
    bw.writeBit(0);              // num_ref_idx_active_override_flag = 0
    bw.writeBit(0);              // ref_pic_list_modification_flag_l0 = 0
    bw.writeBit(0);              // adaptive_ref_pic_marking_mode_flag = 0
    bw.writeSE(0);               // slice_qp_delta = 0
    bw.writeUE(1);               // disable_deblocking_filter_idc = 1

    if (allSkip) {
      bw.writeUE(totalMbs);      // Skip every single macroblock in the frame (~9 bytes total!)
      bw.writeRbspTrailingBits();
      return lengthPrefixNal(rbspToNal(0x41, bw.toUint8Array()));
    }

    let mb = 0;
    while (mb < totalMbs) {
      let skipRun = 0;
      while (mb + skipRun < totalMbs && macroblocksEqual(mbs, prevMbs, mb + skipRun)) {
        skipRun++;
      }
      bw.writeUE(skipRun);
      mb += skipRun;
      if (mb < totalMbs) {
        bw.writeUE(30);          // mb_type = 30 (I_PCM inside a P-slice: 25 + 5)
        bw.writeBytesAligned(mbs, mb * 384, 384);
        mb++;
      }
    }

    bw.writeRbspTrailingBits();
    return lengthPrefixNal(rbspToNal(0x41, bw.toUint8Array()));
  }

  async function encodeWithJsH264(params) {
    const timeline = params.timeline;
    const size = params.size;
    const fps = params.fps;
    const totalDurationMs = params.totalDurationMs;
    const renderOptions = params.renderOptions;
    const renderFrameFn = params.renderFrameFn;
    const onProgress = params.onProgress || function () {};
    const signal = params.signal || null;
    const timescale = params.timescale || 90000;

    const mbW = Math.ceil(size / 16);
    const mbH = Math.ceil(size / 16);
    const totalMbs = mbW * mbH;

    const spsNal = buildSpsNal(size, size);
    const ppsNal = buildPpsNal();
    const avcC = buildAvcC(spsNal, ppsNal);

    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true });

    const frameDurationTicks = Math.round(timescale / fps);
    const keyframeInterval = Math.max(15, Math.min(fps * 3, 120));

    // Cache decoded macroblock buffers by unique timeline frame item so repeated loops are instant
    const mbCache = new Map();
    const samples = [];
    let prevMbs = null;
    let prevItem = null;
    let frameNum = 0;
    let idrPicId = 0;

    for (let i = 0; i < timeline.length; i++) {
      if (signal && signal.aborted) {
        throw new DOMException('Encoding aborted', 'AbortError');
      }

      const item = timeline[i];
      const isKey = i === 0 || i % keyframeInterval === 0 || frameNum >= 250;

      // Fast path: identical repeated frame on a P-slice -> 9-byte all-skip frame!
      if (!isKey && prevMbs && item === prevItem) {
        frameNum++;
        samples.push({
          data: encodePSlice(prevMbs, prevMbs, totalMbs, frameNum, true),
          duration: frameDurationTicks,
          isKeyframe: false
        });
      } else {
        let curMbs = mbCache.get(item);
        if (!curMbs) {
          renderFrameFn(ctx, item, renderOptions);
          const rgba = ctx.getImageData(0, 0, size, size).data;
          curMbs = rgbaToMacroblocks(rgba, size, size, mbW, mbH);
          // Cap cache to ~24 frames to keep mobile RAM low (~8 MB max)
          if (mbCache.size < 24) {
            mbCache.set(item, curMbs);
          }
        }

        if (isKey) {
          frameNum = 0;
          samples.push({
            data: encodeIdrSlice(curMbs, totalMbs, idrPicId++ & 0xffff),
            duration: frameDurationTicks,
            isKeyframe: true
          });
        } else {
          frameNum++;
          samples.push({
            data: encodePSlice(curMbs, prevMbs, totalMbs, frameNum, false),
            duration: frameDurationTicks,
            isKeyframe: false
          });
        }

        prevMbs = curMbs;
        prevItem = item;
      }

      if (i % 2 === 0 || i === timeline.length - 1) {
        onProgress({
          progress: ((i + 1) / timeline.length) * 0.92,
          stage: 'Encoding frame ' + (i + 1) + ' / ' + timeline.length
        });
        await new Promise(function (r) { setTimeout(r, 0); });
      }
    }

    onProgress({ progress: 0.96, stage: 'Muxing MP4 container…' });

    const blob = NS.muxH264ToMp4({
      width: size,
      height: size,
      timescale: timescale,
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
      engine: 'js-h264-baseline',
      codec: 'avc1.42C01F'
    };
  }

  NS.encodeWithJsH264 = encodeWithJsH264;
})(window);
