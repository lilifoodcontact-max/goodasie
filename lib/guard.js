/* Shared helper for the AI endpoints (chat, recognize-*).
   1) Requires a valid session cookie (same "gsid" cookie that /api/auth sets).
   2) Limits how many AI requests each company can make per day, so nobody can
      burn the Claude credit, even with a valid account.
   Limits can be changed in Vercel > Settings > Environment Variables:
   AI_DAILY_LIMIT (invoice and receipt recognition, default 200 per day),
   CHAT_DAILY_LIMIT (chat messages, default 100 per day).
   Counters are stored under "usage:..." keys, outside the "company:<id>:..."
   namespace, so /api/data can never read or reset them.
   NOTE: intentionally avoids "//" line comments in the middle of code, so this
   still works even if line breaks get flattened during copy/paste. */

function parseCookies(req){
  const header = req.headers.cookie || '';
  const out = {};
  header.split(';').forEach(function(part){
    const idx = part.indexOf('=');
    if(idx === -1) return;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if(k) out[k] = decodeURIComponent(v);
  });
  return out;
}

async function redisCmd(args){
  const url = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;
  if(!url || !token){ throw new Error('Base de données non configurée (KV_REST_API_URL manquant sur Vercel).'); }
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(args)
  });
  const data = await r.json();
  if(data && data.error){ throw new Error(String(data.error)); }
  return data.result;
}

async function getSession(req){
  const cookies = parseCookies(req);
  if(!cookies.gsid) return null;
  const raw = await redisCmd(['GET', 'session:' + cookies.gsid]);
  if(!raw) return null;
  return JSON.parse(raw);
}

async function guard(req, res, options){
  const kind = (options && options.kind === 'chat') ? 'chat' : 'recognize';
  const envName = kind === 'chat' ? 'CHAT_DAILY_LIMIT' : 'AI_DAILY_LIMIT';
  const fallbackLimit = kind === 'chat' ? 100 : 200;
  const envLimit = Number(process.env[envName]);
  const limit = (isFinite(envLimit) && envLimit > 0) ? envLimit : fallbackLimit;

  let session;
  try{
    session = await getSession(req);
  }catch(e){
    res.status(500).json({ error: e.message || 'Erreur serveur.' });
    return null;
  }
  if(!session){
    res.status(401).json({ error: 'Non connecté.' });
    return null;
  }

  try{
    const day = new Date().toISOString().slice(0, 10);
    const key = 'usage:' + session.companyId + ':' + kind + ':' + day;
    const count = Number(await redisCmd(['INCR', key]));
    if(count === 1){ await redisCmd(['EXPIRE', key, '172800']); }
    if(count > limit){
      res.status(429).json({ error: 'Limite quotidienne atteinte (' + limit + ' requêtes IA par jour). Réessaie demain.' });
      return null;
    }
  }catch(e){
    res.status(500).json({ error: e.message || 'Erreur serveur.' });
    return null;
  }

  return session;
}

module.exports = { guard: guard };
