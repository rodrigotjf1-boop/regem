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

// ===== A CÓPIA (BACKUP) E A MEDIÇÃO — auditoria do edge, R1 do prompt único (04/12/2026) =====
//   EDGE-R1-58 — a cópia que a última execução gravou e sumiu (ou ficou vazia) não é "em dia": o servidor manda o motivo;
//   EDGE-R1-59 — a idade da cópia pela DATA dela, agora (a da batida congelava: "1 h" com a cópia de 72 h); medição velha =
//                atenção "sem notícia do servidor desde …" (decisão do dono, a recomendada);
//   EDGE-R1-73 — "hoje/ontem" e a hora no fuso da LOJA (o do navegador trocava o dia).

/** Cópia mais velha que isto pede atenção (o mesmo corte do console e do vigia). */
export const BACKUP_VELHO_HORAS = 48;
/** Sem medição nova há mais que isto = desatualizada (o mesmo corte do servidor, `MEDICAO_VELHA_MS`). */
export const MEDICAO_VELHA_MS = 10 * 60_000;

// EDGE-R1-122/86/85 (auditoria do Edge, PDF 345cb252, frente G): 'corrompida' (a cópia não casa com a soma gravada com ela) e
// 'nao_verificada' (o pg_restore não a conferiu) pedem atenção; a data da última TENTATIVA e a da conferência de integridade
// vêm à parte da data da cópia confirmada; a cópia de antes da soma ('sem_soma') não é "em dia" — é "sem medição" (V153).
export type MotivoDoBackup = 'nunca' | 'falhou' | 'ausente' | 'vazio' | 'ilegivel' | 'corrompida' | 'nao_verificada' | 'velha' | null;
export type SituacaoDoBackup = {
  atencao: boolean;
  motivo: MotivoDoBackup;
  /** A data da última cópia confirmada (null = nenhuma conhecida). */
  em: string | null;
  horas: number | null;
  mb: number | null;
  /** A medição está velha: o que aparece é a última que chegou (`medidoEm`). */
  semNoticia: boolean;
  medidoEm: string | null;
  /** EDGE-R1-86: como a cópia foi conferida — pela soma ou só pelo tamanho ('sem_soma'); null = o servidor não diz (antigo). */
  integridade: 'conferida' | 'sem_soma' | null;
  /** EDGE-R1-86: quando a soma da cópia foi conferida pela última vez. */
  verificadaEm: string | null;
  /** EDGE-R1-122: quando foi a última tentativa (sucesso ou falha) — à parte da data da cópia confirmada. */
  tentativaEm: string | null;
};

const instanteValido = (v: unknown): number | null => {
  if (typeof v !== 'string' || !v) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
};

/** A situação da cópia no cartão e no resumo do topo — `agoraMs` = a hora da leitura (fora do primeiro render, V35). */
export function situacaoDoBackup(srv: any, agoraMs: number): SituacaoDoBackup {
  const b = srv?.backup ?? null;
  const tEm = instanteValido(b?.em);
  const horasLidas = b?.horas === null || b?.horas === undefined || b?.horas === '' ? null : Number(b.horas);
  // A idade pela data, contada agora (o painel pode ficar aberto); sem a data, a que veio.
  const horas = tEm !== null ? Math.max(0, Math.round((agoraMs - tEm) / 36e5)) : Number.isFinite(horasLidas) ? horasLidas : null;
  const mb = b?.mb === null || b?.mb === undefined || b?.mb === '' || !Number.isFinite(Number(b.mb)) ? null : Number(b.mb);
  const med = srv?.medicao ?? null;
  const tMed = instanteValido(med?.em);
  const semNoticia = !!med && (!!med.desatualizada || tMed === null || agoraMs - tMed > MEDICAO_VELHA_MS);
  const problema = b?.problema;
  const motivo: MotivoDoBackup = !b
    ? 'nunca'
    : problema === 'ausente' || problema === 'vazio' || problema === 'ilegivel' || problema === 'corrompida' || problema === 'nao_verificada'
      ? problema
      : b.ok === false
        ? 'falhou'
        : horas !== null && horas > BACKUP_VELHO_HORAS
          ? 'velha'
          : null;
  const integridade = tEm !== null && (b?.integridade === 'conferida' || b?.integridade === 'sem_soma') ? b.integridade : null;
  return {
    atencao: motivo !== null || semNoticia,
    motivo,
    em: tEm !== null ? b.em : null,
    horas,
    mb,
    semNoticia,
    medidoEm: tMed !== null ? med.em : null,
    integridade,
    verificadaEm: integridade === 'conferida' && instanteValido(b?.verificadaEm) !== null ? b.verificadaEm : null,
    tentativaEm: instanteValido(b?.tentativaEm) !== null ? b.tentativaEm : null,
  };
}

