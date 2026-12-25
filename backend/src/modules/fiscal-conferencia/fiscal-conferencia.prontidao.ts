// "A NOTA DE 01/03/2027", LOJA POR LOJA — o que cada loja precisa ter até o dia em que a nota do Simples passa a levar o IBS e a CBS.
// Funções puras: quem chama lê a configuração, o certificado, os aplicativos ligados e a última nota de teste.
//
// Cada linha pergunta à MESMA função que a emissão usa: o cadastro da empresa (`camposFaltando`), o certificado
// (`problemasDoCertificado`), a taxa de serviço (`linhaTaxaServico`), o CNPJ do aplicativo (`CNPJ_INTERMEDIADOR`) e a alíquota do
// mês (`lerFoto`). Aqui não há regra de imposto nova: só a frase, e o caminho do menu de quem resolve (V65).
import type { CampoFiscal } from '../../common/codigos-fiscais';
import { dataNoFuso } from '../../common/data';
import { diasEntre } from '../../common/regras-escala';
import { diasParaVencer, problemasDoCertificado } from '../fiscal/certificado';
import { emitenteForaDaNfce } from '../fiscal/cnpj-na-nfce';
import { CANAIS_MARKETPLACE, CNPJ_INTERMEDIADOR } from '../fiscal/destinatario';
import { camposFaltando } from '../fiscal/emitente';
import { competenciaNaUf, DATA_OBRIGACAO_SIMPLES, lerFoto } from '../fiscal/ibscbs-simples';
import { regrasDaUf } from '../fiscal/regras-uf';
import { qrVersaoNfce, UfSemAutorizador, urlServicoNfce } from '../fiscal/sefaz/webservices';
import { linhaTaxaServico, TaxaServicoBloqueada } from '../fiscal/taxa-servico';
import type { Avaliacao, Contexto, FiltroDeSituacao } from './fiscal-conferencia.regras';
import { comMaiuscula, competenciaBr, CONFIGURACAO, diaBr, nomes, plural, type OndeFica } from './fiscal-conferencia.textos';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** O dia da virada: a nota do Simples passa a levar o IBS e a CBS. */
export const MARCO = DATA_OBRIGACAO_SIMPLES;

export type SituacaoDoItem = 'pronto' | 'falta' | 'conferir' | 'todo_mes' | 'nao_vale';

export type ChaveDoItem =
  | 'emitente' | 'ncm' | 'codigos' | 'classificacao' | 'rbt12' | 'certificado' | 'taxa_servico' | 'cnpj_aplicativos' | 'nota_teste';

export type ItemDaProntidao = {
  chave: ChaveDoItem;
  titulo: string;
  situacao: SituacaoDoItem;
  /** O que vai na etiqueta: "Pronto", "Falta", "Conferir", "Todo mês", "Passou"… */
  rotulo: string;
  detalhe: string;
  /** Sem isto, a nota da loja é recusada (na tela, a etiqueta vermelha). */
  trava: boolean;
  /** Onde se resolve, pelo caminho do menu. */
  onde: OndeFica | null;
  /** Os produtos deste item, na lista da conferência. */
  lista: { situacao: FiltroDeSituacao; campo: CampoFiscal | null } | null;
};

export type ConfigDaLoja = Record<string, any>;

export type CredencialDaLoja = {
  cnpj: string | null;
  validoDe: Date | null;
  validoAte: Date | null;
  /** O CSC guardado de cada ambiente — só se existe, nunca o valor. */
  temCscDeProducao: boolean;
  temCscDeTeste: boolean;
};

export type SituacaoDoTeste = 'passou' | 'conta_nao_bate' | 'parou' | 'recusada' | 'sem_resposta';

/** Com o que a nota de teste foi feita (FR-8): mudou, ela não vale mais. */
export type BaseDoTeste = { crt: number; regime: string; rbt12: string | null; versao: string };

