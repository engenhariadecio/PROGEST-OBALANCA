# Décio — Sistema Integrado da Montagem

Um único aplicativo, um único banco Postgres e um único login para os três sistemas do setor:

| # | Sistema | Rota | O que faz |
|---|---------|------|-----------|
| 01 | **Ponto NFC** | `/ponto` | Batida por crachá NFC ou seleção manual, com turno identificado automaticamente |
| 02 | **Cadenciador de Produção** | `/cadenciador` | Cadência por takt time, avisos de voz, parada de linha e painel de chão de fábrica |
| 03 | **ProGestão** | `/progestao` | Ferramentas (com insumos), EPIs, banco de horas, treinamentos, diário de bordo, checklist, plano de produção, linha de produção, produtos e limpeza |

Tudo é configurado em um lugar só: **`/admin`** (Painel de Administração).

---

## O que mudou em relação aos três projetos originais

Os sistemas eram independentes e guardavam dados em lugares diferentes. Agora compartilham banco, login e turnos.

**Ponto NFC**
- Os 18 crachás deixaram de ser uma constante `COLLABORATOR_MAP` dentro do HTML e viraram cadastro no banco.
- Os registros saíram do `localStorage` do celular e vão para o Postgres — não se perdem ao limpar o navegador.
- A senha de administrador `"1234"` no código-fonte foi substituída pelo login com sessão e perfis.
- Cada batida grava o turno em que ocorreu e alterna entre entrada e saída.

**Cadenciador de Produção**
- Os 69 produtos e seus takt times saíram do array `PRODUTOS_PADRAO` e viraram cadastro editável.
- O turno deixou de ser fixo em `06:00–17:30`: agora vem do cadastro, e o takt pode ser diferente por turno.
- Os intervalos (café, almoço) são cadastráveis, com a frase do aviso de voz.
- Ciclos, observações e paradas de linha são gravados no banco — o relatório sobrevive a um F5.
- A senha `"producao2025"` no código foi substituída pelo login.
- O cálculo dos ciclos foi reescrito, mas produz **exatamente os mesmos horários** do algoritmo original (verificado nos 69 takts reais). A diferença é que passou a funcionar em turnos que viram a meia-noite.

**ProGestão**
- **Correções necessárias:** o `db.js` antigo criava tabelas com colunas que nenhuma rota usava (`colaboradores.matricula` vs `mat`, `ferramentas.codigo` vs `cod`, e assim por diante). O sistema quebrava no primeiro cadastro. O schema foi reescrito a partir das rotas reais.
- `GET /api/ferramentas/checklist` era capturado pela rota `/:id` e virava `WHERE id = 'checklist'`. Rota reordenada.
- As consultas de aniversariantes usavam `HAVING` sem `GROUP BY`, o que o Postgres rejeita. Reescritas com subquery.
- Layout retematizado com a identidade da Décio.

**Estrutura do produto (27/10/2026)**
- Em **Produtos**, cada produto cadastrado tem o botão **🧩 Estrutura** (com o total de itens e selos de ⚠ alertas ativos e NC abertas). Abre `/progestao/produto-estrutura?id=…`, dividida em abas:
  - **Subitens** e **Agregados**: código, descrição, quantidade, unidade de medida, posto de trabalho e fotos.
  - **Ferramentas**: código, descrição, quantidade, posto de trabalho, observação/ajuste e fotos.
  - **Alerta da qualidade**: data, nível (Crítico/Atenção/Informativo), posto, o que observar, como evitar, situação (Ativo/Encerrado) e fotos. Os alertas ativos aparecem numa faixa vermelha no topo da estrutura e no card da célula na Linha de Produção.
  - **Histórico de não conformidade**: data, peça/código, quantidade afetada, posto, responsável, situação (Aberta/Em análise/Encerrada), descrição, causa, ação corretiva e fotos.
- Mesmo formato do cadastro de Produtos: formulário em cima (Salvar/Cancelar, fotos) e a lista cadastrada embaixo, com busca, ✏️ editar, 🗑️ excluir, ↑ ↓ para ordenar, totais e CSV. Imprimir mostra só a lista.
- Código conhecido completa descrição e unidade (de outros produtos, de estruturas já cadastradas e do cadastro de ferramentas). Postos (inclui as células), unidades e responsáveis viram sugestões.
- **Copiar estrutura de outro produto**: acrescenta os itens escolhidos (por aba) de outro produto. Fotos não são copiadas.
- Tabela `prod_estrutura` (uma linha por item, coluna `tipo`); fotos na tabela `fotos` com entidade `estrutura`. Excluir o produto apaga a estrutura e as fotos dela. Rotas em `routes/produtos.js`. O PCP visualiza sem editar.

