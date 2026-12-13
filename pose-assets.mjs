import manifest from './pose-manifest.mjs';

const root = new URL('./vendor/mediapipe/', import.meta.url);
const verified = new Map();
let ready;

function check(signal) {
  if (signal?.aborted) throw new DOMException('已取消识别', 'AbortError');
}

async function valid(bytes, entry) {
  if (bytes?.byteLength !== entry.size) return false;
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2,'0')).join('') === entry.hash;
}

// Restart a stalled connection, but let a slow connection keep making progress.
async function download(url, entry, signal, retry) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal.addEventListener('abort', cancel, {once:true});
  let timer;
  try {
    const watch = () => {
      clearTimeout(timer);
      timer = setTimeout(cancel, 18000);
    };
    watch();
    const response = await fetch(url, {signal:controller.signal, cache:retry ? 'reload' : 'default'});
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const reader = response.body.getReader();
    const bytes = new Uint8Array(entry.size);
    let offset = 0;
    while (true) {
      const {value,done} = await reader.read();
      if (done) break;
      watch();
      bytes.set(value, offset);
      offset += value.length;
    }
    if (offset !== entry.size || !await valid(bytes, entry)) throw new Error('识别文件校验失败');
    return bytes;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
    cancel();
  }
}

async function getPart(part, cache, signal, onRetry) {
  const url = new URL(part.path, root).href;
  if (verified.has(part.hash)) return verified.get(part.hash);
  if (cache) {
    try {
      const saved = await cache.match(url);
      if (saved) {
        const bytes = new Uint8Array(await saved.arrayBuffer());
        if (await valid(bytes,part)) return bytes;
      }
    } catch { /* Private windows and storage quotas must not block recognition. */ }
  }
  for (let attempt = 0; ; attempt++) {
    check(signal);
    try {
      const bytes = await download(url, part, signal, attempt > 0);
      cache?.put(url, new Response(bytes)).catch(() => {});
      return bytes;
    } catch (error) {
      check(signal);
      if (attempt === 2) throw Object.assign(new Error('识别资源下载失败'), {code:'download', cause:error});
      onRetry(attempt + 1);
      await new Promise(resolve => setTimeout(resolve, 500 * (attempt + 1)));
    }
  }
}

function resource(path) {
  const file = manifest[path];
  const compressed = file.parts && typeof DecompressionStream === 'function';
  const parts = compressed ? file.parts.map(p => ({...p,path:'parts/'+p.hash+'.bin'})) : [{...file,path}];
  return {
    parts,
    async unpack() {
      const buffers = parts.map(part => verified.get(part.hash));
      if (!compressed) return buffers[0];
      const stream = new Blob(buffers).stream().pipeThrough(new DecompressionStream('gzip'));
      const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
      if (!await valid(bytes,file)) throw new Error('解压后识别文件校验失败');
      return bytes;
    },
  };
}

// Keep the verified model and blob URLs for the page's lifetime, including lineup changes.
export async function loadAssets(signal, progress = () => {}) {
  check(signal);
  if (ready) return ready;
  if (!globalThis.WebAssembly || !globalThis.crypto?.subtle) throw Object.assign(new Error('浏览器不支持识别'), {code:'browser'});
  // Same SIMD probe as the vendored MediaPipe FilesetResolver.
  const simd = WebAssembly.validate(new Uint8Array([0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,10,1,8,0,65,0,253,15,253,98,11]));
  const base = 'wasm/vision_wasm_' + (simd ? '' : 'nosimd_') + 'internal';
  const files = ['vision_bundle.mjs',base+'.js',base+'.wasm','pose.task'].map(resource);
  const queue = files.flatMap(file => file.parts);
  const total = queue.reduce((n,p) => n + p.size, 0);
  let loaded = 0;
  const report = (retry = 0) => progress({loaded,total,retry});
  report();
  let cache;
  try { cache = await globalThis.caches?.open('reverse-dance-pose-v1'); } catch {}
  const batch = new AbortController();
  const cancel = () => batch.abort();
  check(signal);
  signal?.addEventListener('abort',cancel,{once:true});
  async function run() {
    while (queue.length) {
      check(batch.signal);
      const part = queue.shift();
      const data = await getPart(part, cache, batch.signal, report);
      check(batch.signal);
      verified.set(part.hash,data);
      loaded += part.size;
      report();
    }
  }
  try {
    await Promise.all(Array.from({length:4},run));
    const [bundle, loader, wasm, model] = await Promise.all(files.map(f => f.unpack()));
    check(signal);
    const blob = (bytes,type='text/javascript') => URL.createObjectURL(new Blob([bytes],{type}));
    ready = {bundle:blob(bundle), fileset:{wasmLoaderPath:blob(loader), wasmBinaryPath:blob(wasm,'application/wasm')}, model};
    verified.clear();
    return ready;
  } finally {
    cancel();
    signal?.removeEventListener('abort',cancel);
  }
}
