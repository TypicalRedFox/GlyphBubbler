/**
 * Client-side Animated GIF & Static Image Decoder for GlyphBubble Media Studio.
 * - Uses browser-native ImageDecoder when available (Chrome/Edge/Android)
 * - Falls back to a pure-JS GIF87a/GIF89a LZW + disposal compositing decoder (Safari/Firefox)
 * - Caps static image canvas dimensions to 512px to stay fast & memory-safe on mobile phones
 */
(function (root) {
  const NS = (root.GlyphBubble = root.GlyphBubble || {});
  const MAX_MEDIA_DIM = 512;

  function makeCappedCanvas(source, sw, sh) {
    const scale = Math.min(1, MAX_MEDIA_DIM / Math.max(sw, sh, 1));
    const w = Math.max(1, Math.round(sw * scale));
    const h = Math.max(1, Math.round(sh * scale));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    ctx.drawImage(source, 0, 0, w, h);
    return c;
  }

  function cloneCanvas(src) {
    const c = document.createElement('canvas');
    c.width = src.width;
    c.height = src.height;
    c.getContext('2d').drawImage(src, 0, 0);
    return c;
  }

  /**
   * Pure-JS GIF87a/GIF89a decoder with LZW decompression and full disposal compositing.
   */
  function decodeGifPureJs(buffer) {
    const bytes = new Uint8Array(buffer);
    let pos = 0;

    function readU16() {
      const v = bytes[pos] | (bytes[pos + 1] << 8);
      pos += 2;
      return v;
    }

    function readSubBlocks() {
      const chunks = [];
      let total = 0;
      while (pos < bytes.length) {
        const len = bytes[pos++];
        if (len === 0) break;
        const slice = bytes.subarray(pos, pos + len);
        chunks.push(slice);
        total += slice.length;
        pos += len;
      }
      const out = new Uint8Array(total);
      let off = 0;
      for (let i = 0; i < chunks.length; i++) {
        out.set(chunks[i], off);
        off += chunks[i].length;
      }
      return out;
    }

    function lzwDecode(minCodeSize, data, pixelCount) {
      const clearCode = 1 << minCodeSize;
      const eoiCode = clearCode + 1;
      let codeSize = minCodeSize + 1;
      let codeMask = (1 << codeSize) - 1;
      let nextCode = eoiCode + 1;

      const prefix = new Int32Array(4096);
      const suffix = new Uint8Array(4096);
      const stack = new Uint8Array(4096);
      const out = new Uint8Array(pixelCount);

      for (let i = 0; i < clearCode; i++) {
        prefix[i] = -1;
        suffix[i] = i;
      }

      let bitPos = 0;
      let outPos = 0;
      let prevCode = -1;
      let firstChar = 0;

      function readCode() {
        let byteIdx = bitPos >> 3;
        if (byteIdx >= data.length) return eoiCode;
        let bits = data[byteIdx];
        if (byteIdx + 1 < data.length) bits |= data[byteIdx + 1] << 8;
        if (byteIdx + 2 < data.length) bits |= data[byteIdx + 2] << 16;
        const code = (bits >> (bitPos & 7)) & codeMask;
        bitPos += codeSize;
        return code;
      }

      while (outPos < pixelCount) {
        const code = readCode();
        if (code === clearCode) {
          codeSize = minCodeSize + 1;
          codeMask = (1 << codeSize) - 1;
          nextCode = eoiCode + 1;
          prevCode = -1;
          continue;
        }
        if (code === eoiCode) break;

        let inCode = code;
        let stackPtr = 0;

        if (code >= nextCode) {
          if (prevCode === -1) break;
          stack[stackPtr++] = firstChar;
          inCode = prevCode;
        }

        while (inCode >= clearCode && stackPtr < 4096) {
          stack[stackPtr++] = suffix[inCode];
          inCode = prefix[inCode];
        }

        firstChar = suffix[inCode];
        stack[stackPtr++] = firstChar;

        while (stackPtr > 0 && outPos < pixelCount) {
          out[outPos++] = stack[--stackPtr];
        }

        if (prevCode !== -1 && nextCode < 4096) {
          prefix[nextCode] = prevCode;
          suffix[nextCode] = firstChar;
          nextCode++;
          if (nextCode > codeMask && codeSize < 12) {
            codeSize++;
            codeMask = (1 << codeSize) - 1;
          }
        }
        prevCode = code;
      }
      return out;
    }

    const header = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5]);
    if (header !== 'GIF87a' && header !== 'GIF89a') {
      throw new Error('File is not a valid GIF image.');
    }
    pos = 6;

    const width = readU16();
    const height = readU16();
    const packed = bytes[pos++];
    pos++; // bgColorIndex
    pos++; // pixelAspectRatio

    let globalColorTable = null;
    if (packed & 0x80) {
      const gctSize = 1 << ((packed & 0x07) + 1);
      globalColorTable = bytes.subarray(pos, pos + gctSize * 3);
      pos += gctSize * 3;
    }

    const compCanvas = document.createElement('canvas');
    compCanvas.width = width;
    compCanvas.height = height;
    const compCtx = compCanvas.getContext('2d');

    const patchCanvas = document.createElement('canvas');
    const patchCtx = patchCanvas.getContext('2d');

    let gce = { delayMs: 100, disposal: 0, transparentIndex: -1 };
    const frames = [];

    while (pos < bytes.length) {
      const introducer = bytes[pos++];
      if (introducer === 0x3b) break; // Trailer

      if (introducer === 0x21) {
        const label = bytes[pos++];
        if (label === 0xf9) {
          // Graphic Control Extension
          const blockSize = bytes[pos++];
          const gPacked = bytes[pos++];
          const delayCs = readU16();
          const transIdx = bytes[pos++];
          pos += Math.max(0, blockSize - 4);
          pos++; // block terminator
          gce = {
            delayMs: Math.max(20, (delayCs || 10) * 10),
            disposal: (gPacked >> 2) & 0x07,
            transparentIndex: gPacked & 0x01 ? transIdx : -1
          };
        } else {
          readSubBlocks();
        }
        continue;
      }

      if (introducer === 0x2c) {
        const left = readU16();
        const top = readU16();
        const fw = readU16();
        const fh = readU16();
        const fPacked = bytes[pos++];
        const interlaced = Boolean(fPacked & 0x40);

        let colorTable = globalColorTable;
        if (fPacked & 0x80) {
          const lctSize = 1 << ((fPacked & 0x07) + 1);
          colorTable = bytes.subarray(pos, pos + lctSize * 3);
          pos += lctSize * 3;
        }

        const minCodeSize = bytes[pos++];
        const lzwData = readSubBlocks();
        const indices = lzwDecode(minCodeSize, lzwData, fw * fh);

        let previousSnapshot = null;
        if (gce.disposal === 3) {
          previousSnapshot = cloneCanvas(compCanvas);
        }

        patchCanvas.width = fw;
        patchCanvas.height = fh;
        const imgData = patchCtx.createImageData(fw, fh);
        const rgba = imgData.data;

        const interlaceStarts = [0, 4, 2, 1];
        const interlaceSteps = [8, 8, 4, 2];

        if (interlaced) {
          let srcRow = 0;
          for (let pass = 0; pass < 4; pass++) {
            for (let y = interlaceStarts[pass]; y < fh; y += interlaceSteps[pass]) {
              for (let x = 0; x < fw; x++) {
                const cIdx = indices[srcRow * fw + x];
                const outOff = (y * fw + x) * 4;
                if (cIdx === gce.transparentIndex || !colorTable) {
                  rgba[outOff + 3] = 0;
                } else {
                  rgba[outOff] = colorTable[cIdx * 3];
                  rgba[outOff + 1] = colorTable[cIdx * 3 + 1];
                  rgba[outOff + 2] = colorTable[cIdx * 3 + 2];
                  rgba[outOff + 3] = 255;
                }
              }
              srcRow++;
            }
          }
        } else {
          for (let i = 0; i < indices.length; i++) {
            const cIdx = indices[i];
            const outOff = i * 4;
            if (cIdx === gce.transparentIndex || !colorTable) {
              rgba[outOff + 3] = 0;
            } else {
              rgba[outOff] = colorTable[cIdx * 3];
              rgba[outOff + 1] = colorTable[cIdx * 3 + 1];
              rgba[outOff + 2] = colorTable[cIdx * 3 + 2];
              rgba[outOff + 3] = 255;
            }
          }
        }

        patchCtx.putImageData(imgData, 0, 0);
        compCtx.drawImage(patchCanvas, left, top);

        frames.push({
          canvas: makeCappedCanvas(compCanvas, width, height),
          durationMs: gce.delayMs
        });

        if (gce.disposal === 2) {
          compCtx.clearRect(left, top, fw, fh);
        } else if (gce.disposal === 3 && previousSnapshot) {
          compCtx.clearRect(0, 0, width, height);
          compCtx.drawImage(previousSnapshot, 0, 0);
        }

        gce = { delayMs: 100, disposal: 0, transparentIndex: -1 };
      }
    }

    if (!frames.length) {
      throw new Error('Could not extract any frames from this GIF.');
    }
    return frames;
  }

  async function decodeGifFile(file) {
    const buffer = await file.arrayBuffer();

    // Primary path: native browser ImageDecoder (Chrome/Edge/Android)
    if (typeof ImageDecoder !== 'undefined') {
      try {
        const supported = await ImageDecoder.isTypeSupported('image/gif');
        if (supported) {
          const decoder = new ImageDecoder({ data: buffer.slice(0), type: 'image/gif' });
          await decoder.tracks.ready;
          const track = decoder.tracks.selectedTrack;
          const count = Math.min(track ? track.frameCount : 1, 240);
          const frames = [];

          for (let i = 0; i < count; i++) {
            const res = await decoder.decode({ frameIndex: i });
            const vf = res.image;
            const w = vf.displayWidth || vf.codedWidth;
            const h = vf.displayHeight || vf.codedHeight;
            const durMs = vf.duration ? Math.max(20, Math.round(vf.duration / 1000)) : 100;
            frames.push({
              canvas: makeCappedCanvas(vf, w, h),
              durationMs: durMs
            });
            vf.close();
          }
          decoder.close();
          if (frames.length) return frames;
        }
      } catch (err) {
        console.warn('ImageDecoder GIF fallback triggered:', err);
      }
    }

    return decodeGifPureJs(buffer);
  }

  async function decodeImageFile(file, defaultDurationMs) {
    if (typeof createImageBitmap === 'function') {
      try {
        const bmp = await createImageBitmap(file);
        const canvas = makeCappedCanvas(bmp, bmp.width, bmp.height);
        bmp.close();
        return [{ canvas: canvas, durationMs: defaultDurationMs || 200 }];
      } catch (err) {
        // Fallback to HTMLImageElement
      }
    }

    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise(function (resolve, reject) {
        const image = new Image();
        image.onload = function () { resolve(image); };
        image.onerror = function () { reject(new Error('Could not decode image: ' + file.name)); };
        image.src = url;
      });
      return [
        {
          canvas: makeCappedCanvas(img, img.naturalWidth, img.naturalHeight),
          durationMs: defaultDurationMs || 200
        }
      ];
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function decodeMediaFiles(fileList, defaultDurationMs) {
    const files = Array.prototype.slice.call(fileList || []);
    if (!files.length) throw new Error('No image or GIF files selected.');

    const allFrames = [];
    let hasGif = false;
    let imageCount = 0;

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      if (file.size > 35 * 1024 * 1024) {
        throw new Error('"' + file.name + '" is larger than 35 MB.');
      }

      const isGif = file.type === 'image/gif' || /\.gif$/i.test(file.name);
      if (isGif) {
        hasGif = true;
        const gifFrames = await decodeGifFile(file);
        for (let f = 0; f < gifFrames.length; f++) {
          allFrames.push({
            canvas: gifFrames[f].canvas,
            durationMs: gifFrames[f].durationMs,
            fromGif: true,
            label: file.name
          });
        }
      } else {
        imageCount++;
        const imgFrames = await decodeImageFile(file, defaultDurationMs || 220);
        for (let f = 0; f < imgFrames.length; f++) {
          allFrames.push({
            canvas: imgFrames[f].canvas,
            durationMs: imgFrames[f].durationMs,
            fromGif: false,
            label: file.name
          });
        }
      }
    }

    const firstTitle = files[0].name.replace(/\.[^.]+$/, '');
    return {
      title: files.length === 1 ? firstTitle : firstTitle + ' +' + (files.length - 1),
      frames: allFrames,
      hasGif: hasGif,
      imageCount: imageCount
    };
  }

  NS.decodeMediaFiles = decodeMediaFiles;
})(window);
