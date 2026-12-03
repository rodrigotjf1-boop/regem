// Tela de senhas (Cozinha em estações, entrega 4) — o que a TV e a gaveta de ajustes usam sem React:
//  · as faixas dos ajustes, iguais às do servidor (`backend/src/modules/tela-senhas/tela-senhas.regras.ts`) — o
//    `npm run check:tela-senhas` compara os dois arquivos;
//  · as cores da TV (sempre fundo branco, com a logo e o nome da loja);
//  · o relógio pelo servidor, a senha que acabou de ficar pronta e a credencial da TV.

/** Minutos da senha em Pronto, na ordem do seletor. 0 = "até o balcão entregar". */
export const TEMPOS_PRONTO_MIN = [2, 5, 10, 15, 20, 30, 0] as const;
export const TEMPO_PRONTO_PADRAO = 10;
export const SOM_PADRAO = true;

/** Tamanho das letras, em %: de 60 a 160, de 10 em 10. */
export const TAMANHO_MIN = 60;
export const TAMANHO_MAX = 160;
export const TAMANHO_PASSO = 10;
export const TAMANHO_PADRAO = 100;
export const CAMPOS_TAMANHO = ['pronto', 'preparando', 'titulos'] as const;
export type CampoTamanho = (typeof CAMPOS_TAMANHO)[number];
export type Tamanhos = Record<CampoTamanho, number>;
export const TAMANHOS_PADRAO: Tamanhos = { pronto: TAMANHO_PADRAO, preparando: TAMANHO_PADRAO, titulos: TAMANHO_PADRAO };

/** Como cada faixa de tamanho aparece na gaveta. */
export const ROTULO_TAMANHO: Record<CampoTamanho, string> = {
  pronto: 'Senhas em Pronto',
  preparando: 'Senhas em Preparando',
  titulos: 'Nome da loja e títulos',
};

export const rotuloTempo = (m: number) => (m === 0 ? 'Até o balcão entregar' : `${m} minutos`);

type AjustesDaGaveta = { tamanhos: Tamanhos; prontoMin: number; som: boolean };
type CorpoDosAjustes = { tamanhos?: Partial<Tamanhos>; prontoMin?: number; som?: boolean };
/**
 * Só os campos que mudaram desde a leitura da gaveta (auditoria do KDS, rodada 2, KDS-R1-32): mandar tudo desfazia o
 * que outra aba salvou no meio-tempo — a aba que mudou só o aviso devolvia o tempo antigo por cima do novo. Os TAMANHOS
 * também, um a um (o servidor junta aos de agora): a aba que mudou "Preparando" devolvia o "Pronto" que a outra mudou.
 */
export function soOQueMudou(lido: AjustesDaGaveta, agora: AjustesDaGaveta): CorpoDosAjustes {
  const corpo: CorpoDosAjustes = {};
  const tamanhos: Partial<Tamanhos> = {};
  for (const c of CAMPOS_TAMANHO) if (agora.tamanhos[c] !== lido.tamanhos[c]) tamanhos[c] = agora.tamanhos[c];
  if (Object.keys(tamanhos).length) corpo.tamanhos = tamanhos;
  if (agora.prontoMin !== lido.prontoMin) corpo.prontoMin = agora.prontoMin;
  if (agora.som !== lido.som) corpo.som = agora.som;
  return corpo;
}

/**
 * Depois de salvar (KDS-R1-32): a gaveta continua aberta, e a base da comparação (`lido`) E o que ela mostra passam a ser
 * o que o SERVIDOR devolveu — o que as TVs usam agora, com o que outra aba salvou no meio-tempo. Antes só a base mudava:
 * o seletor seguia com o tempo velho, o botão ficava ligado e o 2º salvar devolvia o tempo antigo por cima do novo.
 */
export function depoisDeSalvar(
  resposta: { tamanhos?: unknown; prontoMin?: unknown; som?: unknown } | null | undefined,
  enviado: AjustesDaGaveta,
): AjustesDaGaveta {
  const t = resposta?.tamanhos && typeof resposta.tamanhos === 'object' ? (resposta.tamanhos as Record<string, unknown>) : {};
  const tamanhos = { ...enviado.tamanhos };
  for (const c of CAMPOS_TAMANHO) if (typeof t[c] === 'number') tamanhos[c] = t[c] as number;
  return {
    tamanhos,
    prontoMin: typeof resposta?.prontoMin === 'number' ? resposta.prontoMin : enviado.prontoMin,
    som: typeof resposta?.som === 'boolean' ? resposta.som : enviado.som,
  };
}

/**
 * O que a gaveta MOSTRA depois de salvar (rodada 4, KDS-R4-08): salvou Pronto 10→15 e, com a resposta a caminho, desmarcou o
 * som — o retorno religava o som, desligava o Salvar e dizia "salvos" (só o tempo tinha ido). Agora, campo a campo: o que a
 * pessoa mudou DEPOIS do clique fica como ela deixou (e segue "ainda não salvo"); o resto passa a ser o gravado. A base da
 * comparação é sempre o gravado (`depoisDeSalvar`). O mesmo padrão da Impressão (`edicao-durante-gravacao.ts`).
 */
