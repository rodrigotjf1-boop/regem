// Textos da autorização pela loja e de "Aplicativos conectados" (trilha C, C1b — mockup
// `mockups/regem-autorizar-liame.html`, aprovado em 01/10/2026). O servidor manda as chaves dos
// escopos; o que a pessoa lê sai daqui. Escopo sem texto próprio cai no rótulo do servidor.
//
// A página é a mesma para todo aplicativo; o que muda de um para outro está em `TEXTO_APP`. Os
// textos do Farol (o que ele recebe e o que não vai) foram aprovados pelo dono em 10/10/2026. Os do GoGeM
// (14/10/2026, mig 323) descrevem a credencial própria do totem: ele LANÇA as vendas do totem, não as lê.
//
// A autorização POR CLIQUE (Hub DMS, F3, parte C) recebe a tela pronta do servidor (`clique-tipos.ts`); daqui saem
// só os textos de "Aplicativos conectados" e da página de 01/10.

import type { TextoGuardado } from './clique-tipos';

export const TEXTO_ESCOPO: Record<string, { rotulo: string; texto: string }> = {
  'pedidos.ler': {
    rotulo: 'Pedidos',
    texto:
      'Pedidos confirmados e cancelados, com itens, canal, cupom usado e de qual anúncio ou link o cliente veio; e as entregas ' +
      'somadas por bairro, sem dado do cliente.',
  },
  'clientes.anonimizacao.ler': {
    rotulo: 'Aviso de cliente anonimizado',
    texto: 'Quando um cliente pede para ser esquecido no Regem, o Liame é avisado para apagar o que tiver dele.',
  },
  'cupons.ler': { rotulo: 'Cupons', texto: 'Os cupons da loja, com regra e validade.' },
  'cupons.uso.ler': { rotulo: 'Usos dos cupons', texto: 'Em qual pedido cada cupom foi usado, quando e com que valor.' },
  'custos.ler': {
    rotulo: 'Custo dos itens',
    texto: 'O custo de cada item, para o Liame calcular a margem. Sem ele, a margem fica desconhecida, nunca zero.',
  },
  // O que o Regem garante (protótipo da parte C, 21/10/2026): ele só desativa os cupons que criou. A aprovação do
  // cupom acontece no Liame, não no Regem — a frase antiga ("passa pela aprovação de alguém da sua empresa")
  // prometia o que o servidor não confere.
  'cupons.criar': {
    rotulo: 'Criar cupom de campanha',
    texto: 'Criar cupons de campanha na loja e desativar os que ele mesmo criou. Os cupons que a loja criou ficam como estão.',
  },
  'clientes.telefone.ler': {
    rotulo: 'Telefone do cliente no pedido',
    texto:
      'O telefone de quem fez o pedido, um código do cliente no Regem e se é o primeiro pedido dele na loja. Sem nome, e-mail e endereço, e nunca de pedido de aplicativo de entrega.',
  },
  // Farol (mig 315) — nenhum dos três leva preço, custo ou cliente.
  'catalogo.ler': {
    rotulo: 'Produtos e adicionais',
    texto: 'Os produtos da loja, com categoria, variações, setor de produção, tempo de preparo e os adicionais de cada um. Sem preço.',
  },
  'fichas.ler': { rotulo: 'Fichas técnicas', texto: 'Os ingredientes de cada ficha, com quantidade e unidade. Sem custo.' },
  'producao.ler': {
    rotulo: 'Pedidos em produção',
    texto: 'O que está na fila da cozinha: produto, quantidade, adicionais, observação e horários. Sem o cliente e sem valores.',
  },
  // GoGeM (mig 323) — o totem de autoatendimento da loja.
  'totem.catalogo.ler': {
    rotulo: 'Cardápio do totem',
    texto: 'Os produtos, preços, categorias e adicionais que o totem mostra ao cliente.',
  },
  'totem.produtos.pausar': {
    rotulo: 'Pausar item no totem',
    texto: 'Pausar e despausar um item só no totem. Os outros canais de venda não mudam.',
  },
  'totem.vendas.lancar': {
    rotulo: 'Lançar as vendas do totem',
    texto: 'As vendas feitas no totem entram no Regem: as pagas, as em dinheiro (pagas no balcão) e as que falharam no pagamento.',
  },
  // Orzuni (mig 374) — acrescenta ao cardápio o que a loja cadastrou para o iFood.
  'catalogo.ifood.ler': {
    rotulo: 'Preço do iFood',
    texto: 'O preço do iFood de cada produto e adicional e se o produto está no cardápio do iFood, como cadastrados no Regem.',
  },
  // Liame (mig 541, PC11a; P49, D-PC-40): a permissão que GRAVA no Regem o resumo do marketing, só para o Mister ler.
  'marketing.resumo.enviar': {
    rotulo: 'Resumo do marketing para o Mister',
    texto:
      'Mandar ao Regem o resumo do marketing: os números do plano de conteúdo, das postagens e das campanhas, as sugestões e os ' +
      'avisos. Sem dado de cliente. O Liame só guarda este resumo para o Mister ler; não muda nada da loja.',
  },
  // Liame (mig 603, P55; D-PC-97 a D-PC-102): o Liame busca o pedido de plano que o presidente faz ao Mister e responde se
  // deu certo. A frase é a da tela do clique (`PERMISSAO_NA_TELA` do servidor) e a do protótipo P55.
  'marketing.plano.atender': {
    rotulo: 'Buscar os pedidos de plano que você faz ao Mister',
    texto:
      'O Liame lê o período, os formatos e o nome de quem pediu, e diz ao Mister se deu certo. Não lê a sua conversa. ' +
      'Só um presidente pede, pelo Mister; o plano novo espera a sua aprovação no Liame, como sempre.',
  },
  // Orzuni, GoGeM, RegeMBoard e RegemCast (mig 671): o que o aplicativo viu na loja e pede a decisão da pessoa. A frase é a da tela
  // do clique (`PERMISSAO_NA_TELA` do servidor).
  'mister.propostas.enviar': {
    rotulo: 'Avisos para o Mister',
    texto: 'Mandar ao Mister o que o aplicativo viu na loja e pede a sua decisão. Só os fatos: o Mister confere, escreve o aviso e espera o seu toque.',
  },
};

