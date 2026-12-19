import { DocItem, FolderItem } from '../types';

export type BackupFormat = 'native' | 'stackedit-v5' | 'stackedit-legacy';

export type BackupImportMode = 'merge' | 'replace';

export interface BackupImportSummary {
  formatLabel: string;
  mode: BackupImportMode;
  importedDocsCount: number;
  importedFoldersCount: number;
  skippedCount: number;
}

export interface ParsedBackupResult {
  format: BackupFormat;
  formatLabel: string;
  docs: DocItem[];
  folders: FolderItem[];
  skippedCount: number;
}

interface StackEditRawNode {
  id?: string;
  type?: string;
  name?: string;
  title?: string;
  parentId?: string | null;
  parent?: string | null;
  folderId?: string | null;
  contentId?: string;
  fileId?: string;
  text?: string;
  content?: string | { text?: string; properties?: unknown };
  properties?: unknown;
  updatedAt?: number;
  createdAt?: number;
  deleted?: boolean;
  children?: unknown[];
  files?: unknown[];
}

function asRecord(val: unknown): Record<string, unknown> | null {
  return val && typeof val === 'object' && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : null;
}

function normalizeId(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  if (!trimmed || trimmed === 'null' || trimmed === 'undefined' || trimmed === 'root') {
    return undefined;
  }
  return trimmed;
}

function formatPropertiesFrontmatter(properties: unknown): string {
  if (!properties) return '';
  if (typeof properties === 'string') {
    return properties.trim();
  }
  if (typeof properties === 'object' && !Array.isArray(properties)) {
    const entries = Object.entries(properties as Record<string, unknown>).filter(
      ([, v]) => v !== undefined && v !== null && v !== ''
    );
    if (entries.length === 0) return '';
    return entries
      .map(([k, v]) => {
        if (Array.isArray(v)) {
          return `${k}:\n${v.map((item) => `  - ${String(item)}`).join('\n')}`;
        }
        if (typeof v === 'object') {
          return `${k}: ${JSON.stringify(v)}`;
        }
        return `${k}: ${String(v)}`;
      })
      .join('\n');
  }
  return '';
}

function asArrayOfNodes(raw: unknown, fallbackType?: string): StackEditRawNode[] {
  if (Array.isArray(raw)) {
    return raw
      .filter((item): item is StackEditRawNode => Boolean(item && typeof item === 'object'))
      .map((item) =>
        fallbackType && !item.type ? { ...item, type: fallbackType } : item
      );
  }
  if (raw && typeof raw === 'object') {
    return Object.entries(raw as Record<string, unknown>)
      .filter(([, val]) => Boolean(val && typeof val === 'object'))
      .map(([key, val]) => {
        const node = val as StackEditRawNode;
        return {
          ...node,
          id: node.id || key,
          type: node.type || fallbackType,
        };
      });
  }
  return [];
}

function isFolderChainTrashed(
  folderId: string | undefined,
  folderMap: Map<string, StackEditRawNode>,
  cache: Map<string, boolean>
): boolean {
  if (!folderId) return false;
  if (cache.has(folderId)) return cache.get(folderId)!;

  const visited = new Set<string>();
  let curr: string | undefined = folderId;
  let trashed = false;

  while (curr && !visited.has(curr)) {
    if (curr === 'trash') {
      trashed = true;
      break;
    }
    visited.add(curr);
    const node = folderMap.get(curr);
    if (!node) break;
    if (node.deleted) {
      trashed = true;
      break;
    }
    const rawParent = normalizeId(node.parentId ?? node.parent);
    if (rawParent === 'trash') {
      trashed = true;
      break;
    }
    curr = rawParent;
  }

  for (const id of visited) {
    cache.set(id, trashed);
  }
  return trashed;
}

function hasParentCycle(
  folderId: string,
  parentMap: Map<string, string | undefined>
): boolean {
  const visited = new Set<string>([folderId]);
  let curr = parentMap.get(folderId);
  while (curr) {
    if (visited.has(curr)) return true;
    visited.add(curr);
    curr = parentMap.get(curr);
  }
  return false;
}

/**
 * Topologically orders folders so parent folders always precede children,
 * and strips any dangling or cyclic parentId references.
 */