export function gavetaDepoisDaGravacao(
  naHora: AjustesDaGaveta,
  agora: AjustesDaGaveta,
  gravado: AjustesDaGaveta,
): { mostrar: AjustesDaGaveta; mudouDurante: boolean } {
  const tamanhos = { ...gravado.tamanhos };
  let mudouDurante = false;
  for (const c of CAMPOS_TAMANHO) {
    if (agora.tamanhos[c] !== naHora.tamanhos[c]) {
      tamanhos[c] = agora.tamanhos[c];
      mudouDurante = true;
    }
  }
  const prontoMin = agora.prontoMin !== naHora.prontoMin ? agora.prontoMin : gravado.prontoMin;
  const som = agora.som !== naHora.som ? agora.som : gravado.som;
  if (agora.prontoMin !== naHora.prontoMin || agora.som !== naHora.som) mudouDurante = true;
  return { mostrar: { tamanhos, prontoMin, som }, mudouDurante };
}

/**
 * As cores da TV: sempre fundo branco (decisão do dono, 21/10). O verde de Pronto é escuro o bastante para o texto
 * branco da senha que acabou de ficar pronta, e o cinza de Preparando se lê sobre o chip (medidos no check:tela-senhas).
 */
export const TEMA_TV = {
  fundo: '#FFFFFF',
  tinta: '#0F2230',
  fraco: '#5B6B79',
  linha: '#E1E6EC',
  chip: '#F1F4F7',
  ok: '#0B7A3E',
  okSuave: '#E3F4EA',
  sobreOk: '#FFFFFF',
  marca: '#0F2230', // fundo das iniciais quando a loja não tem logo
  erro: '#B4231C', // a mensagem de erro do pareamento (o mesmo vermelho do KDS claro)
  acao: '#E2A340', // o botão "Parear esta TV" (dourado do Regem)
  sobreAcao: '#0F2230',
} as const;

export interface SenhaTv {
  id: string;
  senha: number;
  prefixo: string | null;
}
export interface SenhaProntaTv extends SenhaTv {
  prontoEm: string;
  saiEm: string | null;
}
export interface QuadroTv {
  agora: string;
  /** O fuso da loja (`unidade.timezone`); a hora do cabeçalho sai nele (KDS-R1-34). Servidor antigo: ausente. */
  fuso?: string;
  tela: { id: string; nome: string };
  loja: { nome: string; logoRef: string | null; logoEmoji: string | null };
  ajustes: { tamanhos: Tamanhos; prontoMin: number; som: boolean };
  preparando: SenhaTv[];
  pronto: SenhaProntaTv[];
  /** Quantas páginas o quadro tem no servidor (rodada 4, KDS-R1-13); servidor antigo: ausente = uma. */
  paginas?: number;
  pagina?: number;
  /** A revisão do quadro INTEIRO (rodada 5, KDS-R5-01): só se juntam páginas da mesma. Servidor antigo: ausente. */
  revisao?: string;
}

/**
 * Quantas páginas tem o quadro que a página 0 anunciou (servidor antigo, sem `paginas`: uma). TODAS (auditoria do KDS, rodada
 * 1 do prompt único, KDS-R1-42): havia um teto de 20 páginas aqui e no servidor — com 10.001 senhas em Preparando o servidor
 * anunciava 21 e a TV montava só as 10.000 primeiras (e o servidor devolvia a página 0 de novo no lugar da 21ª). A TV lê até a
 * última anunciada, na mesma leitura, e cada página confere a `revisao` da 0 (KDS-R5-01): a leitura segue para a página
 * seguinte só enquanto o quadro é o mesmo.
 */
export function paginasDoQuadro(r: { paginas?: unknown } | null | undefined): number {
  const n = Number(r?.paginas);
  return Number.isSafeInteger(n) && n > 1 ? n : 1;
}
/**
 * As páginas do quadro numa leitura só (rodada 4, KDS-R1-13): a 0 manda o resto (a hora, a loja, os ajustes) e as colunas
 * se juntam na ordem das páginas, sem repetir senha (o quadro pode ter mudado entre uma página e a outra).
 */
export function juntarPaginasDoQuadro(paginas: readonly QuadroTv[]): QuadroTv {
  const [primeira, ...resto] = paginas;
  const prep = new Map<string, SenhaTv>();
  const pront = new Map<string, SenhaProntaTv>();
  for (const p of [primeira, ...resto]) {
    for (const s of p.preparando ?? []) if (!prep.has(s.id)) prep.set(s.id, s);
    for (const s of p.pronto ?? []) if (!pront.has(s.id)) pront.set(s.id, s);
  }
  return { ...primeira, preparando: [...prep.values()], pronto: [...pront.values()] };
}