export type LojaDaProntidao = {
  /** A linha de `fiscal_config` que vale para a loja (a dela, senão a da empresa). */
  config: ConfigDaLoja | null;
  credencial: CredencialDaLoja | null;
  /** Os canais das integrações ligadas da loja. */
  canais: string[];
  /** A última nota de teste. */
  teste: { situacao: SituacaoDoTeste; em: Date; base?: BaseDoTeste | null } | null;
  produtos: ContagemDosProdutos;
};

// ─── Os produtos ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export type ContagemDosProdutos = {
  /** Com ele na conta, a nota de 01/03/2027 é recusada. */
  travam: number;
  semNcm: number;
  ncmIncompleto: number;
  /** CSOSN ou CFOP que a nota não aceita. */
  codigos: number;
  /** Uma classificação que não é das duas que a nota leva. */
  foraDaNota: number;
  /** A classificação não combina com o cadastro (não trava). */
  classificacao: number;
};

/** A loja no dia da virada: o que hoje só não combina pode travar a nota de 01/03/2027. */
export const contextoNoMarco = (ctx: Contexto): Contexto => ({ ...ctx, ibsCbsObrigatorio: ctx.crt === 1 });

/**
 * A contagem dos produtos à venda, avaliados no contexto da loja no dia da virada. O que alguém disse que "não se aplica" (`fica`) sai
 * só do que não combina: o que trava a nota conta sempre.
 */
export function contarNaLoja(avaliados: (Avaliacao & { fica: boolean })[]): ContagemDosProdutos {
  const c: ContagemDosProdutos = { travam: 0, semNcm: 0, ncmIncompleto: 0, codigos: 0, foraDaNota: 0, classificacao: 0 };
  for (const a of avaliados) {
    if (a.trava) c.travam++;
    if (a.achados.some((x) => x.trava && (x.campo === 'csosn' || x.campo === 'cfop'))) c.codigos++;
    for (const x of a.achados) {
      if (x.regra === 'ncm') c.semNcm++;
      else if (x.regra === 'ncm-curto') c.ncmIncompleto++;
      else if (x.regra === 'cc-fora') c.foraDaNota++;
      else if (x.campo === 'cClassTrib' && !a.fica) c.classificacao++;
    }
  }
  return c;
}

// ─── A loja ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type EmiteEm = 'producao' | 'teste' | 'desligada' | 'sem_configuracao';
const EMITE: Record<EmiteEm, string> = {
  producao: 'Emite notas de verdade',
  teste: 'Emite só em teste',
  desligada: 'A nota está desligada',
  sem_configuracao: 'Sem a configuração fiscal',
};

function emiteEm(cfg: ConfigDaLoja | null): EmiteEm {
  if (!cfg) return 'sem_configuracao';
  if (!cfg.ativo) return 'desligada';
  return String(cfg.ambiente ?? '2') === '1' ? 'producao' : 'teste';
}

const crtDe = (cfg: ConfigDaLoja | null) => Number(cfg?.crt) || 1;

/** O regime da loja, e se a nota dela leva o IBS e a CBS em 01/03/2027. */
export function regimeDaLoja(cfg: ConfigDaLoja | null): { crt: number; rotulo: string; detalhe: string; trava: boolean } {
  const crt = crtDe(cfg);
  if (crt === 4) return { crt, rotulo: 'MEI', detalhe: 'A nota do MEI não leva o IBS e a CBS.', trava: false };
  if (crt !== 1)
    return {
      crt,
      rotulo: crt === 2 ? 'Simples Nacional, acima do sublimite' : 'Regime normal',
      detalhe: 'A data de 01/03/2027 é a da nota do Simples. A desta loja segue outra regra: fale com o contador.',
      trava: false,
    };
  const porFora = String(cfg?.ibscbsRegime ?? 'sn_sem_regular') !== 'sn_sem_regular';
  return porFora
    ? {
        crt, rotulo: 'Simples Nacional, com o IBS e a CBS por fora', trava: true,
        detalhe: 'O Regem ainda não emite a nota assim: a partir de 01/03/2027, ela é recusada.',
      }
    : { crt, rotulo: 'Simples Nacional', detalhe: 'O IBS e a CBS entram por dentro do DAS.', trava: false };
}

