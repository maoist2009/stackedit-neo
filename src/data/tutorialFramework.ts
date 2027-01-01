import { DocItem, FolderItem } from '../types';

export const ONBOARDING_STORAGE_KEY = 'stackedit_onboarding_v1';

export type TutorialTrackId = 'basics' | 'authoring' | 'workflow';

export type TutorialQuickAction =
  | 'open-doc'
  | 'open-git'
  | 'open-workspace'
  | 'open-agent'
  | 'open-shortcuts'
  | 'open-new-doc';

export interface TutorialTrack {
  id: TutorialTrackId;
  order: string;
  title: string;
  folderId: string;
  folderName: string;
  summary: string;
}

export interface TutorialLesson {
  id: string;
  docId: string;
  trackId: TutorialTrackId;
  chapter: string;
  title: string;
  shortTitle: string;
  duration: string;
  summary: string;
  highlights: string[];
  sampleLabel: string;
  sampleCode: string;
  actionLabel?: string;
  quickAction?: TutorialQuickAction;
  content: string;
}

export interface OnboardingState {
  seen: boolean;
  completedLessons: string[];
  completedChecklist: string[];
  dismissedAt?: number;
}

export const DEFAULT_ONBOARDING_STATE: OnboardingState = {
  seen: false,
  completedLessons: [],
  completedChecklist: [],
};

export function loadOnboardingState(): OnboardingState {
  try {
    const raw = localStorage.getItem(ONBOARDING_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_ONBOARDING_STATE };
    const parsed = JSON.parse(raw) as Partial<OnboardingState>;
    return {
      seen: Boolean(parsed.seen),
      completedLessons: Array.isArray(parsed.completedLessons)
        ? parsed.completedLessons.filter((x): x is string => typeof x === 'string')
        : [],
      completedChecklist: Array.isArray(parsed.completedChecklist)
        ? parsed.completedChecklist.filter((x): x is string => typeof x === 'string')
        : [],
      dismissedAt: typeof parsed.dismissedAt === 'number' ? parsed.dismissedAt : undefined,
    };
  } catch {
    return { ...DEFAULT_ONBOARDING_STATE };
  }
}