/** Quantas vezes a TV refaz a leitura inteira quando o quadro muda entre as páginas (KDS-R5-01). */
export const TENTATIVAS_DO_RETRATO = 3;
/** Uma leitura do quadro inteiro, com os instantes de envio e chegada da página 0 (o relógio sai deles, KDS-R2-11). */
export interface RetratoDoQuadro {
  r: QuadroTv;
  enviado: number;
  recebido: number;
}
/**
 * Lê as páginas de UM retrato do quadro (auditoria do KDS, rodada 5, KDS-R5-01). Com 501 senhas prontas, o balcão entregava a
 * B-501 entre a página 0 e a 1: a TV juntava a 0 do quadro velho (com a B-501) e a 1 do recalculado (vazia, a B-1 tinha
 * subido para a 0) — mostrava a entregue, perdia a B-1 ainda pronta e, na leitura seguinte, a B-1 "chamava" de novo (som e
 * destaque). Agora cada página traz a `revisao` do quadro inteiro; página de outra revisão = o quadro mudou → refaz a leitura
 * desde a página 0. Mudou em todas as `TENTATIVAS_DO_RETRATO` (ou a leitura deixou de valer, `continuar`): null — a tela
 * fica como está, sem "sem conexão"; a própria mudança avisa a TV ("senhas:mudou") e traz outra leitura. Servidor antigo
 * (sem `revisao`): junta como antes. A falha de qualquer página é a falha da leitura (sobe a exceção).
 */
export async function lerRetratoDoQuadro(
  lerPagina: (pagina: number) => Promise<QuadroTv>,
  relogio: () => number = Date.now,
  continuar: () => boolean = () => true,
): Promise<RetratoDoQuadro | null> {
  for (let tentativa = 0; tentativa < TENTATIVAS_DO_RETRATO; tentativa++) {
    if (!continuar()) return null;
    const enviado = relogio();
    const r0 = await lerPagina(0);
    const recebido = relogio();
    const paginas: QuadroTv[] = [r0];
    let mudou = false;
    for (let p = 1; p < paginasDoQuadro(r0); p++) {
      if (!continuar()) return null;
      const rp = await lerPagina(p);
      if (rp?.revisao !== r0.revisao) {
        mudou = true;
        break;
      }
      paginas.push(rp);
    }
    if (!mudou) return { r: paginas.length > 1 ? juntarPaginasDoQuadro(paginas) : r0, enviado, recebido };
  }
  return null;
}

/** A diferença entre o relógio do servidor e o da TV, em ms: a TV tira a senha na hora certa mesmo com o relógio dela errado. */
export function desvioDoRelogio(agoraDoServidor: string, recebidoEm: number): number {
  const s = new Date(agoraDoServidor).getTime();
  return Number.isFinite(s) ? s - recebidoEm : 0;
}

// ── O relógio pela ida e volta (auditoria do KDS, rodada 2, KDS-R2-11). A TV marcava como "recebido" o instante em que
// PEDIA o quadro: com 8 s de atraso na ida, achava o servidor 8 s adiantado e tirava a senha de Pronto 8 s antes da hora.
// O `agora` do servidor foi lido em algum instante ENTRE o envio e a chegada da resposta (no relógio da TV), então o
// desvio fica entre `agora − chegada` e `agora − envio`. A TV usa o MENOR (a senha nunca sai antes da hora; no máximo
// fica a ida e volta a mais) e junta as leituras recentes: a faixa de cada uma estreita a das outras. ──

/** Uma leitura do relógio: a faixa do desvio (servidor − TV), em ms, e quando foi feita (relógio da TV). */
export interface AmostraDoRelogio {
  min: number;
  max: number;
  em: number;
}
/** Quanto tempo uma leitura do relógio vale para estreitar as próximas (o relógio da TV pode ter sido acertado depois). */
export const AMOSTRA_VALE_MS = 10 * 60_000;

/** A faixa do desvio por uma leitura: o `agora` do servidor, o instante do ENVIO e o da CHEGADA (relógio da TV). */
export function amostraDoRelogio(agoraDoServidor: string, enviadoEm: number, recebidoEm: number): AmostraDoRelogio | null {
  const s = new Date(agoraDoServidor).getTime();
  if (!Number.isFinite(s) || !Number.isFinite(enviadoEm) || !Number.isFinite(recebidoEm)) return null;
  const [ida, volta] = enviadoEm <= recebidoEm ? [enviadoEm, recebidoEm] : [recebidoEm, enviadoEm];
  return { min: s - volta, max: s - ida, em: volta };
}

/**
 * O desvio que a TV usa: o MENOR possível, juntando as leituras dos últimos 10 min (a maior das mínimas, sem passar da
 * menor das máximas). Se elas não se encaixam (o relógio da TV foi acertado no meio), vale só a mais nova. Sem leitura: 0.
 */
export function desvioPelasAmostras(amostras: readonly AmostraDoRelogio[], agoraLocal: number): number {
  const vivas = amostras.filter((a) => agoraLocal - a.em <= AMOSTRA_VALE_MS);
  if (!vivas.length) return amostras.length ? amostras[amostras.length - 1].min : 0;
  const piso = Math.max(...vivas.map((a) => a.min));
  const teto = Math.min(...vivas.map((a) => a.max));
  return piso <= teto ? piso : vivas[vivas.length - 1].min;
}

