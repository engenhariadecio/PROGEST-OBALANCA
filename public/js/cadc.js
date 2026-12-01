/* ═══════════════════════════════════════════════════════
   Cadenciador central — contas de tempo compartilhadas
   pelo painel do admin e pela tela do tablet.
   ═══════════════════════════════════════════════════════ */

const Cadc = {
  seg(hms) {
    const p = String(hms || '0').split(':').map(Number);
    return (p[0] || 0) * 3600 + (p[1] || 0) * 60 + (p[2] || 0);
  },
  hms(seg) {
    const t = Math.max(0, Math.round(seg));
    return [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60].map(n => String(n).padStart(2, '0')).join(':');
  },
  /** mm:ss quando cabe, hh:mm:ss quando passa de uma hora */
  curto(seg) {
    const t = Math.max(0, Math.round(seg));
    if (t >= 3600) return Cadc.hms(t);
    return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
  },
  off(hms, turno) {
    let o = Cadc.seg(hms) - Cadc.seg(turno.hora_inicio);
    if (o < 0) o += 86400;
    return o;
  },
  dur(turno) {
    const i = Cadc.seg(turno.hora_inicio), f = Cadc.seg(turno.hora_fim);
    return f > i ? f - i : (86400 - i) + f;
  },

  /**
   * Relógio oficial = o do servidor (hora da fábrica), não o do aparelho.
   * PC e tablets ficam no mesmo segundo mesmo que o relógio de um deles esteja errado.
   * `r` é a resposta do servidor ({ hora, hora_seg }); t0/t1 = performance.now() antes/depois da consulta.
   */
  _base: null,
  acertar(r, t0, t1) {
    if (!r) return;
    const agora = performance.now();
    if (t1 == null) t1 = agora;
    if (t0 == null) t0 = t1;
    const ida = Math.max(0, t1 - t0);
    let seg = typeof r.hora_seg === 'number' ? r.hora_seg : (r.hora ? Cadc.seg(r.hora) + 0.5 : null);
    if (seg == null) return;
    seg += ida / 2000;                       // metade do tempo de ida e volta
    const b = Cadc._base;
    if (b) {
      let dif = seg - (b.seg + (t1 - b.em) / 1000);
      if (dif > 43200) dif -= 86400;
      if (dif < -43200) dif += 86400;
      const velho = t1 - b.em > 120000;
      // Mantém a referência atual enquanto ela estiver boa (evita o relógio "tremer")
      if (Math.abs(dif) < 0.35 && !(velho && ida <= b.ida)) return;
      if (Math.abs(dif) < 1.5 && ida > b.ida + 150 && !velho) return;
    }
    Cadc._base = { seg, em: t1, ida };
  },
  sincronizado() { return !!Cadc._base; },
  /** Segundos do dia, com fração. Sem contato com o servidor ainda, usa o relógio do aparelho. */
  agoraFrac() {
    const b = Cadc._base;
    if (b) return (((b.seg + (performance.now() - b.em) / 1000) % 86400) + 86400) % 86400;
    const d = new Date();
    return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds() + d.getMilliseconds() / 1000;
  },
  agoraSeg() { return Math.floor(Cadc.agoraFrac()); },
  agora() { return Cadc.hms(Cadc.agoraSeg()); },
  /**
   * Chama fn() exatamente na virada de cada segundo do relógio oficial —
   * assim todas as telas trocam o número ao mesmo tempo.
   */
  aCadaSegundo(fn) {
    let parar = false;
    const passo = () => {
      if (parar) return;
      try { fn(); } catch (e) { console.error(e); }
      const f = Cadc.agoraFrac();
      setTimeout(passo, Math.max(40, (1 - (f - Math.floor(f))) * 1000 + 12));
    };
    passo();
    return () => { parar = true; };
  },

  /**
   * Pausa em andamento: { decorrido, restante (null se sem hora para voltar), total }.
   * Calculada pelo relógio oficial, então PC e tablets mostram o mesmo número.
   */
  pausa(cel) {
    if (!cel || !cel.pausada) return null;
    const agora = Cadc.agoraSeg();      // segundo cheio: todas as telas fazem a mesma conta
    const volta = v => { let d = v % 86400; if (d < 0) d += 86400; return d; };
    let decorrido = cel.pausa_decorrido_seg || 0;
    if (cel.pausa_inicio_seg != null && decorrido < 80000) {
      const d = agora - cel.pausa_inicio_seg;
      decorrido = d < 0 && d > -10 ? 0 : volta(d);        // relógio do servidor 1 s à frente: não mostra 23:59:59
    }
    let restante = null, total = null;
    if (cel.pausa_fim_seg != null) {
      let r = volta(cel.pausa_fim_seg - agora);
      if (r > 43200) r = 0;                 // já passou da hora de voltar
      restante = r;
      total = cel.pausa_inicio_seg != null ? volta(cel.pausa_fim_seg - cel.pausa_inicio_seg) : decorrido + r;
    } else if (cel.pausa_restante_seg != null) {
      restante = cel.pausa_restante_seg; total = decorrido + restante;
    }
    return { decorrido: Math.floor(decorrido), restante: restante == null ? null : Math.ceil(restante), total };
  },

  /**
   * Onde a célula está agora.
   * fase: 'sem-config' | 'fora' | 'intervalo' | 'rodando' | 'encerrado'
   */
  situacao(cel, agoraHMS) {
    if (!cel || !cel.pronto || !cel.turno || !cel.ciclos) return { fase: 'sem-config', total: 0, feitos: 0, ciclo: 0 };
    const t = cel.turno;
    const dur = Cadc.dur(t);
    const o = Cadc.off(agoraHMS, t);
    const total = cel.ciclos.length;

    if (o > dur) {
      return { fase: 'fora', total, feitos: 0, ciclo: 0,
               proximo: { rot: 'Início do turno', restante: 86400 - o, janela: Math.max(1, 86400 - dur) } };
    }

    // Programação com hora de fim (2 produtos no mesmo turno): depois dela esta produção acabou
    const fim = cel.fim_off_seg != null && cel.fim_off_seg < dur ? cel.fim_off_seg : null;
    if (fim != null && o >= fim) return { fase: 'encerrado', total, feitos: total, ciclo: total, programacao: true };

    const eventos = [];
    let feitos = 0;
    for (const h of cel.ciclos) {
      const off = Cadc.off(h, t);
      eventos.push({ rot: 'Próximo ciclo', off });
      if (off <= o) feitos++;
    }
    let intervalo = null;
    for (const i of (t.intervalos || [])) {
      const a = Cadc.off(i.hora_inicio, t), b = Cadc.off(i.hora_fim, t);
      if (fim != null && a >= fim) continue;
      eventos.push({ rot: 'Início do ' + i.nome, off: a });
      if (fim == null || b < fim) eventos.push({ rot: 'Retorno do ' + i.nome, off: b });
      if (o >= a && o < b) intervalo = i.nome;
    }
    eventos.push(fim != null ? { rot: 'Fim da programação', off: fim } : { rot: 'Fim do turno', off: dur });

    const futuros = eventos.filter(e => e.off > o).sort((x, y) => x.off - y.off);
    if (!futuros.length) return { fase: 'encerrado', total, feitos, ciclo: total };

    const ev = futuros[0];
    const inicioCadencia = (cel.inicio_off_seg || 0) + (cel.tempo_parado_seg || 0);
    const passados = eventos.filter(e => e.off <= o).map(e => e.off);
    passados.push(Math.min(inicioCadencia, o));
    const base = Math.max(...passados);

    // Ciclos de setup no começo da programação (a linha enchendo): mostram, mas não contam
    const setup = Math.max(0, Math.min(total, cel.setup_ciclos || 0));
    return {
      fase: intervalo ? 'intervalo' : 'rodando',
      intervalo,
      total, feitos, setup, emSetup: setup > 0 && feitos < setup,
      ciclo: Math.min(total, feitos + 1),
      proximo: { rot: ev.rot, restante: ev.off - o, janela: Math.max(1, ev.off - base) }
    };
  },

  /**
   * Ciclos já encerrados (mais recente primeiro), com a marcação do admin:
   * [{ numero, hora, produto, concluido, observacao, atrasado, pesados }] + totais ok / nok / atrasados.
   * atrasado = o ciclo fechou sem nenhum produto pesado dentro do prazo do takt.
   * Inclui contagens anteriores do mesmo dia (ex.: antes de uma troca de produto).
   */
  historico(cel, agoraHMS) {
    const lista = [];
    if (!cel) return { lista, ok: 0, nok: 0, atrasados: 0 };
    for (const a of (cel.anteriores || [])) lista.push({ ...a });
    if (cel.pronto && cel.turno && cel.ciclos) {
      const t = cel.turno, o = Cadc.off(agoraHMS, t), fora = o > Cadc.dur(t);
      const marcas = cel.marcas || {};
      cel.ciclos.forEach((h, i) => {
        if (!fora && Cadc.off(h, t) > o) return;
        const m = marcas[i + 1];
        lista.push({ numero: i + 1, hora: h, produto: cel.produto ? cel.produto.nome : '',
                     concluido: m ? m.c : true, observacao: m ? m.o : '',
                     atrasado: !!(m && m.at && !m.c), pesados: m && m.p != null ? m.p : null, setup: !!(m && m.setup) });
      });
    }
    lista.reverse();
    const nok = lista.filter(x => !x.concluido).length;
    return { lista, ok: lista.length - nok, nok, atrasados: lista.filter(x => x.atrasado).length };
  },

  /**
   * Gráfico de produção da célula (SVG) — "programado x real", o gráfico clássico de acompanhamento hora a hora:
   *   eixo X = horário do dia;  eixo Y = peças acumuladas.
   *   linha amarela tracejada = peças que deveriam ter saído até cada instante (takt × fator, parando nos intervalos,
   *                              nas paradas de linha e durante o setup);
   *   linha azul = peças que saíram de verdade (cada degrau = uma bipagem; ponto vermelho = peso incorreto não conta);
   *   faixas: cinza = intervalo do turno, vermelha = linha parada (com o motivo), amarela = setup;
   *   linha branca = agora, com o atraso (ou adiantamento) em peças e em minutos.
   * A distância VERTICAL entre as linhas é o atraso em peças; a HORIZONTAL é o atraso em tempo.
   * saidas = [{ h, s, min }]; cel = estado da célula (ciclos, turno, setup_ciclos, pausada, paradas, ind, inicio_off_seg…).
   */
  graficoSaidas(saidas, cel, { largura = 900, altura = 300 } = {}) {
    const W = largura, H = altura, mE = 46, mD = 16, mT = 30, mB = 36;
    const iw = W - mE - mD, ih = H - mT - mB;
    const cor = { prog: '#f5c542', real: '#7fb6e6', ok: '#26b247', nok: '#f26d6d', txt: '#9fb3c8', grade: 'rgba(159,179,200,.18)',
                  intervalo: 'rgba(159,179,200,.16)', parada: 'rgba(242,109,109,.22)', setup: 'rgba(245,197,66,.14)', agora: '#ffffff' };
    const e = t => String(t == null ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const svg = g => `<svg viewBox="0 0 ${W} ${H}" width="100%" style="max-width:${W}px;display:block;margin:auto" role="img" aria-label="Produção programada x real">${g}</svg>`;
    const c = cel || {}, t = c.turno;
    if (!t || !c.ciclos || !c.ciclos.length) return svg(`<text x="${W / 2}" y="${H / 2}" fill="${cor.txt}" font-size="15" text-anchor="middle">Sem programação rodando.</text>`);
    const off = h => Cadc.off(h, t);                                   // segundos desde a abertura do turno
    const dur = Cadc.dur(t);
    const fator = Math.max(1, (c.ind && c.ind.pecas_por_ciclo) || (c.produto && c.produto.pecas_por_ciclo) || 1);
    const setup = Math.max(0, Math.min(c.ciclos.length, c.setup_ciclos || 0));
    const agora = Math.min(dur, off(Cadc.agora()));
    const inicio = Math.max(0, c.inicio_off_seg || 0);
    const fimProg = c.fim_off_seg != null ? c.fim_off_seg : dur;

    // programado acumulado: degrau a cada ciclo de produção (os de setup não contam)
    const progPts = [[inicio, 0]];
    let acum = 0;
    c.ciclos.forEach((h, i) => { const o = off(h); if (o > fimProg) return; if (i >= setup) acum += fator; progPts.push([o, acum]); });
    const metaTotal = acum;
    const progEm = x => { let v = 0; for (const [o, n] of progPts) { if (o <= x) v = n; else break; } return v; };

    // real acumulado: degrau a cada bipagem
    const real = (saidas || []).map(x => ({ ...x, o: off(x.h) })).filter(x => x.o >= 0 && x.o <= dur).sort((a, b) => a.o - b.o);
    const realPts = [[inicio, 0]]; real.forEach((x, i) => realPts.push([x.o, i + 1]));
    const feitas = real.length;

    const x0 = inicio, x1 = Math.max(fimProg, agora + 60);
    const yMax = Math.max(metaTotal, feitas, 1) * 1.06;
    const X = o => mE + (Math.min(Math.max(o, x0), x1) - x0) / Math.max(1, x1 - x0) * iw;
    const Y = n => mT + ih - n / yMax * ih;
    const hhmm = o => { const s = (Cadc.seg(t.hora_inicio) + o) % 86400; return Cadc.hms(s).slice(0, 5); };
    const fm = v => String(Math.round(v * 10) / 10).replace('.', ',');
    let g = '';

    // faixas: setup, intervalos, paradas
    if (setup) {
      const fimSetup = off(c.ciclos[setup - 1]);
      g += `<rect x="${X(inicio)}" y="${mT}" width="${Math.max(0, X(fimSetup) - X(inicio))}" height="${ih}" fill="${cor.setup}"><title>Setup: ${setup} ciclo${setup > 1 ? 's' : ''} (não contam)</title></rect>`;
    }
    for (const i of (t.intervalos || [])) {
      const a = off(i.hora_inicio), b = off(i.hora_fim);
      if (b <= x0 || a >= x1) continue;
      g += `<rect x="${X(a)}" y="${mT}" width="${Math.max(0, X(b) - X(a))}" height="${ih}" fill="${cor.intervalo}"><title>${e(i.nome)}: ${hhmm(a)}–${hhmm(b)}</title></rect>`;
      g += `<text x="${(X(a) + X(b)) / 2}" y="${mT + 12}" fill="${cor.txt}" font-size="10" text-anchor="middle">${e(i.nome)}</text>`;
    }
    for (const p of (c.paradas || [])) {
      const a = off(p.ini), b = p.fim ? off(p.fim) : agora;
      if (b <= a) continue;
      g += `<rect x="${X(a)}" y="${mT}" width="${Math.max(2, X(b) - X(a))}" height="${ih}" fill="${cor.parada}"><title>Linha parada ${hhmm(a)}–${p.fim ? hhmm(b) : 'agora'} (${fm((b - a) / 60)} min): ${e(p.motivo)}</title></rect>`;
    }
    // grade
    const passoX = [900, 1800, 3600, 7200, 14400].find(p => (x1 - x0) / p <= 10) || 14400;
    for (let v = Math.ceil(x0 / passoX) * passoX; v <= x1; v += passoX)
      g += `<line x1="${X(v)}" y1="${mT}" x2="${X(v)}" y2="${mT + ih}" stroke="${cor.grade}"/><text x="${X(v)}" y="${mT + ih + 14}" fill="${cor.txt}" font-size="11" text-anchor="middle">${hhmm(v)}</text>`;
    const passoY = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500].find(p => yMax / p <= 8) || 1000;
    for (let v = 0; v <= yMax; v += passoY)
      g += `<line x1="${mE}" y1="${Y(v)}" x2="${W - mD}" y2="${Y(v)}" stroke="${cor.grade}"/><text x="${mE - 6}" y="${Y(v) + 4}" fill="${cor.txt}" font-size="11" text-anchor="end">${v}</text>`;

    // linhas em degrau
    const degrau = pts => pts.map((p, i) => (i ? `H${X(p[0]).toFixed(1)} V${Y(p[1]).toFixed(1)}` : `M${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`)).join(' ');
    g += `<path d="${degrau(progPts)}" fill="none" stroke="${cor.prog}" stroke-width="2.5" stroke-dasharray="8 5" stroke-linejoin="round"/>`;
    if (realPts.length > 1) {
      g += `<path d="${degrau(realPts)} H${X(Math.min(agora, x1)).toFixed(1)}" fill="none" stroke="${cor.real}" stroke-width="3" stroke-linejoin="round"/>`;
      const r = feitas > 120 ? 2 : feitas > 40 ? 3 : 4;
      real.forEach((x, i) => {
        const pl = progEm(x.o), dif = (i + 1) - pl;
        g += `<circle cx="${X(x.o).toFixed(1)}" cy="${Y(i + 1).toFixed(1)}" r="${r}" fill="${dif < 0 ? cor.nok : cor.ok}" stroke="#0c1a26" stroke-width="1"><title>${i + 1}ª peça · ${e(x.s)} · ${hhmm(x.o)} · programado até aqui: ${pl} (${dif >= 0 ? '+' : ''}${dif})${x.min ? ' · ' + fm(x.min) + ' min desde a anterior' : ''}</title></circle>`;
      });
    }
    // agora + atraso
    if (agora >= x0 && agora <= x1) {
      const pl = progEm(agora), dif = feitas - pl;
      const taktPeca = (c.ind && c.ind.takt_peca_min) || (c.takt_min ? c.takt_min / fator : 0);
      const difMin = taktPeca ? Math.abs(dif) * taktPeca : 0;
      g += `<line x1="${X(agora)}" y1="${mT}" x2="${X(agora)}" y2="${mT + ih}" stroke="${cor.agora}" stroke-width="1.5" stroke-dasharray="3 3"/>`;
      const txt = dif === 0 ? 'em dia' : `${dif > 0 ? 'adiantado +' : 'atrasado −'}${Math.abs(dif)} pç${difMin ? ' ≈ ' + fm(difMin) + ' min' : ''}`;
      const ancora = X(agora) > mE + iw * 0.6 ? 'end' : 'start', dx = ancora === 'end' ? -6 : 6;
      g += `<text x="${X(agora) + dx}" y="${mT + ih - 8}" fill="${dif < 0 ? '#ffd34d' : '#5cf0b0'}" font-size="13" font-weight="700" text-anchor="${ancora}">agora: ${feitas} de ${pl} · ${txt}</text>`;
    }
    // legenda
    g += `<g font-size="11" fill="${cor.txt}">
            <line x1="${mE + 4}" y1="${mT - 14}" x2="${mE + 26}" y2="${mT - 14}" stroke="${cor.prog}" stroke-width="2.5" stroke-dasharray="8 5"/><text x="${mE + 30}" y="${mT - 10}">programado (takt${fator > 1 ? ' · ' + fator + ' pç/ciclo' : ''}) · meta ${metaTotal}</text>
            <line x1="${mE + 230}" y1="${mT - 14}" x2="${mE + 252}" y2="${mT - 14}" stroke="${cor.real}" stroke-width="3"/><text x="${mE + 256}" y="${mT - 10}">real (bipagem) · ${feitas}</text>
            <rect x="${mE + 380}" y="${mT - 21}" width="14" height="12" fill="${cor.parada}"/><text x="${mE + 398}" y="${mT - 10}">linha parada</text>
            <rect x="${mE + 480}" y="${mT - 21}" width="14" height="12" fill="${cor.intervalo}"/><text x="${mE + 498}" y="${mT - 10}">intervalo</text>
            ${setup ? `<rect x="${mE + 560}" y="${mT - 21}" width="14" height="12" fill="${cor.setup}"/><text x="${mE + 578}" y="${mT - 10}">setup</text>` : ''}
          </g>
          <text x="12" y="${mT + ih / 2}" fill="${cor.txt}" font-size="11" text-anchor="middle" transform="rotate(-90 12 ${mT + ih / 2})">peças acumuladas</text>
          <text x="${mE + iw / 2}" y="${H - 4}" fill="${cor.txt}" font-size="11" text-anchor="middle">horário</text>`;
    return svg(g);
  },

  /** Avisos automáticos de voz (iguais aos do cadenciador comum), em offset no turno. */
  falasAutomaticas(cel) {
    if (!cel || !cel.pronto || !cel.turno || !cel.ciclos) return [];
    const t = cel.turno, dur = Cadc.dur(t);
    const m = new Map();     // um aviso por segundo; o de maior prioridade ganha
    const por = (off, fala, prio) => { const a = m.get(off); if (!a || prio > a.prio) m.set(off, { off, fala, prio }); };

    for (const h of cel.ciclos) por(Cadc.off(h, t), 'Ciclo finalizado', 1);
    const fim = cel.fim_off_seg != null && cel.fim_off_seg < dur ? cel.fim_off_seg : null;
    for (const i of (t.intervalos || [])) {
      const a = Cadc.off(i.hora_inicio, t), b = Cadc.off(i.hora_fim, t);
      if (fim != null && a >= fim) continue;
      por(a, i.aviso_voz || `Intervalo de ${i.nome} iniciado`, 3);
      if (fim == null || b < fim) por(b, 'Ciclo iniciado', 3);
    }
    por(0, 'Ciclo iniciado', 4);
    if (fim == null) por(dur, 'Turno finalizado', 4);
    return [...m.values()].sort((a, b) => a.off - b.off);
  }
};