function sortAndSanitizeFolders(folders: FolderItem[]): FolderItem[] {
  const folderById = new Map<string, FolderItem>();
  for (const f of folders) {
    folderById.set(f.id, f);
  }

  const sanitizedParentMap = new Map<string, string | undefined>();
  for (const f of folders) {
    const p = f.parentId && folderById.has(f.parentId) && f.parentId !== f.id ? f.parentId : undefined;
    sanitizedParentMap.set(f.id, p);
  }

  for (const f of folders) {
    if (hasParentCycle(f.id, sanitizedParentMap)) {
      sanitizedParentMap.set(f.id, undefined);
    }
  }

  const ordered: FolderItem[] = [];
  const emitted = new Set<string>();

  const emitFolder = (folder: FolderItem) => {
    if (emitted.has(folder.id)) return;
    const pId = sanitizedParentMap.get(folder.id);
    if (pId && !emitted.has(pId)) {
      const parent = folderById.get(pId);
      if (parent) emitFolder(parent);
    }
    emitted.add(folder.id);
    ordered.push({
      ...folder,
      parentId: pId,
    });
  };

  for (const f of folders) {
    emitFolder(f);
  }

  return ordered;
}

function parseStackEditV5Nodes(nodes: StackEditRawNode[]): ParsedBackupResult {
  const folderNodes = new Map<string, StackEditRawNode>();
  const fileNodes: StackEditRawNode[] = [];
  const contentById = new Map<string, StackEditRawNode>();
  const contentByFileId = new Map<string, StackEditRawNode>();

  for (const node of nodes) {
    if (!node.id) continue;
    const t = typeof node.type === 'string' ? node.type.toLowerCase() : '';
    if (t === 'folder') {
      folderNodes.set(node.id, node);
    } else if (t === 'file') {
      fileNodes.push(node);
    } else if (t === 'content') {
      contentById.set(node.id, node);
      const inferredFileId =
        typeof node.fileId === 'string' && node.fileId
          ? node.fileId
          : node.id.endsWith('/content')
          ? node.id.slice(0, -'/content'.length)
          : undefined;
      if (inferredFileId) {
        contentByFileId.set(inferredFileId, node);
      }
    }
  }

  const trashCache = new Map<string, boolean>();
  const origFolderIdToNewId = new Map<string, string>();
  const rawFolders: FolderItem[] = [];
  const now = Date.now();
  const batchToken = Math.random().toString(36).slice(2, 7);

  // Pass 1: Allocate stable new IDs for all non-deleted, non-trashed folders
  let folderSeq = 0;
  for (const [origId, node] of folderNodes.entries()) {
    if (origId === 'trash' || origId === 'temp') continue;
    if (isFolderChainTrashed(origId, folderNodes, trashCache)) continue;
    const safeSlug = origId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 10) || String(folderSeq);
    origFolderIdToNewId.set(origId, `folder-se-${batchToken}-${folderSeq}-${safeSlug}`);
    folderSeq++;
  }

  // Pass 2: Build FolderItems preserving true parent-child tree relationships
  for (const [origId, node] of folderNodes.entries()) {
    const newId = origFolderIdToNewId.get(origId);
    if (!newId) continue;

    const rawParent = normalizeId(node.parentId ?? node.parent);
    const mappedParentId =
      rawParent && rawParent !== 'temp' ? origFolderIdToNewId.get(rawParent) : undefined;

    rawFolders.push({
      id: newId,
      name: (node.name || node.title || '未命名目录').trim() || '未命名目录',
      parentId: mappedParentId,
      createdAt:
        typeof node.createdAt === 'number'
          ? node.createdAt
          : typeof node.updatedAt === 'number'
          ? node.updatedAt
          : now,
    });
  }

  const folders = sortAndSanitizeFolders(rawFolders);
  const docs: DocItem[] = [];
  let skippedCount = 0;

  for (const file of fileNodes) {
    if (file.deleted) {
      skippedCount++;
      continue;
    }

    const fileId = file.id || '';
    const contentNode =
      contentById.get(`${fileId}/content`) ||
      (file.contentId ? contentById.get(file.contentId) : undefined) ||
      contentByFileId.get(fileId) ||
      contentById.get(fileId);

    let text = '';
    if (typeof contentNode?.text === 'string') {
      text = contentNode.text;
    } else if (typeof file.text === 'string') {
      text = file.text;
    } else if (typeof file.content === 'string') {
      text = file.content;
    } else if (file.content && typeof file.content === 'object' && typeof file.content.text === 'string') {
      text = file.content.text;
    }

    const rawProps =
      contentNode?.properties ??
      (file.content && typeof file.content === 'object' ? file.content.properties : undefined) ??
      file.properties;
    const props = formatPropertiesFrontmatter(rawProps);
    if (props && !text.startsWith('---')) {
      text = `---\n${props}\n---\n\n${text}`;
    }

    const rawParent = normalizeId(file.parentId ?? file.folderId ?? file.parent);
    const isTrashed =
      rawParent === 'trash' || isFolderChainTrashed(rawParent, folderNodes, trashCache);
    const mappedFolderId =
      !isTrashed && rawParent && rawParent !== 'temp'
        ? origFolderIdToNewId.get(rawParent)
        : undefined;

    const updatedAt =
      typeof contentNode?.updatedAt === 'number'
        ? contentNode.updatedAt
        : typeof file.updatedAt === 'number'
        ? file.updatedAt
        : now;

    docs.push({
      id: `doc-se-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      title: (file.name || file.title || '未命名 StackEdit 文档').trim() || '未命名 StackEdit 文档',
      content: text,
      folderId: mappedFolderId,
      trashed: isTrashed,
      createdAt: typeof file.createdAt === 'number' ? file.createdAt : updatedAt,
      updatedAt,
    });
  }

  // Fallback: if backup only contained orphan type:"content" entries without type:"file"
  if (docs.length === 0 && contentById.size > 0) {
    for (const [cid, cNode] of contentById.entries()) {
      const text = typeof cNode.text === 'string' ? cNode.text : '';
      docs.push({
        id: `doc-se-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        title: (cNode.name || cNode.title || cid.replace(/\/content$/, '') || '导入文档').trim(),
        content: text,
        createdAt: typeof cNode.updatedAt === 'number' ? cNode.updatedAt : now,
        updatedAt: typeof cNode.updatedAt === 'number' ? cNode.updatedAt : now,
      });
    }
  }

  return {
    format: 'stackedit-v5',
    formatLabel: 'StackEdit (v5) 工作区备份',
    docs,
    folders,
    skippedCount,
  };
}

