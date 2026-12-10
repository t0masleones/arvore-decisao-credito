"""Atividade 3 - Árvore de decisão para concessão de crédito pessoal.

Gera:
  data/modelo.json                      dados consumidos pelo dashboard
  assets/arvore_podada.png              figura da árvore escolhida
  entrega/Atividade3_Arvore_Decisao.xlsx planilha de entrega no Moodle

Uso: python analysis/modelo.py
"""
import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from sklearn.metrics import accuracy_score, confusion_matrix, f1_score, precision_score, recall_score
from sklearn.model_selection import StratifiedKFold, cross_val_score, train_test_split
from sklearn.tree import DecisionTreeClassifier, export_text, plot_tree

ROOT = Path(__file__).resolve().parents[1]
SEED = 42
DEPTHS = [None, 3, 4, 5]
EQUIPE = [
    "Celizara Miguel da Silveira",
    "Elton Cavalcanti da Silva Barros",
    "Luciana Ferreira Magalhães",
    "Sérgio Barreto Gomes",
    "Tomás Antonio Albuquerque Souza Leones",
]
DASHBOARD_URL = "https://t0masleones.github.io/arvore-decisao-credito/"
REPO_URL = "https://github.com/t0masleones/arvore-decisao-credito"

FEATURES = [
    "idade", "renda_mensal", "score_credito", "tempo_emprego_anos", "num_dependentes",
    "valor_solicitado", "RISCO",
    "historico_pagamento_Bom", "historico_pagamento_Regular", "historico_pagamento_Ruim",
]
LABELS = {
    "idade": "Idade", "renda_mensal": "Renda mensal", "score_credito": "Score de crédito",
    "tempo_emprego_anos": "Tempo de emprego (anos)", "num_dependentes": "Nº de dependentes",
    "valor_solicitado": "Valor solicitado", "RISCO": "RISCO (valor ÷ renda)",
    "historico_pagamento_Bom": "Histórico = Bom", "historico_pagamento_Regular": "Histórico = Regular",
    "historico_pagamento_Ruim": "Histórico = Ruim",
}


def key_of(d):
    return "livre" if d is None else str(d)


# ---------- 1. Inspecionar ----------
raw = pd.read_csv(ROOT / "data" / "credito_pessoal.csv")
inspecao = {
    "linhas": int(raw.shape[0]),
    "colunas": int(raw.shape[1]),
    "duplicados": int(raw.duplicated().sum()),
    "ausentes_total": int(raw.isna().sum().sum()),
    "alvo": {k: int(v) for k, v in raw["aprovado"].value_counts().items()},
    "variaveis": [],
}
for c in raw.columns:
    s = raw[c]
    info = {
        "nome": c,
        "tipo": "numérica" if pd.api.types.is_numeric_dtype(s) else "categórica",
        "dtype": str(s.dtype) if pd.api.types.is_numeric_dtype(s) else "texto",
        "ausentes": int(s.isna().sum()),
        "unicos": int(s.nunique()),
    }
    if info["tipo"] == "numérica":
        info.update(min=float(s.min()), max=float(s.max()), media=round(float(s.mean()), 2), mediana=float(s.median()))
    else:
        info["categorias"] = {k: int(v) for k, v in s.value_counts().items()}
    inspecao["variaveis"].append(info)

# ---------- 2. Preparar ----------
df = raw.copy()
# Ausentes: não há, mas a regra fica registrada para reexecuções com outra base
num_cols = df.select_dtypes("number").columns
df[num_cols] = df[num_cols].fillna(df[num_cols].median())
df["historico_pagamento"] = df["historico_pagamento"].fillna(df["historico_pagamento"].mode()[0])
df["RISCO"] = df["valor_solicitado"] / df["renda_mensal"]

X = pd.get_dummies(df.drop(columns=["id", "aprovado"]), columns=["historico_pagamento"], dtype=int)[FEATURES]
y = (df["aprovado"] == "Sim").astype(int)
idx_tr, idx_te = train_test_split(df.index, test_size=0.2, stratify=y, random_state=SEED)
Xtr, Xte, ytr, yte = X.loc[idx_tr], X.loc[idx_te], y.loc[idx_tr], y.loc[idx_te]
cv = StratifiedKFold(n_splits=5, shuffle=True, random_state=SEED)

