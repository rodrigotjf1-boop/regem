import { descricaoCrua, ehLinhaDeSaldo, mascararDescricao, normalizarTexto, origemDaDescricao, resumoComSal, textoDaRegra, type Fonte } from './mascara';
import type { ExtratoOfx, LinhaOfx, MotivoDaRecusa } from './ofx';

// As regras do extrato (R1 da versão 8 do Mister), sem banco de dados: os tipos do "Isso é o quê?", as situações, a chave
// que impede duplicar, o período sem lançamento e as frases de recusa do arquivo.

export const TIPOS = [
  { chave: 'venda_ifood', rotulo: 'Venda do iFood' },
  { chave: 'venda_ifood_pago', rotulo: 'Venda do iFood Pago' },
  { chave: 'venda_99', rotulo: 'Venda da 99' },
  { chave: 'venda_maquininha', rotulo: 'Venda da maquininha' },
  { chave: 'pix_cliente', rotulo: 'Pix de cliente' },
  { chave: 'deposito_caixa', rotulo: 'Depósito do caixa' },
  { chave: 'fornecedor', rotulo: 'Fornecedor' },
  { chave: 'folha', rotulo: 'Folha' },
  { chave: 'imposto', rotulo: 'Imposto' },
  { chave: 'retirada_dono', rotulo: 'Retirada do dono' },
  { chave: 'transferencia_contas', rotulo: 'Transferência entre contas' },
  { chave: 'outra_despesa', rotulo: 'Outra despesa da loja' },
  { chave: 'outra_entrada', rotulo: 'Outra entrada da loja' },
  { chave: 'nao_e_da_loja', rotulo: 'Não é da loja' },
] as const;
export const CHAVES_DE_TIPO: readonly string[] = TIPOS.map((t) => t.chave);

export const SITUACOES = ['casado', 'a_conferir', 'so_no_banco', 'esperado', 'nao_e_da_loja'] as const;
export type Situacao = (typeof SITUACOES)[number];

export const FONTES: readonly Fonte[] = ['banco', 'ifood', 'ifood_pago', '99', 'maquininha'];

/** A situação de um lançamento pela fonte que a descrição indica: só outra fonte confirmaria iFood, 99 e maquininha. */
export const situacaoPelaFonte = (fonte: Fonte): Situacao => (fonte === 'banco' ? 'so_no_banco' : 'a_conferir');

/** A situação depois de dizer "isso é o quê": "Não é da loja" tira da conta; desmarcar volta ao que a fonte indica. */
export function situacaoDoTipo(tipo: string | null, fonte: Fonte): Situacao {
  return tipo === 'nao_e_da_loja' ? 'nao_e_da_loja' : situacaoPelaFonte(fonte);
}

/**
 * O arquivo é da conta guardada? (FIN-R3-09, rodada 4) A identidade é `base` ou `base:agência` (`ofx.ts`): a base (banco + número)
 * tem de ser a mesma; a agência só reprova quando os DOIS lados a declaram e ela difere. A conta guardada sem a agência e o
 * arquivo com ela → `fixar` = a identidade nova (a conta passa a ter a agência do primeiro extrato que a traz).
 */
export function contaConfere(guardada: string | null | undefined, doArquivo: string): { confere: boolean; fixar?: string } {
  if (!guardada) return { confere: true };
  const [base, agencia] = guardada.split(':');
  const [baseDoArquivo, agenciaDoArquivo] = doArquivo.split(':');
  if (base !== baseDoArquivo) return { confere: false };
  if (agencia && agenciaDoArquivo && agencia !== agenciaDoArquivo) return { confere: false };
  return { confere: true, ...(!agencia && agenciaDoArquivo ? { fixar: doArquivo } : {}) };
}

// ── a chave do lançamento ──────────────────────────────────────────────────────────────────────────────────────────

/**
 * O FITID vale como identidade da linha? A decisão é da PRÓPRIA linha, nunca do resto do arquivo (PDV-F-01, revisão de
 * 25/11/2026): antes, um arquivo de uma linha só com FITID "1" parecia numeração do arquivo e a linha ganhava a chave pelo
 * conteúdo; a exportação maior, com FITID "1" e "20", dava a chave pelo FITID — e a mesma transação entrava duas vezes.
 * Não vale: vazio, ou só algarismos com valor abaixo de 10 milhões (a numeração das linhas do arquivo, 1, 2, 3…, com ou sem
 * zeros à esquerda, e os contadores curtos, que se repetem). Esses vão SEMPRE pela chave do conteúdo; os outros, SEMPRE pela
 * do FITID. Assim a mesma linha tem a mesma chave em qualquer exportação.
 */
