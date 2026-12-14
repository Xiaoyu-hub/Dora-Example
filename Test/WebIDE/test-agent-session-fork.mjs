import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
async function post(route,body,success=true){const response=await fetch('http://127.0.0.1:8866'+route,{method:'POST',headers:{'Content-Type':'application/json','Sec-Fetch-Site':'same-origin'},body:JSON.stringify(body)});assert.equal(response.status,200,route);const result=await response.json();if(success)assert.equal(result.success,true,`${route}: ${JSON.stringify(result)}`);return result;}
assert.equal(path.resolve((await post('/status',{})).assetPath),path.join(path.resolve(process.env.DORA_ENGINE_ROOT),'Assets'));
// Missing route is the first RED, without mutating another owner's service.
const invalid=await post('/agent/session/fork',{sessionId:-1,messageId:-1},false);
assert.equal(invalid.success,false);
if(process.argv.includes('--probe-only'))process.exit(0);
const requests=[];
const server=createServer(async(req,res)=>{
 let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw);requests.push(body);
 const last=body.messages.filter(m=>m.role==='user').map(m=>JSON.stringify(m.content)).filter(text=>/PAST_ONLY|FUTURE_ONLY|Continue this branch/.test(text)).at(-1)??'';
 const message=last.includes('PAST_ONLY')&&!body.messages.some(m=>m.role==='tool')
  ? {role:'assistant',content:null,tool_calls:[{id:'fixture-read',type:'function',function:{name:'read_file',arguments:JSON.stringify({reads:[{path:'init.lua'}]})}}]}
  : {role:'assistant',content:last.includes('FUTURE_ONLY')?'FUTURE_REPLY':'PAST_REPLY'};
 if(body.stream){res.writeHead(200,{'Content-Type':'text/event-stream'});res.write(`data: ${JSON.stringify({choices:[{index:0,delta:{...message,tool_calls:message.tool_calls?.map((c,index)=>({...c,index}))},finish_reason:message.tool_calls?'tool_calls':'stop'}]})}\n\n`);res.end('data: [DONE]\n\n');}
 else{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({choices:[{index:0,message,finish_reason:message.tool_calls?'tool_calls':'stop'}]}));}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let config;
const projectRoot=await mkdtemp(path.join(tmpdir(),'dora-fork-'));const bytes='-- current project bytes, never rewind\n';await writeFile(path.join(projectRoot,'init.lua'),bytes);
const sessions=[];
async function detail(id){return post('/agent/session/get',{sessionId:id});}
async function send(id,prompt){await post('/agent/session/send',{sessionId:id,prompt,llmConfigId:config.id});let d;for(let n=0;n<200;n++){d=await detail(id);if(d.session.currentTaskStatus!=='RUNNING'&&!d.session.currentTaskFinalizing)return d;await new Promise(resolve=>setTimeout(resolve,50));}assert.fail('task did not settle');}
try{
 const name='i5-fork-'+Date.now();await post('/llm/create',{name,url:`http://127.0.0.1:${server.address().port}/v1/chat/completions`,model:'fixture',key:'fixture'});config=(await post('/llm/list',{})).items.find(x=>x.name===name);
 const source=(await post('/agent/session/create',{projectRoot,title:'Source exploration',newSession:true})).session;sessions.push(source);
 const first=await send(source.id,'PAST_ONLY chosen first instruction');assert.ok(first.steps.some(s=>s.tool==='read_file'&&s.status==='DONE'),'fixture completed actual tool action');const chosen=first.messages.find(m=>m.role==='assistant');assert.ok(chosen);
 const final=await send(source.id,'FUTURE_ONLY later instruction');assert.ok(final.messages.some(m=>m.content==='FUTURE_REPLY'),'fixture generated later assistant reply');
 // Source memory can summarize later facts. No current summary is a fork snapshot.
 for(const file of ['MEMORY.md','PROJECT_MEMORY.md','SESSION_SUMMARY.md'])await writeFile(path.join(projectRoot,'.agent',source.memoryScope,file),'FUTURE_MEMORY_SENTINEL');

 const fork=(await post('/agent/session/fork',{sessionId:source.id,messageId:chosen.id})).session;sessions.push(fork);
 assert.notEqual(fork.id,source.id);assert.notEqual(fork.memoryScope,source.memoryScope);assert.equal(fork.rootSessionId,fork.id);assert.equal(fork.kind,'main');assert.equal(fork.parentSessionId,undefined);assert.equal(fork.currentTaskId,undefined);
 assert.equal(fork.fork.sourceSessionId,source.id);assert.equal(fork.fork.sourceMessageId,chosen.id);assert.equal(fork.fork.sourceTitle,'Source exploration');
 const inherited=await detail(fork.id);assert.deepEqual(inherited.messages.map(m=>[m.role,m.content]),first.messages.map(m=>[m.role,m.content]));assert.ok(inherited.messages.every(m=>!m.taskId));assert.equal(inherited.steps.length??0,0);
 assert.deepEqual((await detail(source.id)).messages,final.messages,'fork leaves original conversation untouched');
 assert.equal(await readFile(path.join(projectRoot,'init.lua'),'utf8'),bytes);
 await post('/agent/session/delete',{sessionId:source.id});sessions.splice(sessions.indexOf(source),1);
 assert.deepEqual((await detail(fork.id)).session.fork,fork.fork,'provenance survives source deletion');
 const before=requests.length;await send(fork.id,'Continue this branch on current project files');assert.ok(requests.length>before);
 const context=JSON.stringify(requests[before].messages);assert.match(context,/PAST_ONLY/);assert.match(context,/PAST_REPLY/);assert.ok(context.includes('Historical completed tool activity'),'completed read_file context must be inherited');assert.ok(requests[before].messages.every(m=>!m.tool_calls&&!m.tool_call_id),'inherited tool activity is valid inert context');assert.doesNotMatch(context,/FUTURE_ONLY|FUTURE_REPLY|FUTURE_MEMORY_SENTINEL/);
 assert.equal(await readFile(path.join(projectRoot,'init.lua'),'utf8'),bytes);
 console.log(JSON.stringify({projectRoot,source:source.id,fork:fork.id,chosen:chosen.id}));console.log('Fork inherits inclusive prefix, continues privately, and survives source deletion without rewinding files');
}finally{for(const s of sessions)await post('/agent/session/delete',{sessionId:s.id},false);if(config)await post('/llm/delete',{id:config.id});await new Promise(resolve=>server.close(resolve));}