# ---------- 3. Treinar + 4. Validar ----------
def tree_nodes(model):
    t = model.tree_
    nodes = []
    for i in range(t.node_count):
        leaf = t.children_left[i] == -1
        counts = t.value[i][0] * t.weighted_n_node_samples[i]  # value vem normalizado no sklearn >= 1.4
        nodes.append({
            "id": i,
            "feature": None if leaf else FEATURES[t.feature[i]],
            "threshold": None if leaf else round(float(t.threshold[i]), 4),
            "left": None if leaf else int(t.children_left[i]),
            "right": None if leaf else int(t.children_right[i]),
            "samples": int(t.n_node_samples[i]),
            "value": [int(round(counts[0])), int(round(counts[1]))],
            "gini": round(float(t.impurity[i]), 4),
        })
    return nodes


def split_ranking(model):
    t = model.tree_
    total = t.weighted_n_node_samples[0]
    out = []
    for i in range(t.node_count):
        l, r = t.children_left[i], t.children_right[i]
        if l == -1:
            continue
        n, nl, nr = t.weighted_n_node_samples[[i, l, r]]
        dec = (n * t.impurity[i] - nl * t.impurity[l] - nr * t.impurity[r]) / total
        out.append({"node": i, "feature": FEATURES[t.feature[i]], "threshold": round(float(t.threshold[i]), 4),
                    "reducao_gini": round(float(dec), 4), "amostras": int(t.n_node_samples[i])})
    s = sum(o["reducao_gini"] for o in out) or 1
    for o in out:
        o["participacao"] = round(o["reducao_gini"] / s, 4)
    return sorted(out, key=lambda o: -o["reducao_gini"])


models, fitted = {}, {}
for d in DEPTHS:
    m = DecisionTreeClassifier(max_depth=d, random_state=SEED).fit(Xtr, ytr)
    fitted[key_of(d)] = m
    p = m.predict(Xte)
    cvs = cross_val_score(DecisionTreeClassifier(max_depth=d, random_state=SEED), Xtr, ytr, cv=cv)
    tn, fp, fn, tp = confusion_matrix(yte, p).ravel()
    models[key_of(d)] = {
        "rotulo": "Sem restrição" if d is None else f"Podada (max_depth={d})",
        "max_depth": d,
        "profundidade": int(m.get_depth()),
        "folhas": int(m.get_n_leaves()),
        "nos": int(m.tree_.node_count),
        "acuracia_treino": round(float(m.score(Xtr, ytr)), 4),
        "cv_media": round(float(cvs.mean()), 4),
        "cv_desvio": round(float(cvs.std()), 4),
        "cv_folds": [round(float(v), 4) for v in cvs],
        "acuracia": round(float(accuracy_score(yte, p)), 4),
        "precisao": round(float(precision_score(yte, p)), 4),
        "recall": round(float(recall_score(yte, p)), 4),
        "f1": round(float(f1_score(yte, p)), 4),
        "matriz": {"vn": int(tn), "fp": int(fp), "fn": int(fn), "vp": int(tp)},
        "importancias": {f: round(float(v), 4) for f, v in zip(FEATURES, m.feature_importances_)},
        "splits": split_ranking(m),
        "arvore": tree_nodes(m),
        "texto": export_text(m, feature_names=FEATURES, show_weights=True),
    }

# Escolha do modelo: maior acurácia média na validação cruzada (só com dados de treino);
# o teste fica reservado para a avaliação final, sem influenciar a escolha.
podadas = [k for k in models if k != "livre"]
escolhido = max(podadas, key=lambda k: (models[k]["cv_media"], -int(k)))

