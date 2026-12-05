// REGRAS PURAS DA TELA "SERVIDOR LOCAL" (Configurações › Servidor local) — auditoria dos serviços do edge, rodada 2
// (29/11/2026). Ficam aqui, sem React nem API, para o `check:servidor-local` provar cada uma:
//   EDGE-R2-10 — o acompanhamento de "Instalar agora"/"Reverter" só aceita o progresso DESTA tentativa (rodada 3: pelo id da
//                tentativa; sem ele, a leitura de antes e a transição nova);
//   EDGE-R2-14 — disco sem medição não é "0 MB" nem acende o aviso de falta de espaço;
//   EDGE-R2-15 — leitura que falhou não é "nenhum servidor instalado" (V37: "não li" ≠ "vazio");
//   EDGE-R3-07 — o agendamento da atualização no fuso da LOJA, com o fuso escrito.

/** Abaixo disto o Postgres e o backup começam a falhar (o mesmo corte da tela e do console). */
export const DISCO_BAIXO_MB = 2048;

/** O espaço livre MEDIDO, em MB; null quando não houve medição (null, ausente, vazio) — nunca 0. */
export function discoMedido(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Falta espaço? Só com um número medido. */
export function discoBaixo(v: unknown): boolean {
  const d = discoMedido(v);
  return d !== null && d < DISCO_BAIXO_MB;
}

export type ProgressoDaTela = { fase?: string | null; ts?: string | null; tentativa?: string | null } | null | undefined;
export type SituacaoDaTentativa = 'aguardando' | 'em_curso' | 'ok' | 'erro' | 'interrompida';

/** O relógio do PowerShell grava o `ts` com fração de segundo; a folga cobre o arredondamento do mesmo relógio. */
const FOLGA_MS = 2000;

/**
 * A tentativa que a tela acompanha (EDGE-R2-10).
 *  • `tentativa` — o id que a API devolveu no pedido (servidor novo); o progresso traz o id de quem o gravou.
 *  • `pedidoEm` — a hora do servidor no pedido (null = servidor antigo, ou acompanhando uma que já estava rodando).
 *  • `antes` — o progresso que a tela tinha na mão ao pedir (a leitura anterior); null = acompanhando uma em curso.
 *  • `viuEmCurso` — esta tentativa já foi vista andando (baixando/instalando) desde o pedido.
 */
export type Acompanhamento = {
  tentativa: string | null;
  pedidoEm: string | null;
  antes: { fase?: string | null; ts?: string | null } | null;
  viuEmCurso: boolean;
  /** A versão instalada quando a tela pediu (rodada 4): mudou = a troca aconteceu, mesmo sem a tela ter visto a fase do meio. */
  versaoAntes?: string | null;
  /** O que foi pedido (para a mensagem); null = acompanhando uma que já rodava. */
  tipo?: 'instalar' | 'reverter' | null;
};

/** Acompanhando uma execução que JÁ estava rodando (outra aba, agendamento): o desfecho dela vale. */
export const ACOMPANHAR_A_QUE_RODA: Acompanhamento = { tentativa: null, pedidoEm: null, antes: null, viuEmCurso: true };

const porFase = (fase: string): SituacaoDaTentativa =>
  fase === 'ok' || fase === 'erro' || fase === 'interrompida' ? fase : 'em_curso';
const TERMINAIS = new Set<SituacaoDaTentativa>(['ok', 'erro']);

/**
 * Em que pé está a tentativa que a tela acompanha. Com o id da tentativa dos dois lados, só o progresso DELA conta. Sem o id
 * (servidor antigo, ou o script antigo que ainda não grava o id — a atualização roda o script já instalado, ERR-253): o
 * progresso igual ao que a tela tinha ao pedir não conta, o gravado antes do pedido não conta, e o DESFECHO (ok/erro) só é
 * anunciado depois de esta tentativa ter sido vista andando — a transição nova. Antes (rodada 2), o `ok` da instalação
 * anterior gravado 1,5 s antes do pedido (dentro da folga) liberava "Instalar agora", e com um servidor que não devolve a
 * hora do pedido o `ok` de um dia antes encerrava a nova no primeiro segundo.
 */
export function situacaoDaTentativa(p: ProgressoDaTela, a: Acompanhamento, versaoAgora?: string | null): SituacaoDaTentativa {
  // EDGE-R2-10 (parcial da rodada 3, corrigido na rodada 4): com o atualizador antigo (sem o id), a conexão caiu 60 s durante a
  // instalação e, ao voltar, o servidor já informava o desfecho NOVO; sem a fase do meio, a tela esperava a "transição nova" e
  // anunciava "a atualização não começou" depois de 90 s. Agora: a versão instalada mudou desde o pedido = a troca aconteceu;
  // e o desfecho gravado DEPOIS da hora do pedido (o mesmo relógio do servidor) é desta tentativa, visto andando ou não.
  const mudou = !!(a.versaoAntes && versaoAgora && versaoAgora !== a.versaoAntes);
  if (!p?.fase) return mudou ? 'ok' : 'aguardando';
  if (a.tentativa && p.tentativa) return p.tentativa === a.tentativa ? porFase(p.fase) : 'aguardando';
  const igualAoAntes = !!(a.antes?.fase && a.antes.fase === p.fase && (a.antes.ts ?? null) === (p.ts ?? null));
  if (mudou) return igualAoAntes ? 'ok' : porFase(p.fase);
  if (igualAoAntes) return 'aguardando';
  const sit = porFase(p.fase);
  if (a.pedidoEm) {
    const desde = Date.parse(a.pedidoEm);
    const ts = p.ts ? Date.parse(p.ts) : NaN;
    if (Number.isFinite(desde) && (!Number.isFinite(ts) || ts < desde - FOLGA_MS)) return 'aguardando';
    if (TERMINAIS.has(sit) && Number.isFinite(desde) && Number.isFinite(ts) && ts > desde) return sit;
  }
  if (sit !== 'em_curso' && !a.viuEmCurso) return 'aguardando';
  return sit;
}

/**
 * Nenhum sinal conclusivo em 90 s. Se a conexão com o servidor CAIU durante a espera, o desfecho pode ter passado sem a tela
 * ver: "não deu para confirmar" (indeterminado), nunca "não começou" (EDGE-R2-10, rodada 4).
 */
export function mensagemSemSinal(a: Acompanhamento, caiuNaEspera: boolean): string {
  const oQue = a.tipo === 'reverter' ? 'a reversão' : 'a atualização';
  if (caiuNaEspera)
    return `Não deu para confirmar como terminou ${oQue}: a conexão com o servidor caiu enquanto ele trabalhava. Confira a versão instalada acima; se não mudou, tente de novo.`;
  const Oque = oQue.charAt(0).toUpperCase() + oQue.slice(1);
  return `${Oque} não começou (nenhum sinal em 90 segundos). Tente de novo; se repetir, fale com o suporte do Regem.`;
}

/**
 * EDGE-R4-07: o agendamento é da versão agendada. Se a distribuição tirou essa versão (ou pôs outra no lugar), ele não vai
 * instalar nada — a tela avisa e o "Cancelar agendamento" funciona sem versão disponível. null = sem aviso (ou agendamento
 * antigo, sem a versão).
 */
export function avisoDoAgendamento(st: { agendadaPara?: unknown; agendadaVersao?: unknown; disponivel?: unknown; ultima?: unknown } | null | undefined): string | null {
  if (!st?.agendadaPara || typeof st.agendadaVersao !== 'string' || !st.agendadaVersao) return null;
  const v = st.agendadaVersao;
  if (!st.disponivel) return `A versão ${v} não está mais disponível para esta loja: este agendamento não vai instalar nada. Cancele o agendamento.`;
  if (typeof st.ultima === 'string' && st.ultima && st.ultima !== v)
    return `A versão agendada (${v}) saiu; a disponível agora é a ${st.ultima}. Este agendamento não vai instalá-la: cancele e agende de novo.`;
  return null;
}

// ===== O FUSO DA LOJA NO AGENDAMENTO (EDGE-R3-07) =====
// "Instalar às 04h" era lido no fuso do NAVEGADOR: a loja em Manaus com o PC em São Paulo agendava às 03h de Manaus e as
// telas confirmavam "04:00". Agora a tela manda o horário de parede (sem fuso) e o servidor o lê no fuso CADASTRADO da loja
// (`fuso` no status); o campo e a confirmação mostram o horário nesse fuso, com o nome dele.

/** O fuso da loja que o servidor informa; servidor antigo (sem o campo) ou fuso que o navegador não conhece: São Paulo. */
export function fusoDaTela(fuso: unknown): string {
  if (typeof fuso !== 'string' || !fuso.trim()) return 'America/Sao_Paulo';
  try {
    new Intl.DateTimeFormat('pt-BR', { timeZone: fuso });
    return fuso;
  } catch {
    return 'America/Sao_Paulo';
  }
}

// Os nomes dos fusos do Brasil com acento (o identificador IANA vem sem).
const CIDADE_DO_FUSO: Record<string, string> = {
  Sao_Paulo: 'São Paulo', Belem: 'Belém', Maceio: 'Maceió', Cuiaba: 'Cuiabá', Araguaina: 'Araguaína', Santarem: 'Santarém',
  Eirunepe: 'Eirunepé', Noronha: 'Fernando de Noronha',
};

/** O nome do fuso para quem lê ("horário de Manaus"). */
export function nomeDoFuso(fuso: string): string {
  const ultimo = fuso.split('/').pop() ?? fuso;
  return `horário de ${CIDADE_DO_FUSO[ultimo] ?? ultimo.replace(/_/g, ' ')}`;
}

const doisDigitos = (n: number) => String(n).padStart(2, '0');

/** As partes do relógio de parede de um instante num fuso. */
function partes(t: number, fuso: string): { y: number; mo: number; d: number; h: number; mi: number } {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: fuso, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  const p: Record<string, number> = {};
  for (const x of f.formatToParts(new Date(t))) if (x.type !== 'literal') p[x.type] = Number(x.value);
  return { y: p.year, mo: p.month, d: p.day, h: p.hour === 24 ? 0 : p.hour, mi: p.minute };
}

/**
 * O valor inicial do campo (`AAAA-MM-DDTHH:mm`): hoje às `h:m` NO FUSO DA LOJA, ou amanhã se já passou lá.
 */
export function proximoHorarioNaLoja(agora: number, fuso: string, h: number, m = 0): string {
  const p = partes(agora, fuso);
  let dia = Date.UTC(p.y, p.mo - 1, p.d, 12);
  if (p.h * 60 + p.mi >= h * 60 + m) dia += 86_400_000;
  const d = new Date(dia);
  return `${d.getUTCFullYear()}-${doisDigitos(d.getUTCMonth() + 1)}-${doisDigitos(d.getUTCDate())}T${doisDigitos(h)}:${doisDigitos(m)}`;
}

/** Um instante como a loja o lê ("30/11, 04:00"). */
export function horaNaLoja(iso: string, fuso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '—';
  return new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: fuso });
}

