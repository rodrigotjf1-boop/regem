/* eslint-disable @typescript-eslint/no-explicit-any */

// AS FERRAMENTAS DO ATENDENTE (A1 do `docs/plano-atendente-no-regem.md`): as MESMAS 14 do fluxo 2.9.2 do n8n — nome,
// descrição e parâmetros (os `$fromAI` dos nós) —, para a IA receber exatamente o que recebia. Aqui fica só o que é
// texto e conta: o que a IA vê (`FERRAMENTAS_DO_ATENDENTE`) e o pedido que cada uma faz às rotas `publico/bot/*`
// (`pedidoDaFerramenta`), montado como o corpo e a consulta que o n8n mandava. Quem executa é `AtendenteFerramentasService`.

type Tipo = 'string' | 'number' | 'boolean';
type Param = [nome: string, descricao: string, tipo: Tipo];

const ferramenta = (name: string, description: string, params: Param[] = []) => ({
  name,
  description,
  input_schema: {
    type: 'object' as const,
    properties: Object.fromEntries(params.map(([nome, descricao, tipo]) => [nome, { type: tipo, description: descricao }])),
    // No n8n todo `$fromAI` é obrigatório: a IA manda o vazio ("" ou 0) quando o cliente não disse — as descrições contam com isso.
    required: params.map(([nome]) => nome),
  },
});

/** O pedido sobre os dados pessoais (CD4): o cardápio, onde o cliente apaga sozinho, ou o pedido anotado para a loja. */
export const FERRAMENTA_DOS_DADOS = 'pedido_dos_dados';

