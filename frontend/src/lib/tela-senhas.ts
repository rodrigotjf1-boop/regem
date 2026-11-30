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

// ── Duas leituras sobrepostas (auditoria do KDS, rodada 2, KDS-R2-08). A TV descartava a resposta VÁLIDA de uma leitura
// porque outra, pedida depois, já tinha saído — e se essa outra falhava, nada era aplicado: a senha que ficou pronta
// naquele intervalo sumia sem nunca aparecer nem tocar. Agora a resposta válida mais nova fica guardada e entra se a
// leitura que veio depois falhar; a que é ultrapassada por uma resposta válida mais nova continua descartada (V64). ──

export interface ControleDeLeituras<T> {
  ultima: number; // o número da leitura mais nova pedida
  aplicada: number; // o número da leitura cuja resposta está na tela
  ultimaFalhou: boolean; // a leitura mais nova já voltou com erro
  reserva: { seq: number; valor: T } | null; // resposta válida de uma leitura mais velha, guardada
}
export function novoControleDeLeituras<T>(): ControleDeLeituras<T> {
  return { ultima: 0, aplicada: 0, ultimaFalhou: false, reserva: null };
}
/** Uma leitura vai sair: o número dela. */
export function pedirLeitura<T>(c: ControleDeLeituras<T>): number {
  c.ultima += 1;
  c.ultimaFalhou = false;
  return c.ultima;
}
/** A leitura `seq` voltou com `valor`: o que aplicar na tela agora (ou null — guardado ou ultrapassado). */
export function leituraVoltou<T>(c: ControleDeLeituras<T>, seq: number, valor: T): T | null {
  if (seq <= c.aplicada) return null; // a tela já mostra uma resposta mais nova
  if (seq === c.ultima || c.ultimaFalhou) {
    c.aplicada = seq;
    if (c.reserva && c.reserva.seq <= seq) c.reserva = null;
    return valor;
  }
  if (!c.reserva || c.reserva.seq < seq) c.reserva = { seq, valor };
  return null;
}
/** A leitura `seq` falhou: a resposta guardada a aplicar agora (ou null). */
export function leituraFalhou<T>(c: ControleDeLeituras<T>, seq: number): T | null {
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

/**
 * A página `pagina` (que dá a volta) de uma coluna com `porPagina` senhas por página; sem divisão, todas.
 * `fixas` = as senhas que CHAMAM agora (auditoria do KDS, rodada 3, KDS-R1-13): ficam em TODAS as páginas, no alto, e as
 * páginas dividem o resto. Antes cada senha nova que chamava levava a coluna de volta à página 1 — com uma nova a cada 4 s
 * as páginas 2 em diante nunca apareciam e a 74ª senha não saía na TV. Agora quem chama aparece sem a coluna parar de girar.
 * No máximo `porPagina - 1` fixas (sobra lugar para a página andar).
 */
export function paginaDaColuna<T>(
  senhas: readonly T[],
  porPagina: number | null,
  pagina: number,
  fixas?: ReadonlySet<string>,
): { itens: T[]; paginas: number; atual: number } {
  if (!porPagina || porPagina < 1 || senhas.length <= porPagina) return { itens: [...senhas], paginas: 1, atual: 0 };
  const id = (s: T) => String((s as { id?: unknown })?.id ?? '');
  const presas = fixas?.size && porPagina > 1 ? senhas.filter((s) => fixas.has(id(s))).slice(0, porPagina - 1) : [];
  const ids = new Set(presas.map(id));
  const resto = presas.length ? senhas.filter((s) => !ids.has(id(s))) : [...senhas];
  const cabem = porPagina - presas.length;
  const paginas = Math.max(1, Math.ceil(resto.length / cabem));
  const atual = ((pagina % paginas) + paginas) % paginas;
  return { itens: [...presas, ...resto.slice(atual * cabem, atual * cabem + cabem)], paginas, atual };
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
