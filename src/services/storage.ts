import { DocItem, FolderItem, SnapshotItem, EditorSettings } from '../types';
import { applyTextDelta, computeTextDelta, estimateDeltaBytes, TextDelta } from './textDelta';
import { clearTikzCache } from '../lib/tikzjax/cache.js';
import {
  DEFAULT_WORKSPACE_ID,
  getActiveWorkspaceId,
  getWorkspaceDocsDbName,
  getWorkspaceStorageKey,
} from './workspace';

const ACTIVE_WS_ID = getActiveWorkspaceId();
const IS_DEFAULT_WORKSPACE = ACTIVE_WS_ID === DEFAULT_WORKSPACE_ID;

const STORAGE_KEYS = {
  DOCS: getWorkspaceStorageKey('stackedit_docs_v3'),
  FOLDERS: getWorkspaceStorageKey('stackedit_folders_v3'),
  SETTINGS: 'stackedit_settings_v3', // global shared editor preferences
  SNAPSHOTS: getWorkspaceStorageKey('stackedit_snapshots_v3'),
  ACTIVE_DOC_ID: getWorkspaceStorageKey('stackedit_active_doc_id_v3'),
  PENDING_DRAFT: getWorkspaceStorageKey('stackedit_pending_draft_v1'),
};

const AGENT_CMDS_PREFIX = getWorkspaceStorageKey('stackedit_agent_cmds_');
const MAX_PENDING_DRAFT_BYTES = 512 * 1024; // 512 KB safety cap for transient background draft

export const DEFAULT_SETTINGS: EditorSettings = {
  mode: 'ir', // 'ir' (Instant Rendering) is modern & powerful in Vditor
  theme: 'dark',
  codeTheme: 'github',
  fontFamily: 'sans',
  fontSize: 16,
  lineHeight: 1.6,
  typewriterMode: false,
  tabSize: 2,
  autoSaveInterval: 2,
  fullWidth: true,
  showLineNumbers: true,
  autoSpace: false,
  searchIndexEnabled: true,
};

const DEFAULT_DOCUMENTS: DocItem[] = [
  {
    id: 'doc-welcome',
    title: '🚀 欢迎使用 StackEdit MD (Vditor版)',
    folderId: 'folder-guides',
    createdAt: Date.now() - 1000 * 60 * 60 * 24,
    updatedAt: Date.now(),
    starred: true,
    content: `# 欢迎使用 StackEdit MD 编辑器 🌟

这是一个高度模仿 **StackEdit** 经典布局的现代化纯前端 Markdown 编辑器，集成了强大的 **Vditor** 渲染引擎与离线 **PWA** 能力。

---

## 💎 核心亮点与特色

- 📱 **纯前端与 PWA 支持**：零后端依赖，随时随地离线编辑，支持一键安装为独立桌面/移动端应用。
- 🗂 **经典双侧边栏布局**：
  - **左侧边栏**：文件资源管理器、多文件夹管理、实时文档大纲 (TOC)、历史快照对比、回收站。
  - **右侧边栏**：导出与下载（.md / .html / PDF打印 / 备份）、导入、编辑器个性化设置、文档字数统计、语法速查。
- ⚡ **先进的 Vditor 引擎**：
  - 支持 **所见即所得 (WYSIWYG)**、**即时渲染 (IR)**、**分屏预览 (SV)** 三种模式任意切换。
  - 原生支持 **LaTeX / KaTeX 数学公式**、**Mermaid 流程图/时序图/思维导图**、**代码高亮**、**甘特图**。
  - 支持直接粘贴图片、剪贴板多格式转换、格式化表格。
- 💾 **多维本地安全持久化**：
  - 毫秒级防抖自动保存至浏览器存储。
  - 支持创建手动/自动版本快照，一键恢复。

---

## ⌨️ 常用快捷键

| 功能 | Windows / Linux | macOS |
| :--- | :--- | :--- |
| **加粗** | \`Ctrl + B\` | \`Cmd + B\` |
| **斜体** | \`Ctrl + I\` | \`Cmd + I\` |
| **插入链接** | \`Ctrl + K\` | \`Cmd + K\` |
| **插入代码块** | \`Ctrl + Shift + C\` | \`Cmd + Shift + C\` |
| **撤销 / 重做** | \`Ctrl + Z\` / \`Ctrl + Y\` | \`Cmd + Z\` / \`Cmd + Shift + Z\` |
| **保存快照** | \`Ctrl + S\` | \`Cmd + S\` |

---

## 📋 快速开始

1. 点击左上角的 **文件夹图标** 📂 打开左侧边栏，新建文档或在不同示例之间切换。
2. 点击右上角的 **StackEdit 菜单图标** ⚙️ 导出文档为 Markdown 或带样式的独立 HTML，或调整字体和主题。
3. 点击顶部的模式按钮切换 **即时渲染**、**所见即所得** 或 **分屏**。

享受纯粹、高效的写作体验吧！✍️
`
  },
  {
    id: 'doc-math',
    title: '📐 数学公式 (LaTeX / KaTeX) 示例',
    folderId: 'folder-tech',
    createdAt: Date.now() - 1000 * 60 * 60 * 12,
    updatedAt: Date.now() - 1000 * 60 * 60 * 6,
    content: `# LaTeX 数学公式渲染指南 📐

Vditor 内置 KaTeX 渲染引擎，支持标准 LaTeX 数学语法。

## 1. 行内公式 (Inline Math)

质能方程：$E = mc^2$

欧拉恒等式：$e^{i\\pi} + 1 = 0$

正态分布概率密度函数：$f(x) = \\frac{1}{\\sigma\\sqrt{2\\pi}} e^{-\\frac{1}{2}\\left(\\frac{x-\\mu}{\\sigma}\\right)^2}$

## 2. 块级公式 (Block Math)

### 麦克斯韦方程组 (Maxwell's Equations)

$$
\\begin{aligned}
\\nabla \\cdot \\mathbf{E} &= \\frac{\\rho}{\\varepsilon_0} \\\\
\\nabla \\cdot \\mathbf{B} &= 0 \\\\
\\nabla \\times \\mathbf{E} &= -\\frac{\\partial \\mathbf{B}}{\\partial t} \\\\
\\nabla \\times \\mathbf{B} &= \\mu_0\\mathbf{J} + \\mu_0\\varepsilon_0\\frac{\\partial \\mathbf{E}}{\\partial t}
\\end{aligned}
$$

### 矩阵运算与微积分

$$
\\mathbf{A} = \\begin{pmatrix}
a_{11} & a_{12} & \\cdots & a_{1n} \\\\
a_{21} & a_{22} & \\cdots & a_{2n} \\\\
\\vdots & \\vdots & \\ddots & \\vdots \\\\
a_{m1} & a_{m2} & \\cdots & a_{mn}
\\end{pmatrix}, \\quad
\\int_{-\\infty}^{\\infty} e^{-x^2} dx = \\sqrt{\\pi}
$$
`
  },
  {
    id: 'doc-diagrams',
    title: '📊 Mermaid 图表与思维导图',
    folderId: 'folder-guides',
    createdAt: Date.now() - 1000 * 60 * 60 * 8,
    updatedAt: Date.now() - 1000 * 60 * 60 * 2,
    content: `# Mermaid 现代图表渲染 📊

Vditor 内置对 Mermaid 的深度支持，直接在代码块中使用 \`mermaid\` 即可生成精美图表。

## 1. 业务流程图 (Flowchart)

\`\`\`mermaid
graph TD
    A[用户输入 Markdown] --> B{解析引擎 Vditor}
    B -->|WYSIWYG 模式| C[所见即所得排版]
    B -->|IR 模式| D[即时语法高亮]
    B -->|SV 模式| E[左侧编辑 + 右侧渲染]
    C --> F[自动持久化到 LocalStorage]
    D --> F
    E --> F
    F --> G[一键导出 HTML / PDF / MD]
\`\`\`

## 2. 时序交互图 (Sequence Diagram)

\`\`\`mermaid
sequenceDiagram
    autonumber
    actor User as 用户
    participant Browser as 浏览器 (UI)
    participant Storage as 本地存储
    participant PWA as Service Worker
    
    User->>Browser: 键入文本 / 切换文件
    Browser->>Browser: Vditor 实时渲染 AST
    Browser->>Storage: 500ms 防抖自动保存
    User->>Browser: 离线加载
    PWA->>Browser: 返回缓存的静态资源与文档
\`\`\`

## 3. 饼图统计 (Pie Chart)

\`\`\`mermaid
pie title Markdown 编辑器常用场景
    "技术写作 & 博客" : 45
    "学术论文 & 笔记" : 25
    "产品需求与会议纪要" : 20
    "日常待办与计划" : 10
\`\`\`
`
  },
  {
    id: 'doc-code',
    title: '💻 代码高亮与技术文档规范',
    folderId: 'folder-tech',
    createdAt: Date.now() - 1000 * 60 * 60 * 4,
    updatedAt: Date.now() - 1000 * 60 * 30,
    content: `# 技术文档代码高亮规范 💻

Vditor 提供了丰富的代码高亮主题（如 GitHub, Monokai, Dracula），并自带行号和复制按钮。

## TypeScript 示例

\`\`\`typescript
interface DocItem {
  id: string;
  title: string;
  content: string;
  updatedAt: number;
}

export function calculateReadingTime(content: string): number {
  const wordsPerMinute = 300;
  const count = content.trim().length;
  return Math.max(1, Math.ceil(count / wordsPerMinute));
}
\`\`\`

## Python 数据处理

\`\`\`python
import math

def calculate_entropy(probabilities: list[float]) -> float:
    """计算信息熵 (Shannon Entropy)"""
    return -sum(p * math.log2(p) for p in probabilities if p > 0)

if __name__ == "__main__":
    probs = [0.5, 0.25, 0.25]
    print(f"Entropy: {calculate_entropy(probs):.4f} bits")
\`\`\`

## 任务待办清单

- [x] 搭建 StackEdit 风格顶部导航与侧边栏
- [x] 集成先进的 Vditor 编辑器核心
- [x] 支持 PWA 离线运行与本地多文档管理
- [x] 支持 Markdown / HTML / 备份导出与导入
- [ ] 开启你的第一篇写作！
`
  },
  {
    id: 'doc-tikz',
    title: '🎨 TikZ 与 PGFPlots 矢量绘图',
    folderId: 'folder-tech',
    createdAt: Date.now() - 1000 * 60 * 60 * 2,
    updatedAt: Date.now() - 1000 * 60 * 15,
    content: `# TikZ & PGFPlots 客户端 WASM 渲染 🎨

本编辑器已集成 **TikZJax WebAssembly** 引擎与预编译的 \`core-pgfplots.dump\` 快照，支持在纯浏览器中离线编译 \`\`\`tikz\`\`\` 与 \`\`\`latex tikz\`\`\` 代码块为高清矢量 SVG（支持中文标签与便携式字体导出）。

## 1. 基础几何与坐标系

\`\`\`tikz caption="图 1：单位圆与三角函数几何示意"
\\begin{tikzpicture}[scale=1.6]
  \\draw[->, gray] (-1.4,0) -- (1.5,0) node[right] {$x$};
  \\draw[->, gray] (0,-1.4) -- (0,1.5) node[above] {$y$};
  \\draw[thick, blue!70!black] (0,0) circle (1);
  \\draw[thick, red!80!black] (0,0) -- (45:1) coordinate (P);
  \\draw[dashed, teal] (P) -- (0.707,0) node[below] {$\\cos\\theta$};
  \\fill[red] (P) circle (1.5pt) node[above right] {$P(\\cos\\theta, \\sin\\theta)$};
  \\draw[->] (0.35,0) arc (0:45:0.35) node[midway, right] {$\\theta$};
\\end{tikzpicture}
\`\`\`

## 2. 交换图表 (tikz-cd)

\`\`\`latex tikz caption="图 2：态射复合交换三角"
\\begin{tikzcd}
  A \\arrow[r, "f"] \\arrow[rd, "g"'] & B \\arrow[d, "h"] \\\\
  & C
\\end{tikzcd}
\`\`\`
`
  }
];