export const FERRAMENTAS_DO_ATENDENTE = [
  ferramenta(
    'consultar_loja',
    'Informações da loja AGORA: aberta, horário, quando abre, pagamentos (com as bandeiras de cartão e de vale de cada forma), endereço, pedido mínimo, tempo de entrega, link do cardápio, taxas por bairro, mensagem de ausência, respostas prontas e base de conhecimento.',
    [
      ['bandeira', 'A bandeira de cartão ou de vale que o cliente perguntou (ex.: Alelo, Sodexo, Amex), como ele escreveu: a resposta diz se passa. Vazio se ele não perguntou por bandeira', 'string'],
      // 05/12/2026 (pedido do dono): a loja no iFood ou na 99 conferida na hora — volta em `noAplicativo`.
      [
        'aplicativo',
        'O aplicativo de delivery que o cliente perguntou se a loja está aberta, ou onde não acha a loja (iFood ou 99), como ele escreveu: a resposta traz noAplicativo, conferido agora. Vazio se ele não perguntou de aplicativo',
        'string',
      ],
    ],
  ),
  ferramenta('buscar_no_cardapio', 'Busca no cardápio da loja: preço, se tem o produto, se está esgotado, variações e adicionais. Sem texto, devolve as categorias com os itens. Traz também os mais pedidos da loja nos últimos 30 dias (maisPedidos), quando a loja tem esse dado.', [
    ['busca', 'O produto ou palavra que o cliente procura (ex.: x-bacon, pizza, coca). Vazio para ver o cardápio todo.', 'string'],
  ]),
  ferramenta(
    'taxa_de_entrega',
    'Taxa de entrega SEM montar pedido. Loja por bairro: mande o bairro (devolve a taxa ou os bairros parecidos). Loja por distância ou por área no mapa: mande a rua, o numero e o bairro, ou a localizacao que o cliente mandou (devolve se atendemos, a taxa, a distância ou o tempo, o pedido mínimo e o frete grátis); na área no mapa, só o bairro também responde ("entregam no bairro X?"). Siga o comoResponder que vier. Deixe vazio o que o cliente não disse.',
    [
      ['bairro', 'O bairro que o cliente informou. Vazio se não disse', 'string'],
      ['rua', 'A rua que o cliente informou. Vazio se não disse', 'string'],
      ['numero', 'O número da casa ou prédio. Vazio se não disse', 'string'],
      ['localizacao', 'Se o cliente mandou a localização: o texto [localização] latitude,longitude como chegou. Vazio se não mandou', 'string'],
    ],
  ),
  ferramenta(
    'pedidos_do_cliente',
    "Os pedidos recentes deste cliente (até 5), com o status em linguagem simples e a estimativa. Use para 'cadê meu pedido'. Se o cliente citou o NÚMERO de um pedido (o do resumo, a senha, o código do iFood ou da 99), mande o numero: volta o pedido achado (achado) e o comoResponder, que você segue. Se ele não sabe o número e nada aparece neste telefone, mande o que ele contar do pedido: o produto e o valorTotal, e o telefoneDoPedido se ele pôs outro.",
    [
      // 22/12/2026 (a primeira noite em produção): a cliente pediu pelo "Nº 98" de outro telefone e o atendente só via os
      // pedidos do telefone da conversa — `whatsapp/pedido-pelo-numero-do-cliente.ts`.
      ['numero', 'O número do pedido que o cliente citou, só o número como ele escreveu (ex.: 98, 0189, T5). Vazio se ele não citou número', 'string'],
      ['nome', 'Em nome de quem o pedido foi feito, se o cliente disse (o pedido feito por outro telefone só aparece com o nome). Vazio se ele não disse', 'string'],
      // 31/12/2026 (pedido do dono): o cliente que não sabe o número, ou pôs outro telefone no pedido — `whatsapp/pedido-pelos-detalhes.ts`.
      ['telefoneDoPedido', 'O telefone de contato que o cliente disse ter colocado no pedido, se foi outro que não o desta conversa. Vazio se ele não disse', 'string'],
      ['produto', 'O que o cliente disse que pediu, só o nome dos produtos (ex.: x-tudo e coca). Vazio se ele não disse', 'string'],
      ['valorTotal', 'O valor total do pedido, como o cliente disse (ex.: 54,90). Vazio se ele não disse', 'string'],
    ],
  ),
  // 24/12/2026 (o dono: "assim que o cliente faz o pedido e vem para o whatsapp, enviar o resumo do pedido dele"): o Regem manda
  // o resumo do pedido GRAVADO deste telefone — a IA nunca diz que não vê os itens ou o endereço (a noite de 23/12).
  ferramenta(
    'resumo_do_pedido',
    'O Regem manda ao cliente, por escrito, o resumo do pedido JÁ FEITO deste telefone: os itens com as escolhas, o total, a entrega ou retirada com o endereço, o pagamento e a situação. Use quando o cliente chegar dizendo que acabou de fazer um pedido (sem aviso do sistema de que o resumo já foi), perguntar o que pediu, quais itens estão no pedido, qual endereço ou forma de pagamento está no pedido, ou pedir o resumo. Não use para o pedido feito no iFood ou na 99 (não se acha por este telefone). ok = true: já mandou (siga a orientacao). ok = false: siga a mensagem.',
    [['numero', 'O número do pedido que o cliente citou (ex.: 98, 0189). Vazio para o pedido mais recente dele', 'string']],
  ),
  ferramenta('link_personalizado', 'Link do cardápio online já com os dados deste cliente (para ele montar o pedido). Devolve { url }.'),
  ferramenta(
    'chamar_atendente',
    'Chama uma pessoa da loja (abre um chamado no painel e o robô para de responder nesta conversa). Use só nos casos das instruções. urgente = true quando o cliente está chateado ou irritado.',
    [
      ['tipo', 'Um destes: humano (quer falar com uma pessoa), mudanca (mudar pedido ou endereço), cancelamento (cancelar pedido), erro (item errado, faltando, atraso) ou outro', 'string'],
      ['pedidoNumero', 'O número do pedido que o cliente citou, ou vazio', 'string'],
      ['mensagem', 'Resumo curto do que o cliente quer, para o atendente', 'string'],
      ['urgente', 'true SÓ se o cliente está chateado, irritado ou reclamando com raiva; nos outros casos, false', 'boolean'],
      // A TRIAGEM (mig 534, Q-4): a IA propõe o nível; o Regem confere os sinais e vale o maior. 0 = não propôs (TR-9).
      [
        'nivel',
        'A urgência que você propõe, pela TRIAGEM das instruções: 1 Imediato, 2 Muito urgente, 3 Urgente, 4 Pouco urgente, 5 Não urgente; 0 se não souber',
        'number',
      ],
      ['porque', 'Em poucas palavras, por que esse nível (vazio quando nivel = 0)', 'string'],
    ],
  ),
  ferramenta(
    'ver_pedido',
    'O cliente desta conversa (conhecido? nome), os endereços salvos dele numerados (enderecosSalvos) e o pedido que está sendo montado (pedido, com o que falta). Use no começo de MONTAR O PEDIDO AQUI.',
    [['motivo', 'Em poucas palavras, por que está consultando (ex.: começar o pedido)', 'string']],
  ),
  ferramenta(
    'mexer_no_pedido',
    'Põe, muda ou tira itens do pedido em montagem e faz as outras ações dele (repetir o último, trocar pelo trio, cupom, cashback, prêmio, observação do pedido) e as mudanças do pedido já feito. Devolve o pedido como ficou (itens com preço, o que falta escolher e o que falta para registrar). Também marca o horário do pedido agendado e muda ou cancela o agendado já registrado.',
    [
      [
        'acao',
        'A ação, como as instruções e o proximo.comoResponder dizem: adicionar, escolher, concluir, fechar, alterar, remover, observacao_do_pedido, repetir, trocar_pelo_trio, usar_cashback, guardar_cashback, usar_premio, guardar_premio, usar_cupom, tirar_cupom, agendar (o dia e a hora em observacao), cpf_na_nota (o CPF em observacao — só quando o cliente pedir; sem pedido em montagem, vale para o já feito) ou limpar; no pedido já feito: pedido_por, pedido_tirar, pedido_trocar, pedido_endereco, pedido_virar_entrega, pedido_virar_retirada, pedido_observacao, pedido_pagamento (a forma de pagar na entrega em observacao), pedido_cpf (o CPF da nota do pedido já feito em observacao), troco_da_mudanca, confirmar_mudanca, desistir_da_mudanca, pedido_horario (o novo dia e hora do agendado em observacao), cancelar_agendado ou cancelar_pedido_feito (o pedido já feito: "Sim, cancelar" ou "Não vou receber" em observacao)',
        'string',
      ],
      ['produto', 'adicionar: o nome do produto como o cliente disse ou como veio da busca (ex.: x-bacon, trio x-bacon). Vazio nas outras ações', 'string'],
      ['versao', 'A versão ou tamanho, se o produto tiver (ex.: 500 ml). Vazio se não tiver ou se não muda', 'string'],
      ['adicionais', 'Os adicionais e escolhas pelo nome, separados por vírgula (ex.: bacon, cheddar, coca). Em alterar: os que entram (na etapa de uma escolha só, troca). Vazio se nenhum', 'string'],
      ['tirarAdicionais', 'alterar: os adicionais que saem, separados por vírgula. Vazio se nenhum', 'string'],
      ['quantidade', 'Quantas unidades (1 se o cliente não disse). Em alterar: a nova quantidade, ou 0 para não mudar', 'number'],
      [
        'observacao',
        'Observação do item (ex.: sem cebola, bem passado). Em usar_cupom: o código do cupom. Em observacao_do_pedido: o texto. Em troco_da_mudanca: o valor ou não preciso. Em pedido_pagamento: a forma (ex.: cartão, dinheiro troco 100, cartão 30 + dinheiro). Em cpf_na_nota e pedido_cpf: o CPF como o cliente mandou. Em agendar e pedido_horario: o dia e a hora (ex.: hoje 19:30). Em cancelar_agendado: "Sim, cancelar" só depois que o cliente tocar nele. Vazio se nenhuma',
        'string',
      ],
      ['linha', 'alterar ou remover: o número do item no pedido (campo linha). 0 em adicionar', 'number'],
      [
        'abertura',
        'Só em pedido_por, pedido_tirar, pedido_trocar, pedido_observacao, pedido_pagamento e pedido_virar_retirada: UMA frase curta e calorosa, com as suas palavras, que acolhe o que o cliente pediu, chamando pelo nome quando souber (ex.: o cliente pede para não buzinar porque o bebê dorme → Claro! Com o bebê dormindo, o entregador não buzina). O Regem põe essa frase em cima da conferência da mudança: nada de número, valor, item, pergunta ou link nela — isso a conferência já mostra. Vazio nas outras ações',
        'string',
      ],
    ],
  ),
  ferramenta(
    'definir_entrega',
    'Entrega ou retirada do pedido. Entrega: o número de um endereço salvo, ou rua, número e bairro; e o complemento/ponto de referência. Diz se a região é atendida (fora_da_area) e a taxa.',
    [
      ['tipo', 'entrega ou retirada', 'string'],
      ['endereco', 'O número do endereço salvo escolhido (de enderecosSalvos), ou 0 se for um endereço novo ou retirada', 'number'],
      ['rua', 'Endereço novo: a rua. Vazio se for endereço salvo ou se não muda', 'string'],
      ['numero', 'Endereço novo: o número da casa ou prédio. Vazio se não muda', 'string'],
      ['bairro', 'Endereço novo: o bairro. Vazio se não muda', 'string'],
      ['referencia', 'O complemento e o ponto de referência (ex.: apto 101, portão azul, perto da padaria); sem referência se o cliente não tiver; vazio se ainda não perguntou', 'string'],
      ['localizacao', 'Se o cliente mandou a localização: o texto [localização] latitude,longitude como chegou. Vazio se não mandou', 'string'],
    ],
  ),
  ferramenta('definir_nome', 'O nome do cliente para o pedido (cliente novo ou que quer outro nome no pedido).', [['nome', 'O nome que o cliente disse', 'string']]),
  ferramenta('definir_pagamento', 'A forma de pagamento do pedido (uma das formasDePagamento) e o troco quando for em dinheiro.', [
    ['forma', 'A forma que o cliente escolheu (ex.: dinheiro, cartão, pix na entrega)', 'string'],
    ['troco', 'Dinheiro: troco para quanto, só o número (ex.: 100). Vazio se não precisa ou não é dinheiro', 'string'],
    ['semTroco', 'true se o cliente disse que não precisa de troco ou vai pagar no cartão; senão false', 'boolean'],
  ]),
  ferramenta('registrar_pedido', 'Registra o pedido que o cliente CONFIRMOU no resumo. O sistema manda sozinho o resumo completo por escrito ao cliente. Só use depois que o cliente confirmou.', [
    ['versao', 'A versao do pedido que você mostrou no resumo (campo versao do pedido)', 'number'],
  ]),
  ferramenta('cancelar_pedido', 'O cliente desistiu do pedido que estava montando: cancela o pedido em montagem (nada foi para a loja).', [
    ['motivo', 'Em poucas palavras, por que o cliente desistiu', 'string'],
  ]),
  ferramenta(
    'promocoes_da_loja',
    'As promoções da loja agora: os produtos com preço de promoção (o preço de agora e o de antes), as chamadas dos banners do cardápio, os cupons que ESTE cliente pode usar (o código, o desconto e o pedido mínimo) e os planos da fidelidade. Só quando o cliente PERGUNTAR por promoção, cupom ou desconto.',
    [['motivo', 'Em poucas palavras, o que o cliente perguntou (ex.: tem cupom?)', 'string']],
  ),
  // Frente 1 da contratação (mig 580): a pré-entrevista da vaga pelo WhatsApp. Sem parâmetros — a conversa e a loja saem da
  // ficha assinada (V79); o Regem manda ele mesmo a abertura com os botões (ou a pergunta em que a pessoa parou) e o portão
  // das entradas do WhatsApp segue com as respostas, sem passar pelo atendente.
  ferramenta(
    'iniciar_pre_entrevista',
    'Começa (ou retoma) a pré-entrevista de quem quer trabalhar na loja: o Regem manda ele mesmo a mensagem (a abertura com os botões, ou a pergunta em que a pessoa parou) e faz as perguntas. Use só quando as instruções do assunto vaga de emprego mandarem. ok = true: já mandou (siga a orientacao). ok = false: siga a orientacao que voltar (o link da ficha ou o recado para o responsável).',
  ),
  // CD4 (28/12/2026, `mockups/regem-dados-da-loja.html`): quem é a pessoa sai da ficha assinada (V79); a IA só diz o que o cliente pediu e se ele já
  // escolheu que a loja faça. A resposta nunca traz se ele tem cadastro nem o que a loja tem dele (`dados-da-loja/pela-conversa.ts`).
  ferramenta(
    FERRAMENTA_DOS_DADOS,
    'O cliente fala dos dados pessoais DELE: quer apagar os dados ou o cadastro, quer uma cópia ou saber o que a loja tem dele, quer corrigir um dado, ou não quer mais receber ofertas. Devolve o paraOCliente e a orientacao: siga os dois. Na primeira vez só oferece o caminho (anotado = false); o pedido só fica anotado com aLojaFaz = true. Não serve para cancelar nem mudar pedido de comida.',
    [
      ['quer', 'Um destes: apagar, copia (uma cópia, ou saber o que a loja tem dele), corrigir ou ofertas (não quer mais receber promoção). Vazio se ele ainda não disse o que quer', 'string'],
      ['aLojaFaz', 'true só depois que ele disse que prefere que a loja faça, ou respondeu que pode anotar; na primeira vez, false', 'boolean'],
      ['quem', 'cliente (o normal), candidato (mandou ficha para trabalhar na loja) ou equipe (trabalha ou já trabalhou na loja)', 'string'],
      ['nome', 'O nome que ele disse nesta conversa. Vazio se não disse', 'string'],
    ],
  ),
];

