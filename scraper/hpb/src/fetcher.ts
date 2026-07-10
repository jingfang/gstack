/**
 * Page fetcher: drives the gstack `browse` CLI (a persistent headless
 * Chromium server) and enforces polite crawl pacing.
 *
 * Per page: `goto <url>` (waits for domcontentloaded, reports HTTP status)
 * → `wait --load` (best-effort) → `html` (full document). Between pages we
 * sleep a configurable delay + jitter (default 2.5s ± 0.5s). 403/429/5xx
 * responses are retried with exponential backoff.
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { FetchResult } from './types';

export interface FetcherOptions {
  /** Base delay between page fetches, ms. Default 2500. Do not go lower. */
  delayMs?: number;
  /** Random jitter added to each delay, ms. Default 500. */
  jitterMs?: number;
  /** Max retries on 403/429/5xx or command failure. Default 3. */
  maxRetries?: number;
  /** Override the browse invocation, e.g. ["/path/to/browse"]. */
  browseCmd?: string[];
}

export class Fetcher {
  private delayMs: number;
  private jitterMs: number;
  private maxRetries: number;
  private browseCmd: string[];
  private lastFetchAt = 0;

  constructor(opts: FetcherOptions = {}) {
    this.delayMs = opts.delayMs ?? 2500;
    this.jitterMs = opts.jitterMs ?? 500;
    this.maxRetries = opts.maxRetries ?? 3;
    this.browseCmd = opts.browseCmd ?? resolveBrowseCmd();
  }

  /** Fetch a page's full HTML through the browser. */
  async fetchPage(url: string): Promise<FetchResult> {
    return this.withRetries(url, async () => {
      const status = await this.goto(url);
      await this.run(['wait', '--load']).catch(() => {}); // best-effort
      const html = await this.run(['html']);
      return { url, status, html };
    });
  }

  /** Fetch a text resource (e.g. robots.txt) rendered in the browser. */
  async fetchText(url: string): Promise<{ status: number; text: string }> {
    const r = await this.withRetries(url, async () => {
      const status = await this.goto(url);
      const text = await this.run(['text']);
      return { url, status, html: text };
    });
    return { status: r.status, text: r.html };
  }

  private async goto(url: string): Promise<number> {
    await this.pace();
    const out = await this.run(['goto', url]);
    // browse prints: "Navigated to <url> (<status>)"
    const m = out.match(/\((\d{3})\)\s*$/m);
    return m ? Number.parseInt(m[1], 10) : 0;
  }

  private async withRetries(url: string, attempt: () => Promise<FetchResult>): Promise<FetchResult> {
    let lastErr: unknown = null;
    for (let i = 0; i <= this.maxRetries; i++) {
      if (i > 0) {
        const backoff = 5000 * 2 ** (i - 1);
        console.error(`  retry ${i}/${this.maxRetries} for ${url} in ${backoff / 1000}s`);
        await Bun.sleep(backoff);
      }
      try {
        const result = await attempt();
        if (result.status === 429 || result.status === 403 || result.status >= 500) {
          lastErr = new Error(`HTTP ${result.status} for ${url}`);
          continue;
        }
        return result;
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  }

  /** Sleep so consecutive fetches are at least delay+jitter apart. */
  private async pace(): Promise<void> {
    const gap = this.delayMs + Math.random() * this.jitterMs;
    const waitFor = this.lastFetchAt + gap - Date.now();
    if (waitFor > 0) await Bun.sleep(waitFor);
    this.lastFetchAt = Date.now();
  }

  private async run(args: string[]): Promise<string> {
    const proc = Bun.spawn([...this.browseCmd, ...args], {
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (exitCode !== 0) {
      throw new Error(`browse ${args[0]} failed (exit ${exitCode}): ${(stderr || stdout).slice(0, 500)}`);
    }
    return stdout;
  }
}

/**
 * Resolve how to invoke the browse CLI:
 * 1. $GSTACK_BROWSE_BIN
 * 2. compiled binary at <repo>/browse/dist/browse
 * 3. `bun run <repo>/browse/src/cli.ts`
 */
export function resolveBrowseCmd(): string[] {
  const envBin = process.env.GSTACK_BROWSE_BIN;
  if (envBin) return [envBin];

  const repoRoot = join(import.meta.dir, '..', '..', '..');
  const dist = join(repoRoot, 'browse', 'dist', 'browse');
  if (existsSync(dist)) return [dist];

  const cli = join(repoRoot, 'browse', 'src', 'cli.ts');
  if (existsSync(cli)) return ['bun', 'run', cli];

  throw new Error(
    'Cannot find the browse CLI. Set GSTACK_BROWSE_BIN or run from a gstack checkout (bun run build to compile it).'
  );
}