const DEFAULT_FOLDERS: FolderItem[] = [
  { id: 'folder-guides', name: '📚 教程与指南', createdAt: Date.now() },
  { id: 'folder-tech', name: '💻 技术与开发', createdAt: Date.now() },
];

const INITIAL_DOCS: DocItem[] = IS_DEFAULT_WORKSPACE ? DEFAULT_DOCUMENTS : [];
const INITIAL_FOLDERS: FolderItem[] = IS_DEFAULT_WORKSPACE ? DEFAULT_FOLDERS : [];

const SNAPSHOT_DB_NAME = getWorkspaceDocsDbName();
const SNAPSHOT_DB_VERSION = 3;
const SNAPSHOT_STORE_NAME = 'snapshots';
const DOCS_STORE_NAME = 'docs';
const META_STORE_NAME = 'meta';
const DOC_ORDER_META_KEY = 'docOrder';
const KEYFRAME_INTERVAL = 15;
const DELTA_RATIO_THRESHOLD = 0.4;
const MAX_AUTO_PER_DOC = 40;
const MAX_TOTAL_SNAPSHOTS = 400;
const MAX_TOTAL_STORED_BYTES = 16 * 1024 * 1024; // 16 MB actual delta/keyframe budget in IndexedDB

interface StoredSnapshotRecord {
  id: string;
  docId: string;
  title: string;
  timestamp: number;
  note?: string;
  kind: 'manual' | 'auto' | 'backup';
  mode: 'full' | 'delta';
  content?: string;
  baseId?: string;
  delta?: TextDelta;
  charLength: number;
  storedBytes: number;
}

let storageEpoch = 0;
const storageErrorListeners = new Set<(message: string) => void>();
let lastStorageErrorAt = 0;

function emitStorageError(message: string): void {
  const now = Date.now();
  if (now - lastStorageErrorAt < 4000) return;
  lastStorageErrorAt = now;
  storageErrorListeners.forEach((cb) => {
    try {
      cb(message);
    } catch {
      // ignore listener errors
    }
  });
}

let snapshotDbPromise: Promise<IDBDatabase | null> | null = null;
let snapshotCache: SnapshotItem[] | null = null;
let snapshotRecordMap = new Map<string, StoredSnapshotRecord>();
let snapshotHydrated = false;
let snapshotHydrationPromise: Promise<SnapshotItem[]> | null = null;
let snapshotsWriteChain: Promise<void> = Promise.resolve();
const snapshotListeners = new Set<(items: SnapshotItem[]) => void>();

let docsCache: DocItem[] | null = null;
let docsPersistedRefById = new Map<string, DocItem>();
let docsPersistedHashMap = new Map<string, string>();
let docsPersistedBytesMap = new Map<string, number>();
let docsPersistedOrderJson = '';
let docsHydrated = false;
let docsUsingIdb = true;
let docsEditedBeforeHydration = false;
let docsHydrationPromise: Promise<DocItem[]> | null = null;
let docsWriteChain: Promise<void> = Promise.resolve();
const docsListeners = new Set<(items: DocItem[]) => void>();

function notifySnapshotListeners(): void {
  const copy = snapshotCache ? snapshotCache.slice() : [];
  snapshotListeners.forEach((cb) => {
    try {
      cb(copy);
    } catch {
      // ignore listener errors
    }
  });
}

function notifyDocsListeners(): void {
  const copy = docsCache ? docsCache.slice() : [];
  docsListeners.forEach((cb) => {
    try {
      cb(copy);
    } catch {
      // ignore listener errors
    }
  });
}

function estimateFullRecordBytes(title: string, note: string | undefined, content: string): number {
  return (content.length + title.length + (note?.length || 0) + 64) * 2;
}

