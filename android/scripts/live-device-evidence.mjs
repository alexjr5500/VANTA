#!/usr/bin/env node
/**
 * VANTA Live physical Android evidence collector (Node 22 + Android platform-tools).
 * No credentials, logcat, device serials in reports, network service requests,
 * APK installation, app launch, system setting changes or production package operations.
 * Requires a separately reviewed nonproduction frontend/backend, dedicated LiveKit
 * project, synthetic users and an already-installed internal test package.
 * Config assertions are operator attestations, NOT proof of deployed isolation.
 *
 * Run: node android/scripts/live-device-evidence.mjs --self-test
 *      node android/scripts/live-device-evidence.mjs config.json evidence.json
 * Config keys: isolationReviewed, syntheticAccountsOnly, realPaymentsDisabled,
 * productionPushDisabled (all true only after independent verification), package,
 * commit (full SHA), previewOrigin, testApiOrigin, productionApiOrigin,
 * testMediaOrigin, productionMediaOrigin, network (wifi/mobile/weak-wifi/handoff),
 * role (host/viewer). Do not put credentials in this file.
 * Select exactly one authorized ADB device. Use wireless debugging, unplug power,
 * hold brightness/scene/network constant. Start an isolated synthetic live session
 * manually before collecting. A 30-minute session records battery temperature
 * (NOT SoC temperature), battery percentage, thermal status where available and
 * WebView version. Capture sync and presented-frame timings independently.
 * No result alone establishes a release pass. Never distribute a debug APK.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { performance } from 'node:perf_hooks';

function origin(value, schemes) {
  const m=typeof value==='string' && value.match(/^(https:|wss:)\/\/([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)\/?$/i);
  if(!m || !schemes.includes(m[1].toLowerCase()) || !m[2].includes('.') || m[2].split('.').some(x=>!x || x.length>63 || x.startsWith('-') || x.endsWith('-'))) throw Error('invalid origin');
  return m[2].toLowerCase();
}

function validateConfig(c) {
  if(!c || c.isolationReviewed!==true || c.syntheticAccountsOnly!==true || c.realPaymentsDisabled!==true || c.productionPushDisabled!==true) throw Error('isolated deployment review required');
  if(!['com.vanta.app.debug','com.vanta.app.liveqa'].includes(c.package)) throw Error('only an isolated internal package is allowed');
  if(!/^[a-f0-9]{40}$/.test(c.commit||'')) throw Error('full commit SHA required');
  const preview=origin(c.previewOrigin,['https:']);
  if(!preview.endsWith('-vanta-73db.vercel.app')) throw Error('VANTA preview required');
  const api=origin(c.testApiOrigin,['https:']),prodApi=origin(c.productionApiOrigin,['https:']);
  const media=origin(c.testMediaOrigin,['https:','wss:']),prodMedia=origin(c.productionMediaOrigin,['https:','wss:']);
  if(!media.endsWith('.livekit.cloud') || !prodMedia.endsWith('.livekit.cloud') || media===prodMedia || api===prodApi || api==='vanta-nu.vercel.app' || api===preview) throw Error('distinct nonproduction API and LiveKit project required');
  if(!['wifi','mobile','weak-wifi','handoff'].includes(c.network)||!['host','viewer'].includes(c.role)) throw Error('invalid test scenario');
  return {commit:c.commit,package:c.package,network:c.network,role:c.role};
}

function parseBattery(raw) {
  const field=(name)=>raw.match(new RegExp('^[ \\t]*'+name+':[ \\t]*([^\\r\\n]+)$','m'))?.[1].trim();
  const level=Number(field('level')),scale=Number(field('scale')),temp=Number(field('temperature'));
  const powered=['AC powered','USB powered','Wireless powered','Dock powered'].map(field);
  if(![level,scale,temp].every(Number.isFinite)||scale<=0||level<0||level>scale||temp< -200||temp>1000||powered.slice(0,3).some(x=>!['true','false'].includes(x))||(powered[3]!==undefined&&!['true','false'].includes(powered[3]))) throw Error('battery data unavailable');
  if(powered.includes('true')||field('status')==='2') throw Error('device is charging; unplug before measurement');
  if(/UPDATES STOPPED/i.test(raw)) throw Error('simulated battery data refused');
  return {batteryPct:Math.round(level/scale*1000)/10,batteryTemperatureC:temp/10};
}

function parseThermal(raw) {
  const m=raw.match(/^\s*Thermal Status:\s*([0-6])\s*$/mi);
  return m?Number(m[1]):null;
}

function parseWebView(raw) {
  const m=raw.match(/Current WebView package \(name, version\):\s*\(([a-zA-Z0-9._]+),\s*([0-9]+(?:\.[0-9]+){1,4})\)/);
  return m?{package:m[1],version:m[2]}:null;
}

function selfTest() {
  let n=0;const assert=v=>{if(!v)throw Error('self-test failed');n++};
  const rejects=f=>{let failed=false;try{f()}catch{failed=true}assert(failed)};
  const c={isolationReviewed:true,syntheticAccountsOnly:true,realPaymentsDisabled:true,productionPushDisabled:true,package:'com.vanta.app.debug',commit:'a'.repeat(40),previewOrigin:'https://example-vanta-73db.vercel.app',testApiOrigin:'https://test.example.org',productionApiOrigin:'https://api.example.org',testMediaOrigin:'wss://test.livekit.cloud',productionMediaOrigin:'https://prod.livekit.cloud',network:'wifi',role:'viewer'};
  assert(validateConfig(c).role==='viewer');
  rejects(()=>validateConfig({...c,package:'com.vanta.app'}));
  rejects(()=>validateConfig({...c,testMediaOrigin:'wss://prod.livekit.cloud'}));
  rejects(()=>validateConfig({...c,testApiOrigin:c.productionApiOrigin}));
  rejects(()=>validateConfig({...c,previewOrigin:'https://vanta-nu.vercel.app'}));
  rejects(()=>validateConfig({...c,previewOrigin:'https://example-vanta-73db.vercel.app/path'}));
  rejects(()=>validateConfig({...c,realPaymentsDisabled:false}));
  rejects(()=>validateConfig({...c,productionPushDisabled:false}));
  const b='  AC powered: false\n  USB powered: false\n  Wireless powered: false\n  status: 3\n  level: 83\n  scale: 100\n  temperature: 327\n';
  assert(parseBattery(b).batteryTemperatureC===32.7);
  assert(parseBattery(b).batteryPct===83);
  rejects(()=>parseBattery(b.replace('USB powered: false','USB powered: true')));
  rejects(()=>parseBattery(b.replace('temperature: 327','temperature: unknown')));
  rejects(()=>parseBattery('UPDATES STOPPED\n'+b));
  assert(parseThermal('Thermal Status: 3')===3);
  assert(parseThermal('unknown')===null);
  assert(parseWebView('Current WebView package (name, version): (com.google.android.webview, 140.0.1.2)').version==='140.0.1.2');
  assert(parseWebView('unknown')===null);
  return n;
}

function adb(...args) {
  try {return execFileSync('adb',args,{encoding:'utf8',timeout:15000,maxBuffer:1024*1024,stdio:['ignore','pipe','pipe']});}
  catch {throw Error('ADB command failed; no raw device output saved');}
}
function oneDevice() {
  const rows=adb('devices').trim().split(/\r?\n/).slice(1).filter(Boolean);
  if(rows.length!==1 || !/^\S+\s+device$/.test(rows[0])) throw Error('exactly one authorized ADB device required');
  return rows[0].split(/\s+/)[0];
}
async function main() {
  if(process.argv.length===3&&process.argv[2]==='--self-test'){
    console.log('Device evidence self-tests passed: '+selfTest());return;
  }
  if(process.argv.length!==4) throw Error('usage: node live-device-evidence.mjs config.json evidence.json');
  const config=validateConfig(JSON.parse(readFileSync(process.argv[2],'utf8')));
  const serial=oneDevice();
  const shell=(...args)=>adb('-s',serial,'shell',...args);
  function checkDevice(){
    if(oneDevice()!==serial) throw Error('test device changed');
    if(!shell('pm','path',config.package).trim().startsWith('package:')) throw Error('internal test package not installed');
  }
  checkDevice();
  const sdk=Number(shell('getprop','ro.build.version.sdk').trim());
  if(!Number.isInteger(sdk)||sdk<24||sdk>100) throw Error('unsupported Android API level');
  let webView=null;
  try{webView=parseWebView(shell('dumpsys','webviewupdate'));}catch{}
  const start=performance.now(),samples=[];
  const report={schemaVersion:1,...config,androidApi:sdk,webView,complete:false,samples};
  const target=process.argv[3];
  // Exclusive create: never overwrite an existing run. Incomplete evidence
  // remains explicitly incomplete on interruption or severe thermal conditions.
  writeFileSync(target,JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600});
  for(let i=0;i<=30;i++){
    if(i>0)await delay(Math.max(0,start+i*60000-performance.now()));
    checkDevice();
    const battery=parseBattery(shell('dumpsys','battery'));
    let thermalStatus=null;
    try{thermalStatus=parseThermal(shell('dumpsys','thermalservice'));}catch{}
    samples.push({elapsedSeconds:Math.round((performance.now()-start)/1000),...battery,thermalStatus});
    writeFileSync(target,JSON.stringify(report,null,2)+'\n',{mode:0o600});
    if(thermalStatus!==null&&thermalStatus>=4)throw Error('severe thermal condition: stop the device test');
  }
  report.complete=true;
  report.batteryPercentagePointDrop=Math.round((samples[0].batteryPct-samples.at(-1).batteryPct)*10)/10;
  report.maxBatteryTemperatureC=Math.max(...samples.map(x=>x.batteryTemperatureC));
  writeFileSync(target,JSON.stringify(report,null,2)+'\n',{mode:0o600});
  console.log('30-minute device evidence collected; manual media and security acceptance still required.');
}
main().catch(error=>{console.error('Android evidence collection stopped: '+(error instanceof SyntaxError?'invalid config JSON':error.message));process.exitCode=1;});
