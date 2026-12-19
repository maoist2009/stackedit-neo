export interface TikzFenceMeta {
    packages?: string[];
    libraries?: string[];
    preamble?: string;
    timeoutMs?: number;
    caption?: string;
}
export interface PreparedTikzInput {
    body: string;
    texPackages: Record<string, string>;
    tikzLibraries: string;
    addToPreamble: string;
    unicodeTokens: string[];
    cacheSignature: string;
}
/**
 * Normalizes raw TikZ/LaTeX snippets into the structure expected by @drgrice1/tikzjax's run-tex.js.
 * - Extracts full-document wrappers if present (since run-tex.js wraps input in \begin{document}...\end{document})
 * - Deduplicates \usepackage and \usetikzlibrary calls to prevent LaTeX option clashes
 * - Injects \nonstopmode so TeX never blocks waiting for interactive stdin on errors
 */
export declare function prepareTikzInput(rawCode: string, meta?: TikzFenceMeta, globalPreamble?: string): PreparedTikzInput;
