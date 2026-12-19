import {
  assemblePdfPageText,
  readableText,
  readingLanguages,
  reconstructOcrText,
  scoreOcrResult,
  shouldPreferRetry,
} from "./text.js";

export const limits = {
  bytes: 10 * 1024 * 1024,
  pages: 5,
  pixels: 4_000_000,
  imagePixels: 20_000_000,
  text: 100_000,
};
const abortError = () => new DOMException("Cancelled", "AbortError");
const yieldFrame = () => new Promise((resolve) => setTimeout(resolve, 0));

// Tesseract 7 creates its native worker synchronously but only exposes it after
// WASM/language initialization. Capture that handle during this synchronous call
// so cancel/error can terminate even a stalled initialization. No await occurs
// while the constructor is wrapped; the global is restored before returning.
function startOCR(createWorker, languages, options, onSpawn) {
  const NativeWorker = window.Worker;
  window.Worker = class extends NativeWorker {
    constructor(url, workerOptions) {
      super(url, workerOptions);
      if (String(url) === options.workerPath) onSpawn(this);
    }
  };
  try {
    return createWorker(languages, 1, options);
  } finally {
    window.Worker = NativeWorker;
  }
}

export async function validateFile(file) {
  if (!file || file.size === 0 || file.size > limits.bytes)
    throw new Error("Choose a non-empty file up to 10 MB.");
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const pdf = String.fromCharCode(...bytes.slice(0, 5)) === "%PDF-";
  const png = [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => bytes[i] === v);
  const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  const kind = pdf ? "pdf" : png ? "png" : jpeg ? "jpeg" : null;
  if (
    !kind ||
    !{ pdf: /\.pdf$/i, png: /\.png$/i, jpeg: /\.jpe?g$/i }[kind].test(file.name)
  )
    throw new Error("File content must match its PDF, PNG or JPG extension.");
  return kind;
}

async function checkImageDimensions(file, kind) {
  // Inspect headers before asking the decoder to allocate a potentially huge bitmap.
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer);
  let width, height;
  if (kind === "png" && bytes.length >= 24) {
    width = view.getUint32(16);
    height = view.getUint32(20);
  } else if (kind === "jpeg") {
    let offset = 2;
    while (offset + 8 < bytes.length) {
      if (bytes[offset] !== 255) break;
      const marker = bytes[offset + 1];
      if (marker === 255) {
        offset++;
        continue;
      }
      if (marker === 0xd9 || marker === 0xda) break;
      const length = view.getUint16(offset + 2);
      if (length < 2) break;
      if (
        [
          0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd,
          0xce, 0xcf,
        ].includes(marker)
      ) {
        height = view.getUint16(offset + 5);
        width = view.getUint16(offset + 7);
        break;
      }
      offset += length + 2;
    }
  }
  if (!width || !height) throw new Error("Unreadable image header");
  if (width * height > limits.imagePixels)
    throw new Error("Image is too large. Resize it below 20 megapixels.");
}

function computeImageScale(width, height) {
  const area = width * height;
  if (area > limits.pixels) return Math.sqrt(limits.pixels / area);
  // Crisp medium/large images (>= 1200px) stay at 1:1 to avoid interpolation blur and 2-3x extra work.
  if (Math.max(width, height) >= 1200 && Math.min(width, height) >= 700) return 1;
  return Math.min(2, Math.sqrt(limits.pixels / area));
}

function capturePreview(sourceCanvas) {
  try {
    const maxWidth = 680;
    const scale = Math.min(1, maxWidth / Math.max(1, sourceCanvas.width));
    const width = Math.max(1, Math.round(sourceCanvas.width * scale));
    const height = Math.max(1, Math.round(sourceCanvas.height * scale));
    const previewCanvas = document.createElement("canvas");
    previewCanvas.width = width;
    previewCanvas.height = height;
    const ctx = previewCanvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(sourceCanvas, 0, 0, width, height);
    const data = ctx.getImageData(0, 0, width, height);
    previewCanvas.width = previewCanvas.height = 0;
    return data;
  } catch {
    return null;
  }
}

