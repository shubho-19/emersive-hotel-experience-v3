// The two Node calls vite.config.ts makes, so the config type-checks without adding @types/node.
declare module 'node:fs' {
  export function statSync(path: string): { size: number };
  export function readdirSync(path: string): string[];
}
