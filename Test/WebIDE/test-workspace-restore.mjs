// Real reload and document-unload acceptance in a disposable owned Chrome profile.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdtemp,mkdir,readFile,writeFile,unlink,stat} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {verifyProjectDiscovery} from './test-agent-project-discovery.mjs';
const engine=process.env.DORA_ENGINE_ROOT;
const base=process.argv.find(a=>a.startsWith('--url='))?.slice(6)??'http://127.0.0.1:3009';
assert.equal(new URL(base).hostname,'127.0.0.1');
const apiPrefix=new URL(base).port==='8866'?'':'/__dora/api';
const assets=process.argv.find(a=>a.startsWith('--asset-root='))?.slice(13);assert.ok(assets);
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const output=path.join(engine,'build/test-results/workspace-restore');await mkdir(output,{recursive:true});
const profile=process.argv.find(a=>a.startsWith('--profile='))?.slice(10)??await mkdtemp(path.join(tmpdir(),'dora-restore-profile-'));
assert.ok(path.resolve(profile).startsWith(path.resolve(tmpdir())+path.sep)&&path.basename(profile).startsWith('dora-restore-profile-'),'reuse only this fixture-owned temp profile');
const chrome=process.env.DORA_TEST_CHROME??'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browserStarted=Date.now();
const browser=spawn(chrome,['--headless=new','--remote-debugging-port=0',`--user-data-dir=${profile}`,'--no-first-run','--disable-default-apps','--disable-background-networking','--disable-sync','about:blank'],{stdio:'ignore',windowsHide:true});
const watchdog=setTimeout(()=>{if(client&&client!==controlClient)client.socket.close();},180000);
class Client{
 constructor(url){this.beforeUnloadDialogs=0;this.id=0;this.pending=new Map();this.socket=new WebSocket(url);this.ready=new Promise((r,j)=>{const timer=setTimeout(()=>j(Error('CDP connection timeout')),15000);this.socket.addEventListener('open',()=>{clearTimeout(timer);r();},{once:true});this.socket.addEventListener('error',e=>{clearTimeout(timer);j(e);},{once:true});});this.socket.addEventListener('close',()=>{for(const p of this.pending.values()){clearTimeout(p.timer);p.reject(Error('CDP connection closed'));}this.pending.clear();});this.socket.addEventListener('message',event=>{const m=JSON.parse(event.data);if(m.method==='Page.javascriptDialogOpening'&&m.params.type==='beforeunload'){this.beforeUnloadDialogs++;void this.send('Page.handleJavaScriptDialog',{accept:true}).catch(error=>{if(this.socket.readyState===WebSocket.OPEN)throw error;});}if(m.method==='Fetch.requestPaused'){void this.send('Fetch.fulfillRequest',{requestId:m.params.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'application/json'}],body:Buffer.from('{"success":true}').toString('base64')}).catch(error=>{if(this.socket.readyState===WebSocket.OPEN)throw error;});}if(!m.id)return;const p=this.pending.get(m.id);if(!p)return;this.pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);});}
 async send(method,params={}){await this.ready;const id=++this.id;return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{this.pending.delete(id);reject(Error('CDP timeout: '+method));},15000);this.pending.set(id,{resolve,reject,timer});this.socket.send(JSON.stringify({id,method,params}));});}
 async evaluate(expression){const r=await this.send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value;}
 async wait(expression){const end=Date.now()+25000;while(Date.now()<end){if(await this.evaluate(expression))return;await delay(100);}throw Error('Timed out: '+expression);}
}

