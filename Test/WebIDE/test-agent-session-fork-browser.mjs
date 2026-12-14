// Actual Web IDE message action against caller-owned Dora; isolated temporary Chrome only.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdtemp,mkdir,readFile,writeFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
const engine=process.env.DORA_ENGINE_ROOT;
const base=process.argv.find(a=>a.startsWith('--url='))?.slice(6)??'http://127.0.0.1:3005';
assert.equal(new URL(base).hostname,'127.0.0.1');
const chromePath=process.env.DORA_TEST_CHROME??'C:/Program Files/Google/Chrome/Application/chrome.exe';assert.ok(existsSync(chromePath));
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function post(route,body){const r=await fetch('http://127.0.0.1:8866'+route,{method:'POST',headers:{'Content-Type':'application/json','Sec-Fetch-Site':'same-origin'},body:JSON.stringify(body)});assert.equal(r.status,200,route);const v=await r.json();assert.equal(v.success,true,JSON.stringify(v));return v;}
const status=await post('/status',{});assert.equal(path.resolve(status.assetPath),path.join(path.resolve(engine),'Assets'),'refuse unrelated backend');
const projectRoot=await mkdtemp(path.join(status.writablePath,'issue5-ui-'));const bytes='-- current fork UI file\n';const file=path.join(projectRoot,'init.lua');await writeFile(file,bytes);
const output=path.join(engine,'build/test-results/session-fork-browser');await mkdir(output,{recursive:true});
let config,client,browser,watchdog;const report={projectRoot,file,frontend:engine,backendAssets:status.assetPath,steps:[]};
const provider=createServer(async(req,res)=>{let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw);const message={role:'assistant',content:'Completed chosen exploration'};if(body.stream){res.writeHead(200,{'Content-Type':'text/event-stream'});res.write(`data: ${JSON.stringify({choices:[{index:0,delta:message,finish_reason:'stop'}]})}\n\n`);res.end('data: [DONE]\n\n');}else{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({choices:[{index:0,message,finish_reason:'stop'}]}));}});
class Client{
 constructor(url){this.id=0;this.pending=new Map();this.socket=new WebSocket(url);this.ready=new Promise((r,j)=>{this.socket.addEventListener('open',r,{once:true});this.socket.addEventListener('error',j,{once:true});});this.socket.addEventListener('message',event=>{const m=JSON.parse(event.data);if(m.method==='Fetch.requestPaused')void this.send('Fetch.fulfillRequest',{requestId:m.params.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'application/json'}],body:Buffer.from('{"success":true}').toString('base64')});if(!m.id)return;const p=this.pending.get(m.id);if(!p)return;this.pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);});}
 async send(method,params={}){await this.ready;const id=++this.id;return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{this.pending.delete(id);reject(Error('CDP timeout: '+method));},15000);this.pending.set(id,{resolve,reject,timer});this.socket.send(JSON.stringify({id,method,params}));});}
 async evaluate(expression){const r=await this.send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value;}
 async wait(expression){const end=Date.now()+25000;while(Date.now()<end){if(await this.evaluate(expression))return;await delay(100);}throw Error('Timed out: '+expression);}
}
try{
 await new Promise(r=>provider.listen(0,'127.0.0.1',r));const name='i5-ui-'+Date.now();await post('/llm/create',{name,url:`http://127.0.0.1:${provider.address().port}/v1/chat/completions`,model:'fixture',key:'fixture'});config=(await post('/llm/list',{})).items.find(x=>x.name===name);
 const source=(await post('/agent/session/create',{projectRoot,title:'Visible source',newSession:true})).session;report.source=source.id;
 for(const prompt of ['Chosen UI instruction','Later UI instruction']){await post('/agent/session/send',{sessionId:source.id,prompt,llmConfigId:config.id});let settled=false;for(let n=0;n<150;n++){const d=await post('/agent/session/get',{sessionId:source.id});if(d.session.currentTaskStatus!=='RUNNING'){settled=true;break;}await delay(50);}assert.ok(settled);}
 const original=await post('/agent/session/get',{sessionId:source.id});const chosen=original.messages.find(m=>m.role==='assistant');report.chosen=chosen.id;assert.equal(chosen.content,'Completed chosen exploration','fixture provider completed real built-in turn');
 const profile=await mkdtemp(path.join(tmpdir(),'dora-fork-browser-'));report.profile=profile;
 browser=spawn(chromePath,['--headless=new','--remote-debugging-port=0',`--user-data-dir=${profile}`,'--no-first-run','--disable-default-apps','--disable-background-networking','--disable-component-update','--disable-sync','about:blank'],{stdio:'ignore',windowsHide:true});watchdog=setTimeout(()=>browser.kill(),180000);
 const portFile=path.join(profile,'DevToolsActivePort');const end=Date.now()+15000;while(!existsSync(portFile)&&Date.now()<end)await delay(100);const port=Number((await readFile(portFile,'utf8')).split('\n')[0]);const target=await(await fetch(`http://127.0.0.1:${port}/json/new?about:blank`,{method:'PUT'})).json();client=new Client(target.webSocketDebuggerUrl);
 await client.send('Page.enable');await client.send('Runtime.enable');await client.send('Fetch.enable',{patterns:[{urlPattern:'*/editing-info',requestStage:'Request'}]});await client.send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
 const url=new URL(base);url.searchParams.set('file',file);await client.send('Page.navigate',{url:url.href});
 const current=`[...document.querySelectorAll('[data-agent-session-id]')].find(e=>e.checkVisibility())`;
 await client.wait(`${current}?.getAttribute('data-agent-session-id')==='${source.id}'`);
 const action=`[...document.querySelectorAll('[data-agent-message-id="${chosen.id}"] button')].find(e=>/Fork from this message|从此消息分叉/.test(e.textContent))`;
 await client.wait(`${action}?.checkVisibility()`);await client.evaluate(`${action}.click()`);await client.wait(`document.querySelector('[role=dialog]')?.checkVisibility()`);
 const dialog=await client.evaluate(`document.querySelector('[role=dialog]').innerText`);assert.ok(dialog.includes('#'+chosen.id));assert.match(dialog,/current project files|当前项目文件/);assert.ok(dialog.includes('Completed chosen exploration'));
 async function screenshot(name){const r=await client.send('Page.captureScreenshot',{format:'png'});await writeFile(path.join(output,name+'.png'),Buffer.from(r.data,'base64'));}
 await screenshot('chosen-message-confirmation');
 await client.evaluate(`[...document.querySelectorAll('[role=dialog] button')].find(e=>/Fork from this message|从此消息分叉/.test(e.textContent)).click()`);
 await client.wait(`document.querySelector('[data-agent-fork-provenance]')?.checkVisibility()`);
 const fork=(await post('/agent/session/list',{projectRoot})).sessions.find(s=>s.fork?.sourceMessageId===chosen.id);assert.ok(fork);report.fork=fork.id;
 await client.wait(`${current}?.getAttribute('data-agent-session-id')==='${fork.id}'`);
 assert.match(await client.evaluate(`document.querySelector('[data-agent-fork-provenance]').innerText`),/Visible source/);
 assert.equal(await client.evaluate(`document.querySelector('[role=tab][aria-selected=true][data-file-key]')?.getAttribute('data-file-key')`),file);
 assert.equal(await readFile(file,'utf8'),bytes);assert.deepEqual((await post('/agent/session/get',{sessionId:source.id})).messages,original.messages);
 assert.deepEqual((await post('/agent/session/get',{sessionId:fork.id})).messages.map(m=>m.content),original.messages.slice(0,2).map(m=>m.content));
 await screenshot('independent-fork');report.steps.push('chosen message confirmation creates/selects inclusive independent fork and preserves file/source');
 await post('/agent/session/delete',{sessionId:source.id});await client.send('Page.reload');await client.wait(`${current}?.getAttribute('data-agent-session-id')==='${fork.id}'`);await client.wait(`document.querySelector('[data-agent-fork-provenance]')?.checkVisibility()`);assert.ok((await client.evaluate(`document.querySelector('[data-agent-fork-provenance]').innerText`)).includes('Visible source'));await screenshot('source-deleted-restored');report.steps.push('source deletion and browser reload preserve provenance and chosen branch');
 assert.equal((await post('/status',{})).writablePath,status.writablePath,'fixture never switches shared workspace');console.log(JSON.stringify(report,null,2));console.log('PASS actual message fork action, selection, provenance and reload');
}catch(error){report.failure=error.stack;if(client){try{await writeFile(path.join(output,'failure-dom.txt'),await client.evaluate('document.body.innerText'));const r=await client.send('Page.captureScreenshot',{format:'png'});await writeFile(path.join(output,'failure.png'),Buffer.from(r.data,'base64'));}catch{}}throw error;
}finally{
 clearTimeout(watchdog);await writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));
 if(client){try{await client.send('Browser.close');}catch{}client.socket.close();}
 if(browser){await Promise.race([new Promise(r=>browser.exitCode!==null?r():browser.once('exit',r)),delay(5000)]);if(browser.exitCode===null){browser.kill();await Promise.race([new Promise(r=>browser.once('exit',r)),delay(3000)]);}}
 if(config)await post('/llm/delete',{id:config.id});provider.closeAllConnections();await new Promise(r=>provider.close(r));
 // No workspace or user browser was touched; fixtures/profile remain for review.
}
