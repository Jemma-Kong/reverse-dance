import { loadAssets } from './pose-assets.mjs';
import { workerMain } from './vision-worker.mjs';
import { createDuoDetector } from './duo.mjs';

export async function initializePose(count, assets) {
  const { PoseLandmarker } = await import(assets.bundle);
  // In duo mode the same model also sees crops of the same frame. Use
  // independent inferences so tracking history never leaks across views.
  const duo = count === 2;
  const pose = await PoseLandmarker.createFromOptions(assets.fileset, {
    baseOptions: { modelAssetBuffer: assets.model },
    runningMode: duo ? 'IMAGE' : 'VIDEO',
    ...(duo ? {minPoseDetectionConfidence:.32, minPosePresenceConfidence:.4} : {}),
    numPoses: count,
  });
  return {
    detectForVideo: (frame,time) => duo ? pose.detect(frame) : pose.detectForVideo(frame,time),
    close: () => pose.close(),
  };
}

function workerClient() {
  // MediaPipe's Emscripten loader calls importScripts. This must be a classic worker.
  const source = new Blob(['(',workerMain.toString(),')(',initializePose.toString(),')'], {type:'text/javascript'});
  const url = URL.createObjectURL(source);
  let worker;
  try { worker = new Worker(url); } finally { URL.revokeObjectURL(url); }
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

async function startOnMain(count, assets, signal) {
  let cancelled = false;
  let timer;
  let abort;
  const timeout = new Promise((_,reject) => {
    abort = () => reject(new DOMException('已取消识别','AbortError'));
    signal?.addEventListener('abort',abort,{once:true});
    timer = setTimeout(() => reject(new Error('识别引擎启动超时')), 15000);
  });
  const start = initializePose(count, assets).then(pose => {
    if (cancelled) pose.close();
    return pose;
  });
  try {
    return await Promise.race([start,timeout]);
  } finally {
    cancelled = true;
    clearTimeout(timer);
    signal?.removeEventListener('abort',abort);
  }
}

export async function createVision(count, { forceMainThread = false, signal, progress } = {}) {
  if (!Number.isInteger(count) || count < 1) throw new RangeError('舞者人数必须为正整数');
  if (signal?.aborted) throw new DOMException('已取消识别','AbortError');
  const assets = await loadAssets(signal,progress);
  if (signal?.aborted) throw new DOMException('已取消识别','AbortError');
  progress?.({starting:true});
  let client;
  let instance;
  let closed = false;

  if (!forceMainThread && typeof Worker === 'function' && typeof createImageBitmap === 'function') {
    let timeout;
    const cancel = () => client?.close();
    try {
      client = workerClient();
      signal?.addEventListener('abort',cancel,{once:true});
      timeout = setTimeout(() => client?.close(new Error('姿态检测 Worker 初始化超时')), 10000);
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
  if (!client) instance = await startOnMain(count, assets, signal);

  async function infer(video, timestampMs) {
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
  }
  return {
    get backend() {
      return client ? 'worker' : 'main';
    },
    detect: count === 2 ? createDuoDetector(infer) : infer,

    close() {
      if (closed) return;
      closed = true;
      client?.close();
      instance?.close();
    },
  };
}
