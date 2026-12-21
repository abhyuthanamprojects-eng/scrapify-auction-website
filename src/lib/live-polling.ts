/** Refresh serially so slow responses cannot overwrite newer auction data. */
export function createLivePoller<T>(options: {
  load: (signal: AbortSignal) => Promise<T>;
  onData: (data: T) => void;
  onError: (error: unknown) => void;
  intervalMs?: number;
}) {
  let stopped = false;
  let pending = false;
  let running: Promise<void> | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let controller: AbortController | undefined;

  function refresh(): Promise<void> {
    if (stopped) return Promise.resolve();
    if (timer !== undefined) clearTimeout(timer);
    if (running) {
      pending = true;
      return running;
    }

    running = (async () => {
      do {
        pending = false;
        controller = new AbortController();
        const timeout = setTimeout(() => controller?.abort(), 12000);
        try {
          const data = await options.load(controller.signal);
          if (!stopped && !pending) options.onData(data);
        } catch (error) {
          if (!stopped && !pending) options.onError(error);
        } finally {
          clearTimeout(timeout);
          controller.abort();
          controller = undefined;
        }
      } while (pending && !stopped);
    })().finally(() => {
      running = null;
      if (!stopped) timer = setTimeout(() => void refresh(), options.intervalMs ?? 5000);
    });
    return running;
  }

  function stop() {
    stopped = true;
    pending = false;
    controller?.abort();
    if (timer !== undefined) clearTimeout(timer);
  }

  return { refresh, stop };
}
