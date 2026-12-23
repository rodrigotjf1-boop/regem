// O COMANDO "IMPRIMIR" DA NUVEM NO SERVIDOR DA LOJA (etiqueta, ordem de produção, via de etapa do KDS criadas pelo app da nuvem).
// Auditoria de Impressão, rodada 1 (28/11/2026):
//  • IMP-R1-05 — o trabalho era "o mesmo" se o TEXTO igual tinha entrado na mesma impressora nos últimos 10 min: duas ordens
//    diferentes de texto igual (12 un. da mesma ficha no mesmo dia) viravam uma, e o MESMO comando repetido depois de 11 min
//    entrava de novo. Agora o trabalho nasce com um id tirado do id do COMANDO e da impressora: o mesmo comando nunca duplica, e
//    cada comando (cada reimpressão pedida) tem o seu.
//  • IMP-R1-06 — a impressora que ainda não desceu para este servidor (o cadastro chega pelo sincronismo) não criava o trabalho e
//    o comando era confirmado como "ok": a nuvem dava por feito e nada saía. Agora o comando NÃO é confirmado enquanto a
//    impressora falta aqui, por até 20 min (contados por IMPRESSORA); passado o prazo, cada comando dela é confirmado como ERRO,
//    com o motivo, até ela chegar. Enquanto espera, a impressora vai na lista `impressorasQueEsperam` à nuvem, que deixa os
//    comandos dela de fora — pendentes, ocupariam a vez dos outros (a nuvem manda 10 por vez — V84).
import { createHash, randomUUID } from 'node:crypto';
import {
  SQL_TESTE_ALVOS, SQL_TESTE_INSERIR, SQL_IMPRESSORA_EXISTE, SQL_DANFE_JA_NA_FILA, SQL_DANFE_ALVO, SQL_DANFE_DO_COMANDO, SQL_JOB_EXISTE,
  SQL_JOB_DO_COMANDO, SQL_IMPRESSORA_DO_COMANDO, SQL_MODELO_ETIQUETA, SQL_IMPRESSORAS_COM_DANFE, SQL_ALGUM_JOB_EXISTE,
} from './impressao-fila.mjs';

//
// Rodada 2 (29/11/2026):
//  • IMP-R1-05 — o "mesmo comando não duplica" dependia do trabalho ainda estar na fila: a limpeza tira o impresso com 3 dias e o
//    comando que a nuvem reentregava depois (a confirmação dele tinha se perdido) imprimia de novo. Agora o comando com mais de
//    48 h (`comandoVelho`) é confirmado sem imprimir — a janela fica dentro da retenção da fila.
//  • IMP-R1-06 — o início da espera de cada impressora ficava só na memória: o reinício do serviço recomeçava os 20 min. Agora ele
//    é gravado (`esperaParaTexto`/`esperaDoTexto`, no sync_state) e o prazo continua de onde estava.
//  • IMP-R2-13 — a página de 10 comandos inteira de impressoras ausentes além das 50 da lista ocupava a vez para sempre: o servidor
//    pede a página seguinte (`depois`) enquanto a página inteira só esperou (`pedirProximaPagina`).
//
// Conferência da rodada 2 (30/11/2026):
//  • IMP-R1-05 — o corte por IDADE confirmava como "executado" o comando de mais de 48 h que chegava pela PRIMEIRA vez (servidor
//    desligado logo depois do comando, feriado, página de comandos travada): a nuvem dava por feito e nada saía (V37). Agora há um
//    RECIBO por comando processado (`recibosDoTexto`/`recibosParaTexto`, gravado no sync_state ANTES da confirmação à nuvem e
//    tirado quando ela aceita a confirmação — só então ela não reentrega): o comando repetido é reconhecido pelo recibo, com
//    qualquer idade; o de mais de 48 h SEM recibo responde ERRO com o motivo ("confira e mande de novo"), nunca "feito" sem
//    imprimir (`antesDeGravarOComando`).
//  • IMP-R2-13 — o laço das páginas saiu do sync-daemon para cá (`percorrerPaginasDeComandos`), com teste.
//
// Rodada 4 (30/11/2026):
//  • IMP-R1-05 — as 48 h eram contadas pelo relógio DESTE PC: com ele 90 s adiantado, o comando de 47h59 era recusado; 90 s
//    atrasado, o de 48h01 imprimia. Agora a conta é pela hora da NUVEM (`agoraDaNuvem`: o desvio que o recebimento mede a cada
//    ciclo pelo cabeçalho `Date`, guardado em `relogio_desvio_s`). O recibo continua sendo a 1ª conferência.
//  • IMP-R4-08 — o "Imprimir teste" gravava cada via com um id NOVO: a confirmação à nuvem se perdia, o comando voltava e saía
//    outra via de teste. Agora o id de cada via é tirado do COMANDO e da IMPRESSORA (`idDoJobDoComando`, como no "imprimir") e
//    a repetição não grava outra (`enfileirarTesteDoComando`).
//  • IMP-R4-09 — o comando sem destino era confirmado "executado": "teste enfileirado em 0 impressora(s)", "sem impressora de
//    cupom nesta loja", e reativar a impressora não adiantava (o comando já tinha acabado). Agora a falta de destino é ERRO com
//    o motivo (`respostaDoTeste`, `respostaDaDanfe`, `faltaNoComandoImprimir`); a impressora que ainda não desceu espera como no
//    "imprimir" (20 min); a DANFE — que não tem como ser pedida de novo na tela — espera 20 min por uma impressora de cupom
//    ativa antes do erro.

/** Prazo para a impressora do comando chegar a este servidor antes de os comandos dela virarem erro. */
export const PRAZO_IMPRESSORA_DESCER_MS = 20 * 60 * 1000;
/** O comando "imprimir" mais velho que isto não imprime (a fila limpa o impresso com 3 dias — a repetição não teria com o que conferir). */
export const PRAZO_COMANDO_IMPRIMIR_MS = 48 * 60 * 60 * 1000;
/** Quantas páginas seguidas o servidor pede quando a anterior inteira ficou esperando. */
export const MAX_PAGINAS_DE_COMANDOS = 5;