**Plano de Produção, Linha de Produção, Produtos e Insumos (27/10/2026)**
- O módulo **Produção** passou a se chamar **Plano de Produção** (mesmo endereço `/progestao/producao`, mesmas abas, menos a de Produtos).
- **Produtos** virou módulo próprio em `/progestao/produtos`, com tudo o que a aba tinha (cadastro, códigos, categoria, valor, minutos e hora reportada, fotos, busca) e mais filtro por categoria, KPIs e exportação CSV. Mesma tabela `prod_produtos` e mesmas rotas `/api/prod-produtos`.
- Novo módulo **Linha de Produção** em `/progestao/linha-producao`:
  - *Programação do dia*: escolhe a data (◀ ▶ / Hoje) e, para cada célula ativa, liga **Funcionando/Parada** e informa o **produto rodando** (cód. Décio, com a descrição do cadastro), OP opcional (sugere as OPs do Plano Mensal daquele produto), turno, operadores no dia, meta do dia e observação. Cada célula mostra horas disponíveis, capacidade estimada (horas ÷ hora reportada do produto) e o que já foi apontado nela no dia.
  - Botões *Todas funcionando*, *Nenhuma*, *Copiar do último dia programado* (até 60 dias para trás), *Salvar programação do dia* e *Apagar*. Aviso de alterações não salvas ao trocar de dia.
  - *Histórico*: quadro dia × célula (ou lista) com filtros por período, célula e produto, KPIs e CSV.
  - No **Apontamento Diário** do Plano de Produção, escolher a célula (e a data) já preenche produto, OP e meta que estão programados na Linha para aquele dia — só nos campos vazios.
  - Tabela `linha_producao` (uma linha por célula por dia, `UNIQUE (data, celula_nome)`); rotas em `routes/linha-producao.js`. Renomear a célula (no módulo ou na administração) atualiza a programação.
- **Ferramentas › Insumos** (aba nova): insumo, quantidade e unidade, **data de saída**, **data de entrada**, colaborador, local/célula e observação. Situação calculada: *Pendente de entrada* (saiu e não entrou), *Saída e entrada*, *Só entrada*; botão *⤵ Entrada* registra a entrada de um pendente. Filtros por texto, situação e mês, KPIs, CSV (também em Relatórios). Tabela `ferr_insumos`; rotas `/api/ferramentas/insumos`.
- Perfil **PCP**: além do Plano de Produção, passa a visualizar (só leitura) a Linha de Produção e os Produtos.

**Dashboards de Produção, células com operadores, mostrar senha (08/10/2026)**
- Login: ícone de olho para mostrar/ocultar a senha.
- Produção › Dashboard refeito. Seletor de dashboard + filtros de período (este mês, mês passado, 30/90 dias, ano, mês, intervalo), material, categoria, OP, célula e turno — independentes do filtro de mês do topo.
  - **Meta × Realizado** (base: plano mensal): linha do plano (valores exatos do Plano Mensal: na data de cada plano a linha sobe a meta dele, fechando na meta total) × linha do atendimento (realizado desses planos acumulado pelo dia dos apontamentos, fechando no realizado total do Plano Mensal);  linha do atendimento (realizado acumulado dos apontamentos); meta × realizado por material; % de atendimento por OP; situação dos planos; produção por dia × meta diária.
  - **Horas produzidas × Horas disponíveis** (base: apontamento diário, por célula): horas disponíveis = operadores × horas por operador (padrão 7 h) × dias úteis do período; produzidas = horas reportadas nos apontamentos. Gráfico por célula, por dia, eficiência, participação e tabela-resumo.
- Nova aba **Células** em Produção: nome, categoria, **turno** (1º/2º/3º ou todos), operadores, horas por operador, descrição, ativa/inativa. Escolher a célula no apontamento preenche o turno dela; o filtro de turno do dashboard de horas considera o turno da célula. O select de célula do apontamento vem desse cadastro (as opções fixas foram removidas). Mesma tabela `celulas` da administração (colunas novas `categoria`, `operadores`, `horas_operador`). Rotas `/api/prod-celulas`.
- Chart.js passou a ser servido localmente (`public/js/chart.umd.js`), sem depender de CDN.

**Observações do status do plano (02/10/2026)**
- Em Produção › Plano Mensal e Histórico, ao lado do status de cada plano há um balão 💬 (com a contagem). Abre uma janela com o histórico de observações: quem escreveu, quando e qual era o status na hora.
- Administrador e Operação registram novas observações; o PCP só visualiza (o servidor devolve 403 em qualquer gravação). Excluir: só o administrador ou o autor.
- Tabela `prod_plano_obs`; rotas `GET/POST /api/prod-planos/:id/observacoes` e `DELETE /api/prod-plano-obs/:id`.

**Perfil PCP (02/10/2026)**
- Novo perfil de usuário **PCP** (Administração → Usuários → Perfil): só visualiza ProGestão › Produção. Entra direto em `/progestao/producao`; a tela esconde os formulários, botões de editar/excluir, a aba de apontamento e o menu dos outros módulos.
- A restrição é no servidor (`middleware/auth.js › restringirPcp`): qualquer outra página redireciona para Produção e qualquer API fora de leitura de Produção responde 403, mesmo chamando direto.

**Banco de horas: compensação e filtro global · Produção: editar apontamento (28/09/2026)**
- Banco de Horas tem o tipo **Desconto**: horas descontadas ficam registradas, mas **não entram no saldo** — assim como Justificado (atestado/declaração). Saldo = Crédito − Débito. KPIs "Desconto" e "Saldo (créd − déb)". (Lançamentos antigos gravados como "Compensação" são convertidos para "Desconto" no boot.)
- Filtro no topo da página (período: hoje, esta semana, este mês, mês, semana, intervalo; colaborador; turno; tipo) que vale para os KPIs, a tabela de lançamentos e o saldo. Abre em "este mês".
- Produção → Apontamento Diário: botão ✏️ na lista carrega o apontamento no formulário para edição. `PUT /api/prod-apontamentos-detalhados/:id` recalcula o realizado do plano (tira da OP antiga, soma na nova).

