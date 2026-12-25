// A NOTA DE TESTE COM OS IMPOSTOS NOVOS (FR-8) — o que vai nela, o que a resposta da SEFAZ quer dizer e as palavras da tela. Funções puras:
// quem lê o cadastro, emite e guarda é o `fiscal-conferencia-nota-teste.service.ts`.
//
// Duas perguntas, e as duas precisam de sim. A SEFAZ aceita? Ela confere o formato, a assinatura e os códigos. A conta está certa? O Regem a
// refaz pela regra oficial, linha por linha (`fiscal-conferencia.conta.ts`): a SEFAZ ainda não recusa a falta dos campos novos (NT
// 2025.002-RTC), então o "aceita" sozinho não basta.
import { BadGatewayException } from '@nestjs/common';
import { dataNoFuso, horaNoFuso, somarDias } from '../../common/data';
import { CCLASSTRIB_ACEITOS, cClassTribDoProduto } from '../fiscal/ibscbs-classificacao';
import { deInteiro, janelaDaRbt12, paraInteiro, PARTE_CBS, PARTE_IBS } from '../fiscal/ibscbs-simples';
import type { NfceItem } from '../fiscal/nfce-xml.builder';
import { codigosNaNota, problemaDoNcm, problemasDosCodigos } from '../fiscal/regras-uf';
import type { Loja } from './fiscal-conferencia.comum';
import { conferirAConta, type ContaConferida } from './fiscal-conferencia.conta';
import { venceu, type aliquotaDaLoja, type SituacaoDoTeste } from './fiscal-conferencia.prontidao';
import {
  bebidaAlcoolica, estadoNaFrase, fontesPorId, NOME_DA_CLASSIFICACAO, origemNaNota, type Contexto, type ProdutoFiscal,
} from './fiscal-conferencia.regras';
import { comMaiuscula, CONFIGURACAO, diaComSemana, emReais, mesEscrito, nomes, type OndeFica } from './fiscal-conferencia.textos';

// ─── O que vai na nota ───────────────────────────────────────────────────────────────────────────────────────────────────

/** Um produto de cada tipo, nesta ordem: é o que muda a linha da nota do Simples. */
export const TIPOS = ['casa', 'revenda', 'icms_pago', 'alcool'] as const;
export type TipoDoItem = (typeof TIPOS)[number];
const NOME_DO_TIPO: Record<TipoDoItem, string> = {
  casa: 'feito na casa', revenda: 'revenda', icms_pago: 'revenda com o ICMS já pago', alcool: 'bebida alcoólica',
};

/** O tipo pelos códigos que vão na nota. */
export function tipoDoItem(p: ProdutoFiscal): TipoDoItem {
  if (bebidaAlcoolica(p.ncm)) return 'alcool';
  if (codigosNaNota(p).csosn === '500') return 'icms_pago';
  return origemNaNota(p);
}

export type Candidato = { id: string; nome: string; cadastro: ProdutoFiscal; vendidoCentavos: number };

/** O mais vendido de cada tipo — com os códigos dele, também os que fazem a nota parar. Empate: o nome e o id. */
export function escolherOsItens<T extends Candidato>(aVenda: readonly T[]): (T & { tipo: TipoDoItem })[] {
  const melhor = new Map<TipoDoItem, T>();
  const naFrente = (a: T, b: T) =>
    a.vendidoCentavos !== b.vendidoCentavos ? a.vendidoCentavos > b.vendidoCentavos : a.nome !== b.nome ? a.nome < b.nome : a.id < b.id;
  for (const p of aVenda) {
    const tipo = tipoDoItem(p.cadastro);
    const tem = melhor.get(tipo);
    if (!tem || naFrente(p, tem)) melhor.set(tipo, p);
  }
  return TIPOS.flatMap((tipo) => {
    const p = melhor.get(tipo);
    return p ? [{ ...p, tipo }] : [];
  });
}

/** Os preços do cadastro, em reais. O total não passa do valor em que a nota pede o CPF; sem preço no cadastro, R$ 1,00. */
export function precosDoTeste(precos: readonly (string | number | null)[], limiteSemCpf: number): number[] {
  const teto = Math.max(Math.floor(limiteSemCpf / Math.max(precos.length, 1)), 1) * 100;
  return precos.map((p) => Math.min(Math.max(Math.round(Number(p ?? 0) * 100), 0) || 100, teto) / 100);
}