export function fitidVale(fitid: string | null | undefined): boolean {
  const f = String(fitid ?? '').trim();
  if (!f) return false;
  return !(/^\d+$/.test(f) && Number(f) < 10_000_000);
}

export interface LancamentoPreparado {
  chave: string;
  data: string;
  valor: number;
  descricao: string;
  hash: string;
  fonte: Fonte;
  situacao: Situacao;
  /** As linhas do arquivo com o MESMO FITID, data e valor (só nas linhas pelo FITID). */
  grupo?: GrupoDoFitid;
  /** O resumo do FITID da linha (HMAC com o sal da empresa) — é por ele que uma retificação do banco acha a linha (FIN-R3-08). */
  fitidResumo: string | null;
  /** A linha de CORREÇÃO do banco: o resumo do FITID que ela corrige e a ação (FIN-R3-08, rodada 5 — fica gravado na conta). */
  corrige?: { de: string; acao: 'REPLACE' | 'DELETE' };
  /** O instante (ISO) quando o DTPOSTED traz a hora; `null` = só o dia (FIN-R6-04, rodada 7). */
  instante?: string | null;
}

/**
 * Uma RETIFICAÇÃO do banco no arquivo (FIN-R3-08, rodada 4): o resumo do FITID da linha original (`de`), a ação e o dia da linha
 * de correção. No REPLACE, `indice` aponta o lançamento novo em `lancamentos` (a chave final sai depois da conciliação).
 */
export interface CorrecaoPreparada {
  de: string;
  acao: 'REPLACE' | 'DELETE';
  dia: string;
  indice?: number;
  /** A chave da linha que CORRIGE (a substituta, ou a marca da exclusão) — quem é a correção (FIN-R3-08, rodada 7). */
  chave?: string;
  /** O instante da correção (ISO) quando o DTPOSTED traz a hora (FIN-R6-04, rodada 7). */
  instante?: string | null;
}

/**
 * As retificações DENTRO do próprio arquivo (FIN-R3-08, rodada 7): o original de R$ 100 e os dois ajustes (→ R$ 80 → R$ 60) no MESMO
 * OFX deixavam as DUAS substitutas valendo (R$ 140 no 1º envio): a linha de R$ 80 é ela mesma corrigida pela de R$ 60, e só se
 * procurava a correção nas linhas já gravadas. Aqui, cada lançamento do arquivo cujo FITID outra linha do arquivo corrige entra JÁ
 * corrigido — por quem (`porIndice`, a substituta; `null` na exclusão), a ação e o dia/instante do efeito. A correção que aponta o
 * PRÓPRIO FITID (o banco que repete o FITID na substituta) não conta. Duas correções DIFERENTES para o mesmo FITID = `ambigua`.
 */
export function retificacoesDoArquivo(
  lancamentos: LancamentoPreparado[],
  correcoes: CorrecaoPreparada[],
): { ambigua: boolean; corrigidos: Map<number, { acao: 'REPLACE' | 'DELETE'; porIndice: number | null; chave: string | null; dia: string; instante: string | null }> } {
  const corrigidos = new Map<number, { acao: 'REPLACE' | 'DELETE'; porIndice: number | null; chave: string | null; dia: string; instante: string | null }>();
  // As correções indexadas pelo FITID que corrigem (rodada 8: antes a lista inteira era relida a cada lançamento — 8.000 linhas e
  // 4.000 correções levavam 239 ms só nesta regra).
  const porFitid = new Map<string, CorrecaoPreparada[]>();
  for (const c of correcoes) {
    const lista = porFitid.get(c.de);
    if (lista) lista.push(c);
    else porFitid.set(c.de, [c]);
  }
  for (let i = 0; i < lancamentos.length; i++) {
    const r = lancamentos[i].fitidResumo;
    if (!r) continue;
    const delas = (porFitid.get(r) ?? []).filter((c) => c.indice !== i);
    const quem = new Set(delas.map((c) => c.chave ?? `${c.acao}|${c.indice ?? ''}`));
    if (quem.size > 1) return { ambigua: true, corrigidos: new Map() };
    if (delas.length)
      corrigidos.set(i, { acao: delas[0].acao, porIndice: delas[0].indice ?? null, chave: delas[0].chave ?? null, dia: delas[0].dia, instante: delas[0].instante ?? null });
  }
  return { ambigua: false, corrigidos };
}