function percentileFromHist(hist, total, ratio) {
  const target = total * ratio;
  let acc = 0;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (acc >= target) return i;
  }
  return 255;
}

// Fast local illumination normalization + clean grayscale pass.
// Preserves anti-aliased strokes on clean digital images while removing shadows and colored paper tints on camera scans.
function enhanceCanvasForOcr(canvas) {
  const width = canvas.width;
  const height = canvas.height;
  if (width < 4 || height < 4) return;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, width, height);
  const rgba = img.data;
  const total = width * height;
  const gray = new Uint8Array(total);
  const hist = new Uint32Array(256);

  for (let p = 0, i = 0; p < total; p++, i += 4) {
    const lum = (77 * rgba[i] + 150 * rgba[i + 1] + 29 * rgba[i + 2]) >> 8;
    gray[p] = lum;
    hist[lum]++;
  }

  const p5 = percentileFromHist(hist, total, 0.05);
  const p95 = percentileFromHist(hist, total, 0.95);

  const blockSize = Math.max(24, Math.min(64, Math.round(Math.min(width, height) / 24)));
  const cols = Math.ceil(width / blockSize);
  const rows = Math.ceil(height / blockSize);
  const rawBg = new Float32Array(cols * rows);
  const step = Math.max(1, Math.floor(blockSize / 8));

  for (let br = 0; br < rows; br++) {
    const y0 = br * blockSize;
    const y1 = Math.min(height, y0 + blockSize);
    for (let bc = 0; bc < cols; bc++) {
      const x0 = bc * blockSize;
      const x1 = Math.min(width, x0 + blockSize);
      const samples = [];
      for (let y = y0; y < y1; y += step) {
        const rowOff = y * width;
        for (let x = x0; x < x1; x += step) samples.push(gray[rowOff + x]);
      }
      samples.sort((a, b) => a - b);
      rawBg[br * cols + bc] = samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.9))] ?? 255;
    }
  }

  const bgGrid = new Float32Array(cols * rows);
  let minBlockBg = 255;
  for (let br = 0; br < rows; br++) {
    for (let bc = 0; bc < cols; bc++) {
      let localMax = 0;
      let sum = 0;
      let count = 0;
      for (let dr = -1; dr <= 1; dr++) {
        const nr = br + dr;
        if (nr < 0 || nr >= rows) continue;
        for (let dc = -1; dc <= 1; dc++) {
          const nc = bc + dc;
          if (nc < 0 || nc >= cols) continue;
          const v = rawBg[nr * cols + nc];
          if (v > localMax) localMax = v;
          sum += v;
          count++;
        }
      }
      const smoothed = localMax * 0.6 + (sum / Math.max(1, count)) * 0.4;
      bgGrid[br * cols + bc] = smoothed;
      if (smoothed < minBlockBg) minBlockBg = smoothed;
    }
  }

  // Clean uniform white-paper image: keep sharp anti-aliased strokes untouched, convert to clean grayscale.
  if (minBlockBg >= 232 && p95 >= 245 && p5 <= 75) {
    for (let p = 0, i = 0; p < total; p++, i += 4) {
      const v = gray[p];
      rgba[i] = v;
      rgba[i + 1] = v;
      rgba[i + 2] = v;
      rgba[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return;
  }

  // Shadowed, tinted, or low-contrast photo: normalize local illumination and stretch ink/paper contrast.
  const norm = new Uint8Array(total);
  const normHist = new Uint32Array(256);
  const invBlock = 1 / blockSize;

  for (let y = 0; y < height; y++) {
    const fy = Math.max(0, Math.min(rows - 1, (y + 0.5) * invBlock - 0.5));
    const r0 = Math.floor(fy);
    const r1 = Math.min(rows - 1, r0 + 1);
    const ty = fy - r0;
    const rowOff = y * width;

    for (let x = 0; x < width; x++) {
      const fx = Math.max(0, Math.min(cols - 1, (x + 0.5) * invBlock - 0.5));
      const c0 = Math.floor(fx);
      const c1 = Math.min(cols - 1, c0 + 1);
      const tx = fx - c0;

      const b00 = bgGrid[r0 * cols + c0];
      const b10 = bgGrid[r0 * cols + c1];
      const b01 = bgGrid[r1 * cols + c0];
      const b11 = bgGrid[r1 * cols + c1];
      const localBg = (b00 * (1 - tx) + b10 * tx) * (1 - ty) + (b01 * (1 - tx) + b11 * tx) * ty;
      const val = Math.min(255, Math.round((gray[rowOff + x] * 255) / Math.max(45, localBg)));
      norm[rowOff + x] = val;
      normHist[val]++;
    }
  }

  const inkPoint = Math.min(110, percentileFromHist(normHist, total, 0.02));
  const paperPoint = Math.max(inkPoint + 60, Math.min(230, percentileFromHist(normHist, total, 0.85)));
  const span = Math.max(1, paperPoint - inkPoint);
  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    if (v <= inkPoint) lut[v] = 0;
    else if (v >= paperPoint) lut[v] = 255;
    else lut[v] = Math.round(((v - inkPoint) * 255) / span);
  }

  for (let p = 0, i = 0; p < total; p++, i += 4) {
    const out = lut[norm[p]];
    rgba[i] = out;
    rgba[i + 1] = out;
    rgba[i + 2] = out;
    rgba[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

async function canvasToPngBytes(canvas) {
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob(
      (result) => (result ? resolve(result) : reject(new Error("Canvas export failed"))),
      "image/png",
    );
  });
  return new Uint8Array(await blob.arrayBuffer());
}

function createRotatedCanvas(source, degrees) {
  const rotated = document.createElement("canvas");
  const swap = degrees === 90 || degrees === 270;
  rotated.width = swap ? source.height : source.width;
  rotated.height = swap ? source.width : source.height;
  const ctx = rotated.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, rotated.width, rotated.height);
  ctx.translate(rotated.width / 2, rotated.height / 2);
  ctx.rotate((degrees * Math.PI) / 180);
  ctx.drawImage(source, -source.width / 2, -source.height / 2);
  return rotated;
}

