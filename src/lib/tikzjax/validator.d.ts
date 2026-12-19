export interface TikzValidationIssue {
    message: string;
    line: number;
    column: number;
}
export interface TikzValidationResult {
    valid: boolean;
    issues: TikzValidationIssue[];
    /** True when the snippet is a clean single diagram safe for multi-diagram batching */
    batchable: boolean;
}
/**
 * Fast, comment-aware & math-aware structural pre-check for TikZ/LaTeX snippets.
 * Catches unclosed braces, coordinates/options parens/brackets, math delimiters,
 * and mismatched \begin{...} / \end{...} before invoking WASM TeX.
 */
export declare function validateTikzSyntax(rawCode: string): TikzValidationResult;
