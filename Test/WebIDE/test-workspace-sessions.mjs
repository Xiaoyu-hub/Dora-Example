import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';

const engine = process.env.DORA_ENGINE_ROOT;
const require = createRequire(path.join(engine, 'Tools/dora-dora/package.json'));
const {build} = require('esbuild');
const {JSDOM} = createRequire(require.resolve('blockly'))('jsdom');
const dom = new JSDOM('<div id="root"></div>', {url:'http://127.0.0.1:3009'});
for (const name of ['window', 'document', 'HTMLElement', 'Element', 'DocumentFragment', 'Node']) globalThis[name] = dom.window[name];
globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const React = require('react');
const {createRoot} = require('react-dom/client');
const {fireEvent, getByRole} = require('@testing-library/dom');
const temp = mkdtempSync(path.join(tmpdir(), 'dora-workspace-sessions-'));
const sessions = {'/A': [{id: 1, title:'First', updatedAt: 1, status:'IDLE'}, {id: 2, title:'Second', updatedAt: 2, status:'DONE'}], '/B': [{id: 3, title:'Other', updatedAt: 3, status:'IDLE'}], '/empty': []};
globalThis.__workspaceService = {
 agentProjectRoot: async ({path}) => ({success: true, found: path !== '/outside', projectRoot: path.split('/').slice(0, 2).join('/'), title: 'Project'}),
 agentSessionList: async ({projectRoot}) => ({success: true, sessions: [...sessions[projectRoot]]}),
 agentSessionCreate: async ({projectRoot, newSession}) => { assert.equal(newSession,true); const session={id:4,title:'New',status:'IDLE',updatedAt:4}; sessions[projectRoot].push(session); return {success:true,session}; },
 agentSessionDelete: async ({sessionId}) => { sessions["/empty"] = sessions["/empty"].filter(s=>s.id!==sessionId); return {success:true,deletedSessionIds:[sessionId]}; },
 addAgentSessionPatchListener: () => {}, removeAgentSessionPatchListener: () => {},
};
try {
 const output = path.join(temp, 'hook.cjs');
 await build({stdin:{contents:`export {useWorkspaceSessions} from './WorkspaceSessions'; export {default as ProjectSessionSelector} from './ProjectSessionSelector';`,resolveDir:path.join(engine,'Tools/dora-dora/src')}, bundle:true, platform:'node', format:'cjs', outfile:output, logLevel:'silent', plugins:[{name:'service',setup(b){
  b.onResolve({filter:/^react$/},()=>({path:require.resolve('react'),external:true}));
  b.onResolve({filter:/^\.\/Service$/},()=>({path:'service',namespace:'fixture'}));
  b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const agentProjectRoot=(r)=>globalThis.__workspaceService.agentProjectRoot(r); export const agentSessionList=(r)=>globalThis.__workspaceService.agentSessionList(r); export const agentSessionCreate=(r)=>globalThis.__workspaceService.agentSessionCreate(r); export const agentSessionDelete=(r)=>globalThis.__workspaceService.agentSessionDelete(r); export const addAgentSessionPatchListener=(r)=>globalThis.__workspaceService.addAgentSessionPatchListener(r); export const removeAgentSessionPatchListener=(r)=>globalThis.__workspaceService.removeAgentSessionPatchListener(r);',loader:'js'}));
  b.onResolve({filter:/^react-i18next$/},()=>({path:'translation',namespace:'translation'}));
  b.onLoad({filter:/.*/,namespace:'translation'},()=>({contents:'export const useTranslation=()=>({t:key=>key});',loader:'js'}));
  b.onResolve({filter:/^@mui\/material\//},args=>({path:require.resolve(args.path),external:true}));
 }}]});
 const {useWorkspaceSessions,ProjectSessionSelector} = require(output);
 let workspace;
 function Probe({file, project}) { workspace = useWorkspaceSessions(file, false, project); return React.createElement(React.Fragment,null,React.createElement('output',null, workspace.project?.sessionId ?? 'none'),workspace.project && React.createElement(ProjectSessionSelector,{projectRoot:workspace.project.root,title:workspace.project.title,sessionId:workspace.project.sessionId,active:true,onChange:id=>workspace.selectSession(workspace.project.root,id,workspace.project.title)})); }
 let root = createRoot(document.getElementById('root'));
 const show = async (file, project) => React.act(async()=>{root.render(React.createElement(Probe,{file, project}));});
 await show(undefined);
 assert.equal(document.querySelector('output').textContent,'none','no open file leaves the conversation pane empty');
 await show('/A/first.ts');
 assert.equal(document.querySelector('output').textContent,'2','first visit chooses newest existing main conversation');
 const combobox = getByRole(document.body,'combobox');
 // jsdom does not lay out anchors; supply the browser geometry boundary.
 combobox.parentElement.getBoundingClientRect = () => ({x:0,y:0,width:240,height:40,top:0,left:0,right:240,bottom:40});
 await React.act(async()=>fireEvent.mouseDown(combobox));
 await React.act(async()=>fireEvent.click(getByRole(document.body,'option',{name:/First/})));
 assert.equal(document.querySelector('output').textContent,'1','visible selector changes current main conversation');
 await show('/B/file.ts');
 assert.equal(document.querySelector('output').textContent,'3');
 await show('/A/second.ts');
 assert.equal(document.querySelector('output').textContent,'1','project selection survives cross-project file switching');
 await show('/A/first.ts', '/B');
 assert.equal(document.querySelector('output').textContent,'3','Agent project navigation follows the selected project without changing the edited file');
 await show('/A/first.ts');
 assert.equal(document.querySelector('output').textContent,'1','returning to IDE restores the file project and its selected conversation');
 await React.act(async()=>root.unmount());
 const restoredRoot = createRoot(document.getElementById('root'));
 await React.act(async()=>restoredRoot.render(React.createElement(Probe,{file:'/A/restored.ts'})));
 assert.equal(document.querySelector('output').textContent,'1','reopened workspace restores selected existing conversation rather than newest');
 await React.act(async()=>restoredRoot.unmount());
 root = createRoot(document.getElementById('root'));
 sessions['/A'] = [{id:2,title:'Second',updatedAt:2,status:'DONE'}];
 await show('/B/file.ts'); await show('/A/first.ts');
 assert.equal(document.querySelector('output').textContent,'2','missing selection falls back to a surviving conversation');
 await show('/empty/file.ts');
 assert.equal(workspace.project.root,'/empty');
 assert.equal(workspace.project.sessionId,undefined,'empty project stays empty until explicit creation');
 await React.act(async()=>fireEvent.click(getByRole(document.body,'button',{name:'agent.newMainSession'})));
 assert.equal(document.querySelector('output').textContent,'4','empty project offers an explicit new conversation entry');
 await React.act(async()=>fireEvent.click(getByRole(document.body,'button',{name:'agent.deleteMainSession'})));
 const dialog=getByRole(document.body,'dialog');
 await React.act(async()=>fireEvent.click(getByRole(dialog,'button',{name:'agent.deleteMainSession'})));
 assert.equal(document.querySelector('output').textContent,'0','deleting the last conversation enters the explicit empty state');
 await React.act(async()=>{await new Promise(resolve=>setTimeout(resolve,250));});
 assert.ok(getByRole(document.body,'button',{name:'agent.newMainSession'}));
 await show('/outside');
 assert.equal(workspace.project,undefined,'unrecognized files have no project sidebar');
 await React.act(async()=>root.unmount());
 console.log('PASS project conversation follows files, remembers selection, validates fallback and never creates implicitly');
} finally { delete globalThis.__workspaceService; dom.window.close(); }