/** O resumo do FITID (o identificador da linha no banco) — o mesmo na gravação e na procura da correção. */
export const resumoDoFitid = (sal: string, fitid: string): string => resumoComSal(sal, `fitid|${fitid.trim()}`);

/** O grupo de linhas de mesmo FITID + data + valor: a chave da posição `i` (a 0 é a chave de sempre) e quantas vieram no arquivo. */
export interface GrupoDoFitid {
  id: string;
  noArquivo: number;
  chave: (i: number) => string;
}

/** Quantas posições a mais de um grupo de FITID repetido se procuram no banco (o banco que repete o FITID muitas vezes no dia). */
export const FOLGA_DO_GRUPO = 20;

/**
 * As chaves a procurar no banco para conferir o arquivo (o passo 1 de `conciliarChaves`): a de cada linha e, nos grupos de
 * FITID, as posições 0..n (n = linhas do grupo no arquivo) — a posição n diz se o banco já tem mais linhas do grupo que o
 * arquivo. O passo 2 (`chavesDaFolga`) estende só os grupos em que ela existe.
 */
export function chavesParaProcurar(lancamentos: LancamentoPreparado[]): string[] {
  const out = new Set<string>();
  for (const l of lancamentos) {
    out.add(l.chave);
    if (l.grupo) for (let i = 0; i <= l.grupo.noArquivo; i++) out.add(l.grupo.chave(i));
  }
  return [...out];
}

/**
 * Até onde o grupo de FITID foi procurado no banco, e a página que vem antes desse fim (FIN-R2-34, rodada 3 do Financeiro,
 * 29/11/2026). Começa nas posições 0..n do arquivo; enquanto a ÚLTIMA posição procurada existe no banco, a procura anda mais uma
 * página — de FOLGA, depois o dobro a cada vez (20, 40, 80…: poucas leituras mesmo num grupo de milhares). Antes a procura
 * parava em n+20: com 23 linhas do grupo na conta, a linha nova ganhava a posição 22, que já existia — a prévia dizia "nova" e a
 * gravação, "repetida". A conta é a mesma na procura (`chavesDaFolga`) e na conciliação (`conciliarChaves`).
 */
export function alcanceDoGrupo(g: GrupoDoFitid, existentes: Map<string, string>): { de: number; ate: number } {
  let de = 0;
  let ate = g.noArquivo;
  let passo = FOLGA_DO_GRUPO;
  while (existentes.has(g.chave(ate))) {
    de = ate + 1;
    ate += passo;
    passo *= 2;
  }
  return { de, ate };
}

/**
 * As chaves da próxima página da folga de cada grupo de FITID cuja última posição procurada existe no banco (as já procuradas
 * ficam de fora). Vazio = todos os grupos procurados até o fim — quem chama repete até aqui.
 */
export function chavesDaFolga(lancamentos: LancamentoPreparado[], existentes: Map<string, string>, procuradas: ReadonlySet<string> = new Set()): string[] {
  const out = new Set<string>();
  const vistos = new Set<string>();
  for (const l of lancamentos) {
    const g = l.grupo;
    if (!g || vistos.has(g.id)) continue;
    vistos.add(g.id);
    const { de, ate } = alcanceDoGrupo(g, existentes);
    if (ate === g.noArquivo) continue; // o banco não tem a posição n: o grupo acaba no arquivo
    for (let i = de; i <= ate; i++) {
      const c = g.chave(i);
      if (!procuradas.has(c)) out.add(c);
    }
  }
  return [...out];
}

/** O grupo de FITID é AMBÍGUO: mais de uma linha no arquivo, ou o banco já tem a posição 1 dele. */
const grupoAmbiguo = (g: GrupoDoFitid, existentes: Map<string, string>) => g.noArquivo >= 2 || existentes.has(g.chave(1));

/** O arquivo tem algum grupo de FITID ambíguo (a importação trava a conta só nesse caso). */
export function temGrupoAmbiguo(lancamentos: LancamentoPreparado[], existentes: Map<string, string>): boolean {
  return lancamentos.some((l) => !!l.grupo && grupoAmbiguo(l.grupo, existentes));
}

