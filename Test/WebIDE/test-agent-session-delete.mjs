import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile, access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';

// Live service ownership is a caller prerequisite. This test never launches Dora.
const root = path.resolve(process.env.DORA_ENGINE_ROOT);
const url = 'http://127.0.0.1:8866';
async function request(route, body) {
 const response = await fetch(url + route, {method:'POST', headers:{'Content-Type':'application/json','Sec-Fetch-Site':'same-origin'},body:JSON.stringify(body)});
 assert.equal(response.status,200,`${route}: HTTP ${response.status}`);
 return response.json();
}
async function post(route, body) { const result=await request(route,body);assert.equal(result.success,true,`${route}: ${JSON.stringify(result)}`);return result; }
assert.equal(path.resolve((await post('/status',{})).assetPath),path.join(root,'Assets'),'refuse unrelated service');
const projectRoot=await mkdtemp(path.join(tmpdir(),'dora-session-delete-'));
const files={'init.lua':'-- preserve project source\n','.agent/PROJECT_MEMORY.md':'shared project facts\n','.agent/plan/notes.md':'unrelated project notes\n','art.bin':'\0\u0001\u0002unchanged'};
for(const [file,bytes] of Object.entries(files)){await mkdir(path.dirname(path.join(projectRoot,file)),{recursive:true});await writeFile(path.join(projectRoot,file),bytes);}
const create=async(title,newSession=true)=>(await post('/agent/session/create',{projectRoot,title,newSession})).session;
const legacy=await create('Legacy',false),target=await create('Delete me'),other=await create('Keep me');
await writeFile(path.join(projectRoot,'.agent/plan/PLAN.md'),'Legacy private plan');
await writeFile(path.join(projectRoot,'.agent/plan/PROGRESS.md'),'Legacy private progress');
const child=(await post('/agent/session/create-sub',{parentSessionId:target.id,title:'Owned child'})).session;
for(const item of [target,other,child])await writeFile(path.join(projectRoot,'.agent',item.memoryScope,'private-marker.txt'),`private ${item.id}`);
const deletion=await post('/agent/session/delete',{sessionId:target.id});
assert.deepEqual([...deletion.deletedSessionIds].sort((a,b)=>a-b),[target.id,child.id].sort((a,b)=>a-b),'delete only the owned task tree');
for(const item of [target,child]){
 assert.equal((await request('/agent/session/get',{sessionId:item.id})).success,false,'deleted chat is unavailable');
 await assert.rejects(access(path.join(projectRoot,'.agent',item.memoryScope)),'private artifacts removed');
}
assert.equal((await post('/agent/session/get',{sessionId:other.id})).session.id,other.id);
assert.equal(await readFile(path.join(projectRoot,'.agent',other.memoryScope,'private-marker.txt'),'utf8'),`private ${other.id}`);
assert.deepEqual((await post('/agent/session/list',{projectRoot})).sessions.map(item=>item.id).sort((a,b)=>a-b),[legacy.id,other.id].sort((a,b)=>a-b));
for(const [file,bytes]of Object.entries(files))assert.equal(await readFile(path.join(projectRoot,file),'utf8'),bytes,`preserve ${file}`);
assert.equal((await request('/agent/session/delete',{sessionId:target.id})).success,false,'repeat deletion is not false success');
await post('/agent/session/delete',{sessionId:legacy.id});
await assert.rejects(access(path.join(projectRoot,'.agent/plan/PLAN.md')),'legacy private plan removed with its owner');
await assert.rejects(access(path.join(projectRoot,'.agent/plan/PROGRESS.md')));
await post('/agent/session/delete',{sessionId:other.id});
assert.equal(((await post('/agent/session/list',{projectRoot})).sessions??[]).length,0,'deleting the final conversation leaves no implicit replacement');
for(const [file,bytes]of Object.entries(files))assert.equal(await readFile(path.join(projectRoot,file),'utf8'),bytes);
console.log(JSON.stringify({projectRoot,deleted:deletion.deletedSessionIds}));
console.log('Targeted session deletion preserves other conversations and project bytes');
