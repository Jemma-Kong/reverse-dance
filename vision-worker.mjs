let pose;

self.addEventListener('message', async ({ data }) => {
  try {
    if (data.type === 'init') {
      const { initializePose } = await import('./vision.mjs?v=6');
      pose = await initializePose(data.count, data.assets);
      self.postMessage({});
      return;
    }

    try {
      const result = pose.detectForVideo(data.bitmap, data.timestampMs);
      try {
        self.postMessage({ landmarks: result.landmarks });
      } finally {
        result.close();
      }
    } finally {
      data.bitmap.close();
    }
  } catch (error) {
    self.postMessage({ error: error.message || String(error) });
  }
});