/**
 * O que do arquivo JÁ ESTÁ no banco, e com que chave entra o que é novo (FIN-R2-34, auditoria do Financeiro, 29/11/2026).
 * `existentes` = chave → `descricao_hash` das linhas da conta achadas pelas chaves de `chavesParaProcurar`/`chavesDaFolga`.
 *
 * O banco que REPETE o FITID em linhas diferentes do mesmo dia e valor (fora da norma, mas acontece — o Regem aceita a
 * exportação irregular) quebrava a chave pela posição: o arquivo curto trazia só o crédito da maquininha (posição 0); o
 * longo trazia o do iFood ANTES dele — o iFood ficava com a posição 0 ("já estava") e a maquininha com a 1 (nova): duas
 * maquininhas e nenhum iFood. Agora, no grupo AMBÍGUO (mais de uma linha no arquivo, ou mais de uma no banco), a linha casa
 * com a do banco pelo CONTEÚDO (`descricao_hash`, sem o texto) e a nova pega a primeira posição livre; dois lançamentos
 * idênticos continuam sendo dois. No grupo de uma linha só (o FITID único, o normal) vale a posição de sempre — a mesma
 * linha com a descrição mudada pelo banco segue sendo a mesma.
 */
export function conciliarChaves(
  lancamentos: LancamentoPreparado[],
  existentes: Map<string, string>,
): { lancamento: LancamentoPreparado; jaEsta: boolean }[] {
  const saida = lancamentos.map((l) => ({ lancamento: l, jaEsta: existentes.has(l.chave) }));
  const grupos = new Map<string, number[]>();
  lancamentos.forEach((l, i) => {
    if (!l.grupo) return;
    const lista = grupos.get(l.grupo.id) ?? [];
    lista.push(i);
    grupos.set(l.grupo.id, lista);
  });
  for (const indices of grupos.values()) {
    const g = lancamentos[indices[0]].grupo as GrupoDoFitid;
    if (!grupoAmbiguo(g, existentes)) continue;
    const livres: { chave: string; hash: string }[] = [];
    const usadas = new Set<string>();
    const { ate } = alcanceDoGrupo(g, existentes);
    for (let i = 0; i <= ate; i++) {
      const c = g.chave(i);
      if (existentes.has(c)) {
        livres.push({ chave: c, hash: existentes.get(c) as string });
        usadas.add(c);
      }
    }
    for (const j of indices) {
      const l = lancamentos[j];
      const m = livres.findIndex((x) => x.hash === l.hash);
      if (m >= 0) {
        saida[j] = { lancamento: { ...l, chave: livres[m].chave }, jaEsta: true };
        livres.splice(m, 1);
        continue;
      }
      let i = 0;
      while (usadas.has(g.chave(i))) i++;
      const c = g.chave(i);
      usadas.add(c);
      saida[j] = { lancamento: { ...l, chave: c }, jaEsta: false };
    }
  }
  return saida;
}

export interface LinhasPreparadas {
  lancamentos: LancamentoPreparado[];
  /** Linhas que só informam o saldo, ou de valor zero: não são lançamento. */
  informativas: number;
  /** As retificações do banco que o arquivo traz (a linha DELETE não vira lançamento; a REPLACE vira e aponta o seu). */
  correcoes: CorrecaoPreparada[];
  /**
   * As linhas-MARCA das exclusões (DELETE) do banco: gravadas já fora da conta (`retificado_em`), só para guardar a referência ao
   * FITID excluído — o original que chegar depois sai da conta por ela (FIN-R3-08, rodada 5).
   */
  marcas: LancamentoPreparado[];
}

/** Linha que só informa o saldo, ou de valor zero: não é lançamento. */
const ehInformativa = (l: LinhaOfx) => l.valorCentavos === 0 || ehLinhaDeSaldo(descricaoCrua(l.nome, l.memo));

/** Os dias que têm lançamento de verdade: a mesma conta na conferência e na gravação (V74). */
export const diasComLancamento = (extrato: Pick<ExtratoOfx, 'linhas'>): string[] =>
  extrato.linhas.filter((l) => !ehInformativa(l) && l.correcao?.acao !== 'DELETE').map((l) => l.data);

/**
 * Prepara as linhas do arquivo: tira as informativas, mascara a descrição e monta a chave. Com FITID que vale (`fitidVale`),
 * a chave usa FITID + data + valor (e a ordem entre as linhas com esses três iguais, se o banco repetir o FITID no dia).
 * Sem FITID que vale, usa data + valor + descrição + a ordem entre as linhas IGUAIS do mesmo dia. Nos dois casos, dois Pix
 * idênticos no mesmo dia continuam sendo dois, e a ordem não muda quando outra exportação traz mais linhas nesse dia. A
 * escolha entre as duas chaves só olha a própria linha. O sal é da empresa; o texto cru só existe aqui, enquanto a função roda.
 */