/**
 * Parses nested tree structures where folders contain `children` / `files` / `docs` arrays.
 */
function parseRecursiveTree(raw: unknown): ParsedBackupResult | null {
  const obj = asRecord(raw);
  const rootChildren: unknown[] = [];

  if (Array.isArray(raw)) {
    for (const item of raw) {
      const r = asRecord(item);
      if (r && (Array.isArray(r.children) || Array.isArray(r.files) || r.type === 'folder')) {
        rootChildren.push(r);
      }
    }
  } else if (obj) {
    const rootNode = asRecord(obj.root) || asRecord(obj.tree) || asRecord(obj.workspace);
    if (rootNode && (Array.isArray(rootNode.children) || Array.isArray(rootNode.files))) {
      rootChildren.push(...(Array.isArray(rootNode.children) ? rootNode.children : []));
      if (Array.isArray(rootNode.files)) rootChildren.push(...rootNode.files);
    } else if (Array.isArray(obj.children)) {
      rootChildren.push(...obj.children);
    }
  }

  if (rootChildren.length === 0) return null;

  const folders: FolderItem[] = [];
  const docs: DocItem[] = [];
  const now = Date.now();
  const batchToken = Math.random().toString(36).slice(2, 7);
  let seq = 0;

  const visit = (item: unknown, parentFolderId?: string) => {
    const node = asRecord(item);
    if (!node) return;
    const isFolder =
      node.type === 'folder' ||
      Array.isArray(node.children) ||
      Array.isArray(node.files) ||
      Array.isArray(node.folders);

    if (isFolder) {
      const folderId = `folder-tree-${batchToken}-${seq++}`;
      const name =
        typeof node.name === 'string' && node.name.trim()
          ? node.name.trim()
          : typeof node.title === 'string' && node.title.trim()
          ? node.title.trim()
          : '未命名目录';
      folders.push({
        id: folderId,
        name,
        parentId: parentFolderId,
        createdAt: typeof node.createdAt === 'number' ? node.createdAt : now,
      });

      if (Array.isArray(node.folders)) {
        for (const sub of node.folders) visit(sub, folderId);
      }
      if (Array.isArray(node.children)) {
        for (const child of node.children) visit(child, folderId);
      }
      if (Array.isArray(node.files)) {
        for (const file of node.files) visit(file, folderId);
      }
      return;
    }

    const title =
      typeof node.title === 'string' && node.title.trim()
        ? node.title.trim()
        : typeof node.name === 'string' && node.name.trim()
        ? node.name.trim()
        : '导入文档';
    const content =
      typeof node.content === 'string'
        ? node.content
        : typeof node.text === 'string'
        ? node.text
        : '';
    docs.push({
      id: `doc-tree-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      title,
      content,
      folderId: parentFolderId,
      createdAt: typeof node.createdAt === 'number' ? node.createdAt : now,
      updatedAt: typeof node.updatedAt === 'number' ? node.updatedAt : now,
    });
  };

  for (const child of rootChildren) {
    visit(child, undefined);
  }

  if (docs.length === 0 && folders.length === 0) return null;

  return {
    format: 'stackedit-v5',
    formatLabel: '树状目录工作区备份',
    docs,
    folders: sortAndSanitizeFolders(folders),
    skippedCount: 0,
  };
}

function parseStackEditLegacyMap(rawObj: Record<string, unknown>): ParsedBackupResult | null {
  // Detect StackEdit v4 / localStorage key-value format: "file.<id>.title" / "file.<id>.content" / "folder.<id>.name"
  const keys = Object.keys(rawObj);
  const fileIds = new Set<string>();
  const folderIds = new Set<string>();

  for (const key of keys) {
    const fm = key.match(/^file\.([^.]+)\.(title|content|folder)$/);
    if (fm) fileIds.add(fm[1]);
    const dm = key.match(/^folder\.([^.]+)\.(name|files|parentId)$/);
    if (dm) folderIds.add(dm[1]);
  }
  if (fileIds.size === 0) return null;

  const now = Date.now();
  const batchToken = Math.random().toString(36).slice(2, 7);
  const legacyFolderIdToNew = new Map<string, string>();
  const fileToFolderId = new Map<string, string>();
  const rawFolders: FolderItem[] = [];

  for (const fid of folderIds) {
    const newId = `folder-se4-${batchToken}-${fid.slice(0, 8)}`;
    legacyFolderIdToNew.set(fid, newId);
  }

  for (const fid of folderIds) {
    const newId = legacyFolderIdToNew.get(fid)!;
    const rawName = rawObj[`folder.${fid}.name`];
    const rawParent = normalizeId(rawObj[`folder.${fid}.parentId`]);
    const mappedParent = rawParent ? legacyFolderIdToNew.get(rawParent) : undefined;

    rawFolders.push({
      id: newId,
      name: typeof rawName === 'string' && rawName.trim() ? rawName.trim() : `文件夹 ${fid}`,
      parentId: mappedParent,
      createdAt: now,
    });

    const filesListRaw = rawObj[`folder.${fid}.files`];
    if (typeof filesListRaw === 'string') {
      const parsedIds = filesListRaw.trim().startsWith('[')
        ? (() => {
            try {
              const arr = JSON.parse(filesListRaw);
              return Array.isArray(arr) ? arr.map(String) : [];
            } catch {
              return [];
            }
          })()
        : filesListRaw
            .split(/[;\n,]/)
            .map((s) => s.trim())
            .filter(Boolean);
      for (const fileId of parsedIds) {
        fileToFolderId.set(fileId, newId);
      }
    } else if (Array.isArray(filesListRaw)) {
      for (const fileId of filesListRaw) {
        if (typeof fileId === 'string' && fileId.trim()) {
          fileToFolderId.set(fileId.trim(), newId);
        }
      }
    }
  }

  const docs: DocItem[] = [];
  for (const fid of fileIds) {
    const titleVal = rawObj[`file.${fid}.title`];
    const contentVal = rawObj[`file.${fid}.content`];
    const explicitFolder = normalizeId(rawObj[`file.${fid}.folder`]);
    const mappedFolderId =
      (explicitFolder ? legacyFolderIdToNew.get(explicitFolder) : undefined) ||
      fileToFolderId.get(fid);

    docs.push({
      id: `doc-se4-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      title: typeof titleVal === 'string' && titleVal.trim() ? titleVal.trim() : '导入文档',
      content: typeof contentVal === 'string' ? contentVal : '',
      folderId: mappedFolderId,
      createdAt: now,
      updatedAt: now,
    });
  }

  return {
    format: 'stackedit-legacy',
    formatLabel: 'StackEdit 旧版工作区备份',
    docs,
    folders: sortAndSanitizeFolders(rawFolders),
    skippedCount: 0,
  };
}

