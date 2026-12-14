// Isolated browser acceptance, following the engine's performance-browser runner.
// Never attaches to a user's browser/profile or launches/restarts the Dora service.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp, mkdir, readFile, writeFile, rm} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';

const engine = process.env.DORA_ENGINE_ROOT;
const base = process.argv.find(a=>a.startsWith('--url='))?.slice(6) ?? 'http://127.0.0.1:3007';
assert.equal(new URL(base).hostname,'127.0.0.1','isolated acceptance targets exact loopback only');
const chromePath=process.env.DORA_PERF_CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
assert.ok(existsSync(chromePath),'installed Chrome is required');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function post(route,body){const r=await fetch('http://127.0.0.1:8866'+route,{method:'POST',headers:{'Content-Type':'application/json','Sec-Fetch-Site':'same-origin'},body:JSON.stringify(body)});const data=await r.json();assert.equal(data.success,true,JSON.stringify(data));return data;}
const status=await post('/status',{});
const expectedAssets=process.argv.find(a=>a.startsWith('--asset-root='))?.slice(13);
assert.ok(expectedAssets,'--asset-root verifies the caller-owned stable service');
assert.equal(path.resolve(status.assetPath),path.resolve(expectedAssets));
const fixture=await mkdtemp(path.join(status.writablePath,'issue7-chat-'));
const names=['Alpha','Beta','Empty'];
for(const name of names){await mkdir(path.join(fixture,name));await writeFile(path.join(fixture,name,'init.lua'),'-- isolated project\n');await writeFile(path.join(fixture,name,`issue7-${name}.lua`),`-- ${name} editor fixture\n`);}
const roots=names.map(n=>path.join(fixture,n));
const files=names.map((n,i)=>path.join(roots[i],`issue7-${n}.lua`));
for (const file of files) assert.equal((await post('/agent/project-root',{path:file,isDir:false})).found,true,'fixture file must resolve through the actual project API');
const first=(await post('/agent/session/create',{projectRoot:roots[0],title:'Alpha first',newSession:true})).session;
const second=(await post('/agent/session/create',{projectRoot:roots[0],title:'Alpha second',newSession:true})).session;
const beta=(await post('/agent/session/create',{projectRoot:roots[1],title:'Beta only',newSession:true})).session;
const output=path.join(engine,'build/test-results/ide-project-chat');await mkdir(output,{recursive:true});
const profile=await mkdtemp(path.join(tmpdir(),'dora-ide-chat-browser-'));
const browser=spawn(chromePath,['--headless=new','--remote-debugging-port=0',`--user-data-dir=${profile}`,'--no-first-run','--disable-default-apps','--disable-background-networking','--disable-component-update','--disable-sync','about:blank'],{stdio:'ignore',windowsHide:true});
const watchdog=setTimeout(()=>browser.kill(),180000);
class Client{
 constructor(url){this.id=0;this.pending=new Map();this.socket=new WebSocket(url);this.ready=new Promise((r,j)=>{this.socket.addEventListener('open',r,{once:true});this.socket.addEventListener('error',j,{once:true});});this.socket.addEventListener('message',event=>{const m=JSON.parse(event.data);if(m.method==='Page.javascriptDialogOpening'&&m.params.type==='beforeunload'){void this.send('Page.handleJavaScriptDialog',{accept:true});}if(m.method==='Fetch.requestPaused'){void this.send('Fetch.fulfillRequest',{requestId:m.params.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'application/json'}],body:Buffer.from('{"success":true}').toString('base64')});}if(!m.id)return;const p=this.pending.get(m.id);if(!p)return;this.pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);});}
 async send(method,params={}){await this.ready;const id=++this.id;return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{this.pending.delete(id);reject(Error('CDP timeout: '+method));},15000);this.pending.set(id,{resolve,reject,timer});this.socket.send(JSON.stringify({id,method,params}));});}
 async evaluate(expression){const r=await this.send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value;}
 async wait(expression){const end=Date.now()+25000;while(Date.now()<end){if(await this.evaluate(expression))return;await delay(100);}throw Error('Timed out: '+expression);}
}
let client;
const report={profile,frontend:engine,backendAssets:status.assetPath,fixture,first:first.id,second:second.id,beta:beta.id,steps:[]};
try{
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
 const geometry=await client.evaluate(`(()=>{const editor=document.querySelector('[data-ide-file-pane]').getBoundingClientRect();const chat=document.querySelector('[data-project-chat-pane]').getBoundingClientRect();return {editor:{x:editor.x,width:editor.width,right:editor.right},chat:{x:chat.x,width:chat.width},tree:document.querySelector('.dora-resource-tree')?.getBoundingClientRect().width};})()`);
 assert.equal(geometry.chat.width,420);assert.ok(geometry.editor.width>=320);assert.ok(Math.abs(geometry.editor.right-geometry.chat.x)<2);assert.ok(geometry.tree>100);
 report.steps.push({wideSplit:geometry});
 async function screenshot(name){const r=await client.send('Page.captureScreenshot',{format:'png'});await writeFile(path.join(output,name+'.png'),Buffer.from(r.data,'base64'));}
 async function selectSession(id){await client.evaluate(`(()=>{const e=[...document.querySelectorAll('[role=combobox]')].find(${visible});e.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}));})()`);await client.wait(`document.querySelector('[role=listbox]')!==null`);await client.evaluate(`(()=>{const e=[...document.querySelectorAll('[role=option]')].find(e=>e.getAttribute('data-value')==='${id}');if(!e)throw Error('Missing conversation option');e.click();})()`);await client.wait(`${current}?.getAttribute('data-agent-session-id')==='${id}'`);await client.wait(`document.querySelector('[role=listbox]')===null`);}
 await screenshot('wide');await selectSession(first.id);assert.equal(await client.evaluate(activeFile),files[0]);
 // Type through the real Monaco input; conversation changes must preserve dirty text.
 const point=await client.evaluate(`(()=>{const e=[...document.querySelectorAll('.monaco-editor .view-lines')].find(${visible});if(!e)throw Error('No editor surface');const r=e.getBoundingClientRect();return{x:r.x+100,y:r.y+12};})()`);
 await client.send('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',clickCount:1});
 await client.send('Input.dispatchMouseEvent',{type:'mouseReleased',...point,button:'left',clickCount:1});
 await client.wait(`document.querySelector('[data-ide-file-pane] .monaco-editor').contains(document.activeElement)`);
 await client.send('Input.insertText',{text:'-- issue7 dirty text retained\n'});
 await client.wait(`document.querySelector('[data-ide-file-pane]').textContent.replaceAll('\u00a0',' ').includes('issue7 dirty text retained')`);
 await selectSession(second.id);await selectSession(first.id);
 assert.ok(await client.evaluate(`document.querySelector('[data-ide-file-pane]').textContent.replaceAll('\u00a0',' ').includes('issue7 dirty text retained')`));
 report.steps.push('same-project selector preserves selected file and unsaved editor text');
 async function openFile(file){
  const existing=await client.evaluate(`(()=>{const e=[...document.querySelectorAll('[role=tab][data-file-key]')].find(e=>e.getAttribute('data-file-key')===${JSON.stringify(file)});if(e)e.click();return !!e;})()`);
  if(!existing){
   const folder=path.dirname(file);
   await client.evaluate(`(()=>{const title=[...document.querySelectorAll('[data-selection-key]')].find(e=>e.dataset.selectionKey===${JSON.stringify(folder)});if(!title)throw Error('Missing fixture folder in actual file tree');const row=title.closest('.ant-tree-treenode');if(row.getAttribute('aria-expanded')!=='true')row.querySelector('.ant-tree-switcher').click();})()`);
   await client.wait(`[...document.querySelectorAll('[data-selection-key]')].some(e=>e.dataset.selectionKey===${JSON.stringify(file)})`);
   await client.evaluate(`(()=>{const e=[...document.querySelectorAll('[data-selection-key]')].find(e=>e.dataset.selectionKey===${JSON.stringify(file)});e.closest('.ant-tree-node-content-wrapper').click();})()`);
  }
  await client.wait(`${activeFile}===${JSON.stringify(file)}`);
 }

 await openFile(files[1]);await client.wait(`${current}?.getAttribute('data-agent-session-id')==='${beta.id}'`);
 await openFile(files[0]);await client.wait(`${current}?.getAttribute('data-agent-session-id')==='${first.id}'`);
 assert.ok(await client.evaluate(`document.querySelector('[data-ide-file-pane]').textContent.replaceAll('\u00a0',' ').includes('issue7 dirty text retained')`));report.steps.push('cross-project file switching restores last selected Alpha conversation and dirty file');
 await client.send('Emulation.setDeviceMetricsOverride',{width:700,height:850,deviceScaleFactor:1,mobile:false});
 await client.wait(`document.querySelector('[data-project-chat-toggle]')?.checkVisibility()`);
 await client.evaluate(`document.querySelector('[data-project-chat-toggle]').click()`);
 await client.wait(`document.querySelector('[data-project-chat-pane]').checkVisibility()`);await screenshot('narrow');
 assert.equal(await client.evaluate(activeFile),files[0]);
 await client.evaluate(`document.querySelector('[data-project-chat-pane] button[aria-label="Close"], [data-project-chat-pane] button[aria-label="关闭"]')?.click()`);
 await client.wait(`!document.querySelector('[data-project-chat-pane]').checkVisibility()`);
 report.steps.push('narrow conversation toggle/close keeps current file');
 await client.send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
 const emptyUrl=new URL(base);emptyUrl.searchParams.set('file',files[2]);await client.send('Page.navigate',{url:emptyUrl.href});await client.wait(`document.querySelector('[data-project-chat-pane]')?.checkVisibility()`);
 assert.equal((await post('/agent/session/list',{projectRoot:roots[2]})).sessions.length,0,'opening a file does not implicitly create conversation');
 await client.evaluate(`(()=>{const e=[...document.querySelectorAll('[data-project-chat-pane] button')].find(e=>e.checkVisibility()&&/New conversation|新建对话/.test(e.textContent));if(!e)throw Error('Missing empty project New');e.click();})()`);
 await client.wait(`${current}!==undefined`);assert.equal((await post('/agent/session/list',{projectRoot:roots[2]})).sessions.length,1);report.steps.push('empty project offers explicit New without implicit creation');
 await screenshot('empty-created');
 await client.evaluate(`(()=>{const e=[...document.querySelectorAll('[data-project-chat-pane] button')].find(e=>e.checkVisibility()&&/Delete conversation|删除对话/.test(e.textContent));if(!e)throw Error('Missing retained Delete action');e.click();})()`);
 await client.wait(`document.querySelector('[role=dialog]')?.checkVisibility()`);
 await client.evaluate(`[...document.querySelectorAll('[role=dialog] button')].find(e=>/Delete conversation|删除对话/.test(e.textContent)).click()`);
 await client.wait(`${current}===undefined`);
 assert.equal(await client.evaluate(activeFile),files[2],'deleting the last conversation keeps its file open');
 assert.equal((await post('/agent/session/list',{projectRoot:roots[2]})).sessions.length,0);
 await client.wait(`[...document.querySelectorAll('[data-project-chat-pane] button')].some(e=>e.checkVisibility()&&/New conversation|新建对话/.test(e.textContent))`);
 report.steps.push('retained Delete confirmation returns last conversation to empty New entry without replacing file');
 await screenshot('empty-after-delete');
 console.log(JSON.stringify(report,null,2));console.log('PASS isolated real browser wide/narrow IDE project conversation acceptance');
}catch(error){report.failure=error.stack;if(client){try{await writeFile(path.join(output,'failure-dom.txt'),await client.evaluate('document.body.innerText'));const r=await client.send('Page.captureScreenshot',{format:'png'});await writeFile(path.join(output,'failure.png'),Buffer.from(r.data,'base64'));}catch{}}throw error;
}finally{
 clearTimeout(watchdog);
 await writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));
 if(client){try{await client.send('Browser.close');}catch{}client.socket.close();}
 if(browser.exitCode===null){
  await Promise.race([new Promise(resolve=>browser.once('exit',resolve)),delay(2000)]);
  if(browser.exitCode===null) browser.kill(); // Only the process created with this disposable profile.
 }
 assert.ok(path.resolve(profile).startsWith(path.resolve(tmpdir())+path.sep),'profile cleanup must remain inside OS temp');
 if (!process.argv.includes('--keep-profile')) await rm(profile,{recursive:true,force:true});
 // Keep only this named test fixture for failure investigation; session cleanup
 // belongs to the caller's explicit backend lease, never an engine-wide reset.
}
