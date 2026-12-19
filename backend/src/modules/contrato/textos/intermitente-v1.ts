import { aberturaComAsPartes, clausulaFuncaoELocal, DocumentoMontado, genero, PartesDoContrato, reais, telefoneComMascara } from './comum';

// O CONTRATO DE TRABALHO INTERMITENTE, versão 1 (protótipo, aba "Contrato e assinatura", "O contrato por dentro", linhas
// 3144–3156; redação aprovada com o protótipo em 18/12/2026). O que a lei pede (Portaria 671/2021 do MTE, art. 30): escrito,
// com a identificação, a assinatura e o domicílio das partes, o valor da hora (a da noite maior) e o local e o prazo do
// pagamento; pode trazer as formas de convocar e de responder (art. 35) — aqui, o WhatsApp. CLT, art. 452-A, §§1º a 9º;
// art. 73 (a noite). NÃO MUDE ESTE ARQUIVO: texto novo = `intermitente-v2.ts`.

export const VERSAO_INTERMITENTE = 'intermitente-v1';

export interface DadosDoIntermitente {
  partes: PartesDoContrato;
  funcao: string;
  horaDiaCentavos: number;
  horaNoiteCentavos: number;
}

export function contratoIntermitenteV1(d: DadosDoIntermitente): DocumentoMontado {
  const g = genero(d.partes.pessoa.sexo);
  const tel = d.partes.pessoa.telefone ? `, no número ${telefoneComMascara(d.partes.pessoa.telefone)}` : '';
  return {
    codigo: 'contrato',
    versao: VERSAO_INTERMITENTE,
    titulo: 'Contrato de trabalho intermitente',
    abertura: aberturaComAsPartes(d.partes),
    clausulas: [
      clausulaFuncaoELocal(d.funcao, d.partes.empregadora.loja),
      {
        titulo: 'Valor da hora',
        texto:
          `${reais(d.horaDiaCentavos)} a hora de dia e ${reais(d.horaNoiteCentavos)} a hora de noite, das 22h às 5h. ` +
          'A hora da noite conta 52 min 30 s e já leva o adicional de 20% (CLT, art. 73). O valor nunca fica abaixo do ' +
          'valor-hora do salário mínimo nem do que ganham os colegas da mesma função, em contrato intermitente ou não ' +
          '(CLT, art. 452-A).',
      },
      {
        titulo: 'Convocação e resposta',
        texto:
          `A loja convoca pelo WhatsApp${tel}, com pelo menos 3 dias corridos de antecedência e a jornada. ` +
          `${g.Empregado} responde pelo WhatsApp em até 1 dia útil; o silêncio vale recusa. Recusar não quebra o contrato ` +
          '(art. 452-A, §§1º a 3º; Portaria 671, art. 35).',
      },
      {
        titulo: 'Falta ou desmarque',
        texto:
          'Aceita a convocação, a parte que descumprir sem justo motivo paga à outra, em até 30 dias, multa de 50% do que ' +
          'seria devido (§4º).',
      },
      {
        titulo: 'Tempo sem convocação',
        texto:
          `Não é tempo à disposição da loja, e ${g.empregado} pode trabalhar para outros (§5º). Nada é pago por ` +
          '"ficar disponível".',
      },
      {
        titulo: 'Pagamento',
        texto:
          `Ao fim de cada período trabalhado, por Pix na chave do CPF ${g.dele}, com as cinco parcelas: a remuneração, as ` +
          'férias proporcionais com 1/3, o 13º proporcional, o DSR (descanso semanal remunerado) e os adicionais, e um ' +
          'recibo com cada uma (§§6º e 7º).',
      },
      {
        titulo: 'INSS e FGTS',
        texto:
          'A loja recolhe a contribuição ao INSS (a Previdência) e o FGTS (o fundo de garantia) sobre o que pagou no mês e ' +
          'entrega o comprovante (§8º).',
      },
      {
        titulo: 'Férias',
        texto:
          'A cada 12 meses, um mês sem convocação nos 12 seguintes (§9º), que pode ser dividido em até 3 períodos ' +
          '(Portaria 671, art. 31).',
      },
    ],
    resumo: `${d.funcao} · hora de dia ${reais(d.horaDiaCentavos)} · hora de noite ${reais(d.horaNoiteCentavos)} · convocar e responder pelo WhatsApp`,
  };
}