/**
 * CH-2 e CH-3 da Q9 (F2a, `mockups/regem-chat-ponte-como-whatsapp.html`, aprovado pelo dono em 09/12/2026): o recado do cliente
 * à entrega — SÓ no chat do iFood e da 99 (no WhatsApp o recado entra no pedido pelo `definir_entrega`). Vai ao app do
 * entregador da loja marcado ou à tela da loja (`ponte-chat/recado-da-entrega.ts`); a resposta diz se foi.
 */
export const FERRAMENTA_DO_RECADO = ferramenta(
  'recado_para_a_entrega',
  'Só no chat do iFood e da 99: passa o recado do cliente a quem entrega o pedido desta conversa (ex.: moro nos fundos, o portão é azul, estou na portaria, pode deixar com o porteiro) ou avisa que o cliente quer falar com o entregador. Vai ao app do entregador da loja ou à tela da loja (recadoVaiPara no campo pedido). A resposta diz se foi (ok = true) ou por que não deu (motivo e mensagem).',
  [
    ['recado', 'O recado do cliente, curto e com as palavras dele (ex.: Moro nos fundos, o portão é azul). Vazio só quando ele apenas quer falar com o entregador', 'string'],
    ['querFalar', 'true se o cliente quer falar com o entregador (pediu o número dele ou que ele chame); senão false', 'boolean'],
    ['pedido', 'Só quando o cliente tem dois pedidos em andamento (doisPedidos = true no campo pedido): o número do pedido que ELE disse (ex.: 1234). Senão vazio', 'string'],
  ],
);

