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
