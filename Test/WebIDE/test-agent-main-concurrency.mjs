// Caller owns the live engine. Real Agent loops use a controlled HTTP provider.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
const post=async(route,body)=>{const r=await fetch('http://127.0.0.1:8866'+route,{method:'POST',headers:{'Content-Type':'application/json','Sec-Fetch-Site':'same-origin'},body:JSON.stringify(body)});const v=await r.json();assert.equal(v.success,true,`${route}: ${JSON.stringify(v)}`);return v;};
const delay=()=>new Promise(r=>setTimeout(r,100));
async function until(fn,label){for(let i=0;i<200;i++){const v=await fn();if(v)return v;await delay();}throw Error(`Timeout: ${label}`);}
const held=new Map(),requests=[];
function reply(item,message){const {res,body}=item;if(res.destroyed)return;if(body.stream){res.writeHead(200,{'Content-Type':'text/event-stream'});res.write(`data: ${JSON.stringify({choices:[{index:0,delta:{...message,tool_calls:message.tool_calls?.map((c,index)=>({...c,index}))},finish_reason:message.tool_calls?'tool_calls':'stop'}]})}\n\n`);res.end('data: [DONE]\n\n');}else{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({choices:[{index:0,message,finish_reason:message.tool_calls?'tool_calls':'stop'}]}));}}
const server=createServer(async(req,res)=>{let raw='';for await(const c of req)raw+=c;const body=JSON.parse(raw);requests.push(body);const text=JSON.stringify(body.messages);const identity=text.includes('i3-child')?'child':text.includes('i3-alpha')?'alpha':'beta';held.set(identity,{res,body});});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let config;const ids=[];
try{
 const name='i3-overlap-'+Date.now();await post('/llm/create',{name,url:`http://127.0.0.1:${server.address().port}/v1/chat/completions`,model:'fixture',key:'fixture'});config=(await post('/llm/list',{})).items.find(c=>c.name===name);
 const projectRoot=await mkdtemp(path.join(tmpdir(),'dora-main-overlap-'));await writeFile(path.join(projectRoot,'init.lua'),'-- shared project\n');
 for(const identity of ['alpha','beta']){const s=(await post('/agent/session/create',{projectRoot,title:`i3-${identity}`,newSession:true})).session;ids.push(s.id);await post('/agent/session/send',{sessionId:s.id,prompt:`i3-${identity}: work in our shared project`,workMode:'code',llmConfigId:config.id});}
 await until(()=>held.has('alpha')&&held.has('beta'),'both provider requests overlap before either response');
 const running=(await post('/agent/session/list',{projectRoot})).sessions;assert.deepEqual(running.map(s=>s.currentTaskStatus),['RUNNING','RUNNING']);
 async function tool(identity,name,input){const item=held.get(identity);held.delete(identity);reply(item,{role:'assistant',content:null,tool_calls:[{id:`${identity}-${requests.length}`,type:'function',function:{name,arguments:JSON.stringify(input)}}]});await until(()=>held.has(identity),`${identity} continues after ${name}`);}
 await tool('alpha','write_file',{path:'alpha.txt',new_str:'alpha independent bytes\n'});
 await tool('beta','write_file',{path:'beta.txt',new_str:'beta independent bytes\n'});
 assert.equal(await readFile(path.join(projectRoot,'alpha.txt'),'utf8'),'alpha independent bytes\n');
 assert.equal(await readFile(path.join(projectRoot,'beta.txt'),'utf8'),'beta independent bytes\n');
 await tool('alpha','write_file',{path:'shared.txt',new_str:'shared alpha bytes\n'});
 await tool('beta','read_file',{reads:[{path:'shared.txt'}]});
 assert.ok(JSON.stringify(held.get('beta').body.messages).includes('shared alpha bytes'),'second session reads first session shared bytes');
 const child=(await post('/agent/session/create-sub',{parentSessionId:ids[0],title:'i3 child'})).session;
 ids.push(child.id);
 await post('/agent/session/send',{sessionId:child.id,prompt:'i3-child: keep this delegated task separate',llmConfigId:config.id});
 await until(()=>held.has('child'),'subagent provider request');
 const alphaDetail=await post('/agent/session/get',{sessionId:ids[0]});
 const betaDetail=await post('/agent/session/get',{sessionId:ids[1]});
 assert.ok(alphaDetail.relatedSessions.some(s=>s.id===child.id),'parent owns child state');
 assert.ok(!betaDetail.relatedSessions.some(s=>s.id===child.id),'another main does not inherit child state');
 for(let i=0;i<2;i++){await post('/agent/session/send',{sessionId:ids[i],prompt:`queued-${i}`,llmConfigId:config.id,submission:{delivery:'queue',requestId:`i3-${Date.now()}-${i}`}});const detail=await post('/agent/session/get',{sessionId:ids[i]});assert.ok(JSON.stringify(detail).includes(`queued-${i}`));assert.ok(!JSON.stringify(detail).includes(`queued-${1-i}`));}
 await post('/agent/task/stop',{sessionId:ids[0]});
 // Let cancellation complete transport; a stopped task cannot consume this response.
 reply(held.get('alpha'),{role:'assistant',content:'alpha stopped'});
 await until(async()=>((await post('/agent/session/get',{sessionId:ids[0]})).session.currentTaskStatus==='STOPPED'),'first stopped');
 assert.equal((await post('/agent/session/get',{sessionId:ids[1]})).session.currentTaskStatus,'RUNNING','stopping alpha preserves beta');
 await tool('beta','write_file',{path:'shared.txt',new_str:'shared beta bytes\n'});
 assert.equal(await readFile(path.join(projectRoot,'shared.txt'),'utf8'),'shared beta bytes\n','sessions share current file bytes without isolated directories');
 const pending=(await post('/agent/session/get',{sessionId:ids[1]})).session.pendingInputs;for(const input of pending??[])await post('/agent/session/send',{sessionId:ids[1],prompt:'',llmConfigId:config.id,submission:{action:'cancel',inputId:input.id}});
 await post('/agent/task/stop',{sessionId:ids[1]});reply(held.get('beta'),{role:'assistant',content:'Beta stopped.'});
 const done=await until(async()=>{const d=await post('/agent/session/get',{sessionId:ids[1]});return d.session.currentTaskStatus==='STOPPED'?d:false;},'beta stopped');
 assert.ok(done.messages.every(m=>m.sessionId===ids[1]));assert.ok(done.steps.every(s=>s.sessionId===ids[1]));
 console.log(JSON.stringify({projectRoot,ids,overlap:true,requests:requests.length,statuses:(await post('/agent/session/list',{projectRoot})).sessions.map(s=>[s.id,s.currentTaskStatus])}));
}finally{for(const id of ids)await post('/agent/task/stop',{sessionId:id}).catch(()=>{});for(const item of held.values())reply(item,{role:'assistant',content:'Fixture cleanup.'});if(config)await post('/llm/delete',{id:config.id});server.closeAllConnections();await new Promise(r=>server.close(r));}
