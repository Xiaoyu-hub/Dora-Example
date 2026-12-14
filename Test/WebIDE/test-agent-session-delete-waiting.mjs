import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
const url='http://127.0.0.1:8866';
const post=async(route,body)=>{const response=await fetch(url+route,{method:'POST',headers:{'Content-Type':'application/json','Sec-Fetch-Site':'same-origin'},body:JSON.stringify(body)});const result=await response.json();assert.equal(result.success,true,`${route}: ${JSON.stringify(result)}`);return result;};
assert.equal(path.resolve((await post('/status',{})).assetPath),path.join(path.resolve(process.env.DORA_ENGINE_ROOT),'Assets'),'refuse unrelated service');
const seen=[];
const server=createServer(async(req,res)=>{
 let raw='';for await(const chunk of req)raw+=chunk;
 const body=JSON.parse(raw);seen.push(body);
 const question={title:'Choose direction',questions:[{id:'direction',prompt:'What direction?',type:'text',required:true}]};
 const message={role:'assistant',content:null,tool_calls:[{id:'question-'+seen.length,type:'function',function:{name:'ask_user',arguments:JSON.stringify(question)}}]};
 if(body.stream){res.writeHead(200,{'Content-Type':'text/event-stream'});res.write(`data: ${JSON.stringify({choices:[{index:0,delta:{...message,tool_calls:message.tool_calls.map((call,index)=>({...call,index}))},finish_reason:'tool_calls'}]})}\n\n`);res.end('data: [DONE]\n\n');}
 else{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({choices:[{index:0,message,finish_reason:'tool_calls'}]}));}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let config;
try{
 const name='i4-delete-waiting-'+Date.now();
 await post('/llm/create',{name,url:`http://127.0.0.1:${server.address().port}/v1/chat/completions`,model:'fixture',key:'fixture'});
 config=(await post('/llm/list',{})).items.find(item=>item.name===name);
 const projectRoot=await mkdtemp(path.join(tmpdir(),'dora-main-questionnaires-'));
 await writeFile(path.join(projectRoot,'init.lua'),'-- fixture\n');
 const sessions=[];
 for(let index=0;index<2;index++){
  const session=(await post('/agent/session/create',{projectRoot,title:'Plan '+index,newSession:true})).session;sessions.push(session);
  await writeFile(path.join(projectRoot,'.agent',session.memoryScope,'MEMORY.md'),`## Private identity\nprivate-session-${index}-marker\n`);
  await post('/agent/session/send',{sessionId:session.id,prompt:`Discuss private-session-${index}-marker and ask a question`,workMode:'plan',llmConfigId:config.id});
  let detail;
  for(let attempt=0;attempt<180;attempt++){
   detail=await post('/agent/session/get',{sessionId:session.id});
   if(detail.pendingQuestionnaire)break;
   assert.notEqual(detail.session.currentTaskStatus,'FAILED',JSON.stringify(detail));
   await new Promise(resolve=>setTimeout(resolve,100));
  }
  assert.equal(detail.pendingQuestionnaire?.sessionId,session.id,'each main can publish its own pending questionnaire');
 }
 for(const session of sessions){const detail=await post('/agent/session/get',{sessionId:session.id});assert.equal(detail.pendingQuestionnaire?.sessionId,session.id);assert.equal(detail.messages.filter(item=>item.role==='user').length,1);}
 const tasksBefore=(await post('/agent/storage/usage',{})).usage.records.tasks;
 await post('/agent/session/delete',{sessionId:sessions[0].id});
 const survivor=await post('/agent/session/get',{sessionId:sessions[1].id});
 assert.equal(survivor.pendingQuestionnaire?.sessionId,sessions[1].id,'the other questionnaire remains actionable');
 const tasksAfter=(await post('/agent/storage/usage',{})).usage.records.tasks;
 assert.equal(tasksAfter,tasksBefore-1,'the deleted waiting task is no longer retained as active private data');
 assert.ok(seen.length>=2);
 console.log(JSON.stringify({projectRoot,sessions,requests:seen.length},null,2));
 console.log('Deleting a waiting conversation removes its private task and preserves the other questionnaire');
}finally{if(config)await post('/llm/delete',{id:config.id});await new Promise(resolve=>server.close(resolve));}
