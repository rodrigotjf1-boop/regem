// Cenários do PC DA LOJA e dos comandos da nuvem da auditoria de Impressão, RODADA 4 (30/11/2026). Roda em Node puro (os módulos
// do edge são ESM e o jest do backend é CommonJS): imprime UM JSON com o resultado de cada cenário na última linha do stdout, e o
// pc-da-loja-r4.spec.ts confere. Sem banco e sem impressora de verdade.
import { appendFileSync, mkdtempSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  agoraDaNuvem,
  antesDeGravarOComando,
  faltaNoComandoImprimir,
  respostaDaDanfe,
  PRAZO_IMPRESSORA_DESCER_MS,
} from '../../../edge/comando-imprimir.mjs';
import {
  memoriaDeImpressos,
  retomadaDoCupom,
  leituraMaisNova,
  idsDaDecisaoDaFilaAntiga,
  alvoDaReimpressaoOuRecusa,
  corpoDoAvisoDoAgente,
  MARCA_DE_REIMPRESSAO,
} from '../../../edge/escpos.mjs';

const pasta = mkdtempSync(join(tmpdir(), 'pc-da-loja-r4-'));
const r = {};
// Os avisos de "não gravei" dos módulos saem no stderr — o JSON do resultado é a ÚLTIMA linha do stdout.
console.error = () => undefined;

// ---- IMP-R1-05: as 48 h pela hora da NUVEM — as duas bordas do auditor, com o desvio do PC conhecido ----
{
  const H = 60 * 60_000;
  const nuvem = Date.UTC(2026, 10, 30, 15, 0, 0); // a hora certa (a da nuvem)
  const decidir = (idadeMs, desvioS) => {
    const criadoEm = new Date(nuvem - idadeMs).toISOString();
    const pc = nuvem + desvioS * 1000; // o relógio deste PC
    const comoEra = antesDeGravarOComando({ comandoId: 'c1', criadoEm, agora: pc, recibos: new Map() });
    const agora = antesDeGravarOComando({ comandoId: 'c1', criadoEm, agora: agoraDaNuvem(pc, desvioS), recibos: new Map() });
    return { comoEra: comoEra ? (comoEra.ok ? 'ok' : 'recusa') : 'imprime', agora: agora ? (agora.ok ? 'ok' : 'recusa') : 'imprime' };
  };
  r.relogio = {
    de47h59ComPcAdiantado: decidir(47 * H + 59 * 60_000, +90),
    de48h01ComPcAtrasado: decidir(48 * H + 60_000, -90),
    de47h59Certo: decidir(47 * H + 59 * 60_000, 0),
    de48h01Certo: decidir(48 * H + 60_000, 0),
    // O recibo continua sendo a 1ª conferência: com qualquer desvio e idade, o repetido não imprime.
    reciboPrimeiro: antesDeGravarOComando({
      comandoId: 'c9', criadoEm: new Date(nuvem - 72 * H).toISOString(), agora: agoraDaNuvem(nuvem + 90_000, 90), recibos: new Map([['c9', nuvem]]),
    }),
    semMedida: [agoraDaNuvem(1000, ''), agoraDaNuvem(1000, NaN), agoraDaNuvem(1000, undefined), agoraDaNuvem(1000, '12')],
  };
}