/** O comando tem mais de 48 h (sem data: não é velho — vale o de sempre). `agora` = a hora da NUVEM (`agoraDaNuvem`). */
export function comandoVelho(criadoEm, agora, prazoMs = PRAZO_COMANDO_IMPRIMIR_MS) {
  const t = criadoEm ? new Date(criadoEm).getTime() : NaN;
  return Number.isFinite(t) && agora - t > prazoMs;
}

/**
 * A hora da NUVEM vista deste PC (IMP-R1-05, rodada 4): `criadoEm` do comando é da nuvem; comparar com o relógio daqui errava
 * pelo desvio dele. `desvioS` = o `relogio_desvio_s` que o recebimento mede a cada ciclo (+ = este PC adiantado, − = atrasado).
 * Sem medida (vazio, texto ruim): o relógio daqui, como antes.
 */
export function agoraDaNuvem(agoraLocal, desvioS) {
  const d = Number(desvioS);
  return Number.isFinite(d) ? agoraLocal - d * 1000 : agoraLocal;
}

/** A espera por impressora (Map id → desde, ms) em texto, para gravar. */
export function esperaParaTexto(vistoSemImpressora) {
  return JSON.stringify(Object.fromEntries([...vistoSemImpressora].filter(([, v]) => Number.isFinite(v))));
}

/** A espera gravada de volta num Map (texto ruim ou vazio: Map vazio — recomeça a contar, como antes). */
export function esperaDoTexto(texto) {
  const m = new Map();
  try {
    const o = JSON.parse(String(texto ?? ''));
    if (o && typeof o === 'object' && !Array.isArray(o)) {
      for (const [k, v] of Object.entries(o)) if (typeof k === 'string' && Number.isFinite(Number(v))) m.set(k, Number(v));
    }
  } catch {
    /* sem espera gravada */
  }
  return m;
}

/** Pedir a página seguinte? Só quando a página veio cheia e NENHUM comando dela foi tratado (todos ficaram esperando). */
export function pedirProximaPagina(tamanhoDaPagina, esperaram, tamanhoMaximo = 10) {
  return tamanhoDaPagina >= tamanhoMaximo && esperaram === tamanhoDaPagina;
}

/**
 * O laço das páginas de comandos (IMP-R2-13): trata a página; se ela veio cheia e inteira ficou esperando, pede a seguinte depois
 * do último id — no máximo `max` páginas por vez. `buscar(depois)` → a página (lista) ou null; `tratar(pagina)` → quantos
 * ficaram esperando. `primeira`: a página já recebida (sem ela, busca). Devolve quantas páginas tratou.
 */
//
// Rodada 3 (IMP-R2-13, 30/11/2026): com 100 impressoras ausentes (50 na lista, os comandos das outras 50 pela frente) e 1
// disponível, o comando dela vinha na 6ª página — depois do teto de 5 — e TODO ciclo recomeçava do início: ficava pendente para
// sempre. Agora a POSIÇÃO fica guardada entre ciclos (`cursor.depois`, o chamador mantém o objeto): a página que já chegou (a da
// batida, do começo da lista) é tratada — nunca descartada — e a varredura continua de onde o ciclo anterior parou. No fim da lista
// (página vazia ou incompleta), a posição volta ao começo: o comando de uma impressora que chegou fica antes da posição e é
// reencontrado na volta seguinte.
export async function percorrerPaginasDeComandos({ buscar, tratar, primeira, max = MAX_PAGINAS_DE_COMANDOS, tamanhoMaximo = 10, cursor = null }) {
  const pos = cursor ?? { depois: null };
  let pediuCom = null; // o `depois` que trouxe a página da vez (null = o começo da lista)
  let cmds = primeira ?? (await buscar(null));
  let tratadas = 0;
  let usouAPosicao = false;
  while (Array.isArray(cmds) && cmds.length && tratadas < max) {
    const esperaram = await tratar(cmds);
    tratadas++;
    if (!pedirProximaPagina(cmds.length, esperaram, tamanhoMaximo)) {
      // Fim da lista (página incompleta): a próxima volta começa do início. A página CHEIA com algo tratado: a próxima volta
      // recomeça desta região (o que ficou esperando nela continua à frente da posição); se era a 1ª (o começo), a posição fica.
      if (cmds.length < tamanhoMaximo) pos.depois = null;
      else if (pediuCom !== null) pos.depois = pediuCom;
      return tratadas;
    }
    const ultimo = cmds[cmds.length - 1].id;
    // No teto, não pede a página que não vai tratar (o laço antigo buscava uma a mais e a jogava fora): guarda a posição.
    if (tratadas >= max) {
      pos.depois = ultimo;
      return tratadas;
    }
    // Da 1ª página (o começo da lista) a varredura pula para onde o ciclo anterior parou, se ela está à frente.
    pediuCom = !usouAPosicao && pos.depois && pediuCom === null ? pos.depois : ultimo;
    usouAPosicao = true;
    cmds = await buscar(pediuCom);
  }
  // A busca não trouxe nada (a posição passou do fim ou o comando dela sumiu): a próxima volta começa do início.
  if (tratadas < max) pos.depois = null;
  return tratadas;
}

/**
 * Grava o texto se ele mudou e devolve o que ficou GRAVADO (IMP-R1-06, rodada 3, 30/11/2026). A espera da impressora era dada
 * por gravada mesmo quando a escrita no banco falhava (`.catch(() => {})` e a cópia "gravada" trocada assim mesmo): a escrita
 * nunca era repetida e, reiniciado o serviço, a espera recomeçava do zero (no minuto 21 a impressora ainda "aguardava"). Agora a
 * cópia só muda quando o banco confirma; a falha vai para `aoFalhar` e a próxima chamada tenta de novo.
 */
