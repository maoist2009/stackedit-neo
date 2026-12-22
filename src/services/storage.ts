import { DocItem, FolderItem, SnapshotItem, EditorSettings } from '../types';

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
  autoSaveInterval: 1,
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

export const StorageService = {
  getDocs(): DocItem[] {
    try {
      const data = localStorage.getItem(STORAGE_KEYS.DOCS);
      if (!data) {
        this.saveDocs(DEFAULT_DOCUMENTS);
        return DEFAULT_DOCUMENTS;
      }
      return JSON.parse(data);
    } catch {
      return DEFAULT_DOCUMENTS;
    }
  },

  saveDocs(docs: DocItem[]): void {
    try {
      localStorage.setItem(STORAGE_KEYS.DOCS, JSON.stringify(docs));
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

  getSnapshots(docId?: string): SnapshotItem[] {
    try {
      const data = localStorage.getItem(STORAGE_KEYS.SNAPSHOTS);
      const list: SnapshotItem[] = data ? JSON.parse(data) : [];
      if (docId) {
        return list.filter((s) => s.docId === docId).sort((a, b) => b.timestamp - a.timestamp);
      }
      return list.sort((a, b) => b.timestamp - a.timestamp);
    } catch {
      return [];
    }
  },

  addSnapshot(snapshot: Omit<SnapshotItem, 'id' | 'timestamp'>): SnapshotItem {
    const list = this.getSnapshots();
    const kind = snapshot.kind ?? 'manual';
    const item: SnapshotItem = {
      ...snapshot,
      kind,
      id: 'snap-' + Date.now() + '-' + Math.random().toString(36).substring(2, 7),
      timestamp: Date.now(),
    };

    const MAX_AUTO_PER_DOC = 25;
    const MAX_TOTAL_SNAPSHOTS = 180;

    // Prune excess auto-history snapshots for the same doc first (keeping manual/backup untouched)
    let autoCountForDoc = 0;
    let updated = [item, ...list].filter((s) => {
      if (s.docId === item.docId && s.kind === 'auto') {
        autoCountForDoc++;
        return autoCountForDoc <= MAX_AUTO_PER_DOC;
      }
      return true;
    });

    // If still above total limit, evict oldest 'auto' snapshots first, then oldest overall
    while (updated.length > MAX_TOTAL_SNAPSHOTS) {
      let dropIdx = -1;
      for (let i = updated.length - 1; i >= 0; i--) {
        if (updated[i].kind === 'auto') {
          dropIdx = i;
          break;
        }
      }
      if (dropIdx === -1) {
        dropIdx = updated.length - 1;
      }
      updated.splice(dropIdx, 1);
    }

    const persistWithQuotaFallback = (items: SnapshotItem[]) => {
      let candidate = items;
      for (let attempt = 0; attempt < 6; attempt++) {
        try {
          localStorage.setItem(STORAGE_KEYS.SNAPSHOTS, JSON.stringify(candidate));
          return;
        } catch (e) {
          // Drop oldest auto snapshots first on storage quota pressure
          const next = candidate.slice();
          let removed = false;
          for (let i = next.length - 1; i >= 1; i--) {
            if (next[i].kind === 'auto') {
              next.splice(i, 1);
              removed = true;
              break;
            }
          }
          if (!removed) {
            if (next.length > 10) {
              next.length = Math.max(10, Math.floor(next.length * 0.75));
            } else {
              console.error('Failed to add snapshot', e);
              return;
            }
          }
          candidate = next;
        }
      }
    };

    persistWithQuotaFallback(updated);
    return item;
  },

  deleteSnapshot(id: string): void {
    const list = this.getSnapshots();
    const updated = list.filter((s) => s.id !== id);
    localStorage.setItem(STORAGE_KEYS.SNAPSHOTS, JSON.stringify(updated));
  },

  getStorageUsage(): { usedKb: number; percent: number } {
    let total = 0;
    for (const key in localStorage) {
      if (Object.prototype.hasOwnProperty.call(localStorage, key)) {
        total += (localStorage[key].length + key.length) * 2;
      }
    }
    const usedKb = Math.round((total / 1024) * 10) / 10;
    const maxKb = 5120; // 5MB standard localStorage
    const percent = Math.min(100, Math.round((usedKb / maxKb) * 100));
    return { usedKb, percent };
  },

  resetAllData(): void {
    localStorage.clear();
    this.saveDocs(DEFAULT_DOCUMENTS);
    this.saveFolders(DEFAULT_FOLDERS);
    this.saveSettings(DEFAULT_SETTINGS);
    this.saveActiveDocId('doc-welcome');
  }
};
