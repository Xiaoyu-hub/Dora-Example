// Public rendered project navigation, with the HTTP service boundary controlled.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
const root=process.env.DORA_ENGINE_ROOT, ide=path.join(root,'Tools/dora-dora');
const require=createRequire(path.join(ide,'package.json'));
const {JSDOM}=createRequire(require.resolve('blockly'))('jsdom');
const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost:8866/'});
for(const name of ['window','document','HTMLElement','Element','Node','DocumentFragment','MutationObserver','getComputedStyle'])globalThis[name]=dom.window[name];
Object.defineProperty(globalThis,'navigator',{value:dom.window.navigator,configurable:true});
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const React=require('react'), {createRoot}=require('react-dom/client');
let projects=[{projectRoot:'/workspace',title:'Workspace'},{projectRoot:'/workspace/Empty',title:'Empty'},{projectRoot:'/workspace/Game',title:'Game'},{projectRoot:'/workspace/Game/Nested',title:'Nested'}];
const main={id:21,kind:'main',projectRoot:'/workspace/Game',title:'My game',currentTaskStatus:'IDLE'};
const opened=[], created=[], listeners=new Set();
globalThis.__projectService={
 agentProjects:async()=>({success:true,workingDirectory:projects[0].projectRoot,projects}),
 agentSessionList:async({projectRoot})=>({success:true,sessions:projectRoot===main.projectRoot?[main,{...main,id:22,kind:'sub',title:'Hidden child'}]:[]}),
 agentSessionCreate:async request=>{created.push(request);return {success:true,session:{id:30,kind:'main',projectRoot:request.projectRoot,title:'New conversation'}};},
 addAgentSessionPatchListener:listener=>listeners.add(listener),removeAgentSessionPatchListener:listener=>listeners.delete(listener),
};
const output=path.join(ide,'node_modules/.cache/i6-groups.cjs');
await fs.mkdir(path.dirname(output),{recursive:true});
await require('esbuild').build({entryPoints:[path.join(ide,'src/ProjectSessionNavigation.tsx')],bundle:true,platform:'node',format:'cjs',outfile:output,
 plugins:[{name:'service-boundary',setup(b){
  b.onResolve({filter:/^react(?:-dom)?(?:\/.*)?$/},args=>({path:require.resolve(args.path),external:true}));
  b.onResolve({filter:/^\.\/Service$/},()=>({path:'service',namespace:'fixture'}));
  b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'module.exports=globalThis.__projectService;'}));
  b.onResolve({filter:/^react-i18next$/},()=>({path:'translation',namespace:'fixture-i18n'}));
  b.onLoad({filter:/.*/,namespace:'fixture-i18n'},()=>({contents:'const t=key=>key;exports.useTranslation=()=>({t});'}));
 }}]});
const Navigation=require(output).default, reactRoot=createRoot(document.getElementById('root'));
const settle=()=>React.act(async()=>{await new Promise(r=>setTimeout(r,30));});
const render=directory=>React.act(async()=>reactRoot.render(React.createElement(Navigation,{workingDirectory:directory,active:true,onOpen:(...args)=>opened.push(args)})));
try{
 await render('/workspace');await settle();
 assert.equal(document.querySelectorAll('[data-project-root]').length,4,'empty and nested projects remain visible');
 assert.ok(document.body.textContent.includes('My game'));
 assert.ok(!document.body.textContent.includes('Hidden child'),'children never appear as main conversations');
 const game=document.querySelector('[data-project-root="/workspace/Game"]');
 await React.act(async()=>[...game.querySelectorAll('[role="button"]')].find(b=>b.textContent.includes('My game')).click());
 assert.deepEqual(opened.pop(),['/workspace/Game',21],'existing conversation opens without creating another');
 assert.equal(created.length,0);
 await React.act(async()=>{for(const listener of listeners)listener({sessionId:21,session:{...main,currentTaskStatus:'RUNNING'}});});
 await settle();
 assert.ok(game.textContent.includes('agent.taskStatus.running'),'group list reflects a running background conversation immediately');
 const empty=document.querySelector('[data-project-root="/workspace/Empty"]');
 await React.act(async()=>empty.querySelector('button').click());await settle();
 assert.deepEqual(created.pop(),{projectRoot:'/workspace/Empty',title:'Empty',newSession:true});
 assert.deepEqual(opened.pop(),['/workspace/Empty',30],'empty-project entry opens its independent main conversation');
 projects=[{projectRoot:'/other',title:'Other workspace'}];
 await render('/other');await settle();
 assert.equal(document.querySelectorAll('[data-project-root]').length,1);
 assert.ok(!document.body.textContent.includes('My game'),'directory switch removes former groups');
 console.log('Project navigation exposes empty/nested projects, creates and selects main conversations, and regroups');
}finally{await React.act(async()=>reactRoot.unmount());dom.window.close();}
