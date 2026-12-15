// Actual Web IDE Local CLI New action against the owned native fixture, no user browser attachment.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,mkdtemp} from 'node:fs/promises';
import path from 'node:path';
import {openLocalBrowser} from './fixtures/native-local-browser.mjs';
const engine=path.resolve(process.env.DORA_ENGINE_ROOT);const output=path.join(engine,'build/test-results/local-cli-browser');await mkdir(output,{recursive:true});
const api=await openLocalBrowser();let ui;
const report={};
try{
 const post=async(route,body)=>{const r=await api.post(route,body);assert.equal(r.success,true,JSON.stringify(r));return r;};
 const status=await post('/status',{});assert.equal(path.resolve(status.assetPath),path.join(engine,'Assets'));
 const fixture=JSON.parse(await readFile(path.join(engine,'build/test-results/local-cli-continuation.json'),'utf8'));const config=fixture.providers[0].config;
 const projectRoot=await mkdtemp(path.join(status.writablePath,'issue10-local-ui-'));await writeFile(path.join(projectRoot,'init.lua'),'-- shared UI current file\n');report.projectRoot=projectRoot;
 const source=(await post('/agent/session/create',{projectRoot,title:'Visible Local CLI source',newSession:true})).session;report.source=source.id;
 await post('/agent/session/send-local',{sessionId:source.id,prompt:'UI_SOURCE_HISTORY',localAgentConfigId:config});
 for(let n=0;n<100;n++){const d=await post('/agent/session/get',{sessionId:source.id});if(d.session.currentTaskStatus==='DONE')break;await new Promise(r=>setTimeout(r,50));}
 const original=await post('/agent/session/get',{sessionId:source.id});const binding=(await post('/agent/session/local/info',{sessionId:source.id})).info;
 ui=await openLocalBrowser();const c=ui.client;await c.send('Fetch.enable',{patterns:[{urlPattern:'*/editing-info',requestStage:'Request'}]});await c.send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
 const url=new URL(process.argv.find(a=>a.startsWith('--url='))?.slice(6)??'http://127.0.0.1:3010');assert.equal(url.hostname,'127.0.0.1');url.searchParams.set('file',path.join(projectRoot,'init.lua'));
 await c.send('Page.navigate',{url:url.href});await c.wait(`location.origin===${JSON.stringify(url.origin)}`);await c.evaluate(`localStorage.setItem('dora.agent.backendId','local:${config}')`);await c.send('Page.reload');
 const current=`[...document.querySelectorAll('[data-agent-session-id]')].find(e=>e.checkVisibility())`;
 await c.wait(`${current}?.getAttribute('data-agent-session-id')==='${source.id}'`);
 const button=`[...document.querySelectorAll('[data-agent-new-session="true"]')].find(e=>e.checkVisibility())`;
 await c.wait(`${button}&&!${button}.disabled`);
 const screen=async name=>{const r=await c.send('Page.captureScreenshot',{format:'png'});await writeFile(path.join(output,name+'.png'),Buffer.from(r.data,'base64'));};
 await screen('source-before-new');await c.evaluate(`${button}.click()`);
 await c.wait(`${current}?.getAttribute('data-agent-session-id')!=='${source.id}'&&Number(${current}?.getAttribute('data-agent-session-id'))>0`);
 const selected=Number(await c.evaluate(`${current}.getAttribute('data-agent-session-id')`));report.created=selected;
 const fresh=await post('/agent/session/get',{sessionId:selected});assert.equal(fresh.session.kind,'main');assert.equal(fresh.session.rootSessionId,selected);assert.equal(fresh.messages.length,0);assert.notEqual(fresh.session.memoryScope,source.memoryScope);assert.equal((await post('/agent/session/local/info',{sessionId:selected})).info,undefined);
 assert.deepEqual((await post('/agent/session/get',{sessionId:source.id})).messages,original.messages);assert.deepEqual((await post('/agent/session/local/info',{sessionId:source.id})).info,binding);
 await screen('new-independent-main');
 // Resume original and first-send new through production backend to establish independent provider identities.
 for(const [id,prompt] of [[selected,'UI_NEW_MAIN_FIRST'],[source.id,'UI_SOURCE_RESUME']]){await post('/agent/session/send-local',{sessionId:id,prompt,localAgentConfigId:config});for(let n=0;n<100;n++){const d=await post('/agent/session/get',{sessionId:id});if(d.session.currentTaskStatus==='DONE')break;await new Promise(r=>setTimeout(r,50));}}
 assert.equal((await post('/agent/session/local/info',{sessionId:source.id})).info.resumeId,binding.resumeId);assert.notEqual((await post('/agent/session/local/info',{sessionId:selected})).info.resumeId,binding.resumeId);
 report.sourceResumePreserved=true;console.log(JSON.stringify(report));console.log('PASS actual Local CLI New creates/selects independent main and preserves original history/resume');
}catch(error){report.failure=error.stack;if(ui){try{await writeFile(path.join(output,'failure-dom.txt'),await ui.client.evaluate('document.body.innerText'));const screen=await ui.client.send('Page.captureScreenshot',{format:'png'});await writeFile(path.join(output,'failure.png'),Buffer.from(screen.data,'base64'));}catch{}}throw error;}finally{await writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));if(ui)await ui.close();await api.close();}
