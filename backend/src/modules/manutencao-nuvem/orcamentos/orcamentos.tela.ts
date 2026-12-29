import { DE_PE } from '../../compras-prontas/envio/envio';
import type { EnvioLido } from '../../compras-prontas/envio/envio.banco';
import { type EnvioNaTela, envioNaTela } from '../../compras-prontas/envio/envio.telas';
import { semDinheiro } from '../../compras-prontas/envio/envio.textos';
import { comPonto, diaDito, plural } from '../../cozinha/cozinha-textos';
import { nomeDaLoja } from '../../manutencao/manutencao-tela';
import { maiuscula, reais, type Tom } from '../../manutencao/manutencao-textos';
import { type LojaNaNuvem, quemFoi } from '../manutencao-nuvem.comum';
import { chaveDoNome, type EmpresaDoCadastro, notaDaEmpresa, quemConhece } from './empresas.leitura';
import type { EmpresaLida, OrcamentoLido } from './orcamentos.leitura';
import { EMPRESAS_NO_ORCAMENTO, responderam, sugestaoDe, textoDoOrcamento } from './orcamentos.regras';
import type { DeQue, OrcamentoDePe } from './orcamentos-de-pe';

// OS ORÇAMENTOS LADO A LADO, na tela (M2; MT-6 e MT-13). Funções puras: o preço, o dia em que podem vir e o que inclui, de cada empresa, e o que
// falta em cada uma. Quem não vê valores vê que o orçamento chegou, e "Com o presidente" no lugar do preço.

export const EU_MOSTRO = 'Eu mostro. Quem escolhe e fecha com a empresa é você.';
export const COM_O_PRESIDENTE = 'Com o presidente';
export const COMPRAS_DESLIGADA = 'O envio pelo Regem ainda não está ligado nesta empresa. Copie o texto e mande você.';

/** `falta_mandar`: está no cadastro, e a mensagem ainda não saiu. `por_fora`: a loja fala com ela, e anota aqui. */
export type SituacaoDaEmpresa = 'escolhida' | 'respondeu' | 'nao_faz' | 'falta_mandar' | 'por_fora' | EnvioNaTela['situacao'];

const SELO: Record<SituacaoDaEmpresa, { selo: string; tom: Tom }> = {
  escolhida: { selo: 'Escolhida', tom: 'ok' },
  respondeu: { selo: 'Respondeu', tom: 'info' },
  nao_faz: { selo: 'Não faz', tom: 'info' },
  falta_mandar: { selo: 'Falta mandar', tom: 'warn' },
  por_fora: { selo: 'Esperando a resposta', tom: 'info' },
  mandando: { selo: 'Mandando', tom: 'info' },
  mandado: { selo: 'Esperando a resposta', tom: 'info' },
  respondido: { selo: 'Respondeu: falta anotar', tom: 'warn' },
  sem_resposta: { selo: 'Sem resposta', tom: 'warn' },
  nao_saiu: { selo: 'Não saiu', tom: 'crit' },
  nao_sei: { selo: 'Não sei se foi', tom: 'crit' },
  nao_entregue: { selo: 'Não chegou a ela', tom: 'crit' },
};

/** O que falta, quando o envio não tem o que dizer (a frase dele pode vir vazia, e a linha da empresa nunca fica em branco). */
const O_QUE_FALTA: Partial<Record<SituacaoDaEmpresa, string>> = {
  respondido: 'Leia o que ela escreveu e anote o preço e o dia.',
  mandando: 'A mensagem está saindo.',
  falta_mandar: 'Confira a mensagem e mande.',
  nao_saiu: 'A mensagem não saiu. Confira e mande de novo.',
};
const ANOTE_QUANDO_RESPONDER = 'Quando ela responder, anote aqui o preço e o dia.';

/** Ninguém anotou a resposta dela ainda. */
export const semResposta = (e: Pick<EmpresaLida, 'anotadoEm'>): boolean => e.anotadoEm === null;
/** A mensagem dela pode sair agora: está no cadastro, não respondeu, e nenhuma está a caminho. A que não saiu, ou não chegou, pode ir de novo. */
export const podeSair = (e: Pick<EmpresaLida, 'anotadoEm' | 'fornecedorId'>, ultimo: Pick<EnvioLido, 'situacao'> | null): boolean =>
  semResposta(e) && e.fornecedorId !== null && !(ultimo && DE_PE.includes(ultimo.situacao));

