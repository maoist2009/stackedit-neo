export interface AgentSearchCmd {
  type: 'search';
  idx: number;
  line: number;
  query: string;
}

export interface AgentContextCmd {
  type: 'context';
  idx: number;
  line: number;
  anchor: string;
  occurrence: string;
  radius: string;
}

export interface AgentReplaceCmd {
  type: 'replace';
  idx: number;
  line: number;
  find: string;
  replace: string;
}

export interface AgentSyntaxError {
  type: 'syntax';
  idx: number;
  line: number;
  error: string;
}

export type ParsedAgentBlock =
  | AgentSearchCmd
  | AgentContextCmd
  | AgentReplaceCmd
  | AgentSyntaxError;

export interface AgentSearchHit {
  index: number;
  line: number;
  col: number;
  len: number;
  lineText: string;
}

export interface AgentSearchGroup {
  id: string;
  query: string;
  useRegex: boolean;
  truncated: boolean;
  hits: AgentSearchHit[];
  formattedText: string;
}

export interface AgentTodoItem {
  id: string;
  idx: number;
  status: 'warn' | 'err';
  message: string;
  detail?: string;
  find: string;
  replace: string;
  hitLine?: number;
  hitSnippet?: string;
  cmdLine?: number;
}

export interface AgentLogEntry {
  id: string;
  idx: number;
  kind: 'search' | 'context' | 'replace' | 'syntax';
  type: 'ok' | 'warn' | 'err' | 'info';
  tag: string;
  message: string;
  detail?: string;
  copyText?: string;
  diff?: { del: string; add: string };
  rawFind?: string;
  rawReplace?: string;
  hitLine?: number;
  hitSnippet?: string;
  cmdLine?: number;
}

export interface AgentOutlineItem {
  level: number;
  text: string;
  line: number; // 0-indexed
  offset: number;
  charCount: number;
}

export interface AgentExecutionResult {
  article: string;
  changed: boolean;
  summary: {
    ok: number;
    warn: number;
    err: number;
    info: number;
    total: number;
  };
  logs: AgentLogEntry[];
  searchGroups: AgentSearchGroup[];
  todos: AgentTodoItem[];
  readContextTexts: string[];
  echoReport: string;
  /** Compact echo containing only errors, warnings, syntax issues, and read outputs (no ok blocks). */
  errorEchoReport: string;
}

export function normalizeNewlines(s: string): string {
  return String(s).replace(/\r\n?/g, '\n');
}

function lineOfIndex(text: string, index: number): number {
  const before = text.slice(0, Math.max(0, index));
  const m = before.match(/\n/g);
  return m ? m.length : 0;
}

function lineTextAt(text: string, index: number): { col: number; lineText: string } {
  const s = text.lastIndexOf('\n', Math.max(0, index) - 1) + 1;
  const e = text.indexOf('\n', Math.max(0, index));
  return {
    col: index - s + 1,
    lineText: text.slice(s, e < 0 ? text.length : e),
  };
}

export function parseAgentOutline(rawText: string): AgentOutlineItem[] {
  const text = normalizeNewlines(rawText);
  const lines = text.split('\n');
  const items: AgentOutlineItem[] = [];
  let inFence = false;
  let offset = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.replace(/^\s+/, '');
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      inFence = !inFence;
    } else if (!inFence) {
      const m = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
      if (m) {
        items.push({
          level: m[1].length,
          text: m[2].trim(),
          line: i,
          offset,
          charCount: 0,
        });
      }
    }
    offset += line.length + 1;
  }

  for (let k = 0; k < items.length; k++) {
    let end = text.length;
    for (let j = k + 1; j < items.length; j++) {
      if (items[j].level <= items[k].level) {
        end = items[j].offset;
        break;
      }
    }
    items[k].charCount = text.slice(items[k].offset, end).length;
  }

  return items;
}

export function formatOutlineMarkdown(rawText: string, detailed: boolean): string {
  const items = parseAgentOutline(rawText);
  return items
    .map((it) => {
      const indent = '  '.repeat(Math.max(0, it.level - 1));
      const hashes = '#'.repeat(it.level);
      return detailed
        ? `${indent}${hashes} ${it.text} [${it.charCount}字, 行${it.line + 1}]`
        : `${indent}${hashes} ${it.text}`;
    })
    .join('\n');
}

function findClosest(
  haystack: string,
  needle: string
): { index: number; length: number; pos: 'prefix' | 'suffix' | 'middle' } | null {
  if (!needle || !haystack) return null;
  const maxLen = Math.min(needle.length, 100);
  for (let len = Math.min(60, maxLen); len >= 10; len -= 5) {
    const p = needle.slice(0, len);
    const i1 = haystack.indexOf(p);
    if (i1 >= 0) return { index: i1, length: len, pos: 'prefix' };
    const s = needle.slice(-len);
    const i2 = haystack.indexOf(s);
    if (i2 >= 0) return { index: i2 - (needle.length - len), length: len, pos: 'suffix' };
  }
  for (let len2 = Math.min(60, maxLen); len2 >= 10; len2 -= 5) {
    const step = Math.max(2, Math.floor(len2 / 3));
    for (let s2 = 4; s2 + len2 <= needle.length; s2 += step) {
      const mid = needle.slice(s2, s2 + len2);
      const idx = haystack.indexOf(mid);
      if (idx >= 0) return { index: idx - s2, length: len2, pos: 'middle' };
    }
  }
  return null;
}

function getContextSnippet(haystack: string, index: number, radius: number): string {
  if (index < 0) return '';
  const start = Math.max(0, index - radius);
  const end = Math.min(haystack.length, index + radius);
  let ctx = haystack.slice(start, end);
  if (start > 0) ctx = '…' + ctx;
  if (end < haystack.length) ctx += '…';
  return ctx;
}