/**
 * Ensures folder path chains like "A / B / C" from older backups can optionally
 * expand into real parent-child FolderItems when no explicit parentId exists.
 */
function upgradeSlashPathFoldersIfFlat(
  folders: FolderItem[],
  docs: DocItem[]
): { folders: FolderItem[]; docs: DocItem[] } {
  const hasExplicitHierarchy = folders.some((f) => Boolean(f.parentId));
  const hasSlashFolders = folders.some((f) => f.name.includes(' / '));
  if (hasExplicitHierarchy || !hasSlashFolders) {
    return { folders: sortAndSanitizeFolders(folders), docs };
  }

  const pathToFolder = new Map<string, FolderItem>();
  const oldIdToLeafId = new Map<string, string>();
  const now = Date.now();
  const batchToken = Math.random().toString(36).slice(2, 7);
  let seq = 0;

  for (const f of folders) {
    const segments = f.name
      .split(' / ')
      .map((s) => s.trim())
      .filter(Boolean);
    if (segments.length <= 1) {
      const existing = pathToFolder.get(f.name.trim());
      if (existing) {
        oldIdToLeafId.set(f.id, existing.id);
      } else {
        pathToFolder.set(f.name.trim(), f);
        oldIdToLeafId.set(f.id, f.id);
      }
      continue;
    }

    let parentId: string | undefined;
    let runningPath = '';
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      runningPath = runningPath ? `${runningPath} / ${seg}` : seg;
      let node = pathToFolder.get(runningPath);
      if (!node) {
        const isLeaf = i === segments.length - 1;
        node = {
          id: isLeaf ? f.id : `folder-path-${batchToken}-${seq++}`,
          name: seg,
          parentId,
          createdAt: typeof f.createdAt === 'number' ? f.createdAt : now,
        };
        pathToFolder.set(runningPath, node);
      }
      parentId = node.id;
    }
    if (parentId) {
      oldIdToLeafId.set(f.id, parentId);
    }
  }

  const upgradedDocs = docs.map((d) => ({
    ...d,
    folderId: d.folderId ? oldIdToLeafId.get(d.folderId) ?? d.folderId : undefined,
  }));

  return {
    folders: sortAndSanitizeFolders(Array.from(pathToFolder.values())),
    docs: upgradedDocs,
  };
}

