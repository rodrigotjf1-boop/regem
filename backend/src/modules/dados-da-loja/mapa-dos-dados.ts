// O MAPA DOS DADOS DE PESSOA (CD1 de "Dados pessoais e câmeras da loja"): toda tabela com nome, telefone, e-mail, CPF, endereço ou texto
// escrito por uma pessoa, uma linha cada, com o que acontece quando ela pede para apagar e o porquê.
//
//  • 'sai'       a linha é apagada;
//  • 'sem_nome'  a linha fica (a venda, o cartão da cozinha, o caso, a contagem) e perde o que é da pessoa (`limpar`);
//  • 'fica'      a lei manda guardar, ou é o que prova que a loja cumpriu.
//
// UM LUGAR SÓ, e ele DIRIGE a limpeza: `apagar-pelo-mapa.ts` executa as linhas do cliente e do candidato na ORDEM escrita aqui, e a lista
// "O que a loja tem desta pessoa" conta pelas mesmas linhas (V74: a tela e o servidor nunca contam por réguas diferentes).
//
// A ordem importa em três pontos: o PEDIDO primeiro (o que está em andamento segura tudo, e então nada muda), o saldo DEPOIS do extrato
// dele (o gatilho do extrato refaz o saldo) e o cadastro por ÚLTIMO (o pedido que chegou no mesmo instante o segura pela chave estrangeira).
//
// Tabela nova com coluna de pessoa, ou ligada a um pedido, a uma venda, a um caso ou a uma pessoa e com texto: a varredura
// (`mapa-dos-dados.spec.ts`) reprova até ela entrar aqui ou em `SEM_PESSOA`. Coluna de texto nova numa tabela que fica 'sem_nome': idem, até
// entrar em `limpar`, em `guarda` (com o motivo) ou em `SO_CODIGO`.

import { CANCELADO_PELO_CLIENTE } from '../../common/cancelamento-pelo-cliente';
import { FUSO_OPERACAO } from '../../common/data';

/** De quem é o dado. `equipe`: quem trabalha ou trabalhou na loja. `outros`: o dono, o fornecedor, o contador, a DMS. */
export type DeQuem = 'cliente' | 'candidato' | 'equipe' | 'outros';
export type Destino = 'sai' | 'sem_nome' | 'fica';

/**
 * Como se acha a linha da pessoa: o meio e a COLUNA (ou o campo de um jsonb, `dados->>'pedidoId'`). Vários meios somam (um "ou").
 *  • cadastro   o id de um dos cadastros dela na empresa;
 *  • telefone   o telefone escrito de qualquer jeito (com ou sem +55, com ou sem o 9);
 *  • chave      a chave do telefone já calculada (`chaveTelefone`);
 *  • pedido, comanda, cozinha (o cartão), candidato   o id do que é dela (quem é dela: `a-pessoa.ts`);
 *  • conversa   a conversa do atendente: "empresa:telefone", com ou sem o sufixo do assunto.
 */
export type Meio = 'cadastro' | 'telefone' | 'chave' | 'pedido' | 'comanda' | 'cozinha' | 'candidato' | 'conversa';

/** A linha da lista "O que a loja tem" em que a tabela entra. */
export type Parte = 'cadastro' | 'conversas' | 'pedidos' | 'cashback' | 'pontos' | 'avaliacoes' | 'casos' | 'retirada' | 'notas' | 'promocao' | 'vaga' | 'decisao';

export interface LinhaDoMapa {
  tabela: string;
  de: DeQuem;
  destino: Destino;
  porque: string;
  parte?: Parte;
  achar?: Readonly<Partial<Record<Meio, string>>>;
  /** Só 'sem_nome': a coluna e o valor que fica no lugar (expressão fixa, escrita aqui; nada vem de fora). */
  limpar?: Readonly<Record<string, string>>;
  /** Só 'sem_nome': a coluna de pessoa que CONTINUA, com o motivo. */
  guarda?: Readonly<Record<string, string>>;
}

type Achar = LinhaDoMapa['achar'];

const sai = (de: DeQuem, parte: Parte, tabela: string, achar: Achar, porque: string): LinhaDoMapa => ({ tabela, de, destino: 'sai', parte, achar, porque });

const semNome = (parte: Parte, tabela: string, achar: Achar, limpar: Record<string, string>, porque: string, guarda?: Record<string, string>): LinhaDoMapa => ({
  tabela, de: 'cliente', destino: 'sem_nome', parte, achar, limpar, porque, ...(guarda ? { guarda } : {}),
});

const fica = (de: DeQuem, porque: string, ...tabelas: string[]): LinhaDoMapa[] => tabelas.map((tabela) => ({ tabela, de, destino: 'fica', porque }));

/**
 * O que ocupa a coluna obrigatória de telefone. SEM NENHUM DÍGITO: quem lê a coluna fica só com os dígitos dela, e os do id da linha
 * virariam o número de um estranho. O id em letras não se repete, para o índice único da tabela.
 */
const SEM_TELEFONE = `'apagado ' || translate(id::text, '0123456789-', 'ghijklmnop')`;

/** Os itens do pedido sem o que a pessoa escreveu em cada um; o produto, a quantidade e o preço continuam. */
const ITENS_SEM_RECADO = `case when jsonb_typeof(itens) = 'array' then coalesce((
  select jsonb_agg(case when jsonb_typeof(i.item) = 'object' then i.item - 'observacao' - 'observacoes' - 'obs' else i.item end order by i.ordem)
    from jsonb_array_elements(itens) with ordinality as i(item, ordem)), '[]'::jsonb) else itens end`;

/** O motivo do cancelamento sem o que a pessoa escreveu. O começo da frase fica igual: é por ele que as contas sabem quem cancelou. */
const CANCELADO_SEM_A_FALA = `case when motivo_cancelamento like '${CANCELADO_PELO_CLIENTE}%' then '${CANCELADO_PELO_CLIENTE}' else motivo_cancelamento end`;

/** O pedido ainda aberto da pessoa se fecha quando os dados saem. O de gravação continua, sem o nome: ele é de quem investiga, não dela. */
const FECHA = "feito_em is null and quer <> 'gravacao'";