export async function gravarSeMudou({ texto, gravado, gravar, aoFalhar }) {
  if (texto === gravado) return gravado;
  try {
    await gravar(texto);
    return texto;
  } catch (e) {
    aoFalhar?.(e);
    return gravado;
  }
}

/**
 * Falha PASSAGEIRA do banco ou da conexão (IMP-R3-05, rodada 3, 30/11/2026): a 1ª gravação do trabalho de um comando devolveu
 * SQLSTATE 40001 (conflito de serialização) e o comando era confirmado como ERRO à nuvem — no ciclo seguinte, zero trabalhos e o
 * comando em erro para sempre. Estas falhas não dizem nada do comando: a gravação se repete (o id do trabalho vem do comando — a
 * repetição não duplica), e se ainda falhar o comando fica SEM confirmar (volta no próximo ciclo).
 */
const CODIGOS_PASSAGEIROS = new Set(['40001', '40P01', '55P03', '57014', '57P01', '57P02', '57P03', '53300', '08000', '08001', '08003', '08004', '08006']);
export function ehFalhaPassageira(e) {
  const codigo = String(e?.code ?? '');
  if (CODIGOS_PASSAGEIROS.has(codigo)) return true;
  if (['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE'].includes(codigo)) return true;
  return /Connection terminated|connection timeout|terminating connection/i.test(String(e?.message ?? ''));
}

/** Roda `fn` de novo na falha passageira (`esperasMs` entre as vezes); a outra falha, ou a última, sobe. */
export async function repetirSePassageira(fn, { esperasMs = [100, 400], dormir = (ms) => new Promise((ok) => setTimeout(ok, ms)) } = {}) {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= esperasMs.length || !ehFalhaPassageira(e)) throw e;
      await dormir(esperasMs[i]);
    }
  }
}

/** Quanto tempo um recibo de comando fica, no máximo, quando a confirmação à nuvem nunca entra (IMP-R1-05). */
export const PRAZO_RECIBO_MS = 35 * 24 * 60 * 60 * 1000;

/** Os recibos gravados (texto JSON `{ comandoId: ms }`) num Map; texto ruim = vazio. */
export function recibosDoTexto(texto) {
  const m = new Map();
  try {
    const o = JSON.parse(String(texto ?? ''));
    if (o && typeof o === 'object' && !Array.isArray(o)) {
      for (const [k, v] of Object.entries(o)) if (k && Number.isFinite(Number(v))) m.set(k, Number(v));
    }
  } catch {
    /* sem recibos gravados */
  }
  return m;
}

/** Os recibos em texto para gravar, sem os que passaram do prazo (tira do Map também). */
export function recibosParaTexto(recibos, agora, prazoMs = PRAZO_RECIBO_MS) {
  for (const [k, em] of [...recibos]) if (agora - em > prazoMs) recibos.delete(k);
  return JSON.stringify(Object.fromEntries(recibos));
}

/**
 * Antes de gravar o trabalho de um comando "imprimir" (IMP-R1-05): o que responder SEM gravar, ou null (segue para gravar).
 *  - o comando tem recibo (este servidor já o tratou; a confirmação à nuvem se perdeu) → ok, sem imprimir de novo;
 *  - sem recibo e com mais de 48 h → ERRO com o motivo: pode ter saído antes (por outra versão, antes do recibo existir), e a
 *    nuvem precisa saber que não saiu agora — nunca "executado" sem imprimir.
 */
export function antesDeGravarOComando({ comandoId, criadoEm, agora, recibos }) {
  if (comandoId && recibos?.has(String(comandoId))) return { ok: true, resultado: 'já tratado por este servidor (o mesmo comando, repetido): não imprime de novo' };
  if (comandoVelho(criadoEm, agora)) {
    return { ok: false, resultado: 'não impresso: o comando tem mais de 48 h e só chegou agora a este servidor (pode ter saído antes) — confira e mande de novo' };
  }
  return null;
}
/** No máximo tantas impressoras na lista que vai à nuvem (a nuvem também corta em 50). */
export const MAX_IMPRESSORAS_ESPERANDO = 50;

/** O id do trabalho de um comando para uma impressora: sempre o mesmo para o mesmo par (sem o comando: um id novo). */
export function idDoJobDoComando(comandoId, equipamentoId) {
  if (!comandoId) return randomUUID();
  const h = createHash('sha256').update(`regem-impressao-comando|${comandoId}|${equipamentoId}`).digest('hex');
  const variante = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variante}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * A resposta ao comando depois de tentar gravar o trabalho:
 *  • gravou → { ok: true, resultado: 'enfileirado' };
 *  • não gravou e a impressora existe → já estava na fila (o mesmo comando, repetido): { ok: true, … };
 *  • a impressora não existe aqui → { esperar: true } (sem confirmar) até o prazo; depois { ok: false, resultado: motivo }.
 * `vistoSemImpressora` guarda, por IMPRESSORA, desde quando ela falta aqui (Map; o chamador mantém entre ciclos). Passado o
 * prazo a anotação fica — o próximo comando dela também vira erro na hora — até ela chegar.
 */
export function respostaDoComandoImprimir({ gravou, impressoraExiste, equipamentoId, agora, vistoSemImpressora, prazoMs = PRAZO_IMPRESSORA_DESCER_MS }) {
  if (gravou || impressoraExiste) {
    vistoSemImpressora?.delete(equipamentoId);
    return gravou ? { ok: true, resultado: 'enfileirado' } : { ok: true, resultado: 'já estava na fila (o mesmo comando)' };
  }
  if (!vistoSemImpressora?.has(equipamentoId)) vistoSemImpressora?.set(equipamentoId, agora);
  const desde = vistoSemImpressora?.get(equipamentoId) ?? agora;
  if (agora - desde < prazoMs) return { esperar: true };
  return { ok: false, resultado: `a impressora do comando não chegou a este servidor em ${Math.round(prazoMs / 60000)} min — confira o cadastro e mande de novo` };
}