**Advertências (24/09/2026)** — aba nova em Treinamentos
- Registro por colaborador com tipo (Verbal, Escrita, Suspensão com dias), data, motivo, descrição dos fatos, quem aplicou (em branco = usuário logado), testemunhas, se o colaborador assinou ou recusou, e fotos do documento assinado.
- Ao escolher o colaborador, o formulário mostra quantas advertências ele já tem. O histórico numera (1ª, 2ª, 3ª...) e filtra por colaborador, tipo e mês; detalhe em modal; Excel em `/api/export/advertencias`.
- Tabela `tr_advertencias` guarda uma cópia do nome do colaborador para o registro sobreviver à exclusão do cadastro.

**Desligados fora de todas as listas (24/09/2026)**
- Regra única em todos os módulos: cada tela carrega a lista de colaboradores **sem os desligados** (`colabs`) e guarda a completa (`colabsTodos`) só para exibir o nome em registros antigos. Vale para selects de lançamento, checking de EPIs, saldo do banco de horas, sugestões do diário, aba Colaboradores de ferramentas, responsável/filtros de limpeza e vínculo de crachá na administração.
- Ao editar um registro de quem já foi desligado (lançamento, convite, agendamento, crachá), o nome dele continua na lista, marcado "(desligado)", para não perder o vínculo.

**Módulo Limpeza (23/09/2026)** — `/progestao/limpeza`
- **Itens** com local, frequência (a cada N dias/semanas/meses), antecedência do aviso, responsável padrão, descrição e fotos. A próxima limpeza é a última feita + frequência (ou a data de início, se nunca foi feita).
- **Alertas**: itens agrupados em Vencidos / Vencem hoje / A vencer / Em dia, com "Registrar limpeza" (quem, data, hora, obs) e "Agendar" direto no card.
- **Agenda**: por dia, com colaborador e turno. "Gerar agenda" cria os agendamentos de todos os itens pela frequência até uma data (pulando fins de semana, sem duplicar). Dar baixa num agendamento vira registro no histórico; registrar pelo item dá baixa no agendamento aberto mais próximo.
- **Histórico** filtrável por item, colaborador e mês, com Excel (`/api/export/limpeza`).
- Tabelas `lp_itens` e `lp_agenda` (agendado/feito na mesma tabela); rotas em `routes/limpeza.js`.

**Desligamento, EPI descartável, seed (22/09/2026)**
- Colaborador tem o status **Desligado** com data (Administração → Colaboradores → Editar). Some das listas de lançamento (banco de horas, EPIs, ferramentas, treinamentos, diário), mas todo o histórico continua. Na lista da administração ficam ocultos por padrão; há um "Mostrar desligados".
- `seed.js` só cria os colaboradores e crachás padrão no **primeiro boot** (banco sem colaboradores). Antes rodava a cada deploy e recriava, como Ativo, qualquer montador padrão que tivesse sido excluído.
- EPI **descartável** (checkbox no cadastro): quando a validade passa, a entrega vira "Descartado" em vez de "Vencido" e não gera alerta. EPIs já cadastrados com "descart" no nome foram marcados automaticamente uma única vez.

**Banco de horas e EPIs (22/09/2026)**
- Banco de Horas tem o tipo **Justificado** (atestado, declaração): fica registrado com os minutos, aparece nos KPIs, no saldo por colaborador e no histórico, mas não soma nem desconta do saldo. A API só aceita Crédito, Débito ou Justificado.
- EPIs: quando um colaborador recebe uma nova entrega do mesmo EPI, a entrega anterior passa a **Substituído** e sai dos alertas, dos vencidos e dos KPIs. Vale para qualquer entrega anterior, vencida ou não. A regra é calculada na tela a partir das datas, então funciona também para entregas antigas.
- Entregas → Motivo: opção **Esqueceu**.

**Checklist de ferramentas e filtro do banco de horas (11/09/2026)**
- A aba *Checklist* em Ferramentas virou uma conferência com histórico: cada ferramenta recebe OK / Com problema / Não encontrada, com observação, e o botão **Salvar conferência** grava tudo com data, hora, turno e responsável (tabelas `ferr_checklists` e `ferr_checklist_itens`). O que foi marcado fica guardado no aparelho até salvar, então um F5 não perde nada. A versão anterior nunca gravou: a tela e a API usavam formatos diferentes.
- Cada item guarda uma cópia do código, nome e status da ferramenta naquele momento — renomear ou excluir a ferramenta depois não altera o histórico.
- Exportação em *Relatórios → Conferências* (Excel com duas abas: conferências e itens).
- Banco de Horas → Lançamentos: filtros por colaborador, tipo e mês, com o saldo do que está filtrado.

