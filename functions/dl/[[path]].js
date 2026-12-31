/**
 * /dl/* —— 同域下载代理
 *
 * 把 R2 桶里的测试版 zip 通过 tnt-game-site.pages.dev 自己的域名流式返回，
 * 这样国内能打开 wiki 的玩家也能下载（不必依赖被墙的 r2.dev）。
 *
 * 需要 Pages 项目里绑定一个 R2 bucket binding：R2_BUCKET → tnt-downloads
 */

const FILE_KEY = 'MONSTER-GIRL-SYNTHESIS-PARK_v0.1.3_Windows.zip';
const FILE_NAME = 'MONSTER-GIRL-SYNTHESIS-PARK_v0.1.3_Windows.zip';

function notFound() {
  return new Response('Not Found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
}

function missingBinding() {
  return new Response(
    'Download is not configured: missing R2 binding R2_BUCKET',
    { status: 500, headers: { 'content-type': 'text/plain; charset=utf-8' } }
  );
}

function baseHeaders(obj) {
  const headers = new Headers();
  if (obj && typeof obj.writeHttpMetadata === 'function') obj.writeHttpMetadata(headers);
  headers.set('content-type', 'application/zip');
  headers.set('content-disposition', `attachment; filename="${FILE_NAME}"`);
  headers.set('accept-ranges', 'bytes');
  if (obj && obj.httpEtag) headers.set('etag', obj.httpEtag);
  // 版本号固定在文件名里，内容不会变 → 可以长期缓存
  headers.set('cache-control', 'public, max-age=31536000, immutable');
  return headers;
}

export async function onRequest(context) {
  const { request, env } = context;

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
  }

  const bucket = env.R2_BUCKET;
  if (!bucket) return missingBinding();

  try {
    if (request.method === 'HEAD') {
      const obj = await bucket.head(FILE_KEY);
      if (!obj) return notFound();
      const headers = baseHeaders(obj);
      headers.set('content-length', String(obj.size));
      return new Response(null, { status: 200, headers });
    }

    const hasRange = Boolean(request.headers.get('range'));
    const obj = await bucket.get(FILE_KEY, hasRange ? { range: request.headers } : undefined);
    if (!obj) return notFound();

    const headers = baseHeaders(obj);

    // 条件请求：If-None-Match 命中 → 304
    const inm = request.headers.get('if-none-match');
    if (inm && obj.httpEtag && inm === obj.httpEtag) {
      return new Response(null, { status: 304, headers });
    }

    // Range 请求 → 206 Partial Content
    if (hasRange) {
      const r = obj.range;
      if (r && typeof r === 'object' && typeof r.offset === 'number' && typeof r.length === 'number') {
        headers.set('content-range', `bytes ${r.offset}-${r.offset + r.length - 1}/${obj.size}`);
        headers.set('content-length', String(r.length));
        return new Response(obj.body, { status: 206, headers });
      }
      // R2 无法满足该 Range → 416
      return new Response('Range Not Satisfiable', {
        status: 416,
        headers: { 'content-range': `bytes */${obj.size}`, 'accept-ranges': 'bytes' },
      });
    }

    headers.set('content-length', String(obj.size));
    return new Response(obj.body, { status: 200, headers });
  } catch (err) {
    const msg = String((err && err.message) || err);
    if (msg.includes('10039')) {
      // Range Not Satisfiable
      return new Response('Range Not Satisfiable', { status: 416, headers: { 'content-type': 'text/plain' } });
    }
    return new Response('Download error: ' + msg, { status: 500, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }
}
