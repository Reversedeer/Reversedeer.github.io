import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildDocs } from './build-docs.js';
import { loadTree, pagesIn } from './content.js';

test('discover bundles, order siblings and skip groups in pagination', async (t) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'web-content-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const source = path.join(temp, 'source');
  const output = path.join(temp, 'output');
  async function add(name, value) {
    const file = path.join(source, name);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, value);
  }

  await add('index.md', '# 文档');
  await add('app/app.md', '---\ntitle: App\ndate: 2026-01-01\n---');
  await add('app/group/_meta.json', '{"title":"分组","order":["z"]}');
  await add('app/group/z/original.md', '# 父页\r\n\r\n父页面');
  await add('app/group/z/sub/child.md', '# 子页\n\n![示例](images/test.png)');
  await add('app/group/z/sub/images/test.png', 'sample');
  await add('app/group/a/new.md', '# 自动发现');
  await add('app/group/draft/draft.md', '---\ndraft: true\n---\n# 草稿');
  await add('app/group/draft/private.txt', 'private');

  const tree = await loadTree(source);
  assert.deepEqual(pagesIn(tree).map((node) => node.slug), [
    '', 'app', 'app/group/z', 'app/group/z/sub', 'app/group/a',
  ]);
  await buildDocs(output, source);
  const read = (name) => fs.readFile(path.join(output, name), 'utf8');
  const html = await read('app/group/z/sub/child.html');
  assert.match(html, /<span>分组<\/span>/);
  assert.match(html, /href="\.\.\/original\.html" rel="prev"/);
  assert.match(html, /href="\.\.\/\.\.\/a\/new\.html" rel="next"/);
  assert.match(html, /<a class="docs-breadcrumb__link" href="\.\.\/original\.html">父页<\/a>/);
  assert.equal(await read('app/group/z/sub/images/test.png'), 'sample');
  for (const file of ['index.html', '_meta.json', 'draft/private.txt', 'z/original.md', 'z/index.html', 'z/sub/index.html']) {
    await assert.rejects(read('app/group/' + file), { code: 'ENOENT' });
  }
  await add('app/group/a/duplicate.md', '# 重复');
  await assert.rejects(loadTree(source), /一个目录只能包含一篇/);
});
