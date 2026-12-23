import { promises as fs } from 'node:fs';
import path from 'node:path';
import { ROOT } from './content.js';
import { buildBlog } from './build-blog.js';
import { buildDocs } from './build-docs.js';

const builders = { blog: buildBlog, docs: buildDocs };
const target = process.argv[2];
if (target && !Object.hasOwn(builders, target)) throw new Error('未知站点：' + target);

// Only remove stale outputs recorded by the previous successful build.
for (const site of target ? [target] : Object.keys(builders)) {
  const destination = path.join(ROOT, site);
  const previous = path.join(destination, '.generated');
  const old = await fs.readFile(previous, 'utf8').catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    return '';
  });
  const files = new Set(await builders[site](destination));
  for (const file of old.split(/\r?\n/).filter(Boolean)) {
    if (files.has(file)) continue;
    if (file.includes('\\') || file.split('/').some((part) => !part || part.startsWith('.'))) {
      throw new Error('无效的生成路径：' + file);
    }
    const absolute = path.resolve(destination, file);
    if (!absolute.startsWith(destination + path.sep) || absolute.startsWith(path.join(destination, 'assets') + path.sep)) {
      throw new Error('无效的生成路径：' + file);
    }
    await fs.rm(absolute, { force: true });
  }
  await fs.writeFile(previous, [...files].sort().join('\n') + '\n');
}
