/**
 * Fast, comment-aware & math-aware structural pre-check for TikZ/LaTeX snippets.
 * Catches unclosed braces, coordinates/options parens/brackets, math delimiters,
 * and mismatched \begin{...} / \end{...} before invoking WASM TeX.
 */
export function validateTikzSyntax(rawCode) {
    const issues = [];
    const braceStack = [];
    const tikzDelimStack = [];
    const envStack = [];
    let inLineComment = false;
    let inSingleDollar = false;
    let inDoubleDollar = false;
    let inLatexInlineMath = false;
    let inLatexDisplayMath = false;
    let inQuoteOption = false;
    let line = 1;
    let col = 1;
    let topLevelPictureCount = 0;
    let hasPictureCommand = false;
    let hasGlobalMacros = false;
    const len = rawCode.length;
    for (let i = 0; i < len; i++) {
        const ch = rawCode[i];
        const next = i + 1 < len ? rawCode[i + 1] : '';
        if (ch === '\n') {
            inLineComment = false;
            inQuoteOption = false;
            line++;
            col = 1;
            continue;
        }
        if (inLineComment) {
            col++;
            continue;
        }
        // Backslash escapes & LaTeX math delimiters \(...\) / \[...\]
        if (ch === '\\') {
            if (next === '(') {
                inLatexInlineMath = true;
                i++;
                col += 2;
                continue;
            }
            if (next === ')') {
                if (!inLatexInlineMath) {
                    issues.push({
                        message: `Unexpected "\\)" with no matching "\\(" at line ${line}, col ${col}`,
                        line,
                        column: col
                    });
                }
                else {
                    inLatexInlineMath = false;
                }
                i++;
                col += 2;
                continue;
            }
            if (next === '[') {
                inLatexDisplayMath = true;
                i++;
                col += 2;
                continue;
            }
            if (next === ']') {
                if (!inLatexDisplayMath) {
                    issues.push({
                        message: `Unexpected "\\]" with no matching "\\[" at line ${line}, col ${col}`,
                        line,
                        column: col
                    });
                }
                else {
                    inLatexDisplayMath = false;
                }
                i++;
                col += 2;
                continue;
            }
            // Any TeX control symbol (\ + non-letter except newline, e.g. \%, \{, \}, \$, \\, \;, \", \_, \&, \#)
            if (next && !/[a-zA-Z@\n\r]/.test(next)) {
                i++;
                col += 2;
                continue;
            }
            // Check \begin{env} or \end{env} or global macro definitions
            const rest = rawCode.slice(i);
            const beginMatch = rest.match(/^\\begin\{([a-zA-Z0-9*_-]+)\}/);
            if (beginMatch) {
                const envName = beginMatch[1];
                if (envName === 'tikzpicture' || envName === 'tikzcd' || envName === 'pgfpicture') {
                    hasPictureCommand = true;
                    if (envStack.length === 0 && (envName === 'tikzpicture' || envName === 'tikzcd')) {
                        topLevelPictureCount++;
                    }
                }
                envStack.push({ name: envName, line, column: col });
                i += beginMatch[0].length - 1;
                col += beginMatch[0].length;
                continue;
            }
            const endMatch = rest.match(/^\\end\{([a-zA-Z0-9*_-]+)\}/);
            if (endMatch) {
                const envName = endMatch[1];
                const inAnyMath = inSingleDollar || inDoubleDollar || inLatexInlineMath || inLatexDisplayMath;
                // Any unclosed TikZ coordinate paren or option bracket before \end{...} is an error
                if (tikzDelimStack.length > 0 && !inAnyMath) {
                    const unclosed = tikzDelimStack.pop();
                    issues.push({
                        message: `Unclosed "${unclosed.char}" before \\end{${envName}} (opened at line ${unclosed.line}, col ${unclosed.column})`,
                        line: unclosed.line,
                        column: unclosed.column
                    });
                }
                if (envStack.length === 0) {
                    issues.push({
                        message: `Unexpected \\end{${envName}} with no matching \\begin{${envName}}`,
                        line,
                        column: col
                    });
                }
                else {
                    const top = envStack.pop();
                    if (top.name !== envName) {
                        issues.push({
                            message: `Environment mismatch: expected \\end{${top.name}} (opened at line ${top.line}), found \\end{${envName}}`,
                            line,
                            column: col
                        });
                    }
                }
                i += endMatch[0].length - 1;
                col += endMatch[0].length;
                continue;
            }
            if (/^\\(newcommand|renewcommand|def|gdef|edef|xdef|tikzset|pgfplotsset|usetikzlibrary|usepackage)\b/.test(rest)) {
                hasGlobalMacros = true;
            }
            if (/^\\tikz(?![a-zA-Z@])/.test(rest)) {
                hasPictureCommand = true;
            }
            // Skip command name letters so we don't misparse anything inside command names
            const cmdMatch = rest.match(/^\\[a-zA-Z@]+/);
            if (cmdMatch) {
                i += cmdMatch[0].length - 1;
                col += cmdMatch[0].length;
                continue;
            }
            col++;
            continue;
        }
        if (ch === '%') {
            inLineComment = true;
            col++;
            continue;
        }
        // Track math mode ($...$ and $$...$$)
        if (ch === '$') {
            if (next === '$' && !inSingleDollar) {
                inDoubleDollar = !inDoubleDollar;
                i++;
                col += 2;
                continue;
            }
            if (!inDoubleDollar) {
                inSingleDollar = !inSingleDollar;
                col++;
                continue;
            }
        }
        // Curly braces must ALWAYS balance (both inside and outside math mode)
        if (ch === '{') {
            braceStack.push({ char: '{', line, column: col });
            col++;
            continue;
        }
        if (ch === '}') {
            if (braceStack.length === 0) {
                issues.push({
                    message: `Unexpected "}" with no matching "{" at line ${line}, col ${col}`,
                    line,
                    column: col
                });
            }
            else {
                braceStack.pop();
            }
            col++;
            continue;
        }
        // Outside math mode AND outside {...} node text labels, TikZ coordinates (...) and options [...]
        // must strictly balance and cannot cross a ";" statement terminator
        const inBraceText = braceStack.length > 0;
        const inMath = inSingleDollar || inDoubleDollar || inLatexInlineMath || inLatexDisplayMath;
        if (!inMath && !inBraceText && ch === '"' && tikzDelimStack.some((d) => d.char === '[')) {
            inQuoteOption = !inQuoteOption;
            col++;
            continue;
        }
        if (!inMath && !inBraceText && !inQuoteOption) {
            if (ch === '(' || ch === '[') {
                tikzDelimStack.push({ char: ch, line, column: col });
            }
            else if (ch === ')' || ch === ']') {
                const expected = ch === ')' ? '(' : '[';
                if (tikzDelimStack.length === 0) {
                    issues.push({
                        message: `Unexpected "${ch}" with no matching "${expected}" at line ${line}, col ${col}`,
                        line,
                        column: col
                    });
                }
                else {
                    const top = tikzDelimStack.pop();
                    if (top.char !== expected) {
                        issues.push({
                            message: `Mismatched "${ch}" at line ${line}, col ${col}; expected closing for "${top.char}" opened at line ${top.line}, col ${top.column}`,
                            line,
                            column: col
                        });
                    }
                }
            }
            else if (ch === ';') {
                if (tikzDelimStack.length > 0) {
                    const unclosed = tikzDelimStack.pop();
                    issues.push({
                        message: `Unclosed "${unclosed.char}" before ";" at line ${line} (opened at line ${unclosed.line}, col ${unclosed.column})`,
                        line: unclosed.line,
                        column: unclosed.column
                    });
                }
            }
        }
        col++;
    }
    if (inSingleDollar) {
        issues.push({
            message: 'Unclosed "$" math delimiter',
            line,
            column: col
        });
    }
    if (inDoubleDollar) {
        issues.push({
            message: 'Unclosed "$$" display math delimiter',
            line,
            column: col
        });
    }
    if (inLatexInlineMath) {
        issues.push({
            message: 'Unclosed "\\(" math delimiter',
            line,
            column: col
        });
    }
    if (inLatexDisplayMath) {
        issues.push({
            message: 'Unclosed "\\[" display math delimiter',
            line,
            column: col
        });
    }
    for (const b of braceStack) {
        issues.push({
            message: `Unclosed "{" opened at line ${b.line}, col ${b.column}`,
            line: b.line,
            column: b.column
        });
    }
    for (const d of tikzDelimStack) {
        issues.push({
            message: `Unclosed "${d.char}" opened at line ${d.line}, col ${d.column}`,
            line: d.line,
            column: d.column
        });
    }
    for (const env of envStack) {
        issues.push({
            message: `Unclosed \\begin{${env.name}} opened at line ${env.line}, col ${env.column}`,
            line: env.line,
            column: env.column
        });
    }
    if (!hasPictureCommand && issues.length === 0) {
        issues.push({
            message: 'No TikZ picture environment (\\begin{tikzpicture}, \\begin{tikzcd}) or \\tikz command found',
            line: 1,
            column: 1
        });
    }
    const valid = issues.length === 0;
    const batchable = valid &&
        topLevelPictureCount === 1 &&
        !hasGlobalMacros &&
        !rawCode.includes('\\documentclass') &&
        !rawCode.includes('\\begin{document}');
    return { valid, issues, batchable };
}
