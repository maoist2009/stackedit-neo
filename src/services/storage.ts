import { DocItem, FolderItem, SnapshotItem, EditorSettings } from '../types';
import { applyTextDelta, computeTextDelta, estimateDeltaBytes, TextDelta } from './textDelta';

const STORAGE_KEYS = {
  DOCS: 'stackedit_docs_v3',
  FOLDERS: 'stackedit_folders_v3',
  SETTINGS: 'stackedit_settings_v3',
  SNAPSHOTS: 'stackedit_snapshots_v3',
  ACTIVE_DOC_ID: 'stackedit_active_doc_id_v3',
};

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

const SNAPSHOT_DB_NAME = 'stackedit-md-storage';
const SNAPSHOT_DB_VERSION = 2;
const SNAPSHOT_STORE_NAME = 'snapshots';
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

let snapshotDbPromise: Promise<IDBDatabase | null> | null = null;
let snapshotCache: SnapshotItem[] | null = null;
let snapshotRecordMap = new Map<string, StoredSnapshotRecord>();
let snapshotHydrated = false;
let snapshotHydrationPromise: Promise<SnapshotItem[]> | null = null;
const snapshotListeners = new Set<(items: SnapshotItem[]) => void>();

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
      };
      req.onsuccess = () => resolve(req.result);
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

async function idbPutRecords(records: StoredSnapshotRecord[]): Promise<boolean> {
  if (records.length === 0) return true;
  const db = await openSnapshotDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(SNAPSHOT_STORE_NAME, 'readwrite');
      const store = tx.objectStore(SNAPSHOT_STORE_NAME);
      for (const rec of records) {
        store.put(rec);
      }
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function idbDeleteSnapshotIds(ids: string[]): Promise<boolean> {
  if (ids.length === 0) return true;
  const db = await openSnapshotDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(SNAPSHOT_STORE_NAME, 'readwrite');
      const store = tx.objectStore(SNAPSHOT_STORE_NAME);
      for (const id of ids) {
        store.delete(id);
      }
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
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
    } catch {
      resolve();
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

  void (async () => {
    if (dirtyRecords.length > 0) {
      await idbPutRecords(dirtyRecords);
    }
    if (deletedIds.length > 0) {
      await idbDeleteSnapshotIds(deletedIds);
    }
  })();
}

async function hydrateSnapshotsInternal(): Promise<SnapshotItem[]> {
  if (snapshotHydrationPromise) return snapshotHydrationPromise;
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
      let ok = true;
      if (finalDirty.length > 0) {
        ok = await idbPutRecords(finalDirty);
      }
      if (removedIds.length > 0) {
        await idbDeleteSnapshotIds(removedIds);
      }
      if (ok && legacy.length > 0) {
        try {
          localStorage.removeItem(STORAGE_KEYS.SNAPSHOTS);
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

function serializeDocsCompact(docs: DocItem[]): StoredDocItem[] {
  return docs.map((doc) => {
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
  });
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

export interface StorageUsageBreakdown {
  usedKb: number;
  percent: number;
  docsKb: number;
  snapshotsKb: number;
  snapshotsLogicalKb: number;
  snapshotsCount: number;
  autoSnapshotsCount: number;
}

export const StorageService = {
  getDocs(): DocItem[] {
    try {
      const data = localStorage.getItem(STORAGE_KEYS.DOCS);
      if (!data) {
        this.saveDocs(DEFAULT_DOCUMENTS);
        return DEFAULT_DOCUMENTS;
      }
      const parsed = JSON.parse(data) as StoredDocItem[];
      return Array.isArray(parsed) ? deserializeDocsCompact(parsed) : DEFAULT_DOCUMENTS;
    } catch {
      return DEFAULT_DOCUMENTS;
    }
  },

  saveDocs(docs: DocItem[]): void {
    try {
      localStorage.setItem(STORAGE_KEYS.DOCS, JSON.stringify(serializeDocsCompact(docs)));
    } catch (e) {
      console.error('Failed to save docs to localStorage', e);
    }
  },

  getFolders(): FolderItem[] {
    try {
      const data = localStorage.getItem(STORAGE_KEYS.FOLDERS);
      if (!data) {
        this.saveFolders(DEFAULT_FOLDERS);
        return DEFAULT_FOLDERS;
      }
      return JSON.parse(data);
    } catch {
      return DEFAULT_FOLDERS;
    }
  },

  saveFolders(folders: FolderItem[]): void {
    try {
      localStorage.setItem(STORAGE_KEYS.FOLDERS, JSON.stringify(folders));
    } catch (e) {
      console.error('Failed to save folders', e);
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
    return localStorage.getItem(STORAGE_KEYS.ACTIVE_DOC_ID) || 'doc-welcome';
  },

  saveActiveDocId(id: string): void {
    localStorage.setItem(STORAGE_KEYS.ACTIVE_DOC_ID, id);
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
    void idbDeleteSnapshotIds(removedIds);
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
    let docsBytes = 0;
    for (const key in localStorage) {
      if (Object.prototype.hasOwnProperty.call(localStorage, key)) {
        const bytes = (localStorage[key].length + key.length) * 2;
        total += bytes;
        if (key === STORAGE_KEYS.DOCS) docsBytes += bytes;
      }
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
    const docsKb = Math.round((docsBytes / 1024) * 10) / 10;
    const snapshotsKb = Math.round((snapBytes / 1024) * 10) / 10;
    const snapshotsLogicalKb = Math.round((snapLogicalBytes / 1024) * 10) / 10;
    const maxKb = 5120; // ~5MB browser localStorage origin limit
    const percent = Math.min(100, Math.round((usedKb / maxKb) * 100));
    return {
      usedKb,
      percent,
      docsKb,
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

  resetAllData(): void {
    localStorage.clear();
    snapshotRecordMap.clear();
    snapshotCache = [];
    snapshotHydrated = true;
    void idbClearAllSnapshots();
    notifySnapshotListeners();
    this.saveDocs(DEFAULT_DOCUMENTS);
    this.saveFolders(DEFAULT_FOLDERS);
    this.saveSettings(DEFAULT_SETTINGS);
    this.saveActiveDocId('doc-welcome');
  },
};
