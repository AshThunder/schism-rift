/**
 * Browser polyfills loaded as the very first static import in `src/main.tsx`.
 *
 * In native ESM (`vite dev`), static `import` statements are hoisted and
 * evaluated in source order before the importing module's body runs. Placing
 * polyfill setup in its own module guarantees `globalThis.Buffer`, `global`,
 * and `process` are initialized before `@solana/web3.js` / `@solana/spl-token`
 * execute top-level `Buffer.from(...)` calls.
 */

import { Buffer } from 'buffer';

const g = globalThis as Record<string, unknown>;

if (typeof g['global'] === 'undefined') {
  try {
    g['global'] = globalThis;
  } catch {
    // Ignore if host environment or browser extension defines read-only global
  }
}

const existingBuffer = g['Buffer'] as { from?: unknown } | undefined;
if (!existingBuffer || typeof existingBuffer.from !== 'function') {
  try {
    g['Buffer'] = Buffer;
  } catch {
    // Ignore if host environment or browser extension defines read-only Buffer
  }
}

if (typeof g['process'] === 'undefined') {
  try {
    g['process'] = { env: {} };
  } catch {
    // Ignore if host environment or browser extension defines read-only process
  }
} else if (typeof g['process'] === 'object' && g['process'] !== null) {
  const proc = g['process'] as Record<string, unknown>;
  if (typeof proc['env'] === 'undefined') {
    try {
      proc['env'] = {};
    } catch {
      // Ignore if host environment or browser extension defines read-only process.env
    }
  }
}
