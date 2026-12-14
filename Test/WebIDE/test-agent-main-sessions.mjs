import assert from 'node:assert/strict';
import {mkdtemp, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';

// The caller owns this live service. Never launch, stop, or attach to a different asset root.
const root = path.resolve(process.env.DORA_ENGINE_ROOT);
const url = process.argv.find(value => value.startsWith('--url='))?.slice(6) ?? 'http://127.0.0.1:8866';
async function post(route, body) {
 const response = await fetch(url + route, {method: 'POST', headers: {'Content-Type':'application/json','Sec-Fetch-Site':'same-origin'}, body:JSON.stringify(body)});
 assert.equal(response.status,200,`${route}: HTTP ${response.status}`);
 const result = await response.json();
 assert.equal(result.success,true,`${route}: ${JSON.stringify(result)}`);
 return result;
}
const status = await post('/status',{});
assert.equal(path.resolve(status.assetPath),path.join(root,'Assets'),'refuse unrelated service');
const projectRoot = await mkdtemp(path.join(tmpdir(),'dora-main-sessions-'));
await writeFile(path.join(projectRoot,'init.lua'),'-- shared project fixture\n');
const original = (await post('/agent/session/create',{projectRoot,title:'Legacy'})).session;
const first = (await post('/agent/session/create',{projectRoot,title:'First',newSession:true})).session;
const second = (await post('/agent/session/create',{projectRoot,title:'Second',newSession:true})).session;
assert.notEqual(first.id,original.id,'explicit new must not reopen the old conversation');
assert.notEqual(second.id,first.id,'each explicit new must create another conversation');
assert.notEqual(first.memoryScope,original.memoryScope,'private memory belongs to one conversation');
assert.notEqual(second.memoryScope,first.memoryScope);
for (const session of [original,first,second]) {
 assert.equal(session.rootSessionId,session.id);
 assert.equal(session.kind,'main');
 assert.equal((await post('/agent/session/get',{sessionId:session.id})).session.memoryScope,session.memoryScope);
}
const reopened = (await post('/agent/session/create',{projectRoot,title:'Open again'})).session;
assert.equal(reopened.id,second.id,'ordinary open restores the existing conversation');
const listed = (await post('/agent/session/list',{projectRoot})).sessions;
assert.deepEqual(listed.map(item=>item.id).sort((a,b)=>a-b),[original.id,first.id,second.id]);
console.log(JSON.stringify({projectRoot,sessions:[original,first,second]},null,2));
console.log('Independent main session HTTP lifecycle passed');
