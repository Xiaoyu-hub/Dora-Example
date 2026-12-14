import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,writeFile,readFile,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
const url='http://127.0.0.1:8866';
async function request(route,body){const response=await fetch(url+route,{method:'POST',headers:{'Content-Type':'application/json','Sec-Fetch-Site':'same-origin'},body:JSON.stringify(body)});assert.equal(response.status,200,route);return response.json();}
async function post(route,body){const result=await request(route,body);assert.equal(result.success,true,`${route}: ${JSON.stringify(result)}`);return result;}
assert.equal(path.resolve((await post('/status',{})).assetPath),path.join(path.resolve(process.env.DORA_ENGINE_ROOT),'Assets'));
const held=[];
const server=createServer(async(req,res)=>{for await(const chunk of req){} held.push(res);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let config;const sessions=[];
try{
 const name='i4-delete-running-'+Date.now();
 await post('/llm/create',{name,url:`http://127.0.0.1:${server.address().port}/v1/chat/completions`,model:'fixture',key:'fixture'});
 config=(await post('/llm/list',{})).items.find(item=>item.name===name);
 const projectRoot=await mkdtemp(path.join(tmpdir(),'dora-delete-running-'));
 await writeFile(path.join(projectRoot,'init.lua'),'-- project bytes survive task cancellation\n');
 const target=(await post('/agent/session/create',{projectRoot,title:'Target',newSession:true})).session;
 const other=(await post('/agent/session/create',{projectRoot,title:'Independent',newSession:true})).session;
 const child=(await post('/agent/session/create-sub',{parentSessionId:target.id,title:'Target child'})).session;
 sessions.push(target,other,child);
 for(const item of sessions)await post('/agent/session/send',{sessionId:item.id,prompt:'Wait for the controlled provider',llmConfigId:config.id});
 for(let attempt=0;attempt<100&&held.length<3;attempt++)await new Promise(resolve=>setTimeout(resolve,50));
 assert.equal(held.length,3,'all three task runners reached the provider');
 const deletion=post('/agent/session/delete',{sessionId:target.id});
 await new Promise(resolve=>setTimeout(resolve,10));
 const refused=await request('/agent/session/send',{sessionId:target.id,prompt:'Must not restart or enqueue while deleting',llmConfigId:config.id});
 assert.equal(refused.success,false,'new input cannot restart a deleting tree');
 assert.match(refused.message,/session is being deleted|session not found/);
 const result=await deletion;
 assert.ok(result.deletedSessionIds.includes(target.id));assert.ok(result.deletedSessionIds.includes(child.id));
 assert.equal((await request('/agent/session/get',{sessionId:target.id})).success,false);
 assert.equal((await request('/agent/session/get',{sessionId:child.id})).success,false);
 await assert.rejects(access(path.join(projectRoot,'.agent',target.memoryScope)));
 await assert.rejects(access(path.join(projectRoot,'.agent',child.memoryScope)));
 const surviving=await post('/agent/session/get',{sessionId:other.id});
 assert.equal(surviving.session.currentTaskStatus,'RUNNING','deleting one root never stops the other root');
 assert.equal(await readFile(path.join(projectRoot,'init.lua'),'utf8'),'-- project bytes survive task cancellation\n');
 // Late transport responses cannot revive deleted runners or write their private files.
 for(const response of held){if(!response.destroyed){response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({choices:[{index:0,message:{role:'assistant',content:'Finished'},finish_reason:'stop'}]}));}}
 await new Promise(resolve=>setTimeout(resolve,250));
 assert.equal((await request('/agent/session/get',{sessionId:target.id})).success,false);
 assert.equal((await request('/agent/session/get',{sessionId:child.id})).success,false);
 await assert.rejects(access(path.join(projectRoot,'.agent',target.memoryScope)),'late responses never recreate private storage');
 await assert.rejects(access(path.join(projectRoot,'.agent',child.memoryScope)));
 console.log(JSON.stringify({projectRoot,target:target.id,child:child.id,other:other.id,deleted:result.deletedSessionIds}));
 console.log('Deleting a running tree stops its runners and preserves independent execution');
}finally{
 for(const item of sessions){const result=await request('/agent/session/get',{sessionId:item.id});if(result.success&&result.session.currentTaskStatus==='RUNNING')await request('/agent/task/stop',{sessionId:item.id});}
 for(const response of held)response.destroy();
 if(config)await post('/llm/delete',{id:config.id});
 await new Promise(resolve=>server.close(resolve));
}