export function prepararLinhas(sal: string, extrato: Pick<ExtratoOfx, 'linhas'>): LinhasPreparadas {
  const reais: { l: LinhaOfx; cru: string }[] = [];
  let informativas = 0;
  // As retificações (FIN-R3-08): a linha DELETE não é lançamento (vira a linha-marca). A linha ORIGINAL que o próprio arquivo corrige
  // ENTRA, já corrigida (`retificacoesDoArquivo` — rodada 7: antes ela ficava de fora, e a substituta que o mesmo arquivo corrige de
  // novo ficava valendo).
  const correcoes: CorrecaoPreparada[] = [];
  const marcas: LancamentoPreparado[] = [];
  const iso = (ms: number | null | undefined) => (ms != null && Number.isFinite(ms) ? new Date(ms).toISOString() : null);
  for (const l of extrato.linhas) {
    if (l.correcao?.acao === 'DELETE') {
      const de = resumoDoFitid(sal, l.correcao.de);
      // A linha-marca da exclusão (chave própria, `d|…`): guarda na conta a referência ao FITID excluído (FIN-R3-08, rodada 5).
      const cru = descricaoCrua(l.nome, l.memo);
      const fonte = origemDaDescricao(cru, l.valorCentavos);
      const chave = resumoComSal(sal, `d|${l.fitid}|${l.data}|${l.valorCentavos}|${l.correcao.de}`);
      correcoes.push({ de, acao: 'DELETE', dia: l.data, chave, instante: iso(l.instante) });
      marcas.push({
        chave,
        data: l.data,
        valor: l.valorCentavos,
        descricao: mascararDescricao(cru),
        hash: resumoComSal(sal, textoDaRegra(cru, l.valorCentavos)),
        fonte,
        situacao: situacaoPelaFonte(fonte),
        fitidResumo: l.fitid ? resumoDoFitid(sal, l.fitid) : null,
        corrige: { de, acao: 'DELETE' },
        instante: iso(l.instante),
      });
      continue;
    }
    if (ehInformativa(l)) informativas++;
    else reais.push({ l, cru: descricaoCrua(l.nome, l.memo) });
  }

  const ordemDoFitid = new Map<string, number>();
  const ordemIgual = new Map<string, number>();
  // Quantas linhas de cada FITID + data + valor o arquivo traz (o tamanho do grupo — FIN-R2-34).
  const noArquivo = new Map<string, number>();
  for (const { l } of reais)
    if (fitidVale(l.fitid)) {
      const k = `${String(l.fitid).trim()}|${l.data}|${l.valorCentavos}`;
      noArquivo.set(k, (noArquivo.get(k) ?? 0) + 1);
    }
  const grupos = new Map<string, GrupoDoFitid>();
  const grupoDe = (k: string): GrupoDoFitid => {
    let g = grupos.get(k);
    if (!g) {
      const chave = (i: number) => resumoComSal(sal, i ? `f|${k}|${i}` : `f|${k}`);
      g = { id: chave(0), noArquivo: noArquivo.get(k) ?? 1, chave };
      grupos.set(k, g);
    }
    return g;
  };
  const lancamentos = reais.map(({ l, cru }) => {
    let chave: string;
    let grupo: GrupoDoFitid | undefined;
    if (fitidVale(l.fitid)) {
      const k = `${String(l.fitid).trim()}|${l.data}|${l.valorCentavos}`;
      const ordem = ordemDoFitid.get(k) ?? 0;
      ordemDoFitid.set(k, ordem + 1);
      // a primeira fica com a chave de sempre; o banco que repete o FITID no mesmo dia e valor ganha a ordem nas seguintes
      // (a posição final do grupo repetido sai de `conciliarChaves`, que confere o que o banco já tem)
      grupo = grupoDe(k);
      chave = grupo.chave(ordem);
    } else {
      const igual = `${l.data}|${l.valorCentavos}|${normalizarTexto(cru)}`;
      const ordem = ordemIgual.get(igual) ?? 0;
      ordemIgual.set(igual, ordem + 1);
      chave = resumoComSal(sal, `h|${igual}|${ordem}`);
    }
    const fonte = origemDaDescricao(cru, l.valorCentavos);
    return {
      chave,
      data: l.data,
      valor: l.valorCentavos,
      descricao: mascararDescricao(cru),
      hash: resumoComSal(sal, textoDaRegra(cru, l.valorCentavos)),
      fonte,
      situacao: situacaoPelaFonte(fonte),
      ...(grupo ? { grupo } : {}),
      fitidResumo: l.fitid ? resumoDoFitid(sal, l.fitid) : null,
      ...(l.correcao?.acao === 'REPLACE' ? { corrige: { de: resumoDoFitid(sal, l.correcao.de), acao: 'REPLACE' as const } } : {}),
      instante: iso(l.instante),
    };
  });
  reais.forEach(({ l }, indice) => {
    if (l.correcao?.acao === 'REPLACE')
      correcoes.push({ de: resumoDoFitid(sal, l.correcao.de), acao: 'REPLACE', dia: l.data, indice, chave: lancamentos[indice].chave, instante: iso(l.instante) });
  });
  return { lancamentos, informativas, correcoes, marcas };
}

