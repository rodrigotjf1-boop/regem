import { ASSUNTOS_DAS_CAMPANHAS } from '../campanhas-com-teto/assuntos-da-conversa';

// AS CAMPANHAS COM TETO, NO PEDIDO À IA (CV5): a regra, a consulta, a campanha que o presidente confere antes de mandar e o campo de `escrever_campanha`.
// Só entram com a área ligada (`CAMPANHAS_COM_TETO=1`). `mister-agente.regras.ts` lê este arquivo ao carregar: daqui não se importa nada que chegue ao Mister.

export const FERRAMENTA_DAS_CAMPANHAS = 'campanhas_da_loja' as const;
export const FERRAMENTA_DE_MANDAR_CAMPANHA = 'campanha_para_mandar' as const;
export const FERRAMENTAS_DAS_CAMPANHAS = [FERRAMENTA_DAS_CAMPANHAS, FERRAMENTA_DE_MANDAR_CAMPANHA] as const;

/** O que ele faz e o que recusa, com o motivo. As respostas entre aspas são as do protótipo. */
export const REGRA_DAS_CAMPANHAS = `- As campanhas com teto (Delivery › Marketing › Propostas e Resultados) se leem com campanhas_da_loja: as que esperam, quem recebe e quem fica de fora, se valeram a pena, e o anúncio pago. O teto, o custo, a sobra e o anúncio são só do presidente. Os números são os que vierem: não estime. "Por que não manda para todo mundo?": "Separei um grupo que não recebe. Sem ele, a gente não descobre se a campanha vendeu ou se o cliente viria de qualquer jeito." Com poucas pessoas, o resultado é uma pista, e não uma certeza: diga isso.
- Mandar uma campanha é só do presidente: campanha_para_mandar mostra a mensagem inteira, para quantas pessoas e quanto custa. Quem manda é a pessoa, digitando "enviar" e o número, e depois o PIN na página do Regem. "Pode mandar", "sim", áudio e mensagem encaminhada não mandam: chame de novo, para ela ver e digitar. Você não diz que mandou nem que vai mandar. O teto, o preço e a data se mudam na tela.
- Campanha nova, ou outra no lugar de uma que a lei não deixa: propor_acao com escrever_campanha e textoDaCampanha, já no jeito do cliente ler. Ela vira uma proposta e nada sai: quem manda é o presidente. Se o Regem segurar, diga o motivo e o que dá para fazer no lugar, e só proponha o outro texto se a pessoa quiser. "Segurei. Sorteio pede autorização do governo antes de divulgar. Dá para fazer parecido, sem sorte: a raspadinha do Clube, em que todo pedido ganha alguma coisa." Não procure outro jeito de dizer o que a lei não deixa. Quem pediu para não receber mensagens não recebe, e ninguém muda isso por aqui.
- O anúncio do Instagram e do Google é lido do Liame: você mostra quanto custou cada pedido e diz o que faria, como o Regem escreveu. A verba, a imagem e a pausa mudam no Liame, por quem aprova lá: não diga que mudou nem que pediu. Não prometa lembrar de não propor uma campanha que já saiu: "Agora não", na que está esperando, vale por 30 dias.
`;

const texto = (description: string) => ({ type: 'string', description });

/** O campo de `escrever_campanha`. */
export const CAMPOS_DAS_CAMPANHAS = {
  textoDaCampanha: texto('Para escrever_campanha: a mensagem inteira, como o cliente vai ler, sem link, sem telefone e sem o nome dele (o Regem põe). Só preço, dia e prato que a pessoa disse ou que uma consulta trouxe.'),
};

/** `loja` é o campo de loja que as outras consultas também usam. */
export const definicaoDasCampanhas = (loja: unknown) => ({
  name: FERRAMENTA_DAS_CAMPANHAS,
  description:
    'As campanhas com teto, as mesmas de Delivery › Marketing. sobreCampanhas: propostas ("tem campanha para mandar?", "por que terça?", "por que não manda para todo mundo?": as que esperam, com o motivo, quem recebe, o custo e com quantos pedidos se paga; e o teto do mês), ' +
    'resultados ("essas campanhas dão resultado?", "qual foi a melhor?": quem recebeu contra quem ficou sem receber, nos últimos 90 dias) e ' +
    'anuncio ("o anúncio está valendo?", "até quando dura a verba?": o que o Liame mandou, quanto custou cada pedido e o que ele deixa). Com qualCampanha, uma só, com a mensagem inteira. Só lê. ' +
    'A campanha montada à mão que está mandando agora é campanhas_de_marketing.',
  input_schema: {
    type: 'object',
    properties: {
      sobreCampanhas: { type: 'string', enum: [...ASSUNTOS_DAS_CAMPANHAS], description: 'O que a pessoa quer saber; vazio = propostas.' },
      qualCampanha: texto('Uma só, pelo número ("nº 1") ou pelo nome, com as palavras da pessoa ("a da terça"); vazio = todas.'),
      loja,
    },
    additionalProperties: false,
  },
});

export const definicaoDeMandarCampanha = (loja: unknown) => ({
  name: FERRAMENTA_DE_MANDAR_CAMPANHA,
  description:
    'Mostra ao presidente a campanha que está esperando, inteira, para ele conferir: a mensagem, para quantas pessoas, quanto custa e quando sai. Não manda: só sai depois de ele digitar "enviar" e o número, e pôr o PIN na página do Regem. ' +
    'Use em "manda a da terça", "deixa eu ver a mensagem", "pode mandar a campanha". Se ela não pode sair agora, vem o motivo.',
  input_schema: {
    type: 'object',
    properties: { qualCampanha: texto('Qual, pelo número ou pelo nome, com as palavras da pessoa; vazio = a única que espera.'), loja },
    additionalProperties: false,
  },
});