/**
 * O relógio que MEDE o tempo na TV (auditoria do KDS, rodada 6 — KDS-R6-07): monotônico. A B-1 ficava 2 min em Pronto; a
 * rede caiu depois da 1ª leitura e a hora civil do aparelho pulou 1 h para a frente (acerto do relógio, NTP, fuso): a TV
 * somava o desvio da última amostra à hora civil nova e escondia a B-1 no 1º segundo — o servidor ainda a mantinha aos 30,
 * 60 e 89 s; só voltava na reconexão. Agora o envio, a chegada, o "agora" da pintura e o "quem chama" saem do relógio da
 * página (`performance.timeOrigin + performance.now()`): a hora civil pode pular para a frente ou para trás e o tempo
 * transcorrido desde a última amostra do servidor continua certo; a amostra nova recalibra o desvio. Sem `performance`
 * (navegador antigo), a hora civil, como antes.
 */
export function relogioDaTv(
  perf: { timeOrigin?: number; now?: () => number } | undefined = typeof performance !== 'undefined' ? performance : undefined,
): number {
  if (perf && typeof perf.now === 'function' && typeof perf.timeOrigin === 'number' && Number.isFinite(perf.timeOrigin)) {
    const t = perf.timeOrigin + perf.now();
    if (Number.isFinite(t)) return t;
  }
  return Date.now();
}

// ── Duas leituras sobrepostas (auditoria do KDS, rodada 2, KDS-R2-08). A TV descartava a resposta VÁLIDA de uma leitura
// porque outra, pedida depois, já tinha saído — e se essa outra falhava, nada era aplicado: a senha que ficou pronta
// naquele intervalo sumia sem nunca aparecer nem tocar. Rodada 4 (KDS-R2-08 parcial): com leituras CONTÍNUAS, cada resposta
// voltando enquanto a seguinte já estava em voo, nenhuma entrava (as dez primeiras ficavam guardadas e só a 11ª, a do fim
// do fluxo, aparecia). Agora a resposta válida mais nova que já CHEGOU entra na hora, mesmo com leitura mais nova pendente;
// a resposta de uma leitura mais velha que a já aplicada continua descartada (V64 — comparar com a ÚLTIMA APLICADA). ──

export interface ControleDeLeituras<T> {
  ultima: number; // o número da leitura mais nova pedida
  aplicada: number; // o número da leitura cuja resposta está na tela
  ultimaFalhou: boolean; // a leitura mais nova já voltou com erro
  reserva: { seq: number; valor: T } | null; // resposta válida de uma leitura mais velha, guardada
  /**
   * Leituras até este número não valem mais (rodada 5, KDS-R5-02): a credencial mudou de GERAÇÃO (revogada, pareada de
   * novo) ou chegou um bloqueio (KDS desligado). Nem a resposta nem a falha delas mexem na tela.
   */
  barreira: number;
}
export function novoControleDeLeituras<T>(): ControleDeLeituras<T> {
  return { ultima: 0, aplicada: 0, ultimaFalhou: false, reserva: null, barreira: 0 };
}
/** Uma leitura vai sair: o número dela. */
export function pedirLeitura<T>(c: ControleDeLeituras<T>): number {
  c.ultima += 1;
  c.ultimaFalhou = false;
  return c.ultima;
}
/**
 * As leituras que já saíram deixam de valer (KDS-R5-02): a TV revogada abriu o pareamento, a TV foi pareada de novo (outra
 * credencial) ou o KDS foi desligado. A resposta autorizada que ainda estava em trânsito chegava DEPOIS do 401/403 e trazia
 * o quadro de volta — com a credencial já apagada, e a TV parava de ler. Só uma leitura que sair DEPOIS daqui pinta.
 */
export function invalidarLeiturasPendentes<T>(c: ControleDeLeituras<T>): void {
  c.barreira = c.ultima;
  c.reserva = null;
}
/** A leitura `seq` ainda vale (não ficou atrás de uma barreira)? */
export function leituraAindaVale<T>(c: ControleDeLeituras<T>, seq: number): boolean {
  return seq > c.barreira;
}
/** A leitura `seq` voltou com `valor`: o que aplicar na tela agora (ou null — ultrapassada por uma já aplicada). */
export function leituraVoltou<T>(c: ControleDeLeituras<T>, seq: number, valor: T): T | null {
  if (seq <= c.barreira) return null; // de antes de um bloqueio ou de outra credencial (KDS-R5-02)
  if (seq <= c.aplicada) return null; // a tela já mostra uma resposta mais nova
  // Mais nova que a da tela: entra JÁ, mesmo com uma leitura mais nova ainda em voo (KDS-R2-08, rodada 4) — a que voltar
  // depois substitui esta se for mais nova; se for mais velha, é descartada pela linha de cima.
  c.aplicada = seq;
  if (c.reserva && c.reserva.seq <= seq) c.reserva = null;
  return valor;
}
/** A leitura `seq` falhou: a resposta guardada a aplicar agora (ou null). */
export function leituraFalhou<T>(c: ControleDeLeituras<T>, seq: number): T | null {
  if (seq <= c.barreira) return null; // de antes de um bloqueio ou de outra credencial (KDS-R5-02)
  if (seq !== c.ultima) return null; // uma leitura mais velha falhou: a mais nova ainda vem
  c.ultimaFalhou = true;
  const r = c.reserva;
  if (r && r.seq > c.aplicada) {
    c.aplicada = r.seq;
    c.reserva = null;
    return r.valor;
  }
  return null;
}