// ── a conta entre dois saldos ──────────────────────────────────────────────────────────────────────────────────────

/** A conta que decidiu o "fecha" (a tela mostra a mesma — FIN-R5-07), em centavos. */
export interface ContaDoSaldo {
  anterior: number;
  entradas: number;
  saidas: number;
  retificacao: number;
  final: number;
}

/**
 * Um movimento da conta, para a conta do saldo: o dia em que passa a contar (`data`) e o dia da correção do banco que o tira da
 * conta (`fim` — o dia da substituta ou da marca da exclusão: o EFEITO, FIN-R5-06 rodada 6). `novo` = chega neste arquivo (não
 * estava quando o saldo anterior foi gravado). `fimDesconhecido` = corrigido, mas a correção não diz o dia.
 */
export interface MovimentoDoSaldo {
  data: string;
  valor: number;
  fim?: string | null;
  novo?: boolean;
  fimDesconhecido?: boolean;
  /** O INSTANTE (ms) do lançamento e o da correção que o tira, quando o OFX deu a hora (FIN-R6-04, rodada 7); `null` = só o dia. */
  instante?: number | null;
  fimInstante?: number | null;
}

/**
 * Uma posição de saldo: o dia e se a hora é do meio do dia — com o `instante` (ms), compara-se pelo instante; sem ele, a ordem dentro
 * do dia não se sabe.
 */
export interface PosicaoDoSaldo {
  dia: string;
  comHora: boolean;
  instante?: number | null;
}

/**
 * O acontecimento (o dia e, se o OFX deu, o instante) é ATÉ a posição do saldo? `null` = não se sabe: o mesmo dia de um saldo com hora
 * sem o instante de um dos dois, ou o mesmo instante (FIN-R6-04, rodada 7 — antes a busca só olhava o dia e jogava o movimento das 12h
 * para antes do saldo das 08h do mesmo dia).
 * Com o INSTANTE dos dois, é ele que decide — ANTES do dia (FIN-R6-04, rodada 8): o dia escrito no OFX é o do fuso de cada linha, e a
 * linha das 01h UTC de 11/11 vem ANTES do saldo das 23h20 de Brasília de 10/11 (02h20 UTC). Só com o dia, o dia.
 */
export function ateAPosicao(dia: string, instante: number | null | undefined, p: PosicaoDoSaldo): boolean | null {
  if (instante != null && p.instante != null) {
    if (instante === p.instante) return null;
    return instante < p.instante;
  }
  if (dia < p.dia) return true;
  if (dia > p.dia) return false;
  if (!p.comHora) return true; // o saldo sem hora (ou às 23h59) vale o FIM do dia
  if (instante == null || p.instante == null) return null;
  if (instante === p.instante) return null;
  return instante < p.instante;
}

/**
 * "A conta fecha" ENTRE DOIS SALDOS do banco (FIN-R6-04 e FIN-R5-06, rodada 6 do Financeiro): saldo anterior + o efeito de CADA
 * movimento da conta entre as duas posições = saldo do arquivo. Cada movimento conta UMA vez — o que já estava na conta (até o que
 * entrou num extrato SEM saldo) e o que chega neste arquivo —, pelo modelo do saldo do banco: um movimento vale numa posição `t` se
 * `data ≤ t` e a correção do banco ainda não o tirou (`fim > t`). O efeito é `valor × (vale no final − vale no anterior)`:
 * - entrou entre os dois (data no intervalo) → entradas/saídas;
 * - saiu entre os dois pela correção do banco (fim no intervalo, data antes) → `retificacao`;
 * - corrigido DEPOIS do saldo do arquivo (a substituta do dia 12 e o saldo do dia 11) → ainda vale; a substituta ainda não.
 * Os dados não bastam (`fecha: null`) quando: falta um dos saldos; a posição tem hora no meio do dia e há movimento ou correção
 * nesse dia; chega agora um movimento com data de antes do saldo anterior (o banco pode não tê-lo contado); a correção do arquivo
 * não acha o lançamento original na conta e vale depois do saldo anterior (o efeito até o saldo não se sabe — `indeterminado`);
 * ou nada se move entre os dois.
 */