/**
 * As impressoras cujos comandos a nuvem deve deixar de fora AGORA: as que faltam aqui e ainda estão no prazo. Antes confere no
 * banco (`existe(id)`) — a que chegou pelo sincronismo sai da anotação e os comandos dela voltam no mesmo ciclo. A que passou do
 * prazo não vai na lista: os comandos dela chegam e viram erro com o motivo.
 */
export async function impressorasQueEsperam({ vistoSemImpressora, agora, existe, prazoMs = PRAZO_IMPRESSORA_DESCER_MS }) {
  const lista = [];
  for (const [id, desde] of [...vistoSemImpressora]) {
    let chegou = false;
    try { chegou = await existe(id); } catch { chegou = false; } // sem banco agora: segue esperando
    if (chegou) { vistoSemImpressora.delete(id); continue; }
    if (agora - desde < prazoMs && lista.length < MAX_IMPRESSORAS_ESPERANDO) lista.push(id);
  }
  return lista;
}

/**
 * O comando "imprimir" sem impressora ou sem texto (IMP-R4-09, rodada 4): era confirmado "executado" ("sem impressora ou sem
 * conteúdo") — a nuvem dava por feito e nada saía. Agora é ERRO com o motivo; com os dois, null (segue para gravar).
 */
export function faltaNoComandoImprimir(d) {
  if (d?.equipamentoId && d?.conteudo) return null;
  return { ok: false, resultado: `não impresso: o comando veio sem ${d?.equipamentoId ? 'o texto' : 'a impressora'} — confira e mande de novo` };
}

/**
 * As vias que a nuvem mandou no comando (revisão de 22/12/2026, achado 4: a regra "Onde cada documento sai" do papel do caixa —
 * "2 vias" — não chegava, e saía a quantidade do cadastro): um inteiro de 1 a 5 (o `VIAS_MAX` de `common/regras-impressao.ts`),
 * também em texto ("2"). Ausente, vazio ou fora disso: null — valem as do cadastro da impressora, como antes. Nunca recusa o
 * comando por causa das vias (V158: o comando da nuvem de outra versão manda o que manda).
 */
export function viasDoComando(d) {
  const bruto = d?.vias;
  if (typeof bruto !== 'number' && !(typeof bruto === 'string' && /^\s*\d+\s*$/.test(bruto))) return null;
  const n = Number(bruto);
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
}

const nomeDe = (a) => String(a?.nome ?? '').trim() || '(sem nome)';
const plural = (n, um, varios) => (n === 1 ? um : varios);

/**
 * A resposta do comando "testar impressora" (IMP-R4-09, rodada 4) depois de gravar as vias:
 *  • gravou alguma (ou ela já estava na fila — o mesmo comando, repetido) → ok, dizendo quantas e as desativadas que ficaram de
 *    fora;
 *  • a impressora pedida está aqui e DESATIVADA → erro: "ative e mande de novo" (o botão manda outro comando);
 *  • a impressora pedida existe aqui mas é de OUTRA loja → erro (este servidor só testa as da loja dele);
 *  • a impressora pedida ainda não desceu para este servidor → espera, como o "imprimir" (`respostaDoComandoImprimir`, 20 min);
 *  • "testar todas" e nenhuma ativa da loja → erro com o motivo.
 * `alvos` = as linhas de `SQL_TESTE_ALVOS` (com `ativo`); `existeForaDaLoja` só importa quando a pedida não veio nos alvos.
 */
export function respostaDoTeste({ soEsta, alvos, gravadas, jaNaFila, existeForaDaLoja, agora, vistoSemImpressora, prazoMs = PRAZO_IMPRESSORA_DESCER_MS }) {
  const lista = Array.isArray(alvos) ? alvos : [];
  const desativadas = lista.filter((a) => a?.ativo === false);
  if (gravadas + jaNaFila > 0) {
    if (soEsta) vistoSemImpressora?.delete(soEsta);
    const partes = [];
    if (gravadas) partes.push(`teste enfileirado em ${gravadas} impressora(s)`);
    if (jaNaFila) partes.push(`${jaNaFila} ${plural(jaNaFila, 'já estava', 'já estavam')} na fila (o mesmo comando, repetido): não imprime de novo`);
    if (desativadas.length) {
      partes.push(`${desativadas.length} ${plural(desativadas.length, 'desativada ficou', 'desativadas ficaram')} de fora (${desativadas.slice(0, 3).map(nomeDe).join(', ')})`);
    }
    return { ok: true, resultado: partes.join('; ') };
  }
  if (soEsta) {
    if (lista.length) {
      vistoSemImpressora?.delete(soEsta);
      return { ok: false, resultado: `não impresso: a impressora ${nomeDe(lista[0])} está desativada — ative em Equipamentos e mande o teste de novo` };
    }
    if (existeForaDaLoja) {
      vistoSemImpressora?.delete(soEsta);
      return { ok: false, resultado: 'não impresso: a impressora não é da loja deste servidor — mande o teste pela loja dela' };
    }
    return respostaDoComandoImprimir({ gravou: false, impressoraExiste: false, equipamentoId: soEsta, agora, vistoSemImpressora, prazoMs });
  }
  if (desativadas.length) {
    return { ok: false, resultado: `não impresso: nenhuma impressora ativa nesta loja (${desativadas.length} ${plural(desativadas.length, 'desativada', 'desativadas')}) — ative em Equipamentos e mande o teste de novo` };
  }
  return { ok: false, resultado: 'não impresso: nenhuma impressora cadastrada para a loja deste servidor — confira Equipamentos e mande o teste de novo' };
}