/**
 * O que a TV faz quando a leitura do quadro falha (auditoria do KDS, rodada 2, KDS-R1-14; V70). Antes a falha de REDE na
 * primeira leitura levava à tela de parear — com a credencial guardada e sem tentar de novo: a TV já pareada pedia um
 * código novo depois de uma queda. Agora:
 *  · 401 `TERMINAL_REVOGADO` → esquece o pareamento e pede o código (a tela foi desconectada no Regem);
 *  · 403 → o KDS está desligado na loja (a TV diz isso e segue lendo);
 *  · qualquer outra falha (rede, servidor fora, 429, 401 "não reconhecida" — o servidor da loja recém-instalado ainda sem
 *    a TV) → guarda a credencial e tenta de novo: sem lista na tela, "reconectando"; com lista, ela fica, com o aviso.
 */
export type DepoisDaFalha = 'esquecer' | 'desligado' | 'reconectar' | 'manter';
export function depoisDaFalhaDaLeitura(status: number, code: string | undefined, temQuadro: boolean): DepoisDaFalha {
  if (status === 401 && code === 'TERMINAL_REVOGADO') return 'esquecer';
  if (status === 403) return 'desligado';
  return temQuadro ? 'manter' : 'reconectar';
}

/**
 * O que a TV faz com a FALHA da leitura `seq` — a decisão inteira da página (auditoria do KDS, rodada 5, KDS-R5-02), aqui
 * para o check provar as sequências (401 explícito, 403, falha de rede, sucesso atrasado):
 *  · leitura atrás da barreira (de outra credencial, ou de antes de um bloqueio) → 'ignorar': o 401 da credencial velha,
 *    voltando depois do pareamento novo, não apaga a credencial nova;
 *  · 401 `TERMINAL_REVOGADO` ou 403 → BLOQUEIO: vale venha de qual leitura vier (a revogação é definitiva; o desligado só
 *    sai com uma leitura POSTERIOR autorizada) e todas as leituras pendentes deixam de valer (`invalidarLeiturasPendentes`)
 *    — a resposta autorizada que ainda estava em trânsito não traz o quadro de volta;
 *  · outra falha → como antes (KDS-R2-08, V70): a guardada pode entrar; a falha de uma leitura mais velha não mexe na tela;
 *    a da mais nova decide entre "reconectar" (sem lista) e "manter" (com lista).
 */
export function falhaDaLeitura<T>(
  c: ControleDeLeituras<T>,
  seq: number,
  status: number,
  code: string | undefined,
  temQuadro: boolean,
): { acao: 'ignorar' | DepoisDaFalha; aplicar: T | null } {
  if (!leituraAindaVale(c, seq)) return { acao: 'ignorar', aplicar: null };
  const bloqueio = depoisDaFalhaDaLeitura(status, code, temQuadro);
  if (bloqueio === 'esquecer' || bloqueio === 'desligado') {
    invalidarLeiturasPendentes(c);
    return { acao: bloqueio, aplicar: null };
  }
  const aplicar = leituraFalhou(c, seq);
  if (seq !== c.ultima) return { acao: 'ignorar', aplicar }; // uma leitura mais velha falhou: a mais nova ainda vem
  return { acao: depoisDaFalhaDaLeitura(status, code, temQuadro || aplicar != null), aplicar };
}

/**
 * O que a página faz com UMA leitura: pintar, nada, o caminho da falha (com a resposta guardada, se houver) ou 'instavel' —
 * a leitura ainda valia, mas o quadro mudou entre as páginas em todas as tentativas (KDS-R6-06, `depoisDaLeituraInstavel`).
 */
export type ResultadoDaLeitura =
  | { acao: 'aplicar'; leitura: RetratoDoQuadro }
  | { acao: 'ignorar' }
  | { acao: 'instavel' }
  | { acao: DepoisDaFalha; erro: unknown; status: number; guardada: RetratoDoQuadro | null };

/**
 * Depois de uma leitura INSTÁVEL (auditoria do KDS, rodada 6 — KDS-R6-06): a TV abria com 501 senhas prontas e uma senha
 * entrava entre a página 0 e a 1 nas três tentativas; a leitura voltava sem quadro e a TV, ainda sem lista, ficava em
 * "Abrindo a tela de senhas…" para sempre — sem nova leitura e sem ouvir o tempo real (o descarte era tratado como o da
 * credencial trocada). Com quadro na tela, fica como está (o aviso "senhas:mudou" e a leitura de segurança trazem outro);
 * SEM quadro, a TV arma outra leitura e passa a ouvir os avisos. Os limites seguem: 3 tentativas por leitura, uma leitura a
 * cada `RECONECTAR_MS` da página; a leitura atrás de uma barreira (revogada, desligado, outra credencial) é 'ignorar', nunca
 * 'instavel'.
 */
export function depoisDaLeituraInstavel(temQuadro: boolean): 'manter' | 'tentar_de_novo' {
  return temQuadro ? 'manter' : 'tentar_de_novo';
}

