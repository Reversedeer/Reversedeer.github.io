import { promises as fs } from 'node:fs';
import path from 'node:path';
import { marked } from 'marked';
import { ROOT, href, loadTree, pagesIn, writePage } from './content.js';

const TEMPLATE_PATH = path.join(ROOT, 'templates', 'docs.html');
const INDEX_TEMPLATE_PATH = path.join(ROOT, 'templates', 'docs-index.html');
const SITE_URL = 'https://docs.reversedeer.com';

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ESCAPES[ch]);
}

function stripTags(html) {
  return html.replace(/<[^>]*>/g, '');
}

function decodeEntities(text) {
  return text
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function plainText(markdown) {
  return decodeEntities(stripTags(marked.parseInline(markdown))).trim();
}

function slugify(text) {
  return plainText(text)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-');
}

function splitSections(markdown) {
  const lines = markdown.split('\n');
  const sections = [];
  const preamble = [];
  let current = null;
  let inFence = false;

  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;

    if (!inFence) {
      const heading = line.match(/^##\s+(.+?)(?:\s+\{#([A-Za-z][\w-]*)\})?\s*$/);
      if (heading) {
        current = { title: heading[1].trim(), id: heading[2] || null, lines: [] };
        sections.push(current);
        continue;
      }
    }

    if (current) current.lines.push(line);
    else if (line.trim()) preamble.push(line);
  }

  return { sections, preamble };
}

function prepareH3(lines) {
  const headings = [];
  let inFence = false;
  const prepared = lines.map((line) => {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      return line;
    }
    if (inFence) return line;

    const heading = line.match(/^###\s+(.+?)(?:\s+\{#([A-Za-z][\w-]*)\})?\s*$/);
    if (!heading) return line;

    const id = heading[2] || slugify(heading[1]) || 'section-' + (headings.length + 1);
    headings.push({ title: plainText(heading[1]), id });
    return '### ' + heading[1];
  });

  return { md: prepared.join('\n'), headings };
}

function renderSection(section, seenIds) {
  const prepared = prepareH3(section.lines);
  let html = marked.parse(prepared.md, { gfm: true });

  let id = section.id || slugify(section.title) || 'section';
  if (seenIds.has(id)) {
    let index = 2;
    while (seenIds.has(id + '-' + index)) index += 1;
    id = id + '-' + index;
  }
  seenIds.add(id);

  prepared.headings.forEach((heading) => {
    if (seenIds.has(heading.id)) throw new Error('文档锚点重复：' + heading.id);
    seenIds.add(heading.id);
  });

  let h3Index = 0;
  html = html.replace(/^<h3(?:\s[^>]*)?>(.*?)<\/h3>$/gm, (match, inner) => {
    const heading = prepared.headings[h3Index];
    h3Index += 1;
    if (!heading) return match;
    return '<h3 id="' + escapeHtml(heading.id) + '">' + inner + '</h3>';
  });

  html = html.replace(/<pre>/g, '<pre class="docs-code">');
  html = html.replace(/<ul>/g, '<ul class="docs-list">');
  html = html.replace(/<ol>/g, '<ol class="docs-steps">');
  html = html.replace(
    /<table>([\s\S]*?)<\/table>/g,
    '<div class="docs-table-wrap"><table class="docs-table">$1</table></div>',
  );

  const titleHtml = marked.parseInline(section.title).trim();
  const label = escapeHtml(plainText(section.title));
  const attr = escapeHtml(id);

  const heading =
    '<h2 class="docs-section__title" id="' +
    attr +
    '">' +
    titleHtml +
    '<a class="docs-anchor" href="#' +
    attr +
    '" aria-label="本节锚点：' +
    label +
    '">#</a></h2>';

  const wrapper =
    '<section class="docs-section reveal" aria-labelledby="' +
    attr +
    '">\n' +
    '            ' +
    heading +
    '\n' +
    html.trim() +
    '\n' +
    '          </section>';

  return { id, title: plainText(section.title), headings: prepared.headings, html: wrapper };
}

function renderNav(project, current) {
  function link(node, label = node.page.title) {
    const active = node === current;
    return '<a class="docs-toc__link' + (active ? ' is-current' : '') +
      '" href="' + href(current.slug, node) + '"' +
      (active ? ' aria-current="page"' : '') + '>' + escapeHtml(label) + '</a>';
  }

  function item(node, parent) {
    if (!node.children.length && !node.meta.includeParent) return link(node);
    const entries = [];
    if (node.meta.includeParent && parent.page) entries.push(link(parent));
    entries.push(...items(node));
    const open = node.meta.collapsed === false || node === current ||
      current.slug.startsWith(node.slug + '/') || (node.meta.includeParent && parent === current);
    return '<details class="docs-toc__group"' + (open ? ' open' : '') + '>\n' +
      '  <summary class="docs-toc__group-title">' + escapeHtml(node.label) + '</summary>\n' +
      '  <ul class="docs-toc__list">\n' +
      entries.map((html) => '    <li>' + html + '</li>').join('\n') +
      '\n  </ul>\n</details>';
  }

  function items(node) {
    const { children } = node;
    const entries = children.map((child) => item(child, node));
    if (node.page && !children.some((child) => child.meta.includeParent)) {
      entries.unshift(link(node, node === project ? node.page.title : '概览'));
    }
    return entries;
  }

  return '<p class="docs-toc__project">' + escapeHtml(project.label) + '</p>\n' +
    items(project).join('\n');
}

function breadcrumb(ancestors, current) {
  return ancestors.map((node) => {
    const label = escapeHtml(node.label);
    const entry = node.page
      ? '<a class="docs-breadcrumb__link" href="' + href(current.slug, node) + '">' + label + '</a>'
      : '<span>' + label + '</span>';
    return '<span class="docs-breadcrumb__sep" aria-hidden="true"></span>' + entry;
  }).join('');
}

function renderPageToc(sections) {
  const items = sections
    .map((section) => {
      const subItems = section.headings
        .map(
          (heading) =>
            '              <li><a class="docs-page-toc__link" href="#' +
            escapeHtml(heading.id) +
            '">' +
            escapeHtml(heading.title) +
            '</a></li>',
        )
        .join('\n');

      const subList = subItems
        ? '\n            <ul class="docs-page-toc__sublist">\n' + subItems + '\n            </ul>'
        : '';

      return (
        '          <li><a class="docs-page-toc__link" href="#' +
        escapeHtml(section.id) +
        '">' +
        escapeHtml(section.title) +
        '</a>' +
        subList +
        '</li>'
      );
    })
    .join('\n');

  return '          <ul class="docs-page-toc__list">\n' + items + '\n          </ul>';
}

function renderPagination(slug, previous, next) {
  const items = [
    { node: previous, direction: 'previous', label: '上一页', rel: 'prev', arrow: '«' },
    { node: next, direction: 'next', label: '下一页', rel: 'next', arrow: '»' },
  ]
    .filter((item) => item.node)
    .map(({ node, direction, label, rel, arrow }) => {
      const title = escapeHtml(node.page.title);
      const glyph = '<span class="docs-pagination__arrow" aria-hidden="true">' + arrow + '</span>';
      const text = '<span class="docs-pagination__text">' + title + '</span>';
      return (
        '<a class="docs-pagination__link docs-pagination__link--' +
        direction +
        '"' +
        ' href="' +
        href(slug, node) +
        '" rel="' +
        rel +
        '"' +
        ' aria-label="' +
        label +
        '：' +
        title +
        '">' +
        '<span class="docs-pagination__label">' +
        label +
        '</span>' +
        '<span class="docs-pagination__title">' +
        (direction === 'previous' ? glyph + text : text + glyph) +
        '</span></a>'
      );
    });
  if (!items.length) return '';
  return (
    '<nav class="docs-pagination reveal" aria-label="文档翻页">\n' + items.join('\n') + '\n</nav>'
  );
}

function fillTemplate(template, values) {
  let html = template;
  for (const [key, value] of Object.entries(values)) {
    html = html.replaceAll('{{' + key + '}}', () => value);
  }
  return html;
}

function renderProjectList(projects) {
  const years = new Map();
  for (const node of [...projects].sort((a, b) => b.page.date.localeCompare(a.page.date))) {
    const page = { ...node.page, url: href('', node) };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(page.date)) {
      throw new Error(node.slug + '：项目首页需要 YYYY-MM-DD 格式的 date');
    }
    const year = page.date.slice(0, 4);
    if (!years.has(year)) years.set(year, []);
    years.get(year).push(page);
  }
  return [...years]
    .map(([year, entries]) => {
      const rows = entries
        .map(
          (page, index) =>
            '              <li class="post-row reveal" style="--i: ' +
            (index % 3) +
            '">\n' +
            '                <a class="post-row__link" href="' +
            page.url +
            '">\n' +
            '                  <time class="post-row__date" datetime="' +
            page.date +
            '">' +
            page.date +
            '</time>\n' +
            '                  <span class="post-row__title">' +
            escapeHtml(page.title) +
            '</span>\n' +
            '                </a>\n' +
            '              </li>',
        )
        .join('\n');

      return (
        '          <section class="blog-group" aria-labelledby="year-' +
        year +
        '">\n' +
        '            <div class="section__head reveal">\n' +
        '              <h2 class="blog-year fx-drift" id="year-' +
        year +
        '">' +
        year +
        '</h2>\n' +
        '            </div>\n' +
        '            <ul class="post-list">\n' +
        rows +
        '\n' +
        '            </ul>\n' +
        '          </section>'
      );
    })
    .join('\n\n');
}

