// Normalize values for parsing only. Original page text remains the evidence.
export function normalizeDigits(value) {
  return String(value).normalize("NFC").replace(/[०-९]/g, digit =>
    String(digit.charCodeAt(0) - 0x0966));
}

export function readableText(text) {
  const raw = String(text || "");
  const cidMatches = raw.match(/\(cid:\d+\)/gi) || [];
  const cleaned = raw.replace(/\(cid:\d+\)/gi, " ");
  const letters = cleaned.match(/\p{L}/gu) || [];
  const brokenChars = [...cleaned].filter(character => {
    const code = character.charCodeAt(0);
    return character === "\uFFFD" || code < 9 || (code >= 14 && code < 32) || (code >= 0xe000 && code <= 0xf8ff);
  });
  const broken = brokenChars.length + cidMatches.length * 3;
  if (letters.length < 40 || broken > Math.max(2, letters.length * 0.02)) return false;

  // Catch legacy/unmapped font streams that turn words into symbol soup or 1-letter fragments.
  const nonSpace = cleaned.replace(/\s+/g, "");
  const symbols = nonSpace.match(/[~^`\\|{}[\]<>@#$%*=+]/g) || [];
  if (nonSpace.length > 0 && symbols.length > Math.max(6, nonSpace.length * 0.18)) return false;

  const tokens = cleaned.trim().split(/\s+/).filter(Boolean);
  if (tokens.length >= 30) {
    const avgLen = tokens.reduce((sum, token) => sum + token.length, 0) / tokens.length;
    if (avgLen < 1.55) return false;
  }
  return true;
}

function estimateCharWidth(str, fontSize) {
  return str.length * fontSize * 0.45;
}

function joinRowItems(row) {
  let line = "";
  let prevEndX = null;
  let prevFontSize = 10;
  let prevText = "";

  for (const item of row.items) {
    const str = item.str;
    if (!str) continue;
    const width = item.width > 0 ? item.width : estimateCharWidth(str, item.fontSize);

    if (prevEndX !== null) {
      const gap = item.x - prevEndX;
      const baseSize = Math.max(item.fontSize, prevFontSize);
      const prevEndsSpace = /\s$/.test(prevText);
      const curStartsSpace = /^\s/.test(str);
      const curStartsMark = /^\p{M}/u.test(str);

      if (!prevEndsSpace && !curStartsSpace && !curStartsMark) {
        if (gap > baseSize * 1.8) line += "  ";
        else if (gap > baseSize * 0.16) line += " ";
      }
    }

    line += str;
    prevEndX = item.x + width;
    prevFontSize = item.fontSize;
    prevText = str;
  }

  return line.replace(/[ \t]+$/g, "");
}

// Reconstruct PDF text in visual top-to-bottom, left-to-right reading order
// using item coordinates, avoiding false spaces inside split words or dates.
export function assemblePdfPageText(items) {
  if (!Array.isArray(items) || !items.length) return "";

  const positioned = [];
  for (const item of items) {
    if (!item || typeof item.str !== "string") continue;
    const t = Array.isArray(item.transform) ? item.transform : null;
    if (!t || t.length < 6) {
      if (item.str) positioned.push({ str: item.str, x: 0, y: 0, width: 0, fontSize: 10, diagonal: false, hasTransform: false });
      continue;
    }
    const [a, b, c, d, x, y] = t;
    const scaleX = Math.hypot(a, b);
    const scaleY = Math.hypot(c, d);
    const fontSize = Math.max(6, scaleX || scaleY || Math.abs(item.height) || 10);
    // Identify ~20-70 deg diagonal watermarks when real axis-aligned content exists.
    const diagonal = scaleX > 0 && Math.abs(b) > Math.abs(a) * 0.35 && Math.abs(a) > Math.abs(b) * 0.35;
    positioned.push({
      str: item.str,
      x,
      y,
      width: Math.max(0, Number(item.width) || 0),
      fontSize,
      diagonal,
      hasTransform: true,
      hasEOL: Boolean(item.hasEOL),
    });
  }

  if (!positioned.length) return "";
  if (!positioned.some(item => item.hasTransform)) {
    return positioned.map(item => item.str).join(" ").trim();
  }

  const axisAlignedChars = positioned.reduce((sum, item) => sum + (!item.diagonal ? item.str.trim().length : 0), 0);
  const candidates = axisAlignedChars >= 12 ? positioned.filter(item => !item.diagonal && item.str.length > 0) : positioned.filter(item => item.str.length > 0);
  if (!candidates.length) return "";

  // Sort top-to-bottom (PDF y increases upward), then left-to-right.
  candidates.sort((left, right) => right.y - left.y || left.x - right.x);

  const rows = [];
  for (const item of candidates) {
    let target = null;
    for (let i = rows.length - 1; i >= 0; i--) {
      const row = rows[i];
      const tolerance = Math.max(2.5, Math.min(item.fontSize, row.fontSize) * 0.45);
      if (Math.abs(item.y - row.y) <= tolerance) {
        target = row;
        break;
      }
      if (row.y - item.y > 40) break;
    }
    if (!target) {
      rows.push({ y: item.y, fontSize: item.fontSize, items: [item] });
    } else {
      target.items.push(item);
      target.fontSize = (target.fontSize + item.fontSize) / 2;
    }
  }

  const lines = [];
  let prevRow = null;
  const lineHeights = [];
  for (let i = 1; i < rows.length; i++) {
    const dy = rows[i - 1].y - rows[i].y;
    if (dy > 2 && dy < 80) lineHeights.push(dy);
  }
  lineHeights.sort((a, b) => a - b);
  const medianLineHeight = lineHeights.length ? lineHeights[Math.floor(lineHeights.length / 2)] : 14;

  for (const row of rows) {
    row.items.sort((left, right) => left.x - right.x);
    const text = joinRowItems(row).trim();
    if (!text) continue;
    if (prevRow && prevRow.y - row.y > Math.max(medianLineHeight * 1.65, row.fontSize * 2.1)) {
      lines.push("");
    }
    lines.push(text);
    prevRow = row;
  }

  return lines.join("\n").trim();
}

function cleanOcrLine(raw) {
  return String(raw || "")
    .replace(/\r?\n+/g, " ")
    .replace(/[ \t]{3,}/g, "  ")
    .trim();
}

function isNoiseLine(text, confidence) {
  if (!text) return true;
  if (/[\p{L}\p{N}]{2,}/u.test(text)) return false;
  // Single isolated punctuation / stray border glyph with very low confidence.
  return confidence < 28 && !/\p{N}/u.test(text);
}

// Reconstruct clean OCR text using Tesseract block/line geometry when available.
// Merges split two-column key/value bands back into horizontal lines while filtering pure speck noise.
export function reconstructOcrText(data) {
  const blocks = Array.isArray(data?.blocks) ? data.blocks : null;
  if (!blocks || !blocks.length) {
    return String(data?.text || "")
      .split(/\r?\n/)
      .map(line => cleanOcrLine(line))
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  const rawLines = [];
  for (const block of blocks) {
    for (const para of block.paragraphs || []) {
      for (const line of para.lines || []) {
        const text = cleanOcrLine(line.text);
        const bbox = line.bbox;
        const conf = Number(line.confidence ?? data.confidence ?? 0);
        if (!bbox || isNoiseLine(text, conf)) continue;
        const height = Math.max(1, bbox.y1 - bbox.y0);
        rawLines.push({
          text,
          x0: bbox.x0,
          y0: bbox.y0,
          x1: bbox.x1,
          y1: bbox.y1,
          cy: (bbox.y0 + bbox.y1) / 2,
          height,
        });
      }
    }
  }

  if (!rawLines.length) {
    return String(data?.text || "").trim();
  }

  rawLines.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);

  const heights = rawLines.map(l => l.height).sort((a, b) => a - b);
  const medianHeight = heights[Math.floor(heights.length / 2)] || 20;

  // Group horizontally aligned fragments (such as left-column labels and right-column values)
  // that Tesseract placed in separate blocks at the same vertical line.
  const bands = [];
  for (const line of rawLines) {
    let matched = null;
    for (let i = bands.length - 1; i >= 0; i--) {
      const band = bands[i];
      const tolerance = Math.min(line.height, band.height) * 0.52;
      if (Math.abs(line.cy - band.cy) <= tolerance) {
        const overlapsHorizontally = band.segments.some(
          seg => !(line.x1 + 4 <= seg.x0 || seg.x1 + 4 <= line.x0),
        );
        if (!overlapsHorizontally && band.segments.length < 4) {
          matched = band;
          break;
        }
      }
      if (line.y0 - band.y1 > medianHeight * 2) break;
    }

    if (!matched) {
      bands.push({
        y0: line.y0,
        y1: line.y1,
        cy: line.cy,
        height: line.height,
        segments: [line],
      });
    } else {
      matched.segments.push(line);
      matched.y0 = Math.min(matched.y0, line.y0);
      matched.y1 = Math.max(matched.y1, line.y1);
      matched.cy = (matched.y0 + matched.y1) / 2;
    }
  }

  const output = [];
  let prevBand = null;
  for (const band of bands) {
    band.segments.sort((a, b) => a.x0 - b.x0);
    const merged = band.segments.map(seg => seg.text).join("  ").trim();
    if (!merged) continue;
    if (prevBand && band.y0 - prevBand.y1 > medianHeight * 1.15) {
      output.push("");
    }
    output.push(merged);
    prevBand = band;
  }

  return output.join("\n").trim();
}

export function scoreOcrResult(data, text) {
  const letters = (String(text || "").match(/\p{L}/gu) || []).length;
  const words = (String(text || "").match(/[\p{L}\p{N}]{2,}/gu) || []).length;
  const confidence = Number(data?.confidence || 0);
  return { letters, words, confidence };
}

export function shouldPreferRetry(primary, retry) {
  if (!retry.letters && !retry.words) return false;
  if (primary.letters < 15 && retry.letters > primary.letters) return true;
  if (retry.letters >= primary.letters * 0.85 && retry.confidence > primary.confidence + 3) return true;
  if (retry.letters > primary.letters * 1.35 && retry.confidence >= 30) return true;
  return false;
}

export const readingLanguages = {
  mixed: { label: "Hindi + English", codes: ["eng", "hin"] },
  eng: { label: "English", codes: ["eng"] },
  hin: { label: "Hindi", codes: ["hin"] },
};