// ===== "Imprimir teste" numa etiquetadora pelo COMANDO da nuvem (IMP-R4-11, rodada 5) =====
// O teste que o Mister pede (`testar_impressora`) gravava sempre o texto de cupom: a Zebra (ZPL) e a Argox (EPL) recebiam 325 bytes
// começando com ESC @, enquanto o "Imprimir teste" de Equipamentos já mandava a etiqueta. Agora a MESMA escolha do painel —
// `ehDeEtiqueta` e `etiquetaDeTeste` de `producao-pedido/fila-impressao-regras.ts`, com `montarConteudoEtiqueta` de
// `etiqueta-validade/etiqueta-conteudo.ts` — roda aqui. O servidor da loja não carrega o TypeScript da API, então a regra está
// copiada, e o `comando-imprimir-r5.spec.ts` compara as duas, texto a texto, nos modelos clássico e moderno (V74/V154): mudou lá,
// o teste reprova até mudar aqui.

const CAMPOS_PADRAO_ETIQUETA = [
  { campo: 'loja', visivel: true, negrito: false },
  { campo: 'produto', visivel: true, negrito: true },
  { campo: 'unidade', visivel: true, negrito: false },
  { campo: 'fabricacao', visivel: true, negrito: false },
  { campo: 'compra', visivel: false, negrito: false },
  { campo: 'status', visivel: true, negrito: false },
  { campo: 'validade', visivel: true, negrito: true },
  { campo: 'responsavel', visivel: false, negrito: false },
];

/** A impressora é dedicada a etiquetas? ZPL/EPL só imprimem etiqueta; a de bobina, quando só faz etiqueta (nem cupom nem produção). */
export function ehDeEtiqueta(imp) {
  const lingua = String(imp?.linguagemEtiqueta ?? 'escpos').toLowerCase();
  if (lingua === 'zpl' || lingua === 'epl') return true;
  return !!imp?.fazEtiqueta && !imp?.fazCupom && !imp?.fazProducao;
}

const dataBrEtq = (iso) => {
  if (!iso) return '—';
  const [y, m, d] = String(iso).slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
};
const limpoEtq = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const camposDaEtiqueta = (t) => (Array.isArray(t?.campos) && t.campos.length ? t.campos : CAMPOS_PADRAO_ETIQUETA);
function campoVisivel(campos, campo) {
  const c = campos.find((x) => x.campo === campo) ?? CAMPOS_PADRAO_ETIQUETA.find((x) => x.campo === campo);
  return c ? c.visivel !== false : false;
}

/** O texto da etiqueta de teste — o mesmo da API (`etiquetaDeTeste` → `montarConteudoEtiqueta`), com o modelo da empresa. */
export function etiquetaDeTeste(template, imp, hoje) {
  const t = template ?? null;
  const descricao = `TESTE REGEM - ${String(imp?.nome ?? 'etiquetadora').slice(0, 40)}`;
  const codigo = '123456789012';
  const campos = camposDaEtiqueta(t);
  const val = {
    loja: 'TESTE DE IMPRESSAO',
    produto: descricao,
    unidade: '',
    fabricacao: `Fabricacao: ${dataBrEtq(hoje)}`,
    compra: '',
    status: 'Status: TESTE',
    validade: `VALIDADE: ${dataBrEtq(hoje)}`,
    responsavel: '',
  };
  let cabecalho = `@ETIQUETA:${t?.tamanho ?? '40x40'}`;
  if (t?.modelo === 'moderno') {
    const carga = {
      m: 'moderno',
      produto: limpoEtq(descricao, 60),
      manip: hoje ? dataBrEtq(hoje) : '',
      validade: dataBrEtq(hoje),
      codigo: limpoEtq(codigo, 40),
      cod: t?.codigoTipo === 'nenhum' ? 'nenhum' : 'qr',
    };
    if (campoVisivel(campos, 'loja')) carga.loja = limpoEtq(val.loja, 40);
    if (campoVisivel(campos, 'status')) carga.status = limpoEtq('TESTE', 12);
    cabecalho += `;v=2;d=${Buffer.from(JSON.stringify(carga), 'utf8').toString('base64url')}`;
  }
  const linhas = [cabecalho];
  for (const c of campos) {
    if (c.visivel === false) continue;
    const texto = val[c.campo];
    if (!texto) continue;
    linhas.push(c.negrito ? `@B${texto}` : texto);
  }
  const tipo = t?.codigoTipo ?? 'code128';
  if (tipo === 'qr') linhas.push(`@QR:${codigo}`);
  else if (tipo && tipo !== 'nenhum') linhas.push(`@BARCODE:${tipo}:${codigo}`);
  else linhas.push(codigo);
  return linhas.join('\n');
}

/** Hoje (AAAA-MM-DD) no fuso da operação — o `hojeISO()` da API (V46/V144). */
export function hojeNaOperacao(quando = new Date()) {
  return quando.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
}

/** O modelo da etiqueta da empresa neste banco (sem a tabela ou a coluna — base antiga —: o padrão do montador, 40x40). */
export async function modeloDaEtiqueta(query, tenantId) {
  try {
    return (await query(SQL_MODELO_ETIQUETA, [tenantId])).rows[0] ?? null;
  } catch (e) {
    if (e?.code === '42P01' || e?.code === '42703') return null;
    throw e;
  }
}

/**
 * O TESTE PELO ÍCONE DA ESTAÇÃO (IMP-R6-06, rodada 6): o "Testar" da bandeja montava sempre um cupom de TEXTO — a Zebra e a Argox
 * recebiam ~190 bytes de ESC/POS (ESC @) e a estação respondia "Página de teste enviada", enquanto o painel e o Mister já mandavam a
 * etiqueta. Agora a MESMA escolha deles: a impressora dedicada a etiquetas (`ehDeEtiqueta`) recebe a etiqueta de teste com o modelo
 * da empresa (`etiquetaDeTeste`, a cópia comparada com a API); a de cupom, o teste de texto de sempre. `imp` = a impressora como a
 * batida da estação a traz (`linguagem`, `fazEtiqueta`, `fazCupom`, `fazProducao`); `modelo` = o `modeloEtiqueta` da batida (sem ele —
 * servidor antigo —, o padrão do montador, 40x40).
 */