/** O que a página diz quando a chave do custo está travada (presidente sem "Ver valores em R$"). */
export const CUSTO_SEM_PERMISSAO =
  'Seu perfil não tem “Ver valores em R$”. Para liberar o custo, um presidente com essa permissão autoriza. Sem o custo, o Liame mostra a receita, mas a margem fica desconhecida.';

export const NAO_VAI: { titulo: string; texto: string }[] = [
  { titulo: 'Quem é o cliente', texto: 'Nome, telefone, e-mail e endereço ficam no Regem.' },
  { titulo: 'O resto da operação', texto: 'Equipe, escala, ponto, estoque e caixa não fazem parte.' },
  { titulo: 'A sua conta', texto: 'O Liame não recebe senha nem entra no seu Regem.' },
];

/** O que muda de um aplicativo para outro nas frases da autorização e de "Aplicativos conectados". */
export type TextoApp = {
  /** O nome do aplicativo, para a tela que ainda não tem a resposta do servidor (o pedido que não vale). */
  nome: string;
  /** O que o aplicativo lê, como a frase diz: "O Liame quer <ler as vendas> da sua loja". */
  le: string;
  /** O que ele faz com o que lê, e o limite: a frase depois de "O <aplicativo> ". */
  faz: string;
  /** Onde, no aplicativo, a pessoa recomeça a conexão. `null` = a tela diz só "comece por lá". */
  ondeConectar: string | null;
  /** O que o aplicativo deixa de ler quando é revogado ("os pedidos"). */
  leitura: string;
  /** A frase do diálogo de revogar, quando revogar faz mais do que parar uma leitura (o GoGeM). */
  aoRevogar?: string;
  /** A mesma frase quando a ligação veio pelo clique: o caminho de volta é o clique, não o token (INT-R1-29). */
  aoRevogarClique?: string;
  naoVai: { titulo: string; texto: string }[];
};

const TEXTO_LIAME: TextoApp = {
  nome: 'Liame',
  le: 'ler as vendas',
  faz: 'mede quais anúncios viraram pedido no caixa. Ele só lê o que estiver marcado aqui; não muda pedido, preço nem cardápio.',
  ondeConectar: 'Contas conectadas → Conectar o Regem',
  leitura: 'os pedidos',
  naoVai: NAO_VAI,
};