const CLIENTE: LinhaDoMapa[] = [
  // ── O PEDIDO e o que anda com ele: a venda fica, a pessoa sai ─────────────────────────────────────────────────────────────────────
  semNome('pedidos', 'pedido_externo', { pedido: 'id' }, {
    cliente_id: 'null', cliente_nome: 'null', cliente_telefone: 'null', cliente_telefone2: 'null', endereco: 'null', endereco_rua: 'null',
    endereco_numero: 'null', endereco_referencia: 'null', endereco_bairro: 'null', endereco_cidade: 'null', endereco_municipio_ibge: 'null',
    endereco_uf: 'null', endereco_cep: 'null', cnpj: 'null', observacao: 'null', raw: 'null', itens: ITENS_SEM_RECADO,
    motivo_cancelamento: CANCELADO_SEM_A_FALA, updated_at: 'now()',
  }, 'A venda fica, sem o nome, o telefone, o endereço e o recado.', {
    documento_cliente: 'o CPF que a pessoa pediu na nota',
    profissional: 'quem atende, escolhido no pedido de serviço',
    taxas_extras_detalhe: 'as taxas que a plataforma cobrou',
    entregador_nome: 'quem entregou, não quem pediu',
    entregador_telefone: 'quem entregou, não quem pediu',
  }),
  semNome('pedidos', 'comanda', { comanda: 'id' }, {
    cliente: 'null', obs: 'null', identificador: 'null', motivo_cancelamento: CANCELADO_SEM_A_FALA, updated_at: 'now()',
  }, 'A venda do pedido no caixa.', {
    cpf: 'o CPF que a pessoa pediu na nota',
    // Como em `motivo_cancelamento`: o que a equipe escreveu fica. Aqui o cliente nunca escreve: quem pede é alguém da equipe, no caixa.
    cancelamento_pedido_motivo: 'o motivo que a equipe escreveu ao pedir o cancelamento da venda',
  }),
  semNome('pedidos', 'comanda_item', { comanda: 'comanda_id' }, { observacao: 'null', updated_at: 'now()' }, 'O item vendido, sem o recado.'),
  semNome('pedidos', 'producao_pedido', { comanda: 'comanda_id' }, { obs: 'null', updated_at: 'now()' }, 'O cartão da cozinha, sem o recado.'),
  semNome('pedidos', 'producao_pedido_item', { cozinha: 'pedido_id' }, { observacao: 'null', updated_at: 'now()' },
    'O item no cartão da cozinha, sem o recado.', { complementos_texto: 'as escolhas do cardápio' }),
  semNome('pedidos', 'pedido_alteracao', { pedido: 'pedido_id', comanda: 'comanda_id' }, {
    pedido_do_cliente: 'null', pedido: 'null', mudanca: `'{}'::jsonb`, antes: 'null', depois: 'null', motivo: 'null', updated_at: 'now()',
  }, 'Que o pedido mudou, sem o que foi pedido.'),
  semNome('pedidos', 'pedido_trava', { pedido: 'pedido_id' }, { quer: `''`, motivo: 'null', updated_at: 'now()' }, 'Que a cozinha segurou o pedido, sem o que foi pedido.'),
  semNome('pedidos', 'pedido_adicional_pix', { pedido: 'pedido_id', telefone: 'telefone' }, {
    telefone: SEM_TELEFONE, descricao: `'Pix do pedido'`, mudanca: `'{}'::jsonb`, erro: 'null',
  }, 'O pagamento fica no caixa.'),
  semNome('pedidos', 'pedido_devolucao_pix', { pedido: 'pedido_id', telefone: 'telefone' }, { telefone: 'null', descricao: `'Devolução no Pix'`, erro: 'null' },
    'A devolução fica no caixa.'),
  semNome('pedidos', 'pedido_estorno', { pedido: 'pedido_id' }, { erro: 'null' }, 'O Pix devolvido no cancelamento.'),
  // O texto do erro de uma gravação pode trazer os valores dela: o telefone, no estorno do benefício.
  semNome('pedidos', 'beneficio_estorno_pendente', { pedido: 'pedido_id' }, { ultimo_erro: 'null' }, 'O benefício que ainda falta devolver.'),
  semNome('pedidos', 'estoque_baixa_pendente', { pedido: 'pedido_id', comanda: 'comanda_id' }, { ultimo_erro: 'null' }, 'A baixa do estoque que ainda falta.'),
  semNome('pedidos', 'entrega_fora_corrida_pedido', { pedido: 'pedido_id' }, { rastreio_url: 'null' }, 'Que um entregador de fora levou o pedido, sem a página dele no mapa.'),
  semNome('pedidos', 'entregador_chegada', { pedido: 'pedido_id' }, { lat: 'null', lng: 'null' }, 'Que o entregador chegou, sem o lugar.'),
  semNome('pedidos', 'pedido_chegada', { pedido: 'id' }, { obs: 'null', onde: 'null', updated_at: 'now()' }, 'A hora em que a pessoa chegou para retirar.'),
  semNome('pedidos', 'retirada_espera', { pedido: 'id' }, { respondeu: 'null', respondeu_em: 'null', updated_at: 'now()' }, 'O aviso do pedido pronto, sem a resposta da pessoa.'),
  semNome('pedidos', 'entregador_aviso', { pedido: 'pedido_id' }, { texto: 'null' }, 'O recado que foi ao entregador.', { resposta: 'o que o entregador marcou' }),
  semNome('pedidos', 'pedido_origem', { pedido: 'pedido_id' }, { gclid: 'null', gbraid: 'null', wbraid: 'null', fbclid: 'null', ids_expurgados_em: 'coalesce(ids_expurgados_em, now())' },
    'De qual anúncio veio, sem o código do clique.'),
  semNome('pedidos', 'encomenda_recorrencia', { cadastro: 'cliente_id' }, { cliente_id: 'null', endereco: 'null', itens: ITENS_SEM_RECADO, status: `'cancelada'`, updated_at: 'now()' },
    'A encomenda que se repete para de nascer.'),
  semNome('avaliacoes', 'pedido_avaliacao', { pedido: 'pedido_id' }, { comentario: 'null' }, 'A nota fica na média, sem o comentário.'),
  semNome('avaliacoes', 'avaliacao_externa', { pedido: 'pedido_id' }, { texto: 'null', texto_tirado: 'true', proposta: 'null' },
    'A nota do iFood fica, sem o que a pessoa escreveu.', {
      resposta: 'o que a loja publicou no lugar, sem o nome de ninguém',
      envio_texto: 'a resposta que a loja mandou, sem o nome de ninguém',
    }),
  // O número da mensagem do WhatsApp leva o telefone dentro dele, e o erro do envio pode levar também.
  semNome('avaliacoes', 'avaliacao_desculpa', { pedido: 'pedido_id', cadastro: 'cliente_id', chave: 'chave_telefone' }, {
    cliente_id: 'null', chave_telefone: 'null', texto: 'null', wamid: 'null', falha: 'null',
  }, 'Que a loja pediu desculpa e o que deu junto, sem a mensagem e sem dizer a quem.', { brinde_nome: 'o nome do prêmio ou do produto do cardápio' }),
  semNome('avaliacoes', 'avaliacao_pedida', { pedido: 'pedido_id', chave: 'chave_telefone' }, {
    chave_telefone: SEM_TELEFONE, motivo: `case when resultado <> 'falhou' then motivo end`,
  }, 'Quantas vezes a loja pediu uma nota.'),
  semNome('pedidos', 'aplicativo_contestacao', { pedido: 'pedido_id' }, { resposta_motivo: 'null' }, 'O cancelamento que a loja contestou no aplicativo, sem o que ele respondeu.', {
    protocolo: 'o número que o aplicativo deu à contestação da loja',
    resposta: 'só se o aplicativo aceitou ou não aceitou',
  }),
  semNome('casos', 'atendimento_chamado', { pedido: 'pedido_id', telefone: 'telefone' }, {
    cliente: 'null', telefone: 'null', mensagem: 'null', sinais: 'null', nivel_ia_motivo: 'null',
    nivel_manual: `case when jsonb_typeof(nivel_manual) = 'object' then nivel_manual - 'motivo' end`,
    // O caso ABERTO que a equipe responderia à pessoa se encerra (não há mais a quem responder). O que tem prazo da plataforma continua, com
    // o que a loja precisa para responder a ela (o valor, o motivo e os itens).
    detalhe: `case when status = 'aberto' and prazo_em is not null then detalhe end`,
    status: `case when status = 'aberto' and prazo_em is null then 'resolvido' else status end`,
    decisao: `case when status = 'aberto' and prazo_em is null then 'dados_apagados' else decisao end`,
    resolvido_em: `case when status = 'aberto' and prazo_em is null then now() else resolvido_em end`,
    aguardando_desde: 'null',
    atualizado_em: 'now()',
  }, 'Que houve um caso e como acabou, sem a conversa.'),
  semNome('pontos', 'cupom_uso', { cadastro: 'cliente_id', telefone: 'telefone', pedido: 'pedido_id' }, { cliente_id: 'null', telefone: 'null' }, 'Quantas vezes o cupom foi usado.'),
  // Quem ainda estava na fila sai dela: a mensagem não vai mais. Na falha, o motivo é o texto do provedor, que pode trazer o número.
  semNome('conversas', 'campanha_envio', { cadastro: 'cliente_id', telefone: 'telefone' }, {
    cliente_id: 'null', telefone: SEM_TELEFONE, erro: `case when status <> 'falha' then erro end`,
    status: `case when status = 'pendente' then 'excluido' else status end`,
  }, 'Quantas mensagens a campanha mandou.'),
  semNome('conversas', 'relacionamento_envio', { cadastro: 'cliente_id', chave: 'chave_telefone' }, {
    cliente_id: 'null', telefone: SEM_TELEFONE, chave_telefone: SEM_TELEFONE, motivo: `case when status <> 'falha' then motivo end`,
    status: `case when status = 'pendente' then 'fora' else status end`,
  }, 'Quantas mensagens automáticas saíram.', { referencia: 'o que evita mandar a mesma mensagem duas vezes' }),
  semNome('conversas', 'campanha_gasto', { chave: 'chave_telefone' }, { chave_telefone: 'null' }, 'Quanto as mensagens custaram no mês, sem dizer a quem foram.'),

  // ── A CONVERSA ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
  sai('cliente', 'conversas', 'whatsapp_mensagem', { telefone: 'telefone' }, 'As mensagens com a loja.'),
  sai('cliente', 'conversas', 'whatsapp_do_robo', { telefone: 'telefone' }, 'Quais mensagens o atendente respondeu.'),
  sai('cliente', 'conversas', 'atendente_turno', { conversa: 'conversa' }, 'O que a pessoa perguntou ao atendente e a resposta.'),
  sai('cliente', 'conversas', 'atendente_resposta', { conversa: 'conversa' }, 'A mensagem na fila do atendente.'),
  sai('cliente', 'conversas', 'robo_carrinho', { chave: 'telefone_chave', pedido: 'pedido_id' }, 'O pedido montado na conversa.'),
  sai('cliente', 'conversas', 'robo_pausa', { chave: 'telefone_chave' }, 'A pausa do atendente naquela conversa.'),
  sai('cliente', 'conversas', 'robo_foto_lida', { chave: 'telefone_chave' }, 'O que a foto mandada mostrava.'),
  sai('cliente', 'conversas', 'pausa_aviso_cliente', { telefone: 'chave' }, 'Quem escreveu com os pedidos pausados.'),
  sai('cliente', 'conversas', 'chat_plataforma_msg', { pedido: 'pedido_id' }, 'O chat do pedido no iFood ou na 99.'),
  sai('cliente', 'conversas', 'entrega_recado', { pedido: 'pedido_id' }, 'O recado para quem entrega.'),

  // ── O PAPEL: a via leva o nome e o endereço no texto ─────────────────────────────────────────────────────────────────────────────
  sai('cliente', 'pedidos', 'impressao_job', { pedido: 'pedido_id', comanda: 'comanda_id' }, 'O texto da via impressa.'),
  sai('cliente', 'pedidos', 'edge_comando', { pedido: `dados->>'pedidoId'`, comanda: `dados->>'comandaId'` }, 'O texto da via mandada ao servidor da loja.'),

  // ── O BENEFÍCIO: o extrato antes do saldo ────────────────────────────────────────────────────────────────────────────────────────
  sai('cliente', 'cashback', 'cashback_movimento', { cadastro: 'cliente_id', telefone: 'telefone' }, 'O extrato do cashback.'),
  sai('cliente', 'cashback', 'cashback_vale', { cadastro: 'cliente_id', telefone: 'telefone' }, 'O vale por produto.'),
  sai('cliente', 'cashback', 'cashback_saldo', { cadastro: 'cliente_id', telefone: 'telefone' }, 'O saldo do cashback.'),
  sai('cliente', 'pontos', 'fidelidade_ponto', { cadastro: 'cliente_id', telefone: 'telefone' }, 'Os pontos ganhos.'),
  sai('cliente', 'pontos', 'fidelidade_ajuste', { cadastro: 'cliente_id', telefone: 'telefone' }, 'O ponto corrigido à mão.'),
  sai('cliente', 'pontos', 'fidelidade_resgate', { cadastro: 'cliente_id', telefone: 'telefone' }, 'Os prêmios.'),
  sai('cliente', 'pontos', 'fidelidade_cliente', { cadastro: 'cliente_id', telefone: 'telefone' }, 'O saldo de pontos.'),
  sai('cliente', 'pontos', 'clube_direito', { cadastro: 'cliente_id', chave: 'chave_telefone' }, 'Os prêmios do Clube.'),
  // O cupom que só ela usava perde a regra E sai do ar (`apagar-pelo-mapa.ts`): sem a regra, ele valeria para qualquer um.
  sai('cliente', 'pontos', 'cupom_regra', { cadastro: 'cliente_id', chave: 'chave_telefone' }, 'Para quem o cupom vale.'),

  // ── A RETIRADA QUE NINGUÉM BUSCOU ─────────────────────────────────────────────────────────────────────────────────────────────────
  sai('cliente', 'retirada', 'retirada_nao_buscada', { pedido: 'id', cadastro: 'cliente_id', chave: 'telefone_chave' }, 'Os pedidos prontos que a pessoa não foi buscar.'),
  sai('cliente', 'retirada', 'retirada_cliente', { chave: 'telefone_chave' }, 'Se a pessoa pode retirar na loja, e o motivo que a loja escreveu.'),

  // ── O PEDIDO DE DADOS: a prova fica, sem o nome ──────────────────────────────────────────────────────────────────────────────────
  sai('cliente', 'cadastro', 'dados_arquivo', { cadastro: 'cliente_id', candidato: 'candidato_id' }, 'A cópia dos dados que ainda valia.'),
  semNome('cadastro', 'dados_pedido', { cadastro: 'cliente_id', candidato: 'candidato_id' }, {
    nome: 'null', cliente_id: 'null', candidato_id: 'null',
    desfecho: `case when ${FECHA} then 'dados_apagados' else desfecho end`,
    feito_dia: `case when ${FECHA} then (now() at time zone '${FUSO_OPERACAO}')::date else feito_dia end`,
    feito_em: `case when ${FECHA} then now() else feito_em end`,
    versao: 'versao + 1', atualizado_em: 'now()',
  }, 'O pedido da pessoa e a prova de que ele foi atendido.', {
    quer: 'o que foi pedido: ver, corrigir, apagar ou uma gravação',
    gravado_onde: 'o lugar da loja que a câmera filma',
    entrega_papel: 'o número do pedido da polícia ou da Justiça',
    entrega_recebeu: 'quem recebeu a gravação, da polícia ou da Justiça',
  }),

  // ── O CADASTRO, por último ───────────────────────────────────────────────────────────────────────────────────────────────────────
  sai('cliente', 'cadastro', 'pedido_notificacao', { cadastro: 'cliente_id', pedido: 'pedido_externo_id' }, 'Os avisos do pedido no cardápio.'),
  sai('cliente', 'cadastro', 'cliente_otp', { telefone: 'telefone' }, 'Os códigos de entrada no cardápio.'),
  sai('cliente', 'cadastro', 'marketing_consentimento', { cadastro: 'cliente_id', telefone: 'telefone' }, 'O sim e o não às promoções.'),
  sai('cliente', 'cadastro', 'cardapio_interacao', { cadastro: 'cliente_id' }, 'O que a pessoa viu e procurou no cardápio.'),
  sai('cliente', 'cadastro', 'cliente_lembrete_viu', { cadastro: 'cliente_id' }, 'Os lembretes que já apareceram.'),
  sai('cliente', 'cadastro', 'cliente_link', { cadastro: 'cliente_id' }, 'O link curto do cardápio.'),
  sai('cliente', 'cadastro', 'cliente_escolha', { cadastro: 'cliente_id' }, 'As escolhas de privacidade.'),
  sai('cliente', 'cadastro', 'cliente_aviso_perfil', { cadastro: 'cliente_id' }, 'A resposta ao aviso do perfil.'),
  sai('cliente', 'cadastro', 'cliente_declarado', { cadastro: 'cliente_id' }, 'O que a pessoa contou no cardápio.'),
  sai('cliente', 'cadastro', 'cliente_evento_sensibilidade', { cadastro: 'cliente_id' }, 'Quando costuma pedir.'),
  sai('cliente', 'cadastro', 'cliente_perfil', { cadastro: 'cliente_id' }, 'O perfil calculado dos pedidos.'),
  sai('cliente', 'cadastro', 'cliente_aniversario', { cadastro: 'cliente_id' }, 'O dia e o mês do aniversário.'),
  sai('cliente', 'cadastro', 'cliente_endereco', { cadastro: 'cliente_id' }, 'Os endereços de entrega.'),
  sai('cliente', 'cadastro', 'cliente', { cadastro: 'id' }, 'O nome, o telefone e o CPF.'),

  // ── O QUE FICA ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
  { tabela: 'nota_fiscal', de: 'cliente', destino: 'fica', parte: 'notas', achar: { comanda: 'comanda_id' }, porque: 'A lei manda guardar por 5 anos.' },
  ...fica('cliente', 'O que a SEFAZ registrou de cada nota: a lei manda guardar por 5 anos.', 'fiscal_evento'),
  { tabela: 'marketing_optout', de: 'cliente', destino: 'fica', parte: 'promocao', achar: { cadastro: 'cliente_id', telefone: 'telefone' }, porque: 'É o que garante que a pessoa não recebe mais promoção.' },
  ...fica('cliente', 'A conversa é pelo perfil da pessoa na rede social: sem telefone, não se liga ao cadastro.',
    'instagram_contato', 'instagram_mensagem', 'instagram_comentario', 'instagram_marcacao', 'messenger_contato', 'messenger_mensagem'),
  ...fica('cliente', 'Só o resumo que não volta a ser o dado, e o sinal de que o cadastro foi apagado, para os programas ligados à loja.', 'integracao_versao'),
  ...fica('cliente', 'A fila do servidor da loja: cada linha some quando sobe.', 'sync_fila'),
];

