/* ═══════════════════════════════════════════════════════════════════════
   BIPAGEM E PESAGEM DENTRO DA CÉLULA (tablet) — API /api/pesagem
   Um notebook na linha, com a balança e a coletora (leitor de código de
   barras) ligadas por USB. A tela /pesagem lê o peso em tempo real,
   confere com o peso cadastrado no produto da célula e, com o peso certo,
   pede para bipar o número de série. Cada pesagem fica gravada com
   célula, programação (OP), produto, série e peso.

   A balança NÃO pertence a nenhuma célula. Quem liga a pesagem à célula é o
   número de série bipado: só os números contam (JSF0000433645 = 433645) e
   ele é procurado na faixa inicial-final de cada célula que está rodando.
   A contagem de peças pesadas é comparada com a meta e com a cadência (takt)
   da célula. Peso incorreto vira aviso de voz nos tablets dessa célula.
   ═══════════════════════════════════════════════════════════════════════ */

const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { pool } = require('../db');
const { requireAdmin } = require('../middleware/auth');
const central = require('./cadenciador-central');

const texto = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);
const num = v => { const x = parseFloat(String(v == null ? '' : v).replace(',', '.')); return Number.isFinite(x) ? x : null; };
const arred = x => Math.round(x * 1000) / 1000;
const avisoEm = new Map();        // último aviso de voz "peso incorreto" por célula

/* ─────────────── regras de peso e de número de série ─────────────── */

/** Faixa de peso aceita para o produto: { padrao, tol, min, max } ou null se o produto não tem peso cadastrado. */
function faixaDoProduto(prod) {
  const padrao = prod && prod.peso_kg > 0 ? Number(prod.peso_kg) : null;
  if (!padrao) return null;
  // sem tolerância cadastrada: 2 % do peso, no mínimo 50 g
  const tol = prod.peso_tol_kg != null && prod.peso_tol_kg >= 0 ? Number(prod.peso_tol_kg) : Math.max(0.05, arred(padrao * 0.02));
  return { padrao, tol, min: arred(padrao - tol), max: arred(padrao + tol) };
}
const limparSerie = v => String(v == null ? '' : v).trim().toUpperCase().replace(/\s+/g, '');

/** Só os números da série contam: "JSF0000433645" → 433645. null se não houver número. */
function numeroDaSerie(serie) {
  const d = String(serie == null ? '' : serie).replace(/\D/g, '');
  if (!d) return null;
  const n = Number(d.slice(-15));
  return Number.isSafeInteger(n) ? n : null;
}

/**
 * A balança não pertence a nenhuma célula: quem diz de qual célula é a peça é o número de série.
 * Procura a programação cuja faixa (série inicial → final) contém o número bipado.
 * Vale primeiro a que está rodando; depois a que já encerrou e ainda não foi enviada ao Plano.
 * Devolve { ordem } | { programada } (ainda não começou) | {} (nenhuma célula tem essa série).
 */
async function ordemDaSerie(n) {
  const r = await pool.query(
    `SELECT o.id, o.celula_id, o.celula_nome, o.status, o.produto_id, o.num_op, o.cod_decio, o.turno_id,
            o.serie_inicial, o.serie_final, o.meta::float AS meta, to_char(o.data,'YYYY-MM-DD') AS dia,
            COALESCE(p.nome, o.produto_nome) AS produto_nome, p.cod_decio AS p_cod,
            p.peso_kg::float AS peso_kg, p.peso_tol_kg::float AS peso_tol_kg,
            (c.id IS NOT NULL) AS rodando, COALESCE(cc.usa_balanca, FALSE) AS usa_balanca, cc.modo_contagem AS modo
       FROM cadc_ordens o
       LEFT JOIN cad_produtos p ON p.id = o.produto_id
       LEFT JOIN cadc_celulas c ON c.ordem_id = o.id
       LEFT JOIN cadc_celulas cc ON cc.id = COALESCE(c.id, o.celula_id)
      WHERE COALESCE(o.serie_inicial,'') <> ''
        AND (o.status IN ('ativa','programada') OR (o.status = 'encerrada' AND o.data >= CURRENT_DATE - 7)
             OR (o.status = 'concluida' AND o.data >= CURRENT_DATE - 2))     -- peça que chegou na balança logo depois da troca de produto
      ORDER BY COALESCE(cc.usa_balanca, FALSE) DESC, (c.id IS NOT NULL) DESC, (o.status = 'ativa') DESC, (o.status = 'encerrada') DESC, o.data DESC, o.id DESC`);
  let programada = null, semBalanca = null;
  for (const o of r.rows) {
    const a = numeroDaSerie(o.serie_inicial), b = numeroDaSerie(o.serie_final);
    if (a == null) continue;
    const ini = b == null ? a : Math.min(a, b), fim = b == null ? a : Math.max(a, b);
    if (n < ini || n > fim) continue;
    if (o.status === 'programada') { programada = programada || o; continue; }
    if (!o.usa_balanca) { semBalanca = semBalanca || o; continue; }      // célula não marcada para usar a balança
    return { ordem: o };
  }
  return programada ? { programada } : semBalanca ? { semBalanca } : {};
}