/** Por que a nota com este produto não sai, com as funções que a emissão usa (as de `aNotaNaoSai`). Nulo: ela sai. */
export function porQueNaoSai(p: ProdutoFiscal, ctx: Contexto): string | null {
  const ncm = problemaDoNcm(p.ncm);
  if (ncm) return ncm === 'sem_ncm' ? 'está sem o NCM' : 'está com o NCM incompleto';
  const [codigo] = problemasDosCodigos(ctx.uf, ctx.crt, p);
  if (codigo) {
    if (codigo.motivo === 'cfop_do_500') return `está com o ICMS já pago (CSOSN 500) e o CFOP ${codigo.valor}`;
    const quem = codigo.motivo === 'csosn_nacional' || !ctx.uf ? 'a nota ao consumidor' : estadoNaFrase(ctx.uf).quem;
    return `está com o ${codigo.campo.toUpperCase()} ${codigo.valor}, que ${quem} não aceita`;
  }
  const classificacao = cClassTribDoProduto({ ...p, ibscbsCClassTrib: p.cClassTrib });
  return ctx.ibsCbsObrigatorio && !(CCLASSTRIB_ACEITOS as readonly string[]).includes(classificacao)
    ? `está com a classificação ${classificacao}, que a nota não leva`
    : null;
}

export type LinhaDoTeste = {
  nome: string;
  quantidade: number;
  valorCentavos: number;
  classificacao: { codigo: string; nome: string } | null;
  /** Nulos: ainda não foi feita, ou ela não chegou a ser autorizada. */
  cbsCentavos: number | null;
  ibsCentavos: number | null;
  /** A conta da nota é a da regra oficial? Nulo: não foi conferida. */
  igual: boolean | null;
};
export type TotalDoTeste = Pick<LinhaDoTeste, 'valorCentavos' | 'cbsCentavos' | 'ibsCentavos' | 'igual'>;

/** As linhas como saem na nota; com a conta conferida, os impostos de cada uma. */
export function linhasDoTeste(itens: readonly NfceItem[], conta: ContaConferida | null): { linhas: LinhaDoTeste[]; total: TotalDoTeste } {
  const linhas = itens.map((i, n): LinhaDoTeste => {
    const dela = conta?.linhas[n] ?? null;
    return {
      nome: i.descricao, quantidade: i.quantidade, valorCentavos: Math.round(i.quantidade * i.precoUnitario * 100),
      classificacao: i.cClassTrib ? { codigo: i.cClassTrib, nome: NOME_DA_CLASSIFICACAO[i.cClassTrib] ?? '' } : null,
      cbsCentavos: dela?.cbsCentavos ?? null, ibsCentavos: dela?.ibsCentavos ?? null, igual: dela?.igual ?? null,
    };
  });
  return {
    linhas,
    total: {
      valorCentavos: linhas.reduce((s, l) => s + l.valorCentavos, 0),
      cbsCentavos: conta?.total.cbsCentavos ?? null, ibsCentavos: conta?.total.ibsCentavos ?? null, igual: conta?.total.igual ?? null,
    },
  };
}

// ─── A alíquota ──────────────────────────────────────────────────────────────────────────────────────────────────────────

type Aliquota = Extract<NonNullable<ReturnType<typeof aliquotaDaLoja>>, { vale: true }>;
export type ItemDaAliquota = { rotulo: string; valor: string; detalhe: string | null };

const porcento = (v: string) => `${v.replace('.', ',')}%`;
const mesDoAno = (dia: string) => `${mesEscrito(dia)} de ${dia.slice(0, 4)}`;

/** "De onde sai a alíquota". */
export function deOndeSaiAAliquota(a: Aliquota): ItemDaAliquota[] {
  const { inicio, fimExclusivo } = janelaDaRbt12(a.competencia);
  const meses = `De ${mesDoAno(inicio)} a ${mesDoAno(somarDias(fimExclusivo, -1))}`;
  return [
    {
      rotulo: 'Receita dos 12 meses', valor: emReais(Number(paraInteiro(a.rbt12 ?? '0', 2))),
      detalhe: `${meses}, ${a.origem === 'informada' ? 'do PGDAS-D' : 'pelas vendas do Regem'}.`,
    },
    { rotulo: 'Faixa do Simples', valor: `${a.faixa}ª, no Anexo I`, detalhe: null },
    { rotulo: 'Alíquota da loja', valor: porcento(a.efetiva), detalhe: null },
    { rotulo: 'A parte da CBS', valor: porcento(a.pCBSSN), detalhe: `${porcento(deInteiro(PARTE_CBS, 2))} da alíquota.` },
    { rotulo: 'A parte do IBS', valor: porcento(a.pIBSSN), detalhe: `${porcento(deInteiro(PARTE_IBS, 2))} da alíquota.` },
  ];
}