const CANDIDATO: LinhaDoMapa[] = [
  sai('candidato', 'vaga', 'mister_aviso', { candidato: `dados->>'candidatoId'` }, 'O aviso com o nome de quem quer a vaga.'),
  sai('candidato', 'vaga', 'pre_entrevista', { candidato: 'candidato_id', telefone: 'telefone' }, 'Em que ponto da entrevista a conversa está.'),
  sai('candidato', 'vaga', 'vaga_aviso', { candidato: 'candidato_id', telefone: 'telefone' }, 'Os avisos de vaga mandados.'),
  sai('candidato', 'vaga', 'entrevista_convite', { candidato: 'candidato_id' }, 'O convite para a entrevista.'),
  sai('candidato', 'vaga', 'candidato_evento', { candidato: 'candidato_id' }, 'O que aconteceu com a ficha.'),
  sai('candidato', 'vaga', 'candidato_experiencia', { candidato: 'candidato_id' }, 'Onde a pessoa trabalhou.'),
  sai('candidato', 'vaga', 'candidato_curso', { candidato: 'candidato_id' }, 'O que a pessoa estudou.'),
  sai('candidato', 'vaga', 'candidato', { candidato: 'id' }, 'A ficha: nome, telefone e respostas.'),
  { tabela: 'candidato_decisao', de: 'candidato', destino: 'fica', parte: 'decisao', achar: { candidato: 'candidato_id', telefone: 'telefone' }, porque: 'A decisão da vaga fica por 2 anos: é a prova de que ela foi justa.' },
];