export async function processDocument(
  file,
  { signal, progress = () => {}, language = "mixed", forceOCR = false },
) {
  const reading = readingLanguages[language] || readingLanguages.mixed;
  let worker, nativeWorker, loadingTask, renderTask, canvas, bitmap;
  let workerPromise;
  let pageLabelPrefix = "";

  const abortable = (promise) =>
    new Promise((resolve, reject) => {
      const cancel = () => reject(abortError());
      signal.addEventListener("abort", cancel, { once: true });
      promise
        .then(resolve, reject)
        .finally(() => signal.removeEventListener("abort", cancel));
      if (signal.aborted) cancel();
    });
  const check = () => {
    if (signal.aborted) throw abortError();
  };
  const dispose = () => {
    renderTask?.cancel();
    void loadingTask?.destroy().catch(() => {});
    if (worker) {
      void worker.terminate();
      worker = null;
    }
    nativeWorker?.terminate();
    nativeWorker = null;
  };
  signal.addEventListener("abort", dispose, { once: true });
  const assets = new URL(
    `${import.meta.env.BASE_URL}scanner-assets/`,
    window.location.origin,
  ).href;

  async function ensureWorker() {
    check();
    if (worker) return;
    progress(`Loading on-device ${reading.label} OCR…`, 10);
    const { createWorker } = await import("tesseract.js");
    check();
    let rejectInitialization;
    const initializationError = new Promise((_, reject) => {
      rejectInitialization = reject;
    });
    workerPromise = startOCR(
      createWorker,
      reading.codes,
      {
        workerPath: `${assets}worker.min.js`,
        corePath: assets,
        langPath: assets,
        workerBlobURL: false,
        cacheMethod: "none",
        logger: (m) => {
          if (!signal.aborted && m.status === "recognizing text") {
            const pct = Math.round(m.progress * 100);
            progress(`${pageLabelPrefix}Reading text: ${pct}%`, Math.max(15, pct));
          }
        },
        // Tesseract does not reject createWorker for every language/init failure.
        errorHandler: () =>
          rejectInitialization(new Error("OCR initialization failed")),
      },
      (handle) => {
        nativeWorker = handle;
      },
    );
    worker = await abortable(Promise.race([workerPromise, initializationError]));
    check();
    // Automatic layout handles certificate headings, labels and scattered blocks.
    await abortable(
      worker.setParameters({ tessedit_pageseg_mode: "3", preserve_interword_spaces: "1" }),
    );
  }

  async function recognizeBytes(bytes, opts = {}) {
    const result = await abortable(
      worker.recognize(bytes, opts, { text: true, blocks: true }),
    );
    const text = reconstructOcrText(result.data);
    const score = scoreOcrResult(result.data, text);
    return { data: result.data, text, score };
  }

  async function ocr(sourceCanvas, preview) {
    check();
    await ensureWorker();
    progress(`${pageLabelPrefix}Enhancing image clarity…`, 15);
    await yieldFrame();
    check();
    enhanceCanvasForOcr(sourceCanvas);
    await yieldFrame();
    check();
    const pngBytes = await abortable(canvasToPngBytes(sourceCanvas));
    check();

    let best = await recognizeBytes(pngBytes, { rotateAuto: true });

    // Only retry sparse layout if primary reading looks faint or incomplete,
    // and never replace a full-page reading with a sparse few-word fragment.
    if (!best.text.trim() || best.score.confidence < 55 || best.score.letters < 35) {
      progress(`${pageLabelPrefix}Trying a second reading for faint or scattered text…`, 60);
      const retry = await recognizeBytes(pngBytes, {
        rotateAuto: false,
        rotateRadians: best.data.rotateRadians || 0,
        tessedit_pageseg_mode: "11",
      });
      if (shouldPreferRetry(best.score, retry.score)) best = retry;
    }

    // Sideways/upside-down recovery ONLY when an upright scan yields almost nothing.
    if (best.score.letters < 15 && best.score.confidence < 35) {
      for (const angle of [90, 270, 180]) {
        check();
        progress(`${pageLabelPrefix}Checking rotated page (${angle}°)…`, 75);
        const rotatedCanvas = createRotatedCanvas(sourceCanvas, angle);
        try {
          const rotatedBytes = await abortable(canvasToPngBytes(rotatedCanvas));
          const candidate = await recognizeBytes(rotatedBytes, { rotateAuto: false });
          if (shouldPreferRetry(best.score, candidate.score)) {
            best = candidate;
            if (best.score.letters >= 25 && best.score.confidence >= 45) break;
          }
        } finally {
          rotatedCanvas.width = rotatedCanvas.height = 0;
        }
      }
    }

    check();
    if (best.text.length > limits.text)
      throw new Error("Document text limit exceeded");
    return {
      text: best.text,
      needsReview: !best.text.trim() || best.score.confidence < 65,
      preview,
    };
  }

  try {
    check();
    const kind = await validateFile(file);
    check();
    if (kind !== "pdf") {
      await checkImageDimensions(file, kind);
      check();
      bitmap = await createImageBitmap(file);
      check();
      if (bitmap.width * bitmap.height > limits.imagePixels)
        throw new Error("Image is too large. Resize it below 20 megapixels.");
      canvas = document.createElement("canvas");
      const scale = computeImageScale(bitmap.width, bitmap.height);
      canvas.width = Math.max(1, Math.floor(bitmap.width * scale));
      canvas.height = Math.max(1, Math.floor(bitmap.height * scale));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const preview = capturePreview(canvas);
      return [{ page: 1, method: "ocr", ...(await ocr(canvas, preview)) }];
    }

    progress("Opening PDF document…", 10);
    const pdfjs = await import("pdfjs-dist");
    const { default: workerUrl } = await import(
      "pdfjs-dist/build/pdf.worker.min.mjs?url"
    );
    check();
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
    const bytes = new Uint8Array(await file.arrayBuffer());
    check();
    loadingTask = pdfjs.getDocument({
      data: bytes,
      isEvalSupported: false,
      stopAtErrors: true,
      verbosity: 0,
      cMapUrl: `${assets}cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${assets}standard_fonts/`,
      wasmUrl: `${assets}wasm/`,
      maxImageSize: limits.imagePixels,
    });
    const pdf = await loadingTask.promise;
    check();
    if (pdf.numPages > limits.pages)
      throw new Error("Use a PDF with at most 5 pages.");

    const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      check();
      pageLabelPrefix = pdf.numPages > 1 ? `Page ${i}/${pdf.numPages} · ` : "";
      progress(`Reading page ${i} of ${pdf.numPages}…`, Math.round(((i - 1) / pdf.numPages) * 90) + 5);
      const page = await pdf.getPage(i);
      let content = { items: [] };
      if (!forceOCR) {
        try {
          content = await abortable(page.getTextContent());
        } catch {
          check();
          progress(`Text layer unavailable on page ${i}. Reading its image…`, 25);
        }
      }
      check();
      const text = assemblePdfPageText(content.items);
      if (text.length > limits.text)
        throw new Error("Document text limit exceeded");

      const unit = page.getViewport({ scale: 1 });
      // Sparse text may be only a scanner watermark; OCR that page instead.
      if (!forceOCR && readableText(text)) {
        let preview = null;
        try {
          const previewScale = Math.min(1.4, 680 / Math.max(1, unit.width));
          const previewViewport = page.getViewport({ scale: previewScale });
          canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.ceil(previewViewport.width));
          canvas.height = Math.max(1, Math.ceil(previewViewport.height));
          const pCtx = canvas.getContext("2d");
          pCtx.fillStyle = "#ffffff";
          pCtx.fillRect(0, 0, canvas.width, canvas.height);
          renderTask = page.render({ canvasContext: pCtx, viewport: previewViewport });
          await renderTask.promise;
          renderTask = null;
          check();
          preview = pCtx.getImageData(0, 0, canvas.width, canvas.height);
        } catch {
          renderTask = null;
          check();
          preview = null;
        } finally {
          if (canvas) {
            canvas.width = canvas.height = 0;
            canvas = null;
          }
        }
        pages.push({ page: i, method: "pdf", text, preview });
      } else {
        const scale = Math.min(
          3,
          Math.sqrt(limits.pixels / (unit.width * unit.height)),
        );
        const viewport = page.getViewport({ scale });
        canvas = document.createElement("canvas");
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        renderTask = page.render({
          canvasContext: ctx,
          viewport,
        });
        await renderTask.promise;
        renderTask = null;
        check();
        const preview = capturePreview(canvas);
        pages.push({ page: i, method: "ocr", ...(await ocr(canvas, preview)) });
        canvas.width = canvas.height = 0;
        canvas = null;
      }
      page.cleanup();
    }
    return pages;
  } catch (error) {
    if (signal.aborted) throw abortError();
    // Do not retain library error objects: they can contain fragments of document data.
    if (error.name === "PasswordException")
      // eslint-disable-next-line preserve-caught-error
      throw new Error(
        "This PDF is password protected. Use an unlocked copy or manual entry.",
      );
    if (/Choose a|File content|too large|at most/.test(error.message))
      throw error;
    // eslint-disable-next-line preserve-caught-error
    throw new Error(
      "Could not read this document. It may be damaged, empty, or too difficult to read. Try a clearer copy or manual entry.",
    );
  } finally {
    signal.removeEventListener("abort", dispose);
    dispose();
    bitmap?.close();
    if (canvas) canvas.width = canvas.height = 0;
  }
}
