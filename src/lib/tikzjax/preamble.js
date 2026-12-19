function measureNonAsciiEm(text) {
    let em = 0;
    for (const ch of text) {
        const cp = ch.codePointAt(0) ?? 0;
        if ((cp >= 0x3000 && cp <= 0x303f) ||
            (cp >= 0x3040 && cp <= 0x30ff) ||
            (cp >= 0x4e00 && cp <= 0x9fff) ||
            (cp >= 0xac00 && cp <= 0xd7af) ||
            (cp >= 0xf900 && cp <= 0xfaff) ||
            (cp >= 0xff00 && cp <= 0xffef) ||
            cp === 0x2014 ||
            cp === 0x201c ||
            cp === 0x201d ||
            cp === 0x2026) {
            em += 0.96;
        }
        else if (cp === 0x00b0 || cp === 0x00b7 || cp === 0x2018 || cp === 0x2019 || cp === 0x2022) {
            em += 0.5;
        }
        else {
            em += 0.65;
        }
    }
    return Math.max(0.5, em).toFixed(2);
}
function escapeRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
function rewriteNonAsciiSymbolicCoords(source) {
    const symMatch = source.match(/symbolic\s+x\s+coords\s*=\s*\{([^}]*)\}/);
    if (!symMatch || !/[^\x00-\x7f]/.test(symMatch[1])) {
        return source;
    }
    const rawLabels = symMatch[1]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    if (rawLabels.length === 0)
        return source;
    const aliases = rawLabels.map((_, idx) => `tikzcjksym${idx}`);
    const hasExplicitTickLabels = /xticklabels\s*=/.test(source);
    const replacement = hasExplicitTickLabels
        ? `symbolic x coords={${aliases.join(', ')}}`
        : `symbolic x coords={${aliases.join(', ')}},\n    xticklabels={${rawLabels.join(', ')}}`;
    let updated = source.replace(symMatch[0], replacement);
    for (let i = 0; i < rawLabels.length; i++) {
        const labelPattern = new RegExp(`\\(\\s*${escapeRegExp(rawLabels[i])}\\s*,`, 'g');
        updated = updated.replace(labelPattern, `(${aliases[i]},`);
    }
    return updated;
}
function encodeNonAsciiForTex(source, unicodeTokens) {
    if (!/[^\x00-\x7f]/.test(source))
        return source;
    let out = '';
    let inComment = false;
    let i = 0;
    while (i < source.length) {
        const ch = source[i];
        if (ch === '\n') {
            inComment = false;
            out += ch;
            i++;
            continue;
        }
        if (inComment) {
            out += ch;
            i++;
            continue;
        }
        if (ch === '\\' && i + 1 < source.length) {
            out += ch + source[i + 1];
            i += 2;
            continue;
        }
        if (ch === '%') {
            inComment = true;
            out += ch;
            i++;
            continue;
        }
        const cp = source.codePointAt(i) ?? 0;
        if (cp >= 0x80) {
            let run = '';
            while (i < source.length) {
                const nextCp = source.codePointAt(i) ?? 0;
                if (nextCp < 0x80)
                    break;
                const charStr = String.fromCodePoint(nextCp);
                run += charStr;
                i += charStr.length;
            }
            const tokenId = unicodeTokens.length;
            unicodeTokens.push(run);
            const widthEm = measureNonAsciiEm(run);
            out += `\\tikzjaxcjk{${tokenId}}{${widthEm}}`;
            continue;
        }
        out += ch;
        i++;
    }
    return out;
}
const KNOWN_PACKAGES = [
    {
        pkg: 'pgfplots',
        test: (c) => c.includes('\\addplot') ||
            c.includes('{axis}') ||
            c.includes('{semilogxaxis}') ||
            c.includes('{semilogyaxis}') ||
            c.includes('{loglogaxis}') ||
            c.includes('{polaraxis}') ||
            c.includes('\\pgfplotsset')
    },
    {
        pkg: 'tikz-cd',
        test: (c) => c.includes('{tikzcd}')
    },
    {
        pkg: 'tikz-3dplot',
        test: (c) => c.includes('\\tdplotsetmaincoords') || c.includes('\\tdplotdrawarc')
    },
    {
        pkg: 'amsmath',
        test: (c) => c.includes('\\text{') ||
            c.includes('\\operatorname') ||
            c.includes('\\dfrac') ||
            c.includes('\\binom') ||
            c.includes('\\begin{cases}') ||
            c.includes('\\begin{pmatrix}') ||
            c.includes('\\begin{bmatrix}')
    },
    {
        pkg: 'amssymb',
        test: (c) => c.includes('\\mathbb') ||
            c.includes('\\therefore') ||
            c.includes('\\because') ||
            c.includes('\\square')
    },
    {
        pkg: 'hf-tikz',
        test: (c) => c.includes('\\tikzmarkin')
    }
];
const KNOWN_LIBRARIES = [
    { lib: 'arrows', test: (c) => /(^|[\s\[,])(-latex|latex-|-stealth|stealth-)/m.test(c) },
    { lib: 'arrows.meta', test: (c) => c.includes('arrows.meta') || /->|Latex\[|Stealth\[|Circle\[/.test(c) && /\[[^\]]*(Latex|Stealth|Bracket|Diamond)\b/.test(c) },
    { lib: 'automata', test: (c) => c.includes('initial') && c.includes('state') },
    { lib: 'backgrounds', test: (c) => c.includes('on background layer') || c.includes('show background') },
    { lib: 'calc', test: (c) => c.includes('$(') || c.includes('calc') },
    { lib: 'chains', test: (c) => c.includes('start chain') || c.includes('on chain') },
    { lib: 'circuits.ee.IEC', test: (c) => c.includes('circuit ee IEC') },
    { lib: 'circuits.logic.IEC', test: (c) => c.includes('circuit logic IEC') },
    { lib: 'circuits.logic.US', test: (c) => c.includes('circuit logic US') },
    { lib: 'decorations.markings', test: (c) => c.includes('markings') || c.includes('mark=at position') },
    { lib: 'decorations.pathmorphing', test: (c) => c.includes('snake') || c.includes('zigzag') || c.includes('coil') || c.includes('random steps') },
    { lib: 'decorations.pathreplacing', test: (c) => c.includes('brace') || c.includes('show path construction') },
    { lib: 'decorations.text', test: (c) => c.includes('text along path') },
    { lib: 'fit', test: (c) => /\bfit\s*=/.test(c) },
    { lib: 'intersections', test: (c) => c.includes('name intersections') || c.includes('name path') },
    { lib: 'matrix', test: (c) => c.includes('\\matrix') || c.includes('matrix of') },
    { lib: 'mindmap', test: (c) => c.includes('mindmap') || c.includes('concept color') },
    { lib: 'patterns', test: (c) => /\bpattern\s*=/.test(c) },
    { lib: 'positioning', test: (c) => /\b(right|left|above|below)\s*=/.test(c) },
    { lib: 'quotes', test: (c) => c.includes('quotes') || /\bedge\s*\[\s*"/.test(c) || /\\pic\s*\[[^\]]*"/.test(c) },
    { lib: 'shadows', test: (c) => c.includes('drop shadow') || c.includes('copy shadow') },
    { lib: 'shapes.geometric', test: (c) => c.includes('shapes.geometric') || /\b(diamond|ellipse|trapezium|regular polygon|star)\b/.test(c) },
    { lib: 'shapes.multipart', test: (c) => c.includes('rectangle split') || c.includes('circle split') },
    { lib: 'trees', test: (c) => c.includes('grow=') || c.includes('sibling distance') },
    { lib: '3d', test: (c) => c.includes('canvas is ') },
    { lib: 'angles', test: (c) => c.includes('pic') && c.includes('angle') }
];
function extractDeclaredPackages(text) {
    const declared = new Set();
    const regex = /\\usepackage(?:\[[^\]]*\])?\{([^}]+)\}/g;
    let match;
    while ((match = regex.exec(text)) !== null) {
        for (const pkg of match[1].split(',')) {
            const trimmed = pkg.trim();
            if (trimmed)
                declared.add(trimmed);
        }
    }
    return declared;
}
function extractDeclaredLibraries(text) {
    const declared = new Set();
    const regex = /\\usetikzlibrary\{([^}]+)\}/g;
    let match;
    while ((match = regex.exec(text)) !== null) {
        for (const lib of match[1].split(',')) {
            const trimmed = lib.trim();
            if (trimmed)
                declared.add(trimmed);
        }
    }
    return declared;
}
/**
 * Normalizes raw TikZ/LaTeX snippets into the structure expected by @drgrice1/tikzjax's run-tex.js.
 * - Extracts full-document wrappers if present (since run-tex.js wraps input in \begin{document}...\end{document})
 * - Deduplicates \usepackage and \usetikzlibrary calls to prevent LaTeX option clashes
 * - Injects \nonstopmode so TeX never blocks waiting for interactive stdin on errors
 */
export function prepareTikzInput(rawCode, meta, globalPreamble = '') {
    let code = rawCode.trim();
    let extractedPreamble = '';
    // If user pasted a complete LaTeX document, extract preamble and body cleanly
    const beginDocMatch = code.match(/\\begin\{document\}/);
    const endDocMatch = code.match(/\\end\{document\}/);
    if (beginDocMatch && beginDocMatch.index !== undefined) {
        const beforeDoc = code.slice(0, beginDocMatch.index);
        // Strip \documentclass[...] {...} from preamble because run-tex.js already loads standalone/article in core.dump
        extractedPreamble = beforeDoc
            .replace(/\\documentclass(?:\[[^\]]*\])?\{[^}]*\}/g, '')
            .trim();
        const bodyStart = beginDocMatch.index + beginDocMatch[0].length;
        const bodyEnd = endDocMatch && endDocMatch.index !== undefined && endDocMatch.index > bodyStart
            ? endDocMatch.index
            : code.length;
        code = code.slice(bodyStart, bodyEnd).trim();
    }
    // Also allow \usepackage / \usetikzlibrary written right before \begin{tikzpicture} in snippet mode
    const combinedContext = `${globalPreamble}\n${extractedPreamble}\n${meta?.preamble || ''}\n${code}`;
    const declaredPackages = extractDeclaredPackages(combinedContext);
    const declaredLibraries = extractDeclaredLibraries(combinedContext);
    const texPackages = {};
    for (const pkg of meta?.packages || []) {
        const clean = pkg.trim();
        if (clean && !declaredPackages.has(clean)) {
            texPackages[clean] = '';
            declaredPackages.add(clean);
        }
    }
    for (const { pkg, test } of KNOWN_PACKAGES) {
        if (!declaredPackages.has(pkg) && test(code)) {
            texPackages[pkg] = '';
            declaredPackages.add(pkg);
        }
    }
    const librariesToAdd = [];
    for (const lib of meta?.libraries || []) {
        const clean = lib.trim();
        if (clean && !declaredLibraries.has(clean)) {
            librariesToAdd.push(clean);
            declaredLibraries.add(clean);
        }
    }
    for (const { lib, test } of KNOWN_LIBRARIES) {
        if (!declaredLibraries.has(lib) && test(code)) {
            librariesToAdd.push(lib);
            declaredLibraries.add(lib);
        }
    }
    const preambleParts = ['\\nonstopmode'];
    if (globalPreamble.trim())
        preambleParts.push(globalPreamble.trim());
    if (extractedPreamble)
        preambleParts.push(extractedPreamble);
    if (meta?.preamble?.trim())
        preambleParts.push(meta.preamble.trim());
    // Automatically enable compat=1.16 if pgfplots is injected and user didn't specify \pgfplotsset
    if (texPackages['pgfplots'] !== undefined && !combinedContext.includes('\\pgfplotsset')) {
        preambleParts.push('\\pgfplotsset{compat=1.16}');
    }
    // TikZJax's dvi2html only embeds CM/AMS/Euler TFM fonts and lacks TS1 (e.g. tcrm1000/tcrm0900)
    const ts1Shims = [];
    if (code.includes('\\textdegree') &&
        !combinedContext.includes('\\renewcommand{\\textdegree}') &&
        !combinedContext.includes('\\DeclareRobustCommand{\\textdegree}')) {
        ts1Shims.push('\\DeclareRobustCommand{\\textdegree}{\\ensuremath{^\\circ}}');
    }
    if ((code.includes('\\$') || code.includes('\\textdollar')) &&
        !combinedContext.includes('\\DeclareRobustCommand{\\textdollar}')) {
        ts1Shims.push('\\DeclareRobustCommand{\\textdollar}{\\ensuremath{\\$}}');
    }
    if ((code.includes('\\{') || code.includes('\\textbraceleft')) &&
        !combinedContext.includes('\\DeclareRobustCommand{\\textbraceleft}')) {
        ts1Shims.push('\\DeclareRobustCommand{\\textbraceleft}{\\ensuremath{\\{}}');
    }
    if ((code.includes('\\}') || code.includes('\\textbraceright')) &&
        !combinedContext.includes('\\DeclareRobustCommand{\\textbraceright}')) {
        ts1Shims.push('\\DeclareRobustCommand{\\textbraceright}{\\ensuremath{\\}}}');
    }
    if (ts1Shims.length > 0) {
        preambleParts.push(`\\AtBeginDocument{${ts1Shims.join('')}}`);
    }
    // Move any leading \usepackage / \usetikzlibrary lines inside snippet into preamble if they appear before \begin{...}
    const snippetPreambleLines = [];
    const bodyLines = [];
    let seenBegin = false;
    for (const line of code.split('\n')) {
        const trimmed = line.trim();
        if (!seenBegin && (trimmed.startsWith('\\usepackage') || trimmed.startsWith('\\usetikzlibrary') || trimmed.startsWith('\\pgfplotsset'))) {
            snippetPreambleLines.push(line);
        }
        else {
            if (trimmed.startsWith('\\begin{'))
                seenBegin = true;
            bodyLines.push(line);
        }
    }
    if (snippetPreambleLines.length > 0) {
        preambleParts.push(snippetPreambleLines.join('\n'));
        code = bodyLines.join('\n').trim();
    }
    const unicodeTokens = [];
    const normalizedBody = encodeNonAsciiForTex(rewriteNonAsciiSymbolicCoords(code), unicodeTokens);
    const normalizedPreambleParts = preambleParts.map((part) => encodeNonAsciiForTex(part, unicodeTokens));
    if (unicodeTokens.length > 0) {
        normalizedPreambleParts.unshift('\\protected\\def\\tikzjaxcjk#1#2{\\leavevmode\\hbox to #2em{\\vrule width 0pt height 0.88em depth 0.16em\\special{dvisvgm:raw <!--cjk:#1:#2-->}M\\hss}}');
    }
    const addToPreamble = normalizedPreambleParts.join('\n') + '\n';
    const tikzLibraries = librariesToAdd.join(',');
    const cacheSignature = JSON.stringify({
        body: normalizedBody,
        texPackages,
        tikzLibraries,
        addToPreamble,
        unicodeTokens
    });
    return {
        body: normalizedBody,
        texPackages,
        tikzLibraries,
        addToPreamble,
        unicodeTokens,
        cacheSignature
    };
}
