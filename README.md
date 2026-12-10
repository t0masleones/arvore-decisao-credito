# Árvore de Decisão · Crédito Pessoal

Dashboard interativo da **Atividade 3** do MBA em IA para Negócios (Senac DF): uma árvore de decisão que prevê a aprovação de crédito pessoal, do dataset às regras de negócio.

**Acesse:** https://t0masleones.github.io/arvore-decisao-credito/

**Equipe:** Celizara Miguel da Silveira · Elton Cavalcanti da Silva Barros · Luciana Ferreira Magalhães · Sérgio Barreto Gomes · Tomás Antonio Albuquerque Souza Leones

## Roteiro atendido

| Etapa | Onde está |
|---|---|
| **Inspecionar**: dimensões, tipos e ausentes | 500 linhas × 9 colunas, 0 ausentes, 0 duplicados; tabela de variáveis e gráficos exploratórios |
| **Preparar**: ausentes, codificação, X/y, treino/teste e a variável **RISCO** | `RISCO = valor_solicitado / renda_mensal`; one-hot em `historico_pagamento`; `id` fora de X; 80/20 estratificado (`random_state=42`) |
| **Treinar**: sem restrição, depois `max_depth` de 3 a 5 | Seletor de modelo no topo; diagrama de cada árvore; curva de profundidade × acurácia |
| **Validar**: matriz de confusão, acurácia, precisão e recall | Tabela de métricas dos 4 modelos e matriz de confusão do modelo selecionado |
| **Traduzir**: 3 splits mais importantes em regras de negócio | Ranking dos splits por redução de Gini e 3 regras em linguagem executiva |
| **Entrega**: árvore podada, tabela de métricas e 3 regras | Dashboard + planilha [`entrega/Atividade3_Arvore_Decisao.xlsx`](entrega/Atividade3_Arvore_Decisao.xlsx) |

### Escolha do modelo

A profundidade foi escolhida pela **maior acurácia média na validação cruzada (5 folds) usando só o treino**: `max_depth=3` (89,8%). O conjunto de teste ficou reservado para a avaliação final e não influenciou a escolha. A `max_depth=5` acerta 1 cliente a mais em 100 no teste, mas tem 15 folhas em vez de 7 e validação cruzada menor (88,3%).

| Modelo | Folhas | CV (5 folds) | Acurácia teste | Precisão | Recall |
|---|---|---|---|---|---|
| Sem restrição | 52 | 85,5% | 76,0% | 73,3% | 73,3% |
| **max_depth=3** | **7** | **89,8%** | **78,0%** | **73,5%** | **80,0%** |
| max_depth=4 | 11 | 89,5% | 76,0% | 71,4% | 77,8% |
| max_depth=5 | 15 | 88,3% | 79,0% | 76,1% | 77,8% |

### As 3 regras

1. **Score até 548 → não aprovar.** 92% desse grupo não foi aprovado.
2. **Score acima de 548 e pedido de até ~10 rendas mensais (RISCO ≤ 9,97) → aprovar.** 91% foi aprovado.
3. **Score acima de 548, mas pedido acima de ~10 rendas → não aprovar o valor pedido**, e oferecer um valor menor. 88% foi recusado.

## Extras

- Simulador: informe um cliente e veja a decisão e o caminho destacado na árvore.
- Base completa com a previsão de cada modelo, com filtro de acertos e erros.
- Tema claro/escuro, layout responsivo e link com o modelo selecionado (`?modelo=5`).

## Reproduzir

```bash
pip install -r analysis/requirements.txt
python analysis/modelo.py   # gera data/modelo.json, assets/arvore_podada.png e a planilha
python -m http.server       # abra http://localhost:8000
```

O site é estático (HTML, CSS e JavaScript com Chart.js); toda a modelagem é feita em Python com scikit-learn.
