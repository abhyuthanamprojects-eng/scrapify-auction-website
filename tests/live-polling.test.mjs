import test from "node:test";
import assert from "node:assert/strict";
import { createLivePoller } from "../src/lib/live-polling.ts";

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

test("coalesces refreshes and fetches again after an in-flight request", async () => {
  const first = deferred();
  const second = deferred();
  const values = [];
  let calls = 0;
  const poller = createLivePoller({
    load: () => (++calls === 1 ? first.promise : second.promise),
    onData: (value) => values.push(value),
    onError: (error) => { throw error; },
  });
  const initial = poller.refresh();
  const queued = poller.refresh();
  void poller.refresh();
  assert.equal(calls, 1);
  first.resolve(105);
  await Promise.resolve();
  assert.equal(calls, 2);
  second.resolve(110);
  await Promise.all([initial, queued]);
  assert.deepEqual(values, [110]);
  poller.stop();
});

test("stopping ignores an outstanding response", async () => {
  const request = deferred();
  const values = [];
  const poller = createLivePoller({
    load: () => request.promise,
    onData: (value) => values.push(value),
    onError: (error) => values.push(error),
  });
  const refresh = poller.refresh();
  poller.stop();
  request.resolve(120);
  await refresh;
  assert.deepEqual(values, []);
});

test("polling recovers after a failed request", async () => {
  const errors = [];
  let calls = 0;
  const recovered = deferred();
  const poller = createLivePoller({
    intervalMs: 5,
    load: async () => {
      if (++calls === 1) throw new Error("temporary failure");
      return 115;
    },
    onData: (value) => recovered.resolve(value),
    onError: (error) => errors.push(error.message),
  });
  try {
    await poller.refresh();
    assert.equal(await recovered.promise, 115);
    assert.deepEqual(errors, ["temporary failure"]);
  } finally {
    poller.stop();
  }
});
