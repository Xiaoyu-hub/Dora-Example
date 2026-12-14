// Caller-owned native Dora HTTP lifecycle + real native CLI protocol subprocesses, no external model.
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,readdir,unlink,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {openLocalBrowser} from './fixtures/native-local-browser.mjs';
import {buildLocalCliFixture} from './fixtures/local-cli-fixture.mjs';
const engine=path.resolve(process.env.DORA_ENGINE_ROOT);
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const browser=await openLocalBrowser();
async function post(route,body,success=true){const v=await browser.post(route,body);if(success)assert.equal(v.success,true,JSON.stringify(v));return v;}

try {
const status=await post('/status',{});assert.equal(path.resolve(status.assetPath),path.join(engine,'Assets'),'refuse unrelated backend before any mutation');
const root=await mkdtemp(path.join(tmpdir(),'dora-cli-continuation-'));const projectRoot=path.join(root,'project');await mkdir(projectRoot);await writeFile(path.join(projectRoot,'init.lua'),'-- shared current file\n');
const executable=await buildLocalCliFixture(root);const configs=[],sessions=[];const report={root,projectRoot,executable,backendAssets:status.assetPath,providers:[]};
const detail=id=>post('/agent/session/get',{sessionId:id});
const info=async id=>(await post('/agent/session/local/info',{sessionId:id})).info;
async function send(id,prompt,config){await post('/agent/session/send-local',{sessionId:id,prompt,localAgentConfigId:config});for(let n=0;n<300;n++){const d=await detail(id);if(d.session.currentTaskStatus!=='RUNNING'&&!d.session.currentTaskFinalizing)return d;await delay(50);}assert.fail('local task failed to settle');}
async function requests(directory){const result=[];for(const f of await readdir(directory))if(f.endsWith('.request.json'))result.push(JSON.parse((await readFile(path.join(directory,f),'utf8')).replace(/^\uFEFF/,'')));return result;}
async function create(title){const s=(await post('/agent/session/create',{projectRoot,title,newSession:true})).session;sessions.push(s.id);return s;}
try{
 for(const provider of ['codex','claude-code','opencode','zcode']){
  const nativeRoot=path.join(root,provider);await mkdir(nativeRoot);
  const config=(await post('/local-agent/save',{name:'i10-fixture-'+provider+'-'+Date.now(),provider,executable,extraArgs:['--fixture-root',nativeRoot,'--fixture-provider',provider]})).id;configs.push(config);
  await post('/local-agent/verify',{id:config,projectRoot});
  const source=await create(provider+' source');const first=await send(source.id,'PAST_PREFIX_'+provider,config);assert.equal(first.session.currentTaskStatus,'DONE');
  const sourceInfo=await info(source.id);assert.ok(sourceInfo.resumeId);
  const chosen=first.messages.find(m=>m.role==='assistant');assert.ok(chosen);
  await send(source.id,'FUTURE_ONLY_'+provider,config);
  for(const file of ['MEMORY.md','PROJECT_MEMORY.md','SESSION_SUMMARY.md'])await writeFile(path.join(projectRoot,'.agent',source.memoryScope,file),'FUTURE_PRIVATE_MEMORY');
  const fork=(await post('/agent/session/fork',{sessionId:source.id,messageId:chosen.id})).session;sessions.push(fork.id);
  assert.equal(await info(fork.id),undefined,'fork inherits no external resume binding');
  await post('/agent/session/delete',{sessionId:source.id});sessions.splice(sessions.indexOf(source.id),1);
   const continued=await send(fork.id,'CONTINUE_FORK_'+provider,config);assert.equal(continued.session.currentTaskStatus,'DONE');
  const fresh=(await requests(nativeRoot)).find(r=>r.prompt.includes('CONTINUE_FORK_'+provider));
  assert.equal(fresh.resume,null,'first fork send starts a fresh provider context');
  assert.match(fresh.prompt,new RegExp('PAST_PREFIX_'+provider),'first fork CLI prompt includes immutable inherited prefix');
  assert.match(fresh.prompt,/CLI_REPLY_/,'copied assistant reply is included');
  assert.doesNotMatch(fresh.prompt,/FUTURE_ONLY|FUTURE_PRIVATE_MEMORY/);
  const forkInfo=await info(fork.id);assert.ok(forkInfo.resumeId);assert.notEqual(forkInfo.resumeId,sourceInfo.resumeId);
  await send(fork.id,'NORMAL_RESUME_'+provider,config);const resumed=(await requests(nativeRoot)).find(r=>r.prompt.includes('NORMAL_RESUME_'+provider));assert.equal(resumed.resume,forkInfo.resumeId);assert.doesNotMatch(resumed.prompt,/PAST_PREFIX_|Historical fork reference/,'valid resume does not replay bootstrap');
  await unlink(path.join(nativeRoot,forkInfo.resumeId));
  const recovered=await send(fork.id,'MISSING_RECOVERY_'+provider,config);assert.equal(recovered.session.currentTaskStatus,'DONE');const replay=(await requests(nativeRoot)).find(r=>r.prompt.includes('MISSING_RECOVERY_'+provider)&&r.resume===null);assert.ok(replay,'missing external ID retries fresh');assert.match(replay.prompt,new RegExp('PAST_PREFIX_'+provider));assert.match(replay.prompt,new RegExp('CONTINUE_FORK_'+provider));assert.match(replay.prompt,new RegExp('NORMAL_RESUME_'+provider));assert.doesNotMatch(replay.prompt,/FUTURE_ONLY|FUTURE_PRIVATE_MEMORY/);
  report.providers.push({provider,config,fork:fork.id,resumeId:(await info(fork.id)).resumeId,nativeRoot});
 }
 assert.equal(await readFile(path.join(projectRoot,'init.lua'),'utf8'),'-- shared current file\n');
 console.log(JSON.stringify(report,null,2));console.log('PASS fresh fork handoff, independent IDs, valid resume, missing resume replay for four native CLI protocols');
}finally{
 const output=path.join(engine,'build/test-results/local-cli-continuation.json');await mkdir(path.dirname(output),{recursive:true});await writeFile(output,JSON.stringify(report,null,2));
 // Keep successfully completed fixtures for caller-owned restart acceptance; bounded cleanup on failure only.
 if(report.providers.length!==4){for(const id of sessions)await post('/agent/session/delete',{sessionId:id},false).catch(()=>{});for(const id of configs)await post('/local-agent/delete',{id},false).catch(()=>{});}
}

} finally {await browser.close();}