/**
 * CH-9 a CH-11 (`mockups/regem-chat-ponte-como-whatsapp.html`, versão 2): o que o cliente pede a quem PREPARA, sem mudar preço nem
 * item — só no chat do iFood e da 99 (no WhatsApp a observação entra no próprio pedido). Vai ao cartão e à via da cozinha, ou à
 * tela da loja (`ponte-chat/recado-da-cozinha.ts`); a resposta diz onde ficou.
 */
export const FERRAMENTA_DO_RECADO_A_COZINHA = ferramenta(
  'recado_para_a_cozinha',
  'Só no chat do iFood e da 99: passa à cozinha o que o cliente pede no preparo, sem mudar o preço nem os itens (ex.: sem cebola, bem passado, manda ketchup, corta ao meio). Vai ao cartão e à via da cozinha, ou à tela da loja quando o pedido já está pronto (recadoParaACozinha no campo pedido). Não serve para pôr, tirar ou trocar item, mudar endereço nem cancelar. A resposta diz onde o recado ficou (ok = true e foiPara) ou por que não deu (motivo e mensagem).',
  [
    ['recado', 'O que o cliente pediu, curto e com as palavras dele (ex.: Sem cebola e sem picles)', 'string'],
    ['item', 'O item do pedido de que ele falou, como está nos itens (ex.: X-Salada). Vazio quando ele não disse ou é do pedido todo', 'string'],
    ['pedido', 'Só quando o cliente tem dois pedidos em andamento (doisPedidos = true no campo pedido): o número do pedido que ELE disse (ex.: 1234). Senão vazio', 'string'],
  ],
);