**Fotos nos cadastros (setembro/2026)**
- Todos os cadastros do ProGestão aceitam fotos: ferramentas, EPIs, treinamentos, atividades do checklist e produtos. No Diário de Bordo, tanto ocorrências/pendências quanto resumos do turno.
- As imagens são reduzidas no navegador antes do envio (lado maior 1600 px, JPEG). Uma foto de celular de 5 MB vira ~300 KB; a localização GPS gravada na foto é descartada.
- No celular há o botão **Tirar foto**, que abre a câmera. No computador dá para arrastar ou colar com Ctrl+V.
- As fotos ficam na tabela `fotos`, uma linha por imagem, com miniatura. As listagens só baixam a miniatura; a foto inteira só quando alguém abre o visualizador.
- Fotos antigas (base64 nas colunas `epis.foto`, `ferramentas.foto`, `db_registros.foto/fotos`) são migradas automaticamente no primeiro boot.
- Excluir um cadastro apaga as fotos dele (gatilho no banco).
- Limites: 20 fotos por registro, 5 MB por foto depois de comprimida. Só JPG, PNG, WEBP e GIF — o servidor confere o conteúdo do arquivo, não a extensão.
- Também foi corrigido o cadastro de ferramentas, que não gravava: a tela enviava `codigo`/`categoria`/`localizacao` e a API só aceitava `cod`/`cat`/`loc`. Empréstimos e manutenções tinham o mesmo problema. A API agora aceita e devolve os dois nomes.

---

## Cadenciador central (célula criada no PC, tablet só conecta)

Forma adicional do cadenciador. O **Cadenciador comum** (`/cadenciador`) continua igual.

- **No PC do administrador:** ProGestão › Linha de Produção › aba **🎛️ Cadenciador central**
  (só aparece para o perfil admin). Ali se cria a célula (nome, produto, turno, takt) e se controla tudo:
  trocar produto/turno/takt, pausa laboral (com ou sem tempo para voltar sozinha), retomar,
  digitar um texto para o tablet **falar em voz alta** (uma célula, um tablet ou todas),
  mensagem fixa na tela, ligar/desligar os avisos de ciclo, mover ou liberar tablets.
- **Programação (substitui a antiga aba "Programação do dia"):** cada célula roda uma programação =
  célula + produto + turno + dia + **OP** + **n° de série inicial e final** + operadores + meta.
  - Botão **＋ Programar célula**: "Agora", "Próximo turno", "Amanhã" ou outra data. Se o turno escolhido já
    está em andamento, a célula começa na hora; senão fica em **🗓 Programadas** e **começa sozinha** no início do turno
    (o servidor confere a cada 20 s, mesmo com todas as telas fechadas).
  - **▶ Células ativas** × **🗓 Programadas**: dois botões no topo do painel.
  - Ao começar, a célula já grava a **Linha de Produção** do dia (aba Histórico) — produto, OP, turno, operadores, meta.
  - **✅ Finalizar e enviar ao Plano**: no fim do turno o admin confere o **último n° de série produzido**
    (vem preenchido com o programado; a quantidade é calculada pelas séries) e envia. Isso cria o
    **Apontamento Diário** no Plano de Produção e soma no plano da OP, igual ao digitado à mão.
    Se faltou produzir, oferece programar o restante para o próximo dia útil (série seguinte → última).
  - Dia virou sem finalizar: a produção fica em **"aguardando envio"** no topo do painel, para enviar depois.
  - "Repetir todo dia útil": a mesma programação volta sozinha de segunda a sexta.
  - A OP precisa existir no plano mensal para o envio (mesma regra do Apontamento Diário).
- **Tablets ligados 24 horas (sem depender de login):**
  - Na primeira vez que alguém logado abre "Cadenciador da Célula" no tablet, o aparelho ganha uma
    **credencial própria** (cookie renovado todo dia + cópia guardada na tela). Daí em diante a tela abre e
    consulta o servidor **sem login**: não cai mais quando o login de 12 h vence, quando o servidor reinicia
    ou quando o tablet é desligado e ligado. A credencial só serve para a tela do tablet; "apagar o tablet da
    lista" no PC cancela.
  - O tablet nunca sai da tela por erro: sem internet ou com o servidor fora, mostra os últimos dados,
    avisa "Sem conexão" e volta sozinho. A tela fica guardada no aparelho (`/cadc-sw.js`), então abre mesmo
    se o servidor estiver fora na hora de ligar o tablet.
  - **O tablet não escolhe célula.** A tela dele só mostra "TABLET CONECTADO — aguardando o administrador"
    (com o nome do tablet, que pode ser trocado ali). Quem põe e troca o tablet de célula é o admin, **pelo PC**:
    na lista 📱 Tablets (coluna Célula), ou
    (cartão da célula › "＋ Trazer tablet para cá") e o painel abre sozinho.
  - Ao **programar** uma célula, marque os tablets dela: quando a programação começar (agora, próximo turno,
    amanhã…), eles **vão sozinhos** para a célula.
  - O aviso "toque para ligar o som" virou uma faixa no topo (não tapa mais o painel).
  - **No tablet, uma vez só:** deixar na tomada, tela "sempre ligada", abrir a tela e **tocar uma vez** (o
    navegador só libera a voz depois de um toque em cada vez que a página é aberta). Para ligar e falar
    sem toque nenhum, usar um navegador de quiosque (ex.: Fully Kiosk Browser, com a tela
    `/cadenciador/celula` como página inicial) — a tela já usa a voz dele quando existe.
- **No tablet:** Portal › **Cadenciador da Célula** (`/cadenciador/celula`). Toca na célula e pronto.
  O tablet fica **preso à célula**: recarregar ou voltar ao Portal devolve para o painel. Só sai se o
  admin liberar pelo PC, ou com usuário e senha de administrador no cadeado do próprio tablet.
