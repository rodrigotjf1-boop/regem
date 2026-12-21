import type { Experiencia } from '../experiencia';
import { DIAS_DE_CADA_PRAZO } from '../experiencia';
import {
  aceite,
  clausulaAssinatura,
  clausulaDadosPessoais,
  clausulaDescontos,
  clausulaFuncaoELocal,
  clausulaImagem,
  clausulaMenor,
  clausulaOutrasRegras,
  clausulaPericulosidade,
  clausulaRegulamento,
  clausulaSaudeESeguranca,
  clausulaSigilo,
  clausulaUniforme,
  clausulaValeTransporte,
  DadosComuns,
  numerar,
} from './clausulas-v3';
import { BaseColetiva, contratoClt12x36V1, contratoClt5x2V1, DadosDoClt } from './clt-v1';
import { Clausula, dataBr, DocumentoMontado, genero } from './comum';

// OS CONTRATOS CLT 12x36 E 5x2, versão 3 (pedido do dono de 20/12/2026: "o padrão sempre começa com contrato de experiência" e
// "cláusula sem brecha"). A jornada, os domingos e o salário são os da versão 1, palavra por palavra (saem dela); as cláusulas
// comuns são as da versão 3 (`clausulas-v3.ts`). O novo: a EXPERIÊNCIA de 45 dias com as duas datas escritas, a prorrogação
// automática por mais 45 só uma vez, e o fim de cada uma (`experiencia.ts` tem a regra e as fontes); sem a cláusula do art. 481
// (o eSocial leva `clauAssec` "N"); as garantias da gestante e do acidente valendo também na experiência (TST, Súmulas 244, III,
// e 378, III; o Tema 497 do STF pede só a gravidez antes da dispensa). Quem já foi admitido na empresa entra sem experiência.
// NÃO MUDE ESTE ARQUIVO (nem o `clt-v1.ts`): texto novo = `clt-v4.ts`.

export const VERSAO_CLT_12X36_V3 = 'clt-12x36-v3';
export const VERSAO_CLT_5X2_V3 = 'clt-5x2-v3';

export interface DadosDoCltV3 extends DadosDoClt {
  regulamentoVersao: string | null;
  vtQuer: boolean;
  /** 30 para o entregador de moto (`periculosidadeDoTurno`); 0 para os outros. */
  periculosidadePct: number;
  menor18: boolean;
  /** As datas da experiência (`prazosDaExperiencia`); nulo = o contrato já nasce sem prazo (quem já foi admitido aqui). */
  experiencia: Experiencia | null;
}

function comoE(e: Experiencia | null): Clausula {
  if (!e) {
    return {
      titulo: 'Como é este contrato',
      texto:
        'É um contrato de trabalho sem data para acabar e sem período de experiência (CLT, art. 443). A loja registra o contrato ' +
        'na Carteira de Trabalho Digital antes do primeiro dia de trabalho.',
    };
  }
  return {
    titulo: 'Experiência',
    texto:
      `O contrato começa com experiência de ${DIAS_DE_CADA_PRAZO} dias, de ${dataBr(e.inicio)} a ${dataBr(e.fimPrimeiro)} (CLT, ` +
      'arts. 443, §2º, "c", e 445, parágrafo único). Se nenhuma das partes avisar por escrito, até esse dia, que não quer ' +
      `continuar, a experiência se prorroga uma única vez, sozinha, por mais ${DIAS_DE_CADA_PRAZO} dias, até ` +
      `${dataBr(e.fimProrrogado)} (CLT, art. 451; TST, Súmula 188). Se o trabalho continuar depois desse dia, o contrato passa a ` +
      'ser sem data para acabar. A loja registra o contrato na Carteira de Trabalho Digital antes do primeiro dia de trabalho.',
  };
}

