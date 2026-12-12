/* Vercel Serverless Function -- chat assistant for the management app.
   The front-end sends the conversation so far (messages) and a summary of the
   company's data (context). This function checks the session, answers with Claude
   and falls back to Gemini if Claude fails. Read-only: it can explain the data,
   it cannot change anything.
   Keys live only in Vercel environment variables:
   ANTHROPIC_API_KEY (Claude), GEMINI_API_KEY (fallback),
   CHAT_MODEL (optional, default claude-sonnet-5-5).
   NOTE: intentionally avoids "//" line comments in the middle of code, so this
   still works even if line breaks get flattened during copy/paste. */

const { guard } = require('../lib/guard');

const SYSTEM_PROMPT = [
  "Tu es l'assistant de gestion de Good'Asie Gestion, l'application d'un petit traiteur asiatique en France.",
  "Les données de l'entreprise sont fournies à la fin de ce message au format JSON. Réponds uniquement à partir de ces données.",
  "Règles :",
  "- Réponds dans la langue de l'utilisateur (chinois ou français).",
  "- N'invente jamais un chiffre. Si une donnée manque, dis-le simplement.",
  "- Utilise en priorité les totaux déjà calculés dans les données. Évite les longs calculs ; si tu calcules, montre brièvement comment.",
  "- Montants en euros. Réponses courtes et claires, sans introduction inutile.",
  "- TVA, impôts, salaires : donne seulement une estimation indicative et précise que le comptable fait foi. N'ajoute cet avertissement que sur ces sujets.",
  "- Pas de conseil juridique ou médical. Ne jamais affirmer qu'un plat est sans allergène.",
  "- Tu peux seulement lire et expliquer les données : tu ne peux ni modifier l'application, ni enregistrer quoi que ce soit, ni envoyer de message."
].join('\n');

function cleanMessages(raw){
  const list = Array.isArray(raw) ? raw : [];
  const out = [];
  list.slice(-20).forEach(function(m){
    if(!m || (m.role !== 'user' && m.role !== 'assistant')) return;
    const content = String(m.content || '').trim().slice(0, 4000);
    if(!content) return;
    out.push({ role: m.role, content: content });
  });
  while(out.length && out[0].role !== 'user'){ out.shift(); }
  return out;
}

function contextToText(ctx){
  if(ctx === undefined || ctx === null) return '';
  return typeof ctx === 'string' ? ctx : JSON.stringify(ctx);
}

async function askClaude(apiKey, system, messages){
  const model = process.env.CHAT_MODEL || 'claude-sonnet-5-5';
  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01'
    },
    body: JSON.stringify({
      model: model,
      max_tokens: 1000,
      system: system,
      messages: messages
    })
  });

  if(!response.ok){
    const errText = await response.text();
    console.error('Claude chat error', response.status, errText);
    return null;
  }

  const data = await response.json();
  const block = data && Array.isArray(data.content)
    ? data.content.find(function(b){ return b && b.type === 'text'; })
    : null;
  return block ? block.text : null;
}

async function askGemini(apiKey, system, messages){
  const model = 'gemini-3.5-flash';
  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents: messages.map(function(m){
      return { role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] };
    })
  };

  const response = await fetch(
    'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent?key=' + apiKey,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }
  );

  if(!response.ok){
    const errText = await response.text();
    console.error('Gemini chat error', response.status, errText);
    return null;
  }

  const data = await response.json();
  return data && data.candidates && data.candidates[0]
    && data.candidates[0].content && data.candidates[0].content.parts
    && data.candidates[0].content.parts[0] && data.candidates[0].content.parts[0].text;
}

module.exports = async function handler(req, res){
  if(req.method !== 'POST'){
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const session = await guard(req, res, { kind: 'chat' });
  if(!session) return;

  const claudeKey = process.env.ANTHROPIC_API_KEY;
  const geminiKey = process.env.GEMINI_API_KEY;
  if(!claudeKey && !geminiKey){
    res.status(500).json({ error: 'Aucune clé IA sur le serveur (ANTHROPIC_API_KEY ou GEMINI_API_KEY).' });
    return;
  }

  const body = req.body || {};
  const messages = cleanMessages(body.messages);
  if(!messages.length || messages[messages.length - 1].role !== 'user'){
    res.status(400).json({ error: 'Requête invalide : message manquant.' });
    return;
  }

  const contextText = contextToText(body.context);
  if(contextText.length > 60000){
    res.status(413).json({ error: 'Données trop volumineuses pour le chat. Réduis la période ou le détail envoyé.' });
    return;
  }

  const system = SYSTEM_PROMPT + '\n\nDONNÉES DE L\'ENTREPRISE (' + session.companyName + ') :\n' + (contextText || '(aucune donnée fournie)');

  let reply = null;
  let provider = null;

  if(claudeKey){
    try{
      reply = await askClaude(claudeKey, system, messages);
      if(reply) provider = 'claude';
    }catch(e){
      console.error('Claude chat call failed', e);
    }
  }

  if(!reply && geminiKey){
    try{
      reply = await askGemini(geminiKey, system, messages);
      if(reply) provider = 'gemini';
    }catch(e){
      console.error('Gemini chat call failed', e);
    }
  }

  if(!reply){
    res.status(502).json({ error: "L'assistant est indisponible pour le moment. Réessaie dans un instant." });
    return;
  }

  console.log('chat answered by', provider);
  res.status(200).json({ reply: reply, provider: provider });
};
