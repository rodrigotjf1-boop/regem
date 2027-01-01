import { BadRequestException } from '@nestjs/common';

// Escopos do token de integração por loja (contrato Regem → Liame v1, `docs/integracoes/regem.md`
// do Liame; contrato Regem → RegemCast em `docs/integracao-regemcast.md`; contrato Regem → Farol em
// `docs/integracao-farol.md`; contrato Regem → GoGeM em `docs/integracao-gogem/ENDPOINTS.md`). Cada rota
// confere o seu; o que o token não tem volta 403. A lista é a MESMA do `check` das tabelas (migs 295,
// 302, 303, 315, 323, 374 e 398): escopo fora dela nem chega a ser gravado.
export const ESCOPOS_INTEGRACAO = [
  'pedidos.ler',
  'clientes.telefone.ler',
  'custos.ler',
  'clientes.anonimizacao.ler',
  'cupons.ler',
  'cupons.uso.ler',
  'cupons.criar',
  // RegemCast (mig 302): a lista de clientes e a exceção da 99 (autorização do dono no RegemCast).
  'clientes.ler',
  'vendas.99food.ler',
  // Farol (mig 315): o catálogo, as fichas e a fila de produção — lidos NA HORA, sem preço nem custo.
  'catalogo.ler',
  'fichas.ler',
  'producao.ler',
  // GoGeM (mig 323): as seis rotas que a nuvem do totem chama — o catálogo COM preço, a pausa de
  // item e o lançamento da venda (paga, falha e dinheiro). Não leem a API de integração.
  'totem.catalogo.ler',
  'totem.produtos.pausar',
  'totem.vendas.lancar',
  // Orzuni (mig 374): o preço do iFood e o "está no cardápio do iFood" (mig 369) no MESMO catálogo do
  // `catalogo.ler` — sozinho não abre rota nenhuma, só acrescenta esses campos. Lido na hora.
  'catalogo.ifood.ler',
  // Liame (mig 398, Z12): as contas do Instagram e as páginas do Facebook conectadas à Central de atendimento — para o
  // Direct do Liame desligar onde o Regem já atende. Só o id e o @: nunca o acesso, mensagem ou dado de cliente.
  'atendimento.canais.ler',
  // RegeMBoard (mig 429, Hub DMS F6): se cada produto e adicional está à venda AGORA na loja do token — esgotado,
  // pausado ou fora do cardápio — no MESMO catálogo do `catalogo.ler`. Sozinho não abre rota: só acrescenta os campos.
  'catalogo.disponibilidade.ler',
  // Liame (mig 483, F9 parte 1 do plano do perfil do cliente): o TAMANHO de cada público do perfil — quantos clientes em
  // cada segmento e quantos aceitaram ofertas. Só os números: nenhum cliente, nenhum código. Lido na hora.
  'clientes.audiencias.ler',
  // Liame (mig 541, PC11a do `docs/plano-mister-marketing.md`): o Liame GRAVA no Regem o resumo do marketing da loja
  // (`POST /integracao/marketing/resumo`), só para o Mister ler. Opcional e desligada no clique (D-PC-40); só pela ligação
  // (o console não a emite no `rgm_it_`). Não lê nada: não liga o carimbador das vendas.
  'marketing.resumo.enviar',
  // Liame (mig 603, P55, D-PC-97 a D-PC-102): o Liame BUSCA os pedidos de plano que o presidente faz ao Mister e responde se
  // deu certo (`/integracao/marketing/pedidos-de-plano`). Opcional e desligada no clique; só pela ligação, como a de cima.
  // Lê só o pedido (o período, os formatos, o objetivo, o produto em destaque e o nome de quem pediu) — nunca a conversa e
  // nada de vendas: não liga o carimbador.
  'marketing.plano.atender',
  // Orzuni, GoGeM, RegeMBoard e RegemCast (mig 671, AG5): eles GRAVAM no Regem o que viram na loja, em campos do Padrão DMS §15.6
  // (`POST /integracao/mister/propostas`), e o Mister conta à pessoa. Opcional e desligada no clique; só pela ligação, e só com
  // `SUGESTOES_DE_FORA=1`. Não lê nada: não liga o carimbador das vendas.
  'mister.propostas.enviar',
] as const;

export type EscopoIntegracao = (typeof ESCOPOS_INTEGRACAO)[number];