function estimateDeltaRecordBytes(
  title: string,
  note: string | undefined,
  delta: TextDelta
): number {
  return (title.length + (note?.length || 0) + 64) * 2 + estimateDeltaBytes(delta);
}

function openSnapshotDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  if (snapshotDbPromise) return snapshotDbPromise;
  snapshotDbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(SNAPSHOT_DB_NAME, SNAPSHOT_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(SNAPSHOT_STORE_NAME)) {
          const store = db.createObjectStore(SNAPSHOT_STORE_NAME, { keyPath: 'id' });
          store.createIndex('docId', 'docId', { unique: false });
          store.createIndex('timestamp', 'timestamp', { unique: false });
        }
        if (!db.objectStoreNames.contains(DOCS_STORE_NAME)) {
          db.createObjectStore(DOCS_STORE_NAME, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(META_STORE_NAME)) {
          db.createObjectStore(META_STORE_NAME, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          snapshotDbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return snapshotDbPromise;
}

function sortSnapshotsDesc(items: SnapshotItem[]): SnapshotItem[] {
  return items.slice().sort((a, b) => b.timestamp - a.timestamp || b.id.localeCompare(a.id));
}

function sortSnapshotsAsc(items: SnapshotItem[]): SnapshotItem[] {
  return items.slice().sort((a, b) => a.timestamp - b.timestamp || a.id.localeCompare(b.id));
}

function recordsEqual(a: StoredSnapshotRecord | undefined, b: StoredSnapshotRecord): boolean {
  if (!a) return false;
  return (
    a.mode === b.mode &&
    a.baseId === b.baseId &&
    a.storedBytes === b.storedBytes &&
    a.content === b.content &&
    a.charLength === b.charLength &&
    a.note === b.note &&
    a.title === b.title &&
    a.kind === b.kind &&
    (a.mode === 'full' || JSON.stringify(a.delta) === JSON.stringify(b.delta))
  );
}

/**
 * Encodes a single doc's chronologically ascending snapshots into a safe
 * keyframe + forward-delta chain. Reuses unchanged records and guarantees
 * zero dangling `baseId` pointers and strict byte-exact round-trip fidelity.
 */
function encodeDocChain(
  items: SnapshotItem[],
  prevRecordMap: Map<string, StoredSnapshotRecord>
): { records: StoredSnapshotRecord[]; dirty: StoredSnapshotRecord[] } {
  const asc = sortSnapshotsAsc(items);
  const records: StoredSnapshotRecord[] = [];
  const dirty: StoredSnapshotRecord[] = [];
  let chainLen = 0;

  for (let idx = 0; idx < asc.length; idx++) {
    const snap = asc[idx];
    const kind = snap.kind ?? 'manual';
    const prevSnap = idx > 0 ? asc[idx - 1] : null;
    const fullBytes = estimateFullRecordBytes(snap.title, snap.note, snap.content);

    let nextRec: StoredSnapshotRecord | null = null;

    if (prevSnap && chainLen < KEYFRAME_INTERVAL) {
      const existing = prevRecordMap.get(snap.id);
      if (
        existing &&
        existing.mode === 'delta' &&
        existing.baseId === prevSnap.id &&
        existing.delta &&
        existing.charLength === snap.content.length
      ) {
        // Reuse already-encoded delta when predecessor did not change
        nextRec = {
          ...existing,
          title: snap.title,
          note: snap.note,
          kind,
          timestamp: snap.timestamp,
        };
      } else {
        try {
          const delta = computeTextDelta(prevSnap.content, snap.content);
          const deltaBytes = estimateDeltaRecordBytes(snap.title, snap.note, delta);
          if (deltaBytes < fullBytes * DELTA_RATIO_THRESHOLD) {
            // Strict round-trip safety verification before committing a delta
            if (applyTextDelta(prevSnap.content, delta) === snap.content) {
              nextRec = {
                id: snap.id,
                docId: snap.docId,
                title: snap.title,
                timestamp: snap.timestamp,
                note: snap.note,
                kind,
                mode: 'delta',
                baseId: prevSnap.id,
                delta,
                charLength: snap.content.length,
                storedBytes: deltaBytes,
              };
            }
          }
        } catch {
          nextRec = null;
        }
      }
    }

    if (!nextRec) {
      nextRec = {
        id: snap.id,
        docId: snap.docId,
        title: snap.title,
        timestamp: snap.timestamp,
        note: snap.note,
        kind,
        mode: 'full',
        content: snap.content,
        charLength: snap.content.length,
        storedBytes: fullBytes,
      };
      chainLen = 1;
    } else {
      chainLen++;
    }

    snap.storageMode = nextRec.mode;
    snap.storedBytes = nextRec.storedBytes;
    records.push(nextRec);

    if (!recordsEqual(prevRecordMap.get(snap.id), nextRec)) {
      dirty.push(nextRec);
    }
  }

  return { records, dirty };
}

/**
 * Decodes mixed legacy v1 full records and v2 keyframe+delta records back
 * into materialized `SnapshotItem[]` objects, skipping any unrecoverable orphan delta.
 */
function decodeStoredRecords(rawRecords: Array<StoredSnapshotRecord | SnapshotItem>): {
  items: SnapshotItem[];
  recordMap: Map<string, StoredSnapshotRecord>;
} {
  const byDoc = new Map<string, StoredSnapshotRecord[]>();
  const recordMap = new Map<string, StoredSnapshotRecord>();

  for (const raw of rawRecords) {
    if (!raw || !raw.id || !raw.docId) continue;
    const rec: StoredSnapshotRecord =
      'mode' in raw && (raw.mode === 'full' || raw.mode === 'delta')
        ? (raw as StoredSnapshotRecord)
        : {
            id: raw.id,
            docId: raw.docId,
            title: raw.title || '',
            timestamp: raw.timestamp || Date.now(),
            note: raw.note,
            kind: raw.kind ?? 'manual',
            mode: 'full',
            content: (raw as SnapshotItem).content ?? '',
            charLength: ((raw as SnapshotItem).content ?? '').length,
            storedBytes: estimateFullRecordBytes(
              raw.title || '',
              raw.note,
              (raw as SnapshotItem).content ?? ''
            ),
          };
    const list = byDoc.get(rec.docId) || [];
    list.push(rec);
    byDoc.set(rec.docId, list);
  }

  const items: SnapshotItem[] = [];
  for (const docRecs of byDoc.values()) {
    const byId = new Map<string, StoredSnapshotRecord>();
    for (const r of docRecs) byId.set(r.id, r);
    const decodedById = new Map<string, string>();
    const resolving = new Set<string>();

    const resolveContent = (id: string): string | null => {
      if (decodedById.has(id)) return decodedById.get(id)!;
      if (resolving.has(id)) return null;
      const rec = byId.get(id);
      if (!rec) return null;
      if (rec.mode === 'full') {
        const text = rec.content ?? '';
        decodedById.set(id, text);
        return text;
      }
      if (!rec.baseId || !rec.delta) return null;
      resolving.add(id);
      const baseText = resolveContent(rec.baseId);
      resolving.delete(id);
      if (baseText === null) return null;
      try {
        const materialized = applyTextDelta(baseText, rec.delta);
        decodedById.set(id, materialized);
        return materialized;
      } catch {
        return null;
      }
    };

    for (const rec of docRecs) {
      const content = resolveContent(rec.id);
      if (content === null) continue;
      recordMap.set(rec.id, rec);
      items.push({
        id: rec.id,
        docId: rec.docId,
        title: rec.title,
        content,
        timestamp: rec.timestamp,
        note: rec.note,
        kind: rec.kind,
        storageMode: rec.mode,
        storedBytes: rec.storedBytes,
      });
    }
  }

  return { items: sortSnapshotsDesc(items), recordMap };
}

function pruneSnapshots(items: SnapshotItem[]): {
  kept: SnapshotItem[];
  removedIds: string[];
} {
  const sorted = sortSnapshotsDesc(items);
  const autoCountByDoc = new Map<string, number>();
  const kept: SnapshotItem[] = [];
  const removedIds: string[] = [];

  for (const s of sorted) {
    if (s.kind === 'auto') {
      const nextCount = (autoCountByDoc.get(s.docId) || 0) + 1;
      autoCountByDoc.set(s.docId, nextCount);
      if (nextCount > MAX_AUTO_PER_DOC) {
        removedIds.push(s.id);
        continue;
      }
    }
    kept.push(s);
  }

  const getStoredBytes = (s: SnapshotItem): number =>
    s.storedBytes ?? estimateFullRecordBytes(s.title, s.note, s.content);

  let totalBytes = kept.reduce((sum, s) => sum + getStoredBytes(s), 0);

  while (kept.length > MAX_TOTAL_SNAPSHOTS || totalBytes > MAX_TOTAL_STORED_BYTES) {
    let dropIdx = -1;
    // Prefer evicting oldest 'auto' snapshot first
    for (let i = kept.length - 1; i >= 0; i--) {
      if (kept[i].kind === 'auto') {
        dropIdx = i;
        break;
      }
    }
    if (dropIdx === -1) {
      if (kept.length <= 1) break;
      dropIdx = kept.length - 1;
    }
    const [dropped] = kept.splice(dropIdx, 1);
    if (dropped) {
      totalBytes -= getStoredBytes(dropped);
      removedIds.push(dropped.id);
    }
  }

  return { kept, removedIds };
}

function readLegacySnapshotsFromLocalStorage(): SnapshotItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.SNAPSHOTS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SnapshotItem[]) : [];
  } catch {
    return [];
  }
}

