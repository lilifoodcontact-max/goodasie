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
    const starts = Object.keys(label).filter(function(k){ return k.indexOf('Dont imposé') === 0; });
    let achats = 0;
    main.querySelectorAll('[data-fxcl]').forEach(function(sel){
      if(sel.value !== 'capex') return;
      const row = sel.closest('.field-row');
      achats += toNum(row.querySelector('span[style*="Mono"]').textContent.replace('HT', ''));
    });
    return { base15: label[starts[0]] || 0, baseN: label[starts[1]] || 0, ded: label['− Déductions'] || 0, achats: achats, code: code, deficit: txt.indexOf('Résultat fiscal (déficit)') >= 0, tva: label['TVA à payer (estimée)'] || 0, credit: label['Crédit de TVA (estimé)'] || 0,
      stock: stock ? toNum(stock[1]) : 0, brut: brut, amort: amort,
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

  const thin = { style: 'thin' }, BOX = { top: thin, left: thin, bottom: thin, right: thin };
  const fill = function(c){ return { type: 'pattern', pattern: 'solid', fgColor: { argb: c } }; };

  function build(d){
    const wb = new window.ExcelJS.Workbook(), c = d.code;
    const fr = function(iso){ return iso.split('-').reverse().join('/'); };
    const v = function(k){ return c[k] || 0; };
    const F = function(f, r){ return { formula: f, result: r }; };

    function sheet(num, titre, widths){
      const ws = wb.addWorksheet(num, { pageSetup: { paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
      ws.columns = widths.map(function(w){ return { width: w }; });
      const n = widths.length;
      function band(text, style){
        const r = ws.addRow([text]);
        ws.mergeCells(r.number, 1, r.number, n);
        Object.assign(r.getCell(1), style);
      }
      band('RÉPUBLIQUE FRANÇAISE          N° ' + num + '-SD          Formulaire simulé, non officiel', { font: { size: 8 } });
      band(titre, { font: { bold: true, size: 14 }, alignment: { horizontal: 'center' } });
      band('Désignation de l’entreprise : ' + CO.nom + ' — ' + CO.adresse + ' — SIREN ' + CO.siren, { border: BOX });
      band('Exercice ouvert le ' + fr(d.du) + ' et clos le ' + fr(d.au), { border: BOX });
      return {
        ws: ws,
        part: function(t){ band(t, { font: { bold: true }, fill: fill('FFBFBFBF'), border: BOX }); },
        row: function(cells, bold){
          const r = ws.addRow(cells);
          for(let i = 1; i <= n; i++){
            const x = r.getCell(i);
            x.border = BOX;
            x.font = { size: 9, bold: !!bold };
            x.alignment = { wrapText: true, vertical: 'middle' };
            if(typeof x.value === 'number' || (x.value && x.value.formula)) x.numFmt = '#,##0;-#,##0';
            if(x.value === '') x.fill = fill('FFFFF2CC');
          }
          return r.number;
        }
      };
    }

    const benef = d.deficit ? 0 : v('352'), perte = d.deficit ? v('352') : 0;
    let s = sheet('2065', 'IMPÔT SUR LES SOCIÉTÉS', [40, 20, 24, 20]);
    s.part('Régime simplifié d’imposition : X          Régime réel normal : ☐');
    s.part('A — IDENTIFICATION DE L’ENTREPRISE');
    s.row(['Désignation de la société', 'SAS ' + CO.nom, 'Adresse du siège', CO.adresse]);
    s.row(['SIRET (compléter les 5 derniers chiffres)', CO.siren, 'NIC', '']);
    s.part('B — ACTIVITÉ');
    s.row(['Activités exercées', 'Commerce de détail sur éventaires, marchés']);
    s.part('C — RÉCAPITULATION DES ÉLÉMENTS D’IMPOSITION');
    s.row(['Bénéfice imposable au taux normal', d.baseN, 'Bénéfice imposable à 15 %', d.base15]);
    s.row(['Déficit', perte]);
    s.part('F — COMPTABILITÉ INFORMATISÉE');
    s.row(['Logiciel utilisé', '', 'Expert-comptable', '']);
    s.row(['Date', '', 'Lieu', 'CROSNE']);
    s.row(['Qualité et nom du signataire', 'Président — SUN Li', 'Signature', '']);

    s = sheet('2065 bis', 'ANNEXE À LA DÉCLARATION N° 2065', [60, 22]);
    s.part('G — RÉPARTITION DES PRODUITS DES ACTIONS ET REVENUS DISTRIBUÉS');
    s.row(['Montant global brut des distributions (dividendes)', 0]);
    s.row(['Montant des prêts, avances ou acomptes consentis aux associés', 0]);
    s.row(['Total des revenus répartis', 0], true);

    s = sheet('2067', 'RELEVÉ DE FRAIS GÉNÉRAUX', [28, 18, 44, 22]);
    s.part('A — PERSONNES LES MIEUX RÉMUNÉRÉES');
    s.row(['Nom, prénom', 'Emploi', 'Adresse', 'Frais de voyages et déplacements'], true);
    s.row(['SUN Li', 'Président', CO.adresse, '']);

    s = sheet('2033-A', 'BILAN SIMPLIFIÉ', [46, 7, 14, 7, 14, 14, 14]);
    s.part('ACTIF (cellules jaunes à compléter)');
    s.row(['', 'Code', 'Brut', 'Code', 'Amort.', 'Net N', 'Net N-1'], true);
    function actif(label, c1, brut, c2, am){
      const n = s.ws.rowCount + 1;
      const val = function(x){ return typeof x === 'number' ? x : 0; };
      s.row([label, c1, brut, c2, am, F('N(C' + n + ')-N(E' + n + ')', val(brut) - val(am)), 0]);
      return n;
    }
    function total(label, c1, c2, rows, bold){
      const n = s.ws.rowCount + 1;
      const sum = function(col){ return rows.map(function(r){ return 'N(' + col + r + ')'; }).join('+'); };
      const res = function(col){ return rows.reduce(function(a, r){ const x = s.ws.getCell(col + r).value; return a + (x && x.formula ? Number(x.result) || 0 : Number(x) || 0); }, 0); };
      s.row([label, c1, F(sum('C'), res('C')), c2, F(sum('E'), res('E')), F(sum('F'), res('F')), 0], bold);
      return n;
    }
    const immo = [actif('Fonds commercial', '010', 0, '012', 0), actif('Autres immobilisations incorporelles', '014', 0, '016', 0),
      actif('Immobilisations corporelles', '028', d.brut, '030', d.amort), actif('Immobilisations financières', '040', 0, '042', 0)];
    const t1 = total('TOTAL I', '044', '048', immo, true);
    const circ = [actif('Matières premières, approvisionnements', '050', d.stock, '052', 0), actif('Marchandises', '060', 0, '062', 0),
      actif('Avances et acomptes versés', '064', 0, '066', 0), actif('Clients et comptes rattachés', '068', '', '070', 0),
      actif('Autres créances', '072', d.credit, '074', 0), actif('Valeurs mobilières de placement', '080', 0, '082', 0),
      actif('Disponibilités (banque + caisse)', '084', '', '086', 0), actif('Charges constatées d’avance', '092', 0, '094', 0)];
    const t2 = total('TOTAL II', '096', '098', circ, true);
    const tg = total('TOTAL GÉNÉRAL (I + II)', '110', '112', [t1, t2], true);

    s.part('PASSIF');
    s.row(['', 'Code', '', '', '', 'Exercice N', 'Exercice N-1'], true);
    function passif(label, code, val){
      return s.row([label, code, null, null, null, val, 0]);
    }
    const sumF = function(rows, res){ return F(rows.map(function(r){ return 'N(F' + r + ')'; }).join('+'), res); };
    const cap = [passif('Capital social', '120', CO.capital), passif('Écarts de réévaluation', '124', 0), passif('Réserve légale', '126', 0),
      passif('Réserves réglementées', '130', 0), passif('Autres réserves', '132', 0), passif('Report à nouveau', '134', 0),
      passif('Résultat de l’exercice', '136', v('310')), passif('Subventions d’investissement', '137', 0), passif('Provisions réglementées', '140', 0)];
    const p1 = passif('TOTAL I', '142', sumF(cap, CO.capital + v('310')));
    const p2 = passif('Provisions pour risques et charges — TOTAL II', '154', 0);
    const dettes = [passif('Emprunts et dettes assimilées', '156', ''), passif('Avances et acomptes reçus', '164', 0), passif('Fournisseurs et comptes rattachés', '166', ''),
      passif('Autres dettes : fiscales, sociales, comptes courants', '172', d.tva + v('306')), passif('Produits constatés d’avance', '174', 0)];
    const p3 = passif('TOTAL III', '176', sumF(dettes, d.tva + v('306')));
    const pg = passif('TOTAL GÉNÉRAL (I + II + III)', '180', sumF([p1, p2, p3], CO.capital + v('310') + d.tva + v('306')));
    s.row(['Contrôle : actif − passif (doit être 0)', '', null, null, null, F('F' + tg + '-F' + pg, d.brut - d.amort + d.stock + d.credit - CO.capital - v('310') - d.tva - v('306'))], true);

    s = sheet('2033-B', 'COMPTE DE RÉSULTAT SIMPLIFIÉ', [62, 8, 18, 18]);
    const lignes = function(list){
      list.forEach(function(l){ s.row([l[1], l[0], l[2] === undefined ? v(l[0]) : l[2], 0], /TOTAL|RÉSULTAT|BÉNÉFICE/.test(l[1])); });
    };
    s.part('A — RÉSULTAT COMPTABLE');
    s.row(['', 'Code', 'Exercice N', 'Exercice N-1'], true);
    lignes([['210','Ventes de marchandises'],['214','Production vendue : biens'],['218','Production vendue : services'],['222','Production stockée'],['224','Production immobilisée'],['226','Subventions d’exploitation reçues'],['230','Autres produits'],['232','TOTAL des produits d’exploitation hors TVA (I)'],
      ['234','Achats de marchandises'],['236','Variation de stock (marchandises)'],['238','Achats de matières premières et autres approvisionnements'],['240','Variation de stock (matières premières)'],['242','Autres charges externes'],['244','Impôts, taxes et versements assimilés'],['250','Rémunérations du personnel'],['252','Charges sociales'],['254','Dotations aux amortissements'],['256','Dotations aux provisions'],['262','Autres charges'],['264','TOTAL des charges d’exploitation (II)'],
      ['270','1 - RÉSULTAT D’EXPLOITATION (I - II)'],['280','Produits financiers'],['290','Produits exceptionnels'],['294','Charges financières'],['300','Charges exceptionnelles'],['306','Impôts sur les bénéfices'],['310','2 - BÉNÉFICE OU PERTE']]);
    s.part('B — RÉSULTAT FISCAL');
    lignes([['312','Bénéfice comptable', Math.max(v('310'), 0)],['314','Déficit comptable', Math.max(-v('310'), 0)],['316','Rémunérations et avantages non déductibles'],['318','Amortissements excédentaires'],['322','Provisions non déductibles'],['324','Impôts et taxes non déductibles'],['330','Divers à réintégrer'],['350','Divers à déduire', d.ded],['352','RÉSULTAT FISCAL avant déficits : bénéfice', benef],['354','RÉSULTAT FISCAL avant déficits : déficit', perte],['360','Déficits antérieurs imputés'],['370','RÉSULTAT FISCAL après déficits : bénéfice', benef],['372','RÉSULTAT FISCAL après déficits : déficit', perte]]);

    s = sheet('2033-C', 'IMMOBILISATIONS — AMORTISSEMENTS', [44, 18, 16, 16, 18]);
    s.part('I — IMMOBILISATIONS');
    s.row(['Nature', 'Début d’exercice', 'Augmentations', 'Diminutions', 'Fin d’exercice'], true);
    s.row(['Immobilisations corporelles (total)', d.brut - d.achats, d.achats, 0, d.brut]);
    s.part('II — AMORTISSEMENTS');
    s.row(['Nature', 'Début d’exercice', 'Dotations', 'Diminutions', 'Fin d’exercice'], true);
    s.row(['Immobilisations corporelles (total)', d.amort - v('254'), v('254'), 0, d.amort]);

    s = sheet('2033-D', 'PROVISIONS — DÉFICITS REPORTABLES — DIVERS', [62, 8, 20]);
    s.part('II — DÉFICITS REPORTABLES');
    s.row(['Total des déficits restant à reporter', '870', perte]);
    s.part('IV — DIVERS');
    s.row(['Montant de la TVA collectée', '374', v('374')]);
    s.row(['Montant de la TVA déductible sur biens et services (sauf immobilisations)', '378', v('378')]);

    s = sheet('2033-E', 'EFFECTIFS ET VALEUR AJOUTÉE', [62, 20]);
    s.row([v('232') <= 152500 ? 'Néant : X' : 'À compléter (chiffre d’affaires supérieur à 152 500 €)', null]);

    s = sheet('2033-F', 'COMPOSITION DU CAPITAL SOCIAL', [30, 24, 34, 16]);
    s.row(['Nombre d’associés : 1', 'Nombre d’actions', '', null], true);
    s.part('II — CAPITAL DÉTENU PAR LES PERSONNES PHYSIQUES');
    s.row(['Nom, prénom', 'Date et pays de naissance', 'Adresse', '% de détention'], true);
    s.row(['', '', CO.adresse, '100 %']);

    s = sheet('2033-G', 'FILIALES ET PARTICIPATIONS', [62, 20]);
    s.row(['Néant : X', null]);

    return wb;
  }

  async function exporter(d){
    const data = await build(d).xlsx.writeBuffer();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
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
    b.textContent = '📊 Générer le liasse simulée (Excel)';
    b.onclick = async function(){
      try{ await loadXlsx(); exporter(scrape()); }
      catch(e){ alert('Export impossible : ' + e.message); }
    };
    h.after(b);
  }
  new MutationObserver(addButton).observe(document.getElementById('app'), { childList: true, subtree: true });
  addButton();
})();
