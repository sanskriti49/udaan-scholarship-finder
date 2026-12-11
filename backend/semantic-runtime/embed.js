import { env, pipeline as transformersPipeline } from '@huggingface/transformers';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const files = {
  'config.json': 'cb99455288675345e1a4f411438d5d0adbba5fbd3a67ea4fb03c015433b996c1',
  'tokenizer.json': '0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39',
  'tokenizer_config.json': 'a1d6bc8734a6f635dc158508bef000f8e2e5a759c7d92f984b2c86e5ff53425b',
  'onnx/model_quantized.onnx': 'f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193',
};

async function sha256(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

async function prepareAsset(path, checksum, url, download) {
  const current = await sha256(path).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (current === checksum) return;
  if (!download) throw new Error('Missing or corrupt local model asset');
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${randomUUID()}.part`;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(20 * 60_000) });
    if (!response.ok || !response.body) throw new Error('Model download failed');
    await pipeline(response.body, createWriteStream(temporary, { flags: 'wx' }));
    if (await sha256(temporary) !== checksum) throw new Error('Model asset checksum mismatch');
    await rename(temporary, path);
  } finally { await rm(temporary, { force: true }); }
}

export async function loadEncoder({ model, revision, download = false, efficient = false }) {
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  const cache = process.env.NAVIGATOR_EMBEDDING_CACHE
    ? resolve(process.env.NAVIGATOR_EMBEDDING_CACHE)
    : fileURLToPath(new URL('./.cache/', import.meta.url));
  const directory = resolve(cache, model, revision);
  await Promise.all(Object.entries(files).map(([file, checksum]) => prepareAsset(resolve(directory, file), checksum,
    `https://huggingface.co/${model}/resolve/${revision}/${file}?download=true`, download)));
  const encode = await transformersPipeline('feature-extraction', directory, {
    local_files_only: true, dtype: 'q8', device: 'cpu',
    session_options: { intraOpNumThreads: 2, interOpNumThreads: 1,
      ...(efficient ? { enableCpuMemArena: false, enableMemPattern: false } : {}) },
  });
  const run = async texts => (await encode(texts, { pooling: 'mean', normalize: true })).tolist();
  // Model limit includes the prefix and special tokens. Leave room for both
  // after decoding and re-tokenizing each overlapping content window.
  run.windows = text => {
    const tokens = encode.tokenizer.encode(text, { add_special_tokens: false });
    if (tokens.length <= 448) return [text];
    const result = [];
    for (let start = 0; start < tokens.length;) {
      let end = Math.min(start + 448, tokens.length);
      let window = encode.tokenizer.decode(tokens.slice(start, end));
      while (encode.tokenizer.encode(`passage: ${window}`).length > 512) {
        end -= 32;
        if (end - start <= 64) throw new Error('Passage cannot fit the model token budget');
        window = encode.tokenizer.decode(tokens.slice(start, end));
      }
      result.push(window);
      if (end === tokens.length) break;
      start = end - 64;
    }
    return result;
  };
  return run;
}
