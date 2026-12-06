// A TENTATIVA DE LEITURA do código da etiqueta (EST-R3-04 da auditoria do Estoque, rodada 3) — fora do componente para o
// verificador (`npm run check:estoque-telas`) conferir sem navegador.
//
// A resposta da 1ª leitura se perdia e o leitor mandava o MESMO código de novo: a 2ª chamada baixava (consumido) o pote que a
// 1ª tinha acabado de abrir. Agora cada tentativa leva uma chave: repetir o envio do mesmo código (a resposta não chegou) leva a
// MESMA chave — o servidor devolve o que a 1ª fez; depois da resposta boa a tentativa acaba, e a próxima leitura (mesmo que do
// mesmo código, de propósito) leva outra chave.

export type TentativaDeLeitura = { codigo: string; chave: string };

/** A tentativa deste envio: a mesma de antes se o código é o mesmo e ela não terminou; senão, uma nova. */
export function tentativaDaLeitura(anterior: TentativaDeLeitura | null, codigo: string, novaChave: () => string): TentativaDeLeitura {
  const c = codigo.trim();
  return anterior && anterior.codigo === c ? anterior : { codigo: c, chave: novaChave() };
}

// A TENTATIVA PENDENTE QUE SOBREVIVE AO RECARREGAR (EST-R3-04 da auditoria do Estoque, rodada 4): a resposta da leitura se perdia,
// a pessoa RECARREGAVA a página e o leitor gerava outra chave — o 2º envio do mesmo código baixava (consumido) o pote que o 1º
// tinha aberto. A tentativa sem resposta fica guardada na SESSÃO desta aba (o mesmo padrão de `volta-autorizacao.ts`: não é dado
// de negócio, é só a chave de um envio que ainda não terminou), presa a QUEM lê e à LOJA; volta ao abrir a tela e só some com a
// resposta. Outra pessoa, outra loja ou mais de 30 min depois: não vale (a leitura seguinte é outra).

export const CHAVE_DA_TENTATIVA = 'regem:etiqueta:leitura-pendente';
export const VALIDADE_DA_TENTATIVA_MS = 30 * 60_000;
type Guardada = TentativaDeLeitura & { dono: string; em: number };
type Armazem = { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void };

/** De quem é a tentativa: a pessoa da sessão e a loja escolhida. */
export function donoDaTentativa(colaboradorId: string | null | undefined, unidadeId: string | null | undefined): string {
  return `${colaboradorId ?? ''}|${unidadeId ?? ''}`;
}

/** A tentativa pendente guardada para este dono, se ainda vale; senão `null` (e a guardada de outro dono não é apagada). */
export function tentativaGuardada(armazem: Armazem | null, dono: string, agora: number = Date.now()): TentativaDeLeitura | null {
  if (!armazem) return null;
  try {
    const g = JSON.parse(armazem.getItem(CHAVE_DA_TENTATIVA) || 'null') as Guardada | null;
    if (!g || g.dono !== dono || typeof g.codigo !== 'string' || typeof g.chave !== 'string') return null;
    if (!(agora - Number(g.em) < VALIDADE_DA_TENTATIVA_MS)) return null;
    return { codigo: g.codigo, chave: g.chave };
  } catch {
    return null;
  }
}

/** Guarda a tentativa ANTES do envio (`t`) ou apaga depois da resposta (`null`). Falha do armazém não impede a leitura. */
export function guardarTentativa(armazem: Armazem | null, dono: string, t: TentativaDeLeitura | null, agora: number = Date.now()): void {
  if (!armazem) return;
  try {
    if (t) armazem.setItem(CHAVE_DA_TENTATIVA, JSON.stringify({ ...t, dono, em: agora } satisfies Guardada));
    else armazem.removeItem(CHAVE_DA_TENTATIVA);
  } catch {
    /* sessão cheia ou bloqueada: a leitura segue sem a proteção do recarregar */
  }
}

// UMA TENTATIVA POR CÓDIGO (EST-R3-04 da auditoria do Estoque, rodada 5): a tela guardava UMA tentativa só — com duas leituras
// em voo (A e B; B abriu e a resposta se perdeu), a resposta de A apagava a chave de B, e B lido de novo aos 3 min ia com outra
// chave e baixava o pote como consumido. Agora cada código tem a sua tentativa (o helper comum `intencao-pendente.ts`, com o
// código como conteúdo) e só a resposta DAQUELA leitura a libera.
export const TIPO_DA_LEITURA = 'etiqueta-leitura';

export type AvisoDaLeitura = { tipo: 'sucesso' | 'info' | 'erro'; texto: string };

