import { promises as fs } from 'node:fs';
import path from 'node:path';
import { ROOT, href, loadTree, pagesIn } from './content.js';

// Only the pre-migration filenames had public flat URLs.
const legacy = {
  blog: ['bt-installer', 'fonedogdatarecovery', 'minecraft-hypixel'],
  docs: [
    'urp-tools', 'getting-started', 'scores', 'timetable', 'course-drop', 'course-selection',
    'evaluation', 'configuration', 'faq', 'dy-video-parser', 'dy-cookie', 'dy-development',
    'dy-download', 'dy-faq',
  ],
};

for (const [site, names] of Object.entries(legacy)) {
  const nodes = pagesIn(await loadTree(path.join(ROOT, 'content', site)));
  const output = path.join(ROOT, site);
  for (const name of names) {
    const matches = nodes.filter((node) => node.page.file === name + '.md');
    if (!matches.length) continue;
    if (matches.length > 1) throw new Error('旧地址存在多个目标：' + name);
    const target = './' + href('', matches[0]);
    await fs.access(path.join(output, matches[0].slug, matches[0].page.html));
    await fs.writeFile(path.join(output, name + '.html'), [
      '<!doctype html>',
      '<meta charset="utf-8">',
      '<link rel="canonical" href="' + target + '">',
      '<script>location.replace("' + target + '" + location.search + location.hash)</script>',
      '<meta http-equiv="refresh" content="0;url=' + target + '">',
      '<a href="' + target + '">前往新地址</a>',
    ].join('\n'));
  }
}