/** A alíquota do Simples do mês, se já existe. `origem`: calculada pelas vendas do Regem ou informada do PGDAS-D. */
export function aliquotaDaLoja(cfg: ConfigDaLoja | null, agora: Date) {
  if (crtDe(cfg) !== 1) return null;
  const competencia = competenciaNaUf(agora, cfg?.uf);
  const foto = lerFoto(cfg?.ibscbsAliquota);
  const vale = foto?.competencia === competencia && !foto.motivo && !!foto.efetiva && !!foto.pIBSSN && !!foto.pCBSSN;
  if (!vale)
    return { vale: false as const, competencia, motivo: foto?.competencia === competencia ? foto.motivo ?? null : null };
  return {
    vale: true as const,
    competencia,
    origem: foto.origem === 'pgdas' ? ('informada' as const) : ('calculada' as const),
    rbt12: foto.rbt12 ?? null,
    faixa: foto.faixa ?? null,
    efetiva: String(foto.efetiva),
    pIBSSN: String(foto.pIBSSN),
    pCBSSN: String(foto.pCBSSN),
  };
}

const NOME_DO_APLICATIVO: Record<string, string> = {
  ifood: 'iFood', '99food': '99', ubereats: 'Uber Eats', rappi: 'Rappi', keeta: 'Keeta',
};

const ROTULO: Record<SituacaoDoItem, string> = {
  pronto: 'Pronto', falta: 'Falta', conferir: 'Conferir', todo_mes: 'Todo mês', nao_vale: 'Não se aplica',
};

type Parcial = Pick<ItemDaProntidao, 'situacao' | 'detalhe'> & Partial<Pick<ItemDaProntidao, 'rotulo' | 'trava' | 'onde' | 'lista'>>;

const item = (chave: ChaveDoItem, titulo: string, p: Parcial): ItemDaProntidao => ({
  chave, titulo, situacao: p.situacao, rotulo: p.rotulo ?? ROTULO[p.situacao], detalhe: p.detalhe,
  trava: p.trava ?? false, onde: p.onde ?? null, lista: p.lista ?? null,
});

const naoVale = (detalhe: string): Parcial => ({ situacao: 'nao_vale', detalhe });
const pronto = (detalhe = ''): Parcial => ({ situacao: 'pronto', detalhe });

const SEM_A_CONFIGURACAO = 'A loja ainda não tem a configuração fiscal.';

/** O que falta no cadastro da empresa, como a emissão confere no ambiente da configuração. `fora`: tem tudo, e a nota não sai com ele. */
function dadosDoEmitente(config: ConfigDaLoja, credencial: CredencialDaLoja | null): { faltam: string[]; fora: string | null } {
  const producao = String(config.ambiente ?? '2') === '1';
  const temCsc = producao ? credencial?.temCscDeProducao : credencial?.temCscDeTeste;
  // Do CSC, só se existe: o valor nunca é aberto aqui.
  const csc = temCsc ? 'guardado' : null;
  const faltam = camposFaltando({ ...config, cscId: csc, cscToken: csc, qrVersao: qrVersaoNfce(String(config.uf ?? '')) });
  return { faltam, fora: faltam.length ? null : emitenteForaDaNfce(config) };
}

/** O cadastro da empresa na Configuração fiscal. Só entra na lista quando falta algo. */
function faltaNoEmitente(l: LojaDaProntidao): ItemDaProntidao | null {
  const titulo = 'Dados da empresa na nota';
  const falta = (detalhe: string) => item('emitente', titulo, { situacao: 'falta', detalhe, trava: true, onde: CONFIGURACAO });
  if (!l.config) return falta(SEM_A_CONFIGURACAO);
  const { faltam, fora } = dadosDoEmitente(l.config, l.credencial);
  if (faltam.length) return falta(`${comMaiuscula(nomes(faltam, 6))}.`);
  return fora ? falta(fora) : null;
}