function renderPage(page) {
  const { sections, preamble } = splitSections(page.content);
  const seenIds = new Set();
  const rendered = sections.map((section) => renderSection(section, seenIds));
  const preambleHtml = preamble.length ? marked.parse(preamble.join('\n'), { gfm: true }) : '';
  const contentHtml = [preambleHtml, ...rendered.map((section) => section.html)]
    .filter((part) => part.trim())
    .join('\n\n');

  return { rendered, contentHtml };
}

export async function buildDocs(output, source = path.join(ROOT, 'content', 'docs')) {
  const files = [];
  const [template, indexTemplate] = await Promise.all([
    fs.readFile(TEMPLATE_PATH, 'utf8'),
    fs.readFile(INDEX_TEMPLATE_PATH, 'utf8'),
  ]);
  const tree = await loadTree(source);
  if (!tree.page) throw new Error('content/docs 缺少文档中心首页');
  const projects = tree.children;
  for (const project of projects) {
    if (!project.page) throw new Error(project.slug + '：缺少项目首页');
  }
  const projectList = renderProjectList(projects);

  async function render(node, ancestors, order) {
    if (node.page) await generate(node, ancestors, order);
    for (const child of node.children) {
      await render(child, [...ancestors, node], order);
    }
  }

  async function generate(node, ancestors, order) {
    const { slug, page } = node;
    const isIndex = node === tree;
    const index = order.indexOf(node);
    const { rendered, contentHtml } = isIndex
      ? { rendered: [], contentHtml: '' }
      : renderPage(page);
    const canonical = SITE_URL + '/' + (isIndex ? '' : href('', node));

    const html = fillTemplate(isIndex ? indexTemplate : template, {
      root: href(slug),
      title: escapeHtml(page.title),
      description: escapeHtml(page.description),
      lede: escapeHtml(page.lede),
      bodyClassAttr: isIndex ? ' class="blog-index"' : '',
      projectList,
      projectBreadcrumb: breadcrumb(ancestors, node),
      nav: isIndex ? '' : renderNav(ancestors[0] || node, node),
      pageToc: renderPageToc(rendered),
      pagination: renderPagination(slug, order[index - 1], order[index + 1]),
      content: contentHtml,
      canonical,
    });

    if (/\{\{[a-zA-Z]+\}\}/.test(html)) {
      throw new Error('模板占位符没有全部替换：' + slug);
    }

    files.push(...await writePage(output, node, html));
  }

  await generate(tree, [], []);
  for (const project of projects) {
    const order = pagesIn(project);
    await render(project, [], order);
  }
  return files;
}
