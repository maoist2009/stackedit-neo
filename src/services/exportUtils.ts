import JSZip from 'jszip';
import { DocItem, DocumentStats, FolderItem } from '../types';

export function calculateDocumentStats(content: string): DocumentStats {
  if (!content) {
    return {
      chars: 0,
      charsNoSpaces: 0,
      words: 0,
      lines: 1,
      paragraphs: 0,
      readingTimeMinutes: 0,
      headings: 0,
    };
  }

  const chars = content.length;
  const charsNoSpaces = content.replace(/\s/g, '').length;

  // Words count calculation (supporting both CJK and Latin words)
  const cjkChars = (content.match(/[\u4e00-\u9fa5\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
  const nonCjkWords = (content.replace(/[\u4e00-\u9fa5\u3040-\u30ff\uac00-\ud7af]/g, ' ').match(/[a-zA-Z0-9_\u00C0-\u00FF'-]+/g) || []).length;
  const words = cjkChars + nonCjkWords;

  const lines = content.split('\n').length;
  const paragraphs = content.split(/\n\s*\n/).filter((p) => p.trim().length > 0).length;
  const headings = (content.match(/^#{1,6}\s+.+$/gm) || []).length;

  // Reading time estimate (average 300 words/cjk per minute)
  const readingTimeMinutes = Math.max(1, Math.ceil(words / 280));

  return {
    chars,
    charsNoSpaces,
    words,
    lines,
    paragraphs,
    readingTimeMinutes,
    headings,
  };
}

export function downloadFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportAsMarkdown(doc: DocItem) {
  const safeTitle = doc.title.replace(/[\\/:*?"<>|]/g, '_').trim() || 'Untitled';
  downloadFile(`${safeTitle}.md`, doc.content, 'text/markdown;charset=utf-8');
}

export function exportAsHtml(doc: DocItem, renderedHtml: string, title: string) {
  const safeTitle = (title || doc.title || 'StackEdit Document').replace(/[\\/:*?"<>|]/g, '_').trim();
  
  const fullHtml = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(safeTitle)}</title>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/vditor@3.11.3/dist/index.css" />
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.9/dist/katex.min.css" />
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
      line-height: 1.6;
      color: #24292e;
      background-color: #ffffff;
      padding: 40px 20px;
      margin: 0;
    }
    .markdown-body {
      box-sizing: border-box;
      min-width: 200px;
      max-width: 900px;
      margin: 0 auto;
      padding: 45px;
      border: 1px solid #e1e4e8;
      border-radius: 8px;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.05);
    }
    @media (max-width: 767px) {
      .markdown-body {
        padding: 20px;
        border: none;
        box-shadow: none;
      }
      body {
        padding: 10px;
      }
    }
    @media print {
      body {
        padding: 0;
      }
      .markdown-body {
        border: none;
        box-shadow: none;
        max-width: 100%;
        padding: 0;
      }
    }
  </style>
</head>
<body>
  <article class="markdown-body vditor-reset">
    ${renderedHtml || '<h1>' + escapeHtml(safeTitle) + '</h1>'}
  </article>
</body>
</html>`;

  downloadFile(`${safeTitle}.html`, fullHtml, 'text/html;charset=utf-8');
}

export function printDocument(renderedHtml: string, title: string) {
  const printWindow = window.open('', '_blank');
  if (!printWindow) return;

  printWindow.document.write(`<!DOCTYPE html>
<html>
<head>
  <title>${escapeHtml(title)}</title>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/vditor@3.11.3/dist/index.css" />
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.9/dist/katex.min.css" />
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
      padding: 20px;
      color: #111827;
      background: #ffffff;
    }
    .vditor-reset {
      max-width: 800px;
      margin: 0 auto;
    }
    @page {
      margin: 20mm;
    }
  </style>
</head>
<body>
  <div class="vditor-reset">
    ${renderedHtml}
  </div>
  <script>
    window.onload = function() {
      setTimeout(function() {
        window.print();
        window.close();
      }, 500);
    };
  </script>
</body>
</html>`);
  printWindow.document.close();
}

export function exportWorkspaceBackup(docs: DocItem[], folders: FolderItem[]) {
  const data = {
    appName: 'StackEdit MD Editor',
    exportedAt: new Date().toISOString(),
    version: '2.0',
    docs,
    folders,
  };
  const jsonStr = JSON.stringify(data, null, 2);
  const dateStr = new Date().toISOString().slice(0, 10);
  downloadFile(`stackedit_workspace_backup_${dateStr}.json`, jsonStr, 'application/json;charset=utf-8');
}

function sanitizeZipSegment(name: string, fallback: string): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\.+$/g, '')
    .trim();
  return cleaned || fallback;
}

function triggerBlobDownload(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Recursively collects Markdown documents under a folder (or workspace scope)
 * and packages them into a structured .zip file.
 */
export async function exportFolderAsZip(
  scopeId: string | 'all' | 'unfiled',
  docs: DocItem[],
  folders: FolderItem[]
): Promise<{ fileCount: number; filename: string }> {
  const folderById = new Map(folders.map((f) => [f.id, f]));
  const activeDocs = docs.filter((d) => !d.trashed);

  let targetDocs: DocItem[] = [];
  let rootZipName = 'workspace-markdown';
  let baseFolderId: string | undefined;

  if (scopeId === 'all') {
    targetDocs = activeDocs;
    rootZipName = `workspace_md_${new Date().toISOString().slice(0, 10)}`;
  } else if (scopeId === 'unfiled') {
    targetDocs = activeDocs.filter((d) => !d.folderId || !folderById.has(d.folderId));
    rootZipName = `根目录_md_${new Date().toISOString().slice(0, 10)}`;
  } else {
    const rootFolder = folderById.get(scopeId);
    if (!rootFolder) {
      throw new Error('找不到目标目录');
    }
    baseFolderId = rootFolder.id;
    rootZipName = sanitizeZipSegment(rootFolder.name, 'folder');

    const includedFolderIds = new Set<string>([rootFolder.id]);
    let added = true;
    while (added) {
      added = false;
      for (const f of folders) {
        if (f.parentId && includedFolderIds.has(f.parentId) && !includedFolderIds.has(f.id)) {
          includedFolderIds.add(f.id);
          added = true;
        }
      }
    }
    targetDocs = activeDocs.filter((d) => d.folderId && includedFolderIds.has(d.folderId));
  }

  if (targetDocs.length === 0) {
    return { fileCount: 0, filename: '' };
  }

  const getRelativeFolderSegments = (folderId?: string): string[] => {
    if (!folderId || !folderById.has(folderId)) return [];
    const segments: string[] = [];
    const seen = new Set<string>();
    let currId: string | undefined = folderId;
    while (currId && !seen.has(currId)) {
      seen.add(currId);
      const folder = folderById.get(currId);
      if (!folder) break;
      segments.unshift(sanitizeZipSegment(folder.name, 'folder'));
      if (baseFolderId && folder.id === baseFolderId) {
        break;
      }
      currId = folder.parentId;
    }
    return segments;
  };

  const zip = new JSZip();
  const usedPaths = new Set<string>();

  for (const doc of targetDocs) {
    const dirSegments = getRelativeFolderSegments(doc.folderId);
    const dirPrefix = dirSegments.length > 0 ? `${dirSegments.join('/')}/` : '';
    const rawBase = sanitizeZipSegment(doc.title, 'untitled').replace(/\.md$/i, '');

    let candidatePath = `${dirPrefix}${rawBase}.md`;
    let suffix = 2;
    while (usedPaths.has(candidatePath.toLowerCase())) {
      candidatePath = `${dirPrefix}${rawBase} (${suffix}).md`;
      suffix++;
    }
    usedPaths.add(candidatePath.toLowerCase());
    zip.file(candidatePath, doc.content ?? '');
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
  const zipFilename = `${rootZipName}.zip`;
  triggerBlobDownload(zipFilename, blob);

  return { fileCount: targetDocs.length, filename: zipFilename };
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
    const textArea = document.createElement('textarea');
    textArea.value = text;
    textArea.style.position = 'fixed';
    textArea.style.opacity = '0';
    document.body.appendChild(textArea);
    textArea.focus();
    textArea.select();
    const successful = document.execCommand('copy');
    document.body.removeChild(textArea);
    return successful;
  } catch (err) {
    console.error('Failed to copy text: ', err);
    return false;
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
