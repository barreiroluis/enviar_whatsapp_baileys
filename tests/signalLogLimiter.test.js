import test from "node:test";
import assert from "node:assert/strict";
import { createSignalLogLimiter } from "../utils/signalLogLimiter.js";

// libsignal passes the short prefix and stack as two separate arguments.
const badMac = ["Session error:Error: Bad MAC", "Error: Bad MAC\n at /home/container/node_modules/libsignal/src/session_cipher.js:250:16"];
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


test('agrupa las variantes reales y antiguas sin formatear ni imprimir las trazas',()=>{
 const output=[];const limiter=createSignalLogLimiter(line=>output.push(line));
 const stack='Error: Bad MAC\n at Object.verifyMAC (/home/container/node_modules/libsignal/src/crypto.js:87:15)\n at SessionCipher.doDecryptWhisperMessage (/home/container/node_modules/libsignal/src/session_cipher.js:250:16)';
 for(const prefix of ['Session error:Error: Bad MAC','Session error:Error: Bad MAC Error: Bad MAC','Session error: Error: Bad MAC','Session error:Bad MAC']) {
   for(let n=0;n<25000;n++)assert.equal(limiter.handle([prefix,stack]),true);
 }
 assert.equal(output.length,1);limiter.flush();assert.equal(output.length,2);assert.match(output[1],/100000 intentos/);
 assert.ok(output.every(line=>!line.includes('verifyMAC')&&!line.includes('/home/container')));
});

test('agrupa contadores adelantados de libsignal y los cuenta separados de Bad MAC',()=>{
 const output=[];const limiter=createSignalLogLimiter(line=>output.push(line));
 const stack='SessionError: Over 2000 messages into the future!\n at SessionCipher.fillMessageKeys (/home/container/node_modules/libsignal/src/session_cipher.js:261:19)';
 for(let n=0;n<10000;n++)assert.equal(limiter.handle(['Session error:SessionError: Over 2000 messages into the future!',stack]),true);
 assert.equal(output.length,1);limiter.flush();assert.match(output[1],/0 intentos con Bad MAC; 10000 intentos con contador adelantado/);
 assert.equal(limiter.handle(['Session error:SessionError: Over 2000 messages into the future!','application stack']),false);
 limiter.flush();assert.equal(output.length,2);
});
