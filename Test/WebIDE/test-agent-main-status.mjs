// Real React AgentPanel, observed through its rendered conversation selector.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
const root=process.env.DORA_ENGINE_ROOT;
const ide=path.join(root,'Tools/dora-dora');
const require=createRequire(path.join(ide,'package.json'));
const {JSDOM}=createRequire(require.resolve('blockly'))('jsdom');
const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost:8866/'});
for(const name of ['window','document','HTMLElement','Element','Node','DocumentFragment','MutationObserver','getComputedStyle'])globalThis[name]=dom.window[name];
Object.defineProperty(globalThis,'navigator',{value:dom.window.navigator,configurable:true});
window.HTMLElement.prototype.scrollTo=function(){};
globalThis.ResizeObserver=class{observe(){}disconnect(){}};
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const React=require('react');const {createRoot}=require('react-dom/client');
const listeners=new Set();
const session=(id,status='IDLE')=>({id,kind:'main',rootSessionId:id,projectRoot:'/fixture',title:`Conversation ${id}`,workMode:'code',status,currentTaskStatus:status});
let sessions=[session(1),session(2)];
globalThis.__agentStatusService={
 agentSessionList:async()=>({success:true,sessions}),
 agentSessionGet:async({sessionId})=>({success:true,session:sessions.find(s=>s.id===sessionId),messages:[],steps:[],checkpoints:[],relatedSessions:[],hasActivePlan:false}),
 agentTaskStatus:async({sessionId})=>({success:true,session:sessions.find(s=>s.id===sessionId),messages:[],steps:[],checkpoints:[],relatedSessions:[]}),
 listLLMConfigs:async()=>({success:true,items:[]}),listLocalAgentConfigs:async()=>({success:true,items:[]}),
 addAgentSessionPatchListener:l=>listeners.add(l),removeAgentSessionPatchListener:l=>listeners.delete(l),
};
const output=path.join(ide,'node_modules/.cache/i3-status.cjs');
await fs.mkdir(path.dirname(output),{recursive:true});
await require('esbuild').build({
 entryPoints:[path.join(ide,'src/AgentPanel.tsx')],bundle:true,platform:'node',format:'cjs',
 outfile:output,loader:{'.png':'dataurl','.css':'empty'},
 plugins:[{name:'http-boundary',setup(b){
  b.onResolve({filter:/^react(?:-dom)?(?:\/.*)?$/},args=>({path:require.resolve(args.path),external:true}));
  b.onResolve({filter:/^\.\/Service$/},()=>({path:'service',namespace:'fixture'}));
  b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'module.exports=globalThis.__agentStatusService;'}));
  b.onResolve({filter:/\.css$/},()=>({path:'css',namespace:'empty-css'}));
  b.onLoad({filter:/.*/,namespace:'empty-css'},()=>({contents:''}));
  b.onResolve({filter:/^mac-scrollbar$/},()=>({path:path.join(ide,'node_modules/mac-scrollbar/dist/mac-scrollbar.module.js')}));
  b.onResolve({filter:/^@dora-studio\/agent-ui$/},()=>({path:path.join(root,'Studio/packages/agent-ui/src/index.tsx')}));
  b.onResolve({filter:/^react-i18next$/},()=>({path:'translation',namespace:'i18n'}));
  b.onLoad({filter:/.*/,namespace:'i18n'},()=>({contents:'const t=key=>key;exports.useTranslation=()=>({t});'}));
 }}],
});
const Panel=require(output).default;
const reactRoot=createRoot(document.getElementById('root'));
const settle=()=>React.act(async()=>{await new Promise(r=>setTimeout(r,80));});
try{
 await React.act(async()=>reactRoot.render(React.createElement(Panel,{sessionId:1,projectRoot:'/fixture',title:'Fixture',height:600})));
 await settle();
 const selector=()=>document.querySelector('[role="combobox"][aria-label="agent.selectSession"]')??document.querySelector('[role="combobox"]');
 assert.ok(selector()?.textContent.includes('Conversation 1'),'real conversation selector mounted');
 await React.act(async()=>{for(const l of listeners)l({sessionId:1,session:session(1,'RUNNING')});});
 await settle();
 assert.ok(selector().textContent.includes('agent.taskStatus.running'),'selected conversation list reflects running patch');
 await React.act(async()=>{for(const l of listeners)l({sessionId:2,session:session(2,'WAITING_USER'),message:{id:20,sessionId:2,role:'assistant',content:'background-only conversation content'}});});
 assert.ok(!document.body.textContent.includes('background-only conversation content'),'background messages do not enter selected conversation');
 await React.act(async()=>{for(const l of listeners)l({sessionId:3,session:{...session(3,'RUNNING'),kind:'sub',rootSessionId:2,title:'background child'}});});
 await React.act(async()=>selector().dispatchEvent(new dom.window.MouseEvent('mousedown',{bubbles:true,button:0})));
 assert.ok(document.body.textContent.includes('Conversation 2 · #2 · agent.taskStatus.waiting_user'),'unselected conversation list reflects waiting patch');
 assert.ok(!document.body.textContent.includes('background child'),'subagents do not enter main conversation list');
 await React.act(async()=>document.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true})));
 // A missed socket event is recovered from the authoritative session list.
 sessions=[session(1,'DONE'),session(2,'STOPPED')];
 await React.act(async()=>window.dispatchEvent(new dom.window.Event('focus')));
 await settle();
 assert.ok(selector().textContent.includes('agent.taskStatus.done'),'focus/reconnect reconciliation restores actual selected status');
 await React.act(async()=>selector().dispatchEvent(new dom.window.MouseEvent('mousedown',{bubbles:true,button:0})));
 assert.ok(document.body.textContent.includes('Conversation 2 · #2 · agent.taskStatus.stopped'),'missed background terminal event recovers from server');
 console.log('Selected and background conversation statuses update through service events');
}finally{await React.act(async()=>reactRoot.unmount());dom.window.close();}