/**
 * O estado da verificação "Backup" (V74: o mesmo no cartão e no topo): pede atenção pela regra da cópia (`situacaoDoBackup`);
 * a cópia confirmada só pelo tamanho, sem a soma de integridade (EDGE-R1-86: feita antes da soma), é "sem medição" — a
 * integridade dela não foi medida; o servidor antigo (que não diz) segue como antes.
 */
export function estadoDoBackup(sit: Pick<SituacaoDoBackup, 'atencao' | 'integridade'>): EstadoDaVerificacao {
  return sit.atencao ? 'atencao' : sit.integridade === 'sem_soma' ? 'sem_medicao' : 'em_dia';
}

/** O dia e a hora de `t` no fuso `fuso`, e quantos dias (de calendário, lá) ele está antes de `agoraMs`. */
function diaNaLoja(t: number, fuso: string, agoraMs: number): { dias: number; data: string; hora: string; ano: number } {
  const p = partes(t, fuso);
  const a = partes(agoraMs, fuso);
  return {
    dias: Math.round((Date.UTC(a.y, a.mo - 1, a.d) - Date.UTC(p.y, p.mo - 1, p.d)) / 86_400_000),
    data: `${doisDigitos(p.d)}/${doisDigitos(p.mo)}`,
    hora: `${doisDigitos(p.h)}:${doisDigitos(p.mi)}`,
    ano: p.y,
  };
}

/** "hoje às 23:00" · "ontem às 23:00" · "há 3 dias (01/12 às 03:00)" · "01/10/2026" — sempre no fuso `fuso` (EDGE-R1-73). */
export function quandoNaLoja(iso: unknown, fuso: string, agoraMs: number): string | null {
  const t = instanteValido(iso);
  if (t === null) return null;
  const d = diaNaLoja(t, fuso, agoraMs);
  if (d.dias <= 0) return `hoje às ${d.hora}`;
  if (d.dias === 1) return `ontem às ${d.hora}`;
  if (d.dias < 30) return `há ${d.dias} dias (${d.data} às ${d.hora})`;
  return `${d.data}/${d.ano}`;
}

/** "hoje às 04:00" · "ontem às 04:00" · "01/12 às 04:00" — o "desde quando", no fuso `fuso`. */
export function desdeNaLoja(iso: unknown, fuso: string, agoraMs: number): string | null {
  const t = instanteValido(iso);
  if (t === null) return null;
  const d = diaNaLoja(t, fuso, agoraMs);
  if (d.dias <= 0) return `hoje às ${d.hora}`;
  if (d.dias === 1) return `ontem às ${d.hora}`;
  return `${d.data}${d.dias >= 300 ? `/${d.ano}` : ''} às ${d.hora}`;
}

/** A frase da medição velha (EDGE-R1-59): na nuvem, "sem notícia do servidor"; no próprio servidor, "sem medição nova". */
export function textoSemNoticia(sit: Pick<SituacaoDoBackup, 'medidoEm'>, fuso: string, agoraMs: number, fonte?: unknown): string {
  const quando = sit.medidoEm ? desdeNaLoja(sit.medidoEm, fuso, agoraMs) : null;
  if (fonte === 'servidor_local')
    return quando
      ? `Sem medição nova do servidor desde ${quando} — o que aparece aqui é dessa medição. Confira se o serviço de sincronização está ligado.`
      : 'Este servidor ainda não fez nenhuma medição. Confira se o serviço de sincronização está ligado.';
  return quando
    ? `Sem notícia do servidor desde ${quando} — o que aparece aqui é a última medição que ele mandou.`
    : 'Ainda não chegou nenhuma medição deste servidor.';
}

export type CartaoDoServidor = 'saude' | 'atualizacao' | 'restaurar';
/**
 * EDGE-R1-114 (auditoria do Edge, PDF 345cb252): cada verificação tem TRÊS estados — em dia, pede atenção ou sem medição (V153:
 * "não medido" ≠ "ok"). Antes era só `atencao`: o disco sem medição contava como "em dia" (o topo "3 de 3" e o cartão "Está tudo
 * em dia" ao lado de "Medição indisponível"). `atencao` fica (= estado 'atencao') para quem só pergunta isso.
 */
export type EstadoDaVerificacao = 'em_dia' | 'atencao' | 'sem_medicao';
export type Verificacao = { nome: string; cartao: CartaoDoServidor; atencao: boolean; estado?: EstadoDaVerificacao };