/** As ferramentas que só existem no chat do iFood e da 99. */
const SO_DO_CHAT = [FERRAMENTA_DO_RECADO, FERRAMENTA_DO_RECADO_A_COZINHA];
export const NOMES_SO_DO_CHAT = new Set(SO_DO_CHAT.map((f) => f.name));

/** As ferramentas que servem no CHAT DO iFOOD E DA 99 — as outras (montar pedido, link, taxa, promoções) não servem lá. */
const SERVEM_NO_CHAT = new Set(['consultar_loja', 'buscar_no_cardapio', 'pedidos_do_cliente', 'chamar_atendente']);
export const FERRAMENTAS_DO_CHAT = [...FERRAMENTAS_DO_ATENDENTE.filter((f) => SERVEM_NO_CHAT.has(f.name)), ...SO_DO_CHAT];
export const NOMES_DO_CHAT = new Set(FERRAMENTAS_DO_CHAT.map((f) => f.name));

/** As ferramentas que a IA recebe no canal da conversa: o chat do iFood e da 99 tem a lista dele; os outros, a de sempre. */
export function ferramentasDoCanal(canal: unknown): typeof FERRAMENTAS_DO_ATENDENTE {
  return canal === 'chat' ? FERRAMENTAS_DO_CHAT : FERRAMENTAS_DO_ATENDENTE;
}