// ─── O resultado ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** O que a emissão devolve da nota de teste (`FiscalService.emitirNotaDeTeste`). */
export type NotaEmitida = {
  status?: string | null; simulada?: boolean | null; cstat?: string | null; motivo?: string | null; xml?: string | null;
  serie?: number | null; numero?: number | null; chave?: string | null;
};
export type Resultado = {
  situacao: SituacaoDoTeste;
  /** O que a SEFAZ respondeu, ou por que o Regem parou antes. */
  frase: string | null;
  cstat: string | null;
  /** O produto que parou a nota, para abrir. */
  produto: { id: string; nome: string } | null;
  onde: OndeFica | null;
  conta: ContaConferida | null;
};
type NaNota = { id: string; nome: string };

const semConta = (r: Omit<Resultado, 'conta'>): Resultado => ({ ...r, conta: null });

/** O Regem parou antes de mandar: o produto que não sai, ou a frase da emissão. Nada foi à SEFAZ. */
export function parouAntes(frase: string, itens: readonly NaNota[], produto: NaNota | null = null): Resultado {
  const citado = produto ?? itens.find((i) => frase.includes(i.nome)) ?? null;
  return semConta({
    situacao: 'parou', frase, cstat: null, onde: citado ? null : CONFIGURACAO, produto: citado ? { id: citado.id, nome: citado.nome } : null,
  });
}

/** O serviço da SEFAZ parado (108 e 109): ela respondeu, mas não olhou a nota. */
const SERVICO_PARADO = new Set(['108', '109']);

/** O item que a rejeição cita ("[nItem: 2]"), contado a partir do 1. */
const itemCitado = (motivo: string, itens: readonly NaNota[]) => {
  const n = Number(/nItem\s*[:=]?\s*(\d{1,3})/i.exec(motivo)?.[1]);
  const i = itens[n - 1];
  return i ? { id: i.id, nome: i.nome } : null;
};

/** O que a resposta da SEFAZ quer dizer. Sem resposta nunca vira "autorizada", e a nota simulada não prova nada. */
export function lerResultado(
  r: { nota: NotaEmitida; falha: Error | null }, esperado: { classificacoes: readonly string[]; receita: string }, itens: readonly NaNota[],
): Resultado {
  const { nota, falha } = r;
  const frase = nota.motivo?.trim() || falha?.message || null;
  const cstat = nota.cstat ? String(nota.cstat) : null;
  if (nota.simulada) return parouAntes('Sem o certificado digital, nada foi à SEFAZ.', itens);
  if (nota.status === 'autorizada') {
    const conta = conferirAConta(String(nota.xml ?? ''), esperado);
    return { situacao: conta.igual ? 'passou' : 'conta_nao_bate', frase, cstat, produto: null, onde: null, conta };
  }
  if (nota.status === 'pendente' || SERVICO_PARADO.has(cstat ?? ''))
    return semConta({ situacao: 'sem_resposta', frase, cstat, produto: null, onde: null });
  // A resposta com o código dela, ou a chamada que ela não aceitou.
  if (cstat || falha instanceof BadGatewayException)
    return semConta({ situacao: 'recusada', frase, cstat, produto: itemCitado(frase ?? '', itens), onde: null });
  return parouAntes(frase ?? 'A nota não chegou a sair do Regem.', itens);
}

// ─── O que fica guardado ─────────────────────────────────────────────────────────────────────────────────────────────────

/** `fiscal_conferencia_loja.nota_teste`: a última nota de teste, e a que está sendo feita agora. */
export type TesteGuardado = Omit<Resultado, 'conta' | 'situacao'> & {
  /** A tentativa que a fez: repetida, devolve isto (V149). */
  chave: string;
  linhas: LinhaDoTeste[];
  total: TotalDoTeste;
  aliquota: ItemDaAliquota[];
  /** A série e o número só de teste, com a chave de acesso. Nulos quando ela parou antes. */
  nota: { serie: number; numero: number; chave: string | null } | null;
  /** O que não bateu com a regra oficial, para o suporte da DMS. */
  problemas: string[];
};

/** Quanto tempo a vez de quem está fazendo vale. A SEFAZ tem até 45 segundos: passou disto, o processo caiu no meio (V80). */
export const SEGUNDOS_DA_VEZ = 120;

// ─── A tela ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type NotaDeTeste = {
  loja: Loja;
  /** Por que não dá para fazer agora. Nulo: dá. */
  impede: { texto: string; onde: OndeFica | null } | null;
  ultima: {
    estado: 'nunca' | SituacaoDoTeste;
    vencida: boolean;
    titulo: string;
    texto: string;
    produto: { id: string; nome: string } | null;
    onde: OndeFica | null;
  };
  linhas: LinhaDoTeste[];
  total: TotalDoTeste | null;
  aliquota: ItemDaAliquota[];
  /** O que a pessoa lê antes de fazer. */
  antes: string[];
  fontes: ReturnType<typeof fontesPorId>;
};

export const EM_CURSO = 'A nota de teste desta loja está sendo feita agora. Espere um minuto e abra de novo.';

