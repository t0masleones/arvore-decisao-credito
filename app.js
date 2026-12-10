(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const nf = (d = 0) => new Intl.NumberFormat('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
  const pct = (v, d = 1) => `${nf(d).format(v * 100)}%`;
  const brl = (v) => `R$ ${nf(0).format(v)}`;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

  const SHORT = {
    idade: 'Idade', renda_mensal: 'Renda', score_credito: 'Score', tempo_emprego_anos: 'Tempo de emprego',
    num_dependentes: 'Dependentes', valor_solicitado: 'Valor pedido', RISCO: 'RISCO',
  };
  const MODEL_KEYS = ['livre', '3', '4', '5'];
  const MODEL_SHORT = { livre: 'Livre', 3: 'd = 3', 4: 'd = 4', 5: 'd = 5' };

  let D = null;
  const state = { model: null, sort: { key: 'id', dir: 'asc' }, page: 1, pageSize: 15 };
  const charts = {};

  // ---------- Formatação de condições da árvore ----------
  function fmtThr(feature, t) {
    if (feature === 'renda_mensal' || feature === 'valor_solicitado') return brl(t);
    if (feature === 'RISCO') return nf(2).format(t);
    if (feature === 'tempo_emprego_anos') return `${nf(1).format(t)} anos`;
    return nf(Number.isInteger(t) ? 0 : 1).format(t);
  }
  function condText(feature, t, side = 'left') {
    if (feature.startsWith('historico_pagamento_')) {
      const cat = feature.replace('historico_pagamento_', '');
      return side === 'left' ? `Histórico ≠ ${cat}` : `Histórico = ${cat}`;
    }
    return `${SHORT[feature]} ${side === 'left' ? '≤' : '>'} ${fmtThr(feature, t)}`;
  }

  // ---------- Carregamento ----------
  async function load() {
    try {
      const res = await fetch('data/modelo.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      D = await res.json();
    } catch (err) {
      const box = $('loadError');
      box.innerHTML = `<strong>Não foi possível carregar os resultados do modelo.</strong> Recarregue a página. (${esc(err.message)})`;
      box.hidden = false;
      return;
    }
    state.model = readModelFromURL() || D.escolhido;
    renderStatic();
    renderCharts();
    renderModel();
  }

  function readModelFromURL() {
    const m = new URLSearchParams(location.search).get('modelo');
    return MODEL_KEYS.includes(m) ? m : null;
  }

  // ---------- Parte fixa ----------
  function renderStatic() {
    const I = D.inspecao, P = D.preparacao, M = D.modelos[D.escolhido];
    const sim = I.alvo['Sim'] || 0, nao = I.alvo['Não'] || 0;

    $('teamList').innerHTML = D.equipe.map((n) => `<li>${esc(n)}</li>`).join('');
    $('teamFooter').textContent = D.equipe.join(' · ');
    $('genAt').textContent = `Resultados gerados em ${new Date(D.gerado_em).toLocaleString('pt-BR')}`;

    $('kRows').textContent = nf().format(I.linhas);
    $('kRowsSub').textContent = `${I.colunas} colunas · ${I.duplicados} linhas duplicadas`;
    $('kMissing').textContent = nf().format(I.ausentes_total);
    $('kMissingSub').textContent = I.ausentes_total ? 'tratados com mediana/moda' : 'nenhuma imputação necessária';
    $('kRate').textContent = pct(sim / I.linhas);
    $('kRateSub').textContent = `${sim} aprovados · ${nao} não aprovados`;
    $('kModel').textContent = `Árvore d=${D.escolhido}`;
    $('kModelSub').textContent = `${M.folhas} folhas · teste ${pct(M.acuracia, 0)} · CV ${pct(M.cv_media)}`;

    // Modelo: seletor
    $('modelSeg').innerHTML = MODEL_KEYS.map((k) =>
      `<button type="button" role="radio" data-model="${k}" title="${esc(D.modelos[k].rotulo)}">${MODEL_SHORT[k]}${k === D.escolhido ? '<span class="star" aria-label="modelo entregue">★</span>' : ''}</button>`).join('');
    $('modelSeg').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => setModel(b.dataset.model)));

    // 1. Variáveis
    const rows = I.variaveis.map((v) => `<tr>
      <td><code>${esc(v.nome)}</code></td>
      <td><span class="pill ${v.tipo === 'numérica' ? 'pill-num' : 'pill-cat'}">${v.tipo}</span></td>
      <td class="num">${v.ausentes}</td>
      <td class="num">${v.unicos}</td>
      <td class="wrap">${v.tipo === 'numérica'
        ? `${fmtNum(v.nome, v.min)} a ${fmtNum(v.nome, v.max)} · média ${fmtNum(v.nome, v.media)}`
        : Object.entries(v.categorias).map(([k, n]) => `${esc(k)} (${n})`).join(', ')}</td>
    </tr>`).join('');
    const r = P.risco;
    $('varTable').innerHTML = `<thead><tr><th>Variável</th><th>Tipo</th><th class="num">Ausentes</th><th class="num">Únicos</th><th>Faixa / categorias</th></tr></thead>
      <tbody>${rows}<tr class="sel"><td><code>RISCO</code> <span class="tag-star">nova</span></td><td><span class="pill pill-num">numérica</span></td><td class="num">0</td><td class="num">—</td>
      <td class="wrap">${nf(2).format(r.min)} a ${nf(2).format(r.max)} · mediana ${nf(2).format(r.mediana)}</td></tr></tbody>`;

    // 2. Pipeline
    const steps = [
      ['Ausentes', `<strong>${I.ausentes_total}</strong> valores ausentes. Regra preparada: mediana (numéricas) e moda (categóricas).`],
      ['Nova variável', `<strong>RISCO</strong> = valor_solicitado ÷ renda_mensal. Nenhuma renda igual a zero.`],
      ['Codificação', `<code>historico_pagamento</code> em one-hot (Bom, Regular, Ruim). Alvo: <strong>Sim = 1</strong>, Não = 0.`],
      ['Separar X e y', `<strong>${D.features.length}</strong> variáveis em X; y = aprovado. A coluna <code>id</code> foi excluída.`],
      ['Treino / teste', `<strong>${P.treino}</strong> treino e <strong>${P.teste}</strong> teste, estratificado, semente ${D.semente}.`],
    ];
    $('pipeline').innerHTML = steps.map(([h, p]) => `<article class="card pipe"><h4>${h}</h4><p>${p}</p></article>`).join('');

    const bar = (label, n, s) => `<div class="sb-row">
      <div class="sb-label">${label} <span>${n} clientes · ${pct(s / n)} aprovados</span></div>
      <div class="sb-track" role="img" aria-label="${label}: ${s} aprovados e ${n - s} não aprovados">
        <div class="sb-sim" style="width:${(s / n) * 100}%">${s} Sim</div><div class="sb-nao" style="width:${((n - s) / n) * 100}%">${n - s} Não</div>
      </div></div>`;
    $('splitBars').innerHTML = bar('Treino (80%)', P.treino, P.treino_aprovados) + bar('Teste (20%)', P.teste, P.teste_aprovados);

    // 5. Splits e regras (sempre do modelo entregue)
    const top = M.splits.slice(0, 3);
    const maxP = top[0].participacao;
    $('splits').innerHTML = top.map((s, i) => `<li>
      <div class="s-top"><b>${i + 1}. ${esc(condText(s.feature, s.threshold))}</b><span>${pct(s.participacao)}</span></div>
      <div class="s-track"><div class="s-fill" style="width:${(s.participacao / maxP) * 100}%"></div></div>
      <div class="s-sub">${s.amostras} clientes passam por este corte · redução de Gini ${nf(3).format(s.reducao_gini)}</div>
    </li>`).join('');
    $('rules').innerHTML = D.regras.map((g, i) => `<article class="card rule ${g.decisao === 'Aprovar' ? 'r-sim' : ''}">
      <span class="r-n">${i + 1}</span>
      <h4>${esc(g.titulo)} <span class="badge ${g.decisao === 'Aprovar' ? 'b-sim' : 'b-nao'}">${esc(g.decisao)}</span></h4>
      <span class="cond">SE ${esc(g.condicao)}</span>
      <p>${esc(g.texto)}</p>
      <div class="stats"><span>Cobre <b>${pct(g.cobertura, 0)}</b> dos clientes (${g.clientes_treino} no treino)</span><span>Acerto no treino <b>${pct(g.acerto_treino)}</b></span><span>Acerto no teste <b>${g.acerto_teste == null ? '—' : pct(g.acerto_teste)}</b> (${g.clientes_teste})</span></div>
    </article>`).join('');

    // Simulador: exemplos
    const presets = [
      ['Perfil ideal', { score_credito: 720, renda_mensal: 6000, valor_solicitado: 25000, historico_pagamento: 'Bom', idade: 38, tempo_emprego_anos: 10, num_dependentes: 1 }],
      ['Score baixo', { score_credito: 480, renda_mensal: 5000, valor_solicitado: 20000, historico_pagamento: 'Regular', idade: 45, tempo_emprego_anos: 15, num_dependentes: 2 }],
      ['Pedido alto', { score_credito: 680, renda_mensal: 4000, valor_solicitado: 60000, historico_pagamento: 'Regular', idade: 33, tempo_emprego_anos: 6, num_dependentes: 0 }],
      ['Score baixo, histórico bom', { score_credito: 520, renda_mensal: 3000, valor_solicitado: 8000, historico_pagamento: 'Bom', idade: 29, tempo_emprego_anos: 4, num_dependentes: 1 }],
    ];
    $('simPresets').innerHTML = presets.map(([n], i) => `<button type="button" class="chip" data-i="${i}">${n}</button>`).join('');
    $('simPresets').querySelectorAll('.chip').forEach((c) => c.addEventListener('click', () => {
      const p = presets[+c.dataset.i][1];
      Object.entries(p).forEach(([k, v]) => { $('simForm').elements[k].value = v; });
      renderSim();
    }));
    $('simForm').addEventListener('input', renderSim);
    $('simForm').addEventListener('submit', (e) => e.preventDefault());
  }

  function fmtNum(name, v) {
    if (name === 'renda_mensal' || name === 'valor_solicitado') return brl(v);
    if (name === 'id') return nf().format(v);
    return nf(Number.isInteger(v) ? 0 : 1).format(v);
  }

  // ---------- Parte que depende do modelo selecionado ----------
  function setModel(k) {
    state.model = k;
    const p = new URLSearchParams(location.search);
    if (k === D.escolhido) p.delete('modelo'); else p.set('modelo', k);
    history.replaceState(null, '', p.toString() ? `?${p}` : location.pathname + location.hash);
    renderModel();
    renderCurve();
  }

  function renderModel() {
    const M = D.modelos[state.model];
    $('modelSeg').querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.model === state.model)));

    $('treeTitle').textContent = `${M.rotulo} — ${M.profundidade} níveis, ${M.folhas} folhas`;
    $('treeNote').innerHTML = state.model === 'livre'
      ? `Sem limite, a árvore cresce até separar todos os clientes do treino: <b>${pct(M.acuracia_treino, 0)}</b> de acerto no treino, mas só <b>${pct(M.acuracia, 0)}</b> no teste. Ela decorou casos particulares (overfitting) e fica impossível de explicar ao negócio. Role para ver a árvore inteira.`
      : `Com <code>max_depth=${M.max_depth}</code>: ${pct(M.acuracia_treino)} no treino, ${pct(M.cv_media)} na validação cruzada e ${pct(M.acuracia)} no teste.${state.model === D.escolhido ? ' <b>Este é o modelo entregue.</b>' : ''}`;
    drawTree(M);

    // Tabela de métricas
    const bestCv = Math.max(...MODEL_KEYS.filter((k) => k !== 'livre').map((k) => D.modelos[k].cv_media));
    $('metricsTable').innerHTML = `<thead><tr><th>Modelo</th><th class="num">Níveis</th><th class="num">Folhas</th><th class="num">Acurácia treino</th><th class="num">CV (5 folds)</th><th class="num">Acurácia teste</th><th class="num">Precisão</th><th class="num">Recall</th><th class="num">F1</th><th class="num">VN · FP · FN · VP</th></tr></thead>
      <tbody>${MODEL_KEYS.map((k) => {
        const m = D.modelos[k], z = m.matriz;
        return `<tr class="${k === state.model ? 'sel' : ''}">
          <td>${esc(m.rotulo)}${k === D.escolhido ? '<span class="tag-star">entregue</span>' : ''}</td>
          <td class="num">${m.profundidade}</td><td class="num">${m.folhas}</td>
          <td class="num">${pct(m.acuracia_treino)}</td>
          <td class="num ${k !== 'livre' && m.cv_media === bestCv ? 'best' : ''}">${pct(m.cv_media)} <span class="hint">±${nf(1).format(m.cv_desvio * 100)}</span></td>
          <td class="num">${pct(m.acuracia)}</td><td class="num">${pct(m.precisao)}</td><td class="num">${pct(m.recall)}</td><td class="num">${pct(m.f1)}</td>
          <td class="num">${z.vn} · ${z.fp} · ${z.fn} · ${z.vp}</td></tr>`;
      }).join('')}</tbody>`;
    const E = D.modelos[D.escolhido], m5 = D.modelos['5'];
    $('choiceNote').innerHTML = `<b>Por que d=${D.escolhido}?</b> A profundidade foi escolhida pela maior acurácia média na validação cruzada (5 folds), calculada só no treino. O teste ficou reservado para a nota final e não influenciou a escolha. ` +
      (D.escolhido !== '5' ? `A d=5 teve ${pct(m5.acuracia, 0)} no teste contra ${pct(E.acuracia, 0)}, uma diferença de ${Math.round((m5.acuracia - E.acuracia) * 100)} cliente em 100, mas com ${m5.folhas} folhas em vez de ${E.folhas} e validação cruzada menor (${pct(m5.cv_media)}). ` : '') +
      `A árvore menor generaliza tão bem quanto e é muito mais fácil de transformar em política de crédito.`;

    // Matriz de confusão
    const z = M.matriz;
    $('cmTitle').textContent = `Matriz de confusão — ${M.rotulo}`;
    $('cm').innerHTML = `<div></div><div class="h">Previsto<br>Não</div><div class="h">Previsto<br>Sim</div>
      <div class="h">Real<br>Não</div><div class="c good"><strong>${z.vn}</strong><span>Verdadeiro negativo</span></div><div class="c bad"><strong>${z.fp}</strong><span>Falso positivo</span></div>
      <div class="h">Real<br>Sim</div><div class="c bad"><strong>${z.fn}</strong><span>Falso negativo</span></div><div class="c good"><strong>${z.vp}</strong><span>Verdadeiro positivo</span></div>`;
    $('cmDefs').innerHTML = `
      <li><b>Acurácia ${pct(M.acuracia)}</b>: (${z.vn} + ${z.vp}) de 100 clientes classificados corretamente.</li>
      <li><b>Precisão ${pct(M.precisao)}</b>: das ${z.vp + z.fp} aprovações previstas, ${z.vp} foram de fato aprovadas. Mede o risco de aprovar quem não devia.</li>
      <li><b>Recall ${pct(M.recall)}</b>: dos ${z.vp + z.fn} clientes realmente aprovados, o modelo encontrou ${z.vp}. Mede a perda de bons clientes.</li>
      <li><b>${z.fp} falsos positivos</b> = crédito concedido a quem foi recusado (risco de inadimplência). <b>${z.fn} falsos negativos</b> = bons clientes recusados (receita perdida).</li>`;

    renderSim();
    renderTable();
  }

  // ---------- Desenho da árvore (SVG) ----------
  function drawTree(M) {
    const nodes = M.arvore;
    const big = M.folhas > 20;
    const W = big ? 128 : 150, H = big ? 54 : 64, GX = big ? 10 : 14, LH = big ? 92 : 108, PAD = 16;
    const pos = {};
    let leafIdx = 0, maxDepth = 0;
    (function place(id, depth) {
      const n = nodes[id];
      maxDepth = Math.max(maxDepth, depth);
      if (n.left == null) {
        pos[id] = { x: PAD + leafIdx * (W + GX), y: PAD + depth * LH };
        leafIdx++;
      } else {
        place(n.left, depth + 1);
        place(n.right, depth + 1);
        pos[id] = { x: (pos[n.left].x + pos[n.right].x) / 2, y: PAD + depth * LH };
      }
    })(0, 0);
    const width = PAD * 2 + leafIdx * (W + GX) - GX;
    const height = PAD * 2 + maxDepth * LH + H;

    let edges = '', boxes = '';
    nodes.forEach((n) => {
      if (n.left == null) return;
      [[n.left, 'sim'], [n.right, 'não']].forEach(([c, lbl]) => {
        const a = pos[n.id], b = pos[c];
        const x1 = a.x + W / 2, y1 = a.y + H, x2 = b.x + W / 2, y2 = b.y, my = (y1 + y2) / 2;
        edges += `<path class="t-edge" data-edge="${n.id}-${c}" d="M${x1},${y1} C${x1},${my} ${x2},${my} ${x2},${y2}"/>`;
        edges += `<text class="t-elabel" x="${(x1 + x2) / 2 + (lbl === 'sim' ? -8 : 8)}" y="${my - 3}" text-anchor="${lbl === 'sim' ? 'end' : 'start'}">${lbl}</text>`;
      });
    });
    nodes.forEach((n) => {
      const { x, y } = pos[n.id];
      const [no, yes] = n.value, tot = no + yes, ps = tot ? yes / tot : 0;
      const leaf = n.left == null;
      const cls = leaf ? `leaf ${yes > no ? 'sim' : 'nao'}` : '';
      const t1 = leaf ? (yes > no ? 'Aprovar' : 'Não aprovar') : condText(n.feature, n.threshold);
      const t2 = `${n.samples} clientes · ${nf(0).format(ps * 100)}% Sim`;
      const bw = W - 20;
      const tip = leaf
        ? `Folha: ${t1}\n${no} não aprovados e ${yes} aprovados no treino`
        : `${condText(n.feature, n.threshold)}?\nsim → esquerda · não → direita\n${no} não aprovados e ${yes} aprovados no treino · Gini ${nf(3).format(n.gini)}`;
      boxes += `<g class="t-node ${cls}" data-node="${n.id}" transform="translate(${x},${y})">
        <title>${esc(tip)}</title>
        <rect width="${W}" height="${H}" rx="9"/>
        <text class="t1" x="${W / 2}" y="${big ? 20 : 23}" text-anchor="middle">${esc(t1)}</text>
        <text class="t2" x="${W / 2}" y="${big ? 35 : 40}" text-anchor="middle">${esc(t2)}</text>
        <rect class="t-bar-nao" x="10" y="${H - 13}" width="${bw}" height="5" rx="2.5" style="stroke:none"/>
        <rect class="t-bar-sim" x="10" y="${H - 13}" width="${Math.max(0, bw * ps)}" height="5" rx="2.5" style="stroke:none"/>
      </g>`;
    });
    $('treeScroll').innerHTML = `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Diagrama da ${esc(M.rotulo)}">${edges}${boxes}</svg>`;
    const sc = $('treeScroll');
    sc.scrollLeft = Math.max(0, pos[0].x + W / 2 - sc.clientWidth / 2);
  }

  function highlightPath(path) {
    const svg = $('treeScroll').querySelector('svg');
    if (!svg) return;
    svg.querySelectorAll('.on').forEach((e) => e.classList.remove('on'));
    path.forEach((id, i) => {
      svg.querySelector(`[data-node="${id}"]`)?.classList.add('on');
      if (i) svg.querySelector(`[data-edge="${path[i - 1]}-${id}"]`)?.classList.add('on');
    });
  }

  // ---------- Simulador ----------
  function readSim() {
    const f = $('simForm').elements;
    const v = {};
    ['score_credito', 'renda_mensal', 'valor_solicitado', 'idade', 'tempo_emprego_anos', 'num_dependentes'].forEach((k) => { v[k] = parseFloat(f[k].value); });
    v.historico = f.historico_pagamento.value;
    ['Bom', 'Regular', 'Ruim'].forEach((c) => { v[`historico_pagamento_${c}`] = v.historico === c ? 1 : 0; });
    v.RISCO = v.renda_mensal > 0 ? v.valor_solicitado / v.renda_mensal : NaN;
    return v;
  }

  function renderSim() {
    const v = readSim();
    const out = $('simResult');
    const invalid = Object.entries(v).some(([k, x]) => typeof x === 'number' && !Number.isFinite(x));
    if (invalid) {
      out.innerHTML = '<p class="muted">Preencha todos os campos com números válidos (renda maior que zero).</p>';
      highlightPath([]);
      return;
    }
    const M = D.modelos[state.model], nodes = M.arvore;
    const path = [0], steps = [];
    let n = nodes[0];
    while (n.left != null) {
      const val = v[n.feature];
      const goLeft = val <= n.threshold;
      steps.push({ text: condText(n.feature, n.threshold, goLeft ? 'left' : 'right'), val: n.feature.startsWith('historico') ? v.historico : fmtThr(n.feature, val) });
      n = nodes[goLeft ? n.left : n.right];
      path.push(n.id);
    }
    const [no, yes] = n.value, approve = yes > no, conf = Math.max(no, yes) / (no + yes);
    highlightPath(path);

    // Regra de negócio correspondente (definida sobre o modelo entregue)
    const E = D.modelos[D.escolhido].arvore, tS = E[0].threshold, tR = E[E[0].right].threshold;
    const ri = v.score_credito <= tS ? 0 : v.RISCO <= tR ? 1 : 2;
    const g = D.regras[ri];
    const maxR = 25, cutPct = (tR / maxR) * 100, dotPct = Math.min(100, (v.RISCO / maxR) * 100);

    out.innerHTML = `
      <div class="verdict ${approve ? 'sim' : 'nao'}">
        <span class="v-icon" aria-hidden="true">${approve ? '✓' : '✗'}</span>
        <div><strong>${approve ? 'Aprovar' : 'Não aprovar'}</strong>
        <span>${M.rotulo}: na folha final, ${pct(conf, 0)} dos ${no + yes} clientes do treino tiveram esse resultado.</span></div>
      </div>
      <div class="risk-meter">
        <span>RISCO deste pedido: <b>${nf(2).format(v.RISCO)}×</b> a renda mensal (corte da árvore entregue: ${nf(2).format(tR)}×)</span>
        <div class="rm-track" style="--cut:${cutPct}%" aria-hidden="true"><span class="rm-dot" style="left:${dotPct}%"></span></div>
      </div>
      <div>
        <h3>Caminho na árvore</h3>
        <ol class="path">${steps.map((s) => `<li><span><code>${esc(s.text)}</code> <span class="hint">(cliente: ${esc(s.val)})</span></span></li>`).join('')}
          <li><span><b>${approve ? 'Aprovar' : 'Não aprovar'}</b> <span class="hint">— folha com ${yes} aprovados e ${no} não aprovados</span></span></li></ol>
      </div>
      <div class="sim-rule"><b>Regra de negócio ${ri + 1}:</b> ${esc(g.titulo)}. ${esc(g.texto)}</div>
      <p class="hint" style="margin:0">O caminho fica destacado em laranja no diagrama da etapa 3.</p>`;
  }

  // ---------- Tabela de dados ----------
  function renderTable() {
    const set = $('fSet').value, hit = $('fHit').value, k = state.model;
    let rows = D.linhas.map((r) => ({ ...r, prev: r.previsto[k] ? 'Sim' : 'Não' }));
    if (set) rows = rows.filter((r) => r.conjunto === set);
    if (hit) rows = rows.filter((r) => (r.prev === r.aprovado) === (hit === 'acerto'));
    const { key, dir } = state.sort, mul = dir === 'asc' ? 1 : -1;
    rows.sort((a, b) => (typeof a[key] === 'number' ? a[key] - b[key] : String(a[key]).localeCompare(String(b[key]), 'pt-BR')) * mul || a.id - b.id);
    const pages = Math.max(1, Math.ceil(rows.length / state.pageSize));
    state.page = Math.min(state.page, pages);
    const start = (state.page - 1) * state.pageSize;
    const slice = rows.slice(start, start + state.pageSize);
    const yn = (s) => `<span class="badge ${s === 'Sim' ? 'b-sim' : 'b-nao'}">${s}</span>`;
    $('dataBody').innerHTML = slice.map((r) => `<tr>
      <td>${r.id}</td><td>${r.score_credito}</td><td>${brl(r.renda_mensal)}</td><td>${brl(r.valor_solicitado)}</td>
      <td>${nf(2).format(r.RISCO)}</td><td>${r.historico_pagamento}</td><td>${yn(r.aprovado)}</td>
      <td>${yn(r.prev)} <span class="badge ${r.prev === r.aprovado ? 'b-ok' : 'b-err'}">${r.prev === r.aprovado ? 'acerto' : 'erro'}</span></td>
      <td>${r.conjunto}</td></tr>`).join('') || '<tr><td colspan="9" class="hint" style="text-align:center;padding:28px">Nenhum cliente com esses filtros.</td></tr>';
    const errs = rows.filter((r) => r.prev !== r.aprovado).length;
    $('rowCount').textContent = `(${rows.length} · ${errs} erros do modelo ${MODEL_SHORT[k]})`;
    $('pageInfo').textContent = rows.length ? `Mostrando ${start + 1}–${start + slice.length} de ${rows.length} · Página ${state.page} de ${pages}` : '';
    $('prevPage').disabled = state.page <= 1;
    $('nextPage').disabled = state.page >= pages;
    document.querySelectorAll('#dataTable th button').forEach((b) => {
      if (b.dataset.sort === key) b.setAttribute('aria-sort', dir === 'asc' ? 'ascending' : 'descending'); else b.removeAttribute('aria-sort');
    });
  }

  // ---------- Gráficos ----------
  function theme() {
    return { text: cssVar('--text-2'), grid: cssVar('--border'), surface: cssVar('--surface'), sim: cssVar('--sim'), nao: cssVar('--nao'), brand: cssVar('--brand'), accent: cssVar('--accent'), muted: cssVar('--text-3'), ink: cssVar('--text') };
  }
  function base(t, extra = {}) {
    return {
      responsive: true, maintainAspectRatio: false, animation: { duration: 350 },
      plugins: {
        legend: { position: 'bottom', labels: { color: t.text, usePointStyle: true, boxWidth: 8, font: { family: 'Open Sans' } } },
        tooltip: { backgroundColor: '#0d1b2a', padding: 10, cornerRadius: 8, titleFont: { family: 'Montserrat', weight: '700' } },
      },
      ...extra,
    };
  }
  function make(key, id, cfg) {
    if (charts[key]) charts[key].destroy();
    charts[key] = new Chart($(id), cfg);
  }

  function renderCharts() {
    if (typeof Chart === 'undefined') return;
    const t = theme();
    Chart.defaults.font.family = 'Open Sans';
    Chart.defaults.color = t.text;
    const L = D.linhas;

    // Histórico × aprovação
    const cats = ['Bom', 'Regular', 'Ruim'];
    const cnt = (c, a) => L.filter((r) => r.historico_pagamento === c && r.aprovado === a).length;
    make('hist', 'chHist', {
      type: 'bar',
      data: { labels: cats, datasets: [
        { label: 'Aprovado (Sim)', data: cats.map((c) => cnt(c, 'Sim')), backgroundColor: t.sim, borderRadius: 4, borderColor: t.surface, borderWidth: { top: 2 }, borderSkipped: false },
        { label: 'Não aprovado', data: cats.map((c) => cnt(c, 'Não')), backgroundColor: t.nao, borderRadius: 4, borderColor: t.surface, borderWidth: { top: 2 }, borderSkipped: false },
      ] },
      options: base(t, {
        scales: { x: { stacked: true, grid: { display: false } }, y: { stacked: true, beginAtZero: true, grid: { color: t.grid }, ticks: { precision: 0 } } },
        plugins: { ...base(t).plugins, tooltip: { ...base(t).plugins.tooltip, mode: 'index', intersect: false, callbacks: { footer: (items) => { const s = items.reduce((a, i) => a + i.raw, 0); return `Taxa de aprovação: ${pct(items[0].raw / s)}`; } } } },
      }),
    });

    // Dispersão score × RISCO
    const E = D.modelos[D.escolhido].arvore, tS = E[0].threshold, tR = E[E[0].right].threshold;
    const pts = (a) => L.filter((r) => r.aprovado === a).map((r) => ({ x: r.score_credito, y: r.RISCO, id: r.id }));
    const cuts = {
      id: 'cuts',
      afterDatasetsDraw(chart) {
        const { ctx, chartArea: A, scales: { x, y } } = chart;
        ctx.save();
        ctx.strokeStyle = t.ink; ctx.setLineDash([6, 5]); ctx.lineWidth = 1.5; ctx.globalAlpha = .75;
        const xs = x.getPixelForValue(tS), yr = y.getPixelForValue(tR);
        ctx.beginPath(); ctx.moveTo(xs, A.top); ctx.lineTo(xs, A.bottom); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(xs, yr); ctx.lineTo(A.right, yr); ctx.stroke();
        ctx.setLineDash([]); ctx.globalAlpha = 1; ctx.fillStyle = t.ink; ctx.font = '700 11px Montserrat';
        ctx.textAlign = 'right'; ctx.fillText(`Score ${nf(1).format(tS)}`, xs - 6, A.top + 12);
        ctx.textAlign = 'right'; ctx.fillText(`RISCO ${nf(2).format(tR)}`, A.right - 4, yr + 16);
        if (A.right - A.left < 480) { ctx.restore(); return; }
        ctx.font = '600 11px "Open Sans"'; ctx.fillStyle = t.text; ctx.textAlign = 'left';
        ctx.fillText('Regra 1 · score baixo', A.left + 6, A.bottom - 8);
        ctx.fillText('Regra 2 · aprovar', xs + 6, A.bottom - 8);
        ctx.textAlign = 'right'; ctx.fillText('Regra 3 · pedido alto', A.right - 4, yr - 6);
        ctx.restore();
      },
    };
    make('scatter', 'chScatter', {
      type: 'scatter',
      data: { datasets: [
        { label: 'Aprovado (Sim)', data: pts('Sim'), backgroundColor: t.sim, borderColor: t.surface, borderWidth: 1, pointRadius: 4, pointHoverRadius: 7 },
        { label: 'Não aprovado', data: pts('Não'), backgroundColor: t.nao, borderColor: t.surface, borderWidth: 1, pointRadius: 4, pointHoverRadius: 7, pointStyle: 'rectRot' },
      ] },
      options: base(t, {
        scales: {
          x: { title: { display: true, text: 'Score de crédito', color: t.text }, grid: { color: t.grid }, min: 280, max: 870 },
          y: { title: { display: true, text: 'RISCO (valor ÷ renda)', color: t.text }, grid: { color: t.grid }, beginAtZero: true },
        },
        plugins: { ...base(t).plugins, tooltip: { ...base(t).plugins.tooltip, callbacks: { label: (c) => ` Cliente ${c.raw.id} · score ${c.raw.x} · RISCO ${nf(2).format(c.raw.y)} · ${c.dataset.label}` } } },
      }),
      plugins: [cuts],
    });

    // Distribuição do RISCO
    const top = Math.ceil(Math.max(...L.map((r) => r.RISCO)));
    const edges = Array.from({ length: top + 1 }, (_, i) => i);
    const labels = edges.slice(0, -1).map((a, i) => `${a}–${edges[i + 1]}`);
    const bin = (a) => edges.slice(0, -1).map((lo, i) => L.filter((r) => r.aprovado === a && r.RISCO >= lo && r.RISCO < edges[i + 1]).length);
    make('risco', 'chRisco', {
      type: 'bar',
      data: { labels, datasets: [
        { label: 'Aprovado (Sim)', data: bin('Sim'), backgroundColor: t.sim, borderRadius: 3, borderColor: t.surface, borderWidth: { top: 2 }, borderSkipped: false },
        { label: 'Não aprovado', data: bin('Não'), backgroundColor: t.nao, borderRadius: 3, borderColor: t.surface, borderWidth: { top: 2 }, borderSkipped: false },
      ] },
      options: base(t, {
        scales: { x: { stacked: true, grid: { display: false }, title: { display: true, text: 'RISCO (rendas mensais pedidas)', color: t.text } }, y: { stacked: true, grid: { color: t.grid }, ticks: { precision: 0 } } },
        plugins: { ...base(t).plugins, tooltip: { ...base(t).plugins.tooltip, mode: 'index', intersect: false } },
      }),
    });

    // Comparação de métricas
    make('metrics', 'chMetrics', {
      type: 'bar',
      data: {
        labels: MODEL_KEYS.map((k) => MODEL_SHORT[k] + (k === D.escolhido ? ' ★' : '')),
        datasets: [
          ['Acurácia', 'acuracia', t.brand], ['Precisão', 'precisao', t.accent], ['Recall', 'recall', t.muted],
        ].map(([label, f, c]) => ({ label, data: MODEL_KEYS.map((k) => D.modelos[k][f]), backgroundColor: c, borderRadius: 4, maxBarThickness: 26 })),
      },
      options: base(t, {
        scales: { x: { grid: { display: false } }, y: { min: 0, max: 1, grid: { color: t.grid }, ticks: { callback: (v) => pct(v, 0) } } },
        plugins: { ...base(t).plugins, tooltip: { ...base(t).plugins.tooltip, mode: 'index', intersect: false, callbacks: { label: (c) => ` ${c.dataset.label}: ${pct(c.raw)}` } } },
      }),
    });

    renderCurve();
  }

  function renderCurve() {
    if (typeof Chart === 'undefined') return;
    const t = theme();
    const C = D.curva;
    const sel = state.model === 'livre' ? D.modelos.livre.profundidade : +state.model;
    const radius = (c) => C.map((p) => (p.profundidade === sel ? 7 : 3));
    make('curve', 'chCurve', {
      type: 'line',
      data: { labels: C.map((p) => p.profundidade), datasets: [
        { label: 'Treino', data: C.map((p) => p.treino), borderColor: t.muted, backgroundColor: t.muted, borderWidth: 2, pointRadius: radius(), borderDash: [5, 4] },
        { label: 'Validação cruzada (treino, 5 folds)', data: C.map((p) => p.cv), borderColor: t.brand, backgroundColor: t.brand, borderWidth: 2.5, pointRadius: radius() },
        { label: 'Teste', data: C.map((p) => p.teste), borderColor: t.accent, backgroundColor: t.accent, borderWidth: 2, pointRadius: radius() },
      ] },
      options: base(t, {
        interaction: { mode: 'index', intersect: false },
        scales: {
          x: { title: { display: true, text: 'Profundidade máxima da árvore', color: t.text }, grid: { display: false } },
          y: { min: 0.7, max: 1.0, grid: { color: t.grid }, ticks: { callback: (v) => pct(v, 0) } },
        },
        plugins: { ...base(t).plugins, tooltip: { ...base(t).plugins.tooltip, callbacks: { title: (i) => `Profundidade ${i[0].label}`, label: (c) => ` ${c.dataset.label}: ${pct(c.raw)}` } } },
      }),
    });
  }

  // ---------- Eventos ----------
  $('fSet').addEventListener('change', () => { state.page = 1; renderTable(); });
  $('fHit').addEventListener('change', () => { state.page = 1; renderTable(); });
  $('prevPage').addEventListener('click', () => { state.page--; renderTable(); });
  $('nextPage').addEventListener('click', () => { state.page++; renderTable(); });
  document.querySelectorAll('#dataTable th button').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.sort;
    state.sort = { key: k, dir: state.sort.key === k && state.sort.dir === 'asc' ? 'desc' : 'asc' };
    renderTable();
  }));
  $('themeBtn').addEventListener('click', () => {
    const dark = document.documentElement.dataset.theme ? document.documentElement.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.dataset.theme = dark ? 'light' : 'dark';
    try { localStorage.setItem('theme', document.documentElement.dataset.theme); } catch (e) {}
    if (D) renderCharts();
  });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (D) renderCharts(); });

  // Etapa ativa na navegação
  const links = [...document.querySelectorAll('.steps a')];
  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      if (e.isIntersecting) links.forEach((a) => a.classList.toggle('active', a.getAttribute('href') === `#${e.target.id}`));
    });
  }, { rootMargin: '-35% 0px -60% 0px' });
  links.forEach((a) => { const s = document.querySelector(a.getAttribute('href')); if (s) io.observe(s); });

  load();
})();
