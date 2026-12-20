import {
  aceite,
  clausulaAssinatura,
  clausulaDadosPessoais,
  clausulaDescontos,
  clausulaImagem,
  clausulaOutrasRegras,
  clausulaPericulosidade,
  clausulaRegulamento,
  clausulaSigilo,
  clausulaUniforme,
  clausulaValeTransporte,
  DadosComuns,
  numerar,
} from './clausulas-v2';
import { BaseColetiva, contratoClt12x36V1, contratoClt5x2V1, DadosDoClt } from './clt-v1';
import { Clausula, DocumentoMontado, genero } from './comum';

// OS CONTRATOS CLT 12x36 E 5x2, versão 2 (pedido do dono de 20/12/2026: "contrato bem amarrado"). A função, a jornada, os
// domingos e o salário são os da versão 1, palavra por palavra (por isso saem dela); entram o registro, o ponto com a noite e
// a hora extra, os 30% de quem entrega de moto, o vale-transporte, os descontos, o uniforme, o regulamento interno, o sigilo,
// os dados pessoais, a imagem FORA do contrato, o fim do contrato, a assinatura eletrônica e o aviso de aceite. SEM período de
// experiência: o contrato por prazo certo (CLT, art. 445, parágrafo único) pede a data do fim também no eSocial, e o dono não
// decidiu — hoje o contrato é por prazo indeterminado. NÃO MUDE ESTE ARQUIVO (nem o `clt-v1.ts`): texto novo = `clt-v3.ts`.

export const VERSAO_CLT_12X36_V2 = 'clt-12x36-v2';
export const VERSAO_CLT_5X2_V2 = 'clt-5x2-v2';

export interface DadosDoCltV2 extends DadosDoClt {
  regulamentoVersao: string | null;
  vtQuer: boolean;
  /** 30 para o entregador de moto (`periculosidadeDoTurno`); 0 para os outros. */
  periculosidadePct: number;
}

/** O contrato da versão 1 com as cláusulas novas em volta: a 1ª (função e local), as novas do começo, o miolo e o fim. */
function amarrar(v1: DocumentoMontado, versao: string, d: DadosDoCltV2): DocumentoMontado {
  const g = genero(d.partes.pessoa.sexo);
  const comuns: DadosComuns = { g, intermitente: false, regulamentoVersao: d.regulamentoVersao, vtQuer: d.vtQuer };
  const [funcaoELocal, ...miolo] = v1.clausulas;
  const comoE: Clausula = {
    titulo: 'Como é este contrato',
    texto:
      'É um contrato de trabalho sem data para acabar (CLT, art. 443). A loja registra o contrato na Carteira de Trabalho Digital ' +
      'antes do primeiro dia de trabalho.',
  };
  const ponto: Clausula = {
    titulo: 'Ponto, noite e hora extra',
    texto:
      'As horas são as marcadas no ponto da loja: a entrada, o intervalo e a saída, na hora em que acontecem, cada pessoa com a ' +
      'própria marcação. O trabalho das 22h às 5h tem a hora de 52 min 30 s e o adicional de 20% (CLT, art. 73). A hora extra, ' +
      'pedida ou autorizada pela loja, vale pelo menos 50% a mais (CLT, art. 59, §1º).',
  };
  const fim: Clausula = {
    titulo: 'Fim do contrato',
    texto:
      'Qualquer das partes pode encerrar, por escrito e com o aviso prévio da lei (CLT, art. 487). As verbas são pagas em até 10 ' +
      'dias do fim (CLT, art. 477, §6º).',
  };
  return {
    ...v1,
    versao,
    clausulas: numerar([
      funcaoELocal,
      comoE,
      ...miolo,
      clausulaPericulosidade(g, d.periculosidadePct),
      ponto,
      clausulaValeTransporte(comuns),
      clausulaDescontos(g),
      clausulaUniforme(g),
      clausulaRegulamento(comuns),
      clausulaSigilo(g),
      clausulaDadosPessoais(g),
      clausulaImagem(),
      fim,
      clausulaOutrasRegras(),
      clausulaAssinatura(),
    ]),
    aceite: aceite('contrato', d.partes.pessoa.nome),
  };
}

export function contratoClt12x36V2(d: DadosDoCltV2 & { base: BaseColetiva }): DocumentoMontado {
  return amarrar(contratoClt12x36V1(d), VERSAO_CLT_12X36_V2, d);
}

export function contratoClt5x2V2(d: DadosDoCltV2): DocumentoMontado {
  return amarrar(contratoClt5x2V1(d), VERSAO_CLT_5X2_V2, d);
}
