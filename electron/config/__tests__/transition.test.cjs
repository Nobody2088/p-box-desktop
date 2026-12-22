'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { StandaloneEngine } = require('../../engine.cjs');
const { valid } = require('../../quick.cjs');

test('power commands must specify direction across the IPC boundary', () => {
  for (const value of [null, undefined, 'toggle', 'restart', true, 0, {}]) assert.equal(valid('power', value), false);
  for (const value of ['connect','disconnect']) assert.equal(valid('power', value), true);
  assert.equal(valid('restart'), false);
});

test('core keeps direction during asynchronous cleanup, including failures', async () => {
  // No actual child, OS settings, traffic or user profile.
  const engine = Object.assign(Object.create(StandaloneEngine.prototype), {
    _opChain: Promise.resolve(), state: {systemProxy:{enabled:false}},
    speedTests:{cancelAll:async()=>{}}, running:false,
    getStatus(){return {running:this.running,transition:this._transition}},
    async _startCoreLow(){this.running=true},
    async _stopCoreLow(){this.running=false},
  });
  const seen=[];
  engine._saveState=async()=>{seen.push(engine.getStatus())};
  const [start,stop]=await Promise.all([engine.startCore(),engine.stopCore()]);
  assert.deepEqual(start,{running:true,transition:undefined});
  assert.deepEqual(stop,{running:false,transition:undefined});
  assert.deepEqual(seen,[{running:true,transition:'connecting'},{running:false,transition:'disconnecting'}]);
  engine.running=true;
  engine._startCoreLow=async()=>{assert.equal(engine._transition,'restarting');throw Error('fixture')};
  await assert.rejects(engine.restartCore(),/fixture/);
  assert.deepEqual(engine.getStatus(),{running:false,transition:undefined});
  engine.running=true;
  engine.state.systemProxy.enabled=true;
  engine._releaseProxy=async()=>{throw Error('denied')};
  await assert.rejects(engine.stopCore(),/denied/);
  assert.deepEqual(engine.getStatus(),{running:true,transition:undefined});
});