let client,controlClient,port,fixture,previous,config,taskSession;
let releaseTask,providerStep=0;
const gate = new Promise(resolve => { releaseTask = resolve; });
const provider = createServer(async (req,res) => {
 let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw);
 await gate;
 const message = providerStep===0 ? {role:'assistant',content:null,tool_calls:[{id:'restore-background-write',type:'function',function:{name:'write_file',arguments:JSON.stringify({path:'issue9.lua',new_str:'-- newer background disk bytes\n'})}}]} : providerStep===1 ? {role:'assistant',content:null,tool_calls:[{id:'restore-background-build',type:'function',function:{name:'build',arguments:JSON.stringify({paths:['.']})}}]} : {role:'assistant',content:'Fixture task completed'};
 providerStep++;const finish=message.tool_calls?'tool_calls':'stop';
 if(body.stream){res.writeHead(200,{'Content-Type':'text/event-stream'});res.write(`data: ${JSON.stringify({choices:[{index:0,delta:{...message,tool_calls:message.tool_calls?.map((call,index)=>({...call,index}))},finish_reason:finish}]})}\n\n`);res.end('data: [DONE]\n\n');}
 else {res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({choices:[{index:0,message,finish_reason:finish}]}));}
});
const report={profile,frontend:engine,steps:[]};
async function controlPage(){
 const target=await(await fetch(`http://127.0.0.1:${port}/json/new?about:blank`,{method:'PUT',signal:AbortSignal.timeout(10000)})).json();
 const c=new Client(target.webSocketDebuggerUrl);await c.send('Page.enable');await c.send('Runtime.enable');
 const url=new URL('/logo192.png',base);await c.send('Page.navigate',{url:url.href});await c.wait('location.pathname==="/logo192.png"');return c;
}
async function page(url,nativeAgent=false){
 const target=await(await fetch(`http://127.0.0.1:${port}/json/new?about:blank`,{method:'PUT',signal:AbortSignal.timeout(10000)})).json();
 const c=new Client(target.webSocketDebuggerUrl);await c.send('Page.enable');await c.send('Runtime.enable');
 if(nativeAgent)await c.send('Page.addScriptToEvaluateOnNewDocument',{source:`
  const fetchProject=window.fetch.bind(window);
  window.fetch=async(...args)=>{const response=await fetchProject(...args);if(String(args[0]).includes('/agent/project-root'))await new Promise(r=>setTimeout(r,700));return response;};
  let requested=false;
  window.DoraIDERun={postMessage(message){if(message==='dora-ide-view:ready'&&!requested){requested=true;setTimeout(()=>window.dispatchEvent(new CustomEvent('dora-ide-view',{detail:'agent'})),0);}}};
 `});
 // Isolate native history; local browser storage remains real across reload/reopen.
 await c.send('Fetch.enable',{patterns:[{urlPattern:'*/editing-info',requestStage:'Request'}]});
 await c.send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
 await c.send('Page.navigate',{url});await c.wait('document.querySelector("[data-layout-toggle]")!==null');return c;
}
async function post(route,body={},connection=client){
 const result=await connection.evaluate(`fetch(${JSON.stringify(apiPrefix)}+${JSON.stringify(route)},{method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(10000),body:${JSON.stringify(JSON.stringify(body))}}).then(async r=>({status:r.status,data:await r.json()}))`);
 assert.equal(result.status,200,JSON.stringify(result));assert.equal(result.data.success,true,JSON.stringify(result));return result.data;
}
async function setWorkspace(directory){await post('/command',{code:`Content.writablePath = ${JSON.stringify(directory.replaceAll('\\','/'))}`,log:false},controlClient);const until=Date.now()+5000;while(Date.now()<until){const actual=await post('/status',{},controlClient);if(path.resolve(actual.writablePath)===path.resolve(directory))return;await delay(100);}throw Error('Workspace switch did not settle');}
const current=`[...document.querySelectorAll('[data-agent-session-id]')].find(e=>e.checkVisibility())?.getAttribute('data-agent-session-id')`;
const activeFile=`document.querySelector('[role=tab][aria-selected=true][data-file-key]')?.getAttribute('data-file-key')`;
const layout=`document.querySelector('[data-workspace-layout]')?.dataset.workspaceLayout`;
async function reload(){await client.evaluate('window.__restoreReloadMarker=true');await client.send('Page.reload');await client.wait('window.__restoreReloadMarker!==true');await client.wait('document.querySelector("[data-layout-toggle]")!==null');}
async function click(selector){await client.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);}
async function select(root,id){await client.wait(`[...document.querySelectorAll('nav [data-project-root]')].some(e=>e.dataset.projectRoot===${JSON.stringify(root)})`);await click(`nav [data-session-id="${id}"]`);await client.wait(`${current}==='${id}'`);}
async function draft(value){await client.evaluate(`(()=>{const e=[...document.querySelectorAll('[data-project-chat-pane] textarea')].find(e=>e.checkVisibility());Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);}
const draftIs=value=>`[...document.querySelectorAll('[data-project-chat-pane] textarea')].some(e=>e.checkVisibility()&&e.value===${JSON.stringify(value)})`;
try{
 const portFile=path.join(profile,'DevToolsActivePort');for(let i=0;i<150;i++){try{if((await stat(portFile)).mtimeMs>=browserStarted-1000){port=Number((await readFile(portFile,'utf8')).split('\n')[0]);break;}}catch{}await delay(100);}assert.ok(port,'owned Chrome publishes a fresh CDP port');
 client=await controlPage();controlClient=client;const status=await post('/status');assert.equal(path.resolve(status.assetPath),path.resolve(assets),'exact runtime assets before mutation');report.backendAssets=status.assetPath;previous=status.writablePath;
 await verifyProjectDiscovery((route,body)=>post(route,body,controlClient),path.resolve(assets));report.steps.push('existing project discovery/ownership/nested/exclusion/empty-chat regression passes with genuine browser requests');
 const started=Date.now();const discovered=await post('/agent/projects',{},controlClient);report.defaultWorkspaceDiscoveryMs=Date.now()-started;report.defaultWorkspaceProjectCount=discovered.projects.length;
 fixture=await mkdtemp(path.join(status.writablePath,'issue9-restore-'));report.fixture=fixture;
 const A=path.join(fixture,'Alpha'),B=path.join(fixture,'Beta');for(const dir of[A,B]){await mkdir(dir);await writeFile(path.join(dir,'init.lua'),'-- project\n');}
 await setWorkspace(fixture);
 const file=path.join(A,'issue9.lua');await writeFile(file,Array.from({length:100},(_,i)=>'-- saved line '+(i+1)).join('\n'));
 const a=(await post('/agent/session/create',{projectRoot:A,title:'Restore first',newSession:true})).session;
 const a2=(await post('/agent/session/create',{projectRoot:A,title:'Restore second',newSession:true})).session;
 const b=(await post('/agent/session/create',{projectRoot:B,title:'Restore beta',newSession:true})).session;
 const url=new URL(base);url.searchParams.set('file',file);client=await page(url.href);await client.wait(`${activeFile}===${JSON.stringify(file)}`);await client.wait(`${current}==='${a2.id}'`);
 const point=await client.evaluate(`(()=>{const e=[...document.querySelectorAll('.monaco-editor .view-lines')].find(e=>e.checkVisibility());const r=e.getBoundingClientRect();return{x:r.x+65,y:r.y+12};})()`);
 await client.send('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',clickCount:1});await client.send('Input.dispatchMouseEvent',{type:'mouseReleased',...point,button:'left',clickCount:1});await client.send('Input.dispatchKeyEvent',{type:'keyDown',key:'End',code:'End',windowsVirtualKeyCode:35,modifiers:2});await client.send('Input.dispatchKeyEvent',{type:'keyUp',key:'End',code:'End',windowsVirtualKeyCode:35,modifiers:2});await client.send('Input.insertText',{text:'-- issue9 unsaved text '});
 const editorText = `document.querySelector('[data-ide-file-pane]').textContent.split(String.fromCharCode(160)).join(' ')`;
 const dirty=`${editorText}.includes('issue9 unsaved text')`;await client.wait(dirty);
 await click('[data-layout-toggle]');await client.wait(`${layout}==='agent'`);await select(A,a.id);await draft('Alpha private draft');await select(B,b.id);await draft('Beta private draft');await select(A,a.id);await client.wait(draftIs('Alpha private draft'));
 await client.wait(`[...document.querySelectorAll('[data-agent-project-tree] [data-selection-key]')].some(e=>e.dataset.selectionKey===${JSON.stringify(file)})`);
 await client.evaluate(`[...document.querySelectorAll('[data-agent-project-tree] [data-selection-key]')].find(e=>e.dataset.selectionKey===${JSON.stringify(file)}).closest('.ant-tree-node-content-wrapper').click()`);
 await client.wait(`document.querySelector('[data-ide-file-pane] .monaco-editor')?.checkVisibility()`);
 const editorPoint=await client.evaluate(`(()=>{const r=document.querySelector('[data-ide-file-pane] .monaco-editor').getBoundingClientRect();return{x:r.x+60,y:r.y+12}})()`);
 await client.send('Input.dispatchMouseEvent',{type:'mousePressed',...editorPoint,button:'left',clickCount:1});await client.send('Input.dispatchMouseEvent',{type:'mouseReleased',...editorPoint,button:'left',clickCount:1});
 await client.send('Input.dispatchKeyEvent',{type:'keyDown',key:'End',code:'End',windowsVirtualKeyCode:35,modifiers:2});await client.send('Input.dispatchKeyEvent',{type:'keyUp',key:'End',code:'End',windowsVirtualKeyCode:35,modifiers:2});
 await client.wait(`${editorText}.includes('-- saved line 100')`);
 const cursorPosition = `(()=>{const e=document.querySelector('[data-ide-file-pane] .cursors-layer .cursor');return e?{left:e.style.left,top:e.style.top}:null})()`;
 const savedCursor=await client.evaluate(cursorPosition);assert.ok(savedCursor?.left&&savedCursor?.top,'rendered cursor has a visible editor position');report.savedCursor=savedCursor;
 // A real background Agent request remains running across document lifetimes.
 await new Promise(resolve=>provider.listen(0,'127.0.0.1',resolve));
 const name='issue9-provider-'+Date.now();await post('/llm/create',{name,url:`http://127.0.0.1:${provider.address().port}/v1/chat/completions`,model:'fixture',key:'fixture'});
 config=(await post('/llm/list')).items.find(c=>c.name===name);assert.ok(config);
 await post('/agent/session/send',{sessionId:a2.id,prompt:'Run until the fixture releases you',llmConfigId:config.id});taskSession=a2.id;
 assert.equal((await post('/agent/session/get',{sessionId:a2.id})).session.currentTaskStatus,'RUNNING');
 // Remove explicit URL-open command so this reload exercises workspace restoration.
 await client.evaluate(`history.replaceState(null,'',${JSON.stringify(base)})`);
 await reload();await client.wait(`${layout}==='agent'`);await client.wait(`${activeFile}===${JSON.stringify(file)}`);await client.wait(`${current}==='${a.id}'`);await client.wait(draftIs('Alpha private draft'));
 assert.ok(client.beforeUnloadDialogs>0,'ordinary dirty-page reload retains its unsaved warning');
 assert.equal((await post('/agent/session/get',{sessionId:a2.id})).session.currentTaskStatus,'RUNNING','reload does not stop background task');
 await client.wait(dirty);
 await client.wait(`document.querySelector('[data-ide-file-pane] .monaco-editor')?.checkVisibility()`);
 await client.wait(`${editorText}.includes('-- saved line 100')`);
 await client.wait(`JSON.stringify(${cursorPosition})===${JSON.stringify(JSON.stringify(savedCursor))}`);
 report.steps.push('restored viewport shows line100 and the rendered cursor returns to its exact saved position');
 report.steps.push('reload restores layout, current dirty file, selected older chat and draft');
 await select(B,b.id);await client.wait(draftIs('Beta private draft'));await select(A,a.id);
 // Replay the native host's existing close protocol at the real document boundary.
 // Trusted input activates Chromium's actual beforeunload dialog handling.
 const activateEditor=async()=>{
  const p=await client.evaluate(`(()=>{const r=document.querySelector('[data-ide-file-pane] .monaco-editor').getBoundingClientRect();return{x:r.x+65,y:r.y+12}})()`);
  await client.send('Input.dispatchMouseEvent',{type:'mousePressed',...p,button:'left',clickCount:1});
  await client.send('Input.dispatchMouseEvent',{type:'mouseReleased',...p,button:'left',clickCount:1});
 };
 const nativeClose="window.dispatchEvent(new Event('dora-workspace-flush'));window.__doraIDEClosed=true;window.dispatchEvent(new Event('dora-ide-close'))";
 await activateEditor();const ordinaryDialogs=client.beforeUnloadDialogs;
 await client.evaluate(nativeClose);
 await client.send('Page.navigate',{url:'about:blank'});
 assert.equal(client.beforeUnloadDialogs,ordinaryDialogs,'successful native snapshot must unload without a hidden unsaved dialog');
 report.steps.push('intentional native close flushes dirty content and unloads without a blocking beforeunload dialog');
 client.socket.close();client=await page(base);
 await client.wait(`${layout}==='agent'`);await client.wait(`${activeFile}===${JSON.stringify(file)}`);await client.wait(`${current}==='${a.id}'`);await client.wait(draftIs('Alpha private draft'));await client.wait(dirty);
 report.steps.push('unload and reopen same profile restores workspace without duplicate chats or submitting drafts');
 assert.equal((await post('/agent/session/list',{projectRoot:A})).sessions.length,2);
 assert.equal((await post('/agent/session/get',{sessionId:a2.id})).session.currentTaskStatus,'RUNNING','unload/reopen does not stop background task');
 for(const s of[a,b])assert.equal((await post('/agent/session/get',{sessionId:s.id})).messages.length,0,'draft never auto-submitted');
 await client.wait(`document.querySelector('[data-ide-file-pane] .monaco-editor')?.checkVisibility()`);
 await activateEditor();
 // Storage is an external browser boundary: simulate a full/unavailable store.
 await client.evaluate("Storage.prototype.setItem=function(){throw new DOMException('fixture quota','QuotaExceededError')}");
 await client.evaluate(nativeClose);const failedSnapshotDialogs=client.beforeUnloadDialogs;
 await client.send('Page.navigate',{url:'about:blank'});
 assert.equal(client.beforeUnloadDialogs,failedSnapshotDialogs+1,'failed native snapshot retains the unsaved warning');
 client.socket.close();client=await page(base);
 await client.wait(`${layout}==='agent'`);await client.wait(`${current}==='${a.id}'`);await client.wait(draftIs('Alpha private draft'));await client.wait(dirty);
 report.steps.push('failed native snapshot retains the ordinary warning and prior saved workspace stays recoverable');
 await click('[data-layout-toggle]');await client.wait(`${layout}==='ide'`);await reload();await client.wait(`${layout}==='ide'`);await client.wait(`${activeFile}===${JSON.stringify(file)}`);await client.wait(`${current}==='${a.id}'`);await client.wait(draftIs('Alpha private draft'));await client.wait(dirty);
 report.steps.push('IDE layout reload restores same file, selected chat and unsaved text');
 await client.evaluate(nativeClose);await client.send('Page.navigate',{url:'about:blank'});client.socket.close();client=await page(base,true);
 await client.wait(`${layout}==='agent'`);await client.wait(`${activeFile}===${JSON.stringify(file)}`);await client.wait(`${current}==='${a.id}'`);await client.wait(draftIs('Alpha private draft'));
 await delay(1000);assert.equal(await client.evaluate(current),String(a.id),'native Agent request preserves restored project while project resolution is delayed');
 report.steps.push('native startup Agent request preserves restored project, selected chat and draft through delayed project resolution');
 await click('[data-layout-toggle]');await client.wait(`${layout}==='ide'`);
 await click('[data-layout-toggle]');await client.wait(`${layout}==='agent'`);
 releaseTask();for(let i=0;i<100;i++){if((await post('/agent/session/get',{sessionId:a2.id})).session.currentTaskStatus!=='RUNNING')break;await delay(100);}
 assert.equal((await post('/agent/session/get',{sessionId:a2.id})).session.currentTaskStatus,'DONE');
 assert.equal(await readFile(file,'utf8'),'-- newer background disk bytes\n');await client.wait(dirty);assert.equal(await client.evaluate(activeFile),file);assert.equal(await client.evaluate(current),String(a.id));
 report.steps.push('real background write updates disk while restored unsaved buffer/file/chat remain selected');
 report.steps.push('actual background Agent survives reload and unload, finishes exactly one submitted turn');
 // Deletion fallback must select a surviving chat without borrowing the deleted draft.
 await post('/agent/session/delete',{sessionId:a.id});await unlink(file);await reload();await client.wait(`${current}==='${a2.id}'`);await client.wait(`${activeFile}!==${JSON.stringify(file)}`);await client.wait(draftIs(''));
 assert.ok(await client.evaluate(`document.querySelector('[data-agent-project-tree]')?.checkVisibility()`),'missing file returns to usable project tree');report.steps.push('deleted file/chat fallback stays actionable and isolated');
 const other=path.join(fixture,'OtherWorkspace');await mkdir(other);await writeFile(path.join(other,'init.lua'),'-- other workspace\n');
 await setWorkspace(other);await reload();await client.wait(`${activeFile}===undefined`);await client.wait(`${current}===undefined`);
 await click('[data-layout-toggle]');await client.wait(`document.querySelector('nav [data-project-root]')!==null`);
 assert.ok(await client.evaluate(`document.querySelector('nav').innerText.includes('OtherWorkspace')`),'changed workdir offers usable project/new-chat navigation');
 await setWorkspace(fixture);await reload();await client.wait(`${layout}==='agent'`);await client.wait(`${current}==='${a2.id}'`);
 report.steps.push('changed workdir excludes stale file/chat and offers actionable navigation; returning restores its own project selection');
 const shot=await client.send('Page.captureScreenshot',{format:'png'});await writeFile(path.join(output,'restored.png'),Buffer.from(shot.data,'base64'));
 console.log('PASS workspace restoration',JSON.stringify(report));
}catch(error){report.failure=error.stack;if(client)try{await writeFile(path.join(output,'failure-dom.txt'),await client.evaluate('document.body.innerText'));const s=await client.send('Page.captureScreenshot',{format:'png'});await writeFile(path.join(output,'failure.png'),Buffer.from(s.data,'base64'));}catch{}throw error;
}finally{
 releaseTask();
 if(client && config){try{if(taskSession){const until=Date.now()+10000;while(Date.now()<until){if((await post('/agent/session/get',{sessionId:taskSession},controlClient)).session.currentTaskStatus!=='RUNNING')break;await delay(100);}}await post('/llm/delete',{id:config.id},controlClient);}catch(error){report.cleanupFailure=error.message;}}
 if(previous&&controlClient){try{await setWorkspace(previous);report.workspaceRestored=true;}catch(error){report.workspaceRestoreFailure=error.message;}}
 provider.closeAllConnections();if(provider.listening)await new Promise(resolve=>provider.close(resolve));
 clearTimeout(watchdog);await writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));
 // Restore the shared directory before browser shutdown, even when the acceptance page fails.
 if(client){try{await client.send('Browser.close');}catch{}client.socket.close();}if(controlClient&&controlClient!==client)controlClient.socket.close();
 if(browser.exitCode===null){await Promise.race([new Promise(r=>browser.once('exit',r)),delay(2000)]);if(browser.exitCode===null)browser.kill();}
}