export type CartaoDoServidor = 'saude' | 'atualizacao' | 'restaurar';
export type Verificacao = { nome: string; cartao: CartaoDoServidor; atencao: boolean };

/** As verificações do resumo do topo, a partir das três leituras (null = não lida ou não se aplica). */
export function verificacoesDoServidor(srv: any, atu: any, rest: any): Verificacao[] {
  const v: Verificacao[] = [];
  if (srv?.instalado) {
    const b = srv.backup ?? null;
    const horas = Number(b?.horas);
    v.push({ nome: 'Servidor online', cartao: 'saude', atencao: !srv.online });
    v.push({ nome: 'Backup', cartao: 'saude', atencao: !b || b.ok === false || (b?.horas != null && Number.isFinite(horas) && horas > 48) });
    v.push({ nome: 'Espaço livre', cartao: 'saude', atencao: discoBaixo(srv.discoLivreMb) });
    if (srv.precisaManutencao) v.push({ nome: 'Manutenção', cartao: 'saude', atencao: true });
  }
  if (atu) v.push({ nome: 'Versão do servidor', cartao: 'atualizacao', atencao: !!atu.disponivel || !!atu.versaoAtualRecolhida || atu.progresso?.fase === 'erro' });
  if (rest) v.push({ nome: 'Restauração', cartao: 'restaurar', atencao: !!rest.erro && !rest.restaurando && !rest.solicitado });
  return v;
}

