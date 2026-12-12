/* Vercel Serverless Function -- reads one photo that may contain several bank
   card payment slips (French "ticket de carte bancaire" laid side by side) and
   returns the MONTANT value printed on each one, so the app can sum them up
   into a single revenue entry while still keeping each individual amount.
   Tries Claude first, falls back to Gemini automatically if Claude fails.
   Keys live only in Vercel environment variables:
   ANTHROPIC_API_KEY (Claude), GEMINI_API_KEY (fallback), CLAUDE_MODEL (optional).
   NOTE: intentionally avoids "//" line comments in the middle of code, so this
   still works even if line breaks get flattened during copy/paste. */

const PROMPT = [
  "Tu regardes une photo qui contient un ou plusieurs tickets de paiement par carte bancaire (des reçus imprimés par un terminal de paiement bancaire, du type \"ticket commerçant\"), posés côte à côte ou l'un après l'autre.",
  "Sur chaque ticket, trouve la ligne \"MONTANT :\" (parfois écrite MONTANT, Montant, ou similaire) suivie d'un nombre et de EUR -- c'est ce nombre qui t'intéresse, rien d'autre sur le ticket (ignore les numéros de carte, heures, numéros d'autorisation, etc).",
  "Compte bien un montant par ticket visible sur la photo, même s'il y en a plusieurs.",
  'Réponds UNIQUEMENT avec un objet JSON strict, sans aucun texte autour, sans balises markdown, au format exact :',
  '{"amounts": [14.50, 29.00]}',
  "Utilise un point comme séparateur décimal, jamais de virgule. Si tu ne vois aucun montant lisible, réponds {\"amounts\": []}."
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
      max_tokens: 500,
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
    generationConfig: {
      responseMimeType: 'application/json'
    }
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
  let gotAnyText = false;

  if (claudeKey) {
    try {
      const claudeText = await askClaude(claudeKey, image, mimeType);
      if (claudeText) gotAnyText = true;
      parsed = extractJson(claudeText);
      if (parsed) provider = 'claude';
    } catch (e) {
      console.error('Claude call failed', e);
    }
  }

  if (!parsed && geminiKey) {
    try {
      const geminiText = await askGemini(geminiKey, image, mimeType);
      if (geminiText) gotAnyText = true;
      parsed = extractJson(geminiText);
      if (parsed) provider = 'gemini';
    } catch (e) {
      console.error('Gemini call failed', e);
    }
  }

  if (!parsed && !gotAnyText) {
    res.status(502).json({ error: "Erreur de l'IA lors de la lecture des tickets." });
    return;
  }

  let amounts = (parsed && Array.isArray(parsed.amounts)) ? parsed.amounts : [];
  amounts = amounts
    .map(function (n) { return Number(n); })
    .filter(function (n) { return isFinite(n) && n > 0; });

  console.log('recognize-receipts answered by', provider);
  res.status(200).json({ amounts: amounts, provider: provider });
};