async function contagem(ordemId) {
  if (!ordemId) return { ok: 0, nok: 0 };
  const r = await pool.query(
    `SELECT COUNT(*) FILTER (WHERE ok IS NOT FALSE)::int AS ok, COUNT(*) FILTER (WHERE ok = FALSE)::int AS nok
       FROM cadc_pesagens WHERE ordem_id=$1`, [ordemId]);
  return r.rows[0];
}
/** Últimas pesagens feitas nesta estação (de qualquer célula). */
async function ultimas(estacaoId, n = 12) {
  if (!estacaoId) return [];
  return (await pool.query(
    `SELECT id, serie, peso_kg::float AS peso_kg, ok, celula_nome, produto_nome,
            to_char(criado_em AT TIME ZONE '${central.FUSO}', 'HH24:MI:SS') AS hora
       FROM cadc_pesagens WHERE estacao_id=$1 AND criado_em > NOW() - INTERVAL '18 hours'
      ORDER BY id DESC LIMIT $2`, [estacaoId, n])).rows.map(x => ({ ...x, id: Number(x.id) }));
}

const falha = (res, e, onde) => {
  if (!e.status) console.error('pesagem ' + onde, e);
  res.status(e.status || 500).json({ error: e.message });
};

async function gravar(est, o, req, { serie, n, peso, ok, f }) {
  const r = await pool.query(
    `INSERT INTO cadc_pesagens (celula_id, celula_nome, ordem_id, produto_id, produto_nome, cod_decio, num_op, serie, serie_num,
                                peso_kg, peso_padrao, tolerancia, ok, data, turno_id, estacao_id, estacao_nome, usuario)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
     RETURNING id, to_char(criado_em AT TIME ZONE '${central.FUSO}', 'HH24:MI:SS') AS hora`,
    [o.celula_id, o.celula_nome, o.id, o.produto_id, o.produto_nome, o.cod_decio || o.p_cod || null, o.num_op || null, serie, n,
     peso == null ? null : arred(peso), f ? f.padrao : null, f ? f.tol : null, ok, o.dia, o.turno_id, est.id, est.nome,
     (req.session && (req.session.nome || req.session.username)) || est.usuario || null]);
  return r.rows[0];
}

/*
 * POST /registrar  body: { device_id, serie, peso_kg }
 * O número de série diz de qual célula é a peça. O peso é conferido com o produto dessa célula:
 *   certo  → grava e conta para a célula;
 *   errado → grava como "peso incorreto" (não conta) e o tablet da célula fala "Peso incorreto".
 */
/**
 * Registra uma leitura de número de série (com ou sem peso). Serve para a estação de pesagem e para
 * o tablet da célula (bipagem direto no tablet). est = { id, nome, usuario } de quem leu.
 * Devolve [status HTTP, corpo da resposta].
 */