export const NOMES_DAS_FERRAMENTAS = new Set([...FERRAMENTAS_DO_ATENDENTE, ...SO_DO_CHAT].map((f) => f.name));

/** O que uma ferramenta devolveu ao laço: os dados (o corpo da rota) ou o erro, como o n8n entregava ao agente. */
export interface FeitoDaFerramenta {
  ok: boolean;
  dados: unknown;
}

/** O tamanho máximo do que uma ferramenta devolve ao modelo (o cardápio inteiro cabe com folga). */
const MAX_LETRAS_DO_RESULTADO = 60_000;

/** O resultado da ferramenta no tamanho que vai ao modelo. */
export function resultadoParaOModelo(dados: unknown): string {
  let texto: string;
  try {
    texto = JSON.stringify(dados ?? {});
  } catch {
    texto = '{"erro":"resultado ilegível"}';
  }
  return texto.length > MAX_LETRAS_DO_RESULTADO ? `${texto.slice(0, MAX_LETRAS_DO_RESULTADO)}…[cortado]` : texto;
}

/** O texto que o n8n mandava: o valor como veio, "" quando a IA não mandou (nunca "undefined"). */
const texto = (v: unknown): string => (v == null ? '' : typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : '');
/** O número: o que a IA mandou (string numérica também), 0 quando não mandou — o mesmo "0 = não muda" das descrições. */
const numero = (v: unknown): number => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() && Number.isFinite(Number(v.trim().replace(',', '.')))) return Number(v.trim().replace(',', '.'));
  return 0;
};
const booleano = (v: unknown): boolean => v === true || (typeof v === 'string' && v.trim().toLowerCase() === 'true');

