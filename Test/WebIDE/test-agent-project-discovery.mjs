// Caller-owned real Dora HTTP boundary. Restore the original workspace even on failure.
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile} from 'node:fs/promises';
import {createHash,createHmac,randomBytes} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {tmpdir} from 'node:os';
import path from 'node:path';

// The browser restoration acceptance reuses the same assertions with its ordinary
// same-origin fetch transport. Standalone callers supply an actual approved auth session.
export async function verifyProjectDiscovery(post,expectedAssets=path.join(process.env.DORA_ENGINE_ROOT,'Assets')) {
const status=await post('/status');
assert.equal(path.resolve(status.assetPath),expectedAssets,'refuse unrelated engine');
const previous=status.writablePath;
assert.ok(previous);
const temporary=await mkdtemp(path.join(tmpdir(),'dora-project-groups-'));
const workspace=path.join(temporary,'Workspace'),other=path.join(temporary,'Other');
const paths=['Workspace/Game/Resources','Workspace/Game/Nested','Workspace/Empty','Workspace/Resources','Workspace/.git/Ignored','Workspace/node_modules/Ignored','Workspace/.build/Ignored','Other/New'];
for(const item of paths)await mkdir(path.join(temporary,item),{recursive:true});
for(const item of ['Workspace/Game/init.lua','Workspace/Game/Nested/INIT.tsx','Workspace/Empty/init.yue','Workspace/.git/Ignored/init.lua','Workspace/node_modules/Ignored/init.lua','Workspace/.build/Ignored/init.lua','Other/New/init.lua','Workspace/root.txt','Workspace/Resources/loose.txt','Workspace/Game/Resources/sprite.png','Workspace/Game/Nested/file.ts'])await writeFile(path.join(temporary,item),'-- fixture\n');
const setWorkspace=directory=>post('/command',{code:`Content.writablePath = ${JSON.stringify(directory.replaceAll('\\','/'))}`,log:false});
try {
 await setWorkspace(workspace);
 const discovered=await post('/agent/projects');
 assert.equal(path.resolve(discovered.workingDirectory),workspace);
 const roots=discovered.projects.map(p=>path.resolve(p.projectRoot)).sort();
 assert.deepEqual(roots,[workspace,path.join(workspace,'Game'),path.join(workspace,'Game/Nested'),path.join(workspace,'Empty')].sort(),'working root, all init projects including nested and empty, no resources/ignored dirs');
 const owner=async(relative,isDir=false)=>path.resolve((await post('/agent/project-root',{path:path.join(workspace,relative),isDir})).projectRoot);
 assert.equal(await owner('root.txt'),workspace);
 assert.equal(await owner('Resources/loose.txt'),workspace);
 assert.equal(await owner('Resources',true),workspace);
 assert.equal(await owner('Game/Resources/sprite.png'),path.join(workspace,'Game'));
 assert.equal(await owner('Game/Nested/file.ts'),path.join(workspace,'Game/Nested'));
 assert.equal(await owner('Game/Nested',true),path.join(workspace,'Game/Nested'));
 assert.ok(roots.includes(await owner('root.txt')),'file ownership and discovered project identity agree');
 const empty=path.join(workspace,'Empty');
 assert.deepEqual((await post('/agent/session/list',{projectRoot:empty})).sessions,[]);
 const first=(await post('/agent/session/create',{projectRoot:empty,newSession:true,title:'First empty-project chat'})).session;
 const second=(await post('/agent/session/create',{projectRoot:empty,newSession:true,title:'Second empty-project chat'})).session;
 assert.notEqual(first.id,second.id);
 assert.equal(first.kind,'main');assert.equal(path.resolve(first.projectRoot),empty);
 assert.deepEqual((await post('/agent/session/list',{projectRoot:empty})).sessions.map(s=>s.id).sort((a,b)=>a-b),[first.id,second.id].sort((a,b)=>a-b));
 await setWorkspace(other);
 assert.deepEqual((await post('/agent/projects')).projects.map(p=>path.resolve(p.projectRoot)).sort(),[other,path.join(other,'New')].sort(),'groups derive from current working directory');
 console.log('Live project discovery, deepest ownership, root fallback, empty-project conversations and directory switch passed');
} finally {
 await setWorkspace(previous);
 // Retain this fixture for caller-owned evidence/cleanup.
}

}
if(process.argv[1] && import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 const session=JSON.parse(process.env.DORA_TEST_AUTH_SESSION??'null');
 assert.ok(session?.sessionId&&session?.sessionSecret,'supply an approved DORA_TEST_AUTH_SESSION, or run test-workspace-restore to reuse its genuine browser control transport');
 const base=process.argv.find(a=>a.startsWith('--url='))?.slice(6)??'http://127.0.0.1:8866';
 async function post(route,data={}){
  const body=JSON.stringify(data),timestamp=String(Math.floor(Date.now()/1000)),nonce=randomBytes(16).toString('hex');
  const payload=[session.sessionId,'POST',route,timestamp,nonce,createHash('sha256').update(body).digest('hex')].join('\n');
  const headers={'Content-Type':'application/json','X-Dora-Session':session.sessionId,'X-Dora-Timestamp':timestamp,'X-Dora-Nonce':nonce,'X-Dora-Signature':createHmac('sha256',session.sessionSecret).update(payload).digest('hex')};
  const response=await fetch(base+route,{method:'POST',headers,body,signal:AbortSignal.timeout(15000)});
  assert.equal(response.status,200,route);const value=await response.json();assert.equal(value.success,true,JSON.stringify(value));return value;
 }
 if(process.argv.includes('--probe-discovery')){await post('/agent/projects');console.log('Read-only discovery probe passed');}
 else await verifyProjectDiscovery(post);
}