// ---- IMP-R4-09: o "imprimir" sem impressora ou sem texto e a DANFE sem impressora de cupom ----
{
  r.imprimirSemDestino = {
    semImpressora: faltaNoComandoImprimir({ conteudo: 'X' }),
    semTexto: faltaNoComandoImprimir({ equipamentoId: 'imp-1' }),
    completo: faltaNoComandoImprimir({ equipamentoId: 'imp-1', conteudo: 'X' }),
  };
  const t0 = 1_000_000;
  const espera = new Map();
  const danfe = (o) => respostaDaDanfe({ temConteudo: true, comandoId: 'd1', semDestinoDesde: espera, ...o });
  r.danfe = {
    semTexto: respostaDaDanfe({ temConteudo: false, comandoId: 'd0', agora: t0, semDestinoDesde: espera }),
    semImpressora: danfe({ alvo: null, agora: t0 }),
    semImpressora19min: danfe({ alvo: null, agora: t0 + 19 * 60_000 }),
    // a impressora foi reativada dentro do prazo: a DANFE sai (era "executado" e nunca saía)
    reativada: danfe({ alvo: 'imp-1', gravou: true, agora: t0 + 19 * 60_000 }),
    esqueceu: !espera.has('d1'),
    jaNaFila: danfe({ jaNaFila: true, agora: t0 }),
    repetida: danfe({ alvo: 'imp-1', gravou: false, agora: t0 }),
  };
  const espera2 = new Map();
  respostaDaDanfe({ temConteudo: true, alvo: null, comandoId: 'd2', agora: t0, semDestinoDesde: espera2 });
  r.danfe.noPrazo = respostaDaDanfe({ temConteudo: true, alvo: null, comandoId: 'd2', agora: t0 + PRAZO_IMPRESSORA_DESCER_MS, semDestinoDesde: espera2 });
  r.danfe.noPrazoEsqueceu = !espera2.has('d2');
}

// Um disco que falha nas gravações escolhidas (ENOSPC) — as outras vão para o arquivo de verdade.
function discoQueFalha(falhar) {
  let n = 0;
  return {
    readFileSync, writeFileSync, renameSync, unlinkSync,
    appendFileSync: (arq, texto) => {
      n++;
      const como = falhar(n, String(texto));
      if (como === 'metade') appendFileSync(arq, String(texto).slice(0, 5)); // escreveu um pedaço e o disco encheu
      if (como) {
        const e = new Error('ENOSPC: no space left on device, write');
        e.code = 'ENOSPC';
        throw e;
      }
      appendFileSync(arq, texto);
    },
  };
}
// Os passos do agente e da estação para UMA série de vias (print-agent.mjs e estacao-impressao.mjs › imprimirJob): a anotação
// "começou" antes de cada via (sem ela no disco, a via não sai), o progresso depois, o recibo no fim. `pararDepoisDe` = o programa
// morre logo depois de N vias saírem; `morrerNaVia` = morre DURANTE a via N (os bytes podem ter saído).
function rodarSerie(m, job, { pararDepoisDe = null, morrerNaVia = null } = {}) {
  const ret = retomadaDoCupom({ conteudo: job.conteudo, vias: job.vias, jaSairam: m.parcial(job.id), interrompida: m.interrompida(job.id) });
  let incerta = ret.incerta;
  let emitidas = 0;
  let semRecibo = false;
  for (let enviadas = 0; enviadas < ret.vias; ) {
    if (!m.comecarVia(job.id, ret.base + enviadas + 1)) { semRecibo = true; break; }
    emitidas++; // os bytes saíram para a impressora
    if (morrerNaVia === ret.base + enviadas + 1) return { emitidas, morreu: true };
    enviadas++;
    m.lembrarParcial(job.id, ret.base + enviadas);
    if (pararDepoisDe === enviadas) return { emitidas, morreu: true };
  }
  if (semRecibo) return { emitidas, semRecibo: true };
  m.lembrar(job.id, { incerta });
  return { emitidas, incerta };
}

