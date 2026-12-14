// Isolated browser acceptance, following the engine's performance-browser runner.
// Never attaches to a user's browser/profile or launches/restarts the Dora service.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdtemp, mkdir, readFile, writeFile, rm} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';

const engine = process.env.DORA_ENGINE_ROOT;
const base = process.argv.find(a=>a.startsWith('--url='))?.slice(6) ?? 'http://127.0.0.1:3008';
assert.equal(new URL(base).hostname,'127.0.0.1','isolated acceptance targets exact loopback only');
const chromePath=process.env.DORA_PERF_CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
assert.ok(existsSync(chromePath),'installed Chrome is required');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function post(route,body){const r=await fetch('http://127.0.0.1:8866'+route,{method:'POST',signal:AbortSignal.timeout(15000),headers:{'Content-Type':'application/json','Sec-Fetch-Site':'same-origin'},body:JSON.stringify(body)});const data=await r.json();assert.equal(data.success,true,JSON.stringify(data));return data;}
const status=await post('/status',{});
const expectedAssets=process.argv.find(a=>a.startsWith('--asset-root='))?.slice(13);
assert.ok(expectedAssets,'--asset-root verifies the caller-owned stable service');
assert.equal(path.resolve(status.assetPath),path.resolve(expectedAssets));
const fixture=await mkdtemp(path.join(status.writablePath,'issue8-chat-'));
const names=['Alpha','Beta','Empty'];
for(const name of names){await mkdir(path.join(fixture,name));await writeFile(path.join(fixture,name,'init.lua'),'-- isolated project\n');await writeFile(path.join(fixture,name,`issue8-${name}.lua`),`-- ${name} editor fixture\n`);}
const roots=names.map(n=>path.join(fixture,n));
const files=names.map((n,i)=>path.join(roots[i],`issue8-${n}.lua`));
for (const file of files) assert.equal((await post('/agent/project-root',{path:file,isDir:false})).found,true,'fixture file must resolve through the actual project API');
const first=(await post('/agent/session/create',{projectRoot:roots[0],title:'Alpha first',newSession:true})).session;
const second=(await post('/agent/session/create',{projectRoot:roots[0],title:'Alpha second',newSession:true})).session;
const beta=(await post('/agent/session/create',{projectRoot:roots[1],title:'Beta only',newSession:true})).session;
const output=path.join(engine,'build/test-results/agent-workspace');await mkdir(output,{recursive:true});
const profile=await mkdtemp(path.join(tmpdir(),'dora-ide-chat-browser-'));
const browser=spawn(chromePath,['--headless=new','--remote-debugging-port=0',`--user-data-dir=${profile}`,'--no-first-run','--disable-default-apps','--disable-background-networking','--disable-component-update','--disable-sync','about:blank'],{stdio:'ignore',windowsHide:true});
const watchdog=setTimeout(()=>browser.kill(),180000);
class Client{
 constructor(url){this.id=0;this.pending=new Map();this.socket=new WebSocket(url);this.ready=new Promise((r,j)=>{this.socket.addEventListener('open',r,{once:true});this.socket.addEventListener('error',j,{once:true});});this.socket.addEventListener('message',event=>{const m=JSON.parse(event.data);if(m.method==='Page.javascriptDialogOpening'&&m.params.type==='beforeunload'){void this.send('Page.handleJavaScriptDialog',{accept:true});}if(m.method==='Fetch.requestPaused'){void this.send('Fetch.fulfillRequest',{requestId:m.params.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'application/json'}],body:Buffer.from('{"success":true}').toString('base64')});}if(!m.id)return;const p=this.pending.get(m.id);if(!p)return;this.pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);});}
 async send(method,params={}){await this.ready;const id=++this.id;return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{this.pending.delete(id);reject(Error('CDP timeout: '+method));},15000);this.pending.set(id,{resolve,reject,timer});this.socket.send(JSON.stringify({id,method,params}));});}
 async evaluate(expression){const r=await this.send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value;}
 async wait(expression){const end=Date.now()+25000;while(Date.now()<end){if(await this.evaluate(expression))return;await delay(100);}throw Error('Timed out: '+expression);}
}
let client, config, backgroundStep=0;
const provider=createServer(async(req,res)=>{
 let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw);
 let message={role:'assistant',content:'Inspect [issue8-Alpha.lua](issue8-Alpha.lua)'};
 if(JSON.stringify(body.messages).includes('issue8 background update')&&backgroundStep<2){
  const step=backgroundStep++;
  message={role:'assistant',content:null,tool_calls:[{id:'workspace-update-'+step,type:'function',function:{name:'write_file',arguments:JSON.stringify({path:step===0?'issue8-Alpha.lua':'background.lua',new_str:step===0?'-- newer background disk bytes\n':'-- background new file\n'})}}]};
 }
 const finish=message.tool_calls?'tool_calls':'stop';
 if(body.stream){res.writeHead(200,{'Content-Type':'text/event-stream'});res.write(`data: ${JSON.stringify({choices:[{index:0,delta:{...message,tool_calls:message.tool_calls?.map((call,index)=>({...call,index}))},finish_reason:finish}]})}\n\n`);res.end('data: [DONE]\n\n');}
 else{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({choices:[{index:0,message,finish_reason:finish}]}));}
});
async function turn(sessionId,prompt){
 await post('/agent/session/send',{sessionId,prompt,llmConfigId:config.id});
 const end=Date.now()+30000;while(Date.now()<end){const d=await post('/agent/session/get',{sessionId});if(d.session.currentTaskStatus!=='RUNNING')return d;await delay(100);}throw Error('Fixture Agent task did not settle');
}
const report={profile,frontend:engine,backendAssets:status.assetPath,fixture,first:first.id,second:second.id,beta:beta.id,steps:[]};
try{
 await new Promise(r=>provider.listen(0,'127.0.0.1',r));const name='issue8-ui-'+Date.now();
 await post('/llm/create',{name,url:`http://127.0.0.1:${provider.address().port}/v1/chat/completions`,model:'fixture',key:'fixture'});
 config=(await post('/llm/list',{})).items.find(c=>c.name===name);assert.ok(config);
 await turn(first.id,'Inspect the named source file');await turn(second.id,'Inspect the named source file');
 const portFile=path.join(profile,'DevToolsActivePort');const until=Date.now()+15000;while(!existsSync(portFile)&&Date.now()<until)await delay(100);const port=Number((await readFile(portFile,'utf8')).split('\n')[0]);
 const target=await(await fetch(`http://127.0.0.1:${port}/json/new?about:blank`,{method:'PUT'})).json();client=new Client(target.webSocketDebuggerUrl);
 await client.send('Page.enable');await client.send('Runtime.enable');
 // Keep this test's workspace history out of the shared native user's settings.
 await client.send('Fetch.enable',{patterns:[{urlPattern:'*/editing-info',requestStage:'Request'}]});
 await client.send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
 const url=new URL(base);url.searchParams.set('file',files[0]);await client.send('Page.navigate',{url:url.href});
 const visible=`e=>e.checkVisibility()`;
 const current=`[...document.querySelectorAll('[data-agent-session-id]')].find(${visible})`;
 const activeFile=`document.querySelector('[role=tab][aria-selected=true][data-file-key]')?.getAttribute('data-file-key')`;
 await client.wait(`${current}?.getAttribute('data-agent-session-id')==='${second.id}'`);
 assert.equal(await client.evaluate(activeFile),files[0]);

 assert.ok(await client.evaluate(`document.querySelector('[data-layout-toggle]')?.checkVisibility()`),'frontend offers IDE / Agent layout switch');
 async function click(selector){await client.evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing control');e.click();})()`);}
 async function screenshot(name){const r=await client.send('Page.captureScreenshot',{format:'png'});await writeFile(path.join(output,name+'.png'),Buffer.from(r.data,'base64'));}
 const point=await client.evaluate(`(()=>{const e=[...document.querySelectorAll('.monaco-editor .view-lines')].find(${visible});const r=e.getBoundingClientRect();return{x:r.x+100,y:r.y+12};})()`);
 await client.send('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',clickCount:1});await client.send('Input.dispatchMouseEvent',{type:'mouseReleased',...point,button:'left',clickCount:1});
 await client.send('Input.insertText',{text:'-- issue8 unsaved continuity '});
 const dirty=`document.querySelector('[data-ide-file-pane]').textContent.replaceAll('\\u00a0',' ').includes('issue8 unsaved continuity')`;
 await client.wait(dirty);
 await client.evaluate(`window.__acceptanceEditor=document.querySelector('[data-ide-file-pane] .monaco-editor')`);
 await click('[data-layout-toggle]');
 await client.wait(`document.querySelector('[data-workspace-layout]')?.dataset.workspaceLayout==='agent'`);
 await client.wait(`document.querySelector('[data-agent-project-tree]')?.checkVisibility()`);
 await client.wait(`${current}?.getAttribute('data-agent-session-id')==='${second.id}'`);
 await client.wait(`[...document.querySelectorAll('nav [data-project-root]')].some(e=>e.dataset.projectRoot===${JSON.stringify(roots[0])})`);
 assert.equal(await client.evaluate(activeFile),files[0]);
 assert.ok(await client.evaluate(`window.__acceptanceEditor===document.querySelector('[data-ide-file-pane] .monaco-editor')`),'same editor DOM survives mode switch');
 const geometry=await client.evaluate(`(()=>{const chat=document.querySelector('[data-project-chat-pane]').getBoundingClientRect();const tree=document.querySelector('[data-agent-project-tree]').getBoundingClientRect();const nav=document.querySelector('nav').getBoundingClientRect();return {chat:{x:chat.x,right:chat.right,width:chat.width},tree:{x:tree.x,right:tree.right,width:tree.width},nav:{x:nav.x,right:nav.right}}})()`);
 report.steps.push({geometry});assert.ok(geometry.nav.right<=geometry.chat.x+2);assert.ok(geometry.chat.right<=geometry.tree.x+2);assert.ok(geometry.tree.width>=300);report.steps.push({threeColumns:geometry});await screenshot('agent-tree');
 async function selectNav(root,id){await client.evaluate(`(()=>{const group=[...document.querySelectorAll('[data-project-root]')].find(e=>e.dataset.projectRoot===${JSON.stringify(root)});const row=[...group.querySelectorAll('[role=button]')].find(e=>e.textContent.includes('#${id} '));if(!row)throw Error('Missing grouped chat');row.click();})()`);await client.wait(`${current}?.getAttribute('data-agent-session-id')==='${id}'`);}
 await selectNav(roots[0],first.id);
 const draft='issue8 independent draft';
 await client.evaluate(`(()=>{const e=[...document.querySelectorAll('[data-project-chat-pane] textarea')].find(${visible});const setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;setter.call(e,${JSON.stringify(draft)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
 await selectNav(roots[0],second.id);await selectNav(roots[0],first.id);
 await client.wait(`[...document.querySelectorAll('[data-project-chat-pane] textarea')].some(e=>e.checkVisibility()&&e.value===${JSON.stringify(draft)})`);
 assert.equal(await client.evaluate(activeFile),files[0]);
 await client.wait(`[...document.querySelectorAll('[data-agent-project-tree] [data-selection-key]')].some(e=>e.dataset.selectionKey===${JSON.stringify(files[0])})`);
 await client.evaluate(`(()=>{const e=[...document.querySelectorAll('[data-agent-project-tree] [data-selection-key]')].find(e=>e.dataset.selectionKey===${JSON.stringify(files[0])});e.closest('.ant-tree-node-content-wrapper').click();})()`);
 await client.wait(`document.querySelector('[data-agent-back-to-tree]')?.checkVisibility()`);await client.wait(dirty);await screenshot('agent-editor');
 assert.ok(await client.evaluate(`window.__acceptanceEditor===document.querySelector('[data-ide-file-pane] .monaco-editor')`));
 await turn(second.id,'issue8 background update');
 assert.equal(await readFile(files[0],'utf8'),'-- newer background disk bytes\n');
 assert.equal(await readFile(path.join(roots[0],'background.lua'),'utf8'),'-- background new file\n');
 await client.wait(dirty);assert.equal(await client.evaluate(activeFile),files[0]);assert.equal(await client.evaluate(`${current}?.getAttribute('data-agent-session-id')`),String(first.id));
 report.steps.push('real background Agent writes existing/new files without stealing file, dirty buffer or selected chat');
 await click('[data-agent-back-to-tree]');await client.wait(`document.querySelector('[data-agent-project-tree]')?.checkVisibility()`);
 await client.wait(`[...document.querySelectorAll('[data-project-chat-pane] a')].some(e=>e.textContent==='issue8-Alpha.lua'&&e.checkVisibility())`);
 await client.evaluate(`[...document.querySelectorAll('[data-project-chat-pane] a')].find(e=>e.textContent==='issue8-Alpha.lua'&&e.checkVisibility()).click()`);
 await client.wait(`document.querySelector('[data-agent-back-to-tree]')?.checkVisibility()`);await client.wait(dirty);assert.equal(await client.evaluate(activeFile),files[0]);
 report.steps.push('actual conversation file link opens the shared editor on explicit click');
 await click('[data-agent-back-to-tree]');
 await selectNav(roots[1],beta.id);assert.equal(await client.evaluate(activeFile),files[0],'project/chat selection never replaces current file');
 await client.wait(`document.querySelector('[data-agent-project-tree]')?.dataset.projectRoot===${JSON.stringify(roots[1])}`);
 await selectNav(roots[0],first.id);
 await click('[data-layout-toggle]');await client.wait(`document.querySelector('[data-workspace-layout]')?.dataset.workspaceLayout==='ide'`);await client.wait(dirty);assert.equal(await client.evaluate(activeFile),files[0]);
 await client.wait(`${current}?.getAttribute('data-agent-session-id')==='${first.id}'`);
 await client.wait(`[...document.querySelectorAll('[data-project-chat-pane] textarea')].some(e=>e.checkVisibility()&&e.value===${JSON.stringify(draft)})`);
 report.steps.push('tree/file/back and cross-project chat navigation preserve edited file and same editor DOM');
 await click('[data-layout-toggle]');await client.wait(`${current}?.getAttribute('data-agent-session-id')==='${first.id}'`);await client.send('Emulation.setDeviceMetricsOverride',{width:700,height:850,deviceScaleFactor:1,mobile:false});
 await client.wait(`document.querySelector('[data-agent-files-toggle]')?.checkVisibility()`);await click('[data-agent-files-toggle]');await client.wait(`document.querySelector('[data-agent-project-tree]')?.checkVisibility()`);await screenshot('agent-narrow-tree');
 await click('[data-agent-files-close]');await client.wait(`!document.querySelector('[data-agent-project-tree]')?.checkVisibility()`);assert.ok(await client.evaluate(`${current}?.checkVisibility()`));
 report.steps.push('narrow files drawer opens/closes without leaving conversation');
 console.log(JSON.stringify(report,null,2));console.log('PASS real Agent workspace mode, tree/file/back and dirty editor continuity');
}catch(error){report.failure=error.stack;if(client){try{await writeFile(path.join(output,'failure-dom.txt'),await client.evaluate('document.body.innerText'));const r=await client.send('Page.captureScreenshot',{format:'png'});await writeFile(path.join(output,'failure.png'),Buffer.from(r.data,'base64'));}catch{}}throw error;
}finally{
 clearTimeout(watchdog);
 await writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));
 if(client){try{await client.send('Browser.close');}catch{}client.socket.close();}
 if(browser.exitCode===null){
  await Promise.race([new Promise(resolve=>browser.once('exit',resolve)),delay(2000)]);
  if(browser.exitCode===null) browser.kill(); // Only the process created with this disposable profile.
 }
 try {if(config)await post('/llm/delete',{id:config.id});} finally {provider.closeAllConnections();if(provider.listening)await new Promise(r=>provider.close(r));}
 assert.ok(path.resolve(profile).startsWith(path.resolve(tmpdir())+path.sep),'profile cleanup must remain inside OS temp');
 if (!process.argv.includes('--keep-profile')) await rm(profile,{recursive:true,force:true});
 // Keep only this named test fixture for failure investigation; session cleanup
 // belongs to the caller's explicit backend lease, never an engine-wide reset.
}
