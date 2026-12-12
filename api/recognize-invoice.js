/* Vercel Serverless Function.
   Receives a photo or PDF of a supplier invoice from the front-end, asks an AI
   to read the supplier's name and the total amount, and returns them.
   It tries Claude first. If Claude fails (no credit, rate limit, outage, bad answer),
   it falls back to Gemini automatically.
   API keys NEVER reach the browser: they only live here, read from the environment
   variables configured in the Vercel project:
   ANTHROPIC_API_KEY (Claude), GEMINI_API_KEY (Gemini fallback),
   CLAUDE_MODEL (optional, default claude-haiku-5-5).
   NOTE: this file intentionally avoids "//" line comments in the middle of code,
   so that it still works even if line breaks get flattened during copy/paste. */

const PROMPT = [
  "Tu regardes la photo ou le PDF d'une facture, d'un bon de livraison ou d'un ticket envoyé PAR un fournisseur À un restaurant.",
  "Deux choses à trouver :",
  "1) Le nom de l'entreprise FOURNISSEUR qui a émis ce document (celle qui vend / livre la marchandise), PAS le nom du restaurant destinataire.",
  "2) Le MONTANT TOTAL TTC à payer (le montant final, taxes comprises -- généralement le plus grand total, souvent en bas du document, parfois appelé \"Total TTC\", \"Net à payer\" ou \"Total\").",
  'Réponds UNIQUEMENT avec un objet JSON strict, sans aucun texte autour, sans balises markdown, au format exact :',
  '{"supplierName": "Nom du fournisseur ou null", "amount": 123.45}',
  "Si tu ne peux pas identifier le fournisseur avec une raisonnable certitude, mets supplierName à null.",
  "Si tu ne peux pas lire le montant total avec certitude, mets amount à null. Le montant doit être un nombre pur (pas de texte, pas de symbole €), avec un point comme séparateur décimal, jamais de virgule."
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
      max_tokens: 300,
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
    res.status(500).json({ error: 'Aucune clé IA sur le serveur (Vercel > Settings > Environment Variables : ANTHROPIC_API_KEY ou GEMINI_API_KEY).' });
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
    res.status(502).json({ error: "Erreur de l'IA lors de la lecture de la facture." });
    return;
  }

  const supplierName = (typeof parsed.supplierName === 'string' && parsed.supplierName.trim())
    ? parsed.supplierName.trim()
    : null;
  const amount = (typeof parsed.amount === 'number' && isFinite(parsed.amount) && parsed.amount > 0)
    ? parsed.amount
    : null;

  console.log('recognize-invoice answered by', provider);
  res.status(200).json({ supplierName, amount, provider });
};