- **Histórico de ciclos:** botão **📋 Ciclos e motivos** em cada célula. Lista todos os ciclos do dia;
  o admin desmarca "Concluído" e escreve o motivo (salva sozinho), filtra só os não concluídos,
  consulta dias anteriores e exporta CSV. O tablet mostra o mesmo histórico (concluídos, não concluídos e motivo).
  Ao trocar de produto, os ciclos já feitos ficam guardados no histórico do dia.
- A tela do tablet se ajusta a qualquer tamanho (deitado ou em pé); o número grande nunca é cortado.
- **Relógio único:** PC e tablets usam o relógio do servidor (hora da fábrica), não o do aparelho.
  O "próximo ciclo" de cada cartão no PC é o mesmo número que aparece no tablet, virando no mesmo segundo.
- **Trocar tablet pelo PC:** em cada cartão, "⇄ trocar" move o tablet para outra célula ou libera, e
  "＋ Trazer tablet para cá" puxa qualquer tablet (livre ou de outra célula). Todo tablet que abre a tela
  já aparece na lista, mesmo antes de escolher célula.
- Tablet preso não cai mais no login a cada 12 h: a sessão é renovada enquanto ele estiver ligado na célula.
- Ao atualizar `public/js/cadc.js`, troque o `?v=` nas duas páginas que o carregam (o navegador guarda /js por 1 h).
- O tablet consulta o servidor a cada 2 s. Sem internet, segue com os últimos dados e avisa "Sem conexão".
- Depois de recarregar a página, o navegador pode pedir **um toque na tela** para voltar a falar
  (regra do navegador). O admin vê "🔇 falta um toque" na lista de tablets.
- Horário da fábrica no servidor: `America/Sao_Paulo`. Para outro fuso, variável `TZ_FABRICA`.

Arquivos: `routes/cadenciador-central.js`, `public/cadenciador-celula.html`, `public/js/cadc.js`,
tabelas `cadc_*` (inclui `cadc_ciclos`) em `db/schema.js` (criadas sozinhas ao iniciar).

## Estação de pesagem (notebook + balança + coletora)

Um notebook na linha, com a **balança Urano** e a **coletora** (leitor de código de barras) ligadas por USB.
A tela fica em **`/pesagem`** (Portal › *Estação de Pesagem*) e precisa do **Chrome ou Edge**.

**A balança não fica presa a nenhuma célula.** Quem liga a pesagem à célula é o **número de série** bipado:
só os números contam (`JSF0000433645` = `433645`) e ele é procurado na **faixa de séries (inicial e final)** de cada
célula que está rodando. A peça vai para a célula que tem esse número na faixa.

**Processo do operador**

1. Coloca o produto na balança — o peso aparece em tempo real.
2. Com o peso parado, a tela pede: **“BIPE O NÚMERO DE SÉRIE”**.
3. Ao bipar, o sistema acha a célula pela série e confere o peso com o **peso cadastrado no produto dessa célula** (± tolerância):
   - **verde** → “PESO CORRETO — REGISTRADO”: grava célula, OP, produto, série, peso e hora, e conta a peça;
   - **vermelho** → “PESO INCORRETO” (mostra quanto falta ou sobra), **não conta**, e o **tablet dessa célula fala “Peso incorreto”**.
     Depois de corrigir o produto, é só bipar de novo.
4. Retira o produto; a tela volta a pedir o próximo.

Série fora da faixa de todas as células é recusada; série já pesada não conta de novo.

**Onde cadastrar o peso do produto**: Administração › Takt Times › produto (*Peso do produto* e *Tolerância ±*), ou no
cartão da célula em Linha de Produção › Cadenciador central › **⚖️ Peso do produto**. Sem tolerância informada vale 2 % do peso
(mínimo 0,050 kg). Produto sem peso: a estação grava o peso lido sem conferir.

**Contagem x meta x cadência**: a estação lista todas as células rodando com *pesados / meta*, quantas peças a cadência (takt)
previa até agora e o saldo (adiantado / atrasado); o cartão da célula mostra o mesmo. Em **📋 Pesagens** o admin vê, apaga e
exporta (CSV) as pesagens do dia.

**Balança**: leitura pela porta USB com Web Serial (`public/js/balanca.js`), 9600 bps 8N2, pedindo o peso várias vezes por segundo.
Funciona com o cabo Urano / conversor USB-TTL (sinal normal) e com o kit Novus USB-i485 (sinal invertido, decifrado no programa).
Na primeira vez clique em **Conectar balança** e escolha a porta; depois ela religa sozinha.

**Notebook 24 h**: basta um login na primeira vez — a estação ganha uma credencial própria (como os tablets) e continua ligada
depois de reiniciar. Para treinar sem balança: `/pesagem?simular`.

Tabelas: `cadc_estacoes`, `cadc_pesagens`, e as colunas `peso_kg` / `peso_tol_kg` em `cad_produtos`. Rotas em `routes/pesagem.js`.

## Horário por programação, ciclos atrasados, gráfico e painel (v9)

**2 produtos na mesma célula no mesmo turno.** Ao programar a célula há dois campos opcionais: *Começa às* e *Termina às*.
Vazios = turno inteiro (como antes). Preenchidos, a mesma célula pode ter mais de uma programação no mesmo dia e turno, desde
que os horários não se cruzem. Na hora de fim a produção sai da célula sozinha (fica pendente de envio ao Plano, se tem OP) e,
na hora de início, a próxima entra sozinha, com os ciclos contando a partir da hora marcada.

