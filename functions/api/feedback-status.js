/**
 * /api/feedback-status —— 反馈板「已解决」状态
 *
 * GET  公开读取：返回 { ok, resolved, updatedAt }
 * POST 需要请求头 x-fb-author-key（Cloudflare Pages 环境变量 FEEDBACK_ADMIN_KEY）
 *      { action: 'verify' }           验证作者密码，并返回当前状态
 *      { action: 'set', id, resolved } 标记/取消某条帖子为已解决
 *
 * 状态存在 R2 桶（绑定 R2_BUCKET，桶 tnt-downloads）的 feedback/status.json 中。
 * 不改动任何 Twikoo 评论内容；旧版本/隐藏的评论 ID 也可以安全保留。
 */

const STATUS_KEY = 'feedback/status.json';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function readStatus(bucket) {
  try {
    const obj = await bucket.get(STATUS_KEY);
    if (!obj) return { updatedAt: 0, resolved: {} };
    const data = JSON.parse(await obj.text());
    const resolved = {};
    if (data && data.resolved && typeof data.resolved === 'object') {
      for (const id of Object.keys(data.resolved)) {
        if (/^[a-f0-9]{32}$/i.test(id)) {
          const entry = data.resolved[id];
          resolved[id] = entry && typeof entry === 'object' ? entry : { at: 0 };
        }
      }
    }
    return { updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : 0, resolved };
  } catch (err) {
    return { updatedAt: 0, resolved: {} };
  }
}

async function writeStatus(bucket, data) {
  await bucket.put(STATUS_KEY, JSON.stringify(data), {
    httpMetadata: { contentType: 'application/json; charset=utf-8' },
  });
}

export async function onRequest(context) {
  const { request, env } = context;
  const bucket = env.R2_BUCKET;
  if (!bucket) return json({ ok: false, error: '服务端未绑定存储桶' }, 500);

  if (request.method === 'GET') {
    const data = await readStatus(bucket);
    return json({ ok: true, resolved: data.resolved, updatedAt: data.updatedAt });
  }

  if (request.method !== 'POST') {
    return new Response(JSON.stringify({ ok: false, error: 'Method Not Allowed' }), {
      status: 405,
      headers: { 'content-type': 'application/json; charset=utf-8', Allow: 'GET, POST' },
    });
  }

  const adminKey = env.FEEDBACK_ADMIN_KEY;
  if (!adminKey) return json({ ok: false, error: '服务端未配置作者密码' }, 500);

  const provided = request.headers.get('x-fb-author-key') || '';
  if (!safeEqual(provided, adminKey)) return json({ ok: false, error: '作者密码不正确' }, 403);

  let body;
  try {
    body = await request.json();
  } catch (err) {
    return json({ ok: false, error: '请求内容不是合法的 JSON' }, 400);
  }
  const action = body && body.action;
  if (action !== 'verify' && action !== 'set') return json({ ok: false, error: '未知操作' }, 400);

  const data = await readStatus(bucket);
  if (action === 'verify') {
    return json({ ok: true, resolved: data.resolved, updatedAt: data.updatedAt });
  }

  const id = String(body.id || '');
  if (!/^[a-f0-9]{32}$/i.test(id)) return json({ ok: false, error: '评论 ID 不合法' }, 400);
  if (typeof body.resolved !== 'boolean') return json({ ok: false, error: 'resolved 必须是 true 或 false' }, 400);

  if (body.resolved) {
    data.resolved[id] = { at: Date.now() };
  } else {
    delete data.resolved[id];
  }
  data.updatedAt = Date.now();

  try {
    await writeStatus(bucket, data);
  } catch (err) {
    return json({ ok: false, error: '保存失败，请稍后再试' }, 500);
  }

  return json({ ok: true, resolved: data.resolved, updatedAt: data.updatedAt });
}
