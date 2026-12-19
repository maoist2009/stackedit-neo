import { DocItem, FolderItem, TOCHeading } from '../types';

export function parseMarkdownHeadings(markdownText: string): TOCHeading[] {
  const lines = markdownText.split('\n');
  const results: TOCHeading[] = [];
  let inCodeBlock = false;

  lines.forEach((line, lineIndex) => {
    if (/^\s{0,3}(`{3,}|~{3,})/.test(line)) {
      inCodeBlock = !inCodeBlock;
      return;
    }
    if (inCodeBlock) return;
    const match = line.match(/^(#{1,6})\s+(.+)$/);
    if (match) {
      const level = match[1].length;
      const text = match[2].trim().replace(/[*_~`]/g, '');
      const id = `heading-${lineIndex}-${text.toLowerCase().replace(/\s+/g, '-')}`;
      results.push({
        id,
        text,
        level,
        line: lineIndex,
      });
    }
  });

  return results;
}

function toAnchorSlug(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\w\u4e00-\u9fa5\s-]/g, '')
    .replace(/\s+/g, '-');
}

export function generateMasterTocMarkdown(params: {
  scopeTitle: string;
  docs: DocItem[];
  folders?: FolderItem[];
  maxHeadingLevel?: number;
}): string {
  const { scopeTitle, docs, maxHeadingLevel = 4 } = params;
  const now = new Date().toLocaleString('zh-CN', { hour12: false });

  const lines: string[] = [
    `# 📚 笔记本总目录：${scopeTitle}`,
    '',
    `> 共收录 **${docs.length}** 篇笔记 · 生成时间：${now}`,
    '',
    '---',
    '',
  ];

  if (docs.length === 0) {
    lines.push('_该目录下暂无文档_');
    return lines.join('\n');
  }

  docs.forEach((doc, idx) => {
    const fileSlug = `${doc.title.replace(/[\\/:*?"<>|]/g, '-').trim()}.md`;
    lines.push(`## ${idx + 1}. ${doc.title}  \`${fileSlug}\``);
    lines.push('');

    const headings = parseMarkdownHeadings(doc.content).filter(
      (h) => h.level <= maxHeadingLevel
    );

    if (headings.length === 0) {
      lines.push('- _（文内暂无子标题）_');
    } else {
      const minLevel = Math.min(...headings.map((h) => h.level));
      headings.forEach((h) => {
        const indent = '  '.repeat(Math.max(0, h.level - minLevel));
        const anchor = toAnchorSlug(h.text);
        lines.push(`${indent}- [${h.text}](./${encodeURIComponent(fileSlug)}#${anchor})`);
      });
    }
    lines.push('');
  });

  return lines.join('\n');
}
