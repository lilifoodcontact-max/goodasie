/* Vercel Serverless Function.
   Reads a supplier invoice (photo or PDF): supplier name, total TTC and product lines.
   Tries Claude first, falls back to Gemini automatically if Claude fails.
   Keys live only in Vercel environment variables:
   ANTHROPIC_API_KEY (Claude), GEMINI_API_KEY (fallback), CLAUDE_MODEL (optional).
   NOTE: no "//" line comments in the middle of code, so it still works
   even if line breaks get flattened during copy/paste. */

const PROMPT = [
  "Tu lis la photo ou le PDF d'une facture ou d'un bon de livraison envoyé PAR un fournisseur À un restaurant.",
  "Extrais :",
  "1) supplierName : le nom de l'entreprise FOURNISSEUR qui a émis le document (pas le destinataire), ou null si incertain.",
  "2) amount : le MONTANT TOTAL TTC à payer (nombre pur, point décimal), ou null si incertain.",
  "3) lines : la liste des lignes de PRODUITS. Pour chaque ligne :",
  "   - name = la désignation exactement comme écrite sur la facture,",
  "   - quantity = la quantité facturée (colonne Qté / Qte, nombre),",
  "   - unitPrice = le prix unitaire HT APRÈS remise (colonne « PU HT remisé » si elle existe, sinon le prix unitaire HT), nombre, 0 si illisible,",
  "   - total = le MONTANT HT de la ligne (colonne « Montant HT »), nombre, 0 si illisible,",
  "   - cond = le conditionnement (colonne « Cond » : nombre d'unités contenues dans un colis ou carton), nombre entier, 0 si la colonne n'existe pas.",
  "Ne mets PAS dans lines les lignes qui ne sont pas des produits (transport, consigne, remise globale, totaux).",
  'Réponds UNIQUEMENT avec un objet JSON strict, sans texte autour, sans balises markdown, au format exact : {"supplierName": "Nom ou null", "amount": 123.45, "lines": [{"name": "Désignation", "quantity": 2, "unitPrice": 10.5, "total": 21, "cond": 12}]}'
].join('\n');

function extractJson(text) {
  if (!text || typeof text !== 'string') return null;
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch (e) {
    return null;
  }
}

async function askClaude(apiKey, image, mimeType) {
  const model = process.env.CLAUDE_MODEL || 'claude-haiku-5-5';
  const fileBlock = mimeType === 'application/pdf'
    ? { type: 'document', source: { type: 'base64', media_type: mimeType, data: image } }
    : { type: 'image', source: { type: 'base64', media_type: mimeType, data: image } };

  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01'
    },
    body: JSON.stringify({
      model: model,
      max_tokens: 4096,
      messages: [{
        role: 'user',
        content: [fileBlock, { type: 'text', text: PROMPT }]
      }]
    })
  });

  if (!response.ok) {
    const errText = await response.text();
    console.error('Claude error', response.status, errText);
    return null;
  }

  const data = await response.json();
  const block = data && Array.isArray(data.content)
    ? data.content.find(function (b) { return b && b.type === 'text'; })
    : null;
  return block ? block.text : null;
}

async function askGemini(apiKey, image, mimeType) {
  const model = 'gemini-3.5-flash';
  const body = {
    contents: [{
      parts: [
        { text: PROMPT },
        { inline_data: { mime_type: mimeType, data: image } }
      ]
    }],
    generationConfig: { responseMimeType: 'application/json' }
  };

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }
  );

  if (!response.ok) {
    const errText = await response.text();
    console.error('Gemini error', response.status, errText);
    return null;
  }

  const data = await response.json();
  return data && data.candidates && data.candidates[0]
    && data.candidates[0].content && data.candidates[0].content.parts
    && data.candidates[0].content.parts[0] && data.candidates[0].content.parts[0].text;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const claudeKey = process.env.ANTHROPIC_API_KEY;
  const geminiKey = process.env.GEMINI_API_KEY;
  if (!claudeKey && !geminiKey) {
    res.status(500).json({ error: 'Aucune clé IA sur le serveur (ANTHROPIC_API_KEY ou GEMINI_API_KEY).' });
    return;
  }

  const { image, mimeType } = req.body || {};
  if (!image || !mimeType) {
    res.status(400).json({ error: 'Requête invalide : image ou mimeType manquant.' });
    return;
  }

  const allowedMimeTypes = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
  if (!allowedMimeTypes.includes(mimeType)) {
    res.status(400).json({ error: 'Type de fichier non supporté : ' + mimeType });
    return;
  }

  let parsed = null;
  let provider = null;

  if (claudeKey) {
    try {
      const claudeText = await askClaude(claudeKey, image, mimeType);
      parsed = extractJson(claudeText);
      if (parsed) provider = 'claude';
    } catch (e) {
      console.error('Claude call failed', e);
    }
  }

  if (!parsed && geminiKey) {
    try {
      const geminiText = await askGemini(geminiKey, image, mimeType);
      parsed = extractJson(geminiText);
      if (parsed) provider = 'gemini';
    } catch (e) {
      console.error('Gemini call failed', e);
    }
  }

  if (!parsed) {
    console.error('Réponse IA illisible ou indisponible');
    res.status(502).json({ error: "La réponse de l'IA est illisible. Réessaie avec une photo plus nette." });
    return;
  }

  const supplierName = (typeof parsed.supplierName === 'string' && parsed.supplierName.trim()
    && parsed.supplierName.trim().toLowerCase() !== 'null')
    ? parsed.supplierName.trim() : null;
  const amount = (typeof parsed.amount === 'number' && isFinite(parsed.amount) && parsed.amount > 0)
    ? parsed.amount : null;

  const pos = function (v) { v = Number(v); return (isFinite(v) && v > 0) ? v : 0; };
  const rawLines = Array.isArray(parsed.lines) ? parsed.lines : [];
  const lines = rawLines
    .map(function (l) {
      return {
        name: String((l && l.name) || '').trim(),
        quantity: Number(l && l.quantity),
        unitPrice: pos(l && l.unitPrice),
        total: pos(l && l.total),
        cond: Math.round(pos(l && l.cond))
      };
    })
    .filter(function (l) { return l.name && isFinite(l.quantity) && l.quantity > 0; });

  console.log('recognize-invoice-lines answered by', provider);
  res.status(200).json({ supplierName, amount, lines, provider });
};