function ncmDosProdutos(p: ContagemDosProdutos): Parcial {
  const partes = [
    ...(p.semNcm ? [plural(p.semNcm, 'produto sem NCM', 'produtos sem NCM')] : []),
    ...(p.ncmIncompleto ? [plural(p.ncmIncompleto, 'produto com o NCM incompleto', 'produtos com o NCM incompleto')] : []),
  ];
  if (!partes.length) return pronto();
  return { situacao: 'falta', detalhe: `${partes.join(' e ')}.`, trava: true, lista: { situacao: 'trava', campo: 'ncm' } };
}

function codigosDosProdutos(crt: number, p: ContagemDosProdutos): Parcial {
  if (crt !== 1) return naoVale('Fora do Simples, a nota usa outra lista de códigos.');
  if (!p.codigos) return pronto();
  return {
    situacao: 'falta', detalhe: `${plural(p.codigos, 'produto', 'produtos')} com código recusado.`, trava: true,
    lista: { situacao: 'trava', campo: null },
  };
}

function classificacaoDosProdutos(crt: number, p: ContagemDosProdutos): Parcial {
  if (crt === 4) return naoVale('A nota do MEI não leva o IBS e a CBS.');
  const lista = { situacao: 'todos', campo: 'cClassTrib' } as const;
  const naoCombinam = plural(p.classificacao, 'produto que não combina', 'produtos que não combinam');
  if (p.foraDaNota)
    return {
      situacao: 'falta', trava: crt === 1, lista,
      detalhe:
        `${plural(p.foraDaNota, 'produto', 'produtos')} com uma classificação que a nota não leva` +
        `${p.classificacao ? `, e ${naoCombinam}` : ''}.`,
    };
  if (!p.classificacao) return pronto();
  return { situacao: 'conferir', detalhe: `${naoCombinam}. Não trava a nota.`, lista };
}

function receitaDosDozeMeses(cfg: ConfigDaLoja | null, agora: Date, verValores: boolean, obrigatorio: boolean): Parcial {
  const a = aliquotaDaLoja(cfg, agora);
  if (!a) return naoVale('Só a nota do Simples usa.');
  if (a.vale)
    return {
      situacao: 'todo_mes', onde: CONFIGURACAO,
      detalhe:
        a.origem === 'calculada'
          ? 'O Regem calcula todo mês, pelas vendas dos 12 meses antes.'
          : 'Vale a do mês da nota. Até o Regem ter 12 meses de vendas, informe a do PGDAS-D.',
    };
  return {
    situacao: 'falta', trava: obrigatorio, onde: CONFIGURACAO,
    // O motivo pode citar a faixa de faturamento: só para quem vê valores.
    detalhe: (verValores && a.motivo) || `Falta a de ${competenciaBr(a.competencia)}. O número está no PGDAS-D, a declaração do contador.`,
  };
}

function certificadoDaLoja(cfg: ConfigDaLoja | null, c: CredencialDaLoja | null, agora: Date): Parcial {
  const falta = (detalhe: string): Parcial => ({ situacao: 'falta', detalhe, trava: true, onde: CONFIGURACAO });
  if (!c?.validoAte || !c.validoDe) return falta('Nenhum certificado guardado. Sem ele, a nota não é assinada.');
  const ate = dataNoFuso(c.validoAte);
  if (agora > c.validoAte) return falta(`Venceu em ${diaBr(ate)}.`);
  const [problema] = problemasDoCertificado({ cnpj: c.cnpj ?? '', validoDe: c.validoDe, validoAte: c.validoAte }, cfg?.cnpj, agora);
  if (problema) return falta(problema);
  if (ate < MARCO) return { situacao: 'conferir', detalhe: `Vence em ${diaBr(ate)}, antes de ${diaBr(MARCO)}.`, onde: CONFIGURACAO };
  const dias = diasParaVencer(c.validoAte, agora);
  if (dias <= 30)
    return { situacao: 'conferir', detalhe: `Vence em ${diaBr(ate)}: ${plural(dias, 'dia', 'dias')} para renovar.`, onde: CONFIGURACAO };
  return pronto(`Vale até ${diaBr(ate)}.`);
}

