import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
async function post(route,body){const r=await fetch('http://127.0.0.1:8866'+route,{method:'POST',headers:{'Content-Type':'application/json','Sec-Fetch-Site':'same-origin'},body:JSON.stringify(body)});assert.equal(r.status,200);const v=await r.json();assert.equal(v.success,true,JSON.stringify(v));return v;}
const status=await post('/status',{});assert.equal(path.resolve(status.assetPath),path.join(path.resolve(process.env.DORA_ENGINE_ROOT),'Assets'));
const requests=[],held=[];
const server=createServer(async(req,res)=>{let raw='';for await(const c of req)raw+=c;requests.push(JSON.parse(raw));held.push(res);});
await new Promise(r=>server.listen(0,'127.0.0.1',r));let config;const ids=[];
try{
 const name='i5-active-'+Date.now();await post('/llm/create',{name,url:`http://127.0.0.1:${server.address().port}/v1/chat/completions`,model:'fixture',key:'fixture'});config=(await post('/llm/list',{})).items.find(x=>x.name===name);
 const projectRoot=await mkdtemp(path.join(tmpdir(),'dora-fork-active-'));await writeFile(path.join(projectRoot,'init.lua'),'-- live shared bytes\n');
 const source=(await post('/agent/session/create',{projectRoot,title:'Active source',newSession:true})).session;ids.push(source.id);
 await post('/agent/session/send',{sessionId:source.id,prompt:'RUNNING_SOURCE_SELECTED',llmConfigId:config.id});
 for(let n=0;n<100&&held.length<1;n++)await new Promise(r=>setTimeout(r,50));assert.equal(held.length,1);
 const chosen=(await post('/agent/session/get',{sessionId:source.id})).messages[0];
 await post('/agent/session/send',{sessionId:source.id,prompt:'FUTURE_QUEUED_DO_NOT_EXECUTE',llmConfigId:config.id,submission:{delivery:'queue',requestId:'i5-queue-'+Date.now()}});
 const before=await post('/agent/session/get',{sessionId:source.id});assert.equal(before.session.currentTaskStatus,'RUNNING');assert.equal(before.session.pendingInputs.length,1);
 const fork=(await post('/agent/session/fork',{sessionId:source.id,messageId:chosen.id})).session;ids.push(fork.id);
 const branch=await post('/agent/session/get',{sessionId:fork.id});assert.equal(branch.session.status,'IDLE');assert.equal(branch.session.currentTaskId,undefined);assert.equal(branch.session.pendingInputs?.length??0,0);assert.equal(branch.pendingQuestionnaire,undefined);assert.equal(branch.hasActivePlan,false);assert.equal(branch.steps.length??0,0);
 assert.deepEqual(branch.messages.map(m=>[m.role,m.content]),[['user','RUNNING_SOURCE_SELECTED']]);assert.ok(branch.messages.every(m=>!m.taskId));
 const still=await post('/agent/session/get',{sessionId:source.id});assert.equal(still.session.currentTaskId,before.session.currentTaskId);assert.equal(still.session.currentTaskStatus,'RUNNING');assert.equal(still.session.pendingInputs.length,1);assert.equal(requests.length,1,'fork never starts or clones execution');
 await post('/agent/session/delete',{sessionId:source.id});ids.splice(ids.indexOf(source.id),1);
 assert.equal((await post('/agent/session/get',{sessionId:fork.id})).session.fork.sourceSessionId,source.id);
 assert.equal(await readFile(path.join(projectRoot,'init.lua'),'utf8'),'-- live shared bytes\n');
 console.log(JSON.stringify({projectRoot,source:source.id,fork:fork.id,chosen:chosen.id}));console.log('Fork at running user message omits later queued input and all execution ownership while source remains running');
}finally{for(const id of ids)await post('/agent/session/delete',{sessionId:id});for(const res of held)res.destroy();if(config)await post('/llm/delete',{id:config.id});server.closeAllConnections();await new Promise(r=>server.close(r));}