async function registrarLeitura(est, req, serieLida, pesoLido) {
  const resp = (st, corpo) => [st, corpo];
  // peso vazio = bipou sem nada (parado) na balança: só vale para célula no modo "só bipar"
  let peso = pesoLido == null || pesoLido === '' ? null : num(pesoLido);
  if (peso != null && (peso <= 0 || peso > 99999)) peso = null;
  const serie = limparSerie(serieLida);
  if (!/^[A-Z0-9][A-Z0-9\-_/.]{2,39}$/.test(serie)) return resp(400, { error: 'Código lido não parece um número de série. Bipe de novo.', serie_invalida: true });
  const n = numeroDaSerie(serie);
  if (n == null) return resp(400, { error: `O código ${serie} não tem número. Bipe a etiqueta de série.`, serie_invalida: true });

  const achado = await ordemDaSerie(n);
  if (!achado.ordem) {
    const p = achado.programada;
    if (!p && achado.semBalanca) return resp(404, { sem_celula: true, numero: n,
      error: `Série ${n} é da ${achado.semBalanca.celula_nome}, que está no modo “só takt time” (não conta peça). O administrador muda o modo no cartão da célula.` });
    return resp(404, { sem_celula: true, numero: n, error: p
      ? `Série ${n} é da ${p.celula_nome}, programada para ${p.dia.slice(8, 10)}/${p.dia.slice(5, 7)} — ela ainda não começou a rodar.`
      : `Série ${n} não está na faixa de nenhuma célula. Avise o líder.` });
  }
  const o = achado.ordem;
  const soBipe = o.modo === 'bipar';               // célula que só bipa: não confere (nem guarda) peso
  if (soBipe) peso = null;
  const f = soBipe ? null : faixaDoProduto(o);
  const info = { celula: o.celula_nome, celula_id: o.celula_id, produto: o.produto_nome, num_op: o.num_op, serie, numero: n,
                 peso_kg: peso == null ? null : arred(peso), faixa: f, so_bipe: soBipe };

  // já contada? (mesmo número na mesma programação, ou a mesma etiqueta em qualquer lugar)
  const ja = (await pool.query(
    `SELECT celula_nome, to_char(criado_em AT TIME ZONE '${central.FUSO}', 'DD/MM HH24:MI') AS quando
       FROM cadc_pesagens WHERE ok IS NOT FALSE AND ((ordem_id=$1 AND serie_num=$2) OR serie=$3) LIMIT 1`, [o.id, n, serie])).rows[0];
  if (ja) return resp(409, { ...info, duplicada: true, error: `Série ${n} já foi registrada (${ja.quando}, ${ja.celula_nome}). Não contou de novo.` });
  if (!soBipe && peso == null) return resp(400, { ...info, falta_peso: true,
    error: `A ${o.celula_nome} confere o peso: coloque o produto na balança, espere o peso parar e bipe de novo.` });

  if (f && (peso < f.min - 1e-9 || peso > f.max + 1e-9)) {
    const linha = await gravar(est, o, req, { serie, n, peso, ok: false, f });
    let falou = false;
    if (o.celula_id && Date.now() - (avisoEm.get(o.celula_id) || 0) > 4000) {     // não fala um aviso em cima do outro
      avisoEm.set(o.celula_id, Date.now());
      await central.comando(o.celula_id, { texto: 'Peso incorreto', origem: 'balanca', por: est.nome });
      falou = true;
    }
    return resp(422, { ...info, incorreto: true, falou, hora: linha.hora, diferenca: arred(peso - f.padrao),
      error: 'Peso incorreto', contagem: await contagem(o.id), ultimas: await ultimas(est.id) });
  }

  let linha;
  try { linha = await gravar(est, o, req, { serie, n, peso, ok: f ? true : null, f }); }
  catch (e) {
    if (e.code !== '23505') throw e;
    return resp(409, { ...info, duplicada: true, error: `Série ${n} já foi registrada. Não contou de novo.` });
  }
  return resp(200, { success: true, ...info, id: Number(linha.id), hora: linha.hora, conferido: !!f && !soBipe,
             contagem: await contagem(o.id), ultimas: await ultimas(est.id) });
}

/*
 * POST /tablet-bipar  body: { device_id, serie }
 * Bipagem direto no tablet da célula (leitor USB ou Bluetooth ligado no tablet). Sem peso: só conta
 * para células no modo "só bipar". A série continua dizendo de qual célula é a peça.
 */
router.post('/tablet-bipar', central.tabletOuSessao, async (req, res) => {
  try {
    const b = req.body || {};
    const logado = !!(req.session && req.session.userId);
    if (!logado && !(req.tabletCred && req.tabletCred.device_id === b.device_id)) return res.status(401).json({ error: 'Tablet sem autorização' });
    const tb = (await pool.query('SELECT id, nome, usuario FROM cadc_tablets WHERE device_id=$1', [String(b.device_id || '')])).rows[0];
    if (!tb) return res.status(404).json({ error: 'Tablet ainda não registrado' });
    const [st, corpo] = await registrarLeitura({ id: null, nome: /tablet/i.test(tb.nome || '') ? tb.nome : 'Tablet ' + (tb.nome || tb.id), usuario: tb.usuario }, req, b.serie, b.peso_kg);
    if (corpo && corpo.falta_peso) {
      const sit = String(b.balanca || 'sem');
      corpo.error = sit === 'instavel' ? `A ${corpo.celula} confere o peso: espere o peso parar na balança e bipe de novo.`
        : sit === 'vazia' ? `A ${corpo.celula} confere o peso: coloque o produto na balança, espere parar e bipe de novo.`
        : `A ${corpo.celula} confere o peso e este tablet está sem balança. Bipe no tablet que tem a balança ligada, ou conecte a balança aqui (botão ⚖️).`;
    }
    delete corpo.ultimas;
    res.status(st).json(corpo);
  } catch (e) { falha(res, e, 'tablet bipar'); }
});