/** Os dados da conversa que entram nas chamadas (os mesmos que o n8n tirava da mensagem recebida). */
export interface ConversaDaFerramenta {
  instancia: string;
  phoneNumberId: string;
  de: string;
  nome: string;
  cardapioToken: string;
  /** A ficha da conversa (`x-regem-conversa`): a loja e o telefone saem dela, nunca do que a IA escreveu (V79). */
  ficha: string;
}

export type PedidoDaFerramenta =
  | { rota: 'loja'; query: Record<string, string> }
  | { rota: 'cardapio'; query: Record<string, string> }
  | { rota: 'taxa'; query: Record<string, string> }
  | { rota: 'pedidos'; query: Record<string, string> }
  | { rota: 'link'; corpo: Record<string, unknown> }
  | { rota: 'atendimento'; corpo: Record<string, unknown> }
  | { rota: 'ver_pedido' | 'promocoes'; query: Record<string, string> }
  | { rota: 'recado' | 'recado_da_cozinha'; query: Record<string, string>; corpo: Record<string, unknown> }
  | { rota: 'resumo'; query: Record<string, string>; corpo: Record<string, unknown> }
  | { rota: 'pre_entrevista' }
  | { rota: 'dados_do_cliente'; corpo: Record<string, unknown> }
  | { rota: 'itens' | 'entrega' | 'nome' | 'pagamento' | 'registrar' | 'cancelar'; query: Record<string, string>; corpo: Record<string, unknown> };

/**
 * O pedido que cada ferramenta faz, montado como o nó do n8n montava (os mesmos campos, os mesmos vazios). `null` = nome
 * que não é ferramenta do atendente (a IA inventou): volta ao modelo como erro, nada roda.
 */
