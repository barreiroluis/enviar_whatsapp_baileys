import test from "node:test";
import assert from "node:assert/strict";
import { persistAcceptedMessage } from "../utils/persistAcceptedMessage.js";

test("API and cron preserve accepted sends when chat persistence fails", async () => {
  for (const source of ["api-post", "cron"]) {
    const logs = [];
    const error = new Error("database unavailable");
    await persistAcceptedMessage({
      persist: async () => { throw error; },
      id_msg: "accepted-id", account_key: "branch", source,
      logError: (...args) => logs.push(args),
    });
    assert.equal(logs.length, 1);
    assert.equal(logs[0][1], error);
    assert.deepEqual(logs[0][2], { id_msg: "accepted-id", account_key: "branch", source });
  }
});

test("persistence errors without acceptance evidence still fail", async () => {
  const error = new Error("database unavailable");
  await assert.rejects(persistAcceptedMessage({
    persist: async () => { throw error; }, id_msg: null,
    logError: () => assert.fail("must propagate"),
  }), error);
});
