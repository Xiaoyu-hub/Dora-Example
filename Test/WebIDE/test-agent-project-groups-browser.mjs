// Real Web IDE + caller-owned Dora, in a newly launched disposable Chrome profile.
// Uses only its own CDP target; never discovers or controls a user's browser.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
const engine=path.resolve(process.env.DORA_ENGINE_ROOT);
const base=process.argv.find(a=>a.startsWith('--url='))?.slice(6)??'http://127.0.0.1:3006';
assert.equal(new URL(base).hostname,'127.0.0.1');
const chrome=process.env.DORA_TEST_CHROME??'C:/Program Files/Google/Chrome/Application/chrome.exe';
assert.ok(existsSync(chrome));
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function post(route,body={}) {const r=await fetch('http://127.0.0.1:8866'+route,{method:'POST',headers:{'Content-Type':'application/json','Sec-Fetch-Site':'same-origin'},body:JSON.stringify(body)});const data=await r.json();assert.equal(data.success,true,JSON.stringify(data));return data;}
const status=await post('/status');
assert.equal(path.resolve(status.assetPath),path.join(engine,'Assets'),'caller-owned exact engine assets required');
const previous=status.writablePath;
const fixture=await mkdtemp(path.join(tmpdir(),'dora-project-browser-'));
const workspace=path.join(fixture,'Workspace'),other=path.join(fixture,'Other');
for(const dir of [path.join(workspace,'Game/Nested'),path.join(workspace,'Game/Resources'),path.join(workspace,'Empty'),path.join(workspace,'Resources'),path.join(other,'Second')])await mkdir(dir,{recursive:true});
for(const file of [path.join(workspace,'Game/init.lua'),path.join(workspace,'Game/Nested/INIT.tsx'),path.join(workspace,'Empty/init.yue'),path.join(workspace,'root.txt'),path.join(workspace,'Resources/loose.txt'),path.join(other,'Second/init.lua'),path.join(other,'root.txt')])await writeFile(file,'-- isolated browser fixture\n');
const setWorkspace=async directory=>{await post('/command',{code:`Content.writablePath = ${JSON.stringify(directory.replaceAll('\\','/'))}`,log:false});for(let n=0;n<50;n++){if(path.resolve((await post('/status')).writablePath)===path.resolve(directory))return;await delay(100);}throw Error('Workspace switch timed out');};
const output=path.join(engine,'build/test-results/project-groups-browser');await mkdir(output,{recursive:true});
const profile=await mkdtemp(path.join(tmpdir(),'dora-project-browser-profile-'));
class Client{
 constructor(url){this.id=0;this.pending=new Map();this.socket=new WebSocket(url);this.ready=new Promise((r,j)=>{this.socket.addEventListener('open',r,{once:true});this.socket.addEventListener('error',j,{once:true});});this.socket.addEventListener('message',event=>{const m=JSON.parse(event.data);if(m.method==='Fetch.requestPaused'){void this.send('Fetch.fulfillRequest',{requestId:m.params.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'application/json'}],body:Buffer.from(JSON.stringify({success:true,editingInfo:JSON.stringify({files:[],index:0})})).toString('base64')});}if(!m.id)return;const p=this.pending.get(m.id);if(!p)return;this.pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);});}
 async send(method,params={}){await this.ready;const id=++this.id;return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{this.pending.delete(id);reject(Error('CDP timeout: '+method));},15000);this.pending.set(id,{resolve,reject,timer});this.socket.send(JSON.stringify({id,method,params}));});}
 async evaluate(expression){const r=await this.send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value;}
 async wait(expression){const end=Date.now()+25000;while(Date.now()<end){if(await this.evaluate(expression))return;await delay(100);}throw Error('Timed out: '+expression);}
}
let client,browser;
const report={frontend:engine,backendAssets:status.assetPath,steps:[]};
try {
 await setWorkspace(workspace);
 const existing=(await post('/agent/session/create',{projectRoot:path.join(workspace,'Game'),title:'Existing game conversation',newSession:true})).session;
 await post('/agent/session/create-sub',{parentSessionId:existing.id,title:'Hidden child conversation'});
 browser=spawn(chrome,['--headless=new','--remote-debugging-port=0',`--user-data-dir=${profile}`,'--no-first-run','--disable-default-apps','--disable-background-networking','--disable-component-update','--disable-sync','about:blank'],{stdio:'ignore',windowsHide:true});
 const portFile=path.join(profile,'DevToolsActivePort');for(let n=0;n<150&&!existsSync(portFile);n++)await delay(100);
 const port=Number((await readFile(portFile,'utf8')).split('\n')[0]);
 const target=await(await fetch(`http://127.0.0.1:${port}/json/new?about:blank`,{method:'PUT'})).json();
 client=new Client(target.webSocketDebuggerUrl);
 await client.send('Page.enable');await client.send('Runtime.enable');
 // Prevent test file/session history from entering shared native IDE preferences.
 await client.send('Fetch.enable',{patterns:[{urlPattern:'*/editing-info',requestStage:'Request'}]});
 await client.send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
 const navigate=async directory=>{const url=new URL(base);url.searchParams.set('file',path.join(directory,'root.txt'));await client.send('Page.navigate',{url:url.href});await client.wait(`document.querySelector('button[aria-label="Agents"],button[aria-label="代理会话"]')!==null`);await client.evaluate(`document.querySelector('button[aria-label="Agents"],button[aria-label="代理会话"]').click()`);};
 const section=root=>`document.querySelector('[data-project-root='+CSS.escape(${JSON.stringify(root)})+']')`;
 const current=`[...document.querySelectorAll('[data-agent-session-id]')].find(e=>e.checkVisibility())?.getAttribute('data-agent-session-id')`;
 const screenshot=async name=>{const r=await client.send('Page.captureScreenshot',{format:'png'});await writeFile(path.join(output,name+'.png'),Buffer.from(r.data,'base64'));};
 await navigate(workspace);
 await client.wait(`document.querySelectorAll('[data-project-root]').length===4`);
 const shown=await client.evaluate(`[...document.querySelectorAll('[data-project-root]')].map(e=>e.getAttribute('data-project-root')).sort()`);
 assert.deepEqual(shown,[workspace,path.join(workspace,'Empty'),path.join(workspace,'Game'),path.join(workspace,'Game/Nested')].sort());
 assert.ok(!(await client.evaluate('document.body.innerText')).includes('Hidden child conversation'));
 await screenshot('discovered');report.steps.push('workspace, empty project and nested init project visible; resource folders and subagents absent');
 await client.evaluate(`${section(path.join(workspace,'Game'))}.querySelector('[role="button"]').click()`);
 await client.wait(`${current}==='${existing.id}'`);report.steps.push('existing main conversation selected through group navigation');
 await client.evaluate(`${section(path.join(workspace,'Empty'))}.querySelector('button').click()`);
 await client.wait(`${current}!==undefined&&${current}!=='${existing.id}'`);
 const emptyId=Number(await client.evaluate(current));
 const empty=(await post('/agent/session/list',{projectRoot:path.join(workspace,'Empty')})).sessions;
 assert.deepEqual(empty.map(s=>s.id),[emptyId]);assert.equal(empty[0].kind,'main');
 await screenshot('empty-created');report.steps.push('empty-project New opens its correct independent main conversation');
 await client.evaluate(`${section(path.join(workspace,'Game/Nested'))}.querySelector('button').click()`);
 await client.wait(`${current}!==undefined&&${current}!=='${emptyId}'`);
 const nestedId=Number(await client.evaluate(current));assert.equal((await post('/agent/session/list',{projectRoot:path.join(workspace,'Game/Nested')})).sessions[0].id,nestedId);
 await client.evaluate(`${section(workspace)}.querySelector('button').click()`);
 await client.wait(`${current}!==undefined&&${current}!=='${nestedId}'`);
 const rootId=Number(await client.evaluate(current));assert.equal((await post('/agent/session/list',{projectRoot:workspace})).sessions[0].id,rootId);
 report.steps.push('nested and workspace-root New entries open distinct correctly owned conversations');
 await setWorkspace(other);await navigate(other);await client.wait(`document.querySelectorAll('[data-project-root]').length===2`);
 assert.deepEqual(await client.evaluate(`[...document.querySelectorAll('[data-project-root]')].map(e=>e.getAttribute('data-project-root')).sort()`),[other,path.join(other,'Second')].sort());
 await screenshot('regrouped');report.steps.push('actual working-directory switch replaces former groups');
 console.log(JSON.stringify(report,null,2));console.log('PASS real Web IDE project group navigation');
} catch(error) {report.failure=error.stack;if(client){try{await writeFile(path.join(output,'failure-dom.txt'),await client.evaluate('document.body.innerText'));const r=await client.send('Page.captureScreenshot',{format:'png'});await writeFile(path.join(output,'failure.png'),Buffer.from(r.data,'base64'));}catch{}}throw error;
} finally {
 await writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));
 if(client){try{await client.send('Browser.close');}catch{}client.socket.close();}
 if(browser)await new Promise(resolve=>browser.exitCode!==null?resolve():browser.once('exit',resolve));
 await setWorkspace(previous);
 await rm(profile,{recursive:true,force:true});await rm(fixture,{recursive:true,force:true});
}