export function pedidoDaFerramenta(nome: unknown, entrada: unknown, c: ConversaDaFerramenta): PedidoDaFerramenta | null {
  const i: Record<string, unknown> = entrada && typeof entrada === 'object' && !Array.isArray(entrada) ? (entrada as Record<string, unknown>) : {};
  const loja = { instancia: c.instancia, phoneNumberId: c.phoneNumberId };
  switch (nome) {
    case 'consultar_loja':
      return { rota: 'loja', query: { ...loja, bandeira: texto(i.bandeira).trim().slice(0, 40), aplicativo: texto(i.aplicativo).trim().slice(0, 30) } };
    case 'buscar_no_cardapio':
      return { rota: 'cardapio', query: { ...loja, busca: texto(i.busca) } };
    case 'taxa_de_entrega':
      return { rota: 'taxa', query: { ...loja, bairro: texto(i.bairro), rua: texto(i.rua), numero: texto(i.numero), localizacao: texto(i.localizacao) } };
    case 'pedidos_do_cliente':
      return {
        rota: 'pedidos',
        query: {
          ...loja,
          telefone: c.de,
          numero: texto(i.numero).trim().slice(0, 30),
          nome: texto(i.nome).trim().slice(0, 80),
          // O nome do perfil do WhatsApp: confere o pedido de outro telefone quando o cliente ainda não disse o nome.
          nomeDoPerfil: String(c.nome ?? '').trim().slice(0, 80),
          telefoneDoPedido: texto(i.telefoneDoPedido).trim().slice(0, 30),
          produto: texto(i.produto).trim().slice(0, 200),
          valorTotal: texto(i.valorTotal).trim().slice(0, 30),
        },
      };
    case 'resumo_do_pedido':
      // `chegada` só vem da mensagem pronta do cardápio (o atendente, antes da IA): o mesmo resumo não sai de novo em 10 minutos.
      return { rota: 'resumo', query: loja, corpo: { numero: texto(i.numero).trim().slice(0, 30), ...(i.chegada === true ? { chegada: true } : {}) } };
    case 'link_personalizado':
      return { rota: 'link', corpo: { telefone: c.de, nome: c.nome || '' } };
    case 'chamar_atendente':
      return {
        rota: 'atendimento',
        corpo: {
          tipo: texto(i.tipo),
          pedidoNumero: texto(i.pedidoNumero),
          mensagem: texto(i.mensagem),
          urgente: booleano(i.urgente),
          nivel: numero(i.nivel),
          porque: texto(i.porque),
          telefone: c.de,
          cliente: c.nome || '',
        },
      };
    case 'ver_pedido':
      return { rota: 'ver_pedido', query: { ...loja, motivo: texto(i.motivo) } };
    case 'promocoes_da_loja':
      return { rota: 'promocoes', query: { ...loja, motivo: texto(i.motivo) } };
    case 'mexer_no_pedido':
      return {
        rota: 'itens',
        query: loja,
        corpo: {
          acao: texto(i.acao),
          produto: texto(i.produto),
          versao: texto(i.versao),
          adicionais: texto(i.adicionais),
          tirarAdicionais: texto(i.tirarAdicionais),
          quantidade: numero(i.quantidade),
          observacao: texto(i.observacao),
          linha: numero(i.linha),
          // A linha da IA antes da conferência da mudança (aprovada pelo dono em 03/12/2026); o Regem confere e corta.
          abertura: texto(i.abertura),
        },
      };
    case 'definir_entrega':
      return {
        rota: 'entrega',
        query: loja,
        corpo: {
          tipo: texto(i.tipo),
          endereco: numero(i.endereco),
          rua: texto(i.rua),
          numero: texto(i.numero),
          bairro: texto(i.bairro),
          referencia: texto(i.referencia),
          localizacao: texto(i.localizacao),
        },
      };
    case 'definir_nome':
      return { rota: 'nome', query: loja, corpo: { nome: texto(i.nome) } };
    case 'definir_pagamento':
      return { rota: 'pagamento', query: loja, corpo: { forma: texto(i.forma), troco: texto(i.troco), semTroco: booleano(i.semTroco) } };
    case 'registrar_pedido':
      return { rota: 'registrar', query: loja, corpo: { versao: numero(i.versao) } };
    case 'cancelar_pedido':
      return { rota: 'cancelar', query: loja, corpo: { motivo: texto(i.motivo) } };
    case 'recado_para_a_entrega':
      // A conversa (e o pedido) saem da chave `chat:` da instância — nunca do que a IA escreveu (V79); o número que o
      // cliente disse só ESCOLHE entre os pedidos dele em andamento (CH-8), conferido no servidor.
      return {
        rota: 'recado',
        query: loja,
        corpo: { recado: texto(i.recado), querFalar: booleano(i.querFalar), pedido: texto(i.pedido) },
      };
    case 'recado_para_a_cozinha':
      return { rota: 'recado_da_cozinha', query: loja, corpo: { recado: texto(i.recado), item: texto(i.item), pedido: texto(i.pedido) } };
    case 'iniciar_pre_entrevista':
      // Nada do que a IA escreveu entra: a conversa (telefone, número da loja) vai pela ficha, no serviço.
      return { rota: 'pre_entrevista' };
    case FERRAMENTA_DOS_DADOS:
      // Também pela ficha: daqui só sai o que o cliente disse que quer.
      return { rota: 'dados_do_cliente', corpo: { quer: texto(i.quer), aLojaFaz: booleano(i.aLojaFaz), quem: texto(i.quem), nome: texto(i.nome) } };
    default:
      return null;
  }
}