/** O trabalho na loja: nada disto sai a pedido. */
const TRABALHO = 'Contrato, ponto e recibo: a lei manda guardar por 5 anos, e por mais 2 depois da saída.';
const USO = 'Quem da equipe fez ou respondeu, dentro da própria loja.';
const MISTER = 'A conversa de quem comanda a loja com o Mister, que sai sozinha com o tempo.';

const EQUIPE: LinhaDoMapa[] = [
  ...fica('equipe', TRABALHO,
    'colaborador', 'colaborador_dados_pessoais', 'colaborador_funcao', 'colaborador_unidade', 'admissao', 'admissao_documento', 'admissao_evento',
    'contrato_envelope', 'esocial_envio', 'convocacao', 'convocacao_evento', 'turno_oferecido_aviso', 'trabalhador_link', 'conta_do_dia', 'conta_do_dia_evento',
    'conta_do_dia_lancamento', 'vale_transporte_do_turno', 'ponto_marcacao', 'ponto_marcacao_recusada', 'ponto_ajuste', 'secullum_pessoa', 'secullum_marcacao',
    'secullum_calculo', 'secullum_cartao', 'ponto_fechamento', 'ponto_afastamento', 'colaborador_regra_trabalho', 'escala_alocacao', 'escala_regra', 'escala_regra_loja', 'escala_montagem', 'ausencia',
    'dia_especial', 'prazo_pessoa_dados', 'prazo_pessoa_evento', 'prazo_pessoa_comprovante', 'prazo_pessoa_ferias',
    'gorjeta_fechamento', 'gorjeta_parte', 'gorjeta_evento'),
  ...fica('equipe', 'O dia do exame, o treino e o equipamento de proteção entregue: é como a loja prova que cumpriu a norma. Sai sozinho, anos depois da saída.',
    'sst_exame', 'sst_mudanca', 'sst_treino', 'sst_entrega', 'sst_papel', 'sst_marcacao', 'sst_curso'),
  ...fica('equipe', 'O curso e o procedimento mandados à pessoa, e o dia em que ela não mexeu com a comida (só o dia, sem o motivo): a Vigilância pede para ver. Sai sozinho, anos depois da saída.',
    'alimentos_mandado', 'alimentos_fora_da_comida'),
  ...fica('equipe', 'O dia da capacitação de cada pessoa para ajudar a mulher em risco: é como a loja prova que cumpriu a lei do estado. Sai sozinho, anos depois da saída.', 'salao_curso'),
  ...fica('equipe', 'Quem recebeu cada aula de 2 minutos e quando fez. Quem errou a pergunta não é guardado. Sai sozinho, anos depois da saída.', 'treino_quem'),
  ...fica('equipe', 'O recado que a loja mandou a um colega: a lista da noite, a pergunta sobre uma cobrança ou o curso que vai vencer. Sai sozinho, depois de um ano.', 'salao_recado'),
  ...fica('equipe', 'Quem contou as pessoas na porta em cada noite de show.', 'salao_noite'),
  ...fica('equipe', 'O acidente de trabalho, com o dia, o lugar e a parte do corpo, nunca o que o médico escreveu: é com isto que a lei manda comunicar. Sai sozinho, anos depois da saída.',
    'sst_acidente'),
  ...fica('equipe', 'O programa de riscos, quem ficou com cada ação, a pessoa da prevenção e quem entrou na câmara fria: é como a loja prova que cumpriu a norma.',
    'sst_programa', 'sst_acao', 'sst_nomeacao', 'sst_foto', 'sst_camara', 'sst_mural', 'sst_texto'),
  ...fica('equipe', 'O pagamento das entregas e os papéis do veículo de quem entrega.',
    'entregador_cadastro', 'entregador_documento', 'entregador_nfse', 'entregador_substituto', 'entregador_fechamento', 'entregador_perfil_pagamento', 'entregador_km',
    'entregador_saida', 'entregador_oferta', 'entregador_fila', 'entregador_preferencia', 'entregador_dispositivo', 'entregador_posicao', 'entregador_localizacao'),
  ...fica('equipe', 'Cada corrida de um entregador de fora, com quem chamou e quem cancelou: é o que prova o que foi gasto. Do entregador do parceiro, só o primeiro nome e o veículo.',
    'entrega_fora_corrida'),
  ...fica('equipe', USO,
    'entrega_fora_ajuste', 'entrega_fora_servico', 'entrega_fora_recado', 'entrega_fora_pin',
    'ciencia', 'comunicado_leitura', 'clima_participacao', 'clima_resposta', 'equipe_membro', 'atendimento_presenca', 'bot_atendimento', 'desperdicio', 'ocorrencia',
    'vistoria', 'ordem_producao', 'tarefa_instancia', 'marketing_pedido_plano', 'conta_pagar_pin', 'fiscal_conferencia_pin', 'conciliacao_pin', 'compra_pin', 'dados_pin', 'fiscalizacao_pin', 'governo_pin', 'governo_tarefa', 'prazo_pessoa_pin', 'pacote_pin', 'lucro_pin', 'alimentos_pin', 'sst_pin', 'avaliacao_pin', 'avaliacao_google_pedido', 'aplicativo_pin', 'bebida_internet', 'campanha_pin', 'contrato_loja_pin',
    'gestor_whatsapp', 'aviso_gestor_whatsapp',
    'graph_clique_pedido', 'orzuni_clique_pedido', 'messenger_escolha', 'integracao_autorizacao_trava', 'pedido_manutencao', 'manutencao_config', 'sessao_corte'),
  ...fica('equipe', 'A planilha da cozinha, com quem anotou e a foto do visor: a Vigilância pede para ver.', 'cozinha_medida', 'cozinha_decisao'),
  ...fica('equipe', 'O alimento doado, com quem registrou e a entidade que levou: é o que prova que saiu dentro da validade e na temperatura certa.', 'doacao_alimento'),
  ...fica('equipe', 'O que sobrou no fim do dia, o lote que se usa antes e a mudança em teste, com quem respondeu. Nenhuma conta nem aviso diz quem foi.',
    'lixo_resposta', 'lote_primeiro', 'lixo_mudanca'),
  ...fica('equipe', 'A manutenção de cada aparelho, com quem fez, quem anotou e a foto: é a prova da limpeza e do conserto.', 'manutencao_registro', 'aparelho_parada'),
  ...fica('equipe', 'Quanto cada aparelho custou, com quem anotou, quem decidiu e quem pediu o orçamento: é a conta de consertar ou trocar.',
    'manutencao_ajuste', 'aparelho_anotacao', 'manutencao_orcamento'),
  ...fica('equipe', 'O aparelho que queimou com a queda de luz: o pedido à distribuidora, o que ela respondeu e as fotos, com quem anotou. A loja tem 5 anos para pedir.',
    'queda_de_luz', 'caso_de_luz', 'caso_de_luz_passo'),
  ...fica('equipe', 'Qual foto a pessoa mandou ao Mister, para pôr a certa na ficha do aparelho: o número dela no WhatsApp, nunca a foto. Vale por 24 horas e sai sozinho.',
    'manutencao_foto_da_conversa'),
  ...fica('equipe', 'O mês mandado ao contador, com o ponto e com quem entrou, saiu ou se afastou: fica cifrado, e o arquivo com dado de pessoa se apaga quando nenhum link vale mais.',
    'pacote_parte', 'pacote_arquivo', 'pacote_mudanca'),
  ...fica('equipe', 'O insumo do estoque, com quem conferiu o rótulo: é o que prova que alguém olhou.', 'item_estoque'),
  ...fica('equipe', 'Quem vê as imagens das câmeras da loja. O vídeo fica no gravador da loja, nunca aqui.', 'dados_camera_quem'),
  ...fica('equipe', 'O balcão do caixa na hora de um cancelamento, com a cabeça de todos apagada dentro da loja: não diz quem é. O presidente pede, ou ele é guardado quando o caso nasce, se a empresa ligou isso. Fica cifrado, só o presidente abre, e sai sozinho em até 90 dias.', 'caixa_recorte'),
  ...fica('equipe', 'O registro de um vazamento, com quem usava o aparelho, quem decidiu e as provas: a regra da ANPD manda guardar por 5 anos.',
    'dados_caso', 'dados_caso_evento', 'dados_caso_envio', 'dados_anexo'),
  ...fica('equipe', 'A entrada de cada destilado, com quem abriu a caixa, a nota e as fotos: é o que diz de onde a bebida veio.', 'destilado_entrada'),
  ...fica('equipe', 'O lote do produto que a Anvisa mandou recolher, com quem conferiu e a foto da embalagem: é o que prova que alguém olhou.', 'alimentos_lote'),
  ...fica('equipe', 'A trilha de quem fez o quê: não se apaga.', 'audit_log'),
  ...fica('equipe', 'O que o gerente pediu ao presidente sobre os assistentes de IA, quem tirou o cardápio deles, e quem corrigiu o Google da loja ou deixou uma diferença como está.',
    'assistente_pedido', 'assistente_vitrine', 'assistente_google', 'assistente_google_correcao'),
  ...fica('equipe', 'A ligação do Regem com a IA do dono: de quem é, quem ligou, até quando vale e o que ela leu, que sai sozinho em 90 dias. O endereço e o acesso ficam só na impressão.',
    'ia_dono_ligacao', 'ia_dono_ajuste', 'ia_dono_consulta'),
  ...fica('equipe', 'O celular de quem usa o aplicativo do Mister, o aceite, os ajustes e a resposta que a pessoa denunciou. Ela mesma apaga, no aplicativo.',
    'app_mister_aparelho', 'app_mister_codigo', 'app_mister_denuncia', 'app_mister_empresa', 'app_mister_pessoa'),
  ...fica('equipe', MISTER,
    'mister_aprendizado', 'mister_aprovacao', 'mister_autorizacao', 'mister_autorizacao_fora', 'mister_autorizacao_oferta', 'mister_autorizacao_uso', 'mister_calado', 'mister_conversa', 'mister_decisao', 'mister_diario', 'mister_documento', 'mister_enviada',
    'mister_lista_compra', 'mister_memoria', 'mister_mensagem', 'mister_padrao', 'mister_perfil', 'mister_perfil_linha', 'mister_perfil_mudanca', 'mister_pergunta', 'mister_preferencia', 'mister_proposta', 'mister_recado', 'mister_regra',
    'mister_regra_envio', 'mister_relatorio', 'mister_sinal', 'mister_tela', 'mister_vigia', 'mister_vinculo'),
];