export const TEXTO_APP: Record<string, TextoApp> = {
  liame: TEXTO_LIAME,
  farol: {
    nome: 'Farol',
    le: 'ler o cardápio, as fichas e a fila da cozinha',
    faz: 'confere pela câmera se o pedido foi montado como a ficha manda. Ele só lê o que está listado aqui; não muda pedido, preço nem cardápio.',
    ondeConectar: null,
    leitura: 'o cardápio, as fichas e a fila da cozinha',
    naoVai: [
      { titulo: 'Preços e custos', texto: 'Preço de venda, custo, margem e CMV ficam no Regem.' },
      { titulo: 'Quem é o cliente', texto: 'Nome, telefone e endereço não fazem parte.' },
      { titulo: 'O resto da operação', texto: 'Vendas, caixa, estoque, equipe e ponto não fazem parte.' },
      { titulo: 'A sua conta', texto: 'O Farol não recebe senha nem entra no seu Regem.' },
    ],
  },
  gogem: {
    nome: 'GoGeM',
    le: 'receber o cardápio e lançar as vendas do totem',
    faz: 'mostra o cardápio no totem de autoatendimento e lança no Regem as vendas feitas nele. Ele não lê as vendas do balcão, da mesa nem do delivery.',
    ondeConectar: null,
    leitura: 'o cardápio do totem',
    aoRevogar: 'O GoGeM deixa de receber o cardápio e as vendas feitas no totem deixam de chegar ao Regem, a partir de agora. Para voltar, a distribuição Regem emite um token novo.',
    aoRevogarClique: 'O GoGeM deixa de receber o cardápio e as vendas feitas no totem deixam de chegar ao Regem, a partir de agora. Para voltar, ligue de novo pelo GoGeM: o botão de conectar o Regem lá refaz a ligação.',
    naoVai: [
      { titulo: 'As outras vendas', texto: 'Balcão, mesa, delivery e caixa não fazem parte.' },
      { titulo: 'Quem é o cliente', texto: 'Nome, telefone e endereço dos clientes ficam no Regem.' },
      { titulo: 'O resto da operação', texto: 'Estoque, equipe, escala e ponto não fazem parte.' },
      { titulo: 'A sua conta', texto: 'O GoGeM não recebe senha nem entra no seu Regem.' },
    ],
  },
  orzuni: {
    nome: 'Orzuni',
    le: 'ler o cardápio e o preço do iFood',
    faz: 'monta no iFood os produtos que estão no Regem e ainda faltam lá. Ele só lê o que está listado aqui; não muda pedido, preço nem cardápio no Regem.',
    ondeConectar: null,
    leitura: 'o cardápio e o preço do iFood',
    naoVai: [
      { titulo: 'O resto dos preços', texto: 'Preço do balcão, custo, margem e CMV ficam no Regem.' },
      { titulo: 'Vendas e clientes', texto: 'Pedidos, caixa e clientes não fazem parte.' },
      { titulo: 'O resto da operação', texto: 'Fichas, estoque, equipe e ponto não fazem parte.' },
      { titulo: 'A sua conta', texto: 'O Orzuni não recebe senha nem entra no seu Regem.' },
    ],
  },
};

/** A frase do diálogo de revogar pela via da ligação (o clique volta pelo clique; o token, pela distribuição). */
export function fraseAoRevogar(app: { cliente: string; acessos?: Acesso[] }, acesso: Acesso | null): string | undefined {
  const t = TEXTO_APP[app.cliente];
  if (!t) return undefined;
  return porClique(app, acesso) && t.aoRevogarClique ? t.aoRevogarClique : t.aoRevogar;
}

/** Os textos do aplicativo. O que ainda não tem os seus usa os do primeiro que a página teve (o Liame). */
export const textoDoApp = (cliente: string | null | undefined): TextoApp => (cliente && TEXTO_APP[cliente]) || TEXTO_LIAME;

export const NIVEL: Record<string, string> = {
  presidente: 'presidente',
  gerente: 'gerente',
  supervisao: 'supervisão',
  execucao: 'execução',
  suporte: 'suporte técnico',
};

export const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/**
 * Cada permissão da porta, em poucas palavras, NA ORDEM da coluna "Recebe". INT-R1-30 (auditoria de Integrações,
 * 28/11/2026): o resumo era montado por uma lista à mão — "cupons e usos" aparecia para quem liberou só os cupons, a
 * disponibilidade do RegeMBoard sumia e a leitura isolada dos avisos de cliente esquecido virava "—". Agora há uma
 * palavra para CADA permissão do catálogo (`backend/src/modules/integracao-api/escopos.ts`; o `check:integracoes`
 * reprova a que faltar); cupons e usos juntos viram uma palavra só.
 */
