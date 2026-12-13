// Resolve from this module so deployments under a project subpath work offline too.
const root = new URL('./vendor/mediapipe/', import.meta.url).href;
const assets = { root, model: root + 'pose.task' };

export async function initializePose(count, assets) {
  const { root, model } = assets;
  const { FilesetResolver, PoseLandmarker } = await import(root + 'vision_bundle.mjs');
  const fileset = await FilesetResolver.forVisionTasks(root + 'wasm');
  return PoseLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: model },
    runningMode: 'VIDEO',
    numPoses: count,
  });
}

function workerClient() {
  // MediaPipe's Emscripten loader calls importScripts. This must be a classic worker.
  const worker = new Worker(new URL('./vision-worker.mjs?v=6', import.meta.url));
  let pending;
  let closed = false;

  const close = (error = new DOMException('姿态检测已关闭', 'AbortError')) => {
    if (closed) return;
    closed = true;
    worker.terminate();
    pending?.reject(error);
    pending = undefined;
  };

  worker.addEventListener('error', (event) => close(new Error(event.message || '姿态检测 Worker 失败')));
  worker.addEventListener('messageerror', () => close(new Error('无法读取姿态检测 Worker 的返回结果')));
  worker.addEventListener('message', ({ data }) => {
    const request = pending;
    pending = undefined;
    if (data.error) request?.reject(new Error(data.error));
    else request?.resolve(data.landmarks);
  });

  return {
    close,
    request(message, transfer = []) {
      if (closed) return Promise.reject(new DOMException('姿态检测已关闭', 'AbortError'));
      if (pending) return Promise.reject(new Error('请等待上一帧完成后再检测'));
      return new Promise((resolve, reject) => {
        pending = { resolve, reject };
        try {
          worker.postMessage(message, transfer);
        } catch (error) {
          pending = undefined;
          reject(error);
        }
      });
    },
  };
}

export async function createVision(count, { forceMainThread = false, signal } = {}) {
  if (!Number.isInteger(count) || count < 1) throw new RangeError('舞者人数必须为正整数');
  if (signal?.aborted) throw new DOMException('已取消识别','AbortError');
  let client;
  let instance;
  let closed = false;

  if (!forceMainThread && typeof Worker === 'function' && typeof createImageBitmap === 'function') {
    let timeout;
    const cancel = () => client?.close();
    try {
      client = workerClient();
      signal?.addEventListener('abort',cancel,{once:true});
      // Allow for the first download of the model and WebAssembly on a shared network.
      timeout = setTimeout(() => client?.close(new Error('姿态检测 Worker 初始化超时')), 90000);
      await client.request({ type: 'init', count, assets });
    } catch (error) {
      client?.close();
      if (signal?.aborted) throw error;
      client = undefined;
      console.warn('姿态检测 Worker 启动失败，改用主线程。', error);
    } finally {
      signal?.removeEventListener('abort',cancel);
      clearTimeout(timeout);
    }
  }
  if (signal?.aborted) {
    client?.close();
    throw new DOMException('已取消识别','AbortError');
  }
  if (!client) instance = await initializePose(count, assets);

  return {
    get backend() {
      return client ? 'worker' : 'main';
    },

    async detect(video, timestampMs) {
      if (closed) throw new DOMException('姿态检测已关闭', 'AbortError');
      if (client) {
        const bitmap = await createImageBitmap(video);
        try {
          if (closed) throw new DOMException('姿态检测已关闭', 'AbortError');
          return await client.request({ type: 'detect', bitmap, timestampMs }, [bitmap]);
        } finally {
          bitmap.close();
        }
      }
      const result = instance.detectForVideo(video, timestampMs);
      try {
        return result.landmarks;
      } finally {
        result.close();
      }
    },

    close() {
      if (closed) return;
      closed = true;
      client?.close();
      instance?.close();
    },
  };
}