export function conteudoDoTesteDaEstacao(imp, modelo, { estacao, maquina, quando = new Date() } = {}) {
  const comoNoPainel = {
    nome: imp?.nome ?? null,
    linguagemEtiqueta: imp?.linguagemEtiqueta ?? imp?.linguagem ?? null,
    fazEtiqueta: imp?.fazEtiqueta,
    fazCupom: imp?.fazCupom,
    fazProducao: imp?.fazProducao,
  };
  if (ehDeEtiqueta(comoNoPainel)) return etiquetaDeTeste(modelo ?? null, comoNoPainel, hojeNaOperacao(quando));
  const hora = quando.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  return [
    '@CB TESTE DE IMPRESSAO',
    `@C ${estacao || 'Estacao de impressao'}`,
    `Impressora: ${imp?.nome ?? '(sem nome)'}`,
    `PC: ${maquina ?? ''}`,
    `Hora: ${hora}`,
    '',
  ].join('\n');
}

/** O texto da via de teste mandada pela nuvem (o mesmo de antes). */
export function conteudoDoTeste(p, quando = new Date()) {
  const linha = '-'.repeat(Number(p?.largura) === 58 ? 32 : 48);
  return [
    '*** TESTE REGEM (via nuvem) ***',
    linha,
    `Impressora: ${p?.nome ?? '(sem nome)'}`,
    `Destino: ${p?.host ? `${p.host}:${p.porta ?? 9100}` : '(impressora do Windows)'}`,
    quando.toLocaleString('pt-BR'),
    linha,
    'Se leu isto, a impressora esta OK.',
  ].join('\n');
}

/**
 * O COMANDO "TESTAR IMPRESSORA" NO SERVIDOR DA LOJA (IMP-R4-08 e IMP-R4-09, rodada 4, 30/11/2026). Só as impressoras DESTA loja
 * (e as sem loja) — as de outra loja descem para cá pela config da rede e, aqui, o IP delas é outro aparelho. O id de cada via
 * vem do comando e da impressora (`idDoJobDoComando`): o comando que volta (a confirmação se perdeu) não grava outra via. O
 * comando com recibo (já tratado aqui) não grava nada; o de mais de 48 h (pela hora da nuvem) sem recibo vira erro.
 * `query(sql, params)` → { rows, rowCount } (o pool do servidor). Devolve { ok, resultado } ou { esperar: true }.
 */
export async function enfileirarTesteDoComando({ query, minha, soEsta, comandoId, criadoEm, agora, recibos, vistoSemImpressora, quando = new Date() }) {
  const antes = antesDeGravarOComando({ comandoId, criadoEm, agora, recibos });
  if (antes) return antes;
  const { rows } = await query(SQL_TESTE_ALVOS, [minha ?? null, soEsta ?? null]);
  let gravadas = 0;
  let jaNaFila = 0;
  // A etiquetadora recebe a ETIQUETA de teste com o modelo da empresa (IMP-R4-11, rodada 5) — lido uma vez por empresa.
  const modelos = new Map();
  const modeloDe = async (tenantId) => {
    if (!modelos.has(tenantId)) modelos.set(tenantId, await modeloDaEtiqueta(query, tenantId));
    return modelos.get(tenantId);
  };
  for (const p of rows) {
    if (p.ativo === false) continue;
    const conteudo = ehDeEtiqueta(p) ? etiquetaDeTeste(await modeloDe(p.tenant_id), p, hojeNaOperacao(quando)) : conteudoDoTeste(p, quando);
    const r = await query(SQL_TESTE_INSERIR, [idDoJobDoComando(comandoId, p.id), p.tenant_id, p.unidade_id ?? null, p.id, conteudo]);
    if (r.rowCount) gravadas++;
    else jaNaFila++;
  }
  const existeForaDaLoja = soEsta && !rows.length ? (await query(SQL_IMPRESSORA_EXISTE, [soEsta])).rowCount > 0 : false;
  return respostaDoTeste({ soEsta, alvos: rows, gravadas, jaNaFila, existeForaDaLoja, agora, vistoSemImpressora });
}

/**
 * A resposta do comando "imprimir DANFE" (IMP-R4-09, rodada 4). A DANFE não tem como ser pedida de novo na tela (a nota sai
 * uma vez, pela emissão): sem impressora de cupom ATIVA na loja, o comando ESPERA (sem confirmar) até 20 min — ativar ou cadastrar
 * a impressora nesse tempo resolve —, contados por COMANDO (`semDestinoDesde`, Map id → ms); depois, erro com o motivo.
 *  • sem o texto → erro (não há o que esperar);
 *  • `jaNaFila` (a DANFE desta venda, ou deste comando, já está aqui) → ok, sem gravar outra;
 *  • gravou → ok.
 */