/**
 * Escopos de LEITURA NA HORA (Farol, mig 315): o que eles liberam sai direto das tabelas, sem
 * versão nem cursor. O token que só tem estes NÃO liga o carimbador das vendas — a carga de 91
 * dias, a fila de mudanças, a reconciliação diária: para isso a empresa não está "conectada".
 */
export const ESCOPOS_SEM_CARIMBO: readonly EscopoIntegracao[] = [
  'catalogo.ler',
  'fichas.ler',
  'producao.ler',
  // GoGeM (mig 323): ele LANÇA a venda do totem, não lê vendas — a empresa não fica "conectada".
  'totem.catalogo.ler',
  'totem.produtos.pausar',
  'totem.vendas.lancar',
  // Orzuni (mig 374): os campos do iFood no catálogo, lidos na hora como o resto do catálogo.
  'catalogo.ifood.ler',
  // Liame (mig 398): os canais da Central, lidos na hora (a conta conectada agora).
  'atendimento.canais.ler',
  // RegeMBoard (mig 429): a disponibilidade no catálogo, lida na hora como o resto do catálogo.
  'catalogo.disponibilidade.ler',
  // Liame (mig 483): os públicos do perfil, contados na hora — sem versão nem cursor; não liga o carimbador das vendas.
  'clientes.audiencias.ler',
  // Liame (mig 541): o resumo do marketing é ESCRITA do Liame no Regem — não lê vendas, não liga o carimbador.
  'marketing.resumo.enviar',
  // Liame (mig 603): o pedido de plano é lido na hora da tabela dos pedidos — não lê vendas, não liga o carimbador.
  'marketing.plano.atender',
  // As sugestões ao Mister (mig 671) são ESCRITA do outro sistema no Regem — não leem vendas, não ligam o carimbador.
  'mister.propostas.enviar',
];

/** Os escopos cuja leitura depende do carimbador (todos os outros). */
export const ESCOPOS_COM_CARIMBO: readonly EscopoIntegracao[] = ESCOPOS_INTEGRACAO.filter(
  (e) => !ESCOPOS_SEM_CARIMBO.includes(e),
);

/** O que cada escopo libera, em pt-BR (tela do console). */
export const ROTULO_ESCOPO: Record<EscopoIntegracao, string> = {
  'pedidos.ler': 'Vendas confirmadas e canceladas, itens, canal e cupom usado; e as entregas somadas por bairro (sem cliente)',
  'clientes.telefone.ler': 'Id e telefone do cliente no pedido (nunca de marketplace)',
  'custos.ler': 'Custo por item (só se quem autorizou vê valores em R$)',
  'clientes.anonimizacao.ler': 'Avisos de cliente que pediu para ser esquecido',
  'cupons.ler': 'Cupons da loja, com regra e validade',
  'cupons.uso.ler': 'Usos de cupom (sem dado do cliente)',
  'cupons.criar': 'Criar e desativar cupom (só pelo Action Service do Liame)',
  'clientes.ler': 'Clientes da empresa: nome, telefone, canais, bairro, opt-out e aceite (nunca só de marketplace)',
  'vendas.99food.ler': 'Vendas e clientes da 99Food (só com a autorização do dono)',
  'catalogo.ler': 'Produtos, variações, combos e adicionais da loja (sem preço)',
  'fichas.ler': 'Fichas técnicas e ingredientes (sem custo)',
  'producao.ler': 'Pedidos na fila de produção (sem o cliente e sem valores)',
  'totem.catalogo.ler': 'Catálogo do totem, com preço (GET /sync/catalogo)',
  'totem.produtos.pausar': 'Pausar e despausar item no canal do totem (POST /sync/produtos/pausa)',
  'totem.vendas.lancar':
    'Lançar a venda do totem: a conferência antes de cobrar, paga, falha e dinheiro (POST /vendas/externa-pdv e /delivery/totem-dinheiro)',
  'catalogo.ifood.ler': 'Preço do iFood e se o produto está no cardápio do iFood, no catálogo (junto de catalogo.ler)',
  'atendimento.canais.ler':
    'As contas do Instagram e as páginas do Facebook que a Central de atendimento atende (sem mensagens nem dados de cliente)',
  'catalogo.disponibilidade.ler':
    'Se cada produto e adicional está à venda agora na loja (esgotado, pausado ou fora do cardápio), no catálogo (junto de catalogo.ler)',
  'clientes.audiencias.ler':
    'Quantos clientes há em cada público do perfil do cliente e quantos aceitaram ofertas (só os números, nenhum cliente)',
  'marketing.resumo.enviar':
    'Mandar ao Regem o resumo do marketing para o Mister (só números agregados, os links do Liame e as sugestões; nenhum cliente)',
  'marketing.plano.atender':
    'Buscar os pedidos de plano feitos ao Mister (período, formatos, objetivo, produto em destaque e o nome de quem pediu) e responder se deu certo; nunca a conversa',
  'mister.propostas.enviar':
    'Mandar ao Mister o que o sistema viu na loja (item fora do ar no iFood, totem ou TV parada, campanha esperando aprovação); nenhum cliente, e nada é feito sem uma pessoa',
};