export const RESUMO_DA_PERMISSAO: Record<string, string> = {
  'pedidos.ler': 'pedidos',
  'clientes.ler': 'clientes',
  'clientes.anonimizacao.ler': 'avisos de cliente esquecido',
  'clientes.audiencias.ler': 'tamanho dos públicos',
  'cupons.ler': 'cupons',
  'cupons.uso.ler': 'usos de cupom',
  'custos.ler': 'custo',
  'clientes.telefone.ler': 'telefone do cliente',
  'vendas.99food.ler': 'vendas da 99Food',
  'catalogo.ler': 'produtos e adicionais',
  'catalogo.disponibilidade.ler': 'o que está esgotado',
  'catalogo.ifood.ler': 'preço do iFood',
  'fichas.ler': 'fichas técnicas',
  'producao.ler': 'pedidos em produção',
  'totem.catalogo.ler': 'cardápio do totem',
  'totem.produtos.pausar': 'pausa de item no totem',
  'atendimento.canais.ler': 'canais da Central de atendimento',
  // As que são AÇÃO não entram na lista do que recebe: criar cupom e lançar a venda do totem vão na nota da linha (abaixo);
  // o resumo do marketing que o Liame manda (PC11a) aparece na gaveta do acesso, e o bloco "Envia ao Regem" da linha vem na
  // PC11c (protótipo P49).
  'cupons.criar': '',
  'totem.vendas.lancar': '',
  'marketing.resumo.enviar': '',
  // P55: o pedido de plano pelo Mister também é do bloco "Envia ao Regem" (a gaveta) e da nota da linha.
  'marketing.plano.atender': '',
  // Os avisos ao Mister (mig 671) também: o bloco "Envia ao Regem" da gaveta e a nota da linha.
  'mister.propostas.enviar': '',
};

/** O que um acesso recebe, em poucas palavras (coluna "Recebe" de Aplicativos conectados). */
export function resumoDoAcesso(escopos: string[], cliente: string): { recebe: string; nota: string | null } {
  const tem = (e: string) => escopos.includes(e);
  const partes: string[] = [];
  for (const [escopo, palavra] of Object.entries(RESUMO_DA_PERMISSAO)) {
    if (!palavra || !tem(escopo)) continue;
    if (escopo === 'cupons.uso.ler' && tem('cupons.ler')) continue; // já contado em "cupons e usos"
    partes.push(escopo === 'cupons.ler' && tem('cupons.uso.ler') ? 'cupons e usos' : palavra);
  }
  // Permissão nova que ainda não tem palavra: aparece pelo nome, nunca some (o check reprova antes do merge).
  for (const e of escopos) if (!(e in RESUMO_DA_PERMISSAO)) partes.push(e);
  const texto = partes.join(', ');
  const recebe = texto ? texto[0].toUpperCase() + texto.slice(1) : '—';
  // mig 671: os quatro que mandam avisos ao Mister. O totem também lança as vendas.
  const avisa = tem(ESCOPO_DOS_AVISOS_AO_MISTER);
  if (cliente === 'gogem' && tem('totem.vendas.lancar')) return { recebe, nota: `Lança as vendas do totem${avisa ? ' · envia avisos ao Mister' : ''}` };
  if (cliente !== 'liame') return { recebe, nota: avisa ? 'Envia avisos ao Mister' : null };
  // PC11c (P49): o que o Liame ENVIA ao Regem vai junto da nota ("Recebe e envia").
  const envia = tem(ESCOPO_DO_RESUMO_DO_MARKETING) ? ' · envia o resumo do marketing' : '';
  const pedidos = tem(ESCOPO_DOS_PEDIDOS_DE_PLANO) ? ' · atende os pedidos de plano' : '';
  return { recebe, nota: `${tem('cupons.criar') ? 'Cria cupom de campanha' : 'Sem criar cupom'}${envia}${pedidos}` };
}

/** A permissão que GRAVA no Regem o resumo do marketing (PC11a) — a loja a tira sozinha (D-PC-48). */
export const ESCOPO_DO_RESUMO_DO_MARKETING = 'marketing.resumo.enviar';
/** A permissão dos pedidos de plano pelo Mister (P55, mig 603) — a loja também a tira sozinha. */
export const ESCOPO_DOS_PEDIDOS_DE_PLANO = 'marketing.plano.atender';
/** A permissão dos avisos do Orzuni, do GoGeM, do RegeMBoard e do RegemCast ao Mister (mig 671) — a loja também a tira sozinha. */
export const ESCOPO_DOS_AVISOS_AO_MISTER = 'mister.propostas.enviar';
/**
 * As permissões opcionais que a loja tira sem revogar o acesso ("Parar de receber"), com o texto de cada uma — a mesma
 * lista do servidor (`PERMISSOES_QUE_A_LOJA_TIRA`). Uma nova opcional entra aqui e no servidor juntas (o botão serve às
 * outras depois, D-PC-48).
 */
