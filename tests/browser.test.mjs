import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {openProof, startChromium} from './chromium.mjs';

test('Chromium 审改、键盘切组、实测、下载与复开', async () => {
  const runtime = await startChromium();
  try {
    const {page} = await openProof(runtime.browser, runtime.url, {acceptDownloads: true});
    const pageErrors = [];
    page.on('pageerror', err => pageErrors.push(err.message));
    await page.getByRole('textbox', {name: 'S01 拟改值'}).fill('32.18');
    await page.getByRole('textbox', {name: 'S01 拟改值'}).press('Tab');
    // 在盐度 S01 的拟改单元上离开该组，键盘返回时必须回到同一字段。
    await page.getByLabel('S01 拟改单元', {exact: true}).waitFor();
    await page.getByLabel('S01 拟改单元', {exact: true}).press('Alt+ArrowDown');
    await page.getByRole('heading', {name: '流速校样'}).waitFor();
    const browser = await page.context().newCDPSession(page);
    const nodes = (await browser.send('Accessibility.getFullAXTree')).nodes;
    assert.ok(nodes.some(node => node.name?.value === 'T01 拟改值' && !node.ignored));
    // 流速组先审读 T11 的拟改单元，再经盐度绕一圈，验证每组各自的焦点记忆。
    await page.getByRole('textbox', {name: 'T11 拟改值'}).click();
    await page.getByLabel('T11 拟改单元', {exact: true}).click();
    await page.getByLabel('T11 拟改单元', {exact: true}).press('Alt+ArrowUp');
    await page.getByRole('heading', {name: '盐度校样'}).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'S01 拟改单元');
    await page.getByLabel('S01 拟改单元', {exact: true}).press('Alt+ArrowDown');
    await page.getByRole('heading', {name: '流速校样'}).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'T11 拟改单元');
    await page.getByRole('button', {name: '打开浏览器实验台'}).click();
    await page.getByRole('button', {name: '录下一组'}).click();
    const samples = page.locator('[data-lab-report="runs"] tbody tr');
    await samples.first().waitFor();
    assert.match(await samples.first().innerText(), /沉积/);
    assert.match(await samples.first().innerText(), /\d\.\d ms/);
    assert.match(await page.locator('[data-lab-report="layout"]').innerText(), /DOM 控件/);
    await page.getByRole('button', {name: '核定切组预算'}).click();
    // 交接到盐度，并把最后审读位置推进到 S05 的拟改单元。
    await page.getByRole('button', {name: '盐度', exact: true}).click();
    await page.getByLabel('S05 拟改单元', {exact: true}).click();
    await page.getByRole('button', {name: '交接预览'}).click();
    await page.getByText('续审：盐度 / S05 / 拟改单元').waitFor();
    const downloading = page.waitForEvent('download');
    await page.getByRole('button', {name: '下载交接'}).click();
    const downloaded = await downloading;
    const bytes = await readFile(await downloaded.path());
    const pack = JSON.parse(bytes.toString('utf8'));
    assert.equal(pack.records.length, 36);
    assert.equal(pack.records[0].fields.find(field => field.name === 'value').proposed, '32.18');
    assert.deepEqual(pack.resume, {groupId: 'salinity', entryId: 'S05', field: 'unit'});
    assert.ok(pack.focusMemory.some(item => item.groupId === 'velocity' && item.entryId === 'T11' &&
      item.field === 'unit'));
    const receiver = await openProof(runtime.browser, runtime.url);
    await receiver.page.getByLabel('交接文件').setInputFiles({
      name: downloaded.suggestedFilename(), mimeType: 'application/json', buffer: bytes
    });
    await receiver.page.getByText('回到 S05 的拟改单元', {exact: true}).waitFor();
    assert.equal(await receiver.page.getByRole('textbox', {name: 'S01 拟改值'}).inputValue(), '32.18');
    assert.equal(
      await receiver.page.evaluate(() => document.activeElement.getAttribute('aria-label')),
      'S05 拟改单元'
    );
    assert.equal(await receiver.page.locator('#workspace-status').innerText(), '回到 S05 的拟改单元');
    assert.deepEqual(pageErrors, []);
    console.log('Chromium', runtime.browser.version(), 'AX 节点', nodes.length,
      '切组', (await samples.first().innerText()).replace(/\s+/g, ' '));
  } finally {
    await runtime.close();
  }
});

test('Chromium 条目被筛掉或字段隐藏时落到同组替代位置并告知', async () => {
  const runtime = await startChromium();
  try {
    const {page} = await openProof(runtime.browser, runtime.url);
    const pageErrors = [];
    page.on('pageerror', err => pageErrors.push(err.message));
    // 先在 S02 的拟改单元留下焦点记忆。
    await page.getByLabel('S02 拟改单元', {exact: true}).click();
    assert.equal(await page.evaluate(() => document.activeElement.dataset.editorField), 'unit');
    // 只看疑点后 S02 被筛除；从流速的编辑控件键盘返回盐度，应回退到同组最近的 S05。
    await page.getByLabel('视图状态').selectOption('question');
    await page.getByRole('button', {name: '流速', exact: true}).click();
    await page.getByLabel('T05 拟改单元', {exact: true}).click();
    await page.getByLabel('T05 拟改单元', {exact: true}).press('Alt+ArrowUp');
    await page.getByRole('heading', {name: '盐度校样'}).waitFor();
    await page.getByText(/原条目 S02 已被当前视图筛除/).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.dataset.entryId), 'S05');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.editorField), 'unit');
    // 恢复全部条目后只看主审字段，拟改单元被隐藏，应改聚焦同条目的拟改值。
    await page.getByLabel('视图状态').selectOption('all');
    await page.getByLabel('校核字段').selectOption('primary');
    await page.getByRole('button', {name: '流速', exact: true}).click();
    await page.getByRole('textbox', {name: 'T05 拟改值'}).click();
    await page.getByRole('textbox', {name: 'T05 拟改值'}).press('Alt+ArrowUp');
    await page.getByRole('heading', {name: '盐度校样'}).waitFor();
    await page.getByText(/原字段 拟改单元 在当前校核字段下隐藏/).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.dataset.entryId), 'S05');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.editorField), 'value');
    assert.deepEqual(pageErrors, []);
  } finally {
    await runtime.close();
  }
});
