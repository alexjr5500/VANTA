import test from 'node:test';
import assert from 'node:assert/strict';
import { classify } from './regional-uptime.mjs';
const m = (country, status, code) => ({status:'finished',results:[{probe:{country,city:'test'},result:{status,statusCode:code,timings:{total:150}}}]});
test('successful HTTP response and exact country',()=>{assert.equal(classify('NG',m('NG','finished',200)).outcome,'reachable');assert.equal(classify('NG',m('US','finished',200)).outcome,'no-regional-probe');});
test('timeout or HTTP error is not healthy',()=>{assert.equal(classify('NG',m('NG','failed',null)).outcome,'probe-failed');assert.equal(classify('NG',m('NG','finished',503)).outcome,'probe-failed');});
test('unfinished measurement is not an application failure',()=>{assert.equal(classify('NG',{status:'in-progress'}).outcome,'monitor-unavailable');});
