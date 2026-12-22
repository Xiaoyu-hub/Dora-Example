import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';

const {DORA_PREVIEW_URL, DORA_PREVIEW_ROOT, STUDIO_PLAYWRIGHT_MODULE, DORA_BROWSER_CHANNEL} = process.env;
assert(DORA_PREVIEW_ROOT && DORA_PREVIEW_URL, 'Set DORA_PREVIEW_ROOT and DORA_PREVIEW_URL for an isolated engine');
const {chromium} = createRequire(new URL('../DoraStudio/package.json', import.meta.url))(STUDIO_PLAYWRIGHT_MODULE || 'playwright');
const game = `import { Color, DrawNode, Node, Size, Vec2 } from "Dora";
const art = DrawNode();
let hit = false;
function draw() {
    art.clear();
    art.drawDot(Vec2.zero, 88, Color(hit ? 0xfffca350 : 0xff31c3ab));
}
draw();
const input = Node();
input.size = Size(1000, 1000);
input.touchEnabled = true;
input.slot("TapBegan", () => {
    hit = !hit;
    draw();
});
`;

async function until(check, message) {
  const end = Date.now() + 15000;
  while (!await check()) {
    assert(Date.now() < end, message);
    await delay(150);
  }
}

const project = fs.mkdtempSync(path.join(DORA_PREVIEW_ROOT, 'Preview-'));
const source = path.join(project, 'init.ts');
let browser;
try {
  fs.writeFileSync(source, game);
  browser = await chromium.launch({channel: DORA_BROWSER_CHANNEL, args: ['--enable-unsafe-swiftshader']});
  const page = await browser.newPage({locale: 'zh-CN', viewport: {width: 1600, height: 970}});
  await page.goto(DORA_PREVIEW_URL, {waitUntil: 'domcontentloaded'});
  await page.getByText(path.basename(project), {exact: true}).first().click();
  await page.getByRole('tree').getByText('init.ts', {exact: true}).first().click();
  const editor = page.locator('.monaco-editor .view-lines:visible').first();
  await editor.getByText(/DrawNode/).first().waitFor();
  const preview = page.locator('.game-preview');
  const frame = preview.locator('iframe');
  const canvas = frame.contentFrame().locator('canvas');
  const play = preview.locator('.play');
  const stop = preview.locator('.stop');

  const broken = 'const broken: number = ;';
  async function save(invalid) {
    await editor.click();
    await page.keyboard.press('ControlOrMeta+End');
    if (invalid) await page.keyboard.insertText(broken);
    else {
      await page.keyboard.press('Shift+Home');
      await page.keyboard.press('Backspace');
    }
    await editor.getByText('broken', {exact: true}).waitFor({state: invalid ? 'visible' : 'hidden'});
    const text = invalid ? game + broken : game;
    await page.keyboard.press('ControlOrMeta+s');
    await until(() => fs.readFileSync(source, 'utf8').replaceAll('\r', '').trim() === text.trim(), 'Save failed');
  }

  // Sample composited pixels because WebGL may discard the drawing buffer.
  async function expectColor(expected) {
    let rgb;
    await until(async () => {
      const png = await canvas.screenshot();
      rgb = await page.evaluate(async data => {
        const image = await createImageBitmap(await (await fetch(data)).blob());
        const ctx = document.createElement('canvas').getContext('2d');
        ctx.drawImage(image, -Math.floor(image.width / 2), -Math.floor(image.height / 2));
        image.close();
        return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
      }, 'data:image/png;base64,' + png.toString('base64'));
      return expected.every((v, i) => Math.abs(v - rgb[i]) <= 3);
    }, 'Expected canvas center RGB ' + expected);
  }

  const teal = [49, 195, 171], orange = [252, 163, 80];
  await play.click();
  await expectColor(teal);
  await canvas.click();
  await expectColor(orange);
  await stop.click();
  await frame.waitFor({state: 'detached'});
  assert(fs.existsSync(path.join(project, 'init.lua')), 'Missing previous build');

  await save(true);
  await play.click();
  await preview.getByRole('status').filter({hasText: /失败|错误/}).waitFor();
  assert.equal(await frame.count(), 0);
  await save(false);
  await play.click();
  await expectColor(teal);
  await canvas.click();
  await expectColor(orange);
  await page.setViewportSize({width: 390, height: 844});
  if (!await canvas.isVisible()) await page.getByTitle('预览', {exact: true}).first().click();
  await until(async () => (await canvas.boundingBox())?.width >= 380, 'Preview squeezed on mobile');
  await page.getByTitle('收起游戏预览').click();
  await canvas.waitFor({state: 'hidden'});
  await page.getByTitle('预览', {exact: true}).first().click();
  await expectColor(orange);
  await canvas.click();
  await expectColor(teal);
  await stop.click();
  await frame.waitFor({state: 'detached'});
} finally {
  await browser?.close();
  fs.rmSync(project, {recursive: true, force: true});
}
