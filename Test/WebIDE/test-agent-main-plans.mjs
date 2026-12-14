import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile} from 'node:fs/promises';
import path from 'node:path';
const url='http://127.0.0.1:8866';
const post=async(route,body)=>{const response=await fetch(url+route,{method:'POST',headers:{'Content-Type':'application/json','Sec-Fetch-Site':'same-origin'},body:JSON.stringify(body)});const result=await response.json();assert.equal(result.success,true,JSON.stringify(result));return result;};
// Reuse the public lifecycle fixture: create a legacy plan before a separate main opens it.
const status=await post('/status',{});
const projectRoot=await mkdtemp(path.join(status.writablePath,'i2-plan-scope-'));
await mkdir(path.join(projectRoot,'.agent','plan'),{recursive:true});
await writeFile(path.join(projectRoot,'.agent','plan','PLAN.md'),'legacy private plan');
await writeFile(path.join(projectRoot,'.agent','plan','PROGRESS.md'),'legacy private progress');
const legacy=(await post('/agent/session/create',{projectRoot,title:'Legacy plan'})).session;
const independent=(await post('/agent/session/create',{projectRoot,title:'Independent plan',newSession:true})).session;
assert.equal((await post('/agent/session/get',{sessionId:legacy.id})).hasActivePlan,true);
assert.equal((await post('/agent/session/get',{sessionId:independent.id})).hasActivePlan,false,'a new conversation must not inherit the old living plan');
console.log('Independent living plans passed');
