import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,writeFile,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
async function post(route,body,success=true){const response=await fetch('http://127.0.0.1:8866'+route,{method:'POST',headers:{'Content-Type':'application/json','Sec-Fetch-Site':'same-origin'},body:JSON.stringify(body)});assert.equal(response.status,200);const result=await response.json();if(success)assert.equal(result.success,true,`${route}: ${JSON.stringify(result)}`);return result;}
assert.equal(path.resolve((await post('/status',{})).assetPath),path.join(path.resolve(process.env.DORA_ENGINE_ROOT),'Assets'));
const server=createServer(async(req,res)=>{
 let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw);
 const message={role:'assistant',content:'Completed the delegated review. No project files changed.'};
 if(body.stream){res.writeHead(200,{'Content-Type':'text/event-stream'});res.write(`data: ${JSON.stringify({choices:[{index:0,delta:message,finish_reason:'stop'}]})}\n\n`);res.end('data: [DONE]\n\n');}
 else{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({choices:[{index:0,message,finish_reason:'stop'}]}));}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let config;
try{
 const name='i4-delete-artifacts-'+Date.now();await post('/llm/create',{name,url:`http://127.0.0.1:${server.address().port}/v1/chat/completions`,model:'fixture',key:'fixture'});config=(await post('/llm/list',{})).items.find(item=>item.name===name);
 const projectRoot=await mkdtemp(path.join(tmpdir(),'dora-delete-artifacts-'));await writeFile(path.join(projectRoot,'init.lua'),'-- fixture\n');
 const root=(await post('/agent/session/create',{projectRoot,title:'Completed ownership',newSession:true})).session;
 const child=(await post('/agent/session/create-sub',{parentSessionId:root.id,title:'Review'})).session;
 await post('/agent/session/send',{sessionId:child.id,prompt:'Report the completed review',llmConfigId:config.id});
 let detail;for(let attempt=0;attempt<150;attempt++){detail=await post('/agent/session/get',{sessionId:child.id},false);if(!detail.success)break;await new Promise(resolve=>setTimeout(resolve,50));}
 assert.equal(detail.success,false,'successful child leaves the live chat list');
 await access(path.join(projectRoot,'.agent',child.memoryScope));
 const result=await post('/agent/session/delete',{sessionId:root.id});
 await assert.rejects(access(path.join(projectRoot,'.agent',child.memoryScope)),'completed owned sub-agent artifacts are private deletion data');
 assert.ok(result.deletedSessionIds.includes(child.id),'completed children are included in frontend cache eviction');
 console.log(JSON.stringify({projectRoot,root:root.id,child:child.id}));
 console.log('Completed child artifacts and frontend identities are cleaned by task ownership');
}finally{if(config)await post('/llm/delete',{id:config.id});await new Promise(resolve=>server.close(resolve));}