type Ultima = { situacao: SituacaoDoTeste; em: Date; nota: TesteGuardado };

/** O resultado em duas frases. Quem mostra só repete (V74). */
function contarAUltima(u: Ultima | null, mudou: readonly string[], hoje: string): NotaDeTeste['ultima'] {
  if (!u)
    return {
      estado: 'nunca', vencida: false, titulo: 'Nenhuma nota de teste com os impostos novos ainda',
      texto: 'Faça uma antes de 01/03/2027. Se algo faltar, aparece aqui, e não no balcão.', produto: null, onde: null,
    };
  const { frase, cstat, produto, onde, linhas, total } = u.nota;
  const quando = `${comMaiuscula(diaComSemana(dataNoFuso(u.em), hoje))}, às ${horaNoFuso(u.em)}.`;
  const contar = (titulo: string, texto: string, vencida = false) => ({ estado: u.situacao, vencida, titulo, texto, produto, onde });

  const naoVale = venceu(u, mudou);
  if (naoVale) return contar('Refaça a nota de teste', naoVale, true);
  switch (u.situacao) {
    case 'passou':
      return contar(
        `Passou na SEFAZ, e a conta bate ${linhas.length === 1 ? 'na linha' : `nas ${linhas.length} linhas`}`,
        `${quando} Autorizada no ambiente de teste, sem valor fiscal. Refaça se mudar o regime, a receita dos 12 meses ou a versão da nota.`,
      );
    case 'conta_nao_bate': {
      const erradas = [...linhas.filter((l) => l.igual === false).map((l) => l.nome), ...(total.igual === false ? ['no total'] : [])];
      return contar(
        'A SEFAZ aceitou, mas a conta não bate',
        `${quando} Os impostos novos não são os da regra oficial${erradas.length ? `: ${nomes(erradas)}` : ''}. Não é o seu cadastro: é a conta ` +
          'do Regem. Fale com o suporte da DMS.',
      );
    }
    case 'parou':
      return contar('O Regem parou antes de mandar', frase ?? 'A nota não chegou a sair do Regem.');
    case 'recusada':
      return contar(
        'A SEFAZ recusou a nota de teste',
        `${quando} ${frase ? `A resposta dela: ${frase}${/[.!?]$/.test(frase) ? '' : '.'}` : `O código dela: ${cstat ?? 'sem código'}.`}`,
      );
    case 'sem_resposta':
      return contar(
        'A SEFAZ não respondeu',
        'Nada com valor fiscal saiu. Tente de novo em alguns minutos; as vendas não dependem do teste.',
      );
  }
}

/** O que a tela mostra: a última nota ou, antes da primeira, o que iria nela. */
export function montarANotaDeTeste(p: {
  loja: Loja;
  hoje: string;
  uf: string | null;
  impede: NotaDeTeste['impede'];
  emCurso: boolean;
  ultima: Ultima | null;
  /** O que mudou desde a última (`mudouDesdeOTeste`). */
  mudou: readonly string[];
  /** Os itens que iriam agora. */
  itens: { tipo: TipoDoItem; item: NfceItem }[];
  aliquota: ReturnType<typeof aliquotaDaLoja>;
}): NotaDeTeste {
  const previa = linhasDoTeste(p.itens.map((i) => i.item), null);
  const agora = p.aliquota?.vale ? deOndeSaiAAliquota(p.aliquota) : [];
  // A alíquota de uma nota que a SEFAZ autorizou é a daquele dia; nas outras, a de agora.
  const conferida = p.ultima?.situacao === 'passou' || p.ultima?.situacao === 'conta_nao_bate';
  const tipos = p.itens.map((i) => NOME_DO_TIPO[i.tipo]);
  return {
    loja: p.loja,
    impede: p.impede ?? (p.emCurso ? { texto: EM_CURSO, onde: null } : null),
    ultima: contarAUltima(p.ultima, p.mudou, p.hoje),
    linhas: p.ultima?.nota.linhas ?? previa.linhas,
    total: p.ultima ? p.ultima.nota.total : previa.linhas.length ? previa.total : null,
    aliquota: (conferida && p.ultima?.nota.aliquota) || agora,
    antes: [
      `Vai ao ambiente de teste da SEFAZ ${p.uf ? estadoNaFrase(p.uf).de : 'do estado'}. Não tem valor fiscal e não mexe no caixa.`,
      tipos.length === 1 ? `Leva um produto: ${tipos[0]}.` : `Leva um produto de cada tipo: ${nomes(tipos)}.`,
      'Usa uma série só de teste. A numeração das notas de verdade não anda.',
    ],
    fontes: fontesPorId(['BR-66', 'BR-68', 'BR-61', 'BR-9', 'BR-42']),
  };
}