/**
 * O TETO da classe parceiro (Hub DMS, F4, parte F; o catálogo aprovado pelo dono em 23/10/2026 no protótipo do portal de
 * parceiros): o que um aplicativo de PARCEIRO aprovado pela DMS pode chegar a ter no Regem. Só leitura (na F4 o parceiro
 * só lê); o dado pessoal (o telefone no pedido, o custo) é sensível e só vale na produção, com revisão à parte (F4-6).
 * Ficam só para os produtos da DMS: criar cupom (nasce valendo: é dinheiro, D6), o totem (lança venda), a lista de
 * clientes e as vendas da 99 (autorização própria do dono) e os usos de cupom. O manifesto publica este teto e o guard o
 * aplica ao aplicativo de parceiro aceito (`permissoesDoParceiro`, com a chave `PARCEIROS_LIGADOS`).
 */
export const ESCOPOS_DO_PARCEIRO: readonly EscopoIntegracao[] = [
  'pedidos.ler',
  'catalogo.ler',
  'fichas.ler',
  'producao.ler',
  'cupons.ler',
  'clientes.anonimizacao.ler',
  'clientes.telefone.ler',
  'custos.ler',
];

/**
 * As permissões SENSÍVEIS (dado pessoal ou financeiro): o telefone no pedido, a lista de clientes, a 99Food e o custo. O
 * manifesto as publica como sensíveis, e o aplicativo de parceiro só as recebe na produção com dado pessoal aprovado
 * (F4-6; `permissoesDoParceiro`). Uma lista só para os dois.
 */
export const ESCOPOS_SENSIVEIS: readonly EscopoIntegracao[] = [
  'clientes.telefone.ler',
  'clientes.ler',
  'vendas.99food.ler',
  'custos.ler',
  // mig 483: só contagens, mas tiradas do perfil do cliente — o plano (§11) as quer como permissão sensível que a loja aceita.
  'clientes.audiencias.ler',
];

/**
 * Clientes de integração conhecidos (o console emite só para eles). `abrangencia`: `loja` = o
 * token é de UMA loja (Liame); `empresa` = da empresa inteira, todas as lojas (RegemCast — a
 * trava no banco, mig 302, só aceita token sem loja para ele). `escopos` = os que o console pode
 * dar a esse cliente. `cargaDias` = a janela da carga inicial quando o cliente não manda
 * `confirmados_desde` (o RegemCast lê 3 anos; o Liame segue com a carga de 91 dias da 296).
 */
export const CLIENTES_INTEGRACAO: Record<
  string,
  { rotulo: string; abrangencia: 'loja' | 'empresa'; escopos: readonly EscopoIntegracao[]; cargaDias: number | null }