**Ciclo no prazo x atrasado.** Quando um ciclo fecha, o sistema confere se alguma peça daquela célula foi pesada (série bipada,
peso correto) dentro do prazo do takt. Com menos peças que o **fator de ciclo** (ex.: fator 2 e só 1 bipada), o ciclo fica no histórico como **⏰ Atrasado**; com o fator completo, **No prazo**
(com a quantidade). O administrador ainda pode mudar a marcação ou escrever o motivo. Só vale para células com faixa de série e
com a balança em uso — sem balança ninguém é marcado como atrasado.

**Gráfico takt x saída.** No cartão da célula, **📈 Takt x saída**: uma barra para cada produto pesado, com o tempo útil desde o
produto anterior (sem intervalos e sem linha parada) e a linha do takt. Verde = dentro do takt, vermelho = acima.

**Painel em tempo real** em **`/painel`** (Portal › *Painel da Linha*), para TV ou PC, somente leitura, qualquer usuário logado:
por célula mostra próximo ciclo, takt planejado x real, planejado x realizado, saldo, ciclos no prazo/atrasados, pesos incorretos,
tempo parado, o gráfico de saídas e o **OEE** = Disponibilidade × Performance × Qualidade:
disponibilidade = tempo rodando ÷ tempo programado (sem os intervalos); performance = peças pesadas ÷ peças que a cadência já pedia;
qualidade = peças com peso correto ÷ peças pesadas.

**Áudio repetindo ao trocar o takt.** Cada clique nas setinhas do campo de takt mandava uma troca, e o tablet falava um aviso
para cada uma, em fila. Agora o campo espera a pessoa terminar e pede confirmação, o servidor guarda só o último aviso de takt,
e o tablet não empilha avisos automáticos (o novo substitui o anterior; o mesmo texto não é repetido em seguida).

## Balança só nas células escolhidas e gráfico de linha (v10)

- **Balança por célula**: no cartão da célula há o botão **⚖️ Balança: ligada / desligada**. Só as células com a balança ligada
  recebem pesagem, marcam ciclo atrasado e calculam realizado e OEE. As outras continuam só com o cadenciador, sem nenhuma mudança.
  Série de uma célula com a balança desligada é recusada na estação, com aviso.
- **Gráfico takt x saída** agora é de **linha**: eixo X = horário do dia em que cada produto foi pesado; eixo Y = tempo de saída
  (minutos desde o produto anterior, sem intervalos e sem linha parada); linha tracejada = takt. Abre pelo botão
  **📈 Gráfico takt x saída** no cartão da célula e aparece também no Painel.
- Com a linha pausada, nenhum ciclo fecha nem fica atrasado (o relógio dos ciclos para junto).
- Atualizar o sistema **não apaga nada**: as mudanças no banco só acrescentam colunas e tabelas.

## Três modos de contagem por célula (v11)

No cartão da célula, o seletor **Contagem** substitui o botão da balança:

| Modo | O que faz |
|---|---|
| ⏱ **Só takt time** (padrão) | Só o cadenciador. Não conta peça, não marca ciclo atrasado, sem OEE. |
| 🔖 **Só bipar a série** | Conta a peça ao bipar o número de série na estação, com ou sem produto na balança. Não confere peso. |
| ⚖️ **Bipar + pesar** | Precisa do produto parado na balança; confere o peso do produto e conta se estiver certo. |

A estação `/pesagem` atende os dois modos ao mesmo tempo: a série bipada diz de qual célula é a peça e o modo dessa célula
decide se precisa de peso. Ao ligar a contagem no meio do turno, os ciclos que já passaram não são marcados como atrasados.

## Bipagem direto no tablet da célula (v12)

O leitor de código de barras (USB com cabo OTG, ou Bluetooth) pode ficar ligado no **tablet da célula**. Com a célula no modo
**🔖 Só bipar a série**, o operador bipa a etiqueta na própria tela do cadenciador: aparece "SÉRIE REGISTRADA" com a contagem,
ou o motivo de não ter registrado (série repetida, fora da faixa, célula que exige peso). O leitor precisa estar em modo teclado
e mandar **Enter** no fim da leitura. Células no modo *Bipar + pesar* continuam sendo bipadas na estação da balança (`/pesagem`).

## Tudo dentro da célula: bipagem e peso no tablet (v13)

A **estação de pesagem separada foi removida**. Tudo acontece na tela da célula (`/cadenciador/celula`):

- **Contagem** por célula (cartão no Cadenciador central): ⏱ só takt time · 🔖 só bipar a série · ⚖️ bipar + pesar.
- O **leitor de código** fica ligado no tablet (cabo OTG ou Bluetooth) e funciona como teclado. A série bipada diz de qual
  célula é a peça, então **uma coletora atende várias células**: pode-se bipar de qualquer tablet.
- A **balança** fica ligada por USB ao tablet/PC que roda a tela da célula (botão ⚖️ no rodapé para conectar na primeira vez;
  depois religa sozinha). Como a série escolhe a célula, **uma balança atende 2 ou mais células com pesos padrão diferentes**:
  o peso é conferido com o produto da célula dona da série.