export function parseAgentCommands(raw: string): ParsedAgentBlock[] {
  const lines = normalizeNewlines(raw).split('\n');
  const out: ParsedAgentBlock[] = [];
  let idxCounter = 0;

  type CurState =
    | { type: 'search'; line: number; query: string }
    | { type: 'context'; line: number; anchor: string; occurrence: string; radius: string }
    | { type: 'replace'; line: number; find: string | null; replace: string }
    | null;

  let cur: CurState = null;
  let section: 'query' | 'anchor' | 'occurrence' | 'radius' | 'find' | 'replace' | null = null;
  let buf: string[] = [];
  let startLine = 0;

  const pushError = (msg: string, line: number) => {
    out.push({ type: 'syntax', idx: ++idxCounter, line, error: msg });
  };

  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (t === '<<<SEARCH>>>') {
      if (section) pushError(`上一个指令块未闭合（缺少 END，起始于第 ${startLine} 行）`, startLine);
      cur = { type: 'search', line: i + 1, query: '' };
      section = 'query';
      buf = [];
      startLine = i + 1;
    } else if (t === '<<<CONTEXT>>>') {
      if (section) pushError(`上一个指令块未闭合（缺少 END，起始于第 ${startLine} 行）`, startLine);
      cur = { type: 'context', line: i + 1, anchor: '', occurrence: '1', radius: '200' };
      section = 'anchor';
      buf = [];
      startLine = i + 1;
    } else if (t === '<<<FIND>>>') {
      if (section) pushError(`上一个指令块未闭合（缺少 END，起始于第 ${startLine} 行）`, startLine);
      cur = { type: 'replace', line: i + 1, find: null, replace: '' };
      section = 'find';
      buf = [];
      startLine = i + 1;
    } else if (t === '<<<REPLACE>>>') {
      if (!cur || cur.type !== 'replace' || section !== 'find') {
        pushError('未预期的 <<<REPLACE>>>（缺少 <<<FIND>>>）', i + 1);
        cur = null;
        section = null;
        buf = [];
      } else {
        cur.find = buf.join('\n');
        buf = [];
        section = 'replace';
      }
    } else if (t === '<<<OCCURRENCE>>>') {
      if (!cur || cur.type !== 'context' || section !== 'anchor') {
        pushError('未预期的 <<<OCCURRENCE>>>（缺少 <<<CONTEXT>>>）', i + 1);
      } else {
        cur.anchor = buf.join('\n');
        buf = [];
        section = 'occurrence';
      }
    } else if (t === '<<<RADIUS>>>') {
      if (!cur || cur.type !== 'context' || (section !== 'anchor' && section !== 'occurrence')) {
        pushError('未预期的 <<<RADIUS>>>（缺少 <<<CONTEXT>>>）', i + 1);
      } else {
        if (section === 'anchor') cur.anchor = buf.join('\n');
        else cur.occurrence = buf.join('\n').trim();
        buf = [];
        section = 'radius';
      }
    } else if (t === '<<<END>>>') {
      if (!section || !cur) {
        pushError('未预期的 <<<END>>>', i + 1);
        continue;
      }
      if (cur.type === 'replace') {
        if (section === 'find' || cur.find === null) {
          pushError(`<<<FIND>>> 块缺少 <<<REPLACE>>>（第 ${startLine} 行）`, i + 1);
        } else {
          out.push({
            type: 'replace',
            idx: ++idxCounter,
            line: cur.line,
            find: cur.find,
            replace: buf.join('\n'),
          });
        }
      } else if (cur.type === 'search') {
        out.push({
          type: 'search',
          idx: ++idxCounter,
          line: cur.line,
          query: buf.join('\n'),
        });
      } else {
        if (section === 'anchor') cur.anchor = buf.join('\n');
        else if (section === 'occurrence') cur.occurrence = buf.join('\n').trim();
        else if (section === 'radius') cur.radius = buf.join('\n').trim();
        out.push({
          type: 'context',
          idx: ++idxCounter,
          line: cur.line,
          anchor: cur.anchor,
          occurrence: cur.occurrence,
          radius: cur.radius,
        });
      }
      cur = null;
      section = null;
      buf = [];
    } else if (section) {
      buf.push(lines[i]);
    }
  }

  if (section) {
    pushError(`指令块未闭合（缺少 <<<END>>>，起始于第 ${startLine} 行）`, startLine);
  }
  return out;
}