const OUTROS: LinhaDoMapa[] = [
  ...fica('outros', 'O dono e a empresa.', 'empresa', 'unidade', 'cardapio_config', 'fiscal_config', 'cadastro_pendente', 'secullum_ligacao', 'dados_ajuste',
    'governo_ajuste', 'governo_bc_item', 'diario_leitura'),
  ...fica('outros', 'O fornecedor e quem recebe da loja.',
    'fornecedor', 'fornecedor_recebe', 'fornecedor_recebe_historico', 'conta_pagar', 'conta_pagar_evento', 'conta_pagar_baixa', 'conta_todo_mes', 'titulo_financeiro',
    'nota_compra', 'nota_compra_evento', 'nota_compra_resposta', 'mister_de_para', 'quem_cobra',
    'compra_envio', 'compra_rascunho', 'compra_fornecedor', 'compra_diferenca', 'compra_licenca'),
  ...fica('outros', 'A empresa ou o técnico que faz cada limpeza e revisão da loja, escrito por ela.', 'manutencao_servico'),
  ...fica('outros', 'A empresa chamada para um conserto ou uma limpeza, com o preço que ela deu.', 'manutencao_orcamento_empresa'),
  ...fica('outros', 'O contador da loja.', 'contador', 'fiscal_conferencia_lote', 'conciliacao_config', 'conciliacao_fechamento', 'obrigacao_ajuste'),
  ...fica('outros', 'Quem recebe o pacote no escritório do contador, com o que a loja mandou e o que a pessoa escreveu: é a prova da entrega. O e-mail e o WhatsApp se apagam quando ela sai da lista.',
    'pacote_pessoa', 'pacote_contato', 'pacote_envio', 'pacote_pergunta', 'pacote_recado', 'pacote_volta', 'pacote_evento'),
  ...fica('outros', 'O papel que foi ao escritório do contador fora do mês, como o do acidente de trabalho: fica cifrado, e sai com o caso.', 'pacote_avulso'),
  ...fica('outros', 'O papel da loja: alvará, contrato, seguro, conta, certidão, guia de imposto.',
    'vencimento_papel', 'vencimento_mandado', 'vencimento_ficha', 'taxa_combinada', 'obrigacao_guia', 'certidao_documento', 'certidao_pendencia', 'governo_evento'),
  ...fica('outros', 'O advogado e o contador da loja, com quem olhou cada caixa do governo.', 'advogado', 'governo_caixa_olhada'),
  ...fica('outros', 'O papel do fiscal, a visita com o nome e a matrícula dele, o que ele apontou e as fotos: é com isto que a loja se defende.',
    'fiscalizacao_visita', 'fiscalizacao_caso', 'fiscalizacao_ponto', 'fiscalizacao_foto', 'fiscalizacao_evento'),
  ...fica('outros', 'A pasta que foi ao advogado ou à contadora para responder a um papel do fiscal, com o texto e quem liberou o dado de cliente que o papel pediu: é a cópia do que a loja entregou. O arquivo fica cifrado, e sai do banco quando o link vence.',
    'fiscalizacao_pasta', 'fiscalizacao_pasta_envio', 'fiscalizacao_pasta_cliente', 'fiscalizacao_pasta_evento', 'pacote_avulso_arquivo', 'pacote_recado_de_fora'),
  ...fica('outros', 'O que saiu no Diário da Justiça com o nome da empresa ou com um parecido: é público, traz gente de fora da loja e pode ser um processo dela.', 'diario_publicacao'),
  ...fica('outros', 'A clínica que faz os exames da equipe.', 'sst_clinica'),
  ...fica('outros', 'O caixa da empresa, só do dono: o saldo que ele digitou, a compra que mudou de dia, a proposta do banco e o que é cada retirada dos sócios.',
    'caixa_dias_ajuste', 'caixa_dias_saldo', 'caixa_dias_data', 'caixa_dias_proposta', 'caixa_dias_retirada'),
  ...fica('outros', 'O contrato da loja, com o dono do imóvel, a seguradora ou a operadora, o que se escreveu a ele e a pasta que foi ao advogado: é com isto que a loja prova o que combinou.',
    'contrato_loja', 'contrato_loja_reajuste', 'contrato_loja_queda', 'contrato_loja_recado', 'contrato_loja_pasta', 'contrato_loja_evento', 'contrato_loja_ajuste'),
  ...fica('outros', 'O entregador da plataforma, que não é cliente da loja.', 'pedido_logistica'),
  ...fica('outros', 'Quem trabalha na DMS.', 'usuario_distribuicao', 'distribuicao_auditoria', 'suporte_sessao', 'dependencia_vencida', 'revenda'),
];