- Resultado na tela: "PESO CORRETO — REGISTRADO" / "SÉRIE REGISTRADA" / "PESO INCORRETO" (com quanto falta ou sobra) /
  "NÃO REGISTROU" (série repetida, fora da faixa, célula só takt, ou célula que pesa sem produto na balança).
  Peso incorreto também é falado no tablet da célula dona da série.
- Aba **Peças (NS / peso)** ao lado de **Ciclos**: histórico de número de série e peso da célula.

**Atenção à balança:** a leitura por USB usa o Chrome/Edge no **Windows** (ou ChromeOS). Tablet Android não lê a balança
pelo navegador; nesse caso, a célula que pesa precisa rodar a tela num mini PC/notebook com Windows (os tablets Android
continuam bipando normalmente, inclusive peças de células que pesam, desde que a balança esteja no aparelho onde se bipa).

Treino sem balança: `/cadenciador/celula?simular` mostra um campo de peso simulado.

## Cadastro único de produtos e fator de ciclo (v13)

As abas **Takt Times** e **Produtos** da Administração foram removidas. Tudo fica em **ProGestão › Produtos**: códigos Décio/Intelbras, descrição, categoria,
valor e minutos (ProGestão) **e** takt time padrão, takt por turno, **fator de ciclo (peças por ciclo)**, peso e tolerância, célula
fixa e ativo no cadenciador. O produto do ProGestão e o do cadenciador ficam ligados pelo **código Décio**; produtos antigos do
cadenciador sem código aparecem na lista e ganham o código ao serem editados. Takt vazio = o produto não roda no cadenciador.

**Fator de ciclo**: se a cada ciclo do takt saem 2 peças (ex.: MRD 8U), cadastre 2. O planejado, a meta do turno e a performance
passam a contar em peças (ciclos × fator); o takt por peça (takt ÷ fator) é o que o gráfico e o "takt real" comparam.
API: `GET/PUT/DELETE /api/produtos-cadastro`.

## Tela da célula: meta do dia e cor da situação (v15)

No tablet e no cartão do PC, as caixas **Ciclo / Concluídos / Não concluídos** deram lugar a **Meta do dia**, **Deveria estar no
ciclo** e **Peças feitas**. O fundo da célula mostra a situação: **verde** = em dia (peças feitas ≥ peças que a cadência já pedia),
**amarelo** = atrasado, **vermelho** = linha parada. Em células no modo "só takt time" não há contagem de peças: ficam verdes
enquanto rodam e vermelhas quando paradas.

## Ciclos de setup e fim do OEE (v16)

- Ao programar a célula há o campo **Ciclos de setup (não contam)**: os primeiros N ciclos da programação, enquanto a linha
  enche (um posto depende do outro). Eles aparecem no tablet como "Setup · ciclo 2 de 3", ficam no histórico como 🔧 Setup e
  **não entram** no planejado, na meta nem como atrasados. Peças bipadas durante o setup contam normalmente como realizado.
  Se o takt for trocado no meio do dia, o setup não se repete.
- **OEE removido** por enquanto: a qualidade é inspecionada depois, separadamente. O painel e o cartão mostram
  **Disponibilidade** (tempo rodando ÷ programado) e **Atendimento** (peças feitas ÷ peças que a cadência já pedia).

## Ciclo no prazo pelo fator, parada pelo tablet e gráfico programado x real (v17)

- **Ciclo no prazo** só quando o número de peças bipadas no ciclo é **≥ fator de ciclo**. Fator 2 com 1 peça = ⏰ Atrasado
  ("só 1 de 2 peças no prazo do takt"). Vale ao vivo e no histórico arquivado.
- **Parar / voltar pelo tablet**: botão **⏸ PARAR CÉLULA** no rodapé do tablet abre a lista de motivos (falta de material,
  peça, operador, manutenção, qualidade, troca de produto, reunião, outro); a célula fica vermelha, o tempo parado não conta
  como atraso e o admin vê o motivo. O mesmo botão vira **▶ VOLTAR A RODAR**.
- **Gráfico** (cartão da célula e painel) agora é **saída programada x saída real**: eixo X = 1ª, 2ª, 3ª… peça do dia;
  eixo Y = horário. Linha amarela tracejada = hora em que cada peça deveria sair (takt, fator de ciclo e setup); linha azul =
  hora em que saiu (bipagem). Ponto vermelho = saiu depois da hora.

## Peças atrasadas x por parada, "deveria estar na peça" e gráfico programado x real (v19)

- Tablet e cartão: **Deveria estar na peça** (peças que a cadência já pedia = ciclos de produção × fator, sem o setup) no
  lugar do ciclo. Na caixa **Peças feitas** aparecem **atrasadas** (peças que deveriam ter saído e não saíram) e
  **por parada** (peças perdidas pelo tempo de linha parada = tempo parado ÷ takt por peça), separadas.
- **Gráfico de produção** (cartão da célula e painel): eixo X = horário, eixo Y = peças acumuladas. Linha amarela tracejada =
  programado (degrau a cada ciclo, parando em intervalos e paradas); linha azul = real (degrau a cada bipagem); faixas
  vermelhas = linha parada (motivo no tooltip), cinza = intervalos, amarela = setup; linha branca = agora, com o atraso em peças
  e em minutos. Distância vertical = atraso em peças; horizontal = atraso em tempo.

## Subir no GitHub