try {
  // ---- IMP-R4-06: o recibo guarda a entrega INCERTA; reiniciado, o agente repete a incerteza junto da confirmação ----
  {
    const arq = join(pasta, 'r406.log');
    const m = memoriaDeImpressos(arq);
    const det = 'a impressora recebeu a via e não fechou a conexão (timeout) — confira se a via saiu';
    m.lembrar('J-rede', { incerta: det }); // as 3 confirmações à nuvem falham: sem `confirmado`
    const depois = memoriaDeImpressos(arq); // o agente reiniciou
    r.incerta = {
      tem: depois.tem('J-rede'),
      incerta: depois.incerta('J-rede'),
      // o que o agente manda ao reencontrar o id (print-agent.mjs: confirmarImpresso(job, memoria.incerta(job.id)))
      aviso: corpoDoAvisoDoAgente({ ok: true, maquina: 'CAIXA-A', tentativa: 'abcdef0123456789', incerta: depois.incerta('J-rede') }),
      certa: depois.incerta('J-outro'),
    };
    // Confirmado e compactado: a incerteza continua no recibo (não volta a "pronta" se a confirmação for repetida).
    depois.confirmado('J-rede');
    depois.lembrar('J-certo');
    depois.compactar();
    const compactada = memoriaDeImpressos(arq);
    r.incerta.depoisDeCompactar = { incerta: compactada.incerta('J-rede'), certo: compactada.incerta('J-certo'), tem: compactada.tem('J-certo') };
    // Tabulação e quebra no detalhe não estragam o arquivo.
    const m2 = memoriaDeImpressos(join(pasta, 'r406b.log'));
    m2.lembrar('J-tab', { incerta: 'linha1\tcom tab\nlinha2' });
    r.incerta.limpo = memoriaDeImpressos(join(pasta, 'r406b.log')).incerta('J-tab');
  }

  // ---- IMP-R2-07: a gravação ORDINÁRIA falha depois do envio e a confirmação se perde — o reinício NÃO emite de novo ----
  {
    const job = { id: 'J-disco', conteudo: 'PEDIDO 12', vias: 1 };
    // O disco aceita a anotação "começou" (a 1ª linha) e enche logo depois: o progresso e o recibo final falham.
    const arq = join(pasta, 'r207.log');
    const m = memoriaDeImpressos(arq, { fs: discoQueFalha((n) => n > 1) });
    const primeira = rodarSerie(m, job);
    const gravouORecibo = m.lembrar('J-disco-2'); // a gravação diz que falhou (antes era engolida)
    const depois = memoriaDeImpressos(arq); // reiniciou; a confirmação à nuvem tinha se perdido — o cupom volta
    const segunda = rodarSerie(depois, job);
    r.disco = { primeira: primeira.emitidas, segunda: segunda.emitidas, incerta: segunda.incerta, gravouORecibo };
    // O disco que não aceita nem a anotação "começou": a via NÃO sai (nada fica só na memória do processo).
    const m3 = memoriaDeImpressos(join(pasta, 'r207b.log'), { fs: discoQueFalha(() => true) });
    r.disco.semDiscoNenhum = rodarSerie(m3, { id: 'J-sem', conteudo: 'X', vias: 1 });
    // A gravação que escreveu um pedaço e falhou: a 2ª tentativa começa numa linha nova e a linha fica inteira.
    const arq4 = join(pasta, 'r207c.log');
    const m4 = memoriaDeImpressos(arq4, { fs: discoQueFalha((n) => (n === 1 ? 'metade' : null)) });
    const gravouNaSegunda = m4.lembrar('J-metade');
    m4.lembrar('J-seguinte');
    const m4b = memoriaDeImpressos(arq4);
    r.disco.metade = { gravouNaSegunda, tem: m4b.tem('J-metade'), seguinte: m4b.tem('J-seguinte'), linhas: readFileSync(arq4, 'utf8').split('\n').filter(Boolean).length };
  }

  // ---- IMP-R1-07: duas vias; o programa morre depois da 1ª e antes da 2ª — sai SÓ a 2ª (antes saíam as duas, sem marca) ----
  {
    const job = { id: 'J-duas', conteudo: 'PEDIDO 27\nX-BURGER', vias: 2 };
    const arq = join(pasta, 'r107.log');
    const a = rodarSerie(memoriaDeImpressos(arq), job, { pararDepoisDe: 1 });
    const b = rodarSerie(memoriaDeImpressos(arq), job); // o processo seguinte
    r.duasVias = { antes: a.emitidas, depois: b.emitidas, incerta: b.incerta ?? null };
    // Morreu DURANTE a 2ª via (os bytes podem ter saído): ela conta como saída INCERTA — não se repete, "confira a via".
    const arq2 = join(pasta, 'r107b.log');
    const c = rodarSerie(memoriaDeImpressos(arq2), { ...job, id: 'J-meio' }, { morrerNaVia: 2 });
    const d = rodarSerie(memoriaDeImpressos(arq2), { ...job, id: 'J-meio' });
    const recibo = memoriaDeImpressos(arq2);
    r.duasVias.noMeio = { antes: c.emitidas, depois: d.emitidas, incerta: d.incerta, recibo: recibo.tem('J-meio'), reciboIncerto: !!recibo.incerta('J-meio') };
    // Três vias, morreu durante a 2ª: sai só a 3ª, com o aviso da 2ª.
    const arq3 = join(pasta, 'r107c.log');
    rodarSerie(memoriaDeImpressos(arq3), { id: 'J-tres', conteudo: 'P', vias: 3 }, { morrerNaVia: 2 });
    r.duasVias.tres = rodarSerie(memoriaDeImpressos(arq3), { id: 'J-tres', conteudo: 'P', vias: 3 });
    // Com a MARCA de reimpressão (o servidor soube): o conjunto inteiro, marcado (decisão do dono).
    r.duasVias.marcado = retomadaDoCupom({ conteudo: `${MARCA_DE_REIMPRESSAO}\nPEDIDO 27`, vias: 2, jaSairam: 1, interrompida: 2 });
    // A via que falhou SEM ser entregue (a impressora recusou a conexão) é desfeita: a volta imprime ela.
    const arq5 = join(pasta, 'r107d.log');
    const m5 = memoriaDeImpressos(arq5);
    m5.comecarVia('J-recusa', 1);
    m5.lembrarParcial('J-recusa', 0); // o envio rejeitou: não saiu
    r.duasVias.recusada = retomadaDoCupom({ conteudo: 'P', vias: 1, jaSairam: memoriaDeImpressos(arq5).parcial('J-recusa'), interrompida: memoriaDeImpressos(arq5).interrompida('J-recusa') });
  }
} finally {
  rmSync(pasta, { recursive: true, force: true });
}

