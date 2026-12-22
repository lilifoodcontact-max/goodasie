/* Onglet Fiscal : remplit le modèle liasse-modele.xlsx avec les chiffres affichés. */
(function(){
  'use strict';
  function toNum(t){ return Number(String(t).replace(/[^\d-]/g, '')) || 0; }
  function scrape(){
    const main = document.querySelector('main'), code = {}, label = {};
    main.querySelectorAll('.receipt-line').forEach(function(l){
      const s = l.querySelectorAll(':scope > span');
      if(s.length < 2) return;
      const v = toNum(s[s.length - 1].textContent), b = s[0].querySelector('b');
      if(b) code[b.textContent.trim()] = v;
      label[s[0].textContent.trim()] = v;
    });
    const txt = main.textContent, stock = /· fin : ([^)€]+)€/.exec(txt);
    const re = /valeur ([\d\s-]+)€, amortissement cumulé ([\d\s-]+)€/g;
    let m, brut = 0, amort = 0, achats = 0;
    while((m = re.exec(txt))){ brut += toNum(m[1]); amort += toNum(m[2]); }
    main.querySelectorAll('[data-fxcl]').forEach(function(sel){
      if(sel.value === 'capex') achats += toNum(sel.closest('.field-row').querySelector('span[style*="Mono"]').textContent.replace('HT', ''));
    });
    const k = Object.keys(label).filter(function(x){ return x.indexOf('Dont imposé') === 0; });
    return { code: code, brut: brut, amort: amort, achats: achats, stock: stock ? toNum(stock[1]) : 0,
      base15: label[k[0]] || 0, baseN: label[k[1]] || 0,
      tva: label['TVA à payer (estimée)'] || 0, credit: label['Crédit de TVA (estimé)'] || 0,
      deficit: txt.indexOf('Résultat fiscal (déficit)') >= 0,
      du: main.querySelector('[data-fxd="start"]').value, au: main.querySelector('[data-fxd="end"]').value };
  }
  function loadXlsx(){
    return new Promise(function(ok, ko){
      if(window.ExcelJS) return ok();
      const s = document.createElement('script');
      s.src = 'https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js';
      s.onload = ok;
      s.onerror = function(){ ko(new Error('Chargement Excel impossible')); };
      document.head.appendChild(s);
    });
  }
  async function exporter(d){
    const res = await fetch('/liasse-modele.xlsx', { cache: 'no-store' });
    if(!res.ok) throw new Error('liasse-modele.xlsx introuvable sur GitHub');
    const wb = new window.ExcelJS.Workbook();
    await wb.xlsx.load(await res.arrayBuffer());
    const map = {};
    wb.getWorksheet('_map').eachRow(function(r){ map[r.getCell(1).value] = r.getCell(2).value; });
    function set(sheet, key, value){
      const a = map[sheet + '|' + key];
      if(!a || value === undefined) return;
      const c = wb.getWorksheet(sheet).getCell(a);
      if(!c.formula) c.value = value;
    }
    Object.keys(d.code).forEach(function(k){ set('2033-B', k, d.code[k]); });
    const v = function(k){ return d.code[k] || 0; };
    const res352 = v('352');
    set('2033-B', '312', Math.max(v('310'), 0)); set('2033-B', '314', Math.max(-v('310'), 0));
    ['352', '370'].forEach(function(k){ set('2033-B', k, d.deficit ? 0 : res352); });
    ['354', '372'].forEach(function(k){ set('2033-B', k, d.deficit ? res352 : 0); });
    set('2033-A', '028', d.brut); set('2033-A', '030', d.amort); set('2033-A', '050', d.stock);
    set('2033-A', '072', d.credit); set('2033-A', '120', 2000); set('2033-A', '136', v('310'));
    set('2033-A', '172', d.tva + v('306'));
    set('2033-C', '490', d.brut - d.achats); set('2033-C', '492', d.achats); set('2033-C', '496', d.brut);
    set('2033-C', '570', d.amort - v('254')); set('2033-C', '572', v('254')); set('2033-C', '576', d.amort);
    set('2033-D', '374', v('374')); set('2033-D', '378', v('378'));
    set('2033-D', '870', d.deficit ? res352 : 0);

    const fr = function(i){ return i.split('-').reverse().join('/'); };
    const jetons = { '{du}': fr(d.du), '{au}': fr(d.au), '{base15}': d.base15, '{baseN}': d.baseN, '{benef}': d.deficit ? 0 : res352 };
    fr(d.au).replace(/\//g, '').split('').forEach(function(x, i){ jetons['{d' + i + '}'] = x; });
    wb.eachSheet(function(ws){
      ws.eachRow(function(row){
        row.eachCell(function(c){
          if(typeof c.value !== 'string' || c.value.indexOf('{') < 0) return;
          if(c.value in jetons) c.value = jetons[c.value];
          else c.value = c.value.replace(/\{\w+\}/g, function(t){ return t in jetons ? jetons[t] : t; });
        });
      });
    });
    wb.calcProperties.fullCalcOnLoad = true;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([await wb.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    a.download = 'LILI_liasse_simulee_' + d.au + '.xlsx';
    document.body.appendChild(a); a.click(); a.remove();
  }
  function addButton(){
    const h = document.querySelector('main h1.page-title');
    if(!h || h.textContent.indexOf('Suivi fiscal') < 0 || document.getElementById('fxExport')) return;
    const b = document.createElement('button');
    b.id = 'fxExport';
    b.className = 'btn btn-primary';
    b.style.cssText = 'margin:0 0 14px;column-span:all;';
    b.textContent = '📊 Générer la liasse simulée (Excel)';
    b.onclick = async function(){
      try{ await loadXlsx(); await exporter(scrape()); }
      catch(e){ alert('Export impossible : ' + e.message); }
    };
    h.after(b);
  }
  new MutationObserver(addButton).observe(document.getElementById('app'), { childList: true, subtree: true });
  addButton();
})();
