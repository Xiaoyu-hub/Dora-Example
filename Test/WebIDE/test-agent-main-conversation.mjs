import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
const post=async(route,body)=>{const response=await fetch('http://127.0.0.1:8866'+route,{method:'POST',headers:{'Content-Type':'application/json','Sec-Fetch-Site':'same-origin'},body:JSON.stringify(body)});const result=await response.json();assert.equal(result.success,true,`${route}: ${JSON.stringify(result)}`);return result;};
const requests=[];
const server=createServer(async(req,res)=>{
 let raw='';for await(const chunk of req)raw+=chunk;
 const body=JSON.parse(raw);requests.push(body);
 const content='Fixture conversation completed.';
 if(body.stream){res.writeHead(200,{'Content-Type':'text/event-stream'});res.write(`data: ${JSON.stringify({choices:[{index:0,delta:{role:'assistant',content},finish_reason:'stop'}]})}\n\n`);res.end('data: [DONE]\n\n');}
 else{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({choices:[{index:0,message:{role:'assistant',content},finish_reason:'stop'}]}));}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let config;
try{
 const name='i2-conversation-'+Date.now();await post('/llm/create',{name,url:`http://127.0.0.1:${server.address().port}/v1/chat/completions`,model:'fixture',key:'fixture'});
 config=(await post('/llm/list',{})).items.find(item=>item.name===name);
 const projectRoot=await mkdtemp(path.join(tmpdir(),'dora-main-conversation-'));await writeFile(path.join(projectRoot,'init.lua'),'-- shared project fixture\n');
 const first=(await post('/agent/session/create',{projectRoot,title:'First',newSession:true})).session;
 const second=(await post('/agent/session/create',{projectRoot,title:'Second',newSession:true})).session;
 for(const [session,marker]of [[first,'alpha-private-memory'],[second,'beta-private-memory']])await writeFile(path.join(projectRoot,'.agent',session.memoryScope,'MEMORY.md'),`## Session ownership\n${marker}\n`);
 async function send(session,prompt){await post('/agent/session/send',{sessionId:session.id,prompt,llmConfigId:config.id,workMode:'code'});let detail;for(let i=0;i<180;i++){detail=await post('/agent/session/get',{sessionId:session.id});if(detail.session.currentTaskStatus!=='RUNNING'&&!detail.session.currentTaskFinalizing)break;await new Promise(resolve=>setTimeout(resolve,100));}assert.equal(detail.session.currentTaskStatus,'DONE',JSON.stringify(detail));return detail;}
 await send(first,'Discuss session ownership alpha-private-memory');
 await send(second,'Discuss session ownership beta-private-memory');
 const resumed=await send(first,'Continue our existing conversation without changing files');
 assert.equal(resumed.messages.filter(item=>item.role==='user').length,2,'returning to first conversation continues its history');
 assert.equal((await post('/agent/session/get',{sessionId:second.id})).messages.filter(item=>item.role==='user').length,1,'another conversation keeps its own history');
 assert.equal(requests.length,3);
 const texts=requests.map(item=>JSON.stringify(item.messages));assert.ok(texts[0].includes('alpha-private-memory'));assert.ok(!texts[0].includes('beta-private-memory'));assert.ok(texts[1].includes('beta-private-memory'));assert.ok(!texts[1].includes('alpha-private-memory'));assert.ok(texts[2].includes('alpha-private-memory'));assert.ok(!texts[2].includes('beta-private-memory'));
 console.log(JSON.stringify({projectRoot,first:first.id,second:second.id,requests:requests.length}));console.log('Independent private memory and continued conversation passed');
}finally{if(config)await post('/llm/delete',{id:config.id});await new Promise(resolve=>server.close(resolve));}