async function idbCommitSnapshotDelta(
  putRecords: StoredSnapshotRecord[],
  deleteIds: string[]
): Promise<boolean> {
  if (putRecords.length === 0 && deleteIds.length === 0) return true;
  const db = await openSnapshotDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(SNAPSHOT_STORE_NAME, 'readwrite');
      const store = tx.objectStore(SNAPSHOT_STORE_NAME);
      for (const rec of putRecords) {
        store.put(rec);
      }
      for (const id of deleteIds) {
        store.delete(id);
      }
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

function enqueueSnapshotCommit(
  putRecords: StoredSnapshotRecord[],
  deleteIds: string[],
  expectedEpoch = storageEpoch
): Promise<boolean> {
  if (putRecords.length === 0 && deleteIds.length === 0) return Promise.resolve(true);
  let okResult = true;
  const job = snapshotsWriteChain.then(async () => {
    if (expectedEpoch !== storageEpoch) {
      okResult = false;
      return;
    }
    okResult = await idbCommitSnapshotDelta(putRecords, deleteIds);
    if (!okResult && expectedEpoch === storageEpoch) {
      emitStorageError('本地历史快照写入 IndexedDB 失败，请检查浏览器存储空间');
    }
  });
  snapshotsWriteChain = job.catch(() => {});
  return job.then(() => okResult);
}

async function idbClearAllSnapshots(): Promise<void> {
  const db = await openSnapshotDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(SNAPSHOT_STORE_NAME, 'readwrite');
      tx.objectStore(SNAPSHOT_STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbClearDocsAndMeta(): Promise<void> {
  const db = await openSnapshotDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction([DOCS_STORE_NAME, META_STORE_NAME], 'readwrite');
      tx.objectStore(DOCS_STORE_NAME).clear();
      tx.objectStore(META_STORE_NAME).delete(DOC_ORDER_META_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbCommitDocDelta(
  putRecords: StoredDocItem[],
  deleteIds: string[],
  orderIds?: string[]
): Promise<boolean> {
  if (putRecords.length === 0 && deleteIds.length === 0 && orderIds === undefined) return true;
  const db = await openSnapshotDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const stores =
        orderIds !== undefined ? [DOCS_STORE_NAME, META_STORE_NAME] : [DOCS_STORE_NAME];
      const tx = db.transaction(stores, 'readwrite');
      const docStore = tx.objectStore(DOCS_STORE_NAME);
      for (const rec of putRecords) {
        docStore.put(rec);
      }
      for (const id of deleteIds) {
        docStore.delete(id);
      }
      if (orderIds !== undefined) {
        tx.objectStore(META_STORE_NAME).put({ key: DOC_ORDER_META_KEY, ids: orderIds });
      }
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

function reencodeAndSyncDocs(
  affectedDocIds: Iterable<string>,
  keptItems: SnapshotItem[],
  deletedIds: string[]
): void {
  const docSet = new Set(affectedDocIds);
  const byDoc = new Map<string, SnapshotItem[]>();
  for (const s of keptItems) {
    if (!docSet.has(s.docId)) continue;
    const list = byDoc.get(s.docId) || [];
    list.push(s);
    byDoc.set(s.docId, list);
  }

  const dirtyRecords: StoredSnapshotRecord[] = [];
  for (const id of deletedIds) {
    snapshotRecordMap.delete(id);
  }

  for (const docId of docSet) {
    const docItems = byDoc.get(docId) || [];
    const { records, dirty } = encodeDocChain(docItems, snapshotRecordMap);
    for (const r of records) snapshotRecordMap.set(r.id, r);
    for (const d of dirty) dirtyRecords.push(d);
  }

  if (dirtyRecords.length === 0 && deletedIds.length === 0) return;
  void enqueueSnapshotCommit(dirtyRecords, deletedIds, storageEpoch);
}

async function hydrateSnapshotsInternal(): Promise<SnapshotItem[]> {
  if (snapshotHydrationPromise) return snapshotHydrationPromise;
  const myEpoch = storageEpoch;
  snapshotHydrationPromise = (async () => {
    const legacy = readLegacySnapshotsFromLocalStorage();
    const db = await openSnapshotDb();
    let rawDbItems: Array<StoredSnapshotRecord | SnapshotItem> = [];

    if (db) {
      rawDbItems = await new Promise<Array<StoredSnapshotRecord | SnapshotItem>>((resolve) => {
        try {
          const tx = db.transaction(SNAPSHOT_STORE_NAME, 'readonly');
          const req = tx.objectStore(SNAPSHOT_STORE_NAME).getAll();
          req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
          req.onerror = () => resolve([]);
        } catch {
          resolve([]);
        }
      });
    }

    if (myEpoch !== storageEpoch) {
      return snapshotCache || [];
    }

    const decoded = decodeStoredRecords(rawDbItems);
    const prevMap = decoded.recordMap;

    // Merge decoded DB items + legacy localStorage items + any in-memory additions
    const byId = new Map<string, SnapshotItem>();
    for (const s of decoded.items) byId.set(s.id, s);
    for (const s of legacy) {
      if (!byId.has(s.id)) byId.set(s.id, s);
    }
    if (snapshotCache) {
      for (const s of snapshotCache) {
        byId.set(s.id, s);
      }
    }

    // Re-encode every doc chain into v2 keyframe+delta format before pruning
    const allItems = Array.from(byId.values());
    const allDocIds = new Set(allItems.map((s) => s.docId));
    const nextRecordMap = new Map<string, StoredSnapshotRecord>();
    const dirtyRecords: StoredSnapshotRecord[] = [];
    const byDoc = new Map<string, SnapshotItem[]>();
    for (const s of allItems) {
      const list = byDoc.get(s.docId) || [];
      list.push(s);
      byDoc.set(s.docId, list);
    }
    for (const docId of allDocIds) {
      const { records, dirty } = encodeDocChain(byDoc.get(docId) || [], prevMap);
      for (const r of records) nextRecordMap.set(r.id, r);
      for (const d of dirty) dirtyRecords.push(d);
    }

    const { kept, removedIds } = pruneSnapshots(sortSnapshotsDesc(allItems));
    const affectedAfterPrune = new Set<string>();
    if (removedIds.length > 0) {
      for (const s of allItems) {
        if (removedIds.includes(s.id)) affectedAfterPrune.add(s.docId);
      }
      for (const id of removedIds) nextRecordMap.delete(id);
      const keptByDoc = new Map<string, SnapshotItem[]>();
      for (const s of kept) {
        if (!affectedAfterPrune.has(s.docId)) continue;
        const list = keptByDoc.get(s.docId) || [];
        list.push(s);
        keptByDoc.set(s.docId, list);
      }
      for (const docId of affectedAfterPrune) {
        const { records, dirty } = encodeDocChain(keptByDoc.get(docId) || [], nextRecordMap);
        for (const r of records) nextRecordMap.set(r.id, r);
        for (const d of dirty) {
          const existingIdx = dirtyRecords.findIndex((x) => x.id === d.id);
          if (existingIdx >= 0) dirtyRecords[existingIdx] = d;
          else dirtyRecords.push(d);
        }
      }
    }

    const removedSet = new Set(removedIds);
    const finalDirty = dirtyRecords.filter((r) => !removedSet.has(r.id));

    snapshotRecordMap = nextRecordMap;
    snapshotCache = kept;
    snapshotHydrated = true;

    if (db) {
      const ok = await enqueueSnapshotCommit(finalDirty, removedIds, myEpoch);
      if (myEpoch !== storageEpoch) {
        return snapshotCache || [];
      }
      if (ok) {
        try {
          if (localStorage.getItem(STORAGE_KEYS.SNAPSHOTS) !== null) {
            localStorage.removeItem(STORAGE_KEYS.SNAPSHOTS);
          }
        } catch {
          // ignore
        }
      }
    }

    notifySnapshotListeners();
    return snapshotCache;
  })();
  return snapshotHydrationPromise;
}

function ensureSnapshotCacheSync(): SnapshotItem[] {
  if (snapshotCache === null) {
    snapshotCache = sortSnapshotsDesc(readLegacySnapshotsFromLocalStorage());
    void hydrateSnapshotsInternal();
  }
  return snapshotCache;
}

type StoredGitHubSyncMeta = Omit<NonNullable<DocItem['githubSync']>, 'lastSyncedContent'> & {
  lastSyncedContent?: string;
  __sameAsContent?: boolean;
};

type StoredDocItem = Omit<DocItem, 'githubSync'> & {
  githubSync?: StoredGitHubSyncMeta;
};

function serializeDocCompact(doc: DocItem): StoredDocItem {
  if (!doc.githubSync) return doc;
  // Losslessly omit duplicate lastSyncedContent on disk when byte-identical to doc.content
  if (doc.content === doc.githubSync.lastSyncedContent) {
    const { lastSyncedContent: _dup, ...restMeta } = doc.githubSync;
    void _dup;
    return {
      ...doc,
      githubSync: {
        ...restMeta,
        __sameAsContent: true,
      },
    };
  }
  return doc;
}

function serializeDocsCompact(docs: DocItem[]): StoredDocItem[] {
  return docs.map(serializeDocCompact);
}

function deserializeDocsCompact(raw: StoredDocItem[]): DocItem[] {
  return raw.map((doc) => {
    if (!doc.githubSync) return doc as DocItem;
    const { __sameAsContent, lastSyncedContent, ...restMeta } = doc.githubSync;
    const restoredContent =
      __sameAsContent || typeof lastSyncedContent !== 'string'
        ? doc.content
        : lastSyncedContent;
    return {
      ...doc,
      githubSync: {
        ...restMeta,
        lastSyncedContent: restoredContent,
      },
    };
  });
}

function readLegacyDocsFromLocalStorage(): { exists: boolean; items: DocItem[] } {
  try {
    const data = localStorage.getItem(STORAGE_KEYS.DOCS);
    if (data === null) return { exists: false, items: [] };
    if (!data) return { exists: true, items: [] };
    const parsed = JSON.parse(data) as StoredDocItem[];
    return {
      exists: true,
      items: Array.isArray(parsed) ? deserializeDocsCompact(parsed) : [],
    };
  } catch {
    return { exists: true, items: [] };
  }
}

function orderDocsByIds(items: DocItem[], orderIds: string[]): DocItem[] {
  if (orderIds.length === 0) return items;
  const rank = new Map<string, number>();
  orderIds.forEach((id, idx) => rank.set(id, idx));
  return items.slice().sort((a, b) => {
    const ra = rank.has(a.id) ? rank.get(a.id)! : Number.MAX_SAFE_INTEGER;
    const rb = rank.has(b.id) ? rank.get(b.id)! : Number.MAX_SAFE_INTEGER;
    if (ra !== rb) return ra - rb;
    return b.updatedAt - a.updatedAt;
  });
}

function hashCompactDoc(compact: StoredDocItem): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  const feed = (str: string) => {
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      h1 ^= code;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= code + i;
      h2 = Math.imul(h2, 0x85ebca6b);
    }
    h1 ^= 0xff;
    h1 = Math.imul(h1, 0x01000193);
  };
  feed(compact.id);
  feed(compact.title || '');
  feed(compact.folderId || '');
  feed(String(compact.createdAt));
  feed(String(compact.updatedAt));
  feed(compact.starred ? '1' : '0');
  feed(compact.trashed ? '1' : '0');
  feed(compact.content || '');
  const gs = compact.githubSync;
  if (gs) {
    feed(gs.owner || '');
    feed(gs.repo || '');
    feed(gs.branch || '');
    feed(gs.path || '');
    feed(gs.lastSyncedSha || '');
    feed(String(gs.lastSyncedAt || 0));
    feed(gs.provider || '');
    feed(gs.apiBase || '');
    feed(gs.htmlUrl || '');
    feed(gs.customPath ? '1' : '0');
    feed(gs.__sameAsContent ? 'S' : gs.lastSyncedContent || '');
  }
  return `${(compact.content || '').length}:${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}`;
}

function estimateCompactDocBytes(compact: StoredDocItem): number {
  const gs = compact.githubSync;
  return (
    (compact.id.length +
      (compact.title?.length || 0) +
      (compact.content?.length || 0) +
      (gs?.lastSyncedContent?.length || 0) +
      (gs?.path?.length || 0) +
      (gs?.htmlUrl?.length || 0) +
      160) *
    2
  );
}

function readPendingSafetyDraft(): { doc: DocItem; savedAt: number } | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.PENDING_DRAFT);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { doc?: StoredDocItem; savedAt?: number };
    if (!parsed?.doc?.id || typeof parsed.doc.content !== 'string') return null;
    const [restored] = deserializeDocsCompact([parsed.doc]);
    return {
      doc: restored,
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : restored.updatedAt || 0,
    };
  } catch {
    return null;
  }
}

function clearPendingSafetyDraft(docId?: string): void {
  try {
    if (!docId) {
      localStorage.removeItem(STORAGE_KEYS.PENDING_DRAFT);
      return;
    }
    const existing = readPendingSafetyDraft();
    if (!existing || existing.doc.id === docId) {
      localStorage.removeItem(STORAGE_KEYS.PENDING_DRAFT);
    }
  } catch {
    // ignore
  }
}

function enqueueDocsSyncToIdb(
  nextDocs: DocItem[],
  forceAll = false,
  expectedEpoch = storageEpoch
): Promise<boolean> {
  const jobDocs = nextDocs.slice();
  let okResult = true;
  const job = docsWriteChain.then(async () => {
    if (expectedEpoch !== storageEpoch) {
      okResult = false;
      return;
    }
    const putRecords: StoredDocItem[] = [];
    const stagedRefs: Array<{ doc: DocItem; hash: string; bytes: number }> = [];
    const nextIds = new Set<string>();

    for (const doc of jobDocs) {
      nextIds.add(doc.id);
      if (!forceAll && docsPersistedRefById.get(doc.id) === doc) {
        continue;
      }
      const compact = serializeDocCompact(doc);
      const hash = hashCompactDoc(compact);
      if (!forceAll && docsPersistedHashMap.get(doc.id) === hash) {
        // Content identical; cache reference so future checks stay O(1)
        docsPersistedRefById.set(doc.id, doc);
        continue;
      }
      putRecords.push(compact);
      stagedRefs.push({ doc, hash, bytes: estimateCompactDocBytes(compact) });
    }

    const deleteIds: string[] = [];
    for (const prevId of docsPersistedHashMap.keys()) {
      if (!nextIds.has(prevId)) deleteIds.push(prevId);
    }

    const orderIds = jobDocs.map((d) => d.id);
    const orderJson = JSON.stringify(orderIds);
    const shouldWriteOrder = forceAll || orderJson !== docsPersistedOrderJson;

    if (putRecords.length === 0 && deleteIds.length === 0 && !shouldWriteOrder) {
      okResult = true;
      return;
    }

    okResult = await idbCommitDocDelta(
      putRecords,
      deleteIds,
      shouldWriteOrder ? orderIds : undefined
    );

    if (expectedEpoch !== storageEpoch) {
      return;
    }

    // ONLY commit persisted tracking maps AFTER IndexedDB tx.oncomplete succeeds!
    if (okResult) {
      for (const item of stagedRefs) {
        docsPersistedRefById.set(item.doc.id, item.doc);
        docsPersistedHashMap.set(item.doc.id, item.hash);
        docsPersistedBytesMap.set(item.doc.id, item.bytes);
      }
      for (const delId of deleteIds) {
        docsPersistedRefById.delete(delId);
        docsPersistedHashMap.delete(delId);
        docsPersistedBytesMap.delete(delId);
      }
      if (shouldWriteOrder) {
        docsPersistedOrderJson = orderJson;
      }
      // Clear transient close-time safety draft if its doc has now been durably committed
      const pending = readPendingSafetyDraft();
      if (pending) {
        const committed = jobDocs.find((d) => d.id === pending.doc.id);
        if (!committed || committed.updatedAt >= pending.doc.updatedAt) {
          clearPendingSafetyDraft();
        }
      }
    } else {
      emitStorageError('文档写入本地数据库失败，请检查浏览器存储空间并及时备份或同步');
    }
  });
  docsWriteChain = job.catch(() => {});
  return job.then(() => okResult);
}

async function hydrateDocsInternal(): Promise<DocItem[]> {
  if (docsHydrationPromise) return docsHydrationPromise;
  const myEpoch = storageEpoch;
  docsHydrationPromise = (async () => {
    const legacy = readLegacyDocsFromLocalStorage();
    const pendingDraft = readPendingSafetyDraft();
    const db = await openSnapshotDb();

    if (myEpoch !== storageEpoch) {
      return docsCache || [];
    }

    if (!db) {
      docsUsingIdb = false;
      if (docsCache === null) {
        if (legacy.exists && legacy.items.length > 0) {
          docsCache = legacy.items;
        } else {
          docsCache = INITIAL_DOCS;
          try {
            localStorage.setItem(
              STORAGE_KEYS.DOCS,
              JSON.stringify(serializeDocsCompact(INITIAL_DOCS))
            );
          } catch {
            emitStorageError('浏览器不支持 IndexedDB 且 localStorage 写入失败');
          }
        }
      }
      docsHydrated = true;
      notifyDocsListeners();
      return docsCache;
    }

    const [rawDbDocs, orderMeta] = await Promise.all([
      new Promise<StoredDocItem[]>((resolve) => {
        try {
          const tx = db.transaction(DOCS_STORE_NAME, 'readonly');
          const req = tx.objectStore(DOCS_STORE_NAME).getAll();
          req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
          req.onerror = () => resolve([]);
        } catch {
          resolve([]);
        }
      }),
      new Promise<string[]>((resolve) => {
        try {
          const tx = db.transaction(META_STORE_NAME, 'readonly');
          const req = tx.objectStore(META_STORE_NAME).get(DOC_ORDER_META_KEY);
          req.onsuccess = () => {
            const ids = req.result?.ids;
            resolve(Array.isArray(ids) ? ids : []);
          };
          req.onerror = () => resolve([]);
        } catch {
          resolve([]);
        }
      }),
    ]);

    if (myEpoch !== storageEpoch) {
      return docsCache || [];
    }

    const dbDocs = orderDocsByIds(deserializeDocsCompact(rawDbDocs), orderMeta);

    let resolvedDocs: DocItem[];
    let needsFullWrite = false;

    if (docsEditedBeforeHydration && docsCache) {
      resolvedDocs = docsCache;
      needsFullWrite = true;
    } else if (dbDocs.length > 0) {
      if (legacy.exists && legacy.items.length > 0) {
        const dbIds = new Set(dbDocs.map((d) => d.id));
        const missingFromDb = legacy.items.filter((d) => !dbIds.has(d.id));
        resolvedDocs = missingFromDb.length > 0 ? [...dbDocs, ...missingFromDb] : dbDocs;
        needsFullWrite = missingFromDb.length > 0;
      } else {
        resolvedDocs = dbDocs;
      }
    } else if (legacy.exists && legacy.items.length > 0) {
      resolvedDocs = legacy.items;
      needsFullWrite = true;
    } else {
      resolvedDocs = INITIAL_DOCS;
      needsFullWrite = INITIAL_DOCS.length > 0;
    }

    // Recover transient safety draft if page closed before async IDB write finished
    if (pendingDraft) {
      const idx = resolvedDocs.findIndex((d) => d.id === pendingDraft.doc.id);
      if (idx >= 0) {
        const existing = resolvedDocs[idx];
        if (
          pendingDraft.doc.updatedAt > existing.updatedAt ||
          (pendingDraft.doc.updatedAt === existing.updatedAt &&
            pendingDraft.doc.content !== existing.content)
        ) {
          resolvedDocs = resolvedDocs.slice();
          resolvedDocs[idx] = pendingDraft.doc;
          needsFullWrite = true;
        }
      } else {
        resolvedDocs = [pendingDraft.doc, ...resolvedDocs];
        needsFullWrite = true;
      }
    }

    // Seed baseline persisted maps strictly from what actually came out of DB
    const dbRefMap = new Map<string, DocItem>();
    const dbHashMap = new Map<string, string>();
    const dbBytesMap = new Map<string, number>();
    for (const d of dbDocs) {
      const compact = serializeDocCompact(d);
      dbRefMap.set(d.id, d);
      dbHashMap.set(d.id, hashCompactDoc(compact));
      dbBytesMap.set(d.id, estimateCompactDocBytes(compact));
    }
    docsPersistedRefById = dbRefMap;
    docsPersistedHashMap = dbHashMap;
    docsPersistedBytesMap = dbBytesMap;
    docsPersistedOrderJson = JSON.stringify(dbDocs.map((d) => d.id));

    docsCache = resolvedDocs;
    docsUsingIdb = true;
    docsHydrated = true;

    const ok = await enqueueDocsSyncToIdb(resolvedDocs, needsFullWrite, myEpoch);
    if (myEpoch !== storageEpoch) {
      return docsCache || [];
    }
    if (ok) {
      if (legacy.exists) {
        try {
          localStorage.removeItem(STORAGE_KEYS.DOCS);
        } catch {
          // ignore
        }
      }
      if (pendingDraft) {
        clearPendingSafetyDraft();
      }
    }

    notifyDocsListeners();
    return resolvedDocs;
  })();
  return docsHydrationPromise;
}

export interface StorageUsageBreakdown {
  usedKb: number;
  percent: number;
  localDocsKb: number;
  largestLocalKey: string;
  largestLocalKb: number;
  docsKb: number;
  docsLogicalKb: number;
  docsCount: number;
  docsInIdb: boolean;
  snapshotsKb: number;
  snapshotsLogicalKb: number;
  snapshotsCount: number;
  autoSnapshotsCount: number;
}

export const StorageService = {
  subscribeStorageError(listener: (message: string) => void): () => void {
    storageErrorListeners.add(listener);
    return () => {
      storageErrorListeners.delete(listener);
    };
  },

  isDocPersisted(doc: DocItem): boolean {
    if (!docsUsingIdb) return true;
    return docsPersistedRefById.get(doc.id) === doc;
  },

  savePendingDraft(doc: DocItem | null): void {
    if (!doc) {
      clearPendingSafetyDraft();
      return;
    }
    try {
      const compact = serializeDocCompact(doc);
      if (estimateCompactDocBytes(compact) > MAX_PENDING_DRAFT_BYTES) {
        // Never risk blowing the 5MB localStorage quota with huge base64-heavy drafts
        return;
      }
      const payload = JSON.stringify({ doc: compact, savedAt: Date.now() });
      if (payload.length * 2 > MAX_PENDING_DRAFT_BYTES) return;
      localStorage.setItem(STORAGE_KEYS.PENDING_DRAFT, payload);
    } catch {
      // ignore transient fallback errors
    }
  },

  deleteAgentCmdsForDocs(docIds: string[]): void {
    if (docIds.length === 0) return;
    for (const id of docIds) {
      try {
        localStorage.removeItem(`${AGENT_CMDS_PREFIX}${id}`);
      } catch {
        // ignore
      }
    }
  },

  hasLegacyDocs(): boolean {
    try {
      return localStorage.getItem(STORAGE_KEYS.DOCS) !== null;
    } catch {
      return false;
    }
  },

  isDocsHydrated(): boolean {
    return docsHydrated;
  },

  subscribeDocs(listener: (items: DocItem[]) => void): () => void {
    docsListeners.add(listener);
    return () => {
      docsListeners.delete(listener);
    };
  },

  hydrateDocs(): Promise<DocItem[]> {
    return hydrateDocsInternal();
  },

  getDocs(): DocItem[] {
    if (docsCache !== null) {
      return docsCache;
    }
    const legacy = readLegacyDocsFromLocalStorage();
    if (legacy.exists && legacy.items.length > 0) {
      docsCache = legacy.items;
      return docsCache;
    }
    return [];
  },

  saveDocs(docs: DocItem[]): void {
    docsCache = docs;
    if (!docsHydrated) {
      docsEditedBeforeHydration = true;
      return;
    }
    if (docsUsingIdb) {
      void enqueueDocsSyncToIdb(docs, false, storageEpoch);
      return;
    }
    try {
      localStorage.setItem(STORAGE_KEYS.DOCS, JSON.stringify(serializeDocsCompact(docs)));
    } catch (e) {
      console.error('Failed to save docs to localStorage', e);
      emitStorageError('浏览器 localStorage 空间不足，文档保存失败，请立即导出备份');
    }
  },

  getFolders(): FolderItem[] {
    try {
      const data = localStorage.getItem(STORAGE_KEYS.FOLDERS);
      if (!data) {
        if (INITIAL_FOLDERS.length > 0) {
          this.saveFolders(INITIAL_FOLDERS);
        }
        return INITIAL_FOLDERS;
      }
      return JSON.parse(data);
    } catch {
      return INITIAL_FOLDERS;
    }
  },

  saveFolders(folders: FolderItem[]): void {
    try {
      localStorage.setItem(STORAGE_KEYS.FOLDERS, JSON.stringify(folders));
    } catch (e) {
      console.error('Failed to save folders', e);
      emitStorageError('目录结构保存失败，请检查浏览器存储空间');
    }
  },

  getSettings(): EditorSettings {
    try {
      const data = localStorage.getItem(STORAGE_KEYS.SETTINGS);
      if (!data) return DEFAULT_SETTINGS;
      return { ...DEFAULT_SETTINGS, ...JSON.parse(data) };
    } catch {
      return DEFAULT_SETTINGS;
    }
  },

  saveSettings(settings: EditorSettings): void {
    try {
      localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(settings));
    } catch (e) {
      console.error('Failed to save settings', e);
    }
  },

  getActiveDocId(): string {
    try {
      return localStorage.getItem(STORAGE_KEYS.ACTIVE_DOC_ID) || 'doc-welcome';
    } catch {
      return 'doc-welcome';
    }
  },

  saveActiveDocId(id: string): void {
    try {
      localStorage.setItem(STORAGE_KEYS.ACTIVE_DOC_ID, id);
    } catch {
      // ignore privacy/quota errors on tiny active-id pref
    }
  },

  subscribeSnapshots(listener: (items: SnapshotItem[]) => void): () => void {
    snapshotListeners.add(listener);
    return () => {
      snapshotListeners.delete(listener);
    };
  },

  isSnapshotsHydrated(): boolean {
    return snapshotHydrated;
  },

  hydrateSnapshots(): Promise<SnapshotItem[]> {
    return hydrateSnapshotsInternal();
  },

  getSnapshots(docId?: string): SnapshotItem[] {
    const list = ensureSnapshotCacheSync();
    if (docId) {
      return list.filter((s) => s.docId === docId);
    }
    return list.slice();
  },

  addSnapshot(
    snapshot: Omit<SnapshotItem, 'id' | 'timestamp'>,
    options?: { allowDuplicate?: boolean }
  ): SnapshotItem {
    const list = ensureSnapshotCacheSync();
    // Strict byte-exact deduplication across all snapshot kinds against the latest entry for this doc
    const latestForDoc = list.find((s) => s.docId === snapshot.docId);
    const kind = snapshot.kind ?? 'manual';
    if (!options?.allowDuplicate && latestForDoc && latestForDoc.content === snapshot.content) {
      if (
        kind === 'manual' &&
        (latestForDoc.kind !== 'manual' ||
          latestForDoc.note !== snapshot.note ||
          latestForDoc.title !== snapshot.title)
      ) {
        const updated: SnapshotItem = {
          ...latestForDoc,
          kind: 'manual',
          note: snapshot.note,
          title: snapshot.title,
        };
        const updatedList = list.map((s) => (s.id === latestForDoc.id ? updated : s));
        snapshotCache = updatedList;
        reencodeAndSyncDocs(new Set([updated.docId]), updatedList, []);
        notifySnapshotListeners();
        return updated;
      }
      return latestForDoc;
    }
    const item: SnapshotItem = {
      ...snapshot,
      kind,
      id: 'snap-' + Date.now() + '-' + Math.random().toString(36).substring(2, 7),
      timestamp: Date.now(),
    };

    const candidates = [item, ...list];
    const { kept, removedIds } = pruneSnapshots(candidates);
    const affectedDocIds = new Set<string>([item.docId]);
    if (removedIds.length > 0) {
      const removedSet = new Set(removedIds);
      for (const s of candidates) {
        if (removedSet.has(s.id)) affectedDocIds.add(s.docId);
      }
    }

    snapshotCache = kept;
    reencodeAndSyncDocs(affectedDocIds, kept, removedIds);
    notifySnapshotListeners();

    return item;
  },

  deleteSnapshot(id: string): void {
    const list = ensureSnapshotCacheSync();
    const target = list.find((s) => s.id === id);
    if (!target) return;
    const kept = list.filter((s) => s.id !== id);
    snapshotCache = kept;
    reencodeAndSyncDocs([target.docId], kept, [id]);
    notifySnapshotListeners();
  },

  deleteSnapshotsForDocs(docIds: string[]): number {
    if (docIds.length === 0) return 0;
    const docSet = new Set(docIds);
    const list = ensureSnapshotCacheSync();
    const removedIds: string[] = [];
    const kept: SnapshotItem[] = [];
    for (const s of list) {
      if (docSet.has(s.docId)) removedIds.push(s.id);
      else kept.push(s);
    }
    if (removedIds.length === 0) return 0;
    snapshotCache = kept;
    for (const id of removedIds) {
      snapshotRecordMap.delete(id);
    }
    void enqueueSnapshotCommit([], removedIds, storageEpoch);
    notifySnapshotListeners();
    return removedIds.length;
  },

  clearAutoSnapshots(): number {
    const list = ensureSnapshotCacheSync();
    const autoIds: string[] = [];
    const affectedDocIds = new Set<string>();
    const kept: SnapshotItem[] = [];
    for (const s of list) {
      if (s.kind === 'auto') {
        autoIds.push(s.id);
        affectedDocIds.add(s.docId);
      } else {
        kept.push(s);
      }
    }
    if (autoIds.length === 0) return 0;
    snapshotCache = kept;
    reencodeAndSyncDocs(affectedDocIds, kept, autoIds);
    notifySnapshotListeners();
    return autoIds.length;
  },

  getStorageUsage(): StorageUsageBreakdown {
    let total = 0;
    let localDocsBytes = 0;
    const groupedBytes = new Map<string, number>();
    for (const key in localStorage) {
      if (Object.prototype.hasOwnProperty.call(localStorage, key)) {
        const bytes = (localStorage[key].length + key.length) * 2;
        total += bytes;
        if (key === STORAGE_KEYS.DOCS) localDocsBytes += bytes;
        const groupKey = key.startsWith(AGENT_CMDS_PREFIX) ? `${AGENT_CMDS_PREFIX}*` : key;
        groupedBytes.set(groupKey, (groupedBytes.get(groupKey) || 0) + bytes);
      }
    }
    let largestLocalKey = '';
    let largestLocalBytes = 0;
    for (const [k, b] of groupedBytes.entries()) {
      if (b > largestLocalBytes) {
        largestLocalBytes = b;
        largestLocalKey = k;
      }
    }

    const activeDocs = docsCache || [];
    let docsCompactBytes = 0;
    let docsLogicalBytes = 0;
    for (const d of activeDocs) {
      const persistedBytes = docsPersistedBytesMap.get(d.id);
      docsCompactBytes +=
        persistedBytes !== undefined
          ? persistedBytes
          : estimateCompactDocBytes(serializeDocCompact(d));
      docsLogicalBytes +=
        (d.content.length +
          d.title.length +
          (d.githubSync?.lastSyncedContent?.length || 0) +
          64) *
        2;
    }

    const snaps = ensureSnapshotCacheSync();
    let snapBytes = 0;
    let snapLogicalBytes = 0;
    let autoSnapshotsCount = 0;
    for (const s of snaps) {
      const fullBytes = estimateFullRecordBytes(s.title, s.note, s.content);
      snapLogicalBytes += fullBytes;
      snapBytes += s.storedBytes ?? fullBytes;
      if (s.kind === 'auto') autoSnapshotsCount++;
    }

    const usedKb = Math.round((total / 1024) * 10) / 10;
    const localDocsKb = Math.round((localDocsBytes / 1024) * 10) / 10;
    const largestLocalKb = Math.round((largestLocalBytes / 1024) * 10) / 10;
    const docsKb = Math.round((docsCompactBytes / 1024) * 10) / 10;
    const docsLogicalKb = Math.round((docsLogicalBytes / 1024) * 10) / 10;
    const snapshotsKb = Math.round((snapBytes / 1024) * 10) / 10;
    const snapshotsLogicalKb = Math.round((snapLogicalBytes / 1024) * 10) / 10;
    const maxKb = 5120; // ~5MB browser localStorage origin limit
    const percent = Math.min(100, Math.round((usedKb / maxKb) * 100));
    return {
      usedKb,
      percent,
      localDocsKb,
      largestLocalKey,
      largestLocalKb,
      docsKb,
      docsLogicalKb,
      docsCount: activeDocs.length,
      docsInIdb: docsUsingIdb && localDocsBytes === 0,
      snapshotsKb,
      snapshotsLogicalKb,
      snapshotsCount: snaps.length,
      autoSnapshotsCount,
    };
  },

  async getBrowserStorageEstimate(): Promise<{ usageMb: number; quotaMb: number } | null> {
    try {
      if (typeof navigator === 'undefined' || !navigator.storage?.estimate) {
        return null;
      }
      const est = await navigator.storage.estimate();
      if (typeof est.usage !== 'number' || typeof est.quota !== 'number') return null;
      return {
        usageMb: Math.round((est.usage / (1024 * 1024)) * 10) / 10,
        quotaMb: Math.round(est.quota / (1024 * 1024)),
      };
    } catch {
      return null;
    }
  },

  /**
   * Wait for all queued IndexedDB doc & snapshot writes to commit before switching workspaces.
   */
  async flushPendingWrites(): Promise<void> {
    await Promise.allSettled([docsWriteChain, snapshotsWriteChain]);
  },

  resetAllData(): void {
    storageEpoch++;
    const myEpoch = storageEpoch;
    try {
      if (IS_DEFAULT_WORKSPACE) {
        const preserveKeys = new Set([
          'stackedit_workspaces_v1',
          'stackedit_active_workspace_id_v1',
          'stackedit_settings_v3',
          'stackedit_github_token_v1',
          'stackedit_github_auth_mode_v1',
          'stackedit_git_provider_v1',
          'stackedit_git_server_url_v1',
          'stackedit_sv_layout',
          'stackedit_sv_ratio',
          'stackedit_sv_scroll_sync',
        ]);
        const toRemove: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (!key) continue;
          if (preserveKeys.has(key)) continue;
          if (key.startsWith('stackedit_ws_')) continue;
          toRemove.push(key);
        }
        for (const key of toRemove) localStorage.removeItem(key);
      } else {
        const wsPrefix = `stackedit_ws_${ACTIVE_WS_ID}_`;
        const toRemove: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (key && key.startsWith(wsPrefix)) toRemove.push(key);
        }
        for (const key of toRemove) localStorage.removeItem(key);
      }
    } catch {
      // ignore
    }
    snapshotHydrationPromise = null;
    snapshotRecordMap.clear();
    snapshotCache = [];
    snapshotHydrated = true;

    docsHydrationPromise = null;
    docsPersistedRefById = new Map();
    docsPersistedHashMap = new Map();
    docsPersistedBytesMap = new Map();
    docsPersistedOrderJson = '';
    docsCache = INITIAL_DOCS;
    docsHydrated = true;
    docsEditedBeforeHydration = false;

    // Serialize resets directly through both write chains so no in-flight write can resurrect old data
    const snapResetJob = snapshotsWriteChain.then(async () => {
      if (myEpoch !== storageEpoch) return;
      await idbClearAllSnapshots();
    });
    snapshotsWriteChain = snapResetJob.catch(() => {});

    const docResetJob = docsWriteChain.then(async () => {
      if (myEpoch !== storageEpoch) return;
      await idbClearDocsAndMeta();
      if (docsUsingIdb) {
        const putRecords = serializeDocsCompact(INITIAL_DOCS);
        const orderIds = INITIAL_DOCS.map((d) => d.id);
        const ok = await idbCommitDocDelta(putRecords, [], orderIds);
        if (ok && myEpoch === storageEpoch) {
          for (let i = 0; i < INITIAL_DOCS.length; i++) {
            const d = INITIAL_DOCS[i];
            const c = putRecords[i];
            docsPersistedRefById.set(d.id, d);
            docsPersistedHashMap.set(d.id, hashCompactDoc(c));
            docsPersistedBytesMap.set(d.id, estimateCompactDocBytes(c));
          }
          docsPersistedOrderJson = JSON.stringify(orderIds);
        }
      } else {
        try {
          localStorage.setItem(
            STORAGE_KEYS.DOCS,
            JSON.stringify(serializeDocsCompact(INITIAL_DOCS))
          );
        } catch {
          emitStorageError('浏览器 localStorage 空间不足，默认文档写入失败');
        }
      }
    });
    docsWriteChain = docResetJob.catch(() => {});

    void clearTikzCache();
    notifySnapshotListeners();
    notifyDocsListeners();
    this.saveFolders(INITIAL_FOLDERS);
    if (IS_DEFAULT_WORKSPACE) {
      this.saveSettings(DEFAULT_SETTINGS);
      this.saveActiveDocId('doc-welcome');
    } else {
      this.saveActiveDocId('');
    }
  },

  async closeConnection(): Promise<void> {
    if (!snapshotDbPromise) return;
    try {
      const db = await snapshotDbPromise;
      db?.close();
    } catch {
      // ignore
    } finally {
      snapshotDbPromise = null;
    }
  },
};
