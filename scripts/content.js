import { promises as fs } from 'node:fs';
import path from 'node:path';
import matter from 'gray-matter';
import { marked } from 'marked';

export const ROOT = path.resolve(import.meta.dirname, '..');

export function href(from, target) {
  const relative = path.posix.relative(from, target?.slug || '');
  const directory = relative ? relative + '/' : '';
  return target ? directory + encodeURIComponent(target.page.html) : directory || './';
}

function documentInfo(raw, file) {
  const { data, content } = matter(raw.replaceAll('\r\n', '\n'));
  const tokens = marked.lexer(content);
  const first = tokens.find((token) => token.type !== 'space');
  const heading = first?.type === 'heading' && first.depth === 1 ? first : null;
  const title = data.title || heading?.text;
  if (!title) throw new Error(file + '：缺少 title 或一级标题');
  const description = data.description || tokens.find((token) => token.type === 'paragraph')?.text || '';
  return {
    data, title: String(title), description, lede: data.lede || description,
    content: heading ? content.trimStart().slice(heading.raw.length) : content,
    date: data.date instanceof Date ? data.date.toISOString().slice(0, 10) : String(data.date || ''),
  };
}

function sortChildren(children, meta, directory) {
  const order = meta.order ?? [];
  if (!Array.isArray(order) || order.some((name) => typeof name !== 'string') ||
      new Set(order).size !== order.length) {
    throw new Error(directory + '/_meta.json：order 必须是无重复项的目录名数组');
  }
  const ranks = new Map(order.map((name, index) => [name, index]));
  const rank = (node) => ranks.get(node.name) ?? order.length;
  children.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

// A directory with no Markdown anywhere below it is a resource folder.
export async function loadTree(directory, slug = '') {
  const files = await fs.readdir(directory, { withFileTypes: true });
  const children = [];
  const resources = [];
  let page;
  let meta = {};
  for (const entry of files) {
    const name = entry.name;
    if (name.startsWith('.')) continue;
    const file = path.join(directory, name);
    if (entry.isDirectory()) {
      const child = await loadTree(file, path.posix.join(slug, name));
      if (child) children.push(child);
      else resources.push(name);
    } else if (entry.isFile()) {
      if (name === '_meta.json') {
        meta = JSON.parse(await fs.readFile(file, 'utf8'));
      } else if (name.endsWith('.md')) {
        if (page) throw new Error(directory + '：一个目录只能包含一篇 Markdown');
        page = { ...documentInfo(await fs.readFile(file, 'utf8'), file), file: name, html: name.slice(0, -3) + '.html' };
      } else {
        resources.push(name);
      }
    }
  }
  if (slug && !page && !children.length) return null;
  const name = path.basename(directory);
  if (slug && (!/^[a-z0-9][a-z0-9-]*$/.test(name) || slug === 'assets')) {
    throw new Error('无效或保留的路径：' + slug);
  }
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) {
    throw new Error(directory + '/_meta.json：需要一个对象');
  }
  sortChildren(children, meta, directory);
  const visible = children.filter((child) => child.page?.data.draft !== true &&
    (child.page || child.children.length));
  if (visible.filter((child) => child.meta.includeParent).length > 1) {
    throw new Error(directory + '：只有一个子分组可以包含父页');
  }
  return {
    directory, slug, name, children: visible, resources, meta, page,
    label: meta.title || page?.title || name,
  };
}

export function pagesIn(node) {
  return [...(node.page ? [node] : []), ...node.children.flatMap(pagesIn)];
}

export async function writePage(output, node, html) {
  const directory = path.join(output, node.slug);
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(directory, node.page.html), html);
  const files = [path.posix.join(node.slug, node.page.html)];
  for (const name of node.resources) {
    if (name.toLowerCase() === node.page.html.toLowerCase() || (!node.slug && name === 'assets')) {
      throw new Error('资源路径与页面冲突：' + name);
    }
    await fs.cp(path.join(node.directory, name), path.join(directory, name), {
      recursive: true,
      filter: async (file) => {
        const base = path.basename(file);
        if (base.startsWith('.') || base === '_meta.json') return false;
        const stat = await fs.lstat(file);
        if (stat.isDirectory()) return true;
        if (!stat.isFile()) return false;
        const relative = path.relative(node.directory, file).split(path.sep).join('/');
        files.push(path.posix.join(node.slug, relative));
        return true;
      },
    });
  }
  return files;
}