/**
 * UMA leitura da TV, inteira (auditoria do KDS, rodada 5, KDS-R5-02): pede o número, lê o retrato do quadro (KDS-R5-01) —
 * parando se a leitura deixar de valer no meio — e decide pela resposta (`leituraVoltou`) ou pela falha (`falhaDaLeitura`).
 * A página só desenha o resultado; o check prova as sequências (401 explícito, 403, rede, sucesso atrasado) nesta função.
 * `motivoDoErro` tira o status e o `code` do erro (na página, do `ApiError`; o resto conta como falha de rede).
 */
export async function lerQuadroDaTv(
  c: ControleDeLeituras<RetratoDoQuadro>,
  lerPagina: (pagina: number) => Promise<QuadroTv>,
  motivoDoErro: (e: unknown) => { status: number; code?: string },
  temQuadro: () => boolean,
  relogio: () => number = Date.now,
): Promise<ResultadoDaLeitura> {
  const minha = pedirLeitura(c);
  try {
    const lida = await lerRetratoDoQuadro(lerPagina, relogio, () => leituraAindaVale(c, minha));
    // Sem retrato: atrás de uma barreira (a leitura deixou de valer) → 'ignorar'; ainda valendo → o quadro não parou de mudar
    // nas tentativas → 'instavel' (KDS-R6-06): a página decide se arma outra leitura.
    if (!lida) return leituraAindaVale(c, minha) ? { acao: 'instavel' } : { acao: 'ignorar' };
    const usar = leituraVoltou(c, minha, lida);
    return usar ? { acao: 'aplicar', leitura: usar } : { acao: 'ignorar' };
  } catch (e) {
    const { status, code } = motivoDoErro(e);
    const f = falhaDaLeitura(c, minha, status, code, temQuadro());
    if (f.acao === 'ignorar') return f.aplicar ? { acao: 'aplicar', leitura: f.aplicar } : { acao: 'ignorar' };
    return { acao: f.acao, erro: e, status, guardada: f.aplicar };
  }
}

/** "HH:MM" de um instante NO FUSO DA LOJA (KDS-R1-34): a TV com o relógio em UTC mostrava 02:30 às 23:30 da loja. */
export function horaNaLoja(instanteMs: number, fuso?: string | null): string {
  if (!Number.isFinite(instanteMs)) return '';
  const opcoes: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  try {
    return new Date(instanteMs).toLocaleTimeString('pt-BR', { ...opcoes, timeZone: fuso || 'America/Sao_Paulo' });
  } catch {
    return new Date(instanteMs).toLocaleTimeString('pt-BR', { ...opcoes, timeZone: 'America/Sao_Paulo' }); // fuso inválido
  }
}

/** A senha pronta ainda fica na tela? (`saiEm` null = até o balcão entregar.) */
export function aindaNaTela(s: SenhaProntaTv, agoraLocal: number, desvio: number): boolean {
  if (!s.saiEm) return true;
  const sai = new Date(s.saiEm).getTime();
  return !Number.isFinite(sai) || agoraLocal + desvio < sai;
}

/**
 * As senhas de Pronto que não estavam na leitura anterior — as que "chamam" (destaque e aviso sonoro). Na primeira
 * leitura nenhuma chama: a TV que acabou de ligar não apita pelas senhas que já estavam prontas.
 */
export function novasProntas(antes: readonly SenhaProntaTv[] | null, agora: readonly SenhaProntaTv[]): string[] {
  if (antes == null) return [];
  const ja = new Set(antes.map((s) => s.id));
  return agora.filter((s) => !ja.has(s.id)).map((s) => s.id);
}

/**
 * As que CHAMAM nesta resposta, contadas só entre as que ainda ficam na tela pelo relógio estimado do servidor — a MESMA
 * validade da pintura (`aindaNaTela`). Auditoria do KDS, rodada 3, KDS-R3-07: a B-901 tinha 1,3 s no instante do servidor e
 * a resposta chegou 4,8 s depois — o quadro já não a mostrava, mas a TV tocava 880/660 Hz por ela.
 */
export function chamamAgora(
  antes: readonly SenhaProntaTv[] | null,
  recebidas: readonly SenhaProntaTv[],
  agoraLocal: number,
  desvio: number,
): string[] {
  return novasProntas(
    antes,
    recebidas.filter((s) => aindaNaTela(s, agoraLocal, desvio)),
  );
}

/** Tamanhos vindos do servidor (ou de nada), com o padrão no que falta — a TV nunca desenha com um tamanho fora da faixa. */
export function tamanhosValidos(v: unknown): Tamanhos {
  const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  const t = { ...TAMANHOS_PADRAO };
  for (const c of CAMPOS_TAMANHO) {
    const n = o[c];
    if (typeof n === 'number' && Number.isInteger(n) && n >= TAMANHO_MIN && n <= TAMANHO_MAX && n % TAMANHO_PASSO === 0) t[c] = n;
  }
  return t;
}

