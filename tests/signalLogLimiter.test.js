import test from "node:test";
import assert from "node:assert/strict";
import { createSignalLogLimiter } from "../utils/signalLogLimiter.js";

const badMac = ["Session error:Error: Bad MAC Error: Bad MAC", "Error: Bad MAC\n at /home/container/node_modules/libsignal/src/session_cipher.js:250:16"];
const failure = ["Failed to decrypt message with any known session..."];

test("bounds a burst of libsignal traces and reports accurate record counts", () => {
  const output = [];
  const limiter = createSignalLogLimiter(line => output.push(line));
  for (let i = 0; i < 10000; i++) {
    assert.equal(limiter.handle(badMac), true);
  }
  limiter.handle(failure);
  assert.equal(output.length, 1);
  limiter.flush();
  assert.equal(output.length, 2);
  assert.match(output[1], /1 registros.*10000 intentos/);
  limiter.flush();
  assert.equal(output.length, 2);
  limiter.handle(badMac);
  limiter.flush();
  assert.match(output[2], /0 registros.*1 intentos/);
});

test("preserves unrelated errors including other session errors", () => {
  const limiter = createSignalLogLimiter(() => assert.fail("unexpected summary"));
  for (const args of [[new Error("Bad MAC")], ["MySQL unavailable"], ["Session error:Error: No session"], [badMac[0], "application stack"], ["Failed to decrypt a different message"]]) {
    assert.equal(limiter.handle(args), false);
  }
  limiter.flush();
});