export const MAPA: readonly LinhaDoMapa[] = [...CLIENTE, ...CANDIDATO, ...EQUIPE, ...OUTROS];

/**
 * As tabelas cuja coluna tem nome de dado de pessoa e NÃO guarda nenhum: o motivo e as tabelas. Antes de pôr uma tabela nova aqui, leia quem
 * grava nela: a via impressa, o comando à loja e a resposta guardada de um programa já pareceram "coisa" e levavam o nome de alguém.
 */
export const SEM_PESSOA: Readonly<Record<string, readonly string[]>> = {
  'o andamento do pedido ou da venda, só com código, hora e valor': [
    'entrega_fora_preco', 'entrega_fora_evento', 'pedido_envio', 'pedido_aviso_vez', 'pedido_aviso_99', 'pedido_aviso_atraso', 'pedido_prazo', 'pedido_repetido_ok', 'pedido_externo_pagamento', 'comanda_pagamento',
    'impressao_edge_feito', 'lancamento_caixa', 'dados_pedido_evento', 'dados_codigo',
  ],
  'o que a equipe fez no caso do cliente e com o prato, só com o código do passo e a hora': ['alimentos_caso_passo', 'alimentos_fora_de_venda', 'avaliacao_problema'],
  'a data e a conta tiradas de um papel da loja': ['vencimento_data', 'vencimento_consumo'],
  'o passo da agenda de impostos (data, valor e código) e o sim ou não da empresa sobre eles': ['obrigacao_evento', 'obrigacao_pergunta'],
  'a certidão da empresa e para que ela foi pedida: data, situação e código': ['certidao', 'certidao_dependencia'],
  'o extrato do banco, com o nome de quem pagou já escondido na gravação': ['banco_lancamento'],
  // Quem gravar o relatório da maquininha ou do vale em `conciliacao_informado_item` tira o nome de quem pagou, como no extrato.
  'a conta do repasse, com o número do pedido, o valor, a data e o motivo que a loja escreveu': [
    'conciliacao_informado', 'conciliacao_informado_item', 'conciliacao_casamento', 'conciliacao_ajuste', 'conciliacao_marca', 'conciliacao_fechamento_item',
  ],
  'a contagem de uma rotina, sem dizer de quem': ['cardapio_evento', 'perfil_cliente_execucao'],
  'nome de produto, insumo, categoria, escolha ou etiqueta': [
    'produto', 'produto_variacao', 'categoria_item', 'categoria_produto', 'complemento', 'complemento_grupo', 'complemento_opcao', 'comanda_item_complemento', 'opcao',
    'ficha_tecnica', 'ficha_ingrediente', 'etiqueta_template', 'mister_apelido', 'conferencia_app_ignorado', 'fiscal_conferencia_evento', 'clube_premio', 'fidelidade_plano', 'cupom',
    'cozinha_esfriamento', 'compra_insumo', 'conab_preco', 'salao_cobranca',
  ],
  'nome de setor, função, turno, lugar, aparelho, lista ou regra da loja': [
    'entregador_config', 'etiqueta', 'setor', 'funcao', 'esocial_funcao', 'turno', 'equipe', 'equipamento', 'aparelho', 'perfil_acesso', 'mesa', 'checklist', 'checklist_item', 'contagem_lista', 'compra_lista', 'janela_pico',
    'horario_especial', 'feriado', 'evento_loja', 'pulso_evento', 'tipo_ocorrencia', 'tipo_sangria', 'sangria_correcao', 'forma_pagamento', 'cardapio_area_entrega', 'cardapio_bairro', 'vaga', 'vaga_qr',
    'dados_camera', 'alimentos_pia', 'salao_placa_foto', 'salao_som', 'camera_foto_ajuste', 'caixa_recorte_ajuste', 'camera_leitura',
  ],
  // A foto da tarefa continua na tarefa, com o prazo de 30 dias dela. Aqui ficam os pontos e a impressão, e a foto com gente não sai pela rota.
  'a foto certa do prato e o que cada foto da tarefa mostrou dela': ['foto_certa', 'foto_conferida', 'foto_recado'],
  // Quem lança o motivo é avisado para não escrever nome, e a tabela não diz quem estava no caixa. Sai em 90 dias; fica a contagem do mês.
  'o turno que fugiu do comum: a hora, o valor e a explicação, sem dizer quem estava no caixa': ['caixa_caso'],
  'o que a loja disse à SEFAZ sobre a própria emissão': ['fiscal_contingencia', 'fiscal_inutilizacao'],
  // A porta recusa o nome, o telefone e o e-mail; do Google fica só o dia e o assunto, por uma lista fixa.
  'a reclamação do mês: o dia, o lugar, o assunto e o que a loja fez, sem dizer de quem': ['avaliacao_reclamacao', 'avaliacao_registro', 'avaliacao_motivo_decisao'],
  'texto que a loja escreve para todos': [
    'vaga_pagina', 'vaga_aberta', 'campanha', 'campanha_proposta', 'banner', 'bot_regra', 'comunicado', 'documento_controlado', 'pop', 'robo_config', 'relacionamento_config', 'whatsapp_template', 'contratacao_ajuste',
    'atendente_conhecimento', 'atendente_teste_msg', 'pulso_boletim', 'pausa_canal', 'vencimento_regra', 'vencimento_evento', 'acordo_coletivo', 'prazo_pessoa_convencao',
    'alimentos_procedimento', 'alimentos_assinatura', 'treino_aula',
  ],
  'recado do caixa ou do estoque sobre a mercadoria': ['caixa_sessao', 'acerto_subpdv', 'recebimento', 'recebimento_item', 'compra_item', 'alerta_estoque', 'alerta_kds', 'kds_alerta_config', 'tempo_episodio'],
  'nome de programa, conta da loja ou resposta de outro sistema sobre o cardápio': [
    'api_client', 'integracao_autorizacao', 'integracao_carga_janela', 'integracao_cupom', 'integracao_idempotencia', 'integracao_pedido', 'integracao_token_loja', 'integracao_webhook',
    'aviso_integracao', 'food99_envio', 'orzuni_envio', 'orzuni_ligacao', 'graph_ligacao', 'avaliacao_google', 'instagram_conta', 'messenger_conta', 'marketing_resumo', 'secullum_loja', 'secullum_cartao_lido',
    'pagamento_tef', 'aplicativo_leitura', 'fiscal_credencial', 'fiscal_certificado_uso', 'impressora_status', 'whatsapp_gasto_modelo', 'mister_link_publico', 'mister_numero',
    'sugestao_de_fora', 'sugestao_de_fora_recusa',
  ],
  'erro do programa e conferência da DMS': ['telemetria_evento', 'vigia_incidente', 'atendente_avaliacao', 'vigia_codigo_achado', 'vigia_codigo_sinal', 'vigia_codigo_volta'],
};

