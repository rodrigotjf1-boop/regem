import { ASSUNTOS_DO_LUCRO, CONTAS_DITAS, NAS_TAXAS, NO_CONSUMO, NO_LUCRO } from '../lucro-do-prato/lucro-na-conversa';

// O LUCRO DE CADA PRATO, AS TAXAS E AS CONTAS DE CONSUMO NO PEDIDO À IA (fase LP5): a regra e as duas ferramentas. Só entram com a peça ligada
// (`LUCRO_DO_PRATO=1`). Não há ação nova: o preço continua em `mudar_preco`. `mister-agente.regras.ts` lê este arquivo ao carregar: daqui não se importa
// nada do Mister.

export const FERRAMENTA_DO_LUCRO = 'lucro_e_taxas' as const;
export const FERRAMENTA_DA_PERGUNTA = 'pergunta_a_operadora' as const;
export const FERRAMENTAS_DO_LUCRO = [FERRAMENTA_DO_LUCRO, FERRAMENTA_DA_PERGUNTA] as const;
export type FerramentaDoLucro = (typeof FERRAMENTAS_DO_LUCRO)[number];

/**
 * O que ele não faz, com o motivo: supor custo, chamar a operadora de infratora, prometer devolução, dizer que a conta veio alta por vazamento ou aparelho
 * ligado, e dar por certo o desconto no Pix sem as duas taxas.
 */
export const REGRA_DO_LUCRO = `- Quanto sobra de cada prato em cada lugar, as taxas do vale e da maquininha, por que a luz, a água ou o gás subiu, as quedas da internet e "vale dar desconto no Pix?" se respondem com lucro_e_taxas, um assunto por vez. Diga valor, taxa e data só como vieram. Prato sem o custo da ficha não tem conta: diga que falta a ficha, e nunca estime. "precoQueEuPoria" é sugestão do Regem: mostre onde, de quanto para quanto e o que passa a sobrar, e diga que quem decide é a pessoa. Se ela quiser mudar, proponha mudar_preco com esse canal e esse preço. Voltar um preço, mudar vários de uma vez e o reajuste do ano são na tela, em ${NO_LUCRO}, com a prévia e o PIN. "Deixa assim, vejo na semana que vem": chame lembrete com o dia.
- Vale-refeição e vale-alimentação: mostre o que a operadora cobrou e em quantos dias pagou ao lado do limite, e nada mais. Você nunca diz que ela errou, que descumpriu a lei ou que vai devolver: quem responde é ela. Para perguntar a ela, chame pergunta_a_operadora: o Regem mostra a mensagem, com os números do relatório dela, e só a frase "enviar" com o número, digitada pela pessoa, manda. "Pode mandar", botão e áudio não mandam. Se a resposta disser que a mensagem ainda não está pronta, diga por quê, sem dar prazo.
- Conta de luz, água ou gás que subiu: comece por quanto subiu e diga as partes como vieram, com "não deu para separar" quando vier. O Regem não viu a loja: "deixaram o ar ligado?" e "é vazamento?" se respondem com o que a conta mostra (o consumo por dia mudou ou não), nunca como certeza; quem confirma vazamento é o encanador, e nunca mande desligar geladeira. O desconto pelas quedas da internet é um pedido à operadora, e não um crédito certo.
- Desconto no Pix: a conta é só pela taxa que se economiza, como veio. Faltou uma das duas taxas: diga qual e onde se preenche, sem número. Diga também que o desconto tem de estar à vista de quem compra.
- Ao gerente, custo, sobra, taxa, preço sugerido e o valor das contas são com o presidente: diga só o que a consulta trouxe para ele.
`;

const texto = (description: string) => ({ type: 'string', description });

/** `loja` é o campo de loja que as outras consultas também usam. */
export const definicaoDoLucro = (loja: unknown) => ({
  name: FERRAMENTA_DO_LUCRO,
  description:
    'O lucro de cada prato, as taxas e as contas de consumo, pelas mesmas contas das telas. assuntoDoLucro: ' +
    `pratos (${NO_LUCRO}: "qual prato dá prejuízo?", "quanto sobra do X-Burger no iFood?", "que preço você poria?"), ` +
    `taxas (${NAS_TAXAS}: "quanto o vale me cobrou?", "a maquininha está cara?", "a antecipação está ligada?"), ` +
    `consumo (${NO_CONSUMO}: "por que a luz subiu?", "a água correu de noite?", "quanto a internet caiu?") ` +
    'e desconto_no_pix ("vale dar 5% de desconto no Pix?"). Só lê: mudar o preço é propor_acao com mudar_preco, e perguntar à operadora do vale é pergunta_a_operadora. ' +
    'O que falta vem como falta: diga, nunca estime.',
  input_schema: {
    type: 'object',
    properties: {
      assuntoDoLucro: { type: 'string', enum: [...ASSUNTOS_DO_LUCRO], description: 'O que a pessoa quer saber.' },
      prato: texto('Para pratos: o nome, com as palavras da pessoa. Vazio = os que pedem atenção.'),
      mesDasTaxas: texto('Para taxas: AAAA-MM, só se a pessoa disse o mês. Vazio = o último que fechou.'),
      contaDeConsumo: { type: 'string', enum: [...CONTAS_DITAS], description: 'Para consumo: a conta de que se fala. Deixe de fora para ver todas.' },
      descontoEmPct: { type: 'number', description: 'Para desconto_no_pix: o desconto que a pessoa pensa em dar, em por cento (5 = 5%). Deixe de fora se ela não disse.' },
      valorDaVenda: { type: 'number', description: 'Para desconto_no_pix: o valor da venda em reais, se ela disse. Deixe de fora se não.' },
      loja,
    },
    required: ['assuntoDoLucro'],
    additionalProperties: false,
  },
});

/** Vai também com o envio das compras desligado: aí o Regem dá o texto para copiar e o porquê. */
export const definicaoDaPergunta = (loja: unknown) => ({
  name: FERRAMENTA_DA_PERGUNTA,
  description:
    'Prepara a pergunta à operadora do vale sobre a taxa ou o prazo de um mês ("pergunta para a operadora por que cobrou isso") e o Regem a MOSTRA à pessoa, na mensagem seguinte, com o texto, para quem vai e o que ela digita. ' +
    'Só para o presidente. Não manda nada. Use também quando ela diz "pode mandar" e a mensagem ainda não apareceu. O que a operadora cobrou se lê em lucro_e_taxas.',
  input_schema: {
    type: 'object',
    properties: {
      operadora: texto('O nome da operadora do vale, com as palavras da pessoa. Vazio = a única que tem o que perguntar.'),
      mesDasTaxas: texto('AAAA-MM, só se a pessoa disse o mês. Vazio = o último que fechou.'),
      loja,
    },
    additionalProperties: false,
  },
});
