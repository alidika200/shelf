import { env } from 'node:process';

// Keep /api on the browser's origin, including Set-Cookie on login.
if (!env.RENDER_API_ORIGIN || !URL.canParse(env.RENDER_API_ORIGIN)) {
  throw new Error('RENDER_API_ORIGIN is missing or invalid.');
}
const origin = new URL(env.RENDER_API_ORIGIN);
if (
  origin.protocol !== 'https:' ||
  origin.pathname !== '/' ||
  origin.search ||
  origin.hash ||
  origin.username ||
  origin.password
) {
  throw new Error('Set RENDER_API_ORIGIN to the HTTPS origin of the Render service.');
}

// Set the Vercel project root to web/ and include workspace files outside it.
export const config = {
  framework: 'vite',
  installCommand: 'cd .. && npm ci',
  buildCommand: 'cd .. && npm run build -w shared && npm run build -w web',
  outputDirectory: 'dist',
  rewrites: [
    { source: '/api/:path*', destination: `${origin.origin}/api/:path*` },
    { source: '/(.*)', destination: '/index.html' },
  ],
};
