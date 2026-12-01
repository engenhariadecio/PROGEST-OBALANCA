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
   * Gráfico de LINHA (SVG): saída programada x saída real.
   * Eixo X = cada produto (1ª peça, 2ª peça…); eixo Y = horário do dia.
   * Linha amarela tracejada = horário em que cada peça DEVERIA sair (pelo takt e fator de ciclo);
   * linha azul = horário em que cada peça saiu de verdade (bipagem). Ponto vermelho = saiu depois da hora.
   * saidas = [{ n, h: 'HH:MM:SS', s: série, min }]; cel = estado da célula (ciclos, setup_ciclos, ind.pecas_por_ciclo).
   */
  graficoSaidas(saidas, cel, { largura = 900, altura = 300 } = {}) {
    const W = largura, H = altura, mE = 52, mD = 18, mT = 18, mB = 40;
    const iw = W - mE - mD, ih = H - mT - mB;
    const cor = { prog: '#f5c542', real: '#7fb6e6', ok: '#26b247', nok: '#f26d6d', txt: '#9fb3c8', grade: 'rgba(159,179,200,.18)' };
    const e = t => String(t == null ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const svg = g => `<svg viewBox="0 0 ${W} ${H}" width="100%" style="max-width:${W}px;display:block;margin:auto" role="img" aria-label="Saída programada x saída real">${g}</svg>`;
    const c = cel || {};
    const fator = Math.max(1, (c.ind && c.ind.pecas_por_ciclo) || (c.produto && c.produto.pecas_por_ciclo) || 1);
    const setup = Math.max(0, c.setup_ciclos || 0);
    const ciclos = (c.ciclos || []).slice(setup);
    const real = (saidas || []).map(x => ({ ...x, t: Cadc.seg(x.h) }));
    // segundos contínuos (turno que passa da meia-noite continua subindo)
    const cont = arr => { let ant = -1, volta = 0; return arr.map(t => { if (ant >= 0 && t < ant - 43200) volta += 86400; ant = t; return t + volta; }); };
    const progT = cont(ciclos.map(h => Cadc.seg(h)));
    const realT = cont(real.map(x => x.t));
    if (!realT.length && !progT.length) return svg(`<text x="${W / 2}" y="${H / 2}" fill="${cor.txt}" font-size="15" text-anchor="middle">Sem programação rodando.</text>`);

    // programado: peça k sai no ciclo ceil(k / fator)
    const agoraT = cont([Cadc.agoraSeg()])[0];
    const feitosProg = progT.filter(t => t <= agoraT).length * fator;
    const nMax = Math.max(realT.length, feitosProg, 1) + Math.max(2, Math.round(Math.max(realT.length, feitosProg) * 0.1));
    const prog = [];
    for (let k = 1; k <= nMax; k++) { const t = progT[Math.ceil(k / fator) - 1]; if (t == null) break; prog.push({ k, t }); }
    const todos = [...prog.map(p => p.t), ...realT];
    let y0 = Math.min(...todos), y1 = Math.max(...todos);
    if (y1 - y0 < 600) { y0 -= 300; y1 += 300; }
    const folga = (y1 - y0) * 0.06; y0 -= folga; y1 += folga;
    const X = k => mE + (k - 1) / Math.max(1, nMax - 1) * iw;
    const Y = t => mT + ih - (t - y0) / (y1 - y0) * ih;
    const hhmm = v => { const m = Math.floor(((v % 86400) + 86400) % 86400 / 60); return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };

    let g = '';
    const passoY = [300, 600, 900, 1800, 3600, 7200].find(p => (y1 - y0) / p <= 8) || 14400;
    for (let v = Math.ceil(y0 / passoY) * passoY; v <= y1; v += passoY)
      g += `<line x1="${mE}" y1="${Y(v)}" x2="${W - mD}" y2="${Y(v)}" stroke="${cor.grade}"/><text x="${mE - 6}" y="${Y(v) + 4}" fill="${cor.txt}" font-size="11" text-anchor="end">${hhmm(v)}</text>`;
    const passoX = Math.max(1, Math.ceil(nMax / 12));
    for (let k = 1; k <= nMax; k += passoX)
      g += `<line x1="${X(k)}" y1="${mT}" x2="${X(k)}" y2="${mT + ih}" stroke="${cor.grade}"/><text x="${X(k)}" y="${mT + ih + 15}" fill="${cor.txt}" font-size="11" text-anchor="middle">${k}ª</text>`;
    // programado
    if (prog.length) {
      g += `<polyline fill="none" stroke="${cor.prog}" stroke-width="2.5" stroke-dasharray="8 5" stroke-linejoin="round" points="${prog.map(p => X(p.k).toFixed(1) + ',' + Y(p.t).toFixed(1)).join(' ')}"/>`;
      for (const p of prog) g += `<circle cx="${X(p.k).toFixed(1)}" cy="${Y(p.t).toFixed(1)}" r="2.5" fill="${cor.prog}"><title>${p.k}ª peça · programada para ${hhmm(p.t)}</title></circle>`;
    }
    // real
    if (realT.length) {
      g += `<polyline fill="none" stroke="${cor.real}" stroke-width="2.5" stroke-linejoin="round" points="${realT.map((t, i) => X(i + 1).toFixed(1) + ',' + Y(t).toFixed(1)).join(' ')}"/>`;
      const r = realT.length > 80 ? 2.5 : realT.length > 30 ? 3.5 : 4.5;
      realT.forEach((t, i) => {
        const pl = prog[i] ? prog[i].t : null, atras = pl != null && t > pl + 1;
        const dif = pl != null ? Math.round((t - pl) / 60) : null;
        g += `<circle cx="${X(i + 1).toFixed(1)}" cy="${Y(t).toFixed(1)}" r="${r}" fill="${atras ? cor.nok : cor.ok}" stroke="#0c1a26" stroke-width="1">
                <title>${i + 1}ª peça · ${e(real[i].s)} · saiu às ${e(String(real[i].h).slice(0, 8))}${pl != null ? ' · programada ' + hhmm(pl) + (dif ? ' (' + (dif > 0 ? '+' : '') + dif + ' min)' : ' (na hora)') : ''}</title></circle>`;
      });
    }
    // legenda
    g += `<g font-size="11" fill="${cor.txt}">
            <line x1="${mE + 6}" y1="${mT + 8}" x2="${mE + 30}" y2="${mT + 8}" stroke="${cor.prog}" stroke-width="2.5" stroke-dasharray="8 5"/><text x="${mE + 35}" y="${mT + 12}">saída programada (takt${fator > 1 ? ' · ' + fator + ' pç/ciclo' : ''})</text>
            <line x1="${mE + 230}" y1="${mT + 8}" x2="${mE + 254}" y2="${mT + 8}" stroke="${cor.real}" stroke-width="2.5"/><text x="${mE + 259}" y="${mT + 12}">saída real (bipagem)</text>
            <circle cx="${mE + 400}" cy="${mT + 8}" r="4" fill="${cor.nok}"/><text x="${mE + 408}" y="${mT + 12}">saiu depois da hora</text>
          </g>
          <text x="13" y="${mT + ih / 2}" fill="${cor.txt}" font-size="11" text-anchor="middle" transform="rotate(-90 13 ${mT + ih / 2})">horário de saída</text>
          <text x="${mE + iw / 2}" y="${H - 6}" fill="${cor.txt}" font-size="11" text-anchor="middle">tempo de saída: 1ª, 2ª, 3ª… peça do dia</text>`;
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