/** O resumo do topo: o resultado das leituras e QUAIS falharam (não lidas ≠ sem servidor). */
export type ResumoDoServidor = { lista: Verificacao[]; naoLidas: string[] };

/** A frase do topo da tela. `null` = ainda conferindo. */
export function textoDoResumo(r: ResumoDoServidor | null): string {
  if (r === null) return 'Conferindo o servidor…';
  const { lista, naoLidas } = r;
  if (!lista.length && naoLidas.length) return `Não deu para conferir o servidor agora (sem resposta: ${naoLidas.join(', ')}).`;
  if (!lista.length) return 'Nenhum servidor local instalado nesta empresa.';
  const atencao = lista.filter((x) => x.atencao);
  const falta = naoLidas.length ? ` · não deu para ler: ${naoLidas.join(', ')}` : '';
  return `${lista.length - atencao.length} de ${lista.length} verificações em dia${atencao.length ? ` · pede atenção: ${atencao.map((x) => x.nome).join(', ')}` : ''}${falta}`;
}

// ===== O RESUMO PELA MESMA LEITURA DOS CARTÕES (EDGE-R1-63, auditoria do Edge, rodada 1 do prompt único) =====
// O topo lia a saúde, a atualização e a restauração UMA vez ao abrir; os cartões seguiam lendo (a restauração a cada 10 s). Com a
// restauração falhando no intervalo seguinte (disco cheio), o cartão mostrava a falha, o topo continuava "5 de 5" e o filtro
// "Pede atenção" ESCONDIA o cartão. Agora cada cartão manda a leitura que o pintou e o topo e o filtro saem dela.

