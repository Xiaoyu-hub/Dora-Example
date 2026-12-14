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
globalThis.IS_REACT_ACT_ENVIRONMENT=true; globalThis.requestAnimationFrame=callback=>setTimeout(callback,0);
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
 let created;
 globalThis.__agentStatusService.listLocalAgentConfigs=async()=>({success:true,supported:true,items:[{id:7,name:'Fixture CLI',provider:'codex',verifiedAt:1}]});
 globalThis.__agentStatusService.agentSessionNewLocal=async()=>({success:true});
 globalThis.__agentStatusService.agentSessionCreate=async args=>{created=args; sessions.push(session(3)); return {success:true,session:session(3)};};

const output=path.join(ide,'node_modules/.cache/i10-local-new.cjs');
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
 window.localStorage.setItem('dora.agent.backendId', 'local:7');
 let selected;
 await React.act(async()=>reactRoot.render(React.createElement(Panel,{sessionId:1,projectRoot:'/fixture',title:'Fixture',height:600,onMainSessionChange:id=>{selected=id;}})));
 await settle();
 const button=document.querySelector('[data-agent-new-session="true"]');
 assert.ok(button,'local CLI composer offers New session');
 await React.act(async()=>button.click());
 await settle();
 assert.deepEqual(created,{projectRoot:'/fixture',title:'Fixture',newSession:true},'New creates an independent Dora main through the general creation API');
 assert.equal(selected,3,'canonical project selection moves to the new main');
 await React.act(async()=>{for(const l of listeners)l({sessionId:1,session:session(1,'RUNNING')});});
 await settle();
 assert.equal(document.querySelector('[data-agent-new-session="true"]').disabled,false,'New is available while the source CLI keeps running');
 assert.equal(sessions[0].id,1,'source main is retained');
 console.log('Local CLI New session creates and selects a real independent Dora main');
}finally{await React.act(async()=>reactRoot.unmount());dom.window.close();}