/** A taxa de serviço: a emissão responde se a conta com 10% sairia, com o que a loja escolheu. */
function taxaDeServico(cfg: ConfigDaLoja | null): Parcial {
  const modo = String(cfg?.taxaServicoNfce ?? '').trim();
  const falta = (detalhe: string): Parcial => ({ situacao: 'falta', detalhe, trava: true, onde: CONFIGURACAO });
  if (!modo) return falta('Ninguém escolheu: a conta com taxa é recusada.');
  try {
    linhaTaxaServico({ pct: 10, itens: [{ quantidade: 1, precoUnitario: 100 }], modo, crt: crtDe(cfg), uf: cfg?.uf });
  } catch (e) {
    if (e instanceof TaxaServicoBloqueada) return falta('A escolha de hoje não vale no regime da loja: a conta com taxa é recusada.');
    throw e;
  }
  if (modo === 'fora_da_nota') return pronto('Fora da nota, como o contador escolheu.');
  return pronto(modo === 'item_tributado' ? 'Na nota, numa linha tributada.' : 'Na nota, numa linha não tributada.');
}

/** O CNPJ do iFood e da 99 vai na nota do pedido deles. Quem o preenche é a DMS: a loja não tem onde mexer. */
function cnpjDosAplicativos(canais: string[]): Parcial {
  const usados = [...new Set(canais.map((c) => String(c).toLowerCase()))].filter((c) => CANAIS_MARKETPLACE.has(c)).sort();
  const nome = (c: string) => NOME_DO_APLICATIVO[c] ?? c;
  if (!usados.length) return pronto('Nenhum aplicativo ligado nesta loja.');
  const sem = usados.filter((c) => !CNPJ_INTERMEDIADOR[c]);
  if (!sem.length) return pronto(`${nomes(usados.map(nome))}.`);
  const artigo = (c: string) => (c === '99food' ? `da ${nome(c)}` : `do ${nome(c)}`);
  return {
    situacao: 'falta',
    detalhe:
      `${sem.length === 1 ? 'O' : 'Os'} ${nomes(sem.map(artigo))}. Sem ${sem.length === 1 ? 'ele, o pedido' : 'eles, os pedidos'} ` +
      `${nomes(sem.map(artigo))} ${sem.length === 1 ? 'sai' : 'saem'} sem nota. Quem preenche é a DMS.`,
  };
}

/**
 * A versão do que a nota leva nos produtos e nos totais. Mudou o montador (`fiscal/nfce-xml.builder.ts`) nesse pedaço: sobe aqui, e a
 * nota de teste de cada loja pede para ser refeita. A `fiscal-conferencia.nota-teste.spec.ts` reprova a mudança sem a versão nova.
 */
export const VERSAO_DA_NOTA = 'NT 2026.005 v1.01 · 1';

/** Com o que a nota de teste de uma loja sairia agora. */
export function baseDoTeste(cfg: ConfigDaLoja | null, agora: Date): BaseDoTeste {
  const a = aliquotaDaLoja(cfg, agora);
  return {
    crt: crtDe(cfg), regime: String(cfg?.ibscbsRegime ?? 'sn_sem_regular'), rbt12: a?.vale ? a.rbt12 : null, versao: VERSAO_DA_NOTA,
  };
}

/** O que mudou desde a última nota de teste, como a pessoa lê. A receita que ainda não se sabe não conta como mudança. */
export function mudouDesdeOTeste(antes: BaseDoTeste | null | undefined, agora: BaseDoTeste): string[] {
  if (!antes) return [];
  return [
    ...(antes.crt !== agora.crt || antes.regime !== agora.regime ? ['o regime'] : []),
    ...(agora.rbt12 && antes.rbt12 !== agora.rbt12 ? ['a receita dos 12 meses'] : []),
    ...(antes.versao !== agora.versao ? ['a versão da nota'] : []),
  ];
}

