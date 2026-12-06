/**
 * Web-only dev proxy for the music app.
 *
 * Browsers block the app's direct API calls (CORS + forbidden `User-Agent`
 * header), while native has no CORS. This tiny server (no dependencies, Node
 * built-ins only) forwards whitelisted hosts and adds the required headers
 * server-side, returning `Access-Control-Allow-Origin: *` so Chrome can load
 * songs during local web testing.
 *
 * Native code paths are untouched — clients only use this when
 * `Platform.OS === 'web'` (see `src/api/web-proxy.ts`).
 *
 * Usage: `npm run proxy` (port 8083), then `npx expo start --web`.
 */

const http = require('node:http');

const PORT = Number(process.env.WEB_PROXY_PORT || 8083);

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const REFERER = 'https://www.jiosaavn.com';

const ALLOWED_HOSTS = new Set([
  'www.jiosaavn.com',
  'music.youtube.com',
  'youtubei.googleapis.com',
  'www.youtube.com',
  'youtu.be',
  'genius.com',
  'gaana.com',
  'www.gaana.com',
  'api.lyrics.ovh',
  'api.tavily.com',
  'commons.wikimedia.org',
  'api.openverse.org',
]);

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,X-Goog-Visitor-Id,X-YouTube-Client-Name,X-YouTube-Client-Version');
  res.setHeader('Access-Control-Max-Age', '600');
}

function send(res, status, body, contentType) {
  cors(res);
  res.writeHead(status, { 'Content-Type': contentType });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function forward(url, { method = 'GET', headers = {}, body = undefined, timeoutMs = 15000 }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { method, headers, body, signal: controller.signal });
    const buf = Buffer.from(await response.arrayBuffer());
    return { status: response.status, contentType: response.headers.get('content-type') || 'application/octet-stream', buf };
  } finally {
    clearTimeout(timer);
  }
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'OPTIONS') {
      cors(res);
      res.writeHead(204);
      res.end();
      return;
    }

    const reqUrl = new URL(req.url || '/', 'http://localhost');

    if (reqUrl.pathname === '/health') {
      send(res, 200, 'ok', 'text/plain');
      return;
    }

    // GET /jiosaavn?<jiosaavn query> -> https://www.jiosaavn.com/api.php?...
    if (reqUrl.pathname === '/jiosaavn' && req.method === 'GET') {
      const target = `https://www.jiosaavn.com/api.php${reqUrl.search}`;
      const out = await forward(target, {
        headers: { Referer: REFERER, 'User-Agent': UA, Accept: 'application/json, text/javascript, */*' },
      });
      send(res, out.status, out.buf, out.contentType);
      return;
    }

    // POST /youtubei/<service>?key=... (search|browse|next|player|visitor_id)
    // or /youtubei/music/get_search_suggestions?key=... (autocomplete)
    const yt = /^\/youtubei\/(search|browse|next|player|visitor_id|music\/get_search_suggestions)$/.exec(reqUrl.pathname || '');
    if (yt && req.method === 'POST') {
      const service = yt[1];
      const upstreamHost =
        service === 'player' || service === 'visitor_id'
          ? 'https://youtubei.googleapis.com'
          : 'https://music.youtube.com';
      const target = `${upstreamHost}/youtubei/v1/${service}${reqUrl.search}`;
      const body = await readBody(req);
      const headers = { 'Content-Type': 'application/json', 'User-Agent': UA };
      const visitor = req.headers['x-goog-visitor-id'];
      if (typeof visitor === 'string' && visitor) headers['X-Goog-Visitor-Id'] = visitor;
      const out = await forward(target, { method: 'POST', headers, body });
      send(res, out.status, out.buf, out.contentType);
      return;
    }

    // GET /img?url=<encoded> for artwork on web. Same-origin image loads;
    // allowlisted to image CDNs only. (Planned use — see webImage().)
    if (reqUrl.pathname === '/img' && req.method === 'GET') {
      const target = reqUrl.searchParams.get('url') || '';
      let host = '';
      try {
        host = new URL(target).hostname.toLowerCase();
      } catch {
        send(res, 400, 'Bad url', 'text/plain');
        return;
      }
      const ok =
        host.endsWith('.saavncdn.com') ||
        host.endsWith('.googleusercontent.com') ||
        host === 'i.ytimg.com' ||
        host.endsWith('.ytimg.com') ||
        host.endsWith('.jiosaavn.com');
      if (!ok) {
        send(res, 403, 'Host not allowed', 'text/plain');
        return;
      }
      const out = await forward(target, { headers: { 'User-Agent': UA, Accept: 'image/*,*/*' } });
      cors(res);
      res.writeHead(out.status, {
        'Content-Type': out.contentType,
        'Cache-Control': 'public, max-age=86400',
      });
      res.end(out.buf);
      return;
    }

    // GET /api?url=<encoded> for keyless JSON APIs on web (host allowlisted).
    // Native calls these hosts directly; only the browser needs the proxy.
    if (reqUrl.pathname === '/api' && req.method === 'GET') {
      const target = reqUrl.searchParams.get('url') || '';
      let fullHost = '';
      let host = '';
      try {
        fullHost = new URL(target).hostname.toLowerCase();
        host = fullHost.replace(/^www\./, '');
      } catch {
        send(res, 400, 'Bad url', 'text/plain');
        return;
      }
      if (!ALLOWED_HOSTS.has(fullHost) && !ALLOWED_HOSTS.has(host)) {
        send(res, 403, 'Host not allowed', 'text/plain');
        return;
      }
      const out = await forward(target, {
        headers: {
          'User-Agent': UA,
          Accept: req.headers.accept || 'application/json',
        },
      });
      send(res, out.status, out.buf, out.contentType);
      return;
    }

    // GET /page?url=<encoded> for playlist-link page scrapes (host allowlisted).
    if (reqUrl.pathname === '/page' && req.method === 'GET') {
      const target = reqUrl.searchParams.get('url') || '';
      let host = '';
      try {
        host = new URL(target).hostname.replace(/^www\.|^m\./, '').toLowerCase();
        if (host.startsWith('www.')) host = host.slice(4);
      } catch {
        send(res, 400, 'Bad url', 'text/plain');
        return;
      }
      const fullHost = (() => {
        try {
          return new URL(target).hostname.toLowerCase();
        } catch {
          return '';
        }
      })();
      const ok =
        ALLOWED_HOSTS.has(fullHost) || ALLOWED_HOSTS.has(host) || fullHost.endsWith('.jiosaavn.com');
      if (!ok) {
        send(res, 403, 'Host not allowed', 'text/plain');
        return;
      }
      // Genius challenges a browser User-Agent from non-browser traffic, so it
      // gets the app's Accept header only. Gaana wants its own referer; other
      // page hosts keep the JioSaavn referer/UA they expect.
      const genius = fullHost.endsWith('genius.com');
      const gaana = fullHost === 'gaana.com' || fullHost.endsWith('.gaana.com');
      const out = await forward(target, {
        headers: genius
          ? { Accept: req.headers.accept || 'text/html,*/*' }
          : {
              Referer: gaana ? 'https://gaana.com/' : REFERER,
              'User-Agent': UA,
              Accept: 'text/html,*/*',
            },
      });
      send(res, out.status, out.buf, out.contentType);
      return;
    }

    send(res, 404, 'Not found', 'text/plain');
  } catch (e) {
    send(res, 502, `Proxy error: ${e instanceof Error ? e.message : String(e)}`, 'text/plain');
  }
});

server.listen(PORT, () => {
  console.log(`web-proxy listening on http://localhost:${PORT}`);
});