/* ═════════════════════ ADMINISTRADOR ═════════════════════ */

/* GET /admin/lista?celula_id=&ordem_id=&dia=&de=&ate=&serie= — pesagens gravadas */
router.get('/admin/lista', requireAdmin, async (req, res) => {
  try {
    const q = req.query, cond = [], p = [];
    const DATA = /^\d{4}-\d{2}-\d{2}$/;
    if (q.ordem_id) { p.push(Number(q.ordem_id)); cond.push(`g.ordem_id=$${p.length}`); }
    if (q.celula_id) { p.push(Number(q.celula_id)); cond.push(`g.celula_id=$${p.length}`); }
    if (DATA.test(q.dia || '')) { p.push(q.dia); cond.push(`g.data=$${p.length}`); }
    if (DATA.test(q.de || '')) { p.push(q.de); cond.push(`g.data>=$${p.length}`); }
    if (DATA.test(q.ate || '')) { p.push(q.ate); cond.push(`g.data<=$${p.length}`); }
    if (q.serie) { p.push('%' + limparSerie(q.serie) + '%'); cond.push(`g.serie LIKE $${p.length}`); }
    const r = await pool.query(
      `SELECT g.id, g.celula_id, g.celula_nome, g.ordem_id, g.produto_nome, g.cod_decio, g.num_op, g.serie,
              g.peso_kg::float AS peso_kg, g.peso_padrao::float AS peso_padrao, g.tolerancia::float AS tolerancia,
              g.ok, g.fora_faixa, to_char(g.data,'YYYY-MM-DD') AS dia, g.estacao_nome, g.usuario,
              to_char(g.criado_em AT TIME ZONE '${central.FUSO}', 'HH24:MI:SS') AS hora
         FROM cadc_pesagens g ${cond.length ? 'WHERE ' + cond.join(' AND ') : ''}
        ORDER BY g.id DESC LIMIT 1000`, p);
    res.json(r.rows.map(x => ({ ...x, id: Number(x.id) })));
  } catch (e) { falha(res, e, 'lista'); }
});

/* DELETE /admin/pesagens/:id — apaga uma pesagem lançada errada (a série pode ser pesada de novo) */
router.delete('/admin/pesagens/:id', requireAdmin, async (req, res) => {
  try {
    const r = await pool.query('DELETE FROM cadc_pesagens WHERE id=$1', [req.params.id]);
    if (!r.rowCount) return res.status(404).json({ error: 'Pesagem não encontrada' });
    res.json({ success: true });
  } catch (e) { falha(res, e, 'apagar'); }
});

/* PUT /admin/produtos/:id/peso  body: { peso_kg, peso_tol_kg } — peso padrão do produto (vazio = não confere peso) */
router.put('/admin/produtos/:id/peso', requireAdmin, async (req, res) => {
  try {
    const peso = num(req.body && req.body.peso_kg), tol = num(req.body && req.body.peso_tol_kg);
    if (peso != null && (peso < 0 || peso > 99999)) return res.status(400).json({ error: 'Peso inválido' });
    if (tol != null && (tol < 0 || tol > 99999)) return res.status(400).json({ error: 'Tolerância inválida' });
    const r = await pool.query(
      `UPDATE cad_produtos SET peso_kg=$2, peso_tol_kg=$3, updated_at=NOW() WHERE id=$1
       RETURNING id, nome, peso_kg::float AS peso_kg, peso_tol_kg::float AS peso_tol_kg`,
      [req.params.id, peso > 0 ? arred(peso) : null, peso > 0 && tol != null ? arred(tol) : null]);
    if (!r.rowCount) return res.status(404).json({ error: 'Produto não encontrado' });
    res.json({ ...r.rows[0], faixa: faixaDoProduto(r.rows[0]) });
  } catch (e) { falha(res, e, 'peso produto'); }
});

module.exports = router;