/** O estado de uma verificação (a de formato antigo, só com `atencao`, vale como em dia ou pede atenção). */
export function estadoDaVerificacao(v: Pick<Verificacao, 'atencao' | 'estado'>): EstadoDaVerificacao {
  return v.estado ?? (v.atencao ? 'atencao' : 'em_dia');
}

const verificacao = (nome: string, cartao: CartaoDoServidor, estado: EstadoDaVerificacao): Verificacao => ({
  nome,
  cartao,
  estado,
  atencao: estado === 'atencao',
});

/**
 * EDGE-R1-109: a leitura da saúde vale como "agora" por até isto — o cartão relê a cada minuto (com a aba visível) e, passado
 * isto sem uma leitura nova, "servidor online" deixa de ser afirmado (vira "sem medição": a última leitura conhecida, sem sinal).
 */
export const LEITURA_DA_SAUDE_VALE_MS = 2 * 60_000;
/** De quanto em quanto o cartão da saúde relê (com a aba visível — V102). */
export const INTERVALO_DA_SAUDE_MS = 60_000;

/**
 * As verificações da saúde — a MESMA regra no cartão e no resumo do topo (V74). `agoraMs` = o instante ATUAL (EDGE-R1-109: com o
 * painel aberto, a idade da medição e da cópia conta até agora, não até a leitura); `lidoEmMs` = quando a leitura chegou (sem
 * ela, a leitura conta como de agora).
 *  • Servidor online: `online === false` pede atenção; `online === true` só vale com a leitura recente; sem leitura recente ou
 *    sem o campo, sem medição;
 *  • Backup: a regra da cópia e da medição velha (`situacaoDoBackup`, EDGE-R1-58/59);
 *  • Espaço livre: sem número medido = sem medição (nunca "0 MB" nem "em dia" — EDGE-R2-14 e EDGE-R1-114);
 *  • Manutenção: só aparece quando pedida.
 */
export function verificacoesDaSaude(srv: any, agoraMs: number, lidoEmMs?: number | null): Verificacao[] {
  if (!srv?.instalado) return [];
  const leituraVelha = typeof lidoEmMs === 'number' && Number.isFinite(lidoEmMs) && agoraMs - lidoEmMs > LEITURA_DA_SAUDE_VALE_MS;
  const v: Verificacao[] = [
    verificacao('Servidor online', 'saude', srv.online === false ? 'atencao' : srv.online === true && !leituraVelha ? 'em_dia' : 'sem_medicao'),
    // A mesma regra do cartão (EDGE-R1-58/59): idade pela data, a cópia que sumiu e a medição velha pedem atenção; a cópia
    // sem a soma de integridade fica sem medição (EDGE-R1-86).
    verificacao('Backup', 'saude', estadoDoBackup(situacaoDoBackup(srv, agoraMs))),
    verificacao('Espaço livre', 'saude', discoMedido(srv.discoLivreMb) === null ? 'sem_medicao' : discoBaixo(srv.discoLivreMb) ? 'atencao' : 'em_dia'),
  ];
  if (srv.precisaManutencao) v.push(verificacao('Manutenção', 'saude', 'atencao'));
  return v;
}

/** O selo do cartão: online (leitura recente), offline (o servidor disse) ou sem leitura recente — o mesmo estado da verificação. */
export function seloDoServidor(lista: Verificacao[]): 'online' | 'offline' | 'sem_leitura' {
  const e = lista.find((x) => x.nome === 'Servidor online');
  const estado = e ? estadoDaVerificacao(e) : 'sem_medicao';
  return estado === 'em_dia' ? 'online' : estado === 'atencao' ? 'offline' : 'sem_leitura';
}

/**
 * A conclusão do cartão da saúde (EDGE-R1-114): "Está tudo em dia" SÓ com todas as verificações em dia; com alguma sem medição e
 * nenhuma pedindo atenção, o que falta medir. Antes o cartão confirmava "tudo em dia" com o disco sem medição e com o servidor
 * offline (o selo dizia offline e o topo pedia atenção).
 */
export function conclusaoDaSaude(lista: Verificacao[]): { tudoEmDia: boolean; atencao: string[]; semMedicao: string[] } {
  const de = (e: EstadoDaVerificacao) => lista.filter((x) => estadoDaVerificacao(x) === e).map((x) => x.nome);
  const atencao = de('atencao');
  const semMedicao = de('sem_medicao');
  return { tudoEmDia: lista.length > 0 && !atencao.length && !semMedicao.length, atencao, semMedicao };
}

/**
 * As verificações do resumo do topo, a partir das três leituras (null = não lida ou não se aplica). `saudeLidaEm` = quando a
 * leitura da saúde chegou (EDGE-R1-109).
 */
