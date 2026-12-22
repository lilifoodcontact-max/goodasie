/* Chat assistant widget LILIFOOD. Data is only written after the user presses the confirm button. */
(function(){
  'use strict';
  if(window.__gaChatLoaded) return;
  window.__gaChatLoaded = true;

  const KEEP = 'gaChatHistory';
  let history = [];
  try{ history = JSON.parse(sessionStorage.getItem(KEEP)) || []; }catch(e){}
  let busy = false, file = null;

  const r2 = function(n){ return Math.round((Number(n) || 0) * 100) / 100; };
  const pad = function(n){ return String(n).padStart(2, '0'); };
  const low = function(s){ return String(s || '').trim().toLowerCase(); };
  function save(){ try{ sessionStorage.setItem(KEEP, JSON.stringify(history.slice(-20))); }catch(e){} }

  async function read(key){
    try{
      const r = await window.storage.get(key);
      return (r && r.value) ? JSON.parse(r.value) : null;
    }catch(e){ if(e && e.status === 404) return null; throw e; }
  }
  async function keys(prefix){ return ((await window.storage.list(prefix)).keys || []).sort(); }

  async function buildContext(){
    const s = (await read('settings')) || {};
    const src = s.revenueSources || [], cats = s.expenseCategories || [], sups = s.suppliers || [], prods = s.products || [];
    const monthKeys = (await keys('month:')).slice(-14);
    const mois = await Promise.all(monthKeys.map(async function(k, i){
      const days = ((await read(k)) || {}).days || {};
      const m = { mois: k.slice(6), revenus: {}, depenses: {}, cout_presences: 0, presences: {}, factures_par_fournisseur: {}, tva_lue_sur_factures: 0 };
      if(i >= monthKeys.length - 2) m.jours = {};
      Object.keys(days).forEach(function(d){
        const day = days[d], jour = {};
        [[src, day.revenue, m.revenus], [cats, day.expenses, m.depenses]].forEach(function(t){
          t[0].forEach(function(x){
            const v = Number((t[1] || {})[x.id]) || 0;
            if(v){ t[2][x.name] = r2((t[2][x.name] || 0) + v); jour[x.name] = v; }
          });
        });
        (day.attendance || []).forEach(function(a){ m.presences[a.name] = (m.presences[a.name] || 0) + 1; m.cout_presences += Number(a.rate) || 0; });
        (day.receipts || []).forEach(function(rc){
          const sup = sups.find(function(x){ return x.id === rc.supplierId; });
          if(sup) m.factures_par_fournisseur[sup.name] = r2((m.factures_par_fournisseur[sup.name] || 0) + Number(rc.amount || 0));
          (rc.vat || []).forEach(function(v){ m.tva_lue_sur_factures = r2(m.tva_lue_sur_factures + Number(v.tva || 0)); });
        });
        if(m.jours) m.jours[d] = jour;
      });
      return m;
    }));
    const qty = {};
    (await Promise.all((await keys('stock:')).map(read))).forEach(function(m){
      [['entree', 1], ['sortie', -1]].forEach(function(t){
        ((m || {})[t[0]] || []).forEach(function(x){ qty[x.productId] = (qty[x.productId] || 0) + t[1] * Number(x.qty || 0); });
      });
    });
    return {
      date_du_jour: today(),
      sources: src.map(function(x){ return x.name; }),
      categories: cats.map(function(x){ return { nom: x.name, taux_tva: x.vatRate }; }),
      reglages_fiscaux: { taxes: s.tax, exercice: s.fiscal },
      stock: prods.map(function(p){
        const sup = sups.find(function(x){ return x.id === p.supplierId; });
        return { produit: p.name, fournisseur: sup && sup.name, quantite: r2(qty[p.id]), prix: p.unitPrice };
      }),
      mois: mois
    };
  }
  function today(){ const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

  /* Turns a proposal into a label and a write function. Returns null if a name or value is unknown. */
  async function prepare(a){
    const s = await read('settings'), i = a.input || {};
    const m = /^(\d{4}-\d{2})-(\d{2})$/.exec(i.date || '');
    if(!s || !m) return null;
    const mk = m[1], day = Number(m[2]);
    if(a.name === 'ajouter_montant'){
      const rev = i.type === 'recette', amount = r2(i.montant);
      const x = (rev ? s.revenueSources : s.expenseCategories).find(function(c){ return low(c.name) === low(i.nom); });
      if(!x || !amount) return null;
      return { label: i.date + ' · ' + (rev ? 'Recette 收入' : 'Dépense 支出') + ' · ' + x.name + ' : ' + amount + ' €', run: async function(){
        const data = (await read('month:' + mk)) || { days: {} };
        const d = data.days[day] || (data.days[day] = { revenue: {}, expenses: {}, attendance: [], receipts: [] });
        const b = rev ? d.revenue : d.expenses;
        const next = r2((b[x.id] || 0) + amount);
        if(next < 0) throw new Error('Le total deviendrait négatif.');
        b[x.id] = next;
        await window.storage.set('month:' + mk, JSON.stringify(data));
      } };
    }
    const sup = s.suppliers.find(function(c){ return low(c.name) === low(i.fournisseur); });
    const p = sup && (s.products || []).find(function(c){ return c.supplierId === sup.id && low(c.name) === low(i.produit); });
    const q = r2(i.quantite);
    if(!p || !(q > 0) || (i.sens !== 'entree' && i.sens !== 'sortie')) return null;
    return { label: i.date + ' · Stock ' + (i.sens === 'entree' ? 'Entrée 入库' : 'Sortie 出库') + ' · ' + sup.name + ' · ' + p.name + ' : ' + q, run: async function(){
      const key = 'stock:' + sup.id + ':' + mk;
      const data = (await read(key)) || { entree: [], sortie: [] };
      data[i.sens].push({ day: day, productId: p.id, qty: q });
      await window.storage.set(key, JSON.stringify(data));
    } };
  }

  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>
*{box-sizing:border-box;font-family:-apple-system,sans-serif}
#fab,#panel{position:fixed;right:14px;z-index:2147483000}
#fab{bottom:130px;width:52px;height:52px;border-radius:50%;border:0;background:#2c4a5e;color:#fff;font-size:24px}
#panel{bottom:192px;width:min(420px,calc(100vw - 28px));height:min(560px,calc(100vh - 230px));background:#f4f6f8;color:#1d2b36;border-radius:16px;box-shadow:0 10px 40px #0005;display:flex;flex-direction:column;overflow:hidden}
#panel[hidden]{display:none}
#head{display:flex;justify-content:space-between;padding:10px 14px;background:#2c4a5e;color:#fff}
button{cursor:pointer;border:0;border-radius:10px;padding:7px 12px;background:#2c4a5e;color:#fff}
#msgs{flex:1;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:8px}
.msg{max-width:90%;padding:8px 12px;border-radius:14px;font-size:14px;white-space:pre-wrap;word-break:break-word;background:#fff;align-self:flex-start}
.user{align-self:flex-end;background:#dbe7ee}
.msg button{margin:8px 8px 0 0}
#bar{display:flex;gap:6px;padding:10px}
#inp{flex:1;min-width:0;font-size:16px;border:1px solid #c5d0d8;border-radius:12px;padding:8px}
</style>
<button id="fab">💬</button>
<div id="panel" hidden><div id="head"><span>Assistant · 助手</span><span><button id="clear">↺</button><button id="close">✕</button></span></div>
<div id="msgs"></div>
<div id="bar"><button id="clip">📎</button><input type="file" id="pick" accept="image/*,application/pdf" hidden><textarea id="inp" rows="1" placeholder="请输入问题…"></textarea><button id="send">➤</button></div></div>`;
  const $ = function(id){ return root.getElementById(id); };

  function add(kind, text){
    const div = document.createElement('div');
    div.className = 'msg ' + kind;
    div.textContent = String(text).replace(/\*\*/g, '');
    $('msgs').appendChild(div);
    $('msgs').scrollTop = $('msgs').scrollHeight;
    return div;
  }

  async function propose(action){
    const p = await prepare(action);
    if(!p){ add('bot', '⚠️ 无法执行：名称、日期或数值不对，请说得更具体。'); return; }
    const box = add('bot', '请确认 / À confirmer :\n' + p.label + '\n');
    const ok = document.createElement('button'), no = document.createElement('button');
    ok.textContent = '确认 Confirmer';
    no.textContent = '取消 Annuler';
    box.append(ok, no);
    no.onclick = function(){ box.textContent = '已取消：' + p.label; };
    ok.onclick = async function(){
      ok.disabled = no.disabled = true;
      try{
        await p.run();
        box.textContent = '✓ 已保存：' + p.label + '\n页面即将刷新…';
        history.push({ role: 'assistant', content: '✓ 已保存：' + p.label });
        save();
        setTimeout(function(){ location.reload(); }, 1500);
      }catch(e){ box.textContent = '⚠️ 保存失败，请检查数据：' + e.message; }
    };
  }

  function toDataUrl(f){
    return new Promise(function(ok, ko){
      const reader = new FileReader();
      reader.onerror = ko;
      reader.onload = function(){
        if(f.type === 'application/pdf') return ok(reader.result);
        const img = new Image();
        img.onerror = ko;
        img.onload = function(){
          const k = Math.min(1, 1400 / Math.max(img.width, img.height));
          const c = document.createElement('canvas');
          c.width = img.width * k; c.height = img.height * k;
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          ok(c.toDataURL('image/jpeg', 0.7));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(f);
    });
  }

  async function send(){
    const text = $('inp').value.trim() || (file ? '请看这个文件。' : '');
    if(!text || busy) return;
    busy = true;
    $('inp').value = '';
    add('user', text + (file ? ' 📎' : ''));
    history.push({ role: 'user', content: text });
    const pending = add('bot', '…');
    try{
      const res = await fetch('/api/chat', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: history, context: await buildContext(), file: file }) });
      const data = await res.json().catch(function(){ return null; });
      if(!res.ok || !data) throw new Error((data && data.error) || ('Erreur ' + res.status));
      const actions = data.actions || [];
      const reply = data.reply || (actions.length ? '我准备了下面的操作：' : '(réponse vide)');
      pending.textContent = reply.replace(/\*\*/g, '');
      history.push({ role: 'assistant', content: reply + (actions.length ? '\n[操作已提议，等待确认] ' + JSON.stringify(actions) : '') });
      save();
      for(const a of actions) await propose(a);
    }catch(e){
      pending.textContent = '⚠️ ' + e.message;
      history.pop();
    }
    file = null;
    $('clip').textContent = '📎';
    busy = false;
  }

  history.forEach(function(m){ add(m.role === 'user' ? 'user' : 'bot', m.content.split('\n[操作已提议')[0]); });
  $('fab').onclick = function(){ $('panel').hidden = !$('panel').hidden; if(!history.length && !$('msgs').children.length) add('bot', '你好！可以问我数据、让我上网查、看照片，或帮你记账（需要你确认）。'); };
  $('close').onclick = function(){ $('panel').hidden = true; };
  $('clear').onclick = function(){ history = []; save(); $('msgs').innerHTML = ''; };
  $('send').onclick = send;
  $('clip').onclick = function(){ $('pick').click(); };
  $('pick').onchange = async function(){
    const f = $('pick').files[0];
    $('pick').value = '';
    if(!f) return;
    try{
      const m = /^data:([^;]+);base64,(.*)$/.exec(await toDataUrl(f));
      if(m[2].length > 4000000) throw new Error('文件太大');
      file = { mimeType: m[1], data: m[2] };
      $('clip').textContent = '✅';
    }catch(e){ add('bot', '⚠️ 文件读取失败（PDF 请小于 3 MB）。'); }
  };
})();