/**
 * O que dizer depois da leitura, pelo que o SERVIDOR fez (EST-R5-04 da auditoria do Estoque, rodada 5): a via substituída, a já
 * baixada e a vencida voltam com `acao: 'informativo'` (nada mudou) — antes a tela dizia "Etiqueta baixada." a toda resposta que
 * não fosse "aberto". "Baixada" só com `acao: 'baixado'`; a via substituída diz qual é a via que vale.
 */
export function avisoDaLeitura(r: unknown): AvisoDaLeitura {
  const x = (r ?? {}) as { acao?: string; reimpresso?: boolean; impressa?: boolean; confirmacao?: boolean; status?: string; substituta?: { codigo?: string; status?: string } | null };
  if (x.acao === 'aberto' && x.reimpresso && x.impressa === false)
    return { tipo: 'erro', texto: 'Aberta — a validade encurtou, mas não há impressora de etiqueta cadastrada: a nova via não saiu. Cadastre uma em Configurações › Equipamentos.' };
  if (x.acao === 'aberto' && x.confirmacao)
    return { tipo: 'info', texto: 'Esta etiqueta foi aberta por você agora há pouco: a leitura repetida não baixa. Se já usou tudo, toque em “Baixar (usei)” na lista.' };
  if (x.acao === 'aberto') return { tipo: 'sucesso', texto: x.reimpresso ? 'Aberta — nova via impressa (validade encurtou).' : 'Etiqueta aberta (em uso).' };
  if (x.acao === 'baixado') return { tipo: 'sucesso', texto: 'Etiqueta baixada.' };
  if (x.acao === 'informativo' && x.status === 'substituida') {
    const cod = x.substituta?.codigo ? String(x.substituta.codigo) : '';
    const viva = x.substituta?.status === 'fechado' || x.substituta?.status === 'em_uso';
    if (!cod) return { tipo: 'info', texto: 'Esta via foi trocada por outra quando a embalagem foi aberta — nada mudou. Leia a via nova.' };
    return {
      tipo: 'info',
      texto: viva
        ? `Esta via foi trocada quando a embalagem foi aberta — nada mudou. A etiqueta que vale é a #${cod}: leia a via nova.`
        : `Esta via foi trocada quando a embalagem foi aberta — nada mudou. A via nova (#${cod}) também já saiu da lista.`,
    };
  }
  if (x.acao === 'informativo' && x.status === 'baixado') return { tipo: 'info', texto: 'Esta etiqueta já tinha sido baixada — nada mudou.' };
  if (x.acao === 'informativo' && x.status === 'vencido') return { tipo: 'info', texto: 'Esta etiqueta já foi lançada como perda (vencida) — nada mudou.' };
  return { tipo: 'info', texto: 'A leitura não mudou esta etiqueta.' };
}

/**
 * O dia de hoje NA LOJA da etiqueta (EST-R1-09 da auditoria do Estoque, rodada 4): o fuso cadastrado da loja (`fontes.fuso`, que
 * o servidor manda); sem ele (servidor antigo) ou inválido, o da operação. Às 23h30 de 31/12 em Manaus a gaveta abria com 01/01
 * (o dia de São Paulo) e a etiqueta saía fabricada no dia seguinte, vencendo um dia depois do certo.
 */
export function hojeNoFusoDaLoja(fuso: string | null | undefined, agora: Date = new Date()): string {
  for (const tz of [fuso, 'America/Sao_Paulo']) {
    if (!tz) continue;
    try {
      return agora.toLocaleDateString('en-CA', { timeZone: tz });
    } catch {
      /* fuso inválido: tenta o da operação */
    }
  }
  return agora.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
}

/**
 * A data de fabricação com que a gaveta ABRE (EST-R1-55 da auditoria do Estoque, 2º PDF da rodada 1): o dia da LOJA que o servidor
 * devolveu com as fontes (`fontes.hoje`, pelo relógio dele e o fuso da loja); sem ele (servidor antigo, fontes ainda não lidas), o
 * dia no fuso da loja pelo relógio do aparelho. Às 23h59min50s de 04/12 em São Paulo, o aparelho 20 s adiantado abria com 05/12 e
 * MANDAVA 05/12 — a etiqueta de 5 dias vencia em 10/12, não 09/12. Só mostra: a gaveta manda a data apenas quando a pessoa a escolheu
 * (`dataParaEnviar`, `dia-da-gaveta.ts`); sem escolha, o servidor grava o dia da loja na hora de gravar.
 */
export function fabricacaoInicial(
  fontes: { hoje?: unknown; fuso?: string | null } | null | undefined,
  agora: Date = new Date(),
): string {
  const d = fontes?.hoje;
  if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
  return hojeNoFusoDaLoja(fontes?.fuso, agora);
}