export const PARAR_DE_RECEBER: Record<string, { botao: string; titulo: string; texto: string; confirmar: string; feito: string }> = {
  [ESCOPO_DO_RESUMO_DO_MARKETING]: {
    botao: 'Parar de receber o resumo',
    titulo: 'Parar de receber o resumo do marketing',
    texto:
      'O Liame continua lendo as vendas. O Mister para de falar do marketing e os avisos de marketing param. Os resumos que já chegaram saem em 30 dias. ' +
      'Para voltar, o Liame pede de novo e você confirma com a senha.',
    confirmar: 'Parar de receber',
    feito: 'O Regem parou de receber o resumo do marketing.',
  },
  [ESCOPO_DOS_PEDIDOS_DE_PLANO]: {
    botao: 'Parar os pedidos de plano',
    titulo: 'Parar os pedidos de plano pelo Mister',
    texto:
      'O Liame continua lendo as vendas. O Mister deixa de mandar o seu pedido de plano ao Liame; um pedido que estiver esperando vence em até 1 hora. ' +
      'O próximo plano se pede no Liame. Para voltar, o Liame pede de novo e você confirma com a senha.',
    confirmar: 'Parar os pedidos',
    feito: 'O Liame parou de buscar os pedidos de plano.',
  },
  [ESCOPO_DOS_AVISOS_AO_MISTER]: {
    botao: 'Parar de receber os avisos',
    titulo: 'Parar de receber os avisos',
    texto:
      'O aplicativo continua ligado e recebendo o que já recebe. Os avisos dele param de chegar ao Mister, e os que estavam esperando você saem da lista. ' +
      'Para voltar, o aplicativo pede de novo e você confirma com a senha.',
    confirmar: 'Parar de receber',
    feito: 'O Mister parou de receber os avisos deste aplicativo.',
  },
};

const dataCurta = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
const horaCurta = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });

export const dia = (iso: string) => dataCurta.format(new Date(iso));
export const diaEHora = (iso: string) => `${dataCurta.format(new Date(iso))} às ${horaCurta.format(new Date(iso))}`;

/** "há 4 minutos", "há 3 horas", "ontem", ou a data — para o último acesso do aplicativo. */
export function haQuanto(iso: string | null, agora: Date = new Date()): string {
  if (!iso) return 'Ainda não acessou';
  const min = Math.floor((agora.getTime() - new Date(iso).getTime()) / 60000);
  if (min < 1) return 'agora há pouco';
  if (min < 60) return `há ${plural(min, 'minuto', 'minutos')}`;
  const horas = Math.floor(min / 60);
  if (horas < 24) return `há ${plural(horas, 'hora', 'horas')}`;
  if (horas < 48) return 'ontem';
  return `em ${dia(iso)}`;
}

export type Acesso = {
  id: string;
  ativo: boolean;
  lojaId: string | null;
  lojaNome: string | null;
  escopos: string[];
  autorizadoPor: string;
  /** `clique` = a autorização por clique (Hub DMS, F3 C): guarda o texto que o presidente viu. */
  via: 'loja' | 'distribuicao' | 'clique';
  criadoEm: string;
  ultimoUsoEm: string | null;
  revogadoEm: string | null;
  revogadoPor: { tipo: 'loja' | 'troca' | 'aplicativo' | 'distribuicao'; nome: string | null } | null;
  /** A autorização por clique de onde o acesso veio (o texto guardado); nulo nos acessos de antes. */
  autorizacao?: {
    em: string;
    por: string;
    versao: number;
    texto: TextoGuardado | null;
    contaQuePede: { nome: string; cnpj: string | null; email: string; marca: string | null } | null;
    outraEmpresa: boolean;
  } | null;
  /** O que aconteceu com o acesso, da auditoria (o mais antigo primeiro). */
  historico?: { em: string; texto: string }[];
  /** Só o aplicativo de parceiro: a ligação ficou 90 dias sem uso e não lê nada até a loja autorizar de novo. */
  suspenso?: boolean;
  /**
   * PC11c (P49, "Envia ao Regem"): o acesso ativo com o resumo do marketing liberado — o último resumo de cada tipo (null =
   * ainda não chegou). `lido: false` = o servidor não conseguiu ler agora (a tela diz isso, nunca "não chegou").
   */
  envia?: {
    resumo?: { lido: boolean; dia: string | null; semana: string | null };
    /** P55 (mig 603): o acesso ativo com os pedidos de plano pelo Mister liberados. */
    pedidosDePlano?: boolean;
    /** mig 671: o acesso ativo com os avisos ao Mister liberados. */
    sugestoes?: boolean;
  };
};