export function contaEntreSaldos(
  anterior: (PosicaoDoSaldo & { centavos: number }) | null,
  final: (PosicaoDoSaldo & { centavos: number }) | null,
  movimentos: MovimentoDoSaldo[],
  indeterminado = false,
): { fecha: boolean | null; conta: ContaDoSaldo | null } {
  const nada = { fecha: null, conta: null };
  if (!anterior || !final || indeterminado) return nada;
  // O arquivo é DEPOIS do anterior — pelo instante dos dois, quando há (rodada 8: os dias podem estar em fusos diferentes).
  if (anterior.instante != null && final.instante != null ? final.instante <= anterior.instante : final.dia < anterior.dia) return nada;
  let entradas = 0;
  let saidas = 0;
  let retificacao = 0;
  let tocou = false;
  for (const m of movimentos) {
    const fim = m.fim ?? null;
    // Fora de alcance: começou DEPOIS do saldo do arquivo, ou a correção o tirou ATÉ o anterior — pela relação no tempo (o instante,
    // quando os dois têm; senão o dia), ANTES de qualquer corte (FIN-R6-04, rodada 8: o corte pelo dia escrito vinha antes e jogava
    // fora a linha das 01h UTC de 11/11, que é anterior ao saldo das 23h20 de Brasília de 10/11).
    const comecouS = ateAPosicao(m.data, m.instante, final);
    if (comecouS === false) continue;
    const acabouA = fim == null ? false : ateAPosicao(fim, m.fimInstante, anterior);
    if (acabouA === true) continue;
    if (m.fimDesconhecido) return nada;
    // Pelo INSTANTE quando o OFX deu a hora (rodada 7); no mesmo dia de um saldo com hora, sem o instante: não se sabe.
    const comecouA = ateAPosicao(m.data, m.instante, anterior);
    const acabouS = fim == null ? false : ateAPosicao(fim, m.fimInstante, final);
    if (comecouA === null || comecouS === null || acabouA === null || acabouS === null) return nada;
    // O movimento NOVO que já valia no saldo anterior (data de antes dele): o banco pode não tê-lo contado — não se sabe.
    if (m.novo && comecouA && !acabouA) return nada;
    const valeA = comecouA && !acabouA;
    const valeS = comecouS && !acabouS;
    if ((comecouS && !comecouA) || (acabouS && !acabouA)) tocou = true;
    if (valeA === valeS) continue;
    if (valeS) {
      if (m.valor > 0) entradas += m.valor;
      else saidas -= m.valor;
    } else retificacao -= m.valor;
  }
  if (!tocou) return nada;
  const conta: ContaDoSaldo = { anterior: anterior.centavos, entradas, saidas: saidas || 0, retificacao: retificacao || 0, final: final.centavos };
  return { fecha: conta.anterior + conta.entradas - conta.saidas + conta.retificacao === conta.final, conta };
}

// ── o período sem lançamento ───────────────────────────────────────────────────────────────────────────────────────

/** Dias seguidos sem lançamento a partir dos quais o Regem pergunta se a loja vendeu neles. */
export const DIAS_PARA_BURACO = 5;

const diaEmMs = (d: string) => Date.parse(`${d}T12:00:00Z`);
const msEmDia = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const UM_DIA = 86_400_000;

export type Buraco = { de: string; ate: string; dias: number };

/**
 * TODOS os trechos de `minimo` dias ou mais sem nenhum lançamento dentro do período do arquivo (com as pontas), do maior para o
 * menor (no empate, o mais antigo primeiro). FIN-R1-09 (auditoria do Financeiro, 28/11/2026): só o MAIOR era conferido — 7 dias
 * com a loja fechada escondiam 5 dias com venda noutro trecho, e o arquivo cortado pelo banco passava sem aviso.
 */
