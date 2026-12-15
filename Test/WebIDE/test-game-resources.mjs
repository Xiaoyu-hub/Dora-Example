import assert from 'node:assert/strict';
import {copyFile, mkdir, mkdtemp, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {openLocalBrowser} from './fixtures/native-local-browser.mjs';

const engine = path.resolve(process.env.DORA_ENGINE_ROOT);
const output = path.join(engine, 'build/test-results/game-resources');
await mkdir(output, {recursive: true});
const browser = await openLocalBrowser();
const {client, post} = browser;
const ownedRuns = new Set();
const visible = selector => `[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.checkVisibility())`;
const layout = `document.querySelector('[data-workspace-layout]')?.dataset.workspaceLayout`;
const activeFile = `document.querySelector('[role=tab][aria-selected=true][data-file-key]')?.getAttribute('data-file-key')`;
const dialog = visible('[data-log-view-dialog]');
const resources = visible('[data-runtime-resources]');
const composer = visible('[data-project-chat-pane] textarea');
const dispatch = (action, runId) => client.evaluate(`window.dispatchEvent(new CustomEvent('dora-ide-runtime',{detail:${JSON.stringify({action,runId})}}))`);
async function click(selector) {
	await client.wait(`${visible(selector)} && !${visible(selector)}.disabled`);
	await client.evaluate(`${visible(selector)}.click()`);
}

try {
	const status = await post('/status', {});
	assert.equal(status.success, true);
	assert.equal(path.resolve(status.assetPath), path.join(engine, 'Assets'));
	assert.equal((await post('/run/status', {})).running, false, 'fixture requires an idle owned engine');
	const fixture = await mkdtemp(path.join(status.writablePath, 'issue12-resources-'));
	const file = path.join(fixture, 'init.lua');
	await copyFile(new URL('../Frontend/fixtures/game-resources/init.lua', import.meta.url), file);
	const {session} = await post('/agent/session/create', {projectRoot: fixture, title: 'Game resource fixture', newSession: true});
	assert.ok(session?.id, 'fixture conversation was created');
	await client.send('Fetch.enable', {patterns: [{urlPattern: '*/editing-info', requestStage: 'Request'}]});
	await client.send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 900, deviceScaleFactor: 1, mobile: false});
	const {identifier} = await client.send('Page.addScriptToEvaluateOnNewDocument', {source: `
		window.__nativeFixtureMessages = [];
		window.DoraIDERun = {postMessage: message => window.__nativeFixtureMessages.push(message)};
		const fetchResource = window.fetch.bind(window);
		window.__successfulLogReloads = 0;
		window.fetch = async (resource, options) => {
			const response = await fetchResource(resource, options);
			if (response.ok && new URL(response.url).pathname === '/log/save') window.__successfulLogReloads++;
			return response;
		};
	`});
	const url = new URL('http://127.0.0.1:8866/');
	url.searchParams.set('file', file);
	await client.send('Page.navigate', {url: url.href});
	await client.wait(`${activeFile} === ${JSON.stringify(file)}`);

	for (const origin of ['ide', 'agent']) {
		if (await client.evaluate(layout) !== origin) await click('[data-layout-toggle]');
		await client.wait(`${layout} === '${origin}'`);
		if (origin === 'agent') {
			const projectNodes = `[...document.querySelectorAll('nav [role=tree] [data-project-root]')]`;
			await client.wait(`${projectNodes}.some(e=>e.dataset.projectRoot===${JSON.stringify(fixture)})`);
			await click(`nav [role=tree] [data-session-id="${session.id}"]`);
			const files = `[...document.querySelectorAll('[data-agent-project-tree] [data-selection-key]')]`;
			await client.wait(`${files}.some(e=>e.dataset.selectionKey===${JSON.stringify(file)})`);
		}
		await client.wait(`Boolean(${composer})`);
		const draft = `Unsent ${origin} game draft`;
		await client.evaluate(`(() => {
			const field = ${composer};
			Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,${JSON.stringify(draft)});
			field.dispatchEvent(new Event('input',{bubbles:true}));
		})()`);
		await client.wait(`${composer}?.value===${JSON.stringify(draft)}`);
		for (const exitFrom of ['game', 'resources']) {
			await client.evaluate('window.__nativeFixtureMessages.length=0');
			await click('[data-play-control-mode="Run"]');
			const success = `window.__nativeFixtureMessages.find(m=>m.startsWith('dora-ide-run:success:'))`;
			await client.wait(success);
			const running = await post('/run/status', {});
			assert.equal(running.running, true);
			const {runId} = running;
			ownedRuns.add(runId);
			assert.equal((await client.evaluate(success)).split(':').at(-1), String(runId));
			assert.equal((await post('/stop', {runId: runId + 1})).success, false);
			const afterStaleExit = await post('/run/status', {});
			assert.equal(afterStaleExit.runId, runId);
			assert.equal(afterStaleExit.running, true);

			if (exitFrom === 'resources') {
				await dispatch('resources', runId);
				await client.wait(`Boolean(${resources})`);
				await client.wait(`window.__nativeFixtureMessages.includes('dora-ide-runtime:resources:${runId}')`);
				assert.equal(await client.evaluate(`Boolean(${resources}.querySelector('[data-first-project-log-close]'))`), false);
				const paper = await client.evaluate(`(()=>{const p=${resources}.querySelector('.MuiDialog-paper'), b=p.getBoundingClientRect();
					return [b.x,b.y,b.width,b.height,getComputedStyle(p).backgroundColor]})()`);
				assert.deepEqual(paper.slice(0, 4), [0, 0, 1440, 900]);
				assert.match(paper[4], /^rgb\(/);
				await client.wait(`${resources}.innerText.includes('issue12-tick-')`);
				const lastTick = `Math.max(...[...${resources}.innerText.matchAll(/issue12-tick-(\\d+)/g)].map(m=>Number(m[1])))`;
				const tick = await client.evaluate(lastTick);
				await client.wait(`${lastTick} > ${tick}`);
				await client.evaluate(`window.__nativeFixtureMessages=window.__nativeFixtureMessages.filter(m=>!m.startsWith('dora-ide-runtime:resources:'))`);
				await dispatch('resources', runId);
				await client.wait(`window.__nativeFixtureMessages.includes('dora-ide-runtime:resources:${runId}')`);
				assert.equal((await post('/run/status', {})).runId, runId);
				const performanceVisible = `Boolean(${visible('[data-log-view-performance]')})`;
				if (!await client.evaluate(performanceVisible)) await click('[aria-label="toggle-profiler"]');
				await client.wait(performanceVisible);
				const message = `issue12-command-${runId}`;
				const command = `print("${message}")`;
				await client.evaluate(`(() => {
					const input = ${resources}.querySelector('#commandline');
					Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(command)});
					input.dispatchEvent(new Event('input',{bubbles:true}));
				})()`);
				await client.evaluate(`${resources}.querySelector('#commandline').form.requestSubmit()`);
				await client.wait(`${resources}.innerText.includes(${JSON.stringify(message)})`);
				const logSaves = 'window.__successfulLogReloads';
				const beforeReload = await client.evaluate(logSaves);
				await client.evaluate(`[...${resources}.querySelectorAll('button')].find(b=>/^(Reload|重载|刷新)$/i.test(b.innerText.trim())).click()`);
				await client.wait(`${logSaves} > ${beforeReload}`);
				const screenshot = await client.send('Page.captureScreenshot', {format: 'png'});
				await writeFile(path.join(output, `${origin}-resources.png`), Buffer.from(screenshot.data, 'base64'));
			}
			await dispatch('exit', runId);
			await client.wait(`window.__nativeFixtureMessages.includes('dora-ide-runtime:ended:${runId}')`);
			assert.equal((await post('/run/status', {})).running, false);
			assert.equal(await client.evaluate(layout), origin);
			assert.equal(await client.evaluate(activeFile), file);
			assert.equal(await client.evaluate(`Boolean(${resources})`), false);
			await client.wait(`${composer}?.value===${JSON.stringify(draft)}`);
		}
	}

	await client.send('Page.removeScriptToEvaluateOnNewDocument', {identifier});
	url.searchParams.set('hostless', '1');
	await client.send('Page.navigate', {url: url.href});
	await client.wait(`!window.DoraIDERun && ${activeFile} === ${JSON.stringify(file)}`);
	await click('[data-play-control-mode="Run"]');
	await client.wait(`Boolean(${dialog})`);
	const hostless = await post('/run/status', {});
	assert.equal(hostless.running, true);
	ownedRuns.add(hostless.runId);
	await click('[data-first-project-log-close]');
	await client.wait(`!${dialog}`);
	await client.wait(`fetch('/run/status',{method:'POST'}).then(r=>r.json()).then(s=>!s.running)`);
	console.log('PASS native bridge and real game resource rendering for both work views, plus ordinary browser Close');
} finally {
	for (const runId of ownedRuns) await post('/stop', {runId}).catch(() => {});
	await browser.close();
}
