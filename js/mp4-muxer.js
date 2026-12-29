/**
 * Minimal, spec-compliant ISO BMFF (.mp4) faststart muxer for H.264 (AVC1) video.
 * Layout: [ftyp][moov][mdat] for instant playback on OPPO Bubble, Android, iOS, and browsers.
 */
(function (root) {
  const NS = (root.GlyphBubble = root.GlyphBubble || {});

  function strBytes(str) {
    const out = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) out[i] = str.charCodeAt(i);
    return out;
  }

  function concatBytes(arrays) {
    let total = 0;
    for (let i = 0; i < arrays.length; i++) total += arrays[i].byteLength;
    const out = new Uint8Array(total);
    let offset = 0;
    for (let i = 0; i < arrays.length; i++) {
      out.set(arrays[i], offset);
      offset += arrays[i].byteLength;
    }
    return out;
  }

  function u16(v) {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setUint16(0, v & 0xffff, false);
    return b;
  }

  function u32(v) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, v >>> 0, false);
    return b;
  }

  function box(type) {
    const parts = Array.prototype.slice.call(arguments, 1);
    const payload = concatBytes(parts);
    const size = 8 + payload.byteLength;
    return concatBytes([u32(size), strBytes(type), payload]);
  }

  function fullBox(type, version, flags) {
    const parts = Array.prototype.slice.call(arguments, 3);
    const vf = ((version & 0xff) << 24) | (flags & 0xffffff);
    return box.apply(null, [type, u32(vf)].concat(parts));
  }

  const IDENTITY_MATRIX = concatBytes([
    u32(0x00010000), u32(0), u32(0),
    u32(0), u32(0x00010000), u32(0),
    u32(0), u32(0), u32(0x40000000)
  ]);

  function muxH264ToMp4(params) {
    const width = params.width;
    const height = params.height;
    const timescale = params.timescale || 90000;
    const avcC = params.avcC;
    const samples = params.samples;

    if (!samples || samples.length === 0) {
      throw new Error('Cannot mux MP4 with zero video samples.');
    }
    if (!avcC || avcC.byteLength < 7) {
      throw new Error('Missing H.264 avcC decoder configuration record.');
    }

    const ftyp = box(
      'ftyp',
      strBytes('isom'),
      u32(512),
      strBytes('isom'),
      strBytes('iso2'),
      strBytes('avc1'),
      strBytes('mp41')
    );

    const movieTimescale = 1000;
    let totalMediaDuration = 0;
    for (let i = 0; i < samples.length; i++) {
      totalMediaDuration += Math.max(1, Math.round(samples[i].duration));
    }
    const totalMovieDuration = Math.max(1, Math.round((totalMediaDuration * movieTimescale) / timescale));

    const sttsEntries = [];
    for (let i = 0; i < samples.length; i++) {
      const delta = Math.max(1, Math.round(samples[i].duration));
      const last = sttsEntries[sttsEntries.length - 1];
      if (last && last.delta === delta) {
        last.count++;
      } else {
        sttsEntries.push({ count: 1, delta: delta });
      }
    }
    const sttsParts = [u32(sttsEntries.length)];
    for (let i = 0; i < sttsEntries.length; i++) {
      sttsParts.push(u32(sttsEntries[i].count), u32(sttsEntries[i].delta));
    }
    const stts = fullBox.apply(null, ['stts', 0, 0].concat(sttsParts));

    const syncSamples = [];
    for (let i = 0; i < samples.length; i++) {
      if (samples[i].isKeyframe) syncSamples.push(i + 1);
    }
    if (syncSamples.length === 0) syncSamples.push(1);
    const stssParts = [u32(syncSamples.length)];
    for (let i = 0; i < syncSamples.length; i++) stssParts.push(u32(syncSamples[i]));
    const stss = fullBox.apply(null, ['stss', 0, 0].concat(stssParts));

    const stsc = fullBox('stsc', 0, 0, u32(1), u32(1), u32(samples.length), u32(1));

    const stszParts = [u32(0), u32(samples.length)];
    let totalMdatPayload = 0;
    for (let i = 0; i < samples.length; i++) {
      stszParts.push(u32(samples[i].data.byteLength));
      totalMdatPayload += samples[i].data.byteLength;
    }
    const stsz = fullBox.apply(null, ['stsz', 0, 0].concat(stszParts));

    const avcCBox = box('avcC', avcC);
    const paspBox = box('pasp', u32(1), u32(1));
    const avc1 = box(
      'avc1',
      new Uint8Array(6),
      u16(1),
      new Uint8Array(16),
      u16(width),
      u16(height),
      u32(0x00480000),
      u32(0x00480000),
      u32(0),
      u16(1),
      new Uint8Array(32),
      u16(0x0018),
      u16(0xffff),
      avcCBox,
      paspBox
    );
    const stsd = fullBox('stsd', 0, 0, u32(1), avc1);

    const vmhd = fullBox('vmhd', 0, 1, u16(0), new Uint8Array(6));
    const urlBox = fullBox('url ', 0, 1);
    const dref = fullBox('dref', 0, 0, u32(1), urlBox);
    const dinf = box('dinf', dref);

    const hdlr = fullBox(
      'hdlr',
      0,
      0,
      u32(0),
      strBytes('vide'),
      new Uint8Array(12),
      strBytes('VideoHandler\0')
    );

    const mdhd = fullBox(
      'mdhd',
      0,
      0,
      u32(0),
      u32(0),
      u32(timescale),
      u32(totalMediaDuration),
      u16(0x55c4),
      u16(0)
    );

    const tkhd = fullBox(
      'tkhd',
      0,
      0x000003,
      u32(0),
      u32(0),
      u32(1),
      u32(0),
      u32(totalMovieDuration),
      new Uint8Array(8),
      u16(0),
      u16(0),
      u16(0),
      u16(0),
      IDENTITY_MATRIX,
      u32((width << 16) >>> 0),
      u32((height << 16) >>> 0)
    );

    const mvhd = fullBox(
      'mvhd',
      0,
      0,
      u32(0),
      u32(0),
      u32(movieTimescale),
      u32(totalMovieDuration),
      u32(0x00010000),
      u16(0x0100),
      new Uint8Array(10),
      IDENTITY_MATRIX,
      new Uint8Array(24),
      u32(2)
    );

    function buildMoov(chunkOffset) {
      const stco = fullBox('stco', 0, 0, u32(1), u32(chunkOffset));
      const stbl = box('stbl', stsd, stts, stss, stsc, stsz, stco);
      const minf = box('minf', vmhd, dinf, stbl);
      const mdia = box('mdia', mdhd, hdlr, minf);
      const trak = box('trak', tkhd, mdia);
      return box('moov', mvhd, trak);
    }

    const moovPlaceholder = buildMoov(0);
    const mdatPayloadOffset = ftyp.byteLength + moovPlaceholder.byteLength + 8;
    const moov = buildMoov(mdatPayloadOffset);

    const mdatHeader = concatBytes([u32(8 + totalMdatPayload), strBytes('mdat')]);
    const sampleChunks = samples.map(function (s) { return s.data; });

    return new Blob([ftyp, moov, mdatHeader].concat(sampleChunks), { type: 'video/mp4' });
  }

  NS.muxH264ToMp4 = muxH264ToMp4;
})(window);