export interface ParaONovo {
  lojas: readonly LojaNaNuvem[];
  de: DeQue;
  /** O que ainda vale; nulo = nenhum. */
  aberto: Pick<OrcamentoLido, 'id' | 'oQue' | 'ate' | 'empresas'> | null;
  /** Quem já fez um serviço de empresa aqui, do mais recente para o mais antigo. */
  jaFez: readonly string[];
  /** Os de `quemConhece` que estão no cadastro, por `chaveDoNome`. */
  cadastro: ReadonlyMap<string, EmpresaDoCadastro>;
  comprasLigada: boolean;
  naoPede: string | null;
}
/** "Pedir orçamento": o que se pede, até quando, e quem a loja já conhece. */
export function telaDoNovo({ lojas, de, aberto, jaFez, cadastro, comprasLigada, naoPede }: ParaONovo) {
  const jaEsta = new Set((aberto?.empresas ?? []).map((e) => chaveDoNome(e.nome)));
  const empresas = quemConhece(de, jaFez)
    .filter((n) => !jaEsta.has(chaveDoNome(n)))
    .map((nome) => {
      const c = cadastro.get(chaveDoNome(nome));
      return { fornecedorId: c?.id ?? null, nome: c?.nome ?? nome, contato: c?.contato ?? null, nota: notaDaEmpresa({ nome, vendeu: c?.vendeu ?? false }, de, jaFez) };
    });
  return {
    de: { que: de.que, id: de.id, nome: de.nome },
    lojaId: de.loja.id,
    loja: nomeDaLoja(lojas, de.loja.id),
    hoje: de.loja.hoje,
    /** Com um orçamento aberto, as empresas entram nele e orçam a mesma coisa: o texto e a data não mudam. */
    aberto: aberto ? { id: aberto.id, empresas: aberto.empresas.length } : null,
    oQue: aberto?.oQue ?? de.oQue,
    ate: aberto ? aberto.ate : de.ate,
    quantas: de.loja.nuvem.quantasEmpresas,
    cabem: EMPRESAS_NO_ORCAMENTO - (aberto?.empresas.length ?? 0),
    empresas,
    compras: { ligada: comprasLigada, porque: comprasLigada ? null : COMPRAS_DESLIGADA },
    /** Por que esta pessoa não manda; ela ainda anota o orçamento que recebeu. */
    naoPede,
    emUso: de.emUso,
  };
}

export interface EmpresaNaTela {
  id: string;
  nome: string;
  fornecedorId: string | null;
  situacao: SituacaoDaEmpresa;
  selo: string;
  tom: Tom;
  /** O que ela respondeu, ou o que falta. */
  linha: string;
  /** Para quem não vê valores, "Com o presidente". Nulo = ainda não há preço. */
  preco: string | null;
  /** Só para quem vê. */
  precoCentavos?: number | null;
  vemEm: string | null;
  inclui: string | null;
  naoFaz: boolean;
  anotado: string | null;
  envio: EnvioNaTela | null;
  /** O preço e o dia que ela escreveu, lidos por código, para a pessoa conferir no campo. Só para quem vê valores. */
  sugestao?: { precoCentavos: number | null; vemEm: string | null; texto: string } | null;
  pode: { anotar: boolean; escolher: boolean; desfazerEscolha: boolean; mandar: boolean; resolver: boolean };
}

export interface ParaATela {
  lojas: readonly LojaNaNuvem[];
  ve: boolean;
  muda: boolean;
  quemId: string | null;
  /** Por que esta pessoa não manda pedido de orçamento; nulo = manda. */
  naoPede: string | null;
  comprasLigada: boolean;
  /** Quem pede, como a empresa lê. */
  quem: string;
  /** A última mensagem de cada rascunho. */
  envios: ReadonlyMap<string, EnvioLido>;
}