// ── Muitas senhas numa coluna (auditoria do KDS, 11/11/2026, T2; protótipo aprovado — `mockups/regem-kds-cozinha.html`,
// aba 4; decisão do dono, a recomendada): a letra da coluna diminui até caber todas, até LETRA_MINIMA do tamanho dos
// ajustes; se nem assim couber (pico), a coluna alterna páginas a cada TROCA_DE_PAGINA_MS, a página 1 com as mais novas.
// Nenhuma senha some — antes, a coluna cheia escondia as mais antigas (de quem espera há mais tempo) atrás de "+N".
export const LETRA_MINIMA = 0.6;
export const TROCA_DE_PAGINA_MS = 8000;

// ── O GIRO da coluna pela IDENTIDADE das senhas (auditoria do KDS, rodada 1 do prompt único, KDS-R1-45). As páginas eram
// fatias da lista por NÚMERO de página: com 12 prontas, 4 lugares, uma senha nova a cada 4,03 s e a página trocando a cada
// 8 s, cada senha nova entrava no alto e empurrava as outras uma posição — a fatia andava junto com as senhas e algumas
// nunca caíam na página da vez (a TV mostrou 34 de 42; a B1 ficou 109 s válida sem aparecer). Agora o giro guarda QUEM já
// apareceu nesta volta: a cada 8 s entram as próximas que ainda não apareceram — primeiro as que saem da TV antes (`saiEm`;
// sem prazo, "até o balcão entregar" e Preparando, a ordem da coluna) — e a página as mostra na ordem da coluna; a senha nova
// que chama fica fixa no alto (KDS-R1-13) e, ao parar de chamar, já conta como vista — não empurra de novo as antigas. Uma
// senha só conta como vista depois de `VISTA_MS` na tela (a que a chamada nova escondeu no meio da vez volta na vez
// seguinte); quando todas apareceram, começa outra volta. A 1ª da vez nunca é escondida (sempre sobra um lugar fora das
// fixas): cada vez mostra ao menos uma senha antiga inteira. Medido sob carga aleatória (300 cozinhas, 14.310 senhas): pelo
// número da página, 1.470 nunca apareceram; pela identidade na ordem da coluna, 931; pela identidade com o prazo primeiro, 3. ──

/** Quanto tempo na tela conta como "apareceu" nesta volta do giro: metade de uma vez. */
export const VISTA_MS = TROCA_DE_PAGINA_MS / 2;

/** O estado do giro de uma coluna (só da tela; nada vai ao servidor). */
export interface GiroDaColuna {
  /**
   * A ordem da vez: as que ainda não apareceram nesta volta, a que sai da TV antes primeiro (escolhida na troca de página).
   * null = a coluna acabou de ganhar páginas: a 1ª página é o alto da coluna (as mais novas de Pronto).
   */
  fila: string[] | null;
  /** Quanto tempo (ms) cada senha já ficou na tela nesta volta. */
  tempo: Record<string, number>;
  /** O que está na tela desde `desde` (relógio da TV). */
  naTela: string[];
  desde: number | null;
  /** Quantas da coluna (fora as fixas) já tinham aparecido quando a vez começou — o "página X de Y". */
  vistasNaVez: number;
}
export const GIRO_INICIAL: GiroDaColuna = { fila: null, tempo: {}, naTela: [], desde: null, vistasNaVez: 0 };

const idDaSenha = (s: unknown) => String((s as { id?: unknown })?.id ?? '');
/** Quando a senha sai da TV (ms); sem `saiEm` (até o balcão entregar, Preparando): nunca. */
const prazoDaSenha = (s: unknown) => {
  const v = (s as { saiEm?: unknown })?.saiEm;
  const ms = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(ms) ? ms : Number.POSITIVE_INFINITY;
};

/** As fixas (as que chamam, no máximo `porPagina - 1`), o resto e quantos lugares do resto cabem na página. */
function partesDaColuna<T>(senhas: readonly T[], porPagina: number, fixas?: ReadonlySet<string>) {
  const presas = fixas?.size && porPagina > 1 ? senhas.filter((s) => fixas.has(idDaSenha(s))).slice(0, porPagina - 1) : [];
  const ids = new Set(presas.map(idDaSenha));
  const resto = presas.length ? senhas.filter((s) => !ids.has(idDaSenha(s))) : [...senhas];
  return { presas, resto, cabem: porPagina - presas.length };
}

/**
 * A página que a coluna mostra AGORA, pelo giro (KDS-R1-45); sem divisão, todas. `fixas` = as senhas que CHAMAM agora
 * (KDS-R1-13): ficam no alto de todas as páginas, no máximo `porPagina - 1`. Os outros lugares são os primeiros da `fila` da
 * vez que ainda estão na coluna, mostrados na ordem da coluna — a que sai abre lugar para a próxima da fila, sem mexer nas
 * outras; a última página da volta pode ter menos. Sem fila (a coluna acabou de ganhar páginas) ou com a fila inteira já fora
 * da coluna: o alto da coluna. Não depende do tempo contado: a página só muda quando a coluna muda ou a vez troca.
 */