/** As situações da lista das vivas, na ordem das fichas da tela, com o nome que o servidor entende (`filtro`). */
export const FILTROS_DAS_ETIQUETAS = ['vencidas', 'vencem_ate_amanha', 'em_uso', 'fechadas'] as const;
export type ContagensDasEtiquetas = { todas: number; vencidas: number; vencemAteAmanha: number; emUso: number; fechadas: number };
export type PaginaDeEtiquetas = { etiquetas: unknown[]; total: number; filtrados: number; contagens: ContagensDasEtiquetas; proximo: string | null };

/**
 * A resposta da lista das vivas (EST-R4-06): com os parâmetros, o servidor manda a página, o total e as contagens; o servidor
 * antigo ignora os parâmetros e manda a lista de sempre (até 1.000) — aí a tela filtra e conta no navegador, como antes.
 */
export function paginaDasEtiquetas(r: unknown): PaginaDeEtiquetas | null {
  const p = r as Partial<PaginaDeEtiquetas> | null;
  if (!p || Array.isArray(p) || !Array.isArray(p.etiquetas) || typeof p.total !== 'number' || !p.contagens) return null;
  return {
    etiquetas: p.etiquetas,
    total: p.total,
    filtrados: typeof p.filtrados === 'number' ? p.filtrados : p.etiquetas.length,
    contagens: p.contagens,
    proximo: typeof p.proximo === 'string' && p.proximo ? p.proximo : null,
  };
}

/**
 * O que a lista das vivas mostra (EST-R5-05 da auditoria do Estoque, rodada 5 — V37: "não li" ≠ "vazio"): a falha ao RELER a lista
 * virava lista vazia ("Nenhuma etiqueta viva… gere uma etiqueta") com 37 vivas no banco. Agora:
 *  - `carregando`: a 1ª leitura ainda não voltou;
 *  - `nao_li`: a 1ª leitura falhou (nada a mostrar) — o erro e "Tentar de novo", sem a orientação de gerar;
 *  - `vazia` / `com_etiquetas`: a última resposta VÁLIDA; `desatualizada` = a releitura seguinte falhou e a tela conserva o que
 *    tinha, com "Tentar de novo". A orientação de gerar só com a resposta vazia válida e sem erro depois dela (`orientarGerar`).
 */
export function estadoDaLista(
  lista: unknown[] | null,
  total: number,
  erro: string | null,
): { estado: 'carregando' | 'nao_li' | 'vazia' | 'com_etiquetas'; desatualizada: boolean; orientarGerar: boolean } {
  if (lista === null) return { estado: erro ? 'nao_li' : 'carregando', desatualizada: false, orientarGerar: false };
  const vazia = !(total > 0);
  return { estado: vazia ? 'vazia' : 'com_etiquetas', desatualizada: !!erro, orientarGerar: vazia && !erro };
}

/**
 * O que a gaveta "Gerar etiqueta" mostra das FONTES de validade (EST-R1-47 da auditoria do Estoque do prompt único — V37: "não li"
 * ≠ "vazio"): com 1 lote elegível, o 503 só na consulta das fontes virava "Nenhuma fonte com validade" e a ação de gerar sumia. Agora:
 *  - `carregando`: a 1ª leitura ainda não voltou;
 *  - `nao_li`: nenhuma leitura deu certo ainda (a 1ª falhou) — o erro e "Tentar de novo", sem o "nenhuma fonte";
 *  - `vazia` / `com_fontes`: a última resposta VÁLIDA; `desatualizada` = a releitura seguinte falhou e a gaveta conserva as fontes
 *    que tinha (gerar continua possível), com "Tentar de novo". "Nenhuma fonte com validade" (`orientarCadastro`) só com a resposta
 *    vazia válida e sem erro depois dela.
 */
export function estadoDasFontes(
  lidas: boolean,
  quantas: number,
  erro: string | null,
): { estado: 'carregando' | 'nao_li' | 'vazia' | 'com_fontes'; desatualizada: boolean; orientarCadastro: boolean } {
  if (!lidas) return { estado: erro ? 'nao_li' : 'carregando', desatualizada: false, orientarCadastro: false };
  const vazia = !(quantas > 0);
  return { estado: vazia ? 'vazia' : 'com_fontes', desatualizada: !!erro, orientarCadastro: vazia && !erro };
}

/** Junta a página seguinte à lista já mostrada, sem repetir a etiqueta que veio nas duas (a lista mudou entre as leituras). */
export function juntarPagina<T extends { id: string }>(atual: T[], nova: T[]): T[] {
  const ja = new Set(atual.map((e) => e.id));
  return [...atual, ...nova.filter((e) => !ja.has(e.id))];
}

/** A sessão do navegador (só desta aba), ou `null` fora dele / bloqueada. */
export function sessaoDoNavegador(): Armazem | null {
  try {
    return typeof window !== 'undefined' && window.sessionStorage ? window.sessionStorage : null;
  } catch {
    return null;
  }
}