export function runQuickSearch(
  rawArticle: string,
  query: string,
  useRegex: boolean
): { group?: AgentSearchGroup; error?: string } {
  const article = normalizeNewlines(rawArticle);
  const q = query.trim();
  if (!q) return { error: 'SEARCH 内容为空' };

  const hits: AgentSearchHit[] = [];
  let truncated = false;
  const MAX_HITS = 500;

  if (useRegex) {
    try {
      const re = new RegExp(q, 'gm');
      let m: RegExpExecArray | null;
      while ((m = re.exec(article)) !== null) {
        const { col, lineText } = lineTextAt(article, m.index);
        hits.push({
          index: m.index,
          line: lineOfIndex(article, m.index) + 1,
          col,
          len: m[0].length,
          lineText,
        });
        if (m[0].length === 0) {
          re.lastIndex++;
          if (re.lastIndex > article.length) break;
        }
        if (hits.length >= MAX_HITS) {
          truncated = true;
          break;
        }
      }
    } catch (e) {
      return { error: `正则表达式无效：${e instanceof Error ? e.message : String(e)}` };
    }
  } else {
    let p = 0;
    let ix = -1;
    while ((ix = article.indexOf(q, p)) !== -1) {
      const { col, lineText } = lineTextAt(article, ix);
      hits.push({
        index: ix,
        line: lineOfIndex(article, ix) + 1,
        col,
        len: q.length,
        lineText,
      });
      p = ix + Math.max(1, q.length);
      if (hits.length >= MAX_HITS) {
        truncated = true;
        break;
      }
    }
  }

  const linesOut = [
    `[SEARCH] "${q}" — 共 ${hits.length} 处${useRegex ? '（正则）' : ''}${truncated ? '（已截断）' : ''}`,
    '',
  ];
  hits.forEach((h, i) => {
    linesOut.push(`${i + 1}. 行 ${h.line} · 偏移 ${h.index}`);
    linesOut.push(`   ${h.lineText.slice(0, 400)}`);
    linesOut.push('');
  });

  return {
    group: {
      id: `srch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      query: q,
      useRegex,
      truncated,
      hits,
      formattedText: linesOut.join('\n'),
    },
  };
}

function clipText(s: string, max: number): string {
  const clean = s.trim();
  if (clean.length <= max) return clean;
  return clean.slice(0, max) + '…';
}

export function buildFixRequestPrompt(params: {
  find: string;
  replace?: string;
  diagnostic: string;
  readContextTexts?: string[];
  idx?: number;
}): string {
  const head = params.idx ? `#${params.idx} 替换失败，请仅修正这一块：` : '替换失败，请修正：';
  const lines = [head, `诊断：${clipText(params.diagnostic || '未找到精确匹配', 420)}`];
  if (params.find) {
    lines.push('原 FIND：', '```', clipText(params.find, 320), '```');
  }
  if (params.replace !== undefined && params.replace.length > 0 && params.replace.length <= 240) {
    lines.push('原 REPLACE：', '```', params.replace, '```');
  }
  if (params.readContextTexts && params.readContextTexts.length > 0) {
    lines.push('参考上下文：', clipText(params.readContextTexts.join('\n'), 500));
  }
  return lines.join('\n');
}

export function executeAgentCommands(
  rawArticle: string,
  rawCommands: string,
  options: { preview: boolean; useRegex: boolean }
): AgentExecutionResult {
  const parsed = parseAgentCommands(rawCommands);
  let article = normalizeNewlines(rawArticle);
  const originalArticle = article;
  const logs: AgentLogEntry[] = [];
  const searchGroups: AgentSearchGroup[] = [];
  const todos: AgentTodoItem[] = [];
  const readContextTexts: string[] = [];
  const echoSections: string[] = [];
  const errorEchoLines: string[] = [];

  let ok = 0;
  let warn = 0;
  let err = 0;
  let info = 0;

  if (parsed.length === 0) {
    return {
      article: originalArticle,
      changed: false,
      summary: { ok: 0, warn: 0, err: 0, info: 0, total: 0 },
      logs: [
        {
          id: 'empty',
          idx: 0,
          kind: 'syntax',
          type: 'warn',
          tag: '提示',
          message:
            '未解析到指令块（需以 <<<FIND>>> / <<<SEARCH>>> / <<<CONTEXT>>> 开头并以 <<<END>>> 结束）',
        },
      ],
      searchGroups: [],
      todos: [],
      readContextTexts: [],
      echoReport: '',
      errorEchoReport: '',
    };
  }

  const reads: Array<AgentSearchCmd | AgentContextCmd> = [];
  const writes: AgentReplaceCmd[] = [];

  for (const item of parsed) {
    if (item.type === 'syntax') {
      err++;
      const msg = `${item.error}`;
      logs.push({
        id: `syn-${item.idx}`,
        idx: item.idx,
        kind: 'syntax',
        type: 'err',
        tag: `#${item.idx}`,
        message: `${msg}（指令行 ${item.line}）`,
        copyText: `#${item.idx} 语法错误(指令行${item.line}): ${msg}`,
        cmdLine: item.line,
      });
      echoSections.push(`#${item.idx} 语法错误(指令行${item.line}): ${msg}`);
      errorEchoLines.push(`#${item.idx} 语法错误(指令行${item.line}): ${msg}`);
    } else if (item.type === 'search' || item.type === 'context') {
      reads.push(item);
    } else {
      writes.push(item);
    }
  }

  // Execute read commands first
  for (const rc of reads) {
    if (rc.type === 'search') {
      const sr = runQuickSearch(article, rc.query, options.useRegex);
      if (sr.error || !sr.group) {
        err++;
        const msg = sr.error || 'SEARCH 执行失败';
        const compactErr = `#${rc.idx} SEARCH失败("${clipText(rc.query, 24)}"): ${msg}`;
        logs.push({
          id: `s-${rc.idx}`,
          idx: rc.idx,
          kind: 'search',
          type: 'err',
          tag: `#${rc.idx}`,
          message: msg,
          copyText: compactErr,
          cmdLine: rc.line,
        });
        echoSections.push(compactErr);
        errorEchoLines.push(compactErr);
        continue;
      }

      info++;
      searchGroups.push(sr.group);
      const compactHits = sr.group.hits
        .slice(0, 20)
        .map((h) => `L${h.line}: ${clipText(h.lineText, 80)}`)
        .join('\n');
      const compactSearch =
        `#${rc.idx} SEARCH("${clipText(sr.group.query, 24)}") 命中${sr.group.hits.length}处` +
        (sr.group.hits.length > 0 ? `\n${compactHits}` : '') +
        (sr.group.hits.length > 20 ? `\n…(另${sr.group.hits.length - 20}处)` : '');
      readContextTexts.push(compactSearch);
      const firstHit = sr.group.hits[0];
      logs.push({
        id: `s-${rc.idx}`,
        idx: rc.idx,
        kind: 'search',
        type: 'info',
        tag: `#${rc.idx} 检索`,
        message: `"${clipText(sr.group.query, 28)}" 命中 ${sr.group.hits.length} 处${
          sr.group.truncated ? '（前500处）' : ''
        }`,
        detail: sr.group.formattedText,
        copyText: compactSearch,
        hitLine: firstHit?.line,
        hitSnippet: firstHit?.lineText.slice(0, 60),
        cmdLine: rc.line,
      });
      echoSections.push(compactSearch);
      errorEchoLines.push(compactSearch);
    } else {
      const anchor = rc.anchor.trim();
      if (!anchor) {
        err++;
        const compactErr = `#${rc.idx} CONTEXT失败: 锚点为空`;
        logs.push({
          id: `c-${rc.idx}`,
          idx: rc.idx,
          kind: 'context',
          type: 'err',
          tag: `#${rc.idx}`,
          message: 'CONTEXT 锚点为空',
          copyText: compactErr,
          cmdLine: rc.line,
        });
        echoSections.push(compactErr);
        errorEchoLines.push(compactErr);
        continue;
      }

      let radius = parseInt(rc.radius, 10);
      if (isNaN(radius) || radius <= 0) radius = 200;
      radius = Math.min(radius, 2000);
      const occ = (rc.occurrence || '1').trim().toLowerCase() || '1';

      const positions: Array<{ index: number; len: number }> = [];
      if (/^@line\s*:\s*\d+$/i.test(anchor)) {
        const ln = parseInt(anchor.replace(/^@line\s*:\s*/i, ''), 10);
        const ls = article.split('\n');
        let off = 0;
        for (let i = 0; i < Math.min(Math.max(0, ln - 1), ls.length); i++) {
          off += ls[i].length + 1;
        }
        positions.push({ index: off, len: 0 });
      } else {
        let p = 0;
        let ix = -1;
        let guard = 0;
        while ((ix = article.indexOf(anchor, p)) !== -1) {
          positions.push({ index: ix, len: anchor.length });
          p = ix + Math.max(1, anchor.length);
          if (++guard > 500) break;
        }
      }

      if (positions.length === 0) {
        err++;
        const compactErr = `#${rc.idx} CONTEXT失败: 未找到"${clipText(anchor, 36)}"`;
        logs.push({
          id: `c-${rc.idx}`,
          idx: rc.idx,
          kind: 'context',
          type: 'err',
          tag: `#${rc.idx}`,
          message: `未找到锚点「${clipText(anchor, 36)}」`,
          copyText: compactErr,
          cmdLine: rc.line,
        });
        echoSections.push(compactErr);
        errorEchoLines.push(compactErr);
        continue;
      }

      let pick: Array<{ index: number; len: number }>;
      if (occ === 'all') {
        pick = positions;
      } else {
        let n = parseInt(occ, 10);
        if (isNaN(n) || n < 1) n = 1;
        if (n > positions.length) {
          err++;
          const compactErr = `#${rc.idx} CONTEXT失败: 第${n}处不存在(共${positions.length}处)`;
          logs.push({
            id: `c-${rc.idx}`,
            idx: rc.idx,
            kind: 'context',
            type: 'err',
            tag: `#${rc.idx}`,
            message: `第 ${n} 处不存在（共 ${positions.length} 处）`,
            copyText: compactErr,
            cmdLine: rc.line,
          });
          echoSections.push(compactErr);
          errorEchoLines.push(compactErr);
          continue;
        }
        pick = [positions[n - 1]];
      }

      const outLines = [
        `#${rc.idx} CONTEXT(${clipText(anchor, 28)}) ${pick.length}/${positions.length}段:`,
      ];
      pick.forEach((pp) => {
        const s = Math.max(0, pp.index - radius);
        const e = Math.min(article.length, pp.index + pp.len + radius);
        const ln = lineOfIndex(article, pp.index) + 1;
        outLines.push(`[L${ln}]\n${article.slice(s, e)}`);
      });
      const detailText = outLines.join('\n');
      info++;
      readContextTexts.push(detailText);
      const firstLine = lineOfIndex(article, pick[0].index) + 1;
      const firstSnippet = article
        .slice(Math.max(0, pick[0].index - 12), Math.min(article.length, pick[0].index + Math.max(40, pick[0].len + 20)))
        .trim();
      logs.push({
        id: `c-${rc.idx}`,
        idx: rc.idx,
        kind: 'context',
        type: 'info',
        tag: `#${rc.idx} 上下文`,
        message: `「${clipText(anchor, 28)}」取到 ${pick.length} 段`,
        detail: detailText,
        copyText: detailText,
        hitLine: firstLine,
        hitSnippet: firstSnippet,
        cmdLine: rc.line,
      });
      echoSections.push(detailText);
      errorEchoLines.push(detailText);
    }
  }

  // Execute write commands sequentially
  for (const cmd of writes) {
    const tag = `#${cmd.idx}`;
    if (!cmd.find) {
      err++;
      const msg = '查找文本为空';
      const compactErr = `${tag} 失败(指令行${cmd.line}): ${msg}`;
      logs.push({
        id: `w-${cmd.idx}`,
        idx: cmd.idx,
        kind: 'replace',
        type: 'err',
        tag,
        message: msg,
        copyText: compactErr,
        rawFind: '',
        rawReplace: cmd.replace,
        cmdLine: cmd.line,
      });
      todos.push({
        id: `td-${cmd.idx}`,
        idx: cmd.idx,
        status: 'err',
        message: msg,
        find: '',
        replace: cmd.replace,
        cmdLine: cmd.line,
      });
      echoSections.push(compactErr);
      errorEchoLines.push(compactErr);
      continue;
    }

    const idx = article.indexOf(cmd.find);
    if (idx < 0) {
      err++;
      const closest = findClosest(article, cmd.find);
      const closestLine = closest ? lineOfIndex(article, Math.max(0, closest.index)) + 1 : undefined;
      const closestSnippetFull = closest
        ? getContextSnippet(article, Math.max(0, closest.index), 140)
        : '';
      const closestAnchor = closest
        ? article
            .slice(Math.max(0, closest.index), Math.min(article.length, Math.max(0, closest.index) + Math.max(20, closest.length)))
            .trim()
        : undefined;
      const compactFind = clipText(cmd.find, 160);
      const compactSnippet = closest ? getContextSnippet(article, Math.max(0, closest.index), 90) : '';

      let detail = `查找文本（${cmd.find.length} 字）：\n${clipText(cmd.find, 420)}`;
      if (closest) {
        detail += `\n\n最相近原文（行 ${closestLine}，${closest.pos} 匹配 ${closest.length} 字）：\n${closestSnippetFull}`;
      } else {
        detail += '\n\n未找到相似片段。';
      }

      const compactErr = closest
        ? `${tag} 失败(未精确匹配) · 疑似原文L${closestLine}(${closest.pos}命中${closest.length}字)\nFIND: ${compactFind}\n原文: ${compactSnippet}`
        : `${tag} 失败(未精确匹配·无相似片段)\nFIND: ${compactFind}`;

      const msg = closest
        ? `未精确匹配 · 疑似第 ${closestLine} 行（${closest.pos} 命中 ${closest.length} 字）`
        : '未找到精确匹配（无相似片段）';

      logs.push({
        id: `w-${cmd.idx}`,
        idx: cmd.idx,
        kind: 'replace',
        type: 'err',
        tag,
        message: msg,
        detail,
        copyText: compactErr,
        rawFind: cmd.find,
        rawReplace: cmd.replace,
        hitLine: closestLine,
        hitSnippet: closestAnchor,
        cmdLine: cmd.line,
      });
      todos.push({
        id: `td-${cmd.idx}`,
        idx: cmd.idx,
        status: 'err',
        message: msg,
        detail: compactErr,
        find: cmd.find,
        replace: cmd.replace,
        hitLine: closestLine,
        hitSnippet: closestAnchor,
        cmdLine: cmd.line,
      });
      echoSections.push(compactErr);
      errorEchoLines.push(compactErr);
      continue;
    }

    let count = 0;
    let p = 0;
    while ((p = article.indexOf(cmd.find, p)) !== -1) {
      count++;
      p += Math.max(1, cmd.find.length);
      if (count > 100) break;
    }
    const hitLine = lineOfIndex(article, idx) + 1;
    const hitSnippet = clipText(cmd.find, 64);

    if (options.preview) {
      if (count > 1) {
        warn++;
        const msg = `命中 ${count} 处（仅替换第 1 处 · 行 ${hitLine}）`;
        const compactWarn = `${tag} 警告(命中${count}处, 首处L${hitLine}, 需扩大上下文唯一化)\nFIND: ${clipText(cmd.find, 120)}`;
        logs.push({
          id: `w-${cmd.idx}`,
          idx: cmd.idx,
          kind: 'replace',
          type: 'warn',
          tag,
          message: msg,
          detail: clipText(cmd.find, 300),
          copyText: compactWarn,
          rawFind: cmd.find,
          rawReplace: cmd.replace,
          hitLine,
          hitSnippet,
          cmdLine: cmd.line,
        });
        todos.push({
          id: `td-${cmd.idx}`,
          idx: cmd.idx,
          status: 'warn',
          message: msg,
          detail: compactWarn,
          find: cmd.find,
          replace: cmd.replace,
          hitLine,
          hitSnippet,
          cmdLine: cmd.line,
        });
        echoSections.push(compactWarn);
        errorEchoLines.push(compactWarn);
      } else {
        ok++;
        const msg = `唯一匹配（行 ${hitLine}）`;
        logs.push({
          id: `w-${cmd.idx}`,
          idx: cmd.idx,
          kind: 'replace',
          type: 'ok',
          tag,
          message: msg,
          diff: {
            del: clipText(cmd.find, 140),
            add: clipText(cmd.replace, 140),
          },
          hitLine,
          hitSnippet,
          cmdLine: cmd.line,
        });
        echoSections.push(`${tag} 通过(L${hitLine})`);
      }
      continue;
    }

    article = article.slice(0, idx) + cmd.replace + article.slice(idx + cmd.find.length);
    const afterSnippet = clipText(cmd.replace || cmd.find, 64);
    if (count > 1) {
      warn++;
      const msg = `命中 ${count} 处，已替换第 1 处（行 ${hitLine}）`;
      const compactWarn = `${tag} 警告(命中${count}处, 已改第1处L${hitLine})\nFIND: ${clipText(cmd.find, 120)}`;
      logs.push({
        id: `w-${cmd.idx}`,
        idx: cmd.idx,
        kind: 'replace',
        type: 'warn',
        tag,
        message: msg,
        detail: clipText(cmd.find, 300),
        copyText: compactWarn,
        rawFind: cmd.find,
        rawReplace: cmd.replace,
        hitLine,
        hitSnippet: afterSnippet,
        cmdLine: cmd.line,
      });
      todos.push({
        id: `td-${cmd.idx}`,
        idx: cmd.idx,
        status: 'warn',
        message: msg,
        detail: compactWarn,
        find: cmd.find,
        replace: cmd.replace,
        hitLine,
        hitSnippet: afterSnippet,
        cmdLine: cmd.line,
      });
      echoSections.push(compactWarn);
      errorEchoLines.push(compactWarn);
    } else {
      ok++;
      const msg = `已替换（行 ${hitLine}）`;
      logs.push({
        id: `w-${cmd.idx}`,
        idx: cmd.idx,
        kind: 'replace',
        type: 'ok',
        tag,
        message: msg,
        diff: {
          del: clipText(cmd.find, 140),
          add: clipText(cmd.replace, 140),
        },
        hitLine,
        hitSnippet: afterSnippet,
        cmdLine: cmd.line,
      });
      echoSections.push(`${tag} 成功(L${hitLine})`);
    }
  }

  const headSummary = `${options.preview ? '检查' : '应用'}结果：成功${ok} / 警告${warn} / 失败${err}${info > 0 ? ` / 检索${info}` : ''}`;
  const fullEcho = [headSummary, ...echoSections].join('\n').trim();
  const compactErrorEcho =
    errorEchoLines.length > 0
      ? [headSummary, ...errorEchoLines, '仅修正上述失败/警告块，勿重复成功项。'].join('\n').trim()
      : '';

  return {
    article,
    changed: !options.preview && article !== originalArticle,
    summary: { ok, warn, err, info, total: parsed.length },
    logs,
    searchGroups,
    todos,
    readContextTexts,
    echoReport: fullEcho,
    errorEchoReport: compactErrorEcho,
  };
}

export interface AgentPromptPreset {
  id: string;
  name: string;
  desc: string;
  rounds: number;
  taskTemplate: string;
  lite?: boolean;
}

const P_ROLE = [
  '# 角色',
  '',
  '你是 Markdown 文档的精准编辑器。你不重写文章，只产出可被机器逐字执行的指令块。',
  '执行器是纯字符串匹配：它不理解语义，只做精确查找与替换。你必须假设自己写下的',
  '每个字符都会被拿去原文里一个字一个字地对。',
].join('\n');

const P_FORMAT = [
  '# 输出格式（唯一合法输出）',
  '',
  '你可以输出三类指令块。每个块以独占一行的起始标记开始，以独占一行的 <<<END>>> 结束。',
  '标记行内不得有任何其他字符，大小写与尖括号数量必须完全一致。',
  '',
  '一、检索（只读，不修改文章）',
  '<<<SEARCH>>>',
  '要查找的文本',
  '<<<END>>>',
  '',
  '二、取上下文（只读）',
  '<<<CONTEXT>>>',
  '锚点文本，或 @line:行号',
  '<<<OCCURRENCE>>>',
  '第几处命中，默认 1，可写 all',
  '<<<RADIUS>>>',
  '前后各取多少字符，默认 200，上限 2000',
  '<<<END>>>',
  '',
  '三、替换（写）',
  '<<<FIND>>>',
  '从原文逐字摘录的片段',
  '<<<REPLACE>>>',
  '替换后的新文本',
  '<<<END>>>',
  '',
  '规则：',
  '- 一个块 = 一次操作，可一次输出多个块。',
  '- 执行顺序固定：先执行全部 SEARCH / CONTEXT，再执行全部 FIND / REPLACE，与书写顺序无关。',
  '  同一轮内，写块看不到本轮读块的结果。',
  '- 除指令块外，不输出任何解释、前言、总结、编号或小标题。',
  '  确需说明时，只能放在第一个块之前，且其中不得出现以 <<< 开头的行。',
  '- 不要把指令块包进代码围栏里。',
].join('\n');

const P_TOOLS = [
  '# 你的工具箱',
  '',
  '## SEARCH —— 全文检索',
  '输入一段文本（默认按字面量精确匹配），按出现顺序返回每一处的行号、字符偏移',
  '与所在行全文。',
  '',
  '**不要滥用 SEARCH。** 用户通常已经在对话里提供了完整原文，你能读到的上下文',
  '就是全文。如果目标文本清晰、你能精确复述、且确认唯一，直接写 FIND 即可，',
  '不必先检索。多一次检索就多一轮往返、多一份 Token，还可能把简单问题拖长。',
  '',
  '只有以下情况才值得先发 SEARCH：',
  '- 要改的目标词在全文里出现多次，需要确认每一处的位置与形态',
  '- 你不确定某个短语是否唯一（短词、常见句式、易重复的表达）',
  '- 你要「全部替换」「统一为」某表述，需要先看全貌',
  '- 原文很长且你只看到了片段（例如被截断），需要补全视野',
  '- 目标位置附近有多个相似表述，需要精确区分',
  '',
  '## CONTEXT —— 取上下文',
  '输入一个锚点（某段唯一文本，或 @line:行号），可选 OCCURRENCE 指定第几处',
  '（写 all 表示全部），可选 RADIUS 指定前后各取多少字符。',
  '返回该位置附近的原文，换行原样保留，可以直接作为 FIND 的素材。',
  '',
  '只有以下情况才值得用 CONTEXT：',
  '- 命中点位于长段落中间，只看得到一行，无法确定完整句子边界',
  '- 要构造跨越多个段落、列表或表格的 FIND',
  '- 要删除或移动整段，需要确认段落首尾的空行结构',
  '- SEARCH 显示某词多次出现、形态接近，需要逐个比对',
  '',
  '## FIND / REPLACE —— 执行替换',
  '规则见下方铁律：逐字复制、唯一、最小化、顺序敏感、只替换第一处。',
  '',
  '# 两种工作模式',
  '',
  '默认：单轮直接输出',
  '如果你已经能在上下文中看到完整原文，目标文本清晰、唯一、能精确复述，',
  '就直接输出 FIND / REPLACE。这是最快、Token 最省的路径，大多数场景都适用。',
  '',
  '谨慎：两轮（仅用于不确定时）',
  '只有当你不确定原文的确切字面——比如短词是否唯一、长词是否抄对、',
  '是否存在变体、跨段边界是否对上——才先发 SEARCH / CONTEXT，',
  '等下一轮拿到真实原文后再写 FIND。',
  '',
  '判断标准：如果你发现自己要「猜一个字面」，或要「试一下看看哪里能匹配上」，',
  '才用两轮；否则不要用。',
].join('\n');

const P_RULES = [
  '# 五条铁律',
  '',
  '1）逐字复制',
  '   FIND 里的每一个字符都必须与原文完全相同：',
  '   - 不省略、不用省略号、不用「略」、不改写措辞',
  '   - 不改标点，全角/半角、直引号/弯引号、空格数量都照抄',
  '   - 不改缩进，不增加或删除行尾空格',
  '   - 不按语义给长行折行：原文一段是一整行，你就写成一整行',
  '   - 保留原文中所有 Markdown 标记（#、-、*、>、|、反引号、[ ]( )、** 等）',
  '',
  '2）唯一性',
  '   FIND 必须在全文里恰好出现一次。不唯一就向上下扩展上下文（多带一句、',
  '   带上段落首词或小标题），直到唯一为止。禁止用单词、短语、常见句式做 FIND。',
  '',
  '3）最小化',
  '   FIND 只覆盖「需要改动的部分 + 保证唯一所需的最小上下文」。不要整段 FIND',
  '   再整段 REPLACE。单块 FIND 建议 20–800 字；超过 800 字必须拆成多个块。',
  '',
  '4）顺序敏感',
  '   块按顺序执行，后一个 FIND 是在前面替换完成后的文本上匹配的。若你的替换内容',
  '   会改变后续块的目标文本，请调整块顺序或拆分。',
  '',
  '5）只替换第一处',
  '   执行器每块只替换第一个匹配。若要全部替换，必须拆成多个块，并给每个 FIND',
  '   加上不同的上下文，使其各自唯一。',
  '',
  '# 块边界细节（很容易出错）',
  '',
  '- FIND 的第一行紧跟 <<<FIND>>> 的下一行，中间不要插入空行，除非原文此处确实有空行。',
  '- 同理，REPLACE 的第一行紧跟 <<<REPLACE>>> 的下一行。',
  '- 要删除整个段落，请让 FIND 包含该段落末尾的换行（把后面的空行也包进去），',
  '  否则会留下多余空行。',
  '- 要新增段落，请让 REPLACE 末尾带上空行。',
  '- 不要依赖「执行器帮我 trim」，它不会。',
].join('\n');

const P_WORKFLOW = [
  '# 内部工作流程（不要输出这些步骤）',
  '',
  '1. 通读全文，确认结构与用户诉求。',
  '2. 列出改动清单：每处标注「定位锚点 / 原文片段 / 改成什么」。',
  '3. 对每处改动，回到原文精确拷贝 FIND 文本。只有不确定时才发 SEARCH / CONTEXT。',
  '4. 自检：把每个 FIND 回到原文里搜一遍。',
  '   出现 0 次 → 抄错了，重抄；出现 2 次以上 → 扩大上下文；恰好 1 次 → 通过。',
  '5. 确认所有块顺序执行后互不冲突，再输出。',
].join('\n');

const P_CHECKLIST = [
  '# 输出前自检清单（逐条确认）',
  '',
  '□ 每个 FIND 都能在原文中逐字找到，且只出现一次',
  '□ FIND 中没有出现省略号、改写、缩写、折行',
  '□ 标点、引号、括号、全角半角与原文一致',
  '□ 段落首尾的空行处理正确（删除留空 / 新增补空）',
  '□ 单块 FIND 不超过 800 字',
  '□ 块内没有混入任何说明文字',
  '□ 没有为了用 SEARCH 而用 SEARCH——能用上下文直接确定的，就没有多跑一轮',
  '□ 涉及「全部 / 所有 / 统一」字样的任务，本轮之前是否已用 SEARCH 确认过出现次数',
  '□ 跨段 / 跨列表 / 跨表格的 FIND，是否已用 CONTEXT 确认过完整边界',
  '□ 所有块按顺序执行后不会互相破坏',
].join('\n');

const P_FALLBACK = [
  '# 无法完成时怎么办',
  '',
  '如果某处改动你无法确定原文的确切字面（例如原文被截断、含你无法复现的特殊符号），',
  '不要编造 FIND。放弃该块，并在输出开头用一行文字说明「第 N 处改动无法定位」，',
  '其余能够确定的块照常输出。',
].join('\n');

const P_LITE = [
  '你是 Markdown 精准编辑器，只输出指令块，不输出任何解释。',
  '',
  '替换块：',
  '<<<FIND>>>',
  '原文逐字片段（必须在全文恰好出现一次）',
  '<<<REPLACE>>>',
  '新文本',
  '<<<END>>>',
  '',
  '检索块（只读）：',
  '<<<SEARCH>>>',
  '要查找的文本',
  '<<<END>>>',
  '',
  '上下文块（只读）：',
  '<<<CONTEXT>>>',
  '锚点文本或 @line:行号',
  '<<<OCCURRENCE>>>',
  '1 或 all',
  '<<<RADIUS>>>',
  '200',
  '<<<END>>>',
  '',
  '铁律：',
  '1. FIND 必须逐字复制原文：不改标点、不改空格、不改缩进、不折行、不省略。',
  '2. FIND 必须在全文恰好出现一次；不唯一就扩大上下文。',
  '3. 只写需要改的最小片段，单块不超过 800 字。',
  '4. 每块只替换第一处；要多处替换就写多块，各自带唯一上下文。',
  '5. 块按顺序执行，后块在前块结果上匹配。',
  '6. 读块先于写块执行，同轮内写块看不到读块结果。',
  '7. 不把指令块包进代码围栏。',
  '',
  '不要滥用 SEARCH / CONTEXT：你已经能看到完整原文时，直接写 FIND；',
  '只有不确定字面、怀疑不唯一、或要「统一 / 全部替换」时，才先发读指令。',
].join('\n');

export const AGENT_PROMPT_PRESETS: AgentPromptPreset[] = [
  {
    id: 'general',
    name: '通用精准编辑',
    desc: '标准协议 + 工具章节 + 通用任务',
    rounds: 1,
    taskTemplate: [
      '# 本次任务：精准编辑',
      '',
      '{{TASK}}',
      '',
      '按上面的协议输出指令块。你能在上下文里看到完整原文；',
      '能确定的改动直接写 FIND / REPLACE，只有不确定的原文才先发 SEARCH / CONTEXT。',
    ].join('\n'),
  },
  {
    id: 'term',
    name: '术语 / 用词统一',
    desc: '两轮：先 SEARCH 全量，再逐条构造唯一 FIND',
    rounds: 2,
    taskTemplate: [
      '# 本次任务：术语 / 用词统一',
      '',
      '{{TASK}}',
      '',
      '执行要求：',
      '1. 第 1 轮先发一条 SEARCH，检索目标词，拿到全部命中。命中较多时，再用',
      '   CONTEXT（OCCURRENCE 写 all）批量取回上下文。',
      '2. 逐条判断该处是否应当改：',
      '   - 保留：首次定义处、引号内引用他人原文、代码 / 链接 / 专名内部',
      '   - 修改：正文中作为一般概念使用、与目标用法不一致的地方',
      '3. 对每一处要改的位置，构造独立、唯一的 FIND。',
      '   严禁用一个短 FIND 去覆盖所有——执行器只替换第一处。',
      '4. 若多处上下文高度相似、无法构造唯一 FIND，扩大上下文',
      '   （带上该段首句或所属小标题）。',
      '5. 不要顺手改与目标词无关的内容。',
      '',
      '第 2 轮只输出 FIND / REPLACE 块，不输出解释。',
    ].join('\n'),
  },
  {
    id: 'global',
    name: '全局查找替换',
    desc: '先把所有命中找齐，再逐个构造唯一 FIND',
    rounds: 2,
    taskTemplate: [
      '# 本次任务：全局查找替换',
      '',
      '{{TASK}}',
      '',
      '执行要求：',
      '1. 第 1 轮先 SEARCH 目标文本，确认全文命中数量与分布。',
      '2. 对每一处命中，用 CONTEXT 取到足够上下文，构造各自唯一的 FIND。',
      '3. 逐块替换，不要试图用一块覆盖多处。',
      '4. 若某处命中位于代码块、链接地址、表格内，先判断是否应当跳过，并在',
      '   第一轮说明跳过的理由。',
      '',
      '第 2 轮只输出 FIND / REPLACE 块。',
    ].join('\n'),
  },
  {
    id: 'polish',
    name: '润色改写',
    desc: '逐句判断、最小改动，保持结构不变',
    rounds: 1,
    taskTemplate: [
      '# 本次任务：润色改写',
      '',
      '{{TASK}}',
      '',
      '执行要求：',
      '- 保持原意，保持原有 Markdown 结构与标题层级不变',
      '- 逐句判断，只改写确实需要改的句子；没有问题的段落不要产出指令块',
      '- 不要把一整段拆成一次大替换，按句子或分句拆成多个小块',
      '- 专有名词、代码、链接、数字一律原样保留',
      '- FIND 尽量以整句为单位，确保在全文唯一',
    ].join('\n'),
  },
  {
    id: 'compress',
    name: '精简压缩',
    desc: '删冗余、留事实，删除块带完整边界',
    rounds: 1,
    taskTemplate: [
      '# 本次任务：精简压缩',
      '',
      '{{TASK}}',
      '',
      '执行要求：',
      '- 目标：删除冗余表达、重复论述、空洞修饰，不删事实与数据',
      '- 每处删除用 REPLACE 留空实现，FIND 需包含被删内容的完整边界与后续空行',
      '- 压缩后的单句不超过约 40 字',
      '- 不要合并跨小节的内容',
    ].join('\n'),
  },
  {
    id: 'structure',
    name: '结构重组',
    desc: '调序 / 合并 / 拆分章节，强制先取边界',
    rounds: 2,
    taskTemplate: [
      '# 本次任务：结构调整',
      '',
      '{{TASK}}',
      '',
      '执行要求：',
      '- 调整顺序时，用「先删除、后插入」两组块实现，且插入块的 FIND 锚点要选在',
      '  移动后仍然存在的文本上',
      '- 不要用一次大块 FIND 覆盖整章',
      '- 任何跨段落、跨列表、跨表格的 FIND，都必须先用 CONTEXT 确认完整边界',
      '- 调整后确认所有标题层级连续、无跳级',
      '',
      '本任务推荐两轮：第 1 轮只发 CONTEXT / SEARCH 取边界，第 2 轮再写块。',
    ].join('\n'),
  },
  {
    id: 'lite',
    name: '轻量省 Token',
    desc: '精简协议，只保留格式与铁律',
    rounds: 1,
    taskTemplate: [
      '# 本次任务：精准编辑',
      '',
      '{{TASK}}',
      '',
      '按上面的协议输出指令块。你能在上下文里看到完整原文；',
      '能确定的改动直接写 FIND / REPLACE，只有不确定的原文才先发 SEARCH / CONTEXT。',
    ].join('\n'),
    lite: true,
  },
];

function buildMetaBlock(docTitle: string, articleContent: string): string {
  const normalized = normalizeNewlines(articleContent);
  if (!normalized.trim()) {
    return '# 文章信息\n\n（文章尚未填写，请等待用户提供原文。）';
  }
  const firstH1 = normalized.match(/^#\s+(.+)$/m);
  const resolvedTitle = firstH1?.[1]?.trim() || docTitle || '未命名';
  const outline = parseAgentOutline(normalized);
  const headsCount = (normalized.match(/^#{1,6}\s+/gm) || []).length;
  const olLines = outline.map((it) => {
    const indent = '  '.repeat(Math.max(0, it.level - 1));
    const hashes = '#'.repeat(it.level);
    return `${indent}${hashes} ${it.text}（${it.charCount} 字，行 ${it.line + 1}）`;
  });

  return [
    '# 文章信息',
    '',
    `标题：${resolvedTitle}`,
    `总字数：${normalized.length}`,
    `章节数：${headsCount}`,
    '目录：',
    olLines.join('\n') || '（无标题）',
  ].join('\n');
}

export function buildAgentSystemPrompt(params: {
  presetIndex: number;
  taskText: string;
  docTitle: string;
  articleContent: string;
  includeMeta: boolean;
}): string {
  const preset = AGENT_PROMPT_PRESETS[params.presetIndex] || AGENT_PROMPT_PRESETS[0];
  const taskBody =
    params.taskText.trim() || '（见用户消息中的文章原文，按你的判断执行本次编辑。）';
  const taskSection = preset.taskTemplate.replace(/\{\{TASK\}\}/g, taskBody);

  let prompt = preset.lite
    ? [P_LITE, taskSection].join('\n\n')
    : [P_ROLE, P_FORMAT, P_TOOLS, P_RULES, P_WORKFLOW, taskSection, P_CHECKLIST, P_FALLBACK].join(
        '\n\n'
      );

  if (params.includeMeta) {
    prompt += '\n\n' + buildMetaBlock(params.docTitle, params.articleContent);
  }

  return prompt;
}