curva = []
for d in range(1, models["livre"]["profundidade"] + 1):
    m = DecisionTreeClassifier(max_depth=d, random_state=SEED).fit(Xtr, ytr)
    cvs = cross_val_score(DecisionTreeClassifier(max_depth=d, random_state=SEED), Xtr, ytr, cv=cv)
    curva.append({"profundidade": d, "treino": round(float(m.score(Xtr, ytr)), 4),
                  "cv": round(float(cvs.mean()), 4), "teste": round(float(m.score(Xte, yte)), 4)})

# ---------- 5. Traduzir: 3 regras de negócio ----------
best = fitted[escolhido]
nodes = models[escolhido]["arvore"]
root, right = nodes[0], nodes[nodes[0]["right"]]
assert root["feature"] == "score_credito" and right["feature"] == "RISCO", "estrutura da árvore mudou; revise as regras"
t_score, t_risco = root["threshold"], right["threshold"]


def regra_stats(mask_tr, mask_te, classe):
    sup = int(mask_tr.sum())
    hit = float((ytr[mask_tr] == classe).mean())
    hit_te = float((yte[mask_te] == classe).mean()) if mask_te.sum() else None
    return {"clientes_treino": sup, "cobertura": round(sup / len(ytr), 4), "acerto_treino": round(hit, 4),
            "clientes_teste": int(mask_te.sum()), "acerto_teste": None if hit_te is None else round(hit_te, 4)}


def fmt_br(v, dec=0):
    s = f"{v:,.{dec}f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return s


regras = []
r1 = regra_stats(Xtr.score_credito <= t_score, Xte.score_credito <= t_score, 0)
regras.append({
    "titulo": "Score baixo: recusar",
    "condicao": f"score_credito ≤ {fmt_br(t_score, 1)}",
    "decisao": "Não aprovar",
    "texto": (f"Clientes com score de crédito até {fmt_br(t_score)} pontos devem ter o crédito negado como regra geral: "
              f"{fmt_br(r1['acerto_treino'] * 100)}% deles não foram aprovados no histórico. "
              "Exceções só com análise manual (ex.: histórico de pagamento “Bom”)."),
    **r1,
})
m2_tr = (Xtr.score_credito > t_score) & (Xtr.RISCO <= t_risco)
m2_te = (Xte.score_credito > t_score) & (Xte.RISCO <= t_risco)
r2 = regra_stats(m2_tr, m2_te, 1)
regras.append({
    "titulo": "Score bom e pedido compatível: aprovar",
    "condicao": f"score_credito > {fmt_br(t_score, 1)} e RISCO ≤ {fmt_br(t_risco, 2)}",
    "decisao": "Aprovar",
    "texto": (f"Clientes com score acima de {fmt_br(t_score)} que pedem até cerca de {fmt_br(t_risco)} vezes a renda mensal "
              f"podem ser aprovados com agilidade: {fmt_br(r2['acerto_treino'] * 100)}% desse grupo foi aprovado. "
              "É o perfil ideal para aprovação automática ou pré-aprovada."),
    **r2,
})
m3_tr = (Xtr.score_credito > t_score) & (Xtr.RISCO > t_risco)
m3_te = (Xte.score_credito > t_score) & (Xte.RISCO > t_risco)
r3 = regra_stats(m3_tr, m3_te, 0)
regras.append({
    "titulo": "Score bom, mas pedido alto: renegociar",
    "condicao": f"score_credito > {fmt_br(t_score, 1)} e RISCO > {fmt_br(t_risco, 2)}",
    "decisao": "Não aprovar o valor pedido",
    "texto": (f"Mesmo com bom score, pedidos acima de {fmt_br(t_risco)} vezes a renda mensal tendem a ser recusados "
              f"({fmt_br(r3['acerto_treino'] * 100)}% não aprovados). Em vez de negar, oferecer um valor menor, "
              f"até {fmt_br(t_risco)}× a renda, que leva o cliente para a faixa de aprovação."),
    **r3,
})