//
// Rodada 5 (IMP-R4-09): o início da espera ficava só na MEMÓRIA e saía no erro — o serviço reiniciado no minuto 19 recomeçava os
// 20 min, e a confirmação do erro que se perdia fazia o comando voltar a esperar. Agora o início fica GRAVADO (o `sync-daemon`
// guarda `semDestinoDesde` no sync_state, `danfe_esperando`) e, passado o prazo, o desfecho é FIXO: o erro se repete a cada
// entrega até a nuvem aceitar a confirmação (só então o `sync-daemon` tira a anotação) — nem a impressora ativada depois do
// prazo muda a resposta já dada.
//
// Rodada 6 (IMP-R6-05, resíduo do IMP-R4-09): o desfecho era RECALCULADO a cada entrega pela hora deste PC — o erro dado aos 21
// min, a confirmação perdida, uma impressora ativada e o relógio acertado para o minuto 10: a mesma ordem voltava como sucesso e
// imprimia. Agora o erro dado fica ANOTADO com o comando (`chaveDoErroDaDanfe`, gravado no sync_state junto da espera) e vale por
// estar anotado, não pela hora, até a nuvem aceitar a confirmação (`esquecerDanfeDoComando`).
/** A chave do desfecho (erro) já dado à DANFE de um comando, no mesmo Map da espera (IMP-R6-05). */
export const chaveDoErroDaDanfe = (comandoId) => `erro:${String(comandoId ?? '')}`;
/** A nuvem aceitou a confirmação: tira a espera e o desfecho do comando. true = havia algo (o chamador grava). */
export function esquecerDanfeDoComando(semDestinoDesde, comandoId) {
  const espera = semDestinoDesde?.delete(String(comandoId ?? '')) ?? false;
  const desfecho = semDestinoDesde?.delete(chaveDoErroDaDanfe(comandoId)) ?? false;
  return espera || desfecho;
}
export function respostaDaDanfe({ temConteudo, alvo, gravou, jaNaFila, comandoId, agora, semDestinoDesde, prazoMs = PRAZO_IMPRESSORA_DESCER_MS }) {
  const chave = String(comandoId ?? '');
  if (!temConteudo) return { ok: false, resultado: 'não impresso: o comando da DANFE veio sem o texto' };
  const erro = {
    ok: false,
    resultado: `não impresso: nenhuma impressora de cupom ativa nesta loja em ${Math.round(prazoMs / 60000)} min — ative ou cadastre uma em Equipamentos (a DANFE desta nota não sai sozinha depois)`,
  };
  // O erro já dado (IMP-R6-05): fica até a nuvem aceitar a confirmação, com qualquer hora no relógio deste PC.
  const darErro = () => {
    semDestinoDesde?.set(chaveDoErroDaDanfe(chave), agora);
    return erro;
  };
  if (semDestinoDesde?.has(chaveDoErroDaDanfe(chave))) return erro;
  if (jaNaFila) {
    semDestinoDesde?.delete(chave);
    return { ok: true, resultado: 'DANFE já estava na fila' };
  }
  const anotado = semDestinoDesde?.get(chave);
  if (Number.isFinite(anotado) && agora - anotado >= prazoMs) return darErro(); // o desfecho decidido (fica até a nuvem confirmar)
  if (alvo) {
    semDestinoDesde?.delete(chave);
    return gravou ? { ok: true, resultado: 'DANFE enfileirada' } : { ok: true, resultado: 'DANFE já estava na fila' };
  }
  if (!Number.isFinite(anotado)) semDestinoDesde?.set(chave, agora);
  const desde = semDestinoDesde?.get(chave) ?? agora;
  if (agora - desde < prazoMs) return { esperar: true };
  return darErro();
}

/**
 * O COMANDO "IMPRIMIR" NO SERVIDOR DA LOJA (etiqueta de validade, ordem de produção, via de etapa do KDS e o teste de etiquetadora
 * feitos na nuvem) — saiu do `sync-daemon.mjs` para ter teste (rodada 5). Antes de gravar: sem impressora/texto é erro; recibo e
 * 48 h (`antesDeGravarOComando`). Rodada 5 (IMP-R4-09): a impressora DESATIVADA ou de OUTRA loja não recebe o trabalho — o comando
 * respondia "enfileirado" e o trabalho ficava na fila de um equipamento desativado; agora é ERRO com o motivo (o teste já recusava
 * o mesmo destino). O trabalho DESTE comando já na fila (gravado antes de desativarem) segue "já estava na fila".
 * `agora` = a hora da NUVEM (as 48 h); `agoraLocal` = a deste PC (a espera da impressora que ainda não desceu).
 */
//
// Rodada 6 (IMP-R6-01, resíduo do IMP-R4-09): a gravação recusava a impressora DESATIVADA e, ANTES da consulta que explicava o
// porquê, o cadastro a reativava: a explicação via "ativa e da loja" e respondia "já estava na fila (o mesmo comando)" — o recibo
// guardava o comando como tratado, a nuvem dava por feito e a fila ficava VAZIA. Agora sucesso só com o trabalho NA FILA (gravado
// agora ou achado pelo id do comando); a impressora que ficou ativa e da loja entre as duas instruções faz a gravação se repetir (o
// id vem do comando: não duplica) e, se o cadastro mudar a cada volta, o comando fica SEM confirmar (`esperar`) — volta no ciclo
// seguinte, nunca "feito" com a fila vazia.
/** Quantas vezes a gravação do comando "imprimir" se repete quando o cadastro da impressora muda no meio (IMP-R6-01). */
export const VOLTAS_DO_COMANDO_IMPRIMIR = 3;
export async function enfileirarImprimirDoComando({ query, minha, dados, comandoId, criadoEm, agora, agoraLocal = Date.now(), recibos, vistoSemImpressora }) {
  const d = dados;
  const falta = faltaNoComandoImprimir(d);
  if (falta) return falta;
  const antes = antesDeGravarOComando({ comandoId, criadoEm, agora, recibos });
  if (antes) return antes;
  const id = idDoJobDoComando(comandoId, d.equipamentoId);
  const base = { equipamentoId: d.equipamentoId, agora: agoraLocal, vistoSemImpressora };
  for (let volta = 1; volta <= VOLTAS_DO_COMANDO_IMPRIMIR; volta++) {
    const r = await query(SQL_JOB_DO_COMANDO, [
      d.equipamentoId, minha ?? null, d.pedidoId ?? null, d.comandaId ?? null, String(d.via || 'producao'), String(d.conteudo), id,
      viasDoComando(d),
    ]);
    if (r.rowCount) return respostaDoComandoImprimir({ ...base, gravou: true, impressoraExiste: true });
    // O trabalho DESTE comando já está na fila (a repetição, ou gravado por outro no meio): só aqui é "já estava na fila".
    if ((await query(SQL_JOB_EXISTE, [id])).rowCount) return respostaDoComandoImprimir({ ...base, gravou: false, impressoraExiste: true });
    const imp = (await query(SQL_IMPRESSORA_DO_COMANDO, [d.equipamentoId])).rows[0];
    if (!imp) return respostaDoComandoImprimir({ ...base, gravou: false, impressoraExiste: false });
    const daLoja = !minha || imp.unidade_id == null || String(imp.unidade_id) === String(minha);
    if (imp.ativo === false || !daLoja) {
      vistoSemImpressora?.delete(d.equipamentoId);
      if (imp.ativo === false) {
        return { ok: false, resultado: `não impresso: a impressora ${nomeDe(imp)} está desativada — ative em Equipamentos (ou escolha outra) e mande de novo` };
      }
      return { ok: false, resultado: `não impresso: a impressora ${nomeDe(imp)} não é da loja deste servidor — mande pela loja dela` };
    }
    // Ativa e da loja AGORA, sem o trabalho na fila: o cadastro mudou entre a gravação e esta consulta — grava de novo.
  }
  return { esperar: true, motivo: 'o cadastro da impressora mudou durante a gravação — o comando volta no próximo ciclo' };
}