function empresaNaTela(e: EmpresaLida, x: OrcamentoDePe, p: ParaATela): EmpresaNaTela {
  const { loja } = x.de;
  const ultimo = (e.rascunhoId && p.envios.get(e.rascunhoId)) || null;
  const envio = ultimo && envioNaTela(ultimo, loja, new Date(loja.agora), p.ve);
  const temPreco = e.precoCentavos !== null;
  const mandaPeloRegem = p.comprasLigada && e.fornecedorId !== null;
  const situacao: SituacaoDaEmpresa =
    e.escolhidaEm !== null ? 'escolhida' : temPreco ? 'respondeu' : e.naoFaz ? 'nao_faz' : (envio?.situacao ?? (mandaPeloRegem ? 'falta_mandar' : 'por_fora'));
  const inclui = e.inclui === null || p.ve ? e.inclui : semDinheiro(e.inclui) === e.inclui ? e.inclui : 'Tem valores: quem vê os valores lê aqui.';
  const vem = e.vemEm && `Pode vir ${diaDito(e.vemEm, loja.hoje)}`;
  const linha = temPreco
    ? [vem ?? 'Não disse o dia', inclui].filter(Boolean).map((t) => comPonto(t!)).join(' ')
    : e.naoFaz
      ? ['Disse que não faz.', inclui && comPonto(inclui)].filter(Boolean).join(' ')
      : envio?.frase || (O_QUE_FALTA[situacao] ?? ANOTE_QUANDO_RESPONDER);
  const sugestao = p.ve && semResposta(e) && ultimo ? sugestaoDe(ultimo.respostas.map((r) => ({ dia: loja.relogio.dia(Date.parse(r.em)), texto: r.texto })), loja.hoje) : null;
  return {
    id: e.id,
    nome: e.nome,
    fornecedorId: e.fornecedorId,
    situacao,
    ...SELO[situacao],
    linha,
    preco: !temPreco ? null : p.ve ? (e.precoCentavos === 0 ? 'Não cobram' : reais(e.precoCentavos!)) : COM_O_PRESIDENTE,
    ...(p.ve ? { precoCentavos: e.precoCentavos } : {}),
    vemEm: e.vemEm,
    inclui,
    naoFaz: e.naoFaz,
    anotado: e.anotadoEm === null ? null : `Anotado por ${quemFoi(e.anotadoPorNome)} em ${diaDito(loja.relogio.dia(e.anotadoEm), loja.hoje)}`,
    envio,
    ...(p.ve
      ? {
          sugestao: sugestao && {
            ...sugestao,
            texto: `Ela escreveu ${[sugestao.precoCentavos !== null ? reais(sugestao.precoCentavos) : '', sugestao.vemEm ? diaDito(sugestao.vemEm, loja.hoje) : ''].filter(Boolean).join(' e ')}. Confira antes de guardar.`,
          },
        }
      : {}),
    pode: {
      // Quem não vê valores anota o preço que recebeu, e corrige só o que ele mesmo anotou.
      anotar: p.muda && x.vale && (!temPreco || p.ve || (e.anotadoPor !== null && e.anotadoPor === p.quemId)),
      escolher: p.ve && x.vale && temPreco && e.escolhidaEm === null,
      desfazerEscolha: p.ve && x.vale && e.escolhidaEm !== null,
      mandar: p.naoPede === null && p.comprasLigada && x.vale && podeSair(e, ultimo),
      resolver: p.muda && !!envio?.podeResolver,
    },
  };
}

/** "2 orçamentos chegaram, 1 sem resposta". */
export function resumoDoOrcamento(empresas: readonly EmpresaLida[], hoje: string): string {
  const escolhida = empresas.find((e) => e.escolhidaEm !== null);
  if (escolhida) return `Escolhida: ${escolhida.nome}${escolhida.vemEm ? `, para ${diaDito(escolhida.vemEm, hoje)}` : ''}`;
  const chegaram = responderam(empresas).length;
  const faltam = empresas.filter(semResposta).length;
  if (!chegaram) return faltam ? 'Ninguém respondeu ainda' : 'Nenhuma faz este serviço';
  return `${orcamentosChegaram(chegaram)}${faltam ? `, ${faltam} sem resposta` : ''}`;
}
export const orcamentosChegaram = (n: number): string => plural(n, 'orçamento chegou', 'orçamentos chegaram');

export function telaDoOrcamento(x: OrcamentoDePe, p: ParaATela) {
  const { o, de, vale } = x;
  const { loja } = de;
  const noDia = (em: number): string => diaDito(loja.relogio.dia(em), loja.hoje);
  return {
    id: o.id,
    versao: o.versao,
    de: { que: de.que, id: de.id, nome: de.nome },
    lojaId: loja.id,
    loja: nomeDaLoja(p.lojas, loja.id),
    hoje: loja.hoje,
    oQue: o.oQue,
    ate: o.ate,
    precisa: o.ate && o.ate > loja.hoje ? `Precisa até ${diaDito(o.ate, loja.hoje)}` : 'Precisa o quanto antes',
    pedido: `${o.criadoPorNome ? `${quemFoi(o.criadoPorNome)} pediu` : 'Pedido'} em ${noDia(o.criadoEm)}`,
    aberto: vale,
    /** Por que ele acabou. */
    fim: vale ? null : o.encerradoEm !== null ? `Encerrado em ${noDia(o.encerradoEm)}.` : de.que === 'servico' ? 'O serviço já foi feito: este orçamento acabou.' : 'O conserto já foi feito: este orçamento acabou.',
    resumo: maiuscula(resumoDoOrcamento(o.empresas, loja.hoje)),
    empresas: o.empresas.map((e) => empresaNaTela(e, x, p)),
    dica: EU_MOSTRO,
    /** O texto para copiar, para quem pede. */
    texto: p.muda ? textoDoOrcamento({ de: p.quem, oQue: o.oQue, ate: o.ate, hoje: loja.hoje }) : null,
    compras: { ligada: p.comprasLigada, porque: p.comprasLigada ? null : COMPRAS_DESLIGADA },
    quantas: loja.nuvem.quantasEmpresas,
    cabem: Math.max(0, EMPRESAS_NO_ORCAMENTO - o.empresas.length),
    pode: { pedirMais: p.muda && vale && de.emUso && o.empresas.length < EMPRESAS_NO_ORCAMENTO, encerrar: p.muda && vale, porque: p.muda ? p.naoPede : null },
  };
}
export type TelaDoOrcamento = ReturnType<typeof telaDoOrcamento>;