/** Por que a nota de teste não vale mais. Só vence a que a SEFAZ autorizou: a que parou ou foi recusada já pede outra. */
export function venceu(t: { situacao: SituacaoDoTeste; em: Date }, mudou: readonly string[]): string | null {
  if (!mudou.length || (t.situacao !== 'passou' && t.situacao !== 'conta_nao_bate')) return null;
  return `A de ${diaBr(dataNoFuso(t.em))} não vale mais: ${mudou.length === 1 ? 'mudou' : 'mudaram'} ${nomes(mudou)}.`;
}

/** O que impede a nota de teste agora, pelas mesmas perguntas da emissão, no ambiente de teste. Nulo: dá para fazer. */
export function oQueImpedeOTeste(
  l: Pick<LojaDaProntidao, 'config' | 'credencial'>, temProduto: boolean, agora: Date,
): { texto: string; onde: OndeFica | null } | null {
  const naConfiguracao = (texto: string) => ({ texto, onde: CONFIGURACAO });
  if (!l.config) return naConfiguracao(SEM_A_CONFIGURACAO);
  const regime = regimeDaLoja(l.config);
  if (regime.crt !== 1) return { texto: regime.crt === 4 ? regime.detalhe : 'O teste é da nota do Simples Nacional.', onde: null };
  if (regime.trava) return { texto: 'O Regem ainda não emite a nota com o IBS e a CBS por fora do Simples.', onde: null };
  const uf = String(l.config.uf ?? '').trim().toUpperCase();
  if (uf && !temAutorizador(uf))
    return { texto: `O Regem ainda não emite a nota ao consumidor no estado da loja (${uf}). Quem liga o estado é a DMS.`, onde: null };
  const { faltam, fora } = dadosDoEmitente({ ...l.config, ambiente: '2' }, l.credencial);
  if (faltam.length) return naConfiguracao(`Falta na Configuração: ${nomes(faltam, 6)}.`);
  if (fora) return naConfiguracao(fora);
  const certificado = certificadoDaLoja(l.config, l.credencial, agora);
  if (certificado.trava)
    return naConfiguracao(`Certificado digital: ${certificado.detalhe.charAt(0).toLowerCase()}${certificado.detalhe.slice(1)}`);
  const aliquota = aliquotaDaLoja(l.config, agora);
  if (aliquota && !aliquota.vale)
    return naConfiguracao(
      aliquota.motivo ?? `Falta a receita dos 12 meses de ${competenciaBr(aliquota.competencia)}. O número está no PGDAS-D, a declaração do contador.`,
    );
  return temProduto ? null : { texto: 'Nenhum produto à venda: não há o que pôr na nota.', onde: null };
}

/** O Regem sabe o endereço da SEFAZ deste estado. */
function temAutorizador(uf: string): boolean {
  try {
    return !!urlServicoNfce(uf, '2', 'NFeAutorizacao4');
  } catch (e) {
    if (e instanceof UfSemAutorizador) return false;
    throw e;
  }
}

const TESTE: Record<Exclude<SituacaoDoTeste, 'passou'>, { rotulo: string; detalhe: string }> = {
  conta_nao_bate: { rotulo: 'A conta não bate', detalhe: 'A SEFAZ recebeu, mas a conta dos impostos não é a da regra oficial.' },
  parou: { rotulo: 'Parou antes', detalhe: 'O Regem parou a nota de teste antes de mandar.' },
  recusada: { rotulo: 'Recusada', detalhe: 'A SEFAZ recusou a nota de teste.' },
  sem_resposta: { rotulo: 'Sem resposta', detalhe: 'A SEFAZ não respondeu. Faça de novo.' },
};