export function buracos(datas: string[], de: string | null, ate: string | null, minimo = DIAS_PARA_BURACO): Buraco[] {
  if (!datas.length) {
    // O arquivo SEM lançamento (só o saldo — aceito desde a rodada 8) com o período de movimentos DITO (DTSTART/DTEND): o período
    // inteiro é o trecho vazio (FIN-R9-02, rodada 9 — antes a função saía aqui e "09/11 a 17/11 sem nada" passava sem aviso). Sem o
    // período dito, ou curto (o saldo isolado de um dia), nada a avisar.
    if (!de || !ate || ate < de) return [];
    const dias = Math.round((diaEmMs(ate) - diaEmMs(de)) / UM_DIA) + 1;
    return dias >= minimo ? [{ de, ate, dias }] : [];
  }
  const unicas = [...new Set(datas)].sort();
  const inicio = de && de < unicas[0] ? de : unicas[0];
  const fim = ate && ate > unicas[unicas.length - 1] ? ate : unicas[unicas.length - 1];
  const achados: Buraco[] = [];
  const pontos = [diaEmMs(inicio) - UM_DIA, ...unicas.map(diaEmMs), diaEmMs(fim) + UM_DIA];
  for (let i = 1; i < pontos.length; i++) {
    const dias = Math.round((pontos[i] - pontos[i - 1]) / UM_DIA) - 1;
    if (dias >= minimo) achados.push({ de: msEmDia(pontos[i - 1] + UM_DIA), ate: msEmDia(pontos[i] - UM_DIA), dias });
  }
  return achados.sort((a, b) => b.dias - a.dias || a.de.localeCompare(b.de));
}

/** O maior trecho de dias sem nenhum lançamento dentro do período do arquivo (com as pontas), ou `null` se for curto. */
export function maiorBuraco(datas: string[], de: string | null, ate: string | null, minimo = DIAS_PARA_BURACO): Buraco | null {
  return buracos(datas, de, ate, minimo)[0] ?? null;
}

/** O maior trecho em que a loja vendeu (algum dia de `diasComVenda`, `YYYY-MM-DD` no fuso da loja), ou `null`. */
export function buracoComVendaEm(trechos: Buraco[], diasComVenda: Iterable<string>): Buraco | null {
  const vendeu = [...diasComVenda];
  return trechos.find((b) => vendeu.some((d) => d >= b.de && d <= b.ate)) ?? null;
}

// ── as frases da recusa ────────────────────────────────────────────────────────────────────────────────────────────

/** O arquivo abriu, mas não sobrou nenhum lançamento para importar. */
export const fraseSemLancamento = (recusadas: number): string =>
  recusadas > 0
    ? `${recusadas === 1 ? 'A única linha dele tem' : `As ${recusadas} linhas dele têm`} valor ou data que não dá para ler.`
    : 'Ele não traz nenhum lançamento.';

/** A frase de "Não consegui abrir esse arquivo" (o título e o "Nada foi gravado" ficam na tela). */
export function fraseDaRecusa(motivo: MotivoDaRecusa): string {
  switch (motivo) {
    case 'pdf':
      return 'Ele veio em PDF, e o Regem lê o extrato em OFX.';
    case 'planilha':
      return 'Ele veio em planilha, e o Regem lê o extrato em OFX.';
    case 'vazio':
      return 'Ele está vazio.';
    case 'grande':
      return 'Ele passa de 5 MB. Baixe um período menor.';
    case 'muitas_linhas':
      return 'Ele passa de 20 mil lançamentos. Baixe um período menor.';
    case 'sem_conta':
      return 'Ele não diz de qual conta é.';
    case 'varias_contas':
      return 'Ele traz mais de uma conta. Baixe o extrato de uma conta por vez.';
    case 'cartao':
      return 'Ele é da fatura do cartão de crédito, e o Regem lê o extrato da conta.';
    case 'moeda':
      return 'Ele é de uma conta em outra moeda, e o Regem lê o extrato em real.';
    case 'retificacao':
      // FIN-R3-08 (rodada 4): a correção do banco se APLICA (a linha original sai da conta, com o histórico — mig 526). Esta frase
      // fica para a que não dá para aplicar com certeza: o lançamento corrigido foi importado antes de o Regem guardar a
      // identificação dele (a linha de antes da 526), mais de um lançamento tem a mesma identificação, ou a correção vem incompleta.
      // A orientação é a mesma de antes: não importar por cima e pedir a exclusão do antigo.
      return 'Ele traz uma correção do banco (um lançamento que substitui ou apaga outro) que o Regem não consegue aplicar sozinho: o lançamento corrigido não dá para achar com certeza. Não importe o extrato corrigido por cima: antes, confira em Financeiro › Banco e repasses o lançamento antigo que o banco corrigiu e peça ao suporte do Regem para excluí-lo — senão o antigo e o corrigido somam.';
    default:
      return 'Ele não está em OFX, o formato que o Regem lê.';
  }
}