```bash
cd decio-sistema-integrado
git init
git add .
git commit -m "Sistema Integrado da Montagem"
git branch -M main
git remote add origin https://github.com/SEU-USUARIO/decio-sistema-integrado.git
git push -u origin main
```

O `.gitignore` já exclui `node_modules/` e `.env`. **Nunca faça commit do `.env`.**

---

## Publicar no Railway

**1. Criar o projeto**

No [railway.app](https://railway.app): *New Project* → *Deploy from GitHub repo* → escolha o repositório.

**2. Adicionar o Postgres**

No mesmo projeto: *New* → *Database* → *Add PostgreSQL*.

**3. Configurar as variáveis**

No serviço do app, aba *Variables*:

| Variável | Valor |
|---|---|
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` ← referência ao banco, digite exatamente assim |
| `NODE_ENV` | `production` |
| `SESSION_SECRET` | uma string longa e aleatória (veja abaixo) |
| `ADMIN_USER` | `admin` |
| `ADMIN_PASS` | a senha inicial do administrador |
| `ADMIN_NOME` | `Administrador` |
| `TZ` | `America/Sao_Paulo` |
| `SEED_ON_BOOT` | `true` |

Para gerar o `SESSION_SECRET`:
```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

`PORT` é injetada pelo Railway — não crie essa variável.

**4. Publicar**

O Railway detecta o `package.json` e roda `npm start`. No primeiro boot o app:
1. cria todas as tabelas (`db/schema.js`);
2. aplica migrações defensivas, se o banco já existia;
3. popula turnos, células, os 18 crachás, os 69 produtos e o usuário administrador (`db/seed.js`).

Depois vá em *Settings* → *Networking* → *Generate Domain*.

**5. Primeiro acesso**

Entre com `ADMIN_USER` / `ADMIN_PASS` e **troque a senha imediatamente** em *Administração → Usuários → Trocar senha*.

---

## Rodar na sua máquina

```bash
npm install
cp .env.example .env      # edite o DATABASE_URL
npm run dev
```

Acesse `http://localhost:3000`.

Para recriar tabelas e dados iniciais sem subir o servidor:
```bash
npm run db:seed
```

---

## Turnos: o eixo que liga os três sistemas

Um turno tem código, nome, hora de início, hora de fim, tolerância e uma lista de intervalos.

- **Ponto NFC** — descobre o turno pelo horário da batida. A *tolerância* é a margem, em minutos, para uma batida um pouco antes do início ainda contar naquele turno. Batida fora de qualquer turno ativo é registrada e sinalizada, não bloqueada.
- **Cadenciador** — calcula os ciclos entre o início e o fim do turno, pulando os intervalos. Se um turno rodar com equipe reduzida, cadastre um takt específico para ele em *Administração → Takt Times → Escopo: somente Turno X*.
- **ProGestão** — usa o turno do colaborador e nos apontamentos de produção.

Turnos que viram a meia-noite (ex.: `22:00 → 06:00`) precisam da opção **"Este turno vira a meia-noite"** marcada.

O seed cria o Turno 1 (`06:00–17:30`, com os três intervalos originais) ativo, e os Turnos 2 e 3 desativados como ponto de partida.

---

## Leitura NFC

A Web NFC API funciona no **Chrome para Android**, em conexão **HTTPS** (o domínio do Railway já é HTTPS). Em desktop e iOS o leitor não está disponível — a tela cai automaticamente para a batida manual, que pode ser desligada em *Administração → Parâmetros*.

O UID cadastrado precisa ser exatamente o que o aparelho lê. Se um crachá novo não for reconhecido, a tela mostra o UID lido na mensagem de erro: copie e cadastre em *Administração → Crachás NFC*.

---

## Estrutura

```
├── server.js                 Express: sessão, rotas, boot
├── db/
│   ├── index.js              pool do Postgres
│   ├── schema.js             schema completo + migrações idempotentes
│   └── seed.js               turnos, crachás, produtos, admin
├── lib/turnos.js             cálculo de ciclos e detecção de turno
├── lib/fotos.js              entidades que aceitam fotos, validação, migração
├── middleware/auth.js        requireAuth / requireAdmin
├── routes/                   16 arquivos de API (inclui limpeza.js e fotos.js)
└── public/
    ├── css/decio.css         design system da marca
    ├── js/core.js            API, avisos, cabeçalho, voz
    ├── js/fotos.js           upload com compressão, galeria e visualizador
    ├── login.html  index.html  admin.html
    ├── ponto.html  cadenciador.html
    └── progestao/            dashboard + 10 módulos
```

---

## Perfis de acesso

- **Administrador** — configura turnos, células, colaboradores, crachás, takt times, produtos, usuários e parâmetros.
- **Operação** — usa os três sistemas, cadastra colaboradores e lança dados, mas não altera a estrutura.

---

## Backup

O Railway faz snapshots do Postgres. Para um dump manual:

```bash
pg_dump "$DATABASE_URL" > backup_$(date +%F).sql
```

As fotos estão dentro do banco (tabela `fotos`), então o dump já as inclui.

Cada módulo também exporta Excel: `/api/export/ponto`, `/api/export/crachas`, `/api/export/takt`, `/api/export/ciclos`, `/api/export/paradas`, `/api/export/colaboradores`, `/api/export/ferramentas`, `/api/export/epis`, e assim por diante.