/** Uma leitura de um cartão para o resumo: o que veio, ou a falha (não lida). */
export type LeituraDoCartao = { ok: true; valor: unknown } | { ok: false };
export type ChaveDaLeitura = 'saude' | 'atualizacao' | 'restauracao';
export type LeiturasDoServidor = Partial<Record<ChaveDaLeitura, LeituraDoCartao>>;

const NOME_DA_LEITURA: Record<ChaveDaLeitura, string> = { saude: 'saúde do servidor', atualizacao: 'atualização', restauracao: 'restauração' };

/** As leituras que o resumo espera: a saúde sempre; no servidor da loja, a atualização; e a restauração só para o presidente. */
export function leiturasDoResumo(noEdge: boolean, presidente: boolean): ChaveDaLeitura[] {
  return ['saude', ...(noEdge ? (['atualizacao'] as const) : []), ...(noEdge && presidente ? (['restauracao'] as const) : [])];
}

/** O resumo pela leitura ATUAL de cada cartão; null enquanto falta alguma das esperadas ("Conferindo o servidor…"). */
export function resumoDasLeituras(l: LeiturasDoServidor, esperadas: ChaveDaLeitura[]): ResumoDoServidor | null {
  if (esperadas.some((k) => !l[k])) return null;
  const valor = (k: ChaveDaLeitura) => {
    const x = esperadas.includes(k) ? l[k] : undefined;
    return x && x.ok ? x.valor : null;
  };
  const naoLidas = esperadas.filter((k) => l[k]?.ok === false).map((k) => NOME_DA_LEITURA[k]);
  return { lista: verificacoesDoServidor(valor('saude'), valor('atualizacao'), valor('restauracao')), naoLidas };
}