export function saveOnboardingState(next: OnboardingState): void {
  try {
    localStorage.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

export const TUTORIAL_TRACKS: TutorialTrack[] = [
  {
    id: 'basics',
    order: '01',
    title: '入门与基础',
    folderId: 'folder-guides',
    folderName: '入门与教程',
    summary: '熟悉经典的左文件树、中编辑区、右大纲菜单三栏布局，掌握写作模式与本地安全存储。',
  },
  {
    id: 'authoring',
    order: '02',
    title: '进阶排版与绘图',
    folderId: 'folder-tech',
    folderName: '排版与绘图',
    summary: '直接在纯文本里编写 LaTeX 公式、Mermaid 流程图、代码高亮与 TikZ 矢量图。',
  },
  {
    id: 'workflow',
    order: '03',
    title: '同步、协作与效率',
    folderId: 'folder-workflow',
    folderName: '同步与效率',
    summary: '按工作区隔离 Git 授权、开启端到端加密、生成分享链接，以及使用 AI 指令精准替换。',
  },
];

export const TUTORIAL_LESSONS: TutorialLesson[] = [
  {
    id: 'lesson-welcome',
    docId: 'doc-welcome',
    trackId: 'basics',
    chapter: '01',
    title: '快速上手与界面总览',
    shortTitle: '快速上手',
    duration: '2 分钟',
    summary: '认识 StackEdit 风格的经典三栏布局，以及文档从创建、编辑到导出和同步的完整路径。',
    highlights: [
      '左侧栏管理文件夹、收藏、全文搜索与回收站，点击左上角菜单随时收起专注写作。',
      '中间编辑区支持即时渲染、所见即所得与分屏双栏预览，顶栏可一键切换。',
      '右侧栏集合大纲导航、Git/本地双层历史、导出打印、设置与存储空间统计。',
    ],
    sampleLabel: '界面结构',
    sampleCode: `左侧边栏  文档树 / 文件夹 / 搜索 / 回收站
中间画布  即时渲染 · 所见即所得 · 分屏双栏预览
右侧边栏  自动大纲 · 提交历史 · 导出与设置`,
    actionLabel: '在编辑器中打开',
    quickAction: 'open-doc',
    content: `# 欢迎使用 StackEdit MD 编辑器

这是一款遵循 **StackEdit** 经典三栏工作流打造的本地优先 Markdown 编辑器，基于 **Vditor** 渲染引擎构建，支持离线运行与多工作区管理。

---

## 一、认识三栏布局

1. **左侧边栏（文件浏览器）**
   - 创建、重命名、移动或复制文件夹与文档。
   - 使用标星收藏、目录总览、回收站以及跨文档全局搜索。
   - 点击左上角菜单图标或按 \`Ctrl/Cmd + Shift + E\` 随时展开或收起。

2. **中间画布（写作区）**
   - 点击顶部标题即可直接重命名当前文档。
   - 默认每处修改都会自动防抖保存至本地 **IndexedDB**，无需担心误关页面。
   - 支持直接粘贴图片、Markdown 表格、数学公式与矢量代码块。

3. **右侧边栏（大纲、历史与菜单）**
   - **大纲**：根据 \`#\` / \`##\` 标题自动生成层级目录并统计每节字数。
   - **历史**：查看本地自动/手动快照，以及绑定仓库后的 Git 提交记录对比。
   - **菜单**：导出 Markdown / HTML / PDF、导入备份 JSON、调整字体主题与查看存储占用。

---

## 二、推荐的第一步

- 在左侧边栏打开 \`入门与教程\` 里的后续章节，按需熟悉快捷键与备份机制。
- 需要跨设备保存时，点击顶栏 **Git同步** 绑定自己的仓库（支持 GitHub、GHE 与 Gitea）。
- 随时可以通过右侧栏 **菜单 → 使用指引与教程** 重新打开首开指引页面。

祝你写作顺畅、思路清晰。
`,
  },
  {
    id: 'lesson-modes',
    docId: 'doc-modes',
    trackId: 'basics',
    chapter: '02',
    title: '写作模式与快捷键',
    shortTitle: '模式与快捷键',
    duration: '2 分钟',
    summary: '根据写作阶段在即时渲染、所见即所得与分屏双栏之间自由切换，并掌握高频快捷键。',
    highlights: [
      '即时渲染（IR）：光标所在行显示 Markdown 语法，其余区域直接呈现排版结果。',
      '所见即所得（WYSIWYG）：隐藏标记符号，适合纯文本起草和粘贴富文本内容。',
      '分屏双栏（SV）：左源码右预览，支持拖拽中轴比例与只看源码/只看预览切换。',
    ],
    sampleLabel: '常用快捷键',
    sampleCode: `Ctrl/Cmd + F           本文查找        Ctrl/Cmd + H           本文替换
Ctrl/Cmd + Shift + F   全局跨文档搜索  Ctrl/Cmd + Shift + H   全局跨文档替换
Ctrl/Cmd + S           手动存快照      Ctrl/Cmd + Shift + E   显隐左侧栏`,
    actionLabel: '查看完整快捷键',
    quickAction: 'open-shortcuts',
    content: `# 写作模式与快捷键

不同阶段适合不同的编辑视图，顶栏中间可随时切换三种模式，无需重新加载文档。

## 1. 三种编辑模式

| 模式 | 适合场景 | 特点 |
| :--- | :--- | :--- |
| **即时渲染 (IR)** | 日常 Markdown 写作 | 默认模式，兼顾源码控制感与排版可读性 |
| **所见即所得 (WYSIWYG)** | 长文润色、表格与列表编辑 | 像普通文档软件一样直接排版 |
| **分屏预览 (SV)** | 校对公式、复杂图表与精确源码 | 左源码右预览，中轴可拖拽调整分屏比例 |

## 2. 高频快捷键

| 功能 | Windows / Linux | macOS |
| :--- | :--- | :--- |
| **本文查找 / 替换** | \`Ctrl + F\` / \`Ctrl + H\` | \`Cmd + F\` / \`Cmd + H\` |
| **全局跨文档搜索 / 替换** | \`Ctrl + Shift + F\` / \`Ctrl + Shift + H\` | \`Cmd + Shift + F\` / \`Cmd + Shift + H\` |
| **手动保存版本快照** | \`Ctrl + S\` | \`Cmd + S\` |
| **切换左侧文件栏** | \`Ctrl + Shift + E\` | \`Cmd + Shift + E\` |
| **加粗 / 斜体 / 删除线** | \`Ctrl + B\` / \`Ctrl + I\` / \`Ctrl + Shift + X\` | \`Cmd + B\` / \`Cmd + I\` / \`Cmd + Shift + X\` |
| **插入链接 / 代码块** | \`Ctrl + K\` / \`Ctrl + Shift + C\` | \`Cmd + K\` / \`Cmd + Shift + C\` |

## 3. 排版偏好

打开右侧栏 **菜单 → 编辑器设置**，可以继续调整：

- 正文字体（无衬线 / 等宽 / 衬线）、字号与行高。
- 代码块高亮主题（GitHub、Monokai、Dracula 等）。
- 打字机居中滚动、宽屏阅读、自动中英文空格与全文搜索索引开关。
`,
  },
  {
    id: 'lesson-storage',
    docId: 'doc-storage',
    trackId: 'basics',
    chapter: '03',
    title: '本地存储、历史与备份',
    shortTitle: '存储与备份',
    duration: '3 分钟',
    summary: '了解文档如何离线存储在 IndexedDB，如何用增量快照回滚版本，以及公共设备清理方式。',
    highlights: [
      '文档正文、增量快照与全文搜索索引均保存在浏览器 IndexedDB 中，不再挤占 5 MB localStorage 配额。',
      '编辑时会自动记录增量历史快照，按 Ctrl/Cmd+S 可随时创建带备注的手动快照。',
      '支持导入导出 StackEdit 备份 JSON；在公共设备上可通过工作区管理彻底清空本机数据。',
    ],
    sampleLabel: '备份与导出路径',
    sampleCode: `导出单篇   右侧菜单 → 导出与打印（.md / .html / 打印 PDF）
全量备份   右侧菜单 → 导出全部工作区（.json）
恢复备份   右侧菜单 → 导入与备份（支持合并或覆盖）
历史回溯   右侧栏「历史」→ 本地快照 / Git 提交对比`,
    actionLabel: '在编辑器中打开',
    quickAction: 'open-doc',
    content: `# 本地存储、历史与备份

本应用采用本地优先架构，你的草稿在断网时同样安全可用。

## 1. 数据存放在哪里？

- **IndexedDB**：存放全部文档正文、历史版本快照、TikZ 编译缓存与中英文分离搜索索引。
- **localStorage**：仅保存轻量的编辑器偏好、工作区元数据与本地授权配置。
- **离线运行**：支持安装为独立桌面或移动应用（PWA），无网络时也能直接打开并继续写作。

## 2. 双层历史与版本对比

打开右侧栏的 **历史** 标签页：

1. **本地快照**：编辑过程中自动保存增量版本（采用关键帧 + 差异链压缩），也可随时按 \`Ctrl/Cmd + S\` 创建手动快照。
2. **Git 提交历史**：文档绑定远程仓库后，可直接在侧边栏浏览远端提交并逐行对比差异。

## 3. 导入、导出与迁移

- **导出单篇**：支持纯文本 \`.md\`、自带排版与矢量图的独立 \`.html\` 以及浏览器打印 / 另存为 PDF。
- **工作区 JSON 备份**：在 **右侧菜单 → 导出与打印** 一键导出全部目录和文档。
- **兼容 StackEdit**：在 **右侧菜单 → 导入与备份** 可选择合并或覆盖导入 StackEdit v5 及本应用导出的 JSON 文件。

## 4. 公共设备安全清理

如果曾在公用电脑登录过 Git 令牌或解锁过加密空间，离开前请打开 **工作区管理**，使用 **彻底清空本机数据** 清除所有本地令牌、加密密钥、文档缓存和索引。
`,
  },
  {
    id: 'lesson-math',
    docId: 'doc-math',
    trackId: 'authoring',
    chapter: '04',
    title: '数学公式 (LaTeX / KaTeX)',
    shortTitle: '数学公式',
    duration: '2 分钟',
    summary: '使用内置 KaTeX 引擎渲染行内公式、多行对齐方程组、矩阵与微积分符号。',
    highlights: [
      '用单个美元符号 `$...$` 包裹行内公式，用双美元符号 `$$...$$` 书写居中块级公式。',
      '支持 aligned 多行对齐、matrix/pmatrix 矩阵以及 mhchem 化学方程式扩展。',
      '导出 HTML 或打印 PDF 时会保留完整的公式排版效果。',
    ],
    sampleLabel: '公式示例',
    sampleCode: `行内公式：质能方程 $E = mc^2$，欧拉恒等式 $e^{i\\pi} + 1 = 0$

块级公式：
$$
\\int_{-\\infty}^{\\infty} e^{-x^2} dx = \\sqrt{\\pi}
$$`,
    actionLabel: '在编辑器中打开',
    quickAction: 'open-doc',
    content: `# LaTeX 数学公式渲染指南

编辑器内置 **KaTeX** 渲染引擎与 \`mhchem\` 化学公式扩展，支持标准 LaTeX 数学语法。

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
`,
  },
  {
    id: 'lesson-diagrams',
    docId: 'doc-diagrams',
    trackId: 'authoring',
    chapter: '05',
    title: 'Mermaid 图表与思维导图',
    shortTitle: 'Mermaid 图表',
    duration: '2 分钟',
    summary: '用简洁的文本代码绘制流程图、时序图、饼图等常用架构与说明图示。',
    highlights: [
      '使用 `mermaid` 代码围栏即可实时生成矢量图表，无需手动画图。',
      '适合技术方案、业务流程、交互时序和结构化说明文档。',
      '图表随主题自动适配明暗背景，修改文字即可即时刷新。',
    ],
    sampleLabel: '流程图语法',
    sampleCode: `\`\`\`mermaid
graph LR
    A[起草 Markdown] --> B[实时渲染]
    B --> C[Git 仓库同步]
    B --> D[导出 HTML / PDF]
\`\`\``,
    actionLabel: '在编辑器中打开',
    quickAction: 'open-doc',
    content: `# Mermaid 现代图表渲染

直接在代码块中指定语言为 \`mermaid\`，即可把纯文本描述实时渲染为清晰的图表。

## 1. 业务流程图 (Flowchart)

\`\`\`mermaid
graph TD
    A[用户输入 Markdown] --> B{解析引擎 Vditor}
    B -->|WYSIWYG 模式| C[所见即所得排版]
    B -->|IR 模式| D[即时语法高亮]
    B -->|SV 模式| E[左侧编辑 + 右侧渲染]
    C --> F[自动持久化到 IndexedDB]
    D --> F
    E --> F
    F --> G[导出 HTML / PDF / MD]
\`\`\`

## 2. 时序交互图 (Sequence Diagram)

\`\`\`mermaid
sequenceDiagram
    autonumber
    actor User as 用户
    participant Browser as 浏览器界面
    participant Storage as 本地 IndexedDB
    participant Repo as Git 仓库

    User->>Browser: 编辑正文或切换文档
    Browser->>Browser: 实时渲染 AST 与公式
    Browser->>Storage: 防抖自动保存并记录快照
    User->>Repo: 手动或定时 Commit 同步
\`\`\`

## 3. 饼图统计 (Pie Chart)

\`\`\`mermaid
pie title Markdown 编辑器常用场景
    "技术写作 & 博客" : 45
    "学术论文 & 笔记" : 25
    "产品需求与会议纪要" : 20
    "日常待办与计划" : 10
\`\`\`
`,
  },
  {
    id: 'lesson-code',
    docId: 'doc-code',
    trackId: 'authoring',
    chapter: '06',
    title: '代码高亮与任务清单',
    shortTitle: '代码与任务清单',
    duration: '2 分钟',
    summary: '编写带语言高亮和复制按钮的技术文档，结合表格与任务复选清单管理执行步骤。',
    highlights: [
      '代码块支持指定任意主流语言，可在右侧设置中切换 GitHub / Monokai / Dracula 等配色主题。',
      '使用 `- [ ]` 和 `- [x]` 创建可勾选的任务列表，方便记录迭代进度。',
      '配合顶栏全局搜索可迅速跨文档定位函数名或技术术语。',
    ],
    sampleLabel: '代码块与清单',
    sampleCode: `\`\`\`typescript
export function greet(name: string) {
  return \`Hello, \${name}\`;
}
\`\`\`

- [x] 熟悉编辑模式
- [ ] 完成第一篇笔记`,
    actionLabel: '在编辑器中打开',
    quickAction: 'open-doc',
    content: `# 代码高亮与技术文档规范

编辑器提供多种代码高亮主题，并自动附带行号与复制按钮，适合编写开发文档、算法笔记与接口说明。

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

- [x] 熟悉 StackEdit 经典三栏布局
- [x] 切换即时渲染 / 所见即所得 / 分屏预览
- [x] 了解公式、图表与代码块写法
- [ ] 写下你的第一篇正式文档
`,
  },
  {
    id: 'lesson-tikz',
    docId: 'doc-tikz',
    trackId: 'authoring',
    chapter: '07',
    title: 'TikZ 与 PGFPlots 矢量绘图',
    shortTitle: 'TikZ 矢量绘图',
    duration: '3 分钟',
    summary: '在纯浏览器内通过 TikZJax WebAssembly 离线编译 TikZ 与 tikz-cd 交换图为高清 SVG。',
    highlights: [
      '支持 `tikz` 与 `latex tikz` 代码围栏，并可通过 `caption="..."` 添加图题说明。',
      '编译结果缓存在本地，深色模式下自动反相保持线条清晰，浅色模式还原纸面效果。',
      '点击已渲染的图形即可查看或编辑源码，适合数学、物理与计算机论文配图。',
    ],
    sampleLabel: 'TikZ 代码示例',
    sampleCode: `\`\`\`tikz caption="单位圆示意"
\\begin{tikzpicture}[scale=1.4]
  \\draw[->, gray] (-1.3,0) -- (1.4,0) node[right] {$x$};
  \\draw[->, gray] (0,-1.3) -- (0,1.4) node[above] {$y$};
  \\draw[thick, blue!70!black] (0,0) circle (1);
\\end{tikzpicture}
\`\`\``,
    actionLabel: '在编辑器中打开',
    quickAction: 'open-doc',
    content: `# TikZ & PGFPlots 客户端矢量渲染

编辑器内置 **TikZJax WebAssembly** 引擎与预编译快照，支持在浏览器中直接编译 \`tikz\` 与 \`latex tikz\` 代码块为高清矢量 SVG。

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
`,
  },
  {
    id: 'lesson-git-sync',
    docId: 'doc-git-sync',
    trackId: 'workflow',
    chapter: '08',
    title: 'Git 同步与多工作区',
    shortTitle: 'Git 同步与工作区',
    duration: '3 分钟',
    summary: '将不同知识库隔离到独立工作区与仓库，支持空仓库/新分支创建及可视化进度同步。',
    highlights: [
      '每个工作区独立保存文档数据库、搜索索引、Git 服务商（GitHub / GHE / Gitea）和访问令牌。',
      '连接空白仓库或尚不存在的分支时，可直接在同步面板中一键创建仓库或新建分支。',
      '支持手动 Commit 或定时自动同步，大批量同步时提供实时进度反馈与冲突处理窗口。',
    ],
    sampleLabel: '工作区隔离原则',
    sampleCode: `个人知识库     独立 IndexedDB + 独立 Git 令牌与仓库
团队协作空间   独立 IndexedDB + 可复用已有授权或单独配置令牌
加密空间       AES-GCM 本地解密密钥 + 密文同步至远端仓库`,
    actionLabel: '打开 Git 同步',
    quickAction: 'open-git',
    content: `# Git 同步与多工作区管理

如果你希望同时维护个人笔记、技术文档和团队协作库，建议用**多工作区**把它们物理隔离。

## 1. 工作区完全隔离

每个工作区拥有各自独立的：

- IndexedDB 文档与快照数据库
- 全文搜索索引
- Git 服务商配置（**GitHub**、**GitHub Enterprise**、**Gitea**）与访问令牌（Token）

不同工作区可以绑定不同的账号或授权方式，也能在需要时一键复制已有工作区的授权配置。

## 2. 空仓库与新分支支持

- 连接一个**新建的空仓库**时，编辑器会自动识别并允许直接初始化提交。
- 指定了尚不存在的分支时，可直接在同步对话框中**一键新建分支**或切换已有分支。

## 3. 同步策略建议

- **首次同步 / 初始拉取**：明确区分「把本地初始化推上去」与「把远端拉到本地」，避免意外覆盖。
- **日常 Commit**：可在手动 Commit 与定时自动 Commit 之间切换；若多人同时改动同一篇文档，会自动弹出冲突合并窗口。
`,
  },
  {
    id: 'lesson-privacy-share',
    docId: 'doc-privacy-share',
    trackId: 'workflow',
    chapter: '09',
    title: '端到端加密与分享链接',
    shortTitle: '加密与分享',
    duration: '3 分钟',
    summary: '使用 AES-GCM 端到端加密保护私密笔记，并按个人或协作场景生成分享链接。',
    highlights: [
      '加密空间仅将 AES-GCM 密文上传至 Git 仓库，本地只缓存解密密钥而不保存明文口令。',
      '个人公开仓库支持生成只读文章查看链接；Private 仓库不会暴露公开查看链接。',
      '协作工作区支持生成邀请链接，对方打开后可一键导入为本地独立工作区。',
    ],
    sampleLabel: '分享与安全边界',
    sampleCode: `个人公开仓库   生成只读查看链接（支持对方一键导入副本）
个人私有仓库   隐藏公开链接，避免泄露私有地址
协作工作区     生成加入工作区邀请链接`,
    actionLabel: '打开工作区管理',
    quickAction: 'open-workspace',
    content: `# 端到端加密与分享链接

## 1. 加密空间（防止托管平台看到原文）

创建工作区时开启**端到端加密**后：

- 所有文档标题、目录结构与正文在本地通过 **AES-GCM** 加密后再提交到 Git 仓库。
- 解密密钥保存在当前浏览器的本地存储中，**不会保存你的原始口令**，日常推送无需反复输入密码。
- 切换新设备时，只需输入一次加密口令即可恢复解锁；在公共设备上离开前，点击工作区管理中的 **彻底清空本机数据** 即可抹除全部密钥与本地缓存。

## 2. 分享链接

点击顶栏 **分享** 按钮，编辑器会根据工作区类型提供对应方式：

- **个人公开仓库**：生成文章只读查看链接，访客无需配置令牌即可阅读并「导入副本」。
- **个人私有仓库**：不会生成公开查看链接，保障隐私安全。
- **团队协作工作区**：生成工作区邀请链接，协作者打开后可直接引导创建关联工作区。
`,
  },
  {
    id: 'lesson-agent-replace',
    docId: 'doc-agent-replace',
    trackId: 'workflow',
    chapter: '10',
    title: 'AI 指令精准替换工作台',
    shortTitle: 'AI 精准替换',
    duration: '3 分钟',
    summary: '让外部 AI 输出结构化替换指令，本地严格原样匹配并高亮显示任何加粗或空白差异。',
    highlights: [
      '支持代码围栏包裹及多文件 `<<<FILE: 文件名>>>` 标识，防止聊天气泡吞掉 `**` 加粗符。',
      '推荐在 `FIND` 中同时包含少量前文与后文，必要时配合 `<<<SOF>>>` / `<<<EOF>>>` 边界锚点。',
      '失配时逐字符高亮真实差异（不省略），支持一键采用原文片段、单条手动编辑或跳过/删除。',
    ],
    sampleLabel: '替换块标准格式',
    sampleCode: `\`\`\`text
<<<FILE: 示例笔记.md>>>
<<<FIND>>>
<<<SOF>>>
# 标题

保留少量上下文，避免误改重复内容。
<<<REPLACE>>>
# 新标题

保留少量上下文，避免误改重复内容。
<<<END>>>
\`\`\``,
    actionLabel: '打开 AI 替换台',
    quickAction: 'open-agent',
    content: `# AI 指令精准替换工作台

当你需要让外部大模型对长文进行局部润色或批量修订，而又不想复制整篇文章来回覆写时，可以使用顶栏的 **Agent替换** 工作台。

## 1. 标准指令格式

为了避免聊天界面吞掉 \`**加粗**\` 符号，推荐把指令放在代码围栏里；多文件场景可加上 \`<<<FILE: 文件名>>>\`：

\`\`\`text
<<<FILE: 第一章.md>>>
<<<FIND>>>
<<<SOF>>>
# 原标题

这是需要修改前后的上下文。
<<<REPLACE>>>
# 修改后的标题

这是需要修改前后的上下文。
<<<END>>>
\`\`\`

## 2. 防重复替换与边界锚点

- 每次替换尽量同时包含一点**前文和后文**作为锚点，不要只在结尾挂少量字符。
- 文档开头可使用 \`<<<SOF>>>\`（放在 \`FIND\` 首行），结尾可使用 \`<<<EOF>>>\`（放在 \`FIND\` 末行）。

## 3. 失配诊断与手动微调

- 本地执行保持**严格逐字匹配**，不会私自删除加粗符或空白。
- 一旦某条指令没匹配上，回显区会直接标出原因（如加粗符差异、空格/换行差异）并逐字符高亮「指令」与「原文」的不同之处。
- 你可以在结果列表里直接点击 **用原文片段填入编辑**、**手动编辑**、**跳过** 或 **删除此块**，修改后会立即重新校验。
`,
  },
];

export const TUTORIAL_FOLDERS: FolderItem[] = TUTORIAL_TRACKS.map((track, idx) => ({
  id: track.folderId,
  name: track.folderName,
  createdAt: Date.now() - (TUTORIAL_TRACKS.length - idx) * 60_000,
}));

export const TUTORIAL_DOCUMENTS: DocItem[] = TUTORIAL_LESSONS.map((lesson, idx) => {
  const track = TUTORIAL_TRACKS.find((t) => t.id === lesson.trackId);
  const ts = Date.now() - (TUTORIAL_LESSONS.length - idx) * 60_000;
  return {
    id: lesson.docId,
    title: `${lesson.chapter} · ${lesson.title}`,
    folderId: track?.folderId || 'folder-guides',
    createdAt: ts,
    updatedAt: ts,
    starred: lesson.docId === 'doc-welcome',
    content: lesson.content,
  };
});

/**
 * Restore any missing tutorial folders/docs without overwriting existing user-edited docs.
 */
export function buildMissingTutorialItems(
  existingDocs: DocItem[],
  existingFolders: FolderItem[]
): {
  nextDocs: DocItem[];
  nextFolders: FolderItem[];
  addedDocs: number;
  addedFolders: number;
} {
  const existingFolderIds = new Set(existingFolders.map((f) => f.id));
  const missingFolders = TUTORIAL_FOLDERS.filter((f) => !existingFolderIds.has(f.id));
  const nextFolders = missingFolders.length > 0 ? [...existingFolders, ...missingFolders] : existingFolders;

  const existingDocIds = new Set(existingDocs.map((d) => d.id));
  const missingDocs = TUTORIAL_DOCUMENTS.filter((d) => !existingDocIds.has(d.id));
  const nextDocs = missingDocs.length > 0 ? [...existingDocs, ...missingDocs] : existingDocs;

  return {
    nextDocs,
    nextFolders,
    addedDocs: missingDocs.length,
    addedFolders: missingFolders.length,
  };
}
