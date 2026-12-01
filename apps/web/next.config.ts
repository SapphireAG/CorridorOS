import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

const API_URL = process.env.API_URL ?? 'http://127.0.0.1:4000';
/** The monorepo root, so a stray lockfile higher up (e.g. in $HOME) is never taken as the root. */
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');

const config: NextConfig = {
  outputFileTracingRoot: ROOT,
  // No floating dev-tools button: the dashboard is projected during the pitch.
  devIndicators: false,
  transpilePackages: ['@corridor/core'],
  // The browser talks to the API through the same origin; banks would call the API directly.
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${API_URL}/api/:path*` }];
  },
};

export default config;