/**
 * O id do trabalho da DANFE de um comando (IMP-R4-08, rodada 5): só o COMANDO — nunca a impressora de agora. A DANFE sem comanda
 * vai para a impressora de cupom PADRÃO; com o id "comando + impressora", trocar a padrão entre a 1ª entrega e a repetição (a
 * confirmação à nuvem se perdeu) dava outro id e outra DANFE. Com o id só do comando, o destino fica o do 1º aceite.
 */
export function idDaDanfeDoComando(comandoId) {
  return idDoJobDoComando(comandoId, 'danfe');
}

/**
 * O COMANDO "IMPRIMIR DANFE" NO SERVIDOR DA LOJA (saiu do `sync-daemon.mjs` para ter teste — rodada 5). A impressora: a que
 * imprimiu o cupom desta venda; senão uma de cupom da loja (a padrão primeiro) — `SQL_DANFE_ALVO`. Não grava outra DANFE quando:
 *  • o comando tem RECIBO (este servidor já o tratou; a confirmação à nuvem se perdeu);
 *  • a comanda já tem DANFE na fila;
 *  • o trabalho DESTE comando já está na fila (id só do comando — IMP-R4-08), impresso ou não, mesmo com a padrão trocada.
 * `query(sql, params)` → { rows, rowCount }. Devolve { ok, resultado } ou { esperar: true } (`respostaDaDanfe`).
 */
//
// Rodada 6 (IMP-R6-04, resíduo do IMP-R4-08): a DANFE gravada pela versão ANTERIOR tinha o id "comando + impressora" e a
// conferência dela usava a impressora de AGORA — impressa na Caixa 1, a confirmação perdida, o servidor atualizado e a padrão
// trocada para a Caixa 2: a mesma ordem gravava a 2ª DANFE (pendente na Caixa 2). Agora o id antigo é conferido com CADA impressora
// que já tem DANFE na fila deste servidor (`idsAntigosDaDanfe`) — a do 1º aceite, qualquer que seja a padrão de agora.
/** Os ids que a versão anterior daria à DANFE deste comando: comando + cada impressora com DANFE na fila daqui (IMP-R6-04). */
export async function idsAntigosDaDanfe(query, comandoId) {
  if (!comandoId) return [];
  const { rows } = await query(SQL_IMPRESSORAS_COM_DANFE, []);
  return rows.map((r) => idDoJobDoComando(comandoId, r.id));
}
export async function enfileirarDanfeDoComando({ query, minha, dados, comandoId, agora, semDestinoDesde, recibos }) {
  const conteudo = dados?.conteudo;
  if (!conteudo) return respostaDaDanfe({ temConteudo: false, comandoId, agora, semDestinoDesde });
  if (comandoId && recibos?.has(String(comandoId))) {
    semDestinoDesde?.delete(String(comandoId));
    return { ok: true, resultado: 'já tratado por este servidor (o mesmo comando, repetido): não imprime de novo' };
  }
  // O erro já dado (IMP-R6-05): nada se consulta nem grava — vale até a nuvem aceitar a confirmação.
  if (semDestinoDesde?.has(chaveDoErroDaDanfe(comandoId))) return respostaDaDanfe({ temConteudo: true, comandoId, agora, semDestinoDesde });
  const comandaId = dados?.comandaId ?? null;
  const antigos = await idsAntigosDaDanfe(query, comandoId);
  const jaNaFila = (await query(SQL_JOB_EXISTE, [idDaDanfeDoComando(comandoId)])).rowCount > 0
    || (antigos.length ? (await query(SQL_ALGUM_JOB_EXISTE, [antigos])).rowCount > 0 : false)
    || (comandaId ? (await query(SQL_DANFE_JA_NA_FILA, [comandaId])).rowCount > 0 : false);
  if (jaNaFila) return respostaDaDanfe({ temConteudo: true, jaNaFila: true, comandoId, agora, semDestinoDesde });
  // Passado o prazo, o desfecho (erro) já foi dado: nada se grava — nem com a impressora que apareceu depois (IMP-R4-09, rodada 5).
  const anotado = semDestinoDesde?.get(String(comandoId));
  if (Number.isFinite(anotado) && agora - anotado >= PRAZO_IMPRESSORA_DESCER_MS) {
    return respostaDaDanfe({ temConteudo: true, alvo: null, comandoId, agora, semDestinoDesde });
  }
  const alvo = (await query(SQL_DANFE_ALVO, [comandaId, minha ?? null])).rows[0]?.id ?? null;
  const gravou = alvo
    ? (await query(SQL_DANFE_DO_COMANDO, [alvo, minha ?? null, comandaId, conteudo, idDaDanfeDoComando(comandoId), [...antigos, idDoJobDoComando(comandoId, alvo)]])).rowCount > 0
    : false;
  return respostaDaDanfe({ temConteudo: true, alvo, gravou, comandoId, agora, semDestinoDesde });
}
