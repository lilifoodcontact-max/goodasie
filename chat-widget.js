/* Chat assistant widget for Good'Asie Gestion.
   Self-contained: adds a floating button (bottom right) and a chat panel inside a
   shadow DOM, so it never touches the app's own HTML or CSS.
   It reads the company data through window.storage (the same /api/data used by the
   app), builds a compact summary (months, revenue, expenses, suppliers, staff days)
   and sends it with the conversation to /api/chat. Read-only: it never writes data.
   Photos, settings secrets and the Gmail config are never sent.
   NOTE: intentionally avoids "//" line comments in the middle of code. */

(function(){
  'use strict';
  if(window.__gaChatLoaded) return;
  window.__gaChatLoaded = true;

  const CACHE_MS = 3 * 60 * 1000;
  const MAX_MONTHS = 14;
  const DOW = ['dimanche','lundi','mardi','mercredi','jeudi','vendredi','samedi'];
  const history = [];
  let contextCache = null;
  let contextTime = 0;
  let busy = false;

  function pad2(n){ n = Number(n); return n < 10 ? '0' + n : '' + n; }
  function r2(n){ return Math.round((Number(n) || 0) * 100) / 100; }
  function roundMap(o){
    const out = {};
    Object.keys(o || {}).forEach(function(k){ out[k] = r2(o[k]); });
    return out;
  }
  function esc(s){
    return String(s).replace(/[&<>"']/g, function(c){
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmt(s){
    return esc(s)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/^[-*] /gm, '• ')
      .replace(/\n/g, '<br>');
  }

  async function readJson(key){
    try{
      const r = await window.storage.get(key);
      return (r && r.value) ? JSON.parse(r.value) : null;
    }catch(e){
      return null;
    }
  }

  function summarizeMonth(monthKey, data, names, withDays){
    const days = (data && data.days) || {};
    const revBySource = {};
    const expByCat = {};
    const supplierSpend = {};
    const staffDays = {};
    const dayList = [];
    let revTotal = 0;
    let expTotal = 0;
    let receiptsCount = 0;
    let staffCost = 0;
    let daysWithRevenue = 0;

    Object.keys(days).sort(function(a, b){ return Number(a) - Number(b); }).forEach(function(d){
      const day = days[d] || {};
      const rev = day.revenue || {};
      const exp = day.expenses || {};
      let dayRev = 0;
      let dayExp = 0;

      Object.keys(rev).forEach(function(id){
        const v = Number(rev[id]) || 0;
        const name = names.sources[id] || id;
        revBySource[name] = (revBySource[name] || 0) + v;
        dayRev += v;
      });
      Object.keys(exp).forEach(function(id){
        const v = Number(exp[id]) || 0;
        const name = names.cats[id] || id;
        expByCat[name] = (expByCat[name] || 0) + v;
        dayExp += v;
      });
      revTotal += dayRev;
      expTotal += dayExp;
      if(dayRev > 0) daysWithRevenue++;

      (Array.isArray(day.receipts) ? day.receipts : []).forEach(function(rc){
        receiptsCount++;
        if(rc && rc.supplierId){
          const sn = names.suppliers[rc.supplierId] || rc.supplierId;
          supplierSpend[sn] = (supplierSpend[sn] || 0) + (Number(rc.amount) || 0);
        }
      });

      (Array.isArray(day.attendance) ? day.attendance : []).forEach(function(a){
        if(!a) return;
        const nm = a.name || names.staff[a.id] || a.id;
        staffDays[nm] = (staffDays[nm] || 0) + 1;
        staffCost += Number(a.rate) || 0;
      });

      if(withDays){
        const dt = new Date(monthKey + '-' + pad2(d) + 'T12:00:00');
        dayList.push({
          jour: monthKey + '-' + pad2(d),
          semaine: DOW[dt.getDay()],
          revenus: r2(dayRev),
          depenses: r2(dayExp)
        });
      }
    });

    const out = {
      mois: monthKey,
      revenus_total: r2(revTotal),
      depenses_total: r2(expTotal),
      solde_revenus_moins_depenses: r2(revTotal - expTotal),
      jours_avec_recette: daysWithRevenue,
      revenus_par_source: roundMap(revBySource),
      depenses_par_categorie: roundMap(expByCat),
      depenses_par_fournisseur: roundMap(supplierSpend),
      nb_justificatifs: receiptsCount,
      presences_par_personne: staffDays,
      cout_presences: r2(staffCost)
    };
    if(withDays) out.jours = dayList;
    return out;
  }

  async function buildContext(){
    if(!window.storage) throw new Error('Stockage indisponible. Recharge la page.');
    const settings = (await readJson('settings')) || {};
    const names = { sources: {}, cats: {}, suppliers: {}, staff: {} };
    (settings.revenueSources || []).forEach(function(s){ if(s) names.sources[s.id] = s.name; });
    (settings.expenseCategories || []).forEach(function(c){ if(c) names.cats[c.id] = c.name; });
    (settings.suppliers || []).forEach(function(s){ if(s) names.suppliers[s.id] = s.name; });
    (settings.employees || []).forEach(function(e){ if(e) names.staff[e.id] = e.name; });

    const listed = await window.storage.list('month:');
    const keys = ((listed && listed.keys) || [])
      .filter(function(k){ return /^month:\d{4}-\d{2}$/.test(k); })
      .sort();
    const recent = keys.slice(-MAX_MONTHS);
    const datas = await Promise.all(recent.map(readJson));
    const months = recent.map(function(k, i){
      return summarizeMonth(k.slice(6), datas[i], names, i >= recent.length - 2);
    });

    return {
      entreprise: settings.companyName || '',
      date_du_jour: new Date().toISOString().slice(0, 10),
      lisez_moi: [
        "revenus_total = somme des recettes saisies. depenses_total = somme des dépenses saisies par catégorie.",
        "solde_revenus_moins_depenses = revenus moins dépenses saisies. Ce n'est PAS le bénéfice réel : salaires, kilométrage, TVA et impôts ne sont pas inclus.",
        "depenses_par_fournisseur = total des justificatifs (factures, tickets) rattachés à un fournisseur ; peut recouper la catégorie Achats.",
        "cout_presences = somme des taux journaliers des présences saisies ; ce n'est pas la paie exacte.",
        "Le détail jour par jour (jours) n'existe que pour les 2 derniers mois de la liste.",
        "Les stocks, les prix des produits et le calcul de TVA ne sont pas encore fournis à l'assistant : si on les demande, dis-le."
      ],
      listes: {
        sources_de_revenus: Object.keys(names.sources).map(function(k){ return names.sources[k]; }),
        categories_de_depenses: Object.keys(names.cats).map(function(k){ return names.cats[k]; }),
        fournisseurs: Object.keys(names.suppliers).map(function(k){ return names.suppliers[k]; })
      },
      mois: months
    };
  }

  async function getContext(force){
    const now = Date.now();
    if(!force && contextCache && (now - contextTime) < CACHE_MS) return contextCache;
    contextCache = await buildContext();
    contextTime = Date.now();
    return contextCache;
  }

  const host = document.createElement('div');
  host.id = 'ga-chat-host';
  document.body.appendChild(host);
  const root = host.attachShadow({ mode: 'open' });

  root.innerHTML = `
<style>
  * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  #fab { position: fixed; right: 14px; bottom: calc(env(safe-area-inset-bottom, 0px) + 130px); width: 52px; height: 52px;
    border-radius: 50%; border: none; background: #2c4a5e; color: #fff; font-size: 24px; cursor: pointer;
    box-shadow: 0 4px 14px rgba(0,0,0,.25); z-index: 2147483000; }
  #panel { position: fixed; right: 12px; bottom: calc(env(safe-area-inset-bottom, 0px) + 192px);
    width: min(420px, calc(100vw - 24px)); height: min(560px, calc(100vh - 230px)); background: #fff; color: #1d2b36;
    border-radius: 16px; box-shadow: 0 10px 40px rgba(0,0,0,.3); display: flex; flex-direction: column;
    overflow: hidden; z-index: 2147483000; }
  @media screen and (min-width: 900px) {
    #fab { right: 28px; bottom: 84px; }
    #panel { right: 28px; bottom: 148px; height: min(560px, calc(100vh - 190px)); }
  }
  #panel[hidden] { display: none; }
  #head { display: flex; align-items: center; justify-content: space-between; padding: 10px 14px;
    background: #2c4a5e; color: #fff; font-weight: 600; font-size: 15px; }
  #head button { background: transparent; border: none; color: #fff; font-size: 18px; cursor: pointer; padding: 2px 8px; }
  #msgs { flex: 1; overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 8px; background: #f4f6f8; }
  .msg { max-width: 88%; padding: 8px 12px; border-radius: 14px; font-size: 14px; line-height: 1.45; word-break: break-word; }
  .user { align-self: flex-end; background: #2c4a5e; color: #fff; border-bottom-right-radius: 4px; }
  .bot { align-self: flex-start; background: #fff; border: 1px solid #dde3e8; border-bottom-left-radius: 4px; }
  #chips { display: flex; flex-wrap: wrap; gap: 6px; padding: 8px 12px 0; background: #f4f6f8; }
  #chips button { border: 1px solid #c5d0d8; background: #fff; color: #2c4a5e; border-radius: 14px;
    padding: 5px 10px; font-size: 12px; cursor: pointer; }
  #bar { display: flex; gap: 8px; padding: 10px 12px; background: #f4f6f8; align-items: flex-end; }
  #inp { flex: 1; resize: none; border: 1px solid #c5d0d8; border-radius: 12px; padding: 8px 10px;
    font-size: 16px; max-height: 96px; background: #fff; color: #1d2b36; }
  #send { border: none; background: #2c4a5e; color: #fff; border-radius: 12px; width: 44px; height: 40px;
    font-size: 18px; cursor: pointer; }
  #send[disabled] { opacity: .5; }
</style>
<button id="fab" aria-label="Assistant">💬</button>
<div id="panel" hidden>
  <div id="head">
    <span>Assistant · 助手</span>
    <span><button id="clear" title="Nouvelle conversation">↺</button><button id="close" title="Fermer">✕</button></span>
  </div>
  <div id="msgs"></div>
  <div id="chips"></div>
  <div id="bar">
    <textarea id="inp" rows="1" placeholder="Pose ta question… / 请输入问题…"></textarea>
    <button id="send">➤</button>
  </div>
</div>`;

  const fab = root.getElementById('fab');
  const panel = root.getElementById('panel');
  const msgs = root.getElementById('msgs');
  const chips = root.getElementById('chips');
  const inp = root.getElementById('inp');
  const sendBtn = root.getElementById('send');

  const SUGGESTIONS = [
    'Résumé du mois en cours',
    '这个月收入和支出是多少？',
    'Quel jour a été le plus faible ?',
    '哪个供应商花得最多？'
  ];

  function addMsg(kind, text){
    const div = document.createElement('div');
    div.className = 'msg ' + kind;
    div.innerHTML = fmt(text);
    msgs.appendChild(div);
    msgs.scrollTop = msgs.scrollHeight;
    return div;
  }

  function showWelcome(){
    msgs.innerHTML = '';
    addMsg('bot', "Bonjour ! Pose-moi une question sur tes recettes, dépenses et fournisseurs.\n你好！可以问我收入、支出、供应商的情况。");
    chips.innerHTML = '';
    SUGGESTIONS.forEach(function(s){
      const b = document.createElement('button');
      b.textContent = s;
      b.addEventListener('click', function(){ inp.value = s; send(); });
      chips.appendChild(b);
    });
  }

  async function send(){
    const text = inp.value.trim();
    if(!text || busy) return;
    busy = true;
    sendBtn.disabled = true;
    inp.value = '';
    chips.innerHTML = '';
    addMsg('user', text);
    history.push({ role: 'user', content: text });
    const pending = addMsg('bot', '…');

    try{
      const ctx = await getContext(false);
      const res = await fetch('/api/chat', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: history, context: ctx })
      });
      let data = null;
      try{ data = await res.json(); }catch(e){ data = null; }
      if(!res.ok){
        if(res.status === 401) throw new Error("Tu n'es pas connecté. Connecte-toi puis réessaie.");
        throw new Error((data && data.error) ? data.error : ('Erreur ' + res.status));
      }
      pending.innerHTML = fmt(data.reply || '(réponse vide)');
      history.push({ role: 'assistant', content: data.reply || '' });
    }catch(e){
      pending.innerHTML = fmt('⚠️ ' + (e && e.message ? e.message : 'Erreur.'));
      history.pop();
    }

    busy = false;
    sendBtn.disabled = false;
    msgs.scrollTop = msgs.scrollHeight;
  }

  fab.addEventListener('click', function(){
    panel.hidden = !panel.hidden;
    if(!panel.hidden){
      if(!msgs.children.length) showWelcome();
      inp.focus();
    }
  });
  root.getElementById('close').addEventListener('click', function(){ panel.hidden = true; });
  root.getElementById('clear').addEventListener('click', function(){
    history.length = 0;
    contextCache = null;
    showWelcome();
  });
  sendBtn.addEventListener('click', send);
  inp.addEventListener('keydown', function(e){
    if(e.key === 'Enter' && !e.shiftKey && !e.isComposing){
      e.preventDefault();
      send();
    }
  });
})();
