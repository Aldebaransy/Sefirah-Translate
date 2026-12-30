// node --experimental-default-type=module --test tests/reader.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {MODELS, DEFAULTS, saveSettings, reserveRequest, getUsage} from '../src/background/store.js';
import {generate} from '../src/background/gemini.js';
import {imageSystem} from '../src/background/prompt.js';
function storage() {
  const values = {};
  return {get:async k=>({[k]:structuredClone(values[k])}),set:async d=>Object.assign(values,structuredClone(d)),remove:async k=>delete values[k]};
}
globalThis.chrome = {storage:{session:storage(),local:storage()},runtime:{}};
await chrome.storage.session.set({apiKey:'fixture'});
test('privacy and opt-in defaults',()=>{
  assert.equal(DEFAULTS.pageText,false);
  assert.equal(DEFAULTS.retryBubble,false);
  assert.equal(DEFAULTS.offscreen,false);
});
test('source detection',()=>assert.match(imageSystem('tr'),/Korean, Japanese and Chinese/));
test('single request test mode', async()=>{
  let count=0;
  globalThis.fetch=async()=>{count++;return Response.json({},{status:503})};
  await assert.rejects(generate({model:DEFAULTS.model,test:true}),{code:'server'});
  assert.equal(count,1);
});
test('daily fallback stops after Helium',async()=>{
  const models=[];
  globalThis.fetch=async url=>{
    models.push(url.split('/').pop().split(':')[0]);
    return Response.json({error:{details:[{violations:[{quotaId:'PerDay'}]}]}},{status:429});
  };
  await assert.rejects(generate({model:DEFAULTS.model}),{code:'quota'});
  await assert.rejects(generate({model:DEFAULTS.model}),{code:'quota'});
  assert.deepEqual(models,['gemini-3.5-flash-lite','gemini-3.1-flash-lite','gemini-helium']);
  assert.equal(MODELS[models[2]].next,undefined);
});
test('parallel reservations obey local cap',async()=>{
  const {requests}=await getUsage();
  await saveSettings({dailyLimit:requests+2});
  const result=await Promise.all(Array.from({length:6},()=>reserveRequest(DEFAULTS.model)));
  assert.equal(result.filter(Boolean).length,2);
});
test('abort during reservation restores both counters without sending',async()=>{
  await chrome.storage.session.remove('busy');
  await saveSettings({dailyLimit:100});
  const before=await getUsage();
  const controller=new AbortController();
  const write=chrome.storage.local.set;
  chrome.storage.local.set=async d=>{await write(d);controller.abort()};
  let sent=0;
  globalThis.fetch=async()=>{sent++};
  try {
    await assert.rejects(generate({model:DEFAULTS.model,signal:controller.signal}),{code:'cancelled'});
    assert.equal(sent,0);
    assert.deepEqual(await getUsage(),before);
  } finally {chrome.storage.local.set=write}
});

import {compare} from '../src/popup/releases.js';
test('compare stable versions numerically, reject ambiguous tags',()=>{
  assert.equal(compare('v0.10.0','0.7.0'),1);
  assert.equal(compare('v0.6.0','0.7.0'),-1);
  assert.equal(compare('0.7.0.0','0.7.0'),0);
  assert.throws(()=>compare('0.8.0-beta','0.7.0'));
});
