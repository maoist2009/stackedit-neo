export declare function hashString(input: string): string;
export declare function getMemoryCachedSvg(key: string): string | null;
export declare function preloadTikzMemoryCache(limit?: number): Promise<void>;
export declare function getCachedSvg(key: string): Promise<string | null>;
export declare function setCachedSvg(key: string, svg: string): Promise<void>;
export declare function deleteCachedSvg(key: string): Promise<void>;
export declare function clearTikzCache(): Promise<void>;
/**
 * Namespaces pgf-generated SVG element IDs (clips, gradients, shadings, patterns)
 * so multiple diagrams on the same VitePress page never collide in the DOM.
 */
export declare function namespaceSvgIds(svg: string, uniqueHash: string): string;