export function paginaDaColuna<T>(
  senhas: readonly T[],
  porPagina: number | null,
  giro: GiroDaColuna = GIRO_INICIAL,
  fixas?: ReadonlySet<string>,
): { itens: T[]; paginas: number; atual: number } {
  if (!porPagina || porPagina < 1 || senhas.length <= porPagina) return { itens: [...senhas], paginas: 1, atual: 0 };
  const { presas, resto, cabem } = partesDaColuna(senhas, porPagina, fixas);
  const porId = new Map(resto.map((s) => [idDaSenha(s), s] as const));
  const daFila = (giro.fila ?? []).filter((i) => porId.has(i)).map((i) => porId.get(i) as T);
  const vez = giro.fila && daFila.length ? daFila : resto;
  const naColuna = new Map(resto.map((s, i) => [idDaSenha(s), i] as const));
  const escolhidas = vez.slice(0, cabem).sort((a, b) => (naColuna.get(idDaSenha(a)) ?? 0) - (naColuna.get(idDaSenha(b)) ?? 0));
  const paginas = Math.max(1, Math.ceil(resto.length / cabem));
  const atual = giro.fila && daFila.length ? Math.min(paginas - 1, Math.floor(giro.vistasNaVez / cabem)) : 0;
  return { itens: [...presas, ...escolhidas], paginas, atual };
}

/** Soma o tempo na tela das senhas que estavam nela desde `desde` e passa a contar `naTela` a partir de `agora`. */
export function contarTela(giro: GiroDaColuna, naTela: readonly string[], agora: number): GiroDaColuna {
  const tempo = { ...giro.tempo };
  if (giro.desde != null && Number.isFinite(agora) && agora > giro.desde)
    for (const i of giro.naTela) tempo[i] = (tempo[i] ?? 0) + (agora - giro.desde);
  return { ...giro, tempo, naTela: [...naTela], desde: Number.isFinite(agora) ? agora : giro.desde };
}

/**
 * A troca de página (a cada `TROCA_DE_PAGINA_MS`): conta o tempo até agora, e a fila da vez nova são as da coluna (fora as
 * fixas) que ainda não ficaram `VISTA_MS` na tela nesta volta — a que sai da TV antes primeiro; sem prazo (ou empate), a ordem
 * da coluna. Todas já apareceram → outra volta (o tempo zera e a fila é a coluna inteira, na mesma ordem). Quem saiu da coluna
 * sai da conta.
 */
export function girarColuna<T>(
  giro: GiroDaColuna,
  senhas: readonly T[],
  porPagina: number | null,
  agora: number,
  fixas?: ReadonlySet<string>,
): GiroDaColuna {
  const contado = contarTela(giro, giro.naTela, agora);
  if (!porPagina || porPagina < 1 || senhas.length <= porPagina) return { ...GIRO_INICIAL, desde: contado.desde };
  const { resto } = partesDaColuna(senhas, porPagina, fixas);
  const vivas = new Set(senhas.map(idDaSenha));
  let tempo: Record<string, number> = {};
  for (const [i, ms] of Object.entries(contado.tempo)) if (vivas.has(i)) tempo[i] = ms;
  let pendentes = resto.filter((s) => (tempo[idDaSenha(s)] ?? 0) < VISTA_MS);
  if (!pendentes.length) {
    tempo = {};
    pendentes = [...resto];
  }
  // A que sai da TV antes vem primeiro (quem espera há mais tempo não vence sem aparecer); empate: a ordem da coluna.
  const ordem = pendentes.map((s, i) => ({ s, i, prazo: prazoDaSenha(s) })).sort((a, b) => a.prazo - b.prazo || a.i - b.i);
  const prox: GiroDaColuna = {
    fila: ordem.map((x) => idDaSenha(x.s)),
    tempo,
    naTela: [],
    desde: contado.desde,
    vistasNaVez: resto.length - pendentes.length,
  };
  // A contagem segue do que vai para a tela agora.
  prox.naTela = paginaDaColuna(senhas, porPagina, prox, fixas).itens.map(idDaSenha);
  return prox;
}

/** As iniciais da loja, para o círculo quando ela não tem logo (ou a imagem não carrega). */
export function iniciais(nome: string): string {
  const partes = nome.trim().split(/\s+/).filter(Boolean);
  const letras = partes.length >= 2 ? partes[0][0] + partes[partes.length - 1][0] : (partes[0] ?? '').slice(0, 2);
  return letras.toUpperCase() || 'R';
}

// ── A credencial da TV (o pareamento): o id e o segredo que ela recebeu ao trocar o código. Fica no aparelho, como o
// segredo do PDV — é a identidade da TV, não dado de negócio. Leitura com try/catch: navegador sem armazenamento segue
// pedindo o código. ──
const CHAVE = 'regem_tela_senhas';
export interface CredencialTv {
  id: string;
  segredo: string;
  nome?: string;
}
export function lerCredencial(): CredencialTv | null {
  try {
    const v = JSON.parse(localStorage.getItem(CHAVE) ?? 'null');
    return v && typeof v.id === 'string' && typeof v.segredo === 'string' ? v : null;
  } catch {
    return null;
  }
}
export function guardarCredencial(c: CredencialTv) {
  try {
    localStorage.setItem(CHAVE, JSON.stringify(c));
  } catch {
    /* sem armazenamento: a TV pede o código de novo ao recarregar */
  }
}
export function esquecerCredencial() {
  try {
    localStorage.removeItem(CHAVE);
  } catch {
    /* nada a apagar */
  }
}