export function verificacoesDoServidor(srv: any, atu: any, rest: any, agoraMs: number = Date.now(), saudeLidaEm?: number | null): Verificacao[] {
  const v: Verificacao[] = verificacoesDaSaude(srv, agoraMs, saudeLidaEm);
  if (atu)
    v.push(verificacao('Versão do servidor', 'atualizacao', atu.disponivel || atu.versaoAtualRecolhida || atu.progresso?.fase === 'erro' ? 'atencao' : 'em_dia'));
  if (rest) v.push(verificacao('Restauração', 'restaurar', rest.erro && !rest.restaurando && !rest.solicitado ? 'atencao' : 'em_dia'));
  return v;
}

/** O resumo do topo: o resultado das leituras e QUAIS falharam (não lidas ≠ sem servidor). */
export type ResumoDoServidor = { lista: Verificacao[]; naoLidas: string[] };

/** A frase do topo da tela. `null` = ainda conferindo. Em dia = SÓ as em dia (a sem medição não conta — EDGE-R1-114). */
export function textoDoResumo(r: ResumoDoServidor | null): string {
  if (r === null) return 'Conferindo o servidor…';
  const { lista, naoLidas } = r;
  if (!lista.length && naoLidas.length) return `Não deu para conferir o servidor agora (sem resposta: ${naoLidas.join(', ')}).`;
  if (!lista.length) return 'Nenhum servidor local instalado nesta empresa.';
  const nomes = (e: EstadoDaVerificacao) => lista.filter((x) => estadoDaVerificacao(x) === e).map((x) => x.nome);
  const emDia = nomes('em_dia').length;
  const atencao = nomes('atencao');
  const semMedicao = nomes('sem_medicao');
  const falta = naoLidas.length ? ` · não deu para ler: ${naoLidas.join(', ')}` : '';
  return (
    `${emDia} de ${lista.length} verificações em dia` +
    (atencao.length ? ` · pede atenção: ${atencao.join(', ')}` : '') +
    (semMedicao.length ? ` · sem medição: ${semMedicao.join(', ')}` : '') +
    falta
  );
}

// ===== O RESUMO PELA MESMA LEITURA DOS CARTÕES (EDGE-R1-63, auditoria do Edge, rodada 1 do prompt único) =====
// O topo lia a saúde, a atualização e a restauração UMA vez ao abrir; os cartões seguiam lendo (a restauração a cada 10 s). Com a
// restauração falhando no intervalo seguinte (disco cheio), o cartão mostrava a falha, o topo continuava "5 de 5" e o filtro
// "Pede atenção" ESCONDIA o cartão. Agora cada cartão manda a leitura que o pintou e o topo e o filtro saem dela.

/** Uma leitura de um cartão para o resumo: o que veio (e quando chegou — EDGE-R1-109), ou a falha (não lida). */
export type LeituraDoCartao = { ok: true; valor: unknown; em?: number } | { ok: false };
export type ChaveDaLeitura = 'saude' | 'atualizacao' | 'restauracao';
export type LeiturasDoServidor = Partial<Record<ChaveDaLeitura, LeituraDoCartao>>;

const NOME_DA_LEITURA: Record<ChaveDaLeitura, string> = { saude: 'saúde do servidor', atualizacao: 'atualização', restauracao: 'restauração' };

/** As leituras que o resumo espera: a saúde sempre; no servidor da loja, a atualização; e a restauração só para o presidente. */
export function leiturasDoResumo(noEdge: boolean, presidente: boolean): ChaveDaLeitura[] {
  return ['saude', ...(noEdge ? (['atualizacao'] as const) : []), ...(noEdge && presidente ? (['restauracao'] as const) : [])];
}

/**
 * O resumo pela leitura ATUAL de cada cartão; null enquanto falta alguma das esperadas ("Conferindo o servidor…"). `agoraMs` = o
 * instante atual (EDGE-R1-109: a idade conta até agora, com a hora em que a leitura da saúde chegou).
 */
export function resumoDasLeituras(l: LeiturasDoServidor, esperadas: ChaveDaLeitura[], agoraMs: number = Date.now()): ResumoDoServidor | null {
  if (esperadas.some((k) => !l[k])) return null;
  const lida = (k: ChaveDaLeitura) => {
    const x = esperadas.includes(k) ? l[k] : undefined;
    return x && x.ok ? x : null;
  };
  const naoLidas = esperadas.filter((k) => l[k]?.ok === false).map((k) => NOME_DA_LEITURA[k]);
  const saude = lida('saude');
  return {
    lista: verificacoesDoServidor(saude?.valor ?? null, lida('atualizacao')?.valor ?? null, lida('restauracao')?.valor ?? null, agoraMs, saude?.em ?? null),
    naoLidas,
  };
}
