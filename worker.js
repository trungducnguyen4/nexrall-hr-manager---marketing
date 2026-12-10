import { handle, handleScheduled } from './server.js';
import { ChatRoom } from './src/chat-room.js';
import { AppSyncHub } from './src/sync-hub.js';
import { AuditController } from './server/controllers/audit.controller.js';

function secureAssetResponse(response, pathname) {
  const headers = new Headers(response.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)');
  if (pathname === '/' || pathname.endsWith('.html')) {
    headers.set('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    // The UI is a module SPA and currently loads a vetted logo from R2.
    headers.set('Content-Security-Policy', "default-src 'self'; img-src 'self' https://pub-84c3902526ad4c82b488275b43b39e3a.r2.dev https://api.vietqr.io data:; style-src 'self' 'unsafe-inline'; script-src 'self' https://cdn.tailwindcss.com; connect-src 'self'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'");
  } else if (pathname === '/sw.js' || pathname === '/manifest.webmanifest') {
    headers.set('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  } else if (pathname.endsWith('.js') || pathname.endsWith('.css')) {
    headers.set('Cache-Control', 'no-cache, must-revalidate');
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // Live Security Audit Dashboard (CHỈ HOẠT ĐỘNG TRÊN DEMO WORKER)
    const isDemo = url.hostname.includes('demo') || String(env?.ENVIRONMENT || '').toLowerCase() === 'demo';
    if (url.pathname === '/audit' || url.pathname === '/audit/' || url.pathname === '/admin-audit') {
      if (isDemo) {
        return AuditController.renderUi();
      }
      return new Response('Not Found', { status: 404 });
    }

    if (url.pathname.startsWith('/api/')) {
      try {
        return await handle(request, env, ctx);
      } catch (error) {
        const errorId = crypto.randomUUID();
        console.error('Unhandled API error', { errorId, path: url.pathname, message: String(error?.message || error), stack: error?.stack });
        return new Response(JSON.stringify({ error: `Không thể xử lý yêu cầu. Mã tham chiếu: ${errorId}`, code: 'UNEXPECTED_API_ERROR', error_id: errorId }), {
          status: 500,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store, max-age=0',
            'X-Content-Type-Options': 'nosniff',
            'X-Frame-Options': 'DENY',
            'Referrer-Policy': 'no-referrer',
          },
        });
      }
    }

    const assetResponse = await env.ASSETS.fetch(request);
    if (assetResponse.status !== 404) return secureAssetResponse(assetResponse, url.pathname);
    if (url.pathname.includes('.')) return secureAssetResponse(assetResponse, url.pathname);

    const indexUrl = new URL('/index.html', url);
    return secureAssetResponse(await env.ASSETS.fetch(new Request(indexUrl, request)), '/index.html');
  },

  async scheduled(event, env) {
    if (event?.cron === '*/10 * * * *') {
      const target = String(env?.N8N_KEEPALIVE_URL || 'https://netviet-hr-n8n.onrender.com/healthz').trim();
      if (target) {
        try {
          await fetch(target, { method: 'GET', headers: { 'User-Agent': 'NetViet-HR-KeepAlive/1.0' } });
        } catch (err) {
          console.warn('n8n keep-alive ping failed:', err?.message || err);
        }
      }
      return;
    }
    return handleScheduled(event, env);
  },
};

export { ChatRoom, AppSyncHub };
