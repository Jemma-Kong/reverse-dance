// Serialized into a classic worker. Keep this function independent of module scope.
export function workerMain(initializePose) {
  let pose;

  self.addEventListener('message', async ({ data }) => {
    try {
      if (data.type === 'init') {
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
}
