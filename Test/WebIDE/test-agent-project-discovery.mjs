// Caller-owned real Dora HTTP boundary. Restore the original workspace even on failure.
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
const root=path.resolve(process.env.DORA_ENGINE_ROOT);
const base='http://127.0.0.1:8866';
async function post(route,body={}) {
 const response=await fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json','Sec-Fetch-Site':'same-origin'},body:JSON.stringify(body)});
 assert.equal(response.status,200,route);
 const value=await response.json();assert.equal(value.success,true,`${route}: ${JSON.stringify(value)}`);return value;
}
if(process.argv.includes('--probe-discovery')) {
 await post('/agent/projects');
 console.log('Read-only discovery endpoint probe passed');
 process.exit(0);
}
const status=await post('/status');
assert.equal(path.resolve(status.assetPath),path.join(root,'Assets'),'refuse unrelated engine');
const previous=status.writablePath;
assert.ok(previous);
const temporary=await mkdtemp(path.join(tmpdir(),'dora-project-groups-'));
const workspace=path.join(temporary,'Workspace'),other=path.join(temporary,'Other');
const paths=['Workspace/Game/Resources','Workspace/Game/Nested','Workspace/Empty','Workspace/Resources','Workspace/.git/Ignored','Other/New'];
for(const item of paths)await mkdir(path.join(temporary,item),{recursive:true});
for(const item of ['Workspace/Game/init.lua','Workspace/Game/Nested/INIT.tsx','Workspace/Empty/init.yue','Workspace/.git/Ignored/init.lua','Other/New/init.lua','Workspace/root.txt','Workspace/Resources/loose.txt','Workspace/Game/Resources/sprite.png','Workspace/Game/Nested/file.ts'])await writeFile(path.join(temporary,item),'-- fixture\n');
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
 await rm(temporary,{recursive:true,force:true});
}