// ---- IMP-R2-08: a lista ANTIGA da consulta manual chega depois da batida que já trouxe a lista vazia — não vale ----
{
  const ordem = leituraMaisNova();
  let lista = [{ id: 'usb-a', conexao: 'local', dispositivo: 'USB-A' }];
  const manual = ordem.comecar(); // "Reimprimir o último" bate (o servidor ainda tinha a USB-A ligada)
  const batida = ordem.comecar(); // a batida de minuto em minuto sai logo depois (a USB-A já foi tirada)
  const aplicouBatida = ordem.aplicar(batida);
  if (aplicouBatida) lista = [];
  const aplicouManual = ordem.aplicar(manual); // a resposta antiga chega por último
  if (aplicouManual) lista = [{ id: 'usb-a', conexao: 'local', dispositivo: 'USB-A' }];
  const decisao = alvoDaReimpressaoOuRecusa({ conteudo: 'X' }, lista, 'usb-a', { batidaOk: true, listaEm: 0, agora: 0 });
  const ordem2 = leituraMaisNova();
  const s1 = ordem2.comecar();
  r.leitura = { aplicouBatida, aplicouManual, decisao, emOrdem: ordem2.aplicar(s1) && ordem2.aplicar(ordem2.comecar()), repetida: ordem2.aplicar(s1) };
}

// ---- IMP-R2-04: a decisão da fila antiga só sai com os ids que o diálogo mostrou ----
{
  const a = '11111111-1111-4111-8111-111111111111';
  const b = '22222222-2222-4222-8222-222222222222';
  r.filaAntiga = {
    semIds: idsDaDecisaoDaFilaAntiga(undefined),
    vazia: idsDaDecisaoDaFilaAntiga([]),
    lixo: idsDaDecisaoDaFilaAntiga(['abc', 3, null]),
    certa: idsDaDecisaoDaFilaAntiga([a, b, a, 'abc']),
  };
}

console.log(JSON.stringify(r));
