/** Run all deterministic checks: npm test (Node supports --experimental-transform-types). */
import { registerHooks } from 'node:module';

registerHooks({ resolve(specifier, context, nextResolve) {
  if (/^\.{1,2}\//.test(specifier) && context.parentURL?.endsWith('.ts') && !specifier.endsWith('.ts')) specifier += '.ts';
  return nextResolve(specifier, context);
} });

await import('./simulation-regressions.mjs');
await import('./world-activity.mjs');
// Last: this suite installs a lightweight canvas stub for material/geometry construction.
await import('../scripts/verify-train-rendering.ts');