export type Aplicativo = {
  cliente: string;
  rotulo: string;
  descricao: string | null;
  abrangencia: 'loja' | 'empresa';
  ativos: number;
  acessos: Acesso[];
  /** Só o aplicativo de parceiro (Hub DMS, F4 parte F): o selo e as frases do que ele recebe, vindas do servidor. */
  classe?: 'parceiro';
  frases?: Record<string, { rotulo: string; texto: string }>;
};

/** A ligação deste aplicativo veio pelo clique (a autorização que começa nele, Hub DMS F3 C)? */
const porClique = (a: { acessos?: Acesso[] }, acesso?: Acesso | null) =>
  acesso ? acesso.via === 'clique' : (a.acessos ?? []).some((x) => x.via === 'clique');

/**
 * O recado de "Aplicativos conectados": como incluir outra loja ou religar o aplicativo. INT-R1-29 (auditoria de
 * Integrações, 28/11/2026): a instrução sai pela VIA que a ligação usou — a de empresa inteira feita pelo clique
 * (RegemCast) mandava "fale com o suporte", embora o caminho seja refazer o clique no próprio aplicativo.
 */
export function comoMudar(a: Pick<Aplicativo, 'cliente' | 'rotulo' | 'abrangencia' | 'classe'> & { acessos?: Acesso[] }): string {
  if (a.abrangencia === 'empresa') {
    if (porClique(a)) return `para ligar de novo depois de revogar, comece pelo ${a.rotulo}: o botão de conectar o Regem lá refaz a ligação.`;
    return 'este acesso é emitido pela distribuição DMS a pedido do presidente. Para ligar de novo depois de revogar, fale com o suporte.';
  }
  // O Farol recebe sempre as mesmas três leituras: só há loja para incluir.
  if (a.cliente === 'farol') return `para incluir outra loja, comece pelo ${a.rotulo}.`;
  // O aplicativo de parceiro: o caminho dentro dele é dele (o Regem não sabe o nome do menu).
  if (a.classe === 'parceiro') return `para incluir outra loja ou mudar o que o ${a.rotulo} recebe, comece pelo ${a.rotulo}.`;
  return `para incluir outra loja ou mudar o que o ${a.rotulo} recebe, comece pelo ${a.rotulo}, em Contas conectadas.`;
}

/** Quem autorizou e quando; o que veio pelo console aparece como da distribuição. */
export function autorizadoPor(a: Acesso): string {
  const { quem, quando } = autorizacaoEmPartes(a);
  return `${quem}, ${quando}`;
}

/** O mesmo, em duas partes: a coluna da lista põe o nome em cima e a data embaixo, sem partir a data (V45, ERR-1822). */
export function autorizacaoEmPartes(a: Acesso): { quem: string; quando: string } {
  return a.via === 'distribuicao' ? { quem: 'Distribuição DMS', quando: `em ${dia(a.criadoEm)}` } : { quem: a.autorizadoPor, quando: `em ${diaEHora(a.criadoEm)}` };
}

/** A coluna "Último acesso" de uma linha revogada: o que aconteceu com ela. */
export function comoSaiu(a: Acesso, rotuloDoApp: string): string {
  const { quem, quando } = saidaEmPartes(a, rotuloDoApp);
  return quando ? `${quem}, ${quando}` : quem;
}

/** O mesmo, em duas partes, para a coluna da lista (a "troca" é uma frase só: a data faz parte dela). */
export function saidaEmPartes(a: Acesso, rotuloDoApp: string): { quem: string; quando: string } {
  const data = a.revogadoEm ? dia(a.revogadoEm) : '';
  const quando = `em ${data}`;
  switch (a.revogadoPor?.tipo) {
    case 'troca':
      return { quem: `Trocado pela autorização de ${data}`, quando: '' };
    case 'loja':
      return { quem: `Revogado por ${a.revogadoPor.nome ?? 'um presidente'}`, quando };
    case 'aplicativo':
      return { quem: `Desconectado pelo ${rotuloDoApp}`, quando };
    default:
      return { quem: 'Revogado pela distribuição DMS', quando };
  }
}
