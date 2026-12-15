// Public rendered project navigation, with the HTTP service boundary controlled.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
const root=process.env.DORA_ENGINE_ROOT, ide=path.join(root,'Tools/dora-dora');
const require=createRequire(path.join(ide,'package.json'));
const {JSDOM}=createRequire(require.resolve('blockly'))('jsdom');
const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost:8866/'});
for(const name of ['window','document','HTMLElement','SVGElement','Element','Node','ShadowRoot','DocumentFragment','MutationObserver','getComputedStyle'])globalThis[name]=dom.window[name];
Object.defineProperty(globalThis,'navigator',{value:dom.window.navigator,configurable:true});
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
globalThis.ResizeObserver=class {observe(){} unobserve(){} disconnect(){}};
const React=require('react'), {createRoot}=require('react-dom/client');
let projects=[{projectRoot:'/workspace',title:'Workspace'},{projectRoot:'/workspace/Empty',title:'Empty'},{projectRoot:'/workspace/Game',title:'Game'},{projectRoot:'/workspace/Game/Nested',title:'Nested'}];
const main={id:21,kind:'main',projectRoot:'/workspace/Game',title:'My game',currentTaskStatus:'IDLE'};
const opened=[], created=[], listeners=new Set();
const sessions=new Map([[main.projectRoot,[main,{...main,id:22,kind:'sub',title:'Hidden child'}]]]);
globalThis.__projectService={
 agentProjects:async()=>({success:true,workingDirectory:projects[0].projectRoot,projects}),
 agentSessionList:async({projectRoot})=>({success:true,sessions:sessions.get(projectRoot)??[]}),
 agentSessionCreate:async request=>{
  created.push(request);
  const session={id:30,kind:'main',projectRoot:request.projectRoot,title:'New conversation',status:'IDLE'};
  sessions.set(request.projectRoot,[session]);
  return {success:true,session};
 },
 addAgentSessionPatchListener:listener=>listeners.add(listener),removeAgentSessionPatchListener:listener=>listeners.delete(listener),
};
const output=path.join(ide,'node_modules/.cache/project-groups-rendered.cjs');
await fs.mkdir(path.dirname(output),{recursive:true});
await require('esbuild').build({entryPoints:[path.join(ide,'src/ProjectSessionNavigation.tsx')],bundle:true,platform:'node',format:'cjs',outfile:output,loader:{'.png':'dataurl','.svg':'dataurl'},
 plugins:[{name:'service-boundary',setup(b){
  b.onResolve({filter:/^react(?:-dom)?(?:\/.*)?$/},args=>({path:require.resolve(args.path),external:true}));
  b.onResolve({filter:/^\.\/Service$/},()=>({path:'service',namespace:'fixture'}));
  b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'module.exports=globalThis.__projectService;'}));
  b.onResolve({filter:/^react-i18next$/},()=>({path:'translation',namespace:'fixture-i18n'}));
  b.onLoad({filter:/.*/,namespace:'fixture-i18n'},()=>({contents:'const t=key=>key;exports.useTranslation=()=>({t});'}));
 }}]});
const Navigation=require(output).default, reactRoot=createRoot(document.getElementById('root'));
const settle=()=>React.act(async()=>{await new Promise(r=>setTimeout(r,30));});
const render=(directory, asTree=true)=>React.act(async()=>reactRoot.render(React.createElement(Navigation,{workingDirectory:directory,active:true,asTree,selectedSessionId:21,onOpen:(...args)=>opened.push(args)})));
try{
 await render('/workspace');await settle();
 assert.equal(document.querySelectorAll('[data-project-root]').length,4,'empty and nested projects remain visible');
 assert.ok(document.body.textContent.includes('My game'));
 assert.ok(!document.body.textContent.includes('Hidden child'),'children never appear as main conversations');
 const game=document.querySelector('[data-project-root="/workspace/Game"]')?.closest('[role="treeitem"]');
 assert.ok(game,'Agent projects render as tree items');
 const nested=()=>document.querySelector('[data-project-root="/workspace/Game/Nested"]');
 const tree=game.closest('[role="tree"]');
 assert.ok(tree,'project folders and conversations use the accessible tree in Agent');
 const row=()=>tree.querySelector('[data-session-id="21"]').closest('[role="treeitem"]');
 assert.equal(game.getAttribute('aria-expanded'),'true','project folders start expanded');
 assert.equal(row().getAttribute('aria-selected'),'true','current conversation is selected');
 assert.ok(!game.draggable&&!row().draggable,'project and session rows cannot be moved as files');
 await React.act(async()=>game.querySelector('[data-project-root]').click());
 assert.equal(game.getAttribute('aria-expanded'),'false');
 assert.equal(nested(),null,'collapsing a project hides its nested project');
 assert.equal(tree.querySelector('[data-session-id="21"]'),null,'collapsing a project hides its conversations');
 await React.act(async()=>game.querySelector('[data-project-root]').click());
 assert.ok(nested());
 await React.act(async()=>row().querySelector('[data-session-id]').click());
 assert.deepEqual(opened.pop(),['/workspace/Game',21],'existing conversation opens without creating another');
 assert.equal(created.length,0);
 await React.act(async()=>tree.focus());
 for(const key of ['End',' ']) {
  await React.act(async()=>tree.dispatchEvent(new window.KeyboardEvent('keydown',{key,bubbles:true,cancelable:true})));
 }
 assert.deepEqual(opened.pop(),['/workspace/Game',21],'the tree supports opening conversations from the keyboard');
 await React.act(async()=>{for(const listener of listeners)listener({sessionId:21,session:{...main,currentTaskStatus:'RUNNING'}});});
 assert.ok(row().textContent.includes('agent.taskStatus.running'),'tree reflects a running background conversation immediately');
 await React.act(async()=>{for(const listener of listeners)listener({sessionId:21,sessionDeleted:true});});
 assert.equal(tree.querySelector('[data-session-id="21"]'),null,'deleted conversation disappears without removing its project');
 const empty=document.querySelector('[data-project-root="/workspace/Empty"]');
 await React.act(async()=>empty.click());
 assert.equal(empty.closest('[role="treeitem"]').getAttribute('aria-expanded'),'false','an empty project folder can also be collapsed');
 await React.act(async()=>empty.querySelector('button').click());await settle();
 assert.deepEqual(created.pop(),{projectRoot:'/workspace/Empty',title:'Empty',newSession:true});
 assert.deepEqual(opened.pop(),['/workspace/Empty',30],'empty-project entry opens its independent main conversation');
 assert.equal(empty.closest('[role="treeitem"]').getAttribute('aria-expanded'),'true','New leaves the project open');
 assert.ok(tree.querySelector('[data-session-id="30"]'),'new conversation appears beneath its project');
 projects=[{projectRoot:'/other',title:'Other workspace'}];
 await render('/other');await settle();
 assert.equal(document.querySelectorAll('[data-project-root]').length,1);
 assert.ok(!document.body.textContent.includes('My game'),'directory switch removes former groups');
 await render('/other',false);
 assert.ok(document.querySelector('section[data-project-root="/other"] button'),'the IDE navigation still offers its existing project New entry');
 console.log('Agent session tree exposes nested folders and handles keyboard selection, status changes, deletion, creation and regrouping');
}finally{await React.act(async()=>reactRoot.unmount());dom.window.close();}
