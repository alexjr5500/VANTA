import { readFile, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const [baselinePath,candidatePath,outputPath]=process.argv.slice(2);
const read=async p=>JSON.parse(await readFile(p,'utf8'));
const base=await read(baselinePath),candidate=await read(candidatePath);
assert.notEqual(base.ref,candidate.ref);
const median=values=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];
const metrics=['usableMs','navigationResponseMs','domInteractiveMs','transferBytes','apiResponseBodyBytes','resourceRequests','scrollP95FrameGapMs','longFrameCount'];
const profiles={};
for(const profile of ['wifi','mobile']){
  assert.deepEqual(base.results[profile].conditions,candidate.results[profile].conditions);
  const result={};
  for(const cache of ['cold','warm']){
    const previous=base.results[profile].trials,newTrials=candidate.results[profile].trials;
    assert.equal(previous.length,5);assert.equal(newTrials.length,5);
    result[cache]={};
    for(const key of metrics){
      const before=median(previous.map(x=>x[cache][key])),after=median(newTrials.map(x=>x[cache][key]));
      assert.ok(Number.isFinite(before)&&Number.isFinite(after));
      result[cache][key]={before,after,changePercent:before?Number(((after-before)/before*100).toFixed(1)):null};
    }
  }
  profiles[profile]=result;
}
const report={baseline:base.ref,candidate:candidate.ref,profile:base.profile,trialsPerNetwork:5,profiles,flagEnabledComposer:candidate.composer};
assert.ok(candidate.composer?.stageCompletions===1&&candidate.composer?.stageAborts===1);
await writeFile(outputPath,JSON.stringify(report,null,2));
console.log('HOME_RELEASE_COMPARISON '+JSON.stringify(report));