/**
 * Nas tabelas que ficam SEM O NOME, as colunas de texto que só guardam código, escolha fechada, nome de produto ou de anúncio. Com `limpar` e
 * `guarda`, dizem o que é cada coluna de texto da tabela: a coluna nova reprova até alguém ler o que se grava nela.
 */
export const SO_CODIGO: Readonly<Record<string, readonly string[]>> = {
  pedido_externo: [
    'canal', 'external_id', 'display_id', 'tipo', 'forma_pagamento', 'status', 'cupom', 'status_pagamento', 'bandeira', 'client_ref', 'gateway_payment_id', 'gateway_provider',
    'retirada_tipo', 'despacho_token', 'sinal_status', 'codigo_entrega', 'rastreio_token', 'descontos', 'pagamentos', 'taxa_entrega_dono',
  ],
  comanda: ['mesa', 'status', 'idempotency_key', 'forma', 'consumo', 'senha_prefixo'],
  comanda_item: ['descricao', 'consumo_registrado'],
  producao_pedido: ['destino_tipo', 'origem', 'mesa', 'status', 'plataforma', 'senha_plataforma', 'senha_prefixo', 'consumo', 'estacoes', 'visto_por', 'visto_evento'],
  producao_pedido_item: ['descricao', 'status'],
  pedido_alteracao: ['origem', 'situacao', 'vias'],
  pedido_trava: ['situacao'],
  pedido_adicional_pix: ['via', 'gateway_provider', 'gateway_payment_id', 'copia_cola', 'situacao', 'estorno_id'],
  pedido_devolucao_pix: ['via', 'provedor', 'situacao', 'estorno_id'],
  pedido_estorno: ['provedor', 'situacao', 'estorno_id'],
  beneficio_estorno_pendente: ['beneficio', 'status'],
  estoque_baixa_pendente: ['status'],
  pedido_chegada: ['origem'],
  retirada_espera: ['adiado_por'],
  entregador_aviso: ['origem', 'motivo'],
  pedido_origem: ['lk', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'campaign_id', 'adset_id', 'adgroup_id', 'ad_id'],
  encomenda_recorrencia: ['tipo', 'forma_pagamento', 'dias', 'hora'],
  pedido_avaliacao: ['pesou', 'origem'],
  avaliacao_externa: ['lugar', 'externo_id', 'pedido_numero', 'no_lugar', 'envio_situacao', 'envio_motivo', 'dispensada_motivo'],
  avaliacao_desculpa: ['situacao', 'compensacao', 'via'],
  avaliacao_pedida: ['resultado', 'link'],
  aplicativo_contestacao: ['motivo_dito'],
  atendimento_chamado: ['tipo', 'pedido_numero', 'prioridade', 'canal', 'externo_id'],
  campanha_envio: ['variante', 'minutos_alvo'],
  relacionamento_envio: ['tipo'],
  campanha_gasto: ['origem', 'tipo', 'cobranca'],
  dados_pedido: ['quem', 'por_onde', 'prova', 'separado_onde', 'resultado'],
};