function notaDeTeste(crt: number, t: LojaDaProntidao['teste'], agora: BaseDoTeste): Parcial {
  if (crt !== 1) return naoVale('O teste é da nota do Simples.');
  if (!t) return { situacao: 'falta', detalhe: 'Ainda não foi feita nesta loja.' };
  const naoVaiMais = venceu(t, mudouDesdeOTeste(t.base, agora));
  if (naoVaiMais) return { situacao: 'conferir', rotulo: 'Refaça', detalhe: naoVaiMais };
  const quando = `Em ${diaBr(dataNoFuso(t.em))}.`;
  if (t.situacao === 'passou') return { ...pronto(quando), rotulo: 'Passou' };
  return { situacao: 'conferir', rotulo: TESTE[t.situacao].rotulo, detalhe: `${quando} ${TESTE[t.situacao].detalhe}` };
}

/**
 * O que falta em UMA loja para a nota de 01/03/2027. `verValores`: a receita, a faixa e a alíquota são só de quem vê valores — o
 * gerente recebe os mesmos itens, sem os números. `podeConfigurar`: sem acesso à Configuração, o caminho não é oferecido.
 */
export function prontidaoDaLoja(l: LojaDaProntidao, agora: Date, quem: { verValores: boolean; podeConfigurar: boolean }) {
  const crt = crtDe(l.config);
  const uf = String(l.config?.uf ?? '').trim().toUpperCase() || null;
  const obrigatorio = crt === 1 && emiteEm(l.config) === 'producao' && dataNoFuso(agora) >= MARCO;
  const emitente = faltaNoEmitente(l);
  const listaDoEstado = !!regrasDaUf(uf).csosn || !!regrasDaUf(uf).cfop;
  const itens: ItemDaProntidao[] = [
    ...(emitente ? [emitente] : []),
    item('ncm', 'NCM em todos os produtos', ncmDosProdutos(l.produtos)),
    item(
      'codigos',
      uf === 'RJ' ? 'Códigos que o Rio aceita' : listaDoEstado ? 'Códigos que o estado aceita' : 'Códigos que a nota aceita',
      codigosDosProdutos(crt, l.produtos),
    ),
    item('classificacao', 'Classificação do IBS e da CBS', classificacaoDosProdutos(crt, l.produtos)),
    item('rbt12', 'Receita dos 12 meses', receitaDosDozeMeses(l.config, agora, quem.verValores, obrigatorio)),
    item('certificado', 'Certificado digital', certificadoDaLoja(l.config, l.credencial, agora)),
    item('taxa_servico', 'Taxa de serviço na nota', taxaDeServico(l.config)),
    item('cnpj_aplicativos', 'CNPJ dos aplicativos', cnpjDosAplicativos(l.canais)),
    item('nota_teste', 'Nota de teste com os impostos novos', notaDeTeste(crt, l.teste, baseDoTeste(l.config, agora))),
  ].map((i) => (quem.podeConfigurar ? i : { ...i, onde: null }));

  const emite = emiteEm(l.config);
  const aliquota = quem.verValores ? aliquotaDaLoja(l.config, agora) : null;
  return {
    emiteEm: emite,
    emiteRotulo: EMITE[emite],
    regime: regimeDaLoja(l.config),
    /** Só quem vê valores recebe. `null` também quando a loja não é do Simples ou o mês ainda não tem a conta. */
    aliquota: aliquota?.vale ? aliquota : null,
    produtosQueTravam: l.produtos.travam,
    /** Quantos itens ainda pedem alguém. */
    pendentes: itens.filter((i) => i.situacao === 'falta' || i.situacao === 'conferir').length,
    itens,
  };
}

/** Quantos dias faltam para 01/03/2027 — e se a data já chegou. */
export function faltaParaOMarco(hoje: string) {
  const faltam = Math.max(0, diasEntre(hoje, MARCO));
  return {
    dia: MARCO,
    faltamDias: faltam,
    jaVale: hoje >= MARCO,
    texto:
      hoje >= MARCO
        ? 'A nota do Simples já leva o IBS e a CBS. O que cada loja precisa ter:'
        : `${faltam === 1 ? 'Falta 1 dia' : `Faltam ${faltam} dias`}. O que cada loja precisa ter até lá:`,
  };
}