function fim(e: Experiencia | null): Clausula {
  const depois =
    'Qualquer das partes pode encerrar, por escrito e com o aviso prévio da lei (CLT, art. 487). As verbas são pagas em até 10 ' +
    'dias do fim (CLT, art. 477, §6º).';
  if (!e) {
    return {
      titulo: 'Fim do contrato',
      texto: `${depois} A garantia de emprego da gestante e a do acidente de trabalho valem como a lei diz (ADCT, art. 10, II, "b"; Lei 8.213/1991, art. 118).`,
    };
  }
  return {
    titulo: 'Fim do contrato',
    texto:
      'Na experiência, a parte que não quiser continuar avisa por escrito até o último dia do prazo, e o contrato acaba nesse ' +
      'dia, sem aviso prévio. Quem encerrar antes do fim do prazo, sem justa causa, paga à outra parte a metade do que seria ' +
      'devido até o fim dele; quem trabalha paga só o prejuízo que causar, até esse mesmo valor (CLT, arts. 479 e 480). Este ' +
      'contrato não tem a cláusula de encerrar antes com aviso prévio (CLT, art. 481). Depois da experiência: ' +
      `${depois.charAt(0).toLowerCase()}${depois.slice(1)} A garantia de emprego da gestante e a do acidente de trabalho valem ` +
      'também na experiência (ADCT, art. 10, II, "b"; Lei 8.213/1991, art. 118; TST, Súmulas 244, III, e 378, III).',
  };
}

/** O contrato da versão 1 com as cláusulas da versão 3 em volta: a 1ª (função e local), a experiência, o miolo e o fim. */
function amarrar(v1: DocumentoMontado, versao: string, d: DadosDoCltV3): DocumentoMontado {
  const g = genero(d.partes.pessoa.sexo);
  const comuns: DadosComuns = { g, intermitente: false, regulamentoVersao: d.regulamentoVersao, vtQuer: d.vtQuer, menor18: d.menor18 };
  const [, ...miolo] = v1.clausulas;
  const ponto: Clausula = {
    titulo: 'Ponto, noite e hora extra',
    texto:
      'As horas são as marcadas no ponto da loja: a entrada, o intervalo e a saída, na hora em que acontecem, cada pessoa com a ' +
      'própria marcação. O trabalho das 22h às 5h tem a hora de 52 min 30 s e o adicional de 20% (CLT, art. 73). A hora extra, ' +
      'pedida ou autorizada pela loja, vale pelo menos 50% a mais (CLT, art. 59, §1º).',
  };
  return {
    ...v1,
    versao,
    resumo: d.experiencia
      ? `${v1.resumo} · experiência até ${dataBr(d.experiencia.fimPrimeiro)}, prorrogável até ${dataBr(d.experiencia.fimProrrogado)}`
      : `${v1.resumo} · sem experiência`,
    clausulas: numerar([
      clausulaFuncaoELocal(d.funcao, d.partes.empregadora.loja, false),
      comoE(d.experiencia),
      ...miolo,
      clausulaPericulosidade(g, d.periculosidadePct),
      ponto,
      clausulaValeTransporte(comuns),
      clausulaDescontos(g),
      clausulaUniforme(g),
      clausulaSaudeESeguranca(g),
      clausulaRegulamento(comuns),
      clausulaSigilo(g),
      clausulaDadosPessoais(g),
      clausulaImagem(),
      clausulaMenor(comuns),
      fim(d.experiencia),
      clausulaOutrasRegras(),
      clausulaAssinatura(comuns),
    ]),
    aceite: aceite('contrato', d.partes.pessoa.nome, d.menor18),
  };
}

export function contratoClt12x36V3(d: DadosDoCltV3 & { base: BaseColetiva }): DocumentoMontado {
  return amarrar(contratoClt12x36V1(d), VERSAO_CLT_12X36_V3, d);
}

export function contratoClt5x2V3(d: DadosDoCltV3): DocumentoMontado {
  return amarrar(contratoClt5x2V1(d), VERSAO_CLT_5X2_V3, d);
}