> = {
  liame: {
    rotulo: 'Liame',
    abrangencia: 'loja',
    escopos: [
      'pedidos.ler', 'clientes.telefone.ler', 'custos.ler', 'clientes.anonimizacao.ler', 'cupons.ler', 'cupons.uso.ler', 'cupons.criar',
      // mig 398: o Direct do Liame desliga onde a Central do Regem já atende.
      'atendimento.canais.ler',
      // mig 483: o tamanho dos públicos do perfil, para planejar campanha e mídia (opcional no clique, nasce desligado).
      'clientes.audiencias.ler',
    ],
    cargaDias: null,
  },
  regemcast: {
    rotulo: 'RegemCast',
    abrangencia: 'empresa',
    escopos: ['pedidos.ler', 'clientes.telefone.ler', 'clientes.ler', 'vendas.99food.ler'],
    cargaDias: 1096,
  },
  // Farol (mig 315): um token por loja, só com leitura na hora — nada de vendas, clientes ou custo.
  farol: {
    rotulo: 'Farol',
    abrangencia: 'loja',
    escopos: ['catalogo.ler', 'fichas.ler', 'producao.ler'],
    cargaDias: null,
  },
  // GoGeM (mig 323): um token por loja para a nuvem do totem — substitui o token de equipamento
  // `servidor_local` marcado pelo `X-Integrador` (mig 290), que segue valendo na transição.
  gogem: {
    rotulo: 'GoGeM',
    abrangencia: 'loja',
    escopos: ['totem.catalogo.ler', 'totem.produtos.pausar', 'totem.vendas.lancar'],
    cargaDias: null,
  },
  // Orzuni (mig 374): o cardápio do iFood da loja. Um acesso por loja, só leitura na hora: o catálogo com o preço do
  // iFood, para importar o que falta no iFood. O preço e a pausa que MUDAM no Regem vão por outro caminho, o Regem
  // chamando a porta do Orzuni (`modules/orzuni/`). Nada de vendas, clientes ou custo.
  orzuni: {
    rotulo: 'Orzuni',
    abrangencia: 'loja',
    escopos: ['catalogo.ler', 'catalogo.ifood.ler'],
    cargaDias: null,
  },
  // RegeMBoard (mig 429, F6): o menu nas TVs da loja mostra o que acabou. Um acesso por loja, só leitura na hora: o
  // catálogo e a disponibilidade. Entra pelo clique (R-8: sem token colado); a entrada aqui é o que faz o Regem aceitá-lo
  // em `DMS_ID_APLICATIVOS` (cliente fora desta lista DESLIGA a via inteira — `ligacao.regras.ts`) e em "Aplicativos
  // conectados".
  regemboard: {
    rotulo: 'RegeMBoard',
    abrangencia: 'loja',
    escopos: ['catalogo.ler', 'catalogo.disponibilidade.ler'],
    cargaDias: null,
  },
};

export function ehClienteIntegracao(v: unknown): v is string {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(CLIENTES_INTEGRACAO, v);
}

/** Um escopo que o presidente liga ou desliga na página de autorização. */
export type EscopoOpcional = {
  escopo: EscopoIntegracao;
  /** Nome do campo no corpo de `POST /integracao-autorizacao` (true ou false, obrigatório). */
  campo: string;
  /** Como a chave nasce na página. */
  padrao: boolean;
  /** Só para quem tem "Ver valores em R$" no perfil. */
  financeiro: boolean;
};

/**
 * Autorização PELA LOJA (C1b, mig 303): o que a página "Autorizar o <cliente>" oferece.
 * `sempre` = o que toda autorização leva; `opcionais` = o que o presidente decide. Escopo do
 * cliente que não está aqui (o telefone do cliente, no Liame) NÃO sai por esta página — só pelo
 * console da distribuição. `site` é só o que a página mostra como "você veio de".
 *
 * O segredo do cliente e os endereços de volta vêm do ambiente (a distribuição configura):
 * sem o segredo, a página responde "ainda não disponível" e a troca recusa todo mundo. O
 * endereço padrão é o de produção do cliente; a variável troca a lista inteira (teste, dev).
 */
export const AUTORIZACAO_LOJA: Record<
  string,
  {
    descricao: string;
    site: string;
    sempre: readonly EscopoIntegracao[];
    opcionais: readonly EscopoOpcional[];
    envSegredo: string;
    envRedirect: string;
    redirectPadrao: readonly string[];
  }
> = {
  liame: {
    descricao: 'Marketing e tráfego pago · lê as vendas para medir os anúncios',
    site: 'app.agencialiame.com',
    sempre: ['pedidos.ler', 'clientes.anonimizacao.ler', 'cupons.ler', 'cupons.uso.ler', 'atendimento.canais.ler'],
    opcionais: [
      { escopo: 'custos.ler', campo: 'custo', padrao: true, financeiro: true },
      { escopo: 'cupons.criar', campo: 'cupom', padrao: false, financeiro: false },
    ],
    envSegredo: 'INTEGRACAO_LIAME_CLIENT_SECRET',
    envRedirect: 'INTEGRACAO_LIAME_REDIRECT_URIS',
    redirectPadrao: ['https://api.agencialiame.com/v1/oauth/callback'],
  },
  // Farol (decisões do dono, 10/10/2026): a loja autoriza as três leituras de uma vez — não há o
  // que ligar ou desligar, porque nenhuma delas leva preço, custo ou cliente.
  farol: {
    descricao: 'Auditoria da operação por câmera · lê o cardápio, as fichas e a fila da cozinha',
    site: 'app.monitorfarol.com.br',
    sempre: ['catalogo.ler', 'fichas.ler', 'producao.ler'],
    opcionais: [],
    envSegredo: 'INTEGRACAO_FAROL_CLIENT_SECRET',
    envRedirect: 'INTEGRACAO_FAROL_REDIRECT_URIS',
    // O endereço do CONSOLE do Farol (que repassa ao servidor dele), e não o do servidor: a sessão
    // de quem pediu a conexão só existe no console, e é ela que prende a volta a quem começou.
    redirectPadrao: ['https://app.monitorfarol.com.br/api/regem/retorno'],
  },
};

