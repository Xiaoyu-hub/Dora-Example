// Prepare durable unsent forks, restart the owned engine, then execute without --prepare.
import assert from 'node:assert/strict';
import {readFile,writeFile,readdir,unlink} from 'node:fs/promises';
import path from 'node:path';
import {buildLocalCliFixture} from './fixtures/local-cli-fixture.mjs';
import {openLocalBrowser} from './fixtures/native-local-browser.mjs';
const engine=path.resolve(process.env.DORA_ENGINE_ROOT),reportPath=path.join(engine,'build/test-results/local-cli-continuation.json');const report=JSON.parse(await readFile(reportPath,'utf8'));const browser=await openLocalBrowser();
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function post(route,body,success=true){const r=await browser.post(route,body);if(success)assert.equal(r.success,true,JSON.stringify(r));return r;}
async function detail(id){return post('/agent/session/get',{sessionId:id});}
async function info(id){return (await post('/agent/session/local/info',{sessionId:id})).info;}
async function send(id,prompt,config){await post('/agent/session/send-local',{sessionId:id,prompt,localAgentConfigId:config});for(let n=0;n<150;n++){const d=await detail(id);if(d.session.currentTaskStatus!=='RUNNING')return d;await delay(50);}assert.fail('task failed to settle');}
function alive(pid){try{process.kill(pid,0);return true;}catch{return false;}}
async function requests(root){const r=[];for(const f of await readdir(root))if(f.endsWith('.request.json'))r.push(JSON.parse((await readFile(path.join(root,f),'utf8')).replace(/^\uFEFF/,'')));return r;}
try{
 assert.equal(path.resolve((await post('/status',{})).assetPath),path.join(engine,'Assets'));
 if(process.argv.includes('--prepare')){
  await buildLocalCliFixture(report.root);
  for(const p of report.providers){const original=await detail(p.fork);const chosen=original.messages.find(m=>m.role==='assistant');p.pendingFork=(await post('/agent/session/fork',{sessionId:p.fork,messageId:chosen.id})).session.id;assert.equal(await info(p.pendingFork),undefined);}
  await writeFile(reportPath,JSON.stringify(report,null,2));console.log('Prepared unsent independent CLI forks for full engine restart');
 }else if(process.argv.includes('--retention-only')){
  const p=report.providers[0],session=(await detail(p.pendingFork)).session;
  // SESSION has a bounded retention window; visible copied history remains durable.
  await writeFile(path.join(session.projectRoot,'.agent',session.memoryScope,'SESSION.jsonl'),JSON.stringify({lastConsolidatedIndex:0})+'\n'+JSON.stringify({message:{role:'user',content:'NEWER_RETAINED_MODEL_RECORD'}})+'\n');
  const old=await info(session.id);await unlink(path.join(p.nativeRoot,old.resumeId));
  const prompt='RETENTION_GAP_RECOVERY_'+Date.now();assert.equal((await send(session.id,prompt,p.config)).session.currentTaskStatus,'DONE');
  const replay=(await requests(p.nativeRoot)).find(r=>r.prompt.includes(prompt)&&r.resume===null);assert.ok(replay);assert.match(replay.prompt,/PAST_PREFIX_codex/,'missing retained model prefix must fall back to durable visible fork history');assert.doesNotMatch(replay.prompt,/FUTURE_ONLY|FUTURE_PRIVATE_MEMORY/);
  console.log('PASS missing-resume recovery retains copied visible history across bounded model-history retention gaps');
 }else{
  if(!process.argv.includes('--concurrency-only')){
  for(const p of report.providers){
   assert.equal((await info(p.fork)).resumeId,p.resumeId,'destination provider identity persisted across full restart');
   assert.equal((await send(p.fork,'AFTER_ENGINE_RESTART_'+p.provider,p.config)).session.currentTaskStatus,'DONE');
   const resumed=(await requests(p.nativeRoot)).find(r=>r.prompt.includes('AFTER_ENGINE_RESTART_'+p.provider));assert.equal(resumed.resume,p.resumeId);assert.doesNotMatch(resumed.prompt,/PAST_PREFIX_/);
   await post('/agent/session/delete',{sessionId:p.fork});
   assert.equal(await info(p.pendingFork),undefined);
   if(p.provider==='codex'){assert.equal((await send(p.pendingFork,'FAIL_BEFORE_ID',p.config)).session.currentTaskStatus,'FAILED');assert.equal((await info(p.pendingFork)).resumeId,'');}
   assert.equal((await send(p.pendingFork,'FRESH_AFTER_RESTART_'+p.provider,p.config)).session.currentTaskStatus,'DONE');
   const fresh=(await requests(p.nativeRoot)).find(r=>r.prompt.includes('FRESH_AFTER_RESTART_'+p.provider));assert.equal(fresh.resume,null);assert.match(fresh.prompt,new RegExp('PAST_PREFIX_'+p.provider));assert.doesNotMatch(fresh.prompt,/FUTURE_ONLY|CONTINUE_FORK_|NORMAL_RESUME_|AFTER_ENGINE_RESTART_|FUTURE_PRIVATE_MEMORY/);
  }
  report.restarted=true;await writeFile(reportPath,JSON.stringify(report,null,2));
  }
  // Two same-project CLI mains run independently. Deletion waits for only the target.
  const p=report.providers[0];const a=(await post('/agent/session/create',{projectRoot:report.projectRoot,title:'Running CLI A',newSession:true})).session;const b=(await post('/agent/session/create',{projectRoot:report.projectRoot,title:'Running CLI B',newSession:true})).session;
  try{
   for(const s of [a,b])await post('/agent/session/send-local',{sessionId:s.id,prompt:'HOLD_CLI_'+s.id,localAgentConfigId:p.config});
   let ia,ib;for(let n=0;n<100;n++){ia=await info(a.id);ib=await info(b.id);if(ia?.resumeId&&ib?.resumeId)break;await delay(50);}assert.ok(ia.resumeId&&ib.resumeId);assert.notEqual(ia.resumeId,ib.resumeId);
   const ca=path.join(p.nativeRoot,ia.resumeId+'.child.pid'),cb=path.join(p.nativeRoot,ib.resumeId+'.child.pid');let childA,childB;
   for(let n=0;n<80;n++){try{childA=Number(await readFile(ca,'utf8'));childB=Number(await readFile(cb,'utf8'));break;}catch{await delay(50);}}
   assert.ok(alive(childA)&&alive(childB),'both real CLI task trees are running');
   assert.equal((await detail(a.id)).session.currentTaskStatus,'RUNNING');assert.equal((await detail(b.id)).session.currentTaskStatus,'RUNNING');
   await post('/agent/session/delete',{sessionId:a.id});assert.equal((await post('/agent/session/get',{sessionId:a.id},false)).success,false);assert.equal(await info(a.id),undefined);assert.equal(alive(childA),false,'deleted target CLI child process stopped');assert.equal(alive(childB),true,'other main CLI child remains alive');
   assert.equal((await detail(b.id)).session.currentTaskStatus,'RUNNING');assert.equal((await info(b.id)).resumeId,ib.resumeId);
   assert.equal((await send(p.pendingFork,'INDEPENDENT_FORK_DURING_OTHER_RUN',p.config)).session.currentTaskStatus,'DONE');assert.equal((await detail(b.id)).session.currentTaskStatus,'RUNNING');
   await post('/agent/task/stop',{sessionId:b.id});for(let n=0;n<100;n++){if((await detail(b.id)).session.currentTaskStatus!=='RUNNING')break;await delay(50);}assert.equal((await detail(b.id)).session.currentTaskStatus,'STOPPED');assert.equal(alive(childB),false,'explicit stop cleans only its own CLI tree');
   report.concurrent={deleted:a.id,survived:b.id,independentFork:p.pendingFork};
  }finally{for(const s of [a,b])await post('/agent/session/delete',{sessionId:s.id},false).catch(()=>{});}
  const large=(await post('/agent/session/create',{projectRoot:report.projectRoot,title:'Oversize reference',newSession:true})).session;
  let largeFork;
  try{const seed=await send(large.id,'X'.repeat(12000),report.providers[0].config);assert.equal(seed.session.currentTaskStatus,'DONE');largeFork=(await post('/agent/session/fork',{sessionId:large.id,messageId:seed.messages.find(m=>m.role==='assistant').id})).session.id;const tooLarge=await send(largeFork,'Y'.repeat(3000),report.providers[0].config);assert.equal(tooLarge.session.currentTaskStatus,'FAILED');assert.match(JSON.stringify(tooLarge.steps),/command-line context limit.*earlier fork point/);assert.match(tooLarge.messages.at(-1).content,/^Y{3000}$/,'rejected transport preserves the accepted instruction');}finally{if(largeFork)await post('/agent/session/delete',{sessionId:largeFork});await post('/agent/session/delete',{sessionId:large.id});}
  assert.equal(await readFile(path.join(report.projectRoot,'init.lua'),'utf8'),'-- shared current file\n');report.restarted=true;await writeFile(reportPath,JSON.stringify(report,null,2));console.log(JSON.stringify(report.concurrent));console.log('PASS independent CLI IDs/resume, unsent fork context after restart/source deletion, simultaneous mains and target-only stop/delete');
 }
}finally{await browser.close();}