export function parseWorkspaceBackupJson(rawText: string): ParsedBackupResult {
  let json: unknown;
  try {
    json = JSON.parse(rawText);
  } catch {
    throw new Error('备份文件不是有效的 JSON 格式');
  }

  if (!json || typeof json !== 'object') {
    throw new Error('无法识别的备份文件结构');
  }

  // 1. Native StackEdit MD Editor backup: { docs: DocItem[], folders?: FolderItem[] }
  const asNative = json as { docs?: unknown; folders?: unknown };
  if (Array.isArray(asNative.docs)) {
    const validFolders: FolderItem[] = Array.isArray(asNative.folders)
      ? asNative.folders
          .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === 'object'))
          .map((f) => ({
            id:
              typeof f['id'] === 'string' && f['id']
                ? f['id']
                : `folder-imp-${Math.random().toString(36).slice(2, 8)}`,
            name: typeof f['name'] === 'string' && f['name'].trim() ? f['name'].trim() : '导入目录',
            parentId: normalizeId(f['parentId']),
            createdAt: typeof f['createdAt'] === 'number' ? f['createdAt'] : Date.now(),
          }))
      : [];

    const validDocs: DocItem[] = asNative.docs
      .filter((d): d is Record<string, unknown> => Boolean(d && typeof d === 'object'))
      .map((d) => ({
        id:
          typeof d['id'] === 'string' && d['id']
            ? d['id']
            : `doc-imp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: typeof d['title'] === 'string' && d['title'].trim() ? d['title'] : '未命名文档',
        content: typeof d['content'] === 'string' ? d['content'] : '',
        folderId: normalizeId(d['folderId']),
        starred: Boolean(d['starred']),
        trashed: Boolean(d['trashed']),
        createdAt: typeof d['createdAt'] === 'number' ? d['createdAt'] : Date.now(),
        updatedAt: typeof d['updatedAt'] === 'number' ? d['updatedAt'] : Date.now(),
      }));

    const upgraded = upgradeSlashPathFoldersIfFlat(validFolders, validDocs);

    return {
      format: 'native',
      formatLabel: '本编辑器原生工作区备份',
      docs: upgraded.docs,
      folders: upgraded.folders,
      skippedCount: 0,
    };
  }

  // 2. StackEdit v5 separated entity tables: { folders, files, content/contents }
  const asObj = asRecord(json);
  if (asObj && (asObj.folders || asObj.files || asObj.content || asObj.contents)) {
    const combinedNodes: StackEditRawNode[] = [
      ...asArrayOfNodes(asObj.folders, 'folder'),
      ...asArrayOfNodes(asObj.files, 'file'),
      ...asArrayOfNodes(asObj.content ?? asObj.contents, 'content'),
    ];
    if (combinedNodes.length > 0) {
      const res = parseStackEditV5Nodes(combinedNodes);
      if (res.docs.length > 0 || res.folders.length > 0) {
        return res;
      }
    }
  }

  // 3. StackEdit v5 flat object map or array ({ [id]: { type: 'file' | 'folder' | 'content', ... } })
  const wrapped = json as { items?: unknown; data?: unknown; workspace?: unknown };
  const candidateForV5 =
    wrapped.items && typeof wrapped.items === 'object'
      ? wrapped.items
      : wrapped.data && typeof wrapped.data === 'object'
      ? wrapped.data
      : wrapped.workspace && typeof wrapped.workspace === 'object'
      ? wrapped.workspace
      : json;
  const nodes = asArrayOfNodes(candidateForV5);
  const looksLikeV5 = nodes.some((n) => {
    const t = typeof n.type === 'string' ? n.type.toLowerCase() : '';
    return t === 'file' || t === 'folder' || t === 'content';
  });
  if (looksLikeV5) {
    const res = parseStackEditV5Nodes(nodes);
    if (res.docs.length > 0 || res.folders.length > 0) {
      return res;
    }
  }

  // 4. Nested recursive folder tree JSON ({ children / folders / files })
  const recursiveTree = parseRecursiveTree(json);
  if (recursiveTree) {
    return recursiveTree;
  }

  // 5. StackEdit v4 / localStorage legacy export
  if (!Array.isArray(json)) {
    const legacy = parseStackEditLegacyMap(json as Record<string, unknown>);
    if (legacy) return legacy;
  }

  // 6. Generic array of { title/name, content/text }
  if (Array.isArray(json)) {
    const now = Date.now();
    const docs: DocItem[] = json
      .filter(
        (item): item is Record<string, unknown> =>
          Boolean(
            item &&
              typeof item === 'object' &&
              (typeof item['content'] === 'string' ||
                typeof item['text'] === 'string' ||
                typeof item['title'] === 'string' ||
                typeof item['name'] === 'string')
          )
      )
      .map((item) => ({
        id: `doc-json-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        title: String(item['title'] || item['name'] || '导入文档'),
        content: String(item['content'] ?? item['text'] ?? ''),
        createdAt: now,
        updatedAt: now,
      }));
    if (docs.length > 0) {
      return {
        format: 'stackedit-legacy',
        formatLabel: '通用 Markdown JSON 列表',
        docs,
        folders: [],
        skippedCount: 0,
      };
    }
  }

  throw new Error('未能从该 JSON 文件中识别出 StackEdit 或本工作区的文档数据');
}