/**
 * AVISOS (webhooks, mig 304): para ONDE cada cliente pode pedir que o Regem mande o aviso de
 * "algo mudou". O endereço que a integração registra (`PUT /integracao/webhook`) tem de ficar
 * DENTRO de um destes: mesma origem e o caminho começando por ele, com um trecho só depois (o id
 * da conexão no cliente). Quem define a lista é a distribuição (o padrão é o endereço de produção
 * do cliente; a variável troca a lista inteira — teste, dev). Cliente sem entrada aqui não
 * registra aviso: o Regem nunca faz chamada para endereço escolhido por quem tem só o token.
 */
export const WEBHOOK_INTEGRACAO: Record<string, { envUrls: string; padrao: readonly string[] }> = {
  liame: {
    envUrls: 'INTEGRACAO_LIAME_WEBHOOK_URLS',
    padrao: ['https://api.agencialiame.com/v1/inbox/regem/'],
  },
  // Farol (mig 316): o cardápio e as fichas avisam quando mudam. O que vem depois da base é o id da
  // conexão no Farol (um trecho só). A variável é só para teste e desenvolvimento.
  farol: {
    envUrls: 'INTEGRACAO_FAROL_WEBHOOK_URLS',
    padrao: ['https://api.monitorfarol.com.br/v1/regem/avisos/'],
  },
  // GoGeM (fase 2 da credencial própria, `docs/integracao-gogem/AVISOS-ASSINADOS.md`): o cancelamento
  // de venda do totem e o "Publicar no GoGeM" saem assinados para cá — nenhum aviso de frescor, que os
  // escopos dele não liberam. O trecho depois da base é o id da integração no GoGeM.
  gogem: {
    envUrls: 'INTEGRACAO_GOGEM_WEBHOOK_URLS',
    padrao: ['https://api.gogem.com.br/api/v1/sync/regem/avisos/'],
  },
  // RegeMBoard (mig 429, F6): o cardápio e a disponibilidade avisam quando mudam — o esgotado chega à TV sem Publicar.
  // O trecho depois da base é o id da conexão no RegeMBoard. A variável é só para teste e desenvolvimento.
  regemboard: {
    envUrls: 'INTEGRACAO_REGEMBOARD_WEBHOOK_URLS',
    padrao: ['https://api.regemboard.com/v1/regem/avisos/'],
  },
};

/** O que cada aplicativo é, para a tela "Aplicativos conectados" (o do Liame vem de cima). */
export const DESCRICAO_CLIENTE: Record<string, string> = {
  liame: AUTORIZACAO_LOJA.liame.descricao,
  regemcast: 'Campanhas de WhatsApp · lê os clientes e as vendas da empresa',
  farol: AUTORIZACAO_LOJA.farol.descricao,
  orzuni: 'Cardápio do iFood · lê o cardápio e o preço do iFood para montar o cardápio no iFood',
};

export function ehEscopoIntegracao(v: unknown): v is EscopoIntegracao {
  return typeof v === 'string' && (ESCOPOS_INTEGRACAO as readonly string[]).includes(v);
}

/**
 * Lista de escopos vinda de fora (console): ao menos um, todos conhecidos, sem repetição.
 * Desconhecido → 400 listando o que não existe (nunca vira "um escopo padrão").
 */
export function validarEscopos(v: unknown): EscopoIntegracao[] {
  if (!Array.isArray(v) || !v.length) {
    throw new BadRequestException('Escolha ao menos um escopo para o token.');
  }
  const invalidos = v.filter((e) => !ehEscopoIntegracao(e)).map((e) => String(e));
  if (invalidos.length) {
    throw new BadRequestException(`Escopo desconhecido: ${invalidos.join(', ')}.`);
  }
  // Na ordem do contrato, sem repetição.
  return ESCOPOS_INTEGRACAO.filter((e) => v.includes(e));
}