# ---------- Saída para o dashboard ----------
pred = {k: dict(zip(map(int, X.index), map(int, fitted[k].predict(X)))) for k in models}
linhas = []
for i, r in df.iterrows():
    linhas.append({
        "id": int(r.id), "idade": int(r.idade), "renda_mensal": int(r.renda_mensal), "score_credito": int(r.score_credito),
        "tempo_emprego_anos": float(r.tempo_emprego_anos), "num_dependentes": int(r.num_dependentes),
        "historico_pagamento": r.historico_pagamento, "valor_solicitado": int(r.valor_solicitado),
        "RISCO": round(float(r.RISCO), 4), "aprovado": r.aprovado,
        "conjunto": "teste" if i in set(idx_te) else "treino",
        "previsto": {k: pred[k][i] for k in models},
    })

out = {
    "gerado_em": pd.Timestamp.now(tz="America/Sao_Paulo").isoformat(timespec="seconds"),
    "semente": SEED,
    "equipe": EQUIPE,
    "features": FEATURES,
    "rotulos": LABELS,
    "inspecao": inspecao,
    "preparacao": {
        "treino": int(len(idx_tr)), "teste": int(len(idx_te)),
        "treino_aprovados": int(ytr.sum()), "teste_aprovados": int(yte.sum()),
        "risco": {"min": round(float(df.RISCO.min()), 3), "max": round(float(df.RISCO.max()), 3),
                  "media": round(float(df.RISCO.mean()), 3), "mediana": round(float(df.RISCO.median()), 3)},
    },
    "modelos": models,
    "escolhido": escolhido,
    "curva": curva,
    "regras": regras,
    "linhas": linhas,
}
(ROOT / "data" / "modelo.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

# ---------- Figura da árvore ----------
(ROOT / "assets").mkdir(exist_ok=True)
fig, ax = plt.subplots(figsize=(22, 9), dpi=110)
plot_tree(best, feature_names=[LABELS[f] for f in FEATURES], class_names=["Não", "Sim"], filled=True, rounded=True,
          impurity=False, proportion=False, fontsize=11, ax=ax)
ax.set_title(f"Árvore podada (max_depth={escolhido}) — aprovação de crédito pessoal", fontsize=16, fontweight="bold")
fig.tight_layout()
fig.savefig(ROOT / "assets" / "arvore_podada.png")
plt.close(fig)

# ---------- Planilha de entrega ----------
from openpyxl import Workbook
from openpyxl.drawing.image import Image as XLImage
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

AZUL, LARANJA = "004587", "F7941D"
H = Font(bold=True, color="FFFFFF")
HF = PatternFill("solid", fgColor=AZUL)
SEL = PatternFill("solid", fgColor="FFF2DC")
T = Font(bold=True, size=14, color=AZUL)
thin = Side(style="thin", color="D5DDE8")
B = Border(left=thin, right=thin, top=thin, bottom=thin)
WRAP = Alignment(wrap_text=True, vertical="top")


def header(ws, row, values):
    for j, v in enumerate(values, 1):
        c = ws.cell(row=row, column=j, value=v)
        c.font, c.fill, c.border = H, HF, B
        c.alignment = Alignment(wrap_text=True, vertical="center")


def table(ws, row, rows):
    for r in rows:
        for j, v in enumerate(r, 1):
            c = ws.cell(row=row, column=j, value=v)
            c.border = B
            c.alignment = WRAP
        row += 1
    return row


def widths(ws, ws_widths):
    for j, w in enumerate(ws_widths, 1):
        ws.column_dimensions[get_column_letter(j)].width = w


def title(ws, text, sub=None):
    ws["A1"] = text
    ws["A1"].font = T
    if sub:
        ws["A2"] = sub
        ws["A2"].font = Font(italic=True, color="4A5B70")


wb = Workbook()
ws = wb.active
ws.title = "Equipe"
title(ws, "Atividade 3 — Árvore de decisão para crédito pessoal", "MBA em IA para Negócios · Senac DF")
ws["A4"] = "Integrantes da equipe"
ws["A4"].font = Font(bold=True, color=AZUL)
for i, n in enumerate(EQUIPE, 5):
    ws.cell(row=i, column=1, value=n)
r = 6 + len(EQUIPE)
for k, v in [("Dashboard interativo", DASHBOARD_URL), ("Código-fonte", REPO_URL),
             ("Modelo entregue", f"Árvore podada, max_depth={escolhido}"),
             ("Critério de escolha", "Maior acurácia média na validação cruzada (5 folds) no treino"),
             ("Base", f"credito_pessoal.csv · {inspecao['linhas']} registros")]:
    ws.cell(row=r, column=1, value=k).font = Font(bold=True)
    c = ws.cell(row=r, column=2, value=v)
    if v.startswith("http"):
        c.hyperlink, c.style = v, "Hyperlink"
    r += 1
ws.cell(row=r + 1, column=1, value="Abas: 1 Inspeção · 2 Preparação · 3 Dados preparados · 4 Treino · 5 Métricas · 6 Árvore podada · 7 Regras de negócio").font = Font(italic=True, color="4A5B70")
widths(ws, [28, 70])

ws = wb.create_sheet("1 Inspeção")
title(ws, "1. Inspeção do dataset")
table(ws, 3, [["Linhas", inspecao["linhas"]], ["Colunas", inspecao["colunas"]],
              ["Valores ausentes (total)", inspecao["ausentes_total"]], ["Linhas duplicadas", inspecao["duplicados"]],
              ["Alvo: aprovado = Sim", inspecao["alvo"].get("Sim", 0)], ["Alvo: aprovado = Não", inspecao["alvo"].get("Não", 0)]])
header(ws, 10, ["Variável", "Tipo", "dtype", "Ausentes", "Únicos", "Mínimo", "Máximo", "Média", "Mediana / categorias"])
table(ws, 11, [[v["nome"], v["tipo"], v["dtype"], v["ausentes"], v["unicos"], v.get("min"), v.get("max"), v.get("media"),
                 v.get("mediana") if v["tipo"] == "numérica" else ", ".join(f"{k}: {n}" for k, n in v["categorias"].items())]
                for v in inspecao["variaveis"]])
widths(ws, [24, 12, 10, 10, 9, 11, 11, 11, 34])

ws = wb.create_sheet("2 Preparação")
title(ws, "2. Preparação dos dados")
header(ws, 3, ["Etapa", "O que foi feito"])
table(ws, 4, [
    ["Ausentes", "Nenhum valor ausente na base. Regra prevista: mediana para numéricas e moda para categóricas."],
    ["Nova variável RISCO", "RISCO = valor_solicitado / renda_mensal (quantas rendas mensais o cliente pede). Nenhuma renda igual a zero."],
    ["Codificação", "historico_pagamento → one-hot: historico_pagamento_Bom, _Regular, _Ruim. Alvo aprovado: Sim = 1, Não = 0."],
    ["Separação X / y", "X = " + ", ".join(FEATURES) + ". y = aprovado. A coluna id foi excluída (identificador)."],
    ["Treino / teste", f"80% / 20% estratificado pelo alvo, random_state={SEED}: {len(idx_tr)} treino ({int(ytr.sum())} aprovados) e {len(idx_te)} teste ({int(yte.sum())} aprovados)."],
    ["RISCO na base", f"mín. {fmt_br(df.RISCO.min(), 2)} · mediana {fmt_br(df.RISCO.median(), 2)} · média {fmt_br(df.RISCO.mean(), 2)} · máx. {fmt_br(df.RISCO.max(), 2)}"],
])
widths(ws, [22, 110])

ws = wb.create_sheet("3 Dados preparados")
cols_out = list(raw.columns) + ["RISCO", "aprovado_bin", "hist_Bom", "hist_Regular", "hist_Ruim", "conjunto", f"previsto_d{escolhido}"]
header(ws, 1, cols_out)
test_set = set(idx_te)
for i, rr in raw.iterrows():
    n = i + 2
    vals = list(rr.values) + [f"=H{n}/C{n}", f'=IF(I{n}="Sim",1,0)', f'=IF(G{n}="Bom",1,0)', f'=IF(G{n}="Regular",1,0)',
                              f'=IF(G{n}="Ruim",1,0)', "teste" if i in test_set else "treino",
                              "Sim" if pred[escolhido][i] else "Não"]
    for j, v in enumerate(vals, 1):
        ws.cell(row=n, column=j, value=v.item() if hasattr(v, "item") else v)
    ws.cell(row=n, column=10).number_format = "0.00"
ws.freeze_panes = "B2"
widths(ws, [6, 7, 13, 13, 18, 15, 19, 16, 10, 9, 13, 10, 12, 10, 10, 13])

ws = wb.create_sheet("4 Treino")
title(ws, "3. Treinamento: árvore sem restrição × árvores podadas",
      "Escolha pela validação cruzada (5 folds) só no treino; o teste fica reservado para a avaliação final.")
header(ws, 4, ["Modelo", "max_depth", "Profundidade real", "Folhas", "Acurácia treino", "CV média", "CV desvio", "Acurácia teste", "Escolhido"])
r = table(ws, 5, [[m["rotulo"], m["max_depth"] or "—", m["profundidade"], m["folhas"], m["acuracia_treino"], m["cv_media"],
                   m["cv_desvio"], m["acuracia"], "✔" if k == escolhido else ""] for k, m in models.items()])
for row in ws.iter_rows(min_row=5, max_row=r - 1, min_col=5, max_col=8):
    for c in row:
        c.number_format = "0.0%"
for row in ws.iter_rows(min_row=5, max_row=r - 1):
    if row[8].value == "✔":
        for c in row:
            c.fill = SEL
ws.cell(row=r + 1, column=1, value="Leitura").font = Font(bold=True, color=AZUL)
ws.cell(row=r + 2, column=1, value=(
    f"A árvore sem restrição chega a {models['livre']['profundidade']} níveis e {models['livre']['folhas']} folhas, com 100% de acerto no treino "
    f"e só {fmt_br(models['livre']['acuracia'] * 100)}% no teste: decorou o treino (overfitting). Limitando a profundidade, "
    f"a max_depth={escolhido} teve a melhor validação cruzada ({fmt_br(models[escolhido]['cv_media'] * 100, 1)}%) com apenas {models[escolhido]['folhas']} folhas."))
ws.merge_cells(start_row=r + 2, start_column=1, end_row=r + 4, end_column=9)
ws.cell(row=r + 2, column=1).alignment = WRAP
header(ws, r + 6, ["Profundidade", "Acurácia treino", "CV média", "Acurácia teste"])
r2_ = table(ws, r + 7, [[c["profundidade"], c["treino"], c["cv"], c["teste"]] for c in curva])
for row in ws.iter_rows(min_row=r + 7, max_row=r2_ - 1, min_col=2, max_col=4):
    for c in row:
        c.number_format = "0.0%"
widths(ws, [26, 11, 12, 9, 13, 11, 11, 13, 10])

ws = wb.create_sheet("5 Métricas")
title(ws, "4. Validação no conjunto de teste (100 clientes)", "Classe positiva: aprovado = Sim")
header(ws, 4, ["Modelo", "Acurácia", "Precisão", "Recall", "F1", "VN", "FP", "FN", "VP"])
r = table(ws, 5, [[m["rotulo"], m["acuracia"], m["precisao"], m["recall"], m["f1"], *m["matriz"].values()] for m in models.values()])
for row in ws.iter_rows(min_row=5, max_row=r - 1, min_col=2, max_col=5):
    for c in row:
        c.number_format = "0.0%"
for row in ws.iter_rows(min_row=5, max_row=r - 1):
    if row[0].value == models[escolhido]["rotulo"]:
        for c in row:
            c.fill = SEL
mz = models[escolhido]["matriz"]
ws.cell(row=r + 1, column=1, value=f"Matriz de confusão — {models[escolhido]['rotulo']}").font = Font(bold=True, color=AZUL)
header(ws, r + 2, ["", "Previsto Não", "Previsto Sim"])
table(ws, r + 3, [["Real Não", mz["vn"], mz["fp"]], ["Real Sim", mz["fn"], mz["vp"]]])
ws.cell(row=r + 6, column=1, value="Definições").font = Font(bold=True, color=AZUL)
for i, t in enumerate([
    "Acurácia: % de clientes classificados corretamente.",
    "Precisão: dos clientes que o modelo aprovaria, % que de fato foram aprovados (controla o risco de aprovar quem não devia).",
    "Recall: dos clientes realmente aprovados, % que o modelo identificou (controla a perda de bons clientes).",
    f"FP = {mz['fp']}: aprovaria quem foi recusado (risco de crédito). FN = {mz['fn']}: recusaria quem foi aprovado (perda de receita).",
]):
    ws.cell(row=r + 7 + i, column=1, value=t)
widths(ws, [28, 13, 13, 11, 10, 7, 7, 7, 7])

ws = wb.create_sheet("6 Árvore podada")
title(ws, f"Árvore podada — max_depth={escolhido}", "Cada nó mostra a condição, o nº de clientes e a contagem [Não, Sim]. Esquerda = condição verdadeira.")
img = XLImage(str(ROOT / "assets" / "arvore_podada.png"))
img.width, img.height = int(img.width * 0.55), int(img.height * 0.55)
ws.add_image(img, "A4")
txt_row = 4 + int(img.height / 20) + 2
ws.cell(row=txt_row, column=1, value="Versão em texto").font = Font(bold=True, color=AZUL)
for i, line in enumerate(models[escolhido]["texto"].splitlines(), txt_row + 1):
    ws.cell(row=i, column=1, value=line).font = Font(name="Consolas")
header(ws, i + 2, ["Variável", "Importância"])
table(ws, i + 3, [[LABELS[f], v] for f, v in sorted(models[escolhido]["importancias"].items(), key=lambda kv: -kv[1]) if v > 0])
for row in ws.iter_rows(min_row=i + 3, max_row=i + 12, min_col=2, max_col=2):
    for c in row:
        c.number_format = "0.0%"
widths(ws, [60, 14])

ws = wb.create_sheet("7 Regras de negócio")
title(ws, "5. Os 3 splits mais importantes e as regras de negócio")
header(ws, 3, ["#", "Split (nó da árvore)", "Redução de impureza (Gini)", "Participação", "Clientes no nó"])
top = models[escolhido]["splits"][:3]
r = table(ws, 4, [[i + 1, f"{LABELS[s['feature']]} ≤ {fmt_br(s['threshold'], 2)}", s["reducao_gini"], s["participacao"], s["amostras"]] for i, s in enumerate(top)])
for row in ws.iter_rows(min_row=4, max_row=r - 1, min_col=4, max_col=4):
    for c in row:
        c.number_format = "0.0%"
header(ws, r + 1, ["#", "Regra (condição)", "Decisão", "Em linguagem executiva", "Clientes (treino)", "Acerto treino", "Acerto teste"])
r2_ = table(ws, r + 2, [[i + 1, g["condicao"], g["decisao"], g["texto"], g["clientes_treino"], g["acerto_treino"], g["acerto_teste"]]
                        for i, g in enumerate(regras)])
for row in ws.iter_rows(min_row=r + 2, max_row=r2_ - 1, min_col=6, max_col=7):
    for c in row:
        c.number_format = "0.0%"
for rr in range(r + 2, r2_):
    ws.row_dimensions[rr].height = 75
widths(ws, [4, 34, 22, 70, 12, 11, 11])

(ROOT / "entrega").mkdir(exist_ok=True)
wb.save(ROOT / "entrega" / "Atividade3_Arvore_Decisao.xlsx")

print("escolhido:", escolhido, {k: (m["cv_media"], m["acuracia"]) for k, m in models.items()})
print("top splits:", [(s["feature"], s["threshold"], s["participacao"]) for s in top])
for g in regras:
    print("-", g["condicao"], g["clientes_treino"], g["acerto_treino"], g["clientes_teste"], g["acerto_teste"])
