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
import { aberturaComAsPartes, DocumentoMontado, genero, reais, telefoneComMascara } from './comum';
import type { DadosDoIntermitente } from './intermitente-v1';

// O CONTRATO DE TRABALHO INTERMITENTE, versão 3 (pedido do dono de 20/12/2026: "cláusula sem brecha"). As cláusulas da versão 2,
// com as comuns da versão 3 (`clausulas-v3.ts`: a função com as tarefas compatíveis e a loja da convocação, o vale no cartão ou
// em dinheiro só com a convenção, a marca no uniforme, a saúde e a segurança, o sigilo com a imagem dos outros, o menor de 18 e
// a cláusula que não derruba as outras). SEM período de experiência, e o texto diz: o intermitente é modalidade própria (CLT,
// arts. 443 e 452-A) e nenhuma fonte achada aceita o intermitente por prazo (`experiencia.ts`). Fontes: CLT, arts. 443, §3º, e
// 452-A; Portaria 671/2021, arts. 30 a 38. NÃO MUDE ESTE ARQUIVO: texto novo = `intermitente-v4.ts`.

export const VERSAO_INTERMITENTE_V3 = 'intermitente-v3';

export interface DadosDoIntermitenteV3 extends DadosDoIntermitente {
  regulamentoVersao: string | null;
  vtQuer: boolean;
  /** 30 para o entregador de moto (`periculosidadeDoTurno`); 0 para os outros. */
  periculosidadePct: number;
  menor18: boolean;
}

export function contratoIntermitenteV3(d: DadosDoIntermitenteV3): DocumentoMontado {
  const g = genero(d.partes.pessoa.sexo);
  const comuns: DadosComuns = { g, intermitente: true, regulamentoVersao: d.regulamentoVersao, vtQuer: d.vtQuer, menor18: d.menor18 };
  const tel = d.partes.pessoa.telefone ? `, no número ${telefoneComMascara(d.partes.pessoa.telefone)}` : '';
  return {
    codigo: 'contrato',
    versao: VERSAO_INTERMITENTE_V3,
    titulo: 'Contrato de trabalho intermitente',
    abertura: aberturaComAsPartes(d.partes),
    clausulas: numerar([
      clausulaFuncaoELocal(d.funcao, d.partes.empregadora.loja, true),
      {
        titulo: 'Como é este contrato',
        texto:
          'É um contrato de trabalho intermitente, sem data para acabar e sem período de experiência (CLT, arts. 443, §3º, e ' +
          `452-A): há trabalho quando a loja convoca e ${g.empregado} aceita. Não há número mínimo de convocações. A loja ` +
          'registra o contrato na Carteira de Trabalho Digital antes do primeiro dia de trabalho.',
      },
      {
        titulo: 'Valor da hora',
        texto:
          `${reais(d.horaDiaCentavos)} a hora de dia e ${reais(d.horaNoiteCentavos)} a hora de noite, das 22h às 5h. ` +
          'A hora da noite conta 52 min 30 s e já leva o adicional de 20% (CLT, art. 73). O valor nunca fica abaixo do ' +
          'valor-hora do salário mínimo nem do que ganham os colegas da mesma função, em contrato intermitente ou não ' +
          '(CLT, art. 452-A).',
      },
      clausulaPericulosidade(g, d.periculosidadePct),
      {
        titulo: 'Convocação e resposta',
        texto:
          `A loja convoca pelo WhatsApp${tel}, com pelo menos 3 dias corridos de antecedência, e diz a loja, o dia, o horário, ` +
          `a função e o valor da hora. ${g.Empregado} responde pelo WhatsApp em até 1 dia útil; o silêncio vale recusa. Recusar é ` +
          'um direito: não quebra o contrato, não é falta e não traz punição (CLT, art. 452-A, §§1º a 3º; Portaria 671/2021, art. ' +
          '35). Se o turno for trabalhado, os dois prazos contam como cumpridos (Portaria 671/2021, art. 34). Quem troca de ' +
          'número avisa a loja.',
      },
      {
        titulo: 'Falta ou desmarque',
        texto:
          'Aceita a convocação, a parte que descumprir sem justo motivo paga à outra, em até 30 dias, multa de 50% do que seria ' +
          'devido, que pode ser compensada no mesmo prazo (CLT, art. 452-A, §4º). Antes de cobrar, a loja ouve o motivo; a doença ' +
          'com atestado e as faltas que a lei permite são justo motivo (CLT, art. 473).',
      },
      {
        titulo: 'Tempo sem convocação',
        texto:
          `Não é tempo à disposição da loja e não é pago. Nele, ${g.empregado} pode trabalhar para outros (CLT, art. 452-A, §5º; ` +
          'Portaria 671/2021, art. 36).',
      },
      {
        titulo: 'Ponto, intervalo e hora extra',
        texto:
          'As horas pagas são as marcadas no ponto da loja: a entrada, o intervalo e a saída, na hora em que acontecem, cada pessoa ' +
          'com a própria marcação. O turno respeita o limite de horas da lei, o intervalo de descanso (CLT, art. 71) e 11 horas ' +
          'entre um turno e outro (CLT, art. 66). A hora extra, pedida ou autorizada pela loja, vale pelo menos 50% a mais (CLT, ' +
          'art. 59, §1º).',
      },
      {
        titulo: 'Pagamento',
        texto:
          `Ao fim de cada período trabalhado, por Pix na chave do CPF ${g.dele}, com as cinco parcelas: a remuneração, as ` +
          'férias proporcionais com 1/3, o 13º proporcional, o DSR (descanso semanal remunerado) e os adicionais, e um recibo com ' +
          'cada uma (CLT, art. 452-A, §§6º e 7º). Se a convocação passar de um mês, o pagamento é por mês, até o 5º dia útil do ' +
          'mês seguinte (Portaria 671/2021, art. 32).',
      },
      {
        titulo: 'INSS e FGTS',
        texto:
          'A loja recolhe a contribuição ao INSS (a Previdência) e o FGTS (o fundo de garantia) sobre o que pagou no mês e ' +
          'entrega o comprovante (CLT, art. 452-A, §8º).',
      },
      {
        titulo: 'Férias',
        texto:
          'A cada 12 meses, um mês sem convocação nos 12 seguintes (CLT, art. 452-A, §9º), que pode ser dividido em até 3 ' +
          'períodos, se as partes combinarem antes (Portaria 671/2021, art. 31).',
      },
      clausulaValeTransporte(comuns),
      clausulaDescontos(g),
      clausulaUniforme(g),
      clausulaSaudeESeguranca(g),
      clausulaRegulamento(comuns),
      clausulaSigilo(g),
      clausulaDadosPessoais(g),
      clausulaImagem(),
      clausulaMenor(comuns),
      {
        titulo: 'Fim do contrato',
        texto:
          'Qualquer das partes pode encerrar, com aviso por escrito. As verbas e o aviso prévio são calculados pela média do que ' +
          'foi pago durante o contrato (Portaria 671/2021, art. 37) e pagos em até 10 dias do fim (CLT, art. 477, §6º). A ' +
          'garantia de emprego da gestante vale também neste contrato (ADCT, art. 10, II, "b").',
      },
      clausulaOutrasRegras(),
      clausulaAssinatura(comuns),
    ]),
    aceite: aceite('contrato', d.partes.pessoa.nome, d.menor18),
    resumo: `${d.funcao} · hora de dia ${reais(d.horaDiaCentavos)} · hora de noite ${reais(d.horaNoiteCentavos)} · convocar e responder pelo WhatsApp`,
  };
}
