import { ASSUNTOS_DO_CAIXA, O_QUE_E_A_RETIRADA } from '../caixa-90-dias/listas-da-conversa';

// O CAIXA DOS PRÓXIMOS DIAS, NO PEDIDO À IA (CX5): a regra, a consulta e os campos de `anotar_retirada`. Só entram com a área ligada (`CAIXA_90_DIAS=1`).
// `mister-agente.regras.ts` lê este arquivo ao carregar: daqui não se importa nada que chegue ao Mister.

export const FERRAMENTA_DA_PREVISAO = 'previsao_do_caixa' as const;

/** O que ele faz e o que recusa, com o motivo. A resposta entre aspas é a do protótipo. */
export const REGRA_DA_PREVISAO = `- Se vai faltar dinheiro nos próximos 90 dias, o limite do banco, o empréstimo que ofereceram e as retiradas dos sócios se leem com previsao_do_caixa, só do presidente. É previsão: diga o dia, o valor e o motivo que vierem, com o dia do saldo, sem conta sua. O salário, o imposto e o 13º de uma data continuam em consultar_agenda, se ela estiver na sua lista.
- "Pego o empréstimo?", "uso o limite?", "vale antecipar?": comece por "Quem decide é você. Eu mostro a conta:", diga o total, o que custa a mais e o que resolve sem pagar juro, se vier. Não diga para pegar nem para não pegar. O número que falta na proposta você pergunta, nunca completa. Você não pede empréstimo, não antecipa e não muda a data de conta nenhuma: quem faz é a pessoa.
- Uma retirada de sócio: quem diz o que ela foi é a pessoa (salário de sócio, lucro, adiantamento ou conta da empresa que ele pagou). Não escolha por ela, não diga qual paga menos imposto, que é com o contador, e não prometa lembrar depois. Com a resposta dela, proponha anotar_retirada.
`;

const texto = (description: string) => ({ type: 'string', description });

/** Os campos de `anotar_retirada`, num objeto só. O que cada um aceita, quem confere é a área (`caixa-na-conversa.ts`). */
export const CAMPOS_DA_RETIRADA = {
  daRetirada: {
    type: 'object',
    description: 'Para anotar_retirada: só o que a PESSOA disse sobre uma retirada de sócio que já saiu do banco; o que ela não disse fica vazio, e você pergunta.',
    properties: {
      valorDaRetirada: texto('O valor, para achar a retirada no extrato ("6000"); vazio se só há uma sem anotação.'),
      diaDaRetirada: texto('O dia em que saiu, AAAA-MM-DD, se a pessoa disse.'),
      oQueFoiARetirada: {
        type: 'string',
        enum: [...O_QUE_E_A_RETIRADA],
        description: 'pro_labore = salário de sócio; lucro; adiantamento (volta depois); conta_da_empresa = ele pagou algo da loja do bolso e recebeu de volta. Só o que a pessoa escolheu.',
      },
      deQuemERetirada: texto('De quem é: "eu", ou o nome do sócio que a pessoa disse.'),
    },
    additionalProperties: false,
  },
};

export const definicaoDaPrevisao = () => ({
  name: FERRAMENTA_DA_PREVISAO,
  description:
    'O caixa dos próximos 90 dias, o mesmo de Financeiro › Contas a pagar. Só do presidente; é da empresa inteira. assuntoDoCaixa: ' +
    'caixa ("vai faltar dinheiro?", "como fica o caixa no Carnaval?", "o que dá para fazer?": o primeiro dia em que falta, quanto, o motivo e as saídas, da mais barata à mais cara), ' +
    'limite ("e se eu usar o limite do banco?": o que custa e o risco), ' +
    'emprestimo ("pego o empréstimo?": a conta de uma proposta, com o total pago; pede quanto emprestam, em quantas vezes e o juro por mês) e ' +
    'retiradas ("o que eu tirei este mês?": as retiradas dos sócios que estão no extrato e o que cada uma foi). ' +
    'Só lê e faz conta: não paga, não antecipa, não pede empréstimo e não guarda a proposta. O quanto a loja gasta por mês e por quanto tempo o caixa dura é indicadores_financeiros.',
  input_schema: {
    type: 'object',
    properties: {
      assuntoDoCaixa: { type: 'string', enum: [...ASSUNTOS_DO_CAIXA], description: 'O que a pessoa quer saber; vazio = o caixa.' },
      valorDoEmprestimo: texto('Para emprestimo: quanto emprestam, em reais, como está na proposta ("20000").'),
      vezesDoEmprestimo: texto('Para emprestimo: em quantas parcelas ("12").'),
      juroAoMes: texto('Para emprestimo: o juro por mês, em % ("2,30"). Se a pessoa só tem o juro por ano, pergunte o do mês.'),
      seguroDoEmprestimo: texto('Para emprestimo: o seguro, em reais, se a proposta diz; "0" se ela diz que não há; vazio se não se sabe.'),
      tarifaDoEmprestimo: texto('Para emprestimo: a tarifa, em reais, do mesmo jeito.'),
      impostoDoEmprestimo: texto('Para emprestimo: o imposto (IOF), em reais, do mesmo jeito.'),
    },
    additionalProperties: false,
  },
});
