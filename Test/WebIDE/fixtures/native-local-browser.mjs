// Genuine same-origin browser API transport for caller-owned localhost Dora tests.
import {spawn} from 'node:child_process';
import {mkdtemp,readFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
const delay=ms=>new Promise(r=>setTimeout(r,ms));
export class BrowserClient{
 constructor(url){this.id=0;this.pending=new Map();this.socket=new WebSocket(url);this.ready=new Promise((r,j)=>{this.socket.addEventListener('open',r,{once:true});this.socket.addEventListener('error',j,{once:true});});this.socket.addEventListener('message',event=>{const m=JSON.parse(event.data);if(m.method==='Fetch.requestPaused')void this.send('Fetch.fulfillRequest',{requestId:m.params.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'application/json'}],body:Buffer.from('{"success":true}').toString('base64')});if(!m.id)return;const p=this.pending.get(m.id);if(!p)return;this.pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);});}
 async send(method,params={}){await this.ready;const id=++this.id;return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{this.pending.delete(id);reject(Error('CDP timeout: '+method));},20000);this.pending.set(id,{resolve,reject,timer});this.socket.send(JSON.stringify({id,method,params}));});}
 async evaluate(expression){const r=await this.send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value;}
 async wait(expression){const end=Date.now()+25000;while(Date.now()<end){if(await this.evaluate(expression))return;await delay(100);}throw Error('Timed out: '+expression);}
}
export async function openLocalBrowser(){
 const executable=process.env.DORA_TEST_CHROME??'C:/Program Files/Google/Chrome/Application/chrome.exe';if(!existsSync(executable))throw Error('Set DORA_TEST_CHROME to an installed Chrome executable');
 const profile=await mkdtemp(path.join(tmpdir(),'dora-local-cli-browser-'));
 const browser=spawn(executable,['--headless=new','--disable-gpu','--disable-extensions','--renderer-process-limit=1','--remote-debugging-port=0',`--user-data-dir=${profile}`,'--no-first-run','--disable-default-apps','--disable-background-networking','--disable-component-update','--disable-sync','about:blank'],{stdio:'ignore',windowsHide:true});
 let client;
 const close=async()=>{if(client){try{await client.send('Browser.close');}catch{}client.socket.close();}if(browser.exitCode===null){await Promise.race([new Promise(r=>browser.once('exit',r)),delay(4000)]);if(browser.exitCode===null)browser.kill();}};
 try{
  const file=path.join(profile,'DevToolsActivePort');const end=Date.now()+15000;while(!existsSync(file)&&Date.now()<end)await delay(100);const port=Number((await readFile(file,'utf8')).split('\n')[0]);
  const target=await(await fetch(`http://127.0.0.1:${port}/json/new?about:blank`,{method:'PUT',signal:AbortSignal.timeout(10000)})).json();client=new BrowserClient(target.webSocketDebuggerUrl);
  await client.send('Page.enable');await client.send('Runtime.enable');await client.send('Page.navigate',{url:'http://127.0.0.1:8866/__native_test_origin__'});await client.wait("location.origin==='http://127.0.0.1:8866'");
  return {client,profile,close,post:async(route,body)=>client.evaluate(`(async()=>{const r=await fetch(${JSON.stringify(route)},{method:'POST',headers:{'Content-Type':'application/json'},body:${JSON.stringify(JSON.stringify(body))},signal:AbortSignal.timeout(18000)});if(r.status!==200)throw Error('HTTP '+r.status);return r.json();})()`)};
 }catch(error){await close();throw error;}
}