/** Coluna com o nome de QUEM DA EQUIPE fez (criou, conferiu, liberou): prova de quem decidiu, em qualquer tabela. Não pede linha. */
export const QUEM_FEZ = /(^|_)por_nome$|^(quem|ator|autor)_nome$/;

/** Os nomes de coluna que costumam levar dado de pessoa. A varredura olha as de texto, jsonb e arquivo com um destes pedaços. */
export const COLUNA_DE_PESSOA =
  /(^|_)(nome|apelido|telefone2?|fone|celular|whatsapp|email|cpf|rg|pis|documento|endereco|rua|logradouro|bairro|cep|referencia|nascimento|aniversario|contato|destinatario|remetente|cliente|pessoa|autor|assinante|usuario|texto|mensagem|msg|comentario|observacao|obs|relato|pergunta|respostas?|respondeu|conversa|memoria|detalhe|conteudo|corpo|raw|payload|dados|foto|arquivo|anexo|midia|audio|jid|psid|igsid|ip|quer|frase|justificativa)(_|$)/;

/** O lugar e o nascimento são dado de pessoa em QUALQUER tipo de coluna: número, data ou texto. */
export const LUGAR_OU_NASCIMENTO = /(^|_)(lat|lng|lon|latitude|longitude|nascimento)(_|$)/;

/** O resumo, o tipo e o código de um arquivo não são o conteúdo dele. */
export const NAO_E_CONTEUDO = /(^|_)(hash|sha256|mime)$|^hash_/;

/** A ligação com uma pessoa, seja qual for o tipo da coluna. */
export const LIGACAO_COM_PESSOA = /^(cliente_id|candidato_id|colaborador_id)$/;

/** A ligação com o que é de uma pessoa: o pedido, a venda, o caso, a conversa, a saída. Com um texto do lado, alguém tem de ler o que se grava. */
export const LIGACAO_COM_O_QUE_E_DELA =
  /(^|_)(pedido|pedido_externo|comanda|chamado|caso|saida|conversa|cartao|producao_pedido|cliente|candidato|colaborador|pessoa|entregador|trabalhador|admissao)(_ids?|s)?$/;
export const TABELA_DE_PESSOA = /cliente|candidato|pessoa|colaborador|entregador/;

/**
 * As linhas que a limpeza executa, na ordem do mapa. A tabela que aponta os dois cadastros (o pedido de dados e a cópia dele) entra também
 * quando sai só a ficha de vaga.
 */
export const linhasDaLimpeza = (...de: ('cliente' | 'candidato')[]): readonly LinhaDoMapa[] =>
  MAPA.filter((l) => l.destino !== 'fica' && (de.includes(l.de as any) || (de.includes('candidato') && !!l.achar?.candidato)));

/** As linhas que contam numa parte da lista "O que a loja tem". */
export const linhasDaParte = (parte: Parte): readonly LinhaDoMapa[] => MAPA.filter((l) => l.parte === parte);
