/* Onglet Fiscal : bouton "bilan simulé" en Excel. Les montants sont repris de la page affichée. */
(function(){
  'use strict';
  const CO = { nom: 'LILI', forme: 'SAS à associé unique', siren: '998 964 688', adresse: '3 Rue Suzanne, 91560 Crosne',
    activite: 'Vente de produits alimentaires (marchés, vente à emporter)', capital: 2000 };

  function toNum(t){ return Number(String(t).replace(/[^\d-]/g, '')) || 0; }
  function scrape(){
    const main = document.querySelector('main'), code = {}, label = {};
    main.querySelectorAll('.receipt-line').forEach(function(l){
      const spans = l.querySelectorAll(':scope > span');
      if(spans.length < 2) return;
      const v = toNum(spans[spans.length - 1].textContent);
      const b = spans[0].querySelector('b');
      if(b) code[b.textContent.trim()] = v;
      label[spans[0].textContent.trim()] = v;
    });
    const txt = main.textContent;
    const stock = /· fin : ([^)€]+)€/.exec(txt);
    let brut = 0, amort = 0;
    const re = /valeur ([\d\s-]+)€, amortissement cumulé ([\d\s-]+)€/g;
    let m;
    while((m = re.exec(txt))){ brut += toNum(m[1]); amort += toNum(m[2]); }
    return { code: code, deficit: txt.indexOf('Résultat fiscal (déficit)') >= 0, tva: label['TVA à payer (estimée)'] || 0, credit: label['Crédit de TVA (estimé)'] || 0,
      stock: stock ? toNum(stock[1]) : 0, brut: brut, amort: amort,
      du: main.querySelector('[data-fxd="start"]').value, au: main.querySelector('[data-fxd="end"]').value };
  }

  function loadXlsx(){
    return new Promise(function(ok, ko){
      if(window.XLSX) return ok();
      const s = document.createElement('script');
      s.src = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
      s.onload = ok;
      s.onerror = function(){ ko(new Error('Chargement Excel impossible')); };
      document.head.appendChild(s);
    });
  }

  function build(d){
    const X = window.XLSX, wb = X.utils.book_new(), c = d.code;
    const fr = function(iso){ return iso.split('-').reverse().join('/'); };
    const F = function(f, v){ return { t: 'n', f: f, v: v }; };
    function add(name, rows){
      const ws = X.utils.aoa_to_sheet(rows);
      ws['!cols'] = [{ wch: 58 }, { wch: 18 }, { wch: 18 }, { wch: 18 }];
      X.utils.book_append_sheet(wb, ws, name);
    }
    const head = [[CO.nom + ' — ' + CO.forme], ['Exercice du ' + fr(d.du) + ' au ' + fr(d.au)], ['SIMULATION / ESTIMATION — document non officiel, à valider par le comptable'], []];
    const benef = c['352'] || 0;
    const deficit = d.deficit;

    add('2065', head.concat([
      ['Désignation', CO.nom], ['SIREN', CO.siren], ['SIRET (14 chiffres, à compléter)', ''], ['Adresse', CO.adresse],
      ['Activité', CO.activite], ['Régime', 'Simplifié d’imposition'], [],
      [deficit ? 'Déficit fiscal' : 'Bénéfice fiscal', benef]
    ]));

    /* A_saisir : B2 à B10, utilisées par les formules du bilan */
    add('A_saisir', [
      ['Montants au dernier jour de l’exercice (填写年末数字)', '€'],
      ['Banque 银行余额', 0], ['Caisse 现金', 0], ['Clients à encaisser 客户欠款', 0], ['Autres créances 其他应收', d.credit],
      ['Capital libéré 实缴资本', CO.capital], ['Emprunts 贷款', 0], ['Fournisseurs à payer 应付供应商', 0],
      ['Impôts, TVA, social à payer 应付税费社保', d.tva + (c['306'] || 0)], ['Compte courant d’associé 股东垫款', 0]
    ]);

    const net = d.brut - d.amort, res = c['310'] || 0;
    const actif = net + d.stock + d.credit, passif = CO.capital + res + d.tva + (c['306'] || 0);
    const n = head.length;
    const r = function(i){ return n + i; };
    add('2033-A Bilan', head.concat([
      ['ACTIF', 'Brut', 'Amortissements', 'Net'],
      ['Immobilisations corporelles (028)', d.brut, d.amort, F('B' + r(2) + '-C' + r(2), net)],
      ['Stocks matières premières (050)', d.stock, 0, F('B' + r(3) + '-C' + r(3), d.stock)],
      ['Clients (068)', F('A_saisir!B4', 0), 0, F('B' + r(4) + '-C' + r(4), 0)],
      ['Autres créances (072)', F('A_saisir!B5', d.credit), 0, F('B' + r(5) + '-C' + r(5), d.credit)],
      ['Disponibilités (084)', F('A_saisir!B2+A_saisir!B3', 0), 0, F('B' + r(6) + '-C' + r(6), 0)],
      ['TOTAL ACTIF (110)', F('SUM(B' + r(2) + ':B' + r(6) + ')', d.brut + d.stock + d.credit), d.amort, F('SUM(D' + r(2) + ':D' + r(6) + ')', actif)],
      [],
      ['PASSIF', 'Montant'],
      ['Capital (120)', F('A_saisir!B6', CO.capital)],
      ['Résultat de l’exercice (136)', res],
      ['Emprunts et dettes assimilées (156)', F('A_saisir!B7', 0)],
      ['Fournisseurs (166)', F('A_saisir!B8', 0)],
      ['Dettes fiscales, sociales, comptes courants (172)', F('A_saisir!B9+A_saisir!B10', d.tva + (c['306'] || 0))],
      ['TOTAL PASSIF (180)', F('SUM(B' + r(10) + ':B' + r(14) + ')', passif)],
      [],
      ['Écart actif − passif (doit être 0)', F('D' + r(7) + '-B' + r(15), actif - passif)]
    ]));

    const lines = [['210','Ventes de marchandises'],['214','Production vendue — biens'],['218','Production vendue — services'],['232','TOTAL PRODUITS (I)'],
      ['234','Achats de marchandises'],['236','Variation de stock (marchandises)'],['238','Achats matières premières'],['240','Variation de stock (matières)'],
      ['242','Autres charges externes'],['244','Impôts et taxes'],['250','Rémunérations'],['252','Charges sociales'],['254','Dotations aux amortissements'],
      ['262','Autres charges'],['264','TOTAL CHARGES (II)'],['270','RÉSULTAT D’EXPLOITATION'],['300','Charges exceptionnelles'],['306','Impôt sur les bénéfices'],['310','BÉNÉFICE OU PERTE']];
    add('2033-B Résultat', head.concat([['Code', 'Libellé', 'Montant €']], lines.map(function(l){ return [l[0], l[1], c[l[0]] || 0]; }),
      [[], ['324', 'Réintégration : IS', c['324'] || 0], ['330', 'Réintégrations diverses', c['330'] || 0], ['352', deficit ? 'Déficit fiscal' : 'Bénéfice fiscal', benef]]));
    const w = wb.Sheets['2033-B Résultat'];
    w['!cols'] = [{ wch: 10 }, { wch: 45 }, { wch: 18 }];

    add('2033-D TVA', head.concat([['TVA collectée (374)', c['374'] || 0], ['TVA déductible biens et services (378)', c['378'] || 0],
      ['TVA à payer (estimée)', d.tva], ['Crédit de TVA (estimé)', d.credit]]));
    add('2033-F Capital', head.concat([['Capital social (€)', CO.capital], ['Associé unique : nom (à compléter)', ''], ['Nombre d’actions (à compléter)', ''], ['Détention', '100 %']]));

    X.writeFile(wb, 'LILI_bilan_simule_' + d.au + '.xlsx');
  }

  function addButton(){
    const h = document.querySelector('main h1.page-title');
    if(!h || h.textContent.indexOf('Suivi fiscal') < 0 || document.getElementById('fxExport')) return;
    const b = document.createElement('button');
    b.id = 'fxExport';
    b.className = 'btn btn-primary';
    b.style.cssText = 'margin:0 0 14px;column-span:all;';
    b.textContent = '📊 Générer le bilan simulé (Excel)';
    b.onclick = async function(){
      try{ await loadXlsx(); build(scrape()); }
      catch(e){ alert('Export impossible : ' + e.message); }
    };
    h.after(b);
  }
  new MutationObserver(addButton).observe(document.getElementById('app'), { childList: true, subtree: true });
  addButton();
})();
