import { type TikzFenceMeta } from './preamble.js';
export declare const DEFAULT_TIKZJAX_CDN = "https://cdn.jsdelivr.net/npm/@drgrice1/tikzjax@1.0.0-beta24/dist";
export interface TikzJaxClientConfig {
    baseUrl?: string;
    fontsCssUrl?: string;
    dumpUrl?: string;
    pgfplotsDumpUrl?: string;
    timeoutMs?: number;
    heavyTimeoutMs?: number;
    idleTimeoutMs?: number;
    globalPreamble?: string;
    enableStandbyPrewarm?: boolean;
    enableBatching?: boolean;
    enableSyntaxPrecheck?: boolean;
}
export interface TikzTaskHandle {
    taskId: string;
    cacheKey: string;
    promise: Promise<string>;
    cancel: () => void;
    setPriority: (priority: 'high' | 'normal') => void;
}
export declare const tikzLogState: {
    logs: {
        msg: string;
        time: string;
        type: "info" | "error" | "worker";
    }[];
    activeTasks: number;
    fastBusy: boolean;
    heavyBusy: boolean;
};
export declare function addGlobalLog(msg: string, type?: 'info' | 'error' | 'worker'): void;
export declare function configureTikzJax(next: TikzJaxClientConfig): void;
export declare function ensureTikzFontsLoaded(): Promise<void>;
/**
 * Embeds only the @font-face WOFF2 rules actually referenced by this SVG
 * so copied or downloaded SVGs render identically outside VitePress.
 */
export declare function exportPortableSvg(svg: string): Promise<string>;
export declare function warmupTikzEngine(): void;
export declare function enqueueTikzTask(options: {
    code: string;
    meta?: TikzFenceMeta;
    priority?: 'high' | 'normal';
    onLog?: (msg: string) => void;
}): TikzTaskHandle;
/**
 * Legacy-compatible helper for skipping/cancelling by raw TikZ code.
 */
export declare function skipTask(code: string): void;
/**
 * Legacy-compatible promise helper.
 */
export declare function renderTikz(code: string, onLog?: (msg: string) => void): Promise<string>;
