import { LIMITE_INTEGRACAO_POR_MINUTO } from '../../common/integracao-limite';
import { montarManifesto, type ManifestoDms, type PermissaoNoManifesto, type RotaNoManifesto } from '../../dms/integracao-dms';
import { PERMISSAO_NA_TELA } from './autorizacao-clique.regras';
import { ESCOPOS_DO_PARCEIRO, ESCOPOS_SENSIVEIS, ROTULO_ESCOPO, type EscopoIntegracao } from './escopos';
import { corpoDoAvisoDoPedido, ESCOPO_DO_PEDIDO_DE_PLANO, type PedidoDePlanoNaPorta, TIPO_DO_AVISO_DO_PEDIDO } from './marketing-pedido-plano.regras';
import { LIMITE_PARCEIRO_EMPRESA_POR_MINUTO } from './parceiros.regras';
import { corpoDoAviso, EVENTO_DO_RECURSO, EVENTO_DO_RETRATO, type Novidade } from './webhook-integracao';

// O MANIFESTO da porta de integração (Padrão DMS §13; F4, partes A e F; pacote 0.9.0): a documentação pública da porta,
// montada das tabelas do próprio código: os escopos (a frase da tela do clique; sem ela, o rótulo do console), o limite,
// as rotas de `/integracao` com os parâmetros de consulta e os exemplos, e os avisos (o corpo sai de `corpoDoAviso`). Servido SEM credencial em
// `/.well-known/dms-manifesto` (fora do prefixo, `ROTAS_FORA_DO_PREFIXO`) e guardado em `docs/dms-manifesto.json`: o teste
// confere que o arquivo é o mesmo que o código monta, e `ATUALIZAR_MANIFESTO=1` regrava.
//
// FICA DE FORA, de propósito: a troca do token pela ligação (`/integracao/dms-id/ligacao`) e os endereços do OAuth, que
// são o ciclo da credencial (Padrão §2 e §3), e não a porta de dados; as rotas do totem (fora de `/integracao`, só do
// GoGeM até a F6); e os avisos assinados ao GoGeM (contrato próprio, em `docs/integracao-gogem/`). O `rgm_it_` também não
// entra nas credenciais: é a credencial antiga dos produtos da DMS, que sai na F5 (parte E) e na F6. Os exemplos são
// fictícios (o repositório é público).

/** O endereço público da API: o manifesto é o mesmo em todo ambiente (o arquivo do repositório confere com ele). */
export const BASE_DO_MANIFESTO = 'https://api.dmsregem.com';

/** A versão do contrato da porta (Padrão §12). */
export const VERSAO_DO_CONTRATO = '1.0.0';

/** Os escopos da porta de integração: os do totem ficam de fora (não leem a API de integração). */
export const ESCOPOS_DA_PORTA = [
  'pedidos.ler',
  'clientes.telefone.ler',
  'custos.ler',
  'clientes.anonimizacao.ler',
  'cupons.ler',
  'cupons.uso.ler',
  'cupons.criar',
  'clientes.ler',
  'vendas.99food.ler',
  'catalogo.ler',
  'fichas.ler',
  'producao.ler',
  // Orzuni (mig 374): acrescenta os campos do iFood ao `GET /integracao/catalogo` (sem rota própria).
  'catalogo.ifood.ler',
  // Liame (mig 398): os canais da Central de atendimento (`GET /integracao/atendimento/canais`).
  'atendimento.canais.ler',
  // RegeMBoard (mig 429): acrescenta a disponibilidade ao `GET /integracao/catalogo` (sem rota própria) e o aviso dela.
  'catalogo.disponibilidade.ler',
  // Liame (mig 483): o tamanho dos públicos do perfil do cliente (`GET /integracao/clientes/audiencias`).
  'clientes.audiencias.ler',
  // Liame (mig 541, PC11a): o resumo do marketing que o Liame grava para o Mister (`POST /integracao/marketing/resumo`).
  'marketing.resumo.enviar',
  // Liame (mig 603, P55): o pedido de plano feito ao Mister (`GET /integracao/marketing/pedidos-de-plano` e a resposta).
  'marketing.plano.atender',
  // Orzuni, GoGeM, RegeMBoard e RegemCast (mig 671): a situação que pede a decisão da loja (`POST /integracao/mister/propostas`).
  'mister.propostas.enviar',
] as const satisfies readonly EscopoIntegracao[];

/**
 * As permissões, com a classe que alcança cada uma: `dms` em todas (o console emite para o Liame, o RegemCast, o Farol,
 * o GoGeM e o Orzuni) e `parceiro` nas do teto da classe (`ESCOPOS_DO_PARCEIRO`, o catálogo aprovado na F4). É o que o hub lê para
 * aprovar um aplicativo de parceiro e o simulador usa para gerar a porta de mentira; o Regem só passa a aceitar o
 * aplicativo de parceiro com o resto da parte F.
 */
function permissoes(): Record<string, PermissaoNoManifesto> {
  return Object.fromEntries(
    ESCOPOS_DA_PORTA.map((e) => [
      e,
      { frase: PERMISSAO_NA_TELA[e]?.frase ?? ROTULO_ESCOPO[e], classes: ESCOPOS_DO_PARCEIRO.includes(e) ? ['dms', 'parceiro'] : ['dms'], sensivel: ESCOPOS_SENSIVEIS.includes(e) },
    ]),
  );
}

// ─────────────────────────────── exemplos (fictícios) ───────────────────────────────

const LOJA = '1f0c2a3b-0000-4000-8000-000000000001';
const PEDIDO = '1f0c2a3b-0000-4000-8000-000000000003';
const CLIENTE = '1f0c2a3b-0000-4000-8000-000000000004';
const CUPOM = '1f0c2a3b-0000-4000-8000-000000000005';
const USO = '1f0c2a3b-0000-4000-8000-000000000006';
const PRODUTO = '1f0c2a3b-0000-4000-8000-000000000007';
const FICHA = '1f0c2a3b-0000-4000-8000-000000000008';
const SETOR = '1f0c2a3b-0000-4000-8000-000000000009';
const CATEGORIA = '1f0c2a3b-0000-4000-8000-000000000010';
const INSUMO = '1f0c2a3b-0000-4000-8000-000000000011';
const QUANDO = '2026-10-23T12:00:00.000Z';
const CURSOR = 'cursor-opaco-da-proxima-pagina';
const PEDIDO_DE_PLANO = '1f0c2a3b-0000-4000-8000-000000000013';
/** O pedido de plano como a porta o entrega (P55): só campos, nunca a conversa (D-PC-98). */
const PEDIDO_DE_PLANO_EXEMPLO: PedidoDePlanoNaPorta = {
  id: PEDIDO_DE_PLANO,
  loja_id: LOJA,
  situacao: 'aguardando',
  pedido_em: '2026-12-21T12:00:00.000Z',
  vence_em: '2026-12-21T13:00:00.000Z',
  buscado_em: null,
  pedido_por: { nome: 'Ana' },
  periodo: { inicio: '2027-01-11', fim: '2027-02-10' },
  formatos: [
    { formato: 'reels', quantidade: 4 },
    { formato: 'carrossel', quantidade: 4 },
    { formato: 'stories', quantidade: 4 },
  ],
  objetivo: 'engajamento',
  produto_destaque: 'Hambúrguer da casa',
};

/** A sugestão como ela chega (Padrão DMS §15.6): só fatos e opções do catálogo, nunca texto pronto. */
const PROPOSTA_EXEMPLO = {
  numero: 'gogem-2026-12-21-000017',
  chave: 'gogem/totem/3f2a/parado',
  origem: { produto: 'gogem', regra: 'sem_sinal_ha_10_minutos' },
  empresa: '1f0c2a3b-0000-4000-8000-000000000014',
  loja: LOJA,
  tipo: 'totem.parado',
  versao_do_tipo: 1,
  fatos: [
    { fato: 'aparelho_nome', valor: 'Totem 2', fonte: 'cadastro', lido_em: '2026-12-21T22:40:00Z' },
    { fato: 'desde', valor: '2026-12-21T22:30:00Z', fonte: 'sinal_do_aparelho', lido_em: '2026-12-21T22:40:00Z' },
    { fato: 'motivo', valor: 'sem_sinal', fonte: 'sinal_do_aparelho', lido_em: '2026-12-21T22:40:00Z' },
  ],
  opcoes: [
    { id: 'manutencao', efeito: 'pedir_manutencao', nivel: 'toque', recomendada: true },
    { id: 'deixar', efeito: 'nenhum', nivel: 'propor' },
  ],
  se_ninguem_decidir: 'nada_muda',
  urgencia_sugerida: 'hoje',
  vence_em: '2026-12-22T05:00:00Z',
};

const pagina = (item: unknown) => ({ itens: [item], proximo_cursor: CURSOR, tem_mais: false });

// ─────────────────────────────── parâmetros de consulta ───────────────────────────────

/**
 * Um parâmetro de consulta (`?nome=`) da rota (INT-R1-90, auditoria de Integrações R1). O pacote comum (0.11.0 aqui, 0.12.0
 * no hub) só gera os parâmetros de caminho e o `Idempotency-Key`: sem estes, o cliente montado do manifesto mandava a
 * consulta por bairro sem `de` e `ate` (400) e não tinha o campo da página seguinte. A obrigatoriedade, o formato e os
 * limites são os do controller e do serviço (`lerLimite`, `lerInstante`, `lerJanelaDeDias`); o teste do manifesto confere
 * os nomes e a obrigatoriedade com os decoradores do controller (`@Query` e `@ApiQuery`).
 */
export type ParametroDeConsulta = {
  nome: string;
  obrigatorio: boolean;
  descricao: string;
  /** O esquema do OpenAPI (JSON Schema) do valor. */
  esquema: Record<string, unknown>;
  exemplo?: string | number;
};

/** A rota da porta com os parâmetros de consulta, que o manifesto põe no `parameters` dela (`in: query`). */
export type RotaDaPorta = RotaNoManifesto & { consulta?: readonly ParametroDeConsulta[] };

const P_CURSOR: ParametroDeConsulta = {
  nome: 'cursor',
  obrigatorio: false,
  descricao: 'O proximo_cursor da página anterior (opaco, até 1.000 caracteres). Sem ele, a primeira página.',
  esquema: { type: 'string', maxLength: 1000 },
};
const P_LIMITE: ParametroDeConsulta = {
  nome: 'limite',
  obrigatorio: false,
  descricao: 'Itens por página: inteiro de 1 a 500 (padrão 200).',
  esquema: { type: 'integer', minimum: 1, maximum: 500, default: 200 },
};
const P_VERSAO: ParametroDeConsulta = {
  nome: 'versao',
  obrigatorio: false,
  descricao: 'A versao da última resposta que você guardou: igual à atual, a resposta é só { versao, atualizado: false }.',
  esquema: { type: 'string' },
};
/** O instante da carga inicial (`confirmados_desde` das vendas, `desde` dos usos de cupom): só na primeira página. */
const pInstanteInicial = (nome: string, deQue: string): ParametroDeConsulta => ({
  nome,
  obrigatorio: false,
  descricao:
    `Instante ISO 8601 com fuso (${deQue}), até microssegundos (mais de 6 casas arredonda para cima); data ou hora que não ` +
    'existe → 400. Só na primeira página da carga inicial (sem cursor): depois segue dentro do cursor.',
  esquema: { type: 'string', format: 'date-time', maxLength: 40 },
});
/** Um dia da janela dos pedidos por bairro (obrigatório, no fuso da loja). */
const pDia = (nome: 'de' | 'ate', descricao: string, exemplo: string): ParametroDeConsulta => ({
  nome,
  obrigatorio: true,
  descricao,
  esquema: { type: 'string', format: 'date', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
  exemplo,
});
const CONSULTA_POR_CURSOR: readonly ParametroDeConsulta[] = [P_CURSOR, P_LIMITE];

const CUPOM_EXEMPLO = {
  id: CUPOM,
  versao: 1,
  atualizado_em: QUANDO,
  codigo: 'COMBODASEXTA',
  nome: 'Combo de sexta',
  tipo: 'percentual',
  percentual: '10.00',
  valor_centavos: null,
  teto_desconto_centavos: 1500,
  pedido_minimo_centavos: 4000,
  valido_de: '2026-10-23',
  valido_ate: '2026-10-25',
  fuso: 'America/Sao_Paulo',
  ativo: true,
  max_usos: 200,
  usos: 0,
  condicoes: { somente_novos: false, max_por_cliente: 1, min_dias_sem_compra: null },
  todas_as_lojas: false,
  removido: false,
};

const ESTADO_DO_AVISO = {
  url: 'https://app.exemplo.test/avisos/regem/conexao-1',
  registrado_em: QUANDO,
  pausado: false,
  pausado_em: null,
  motivo_pausa: null,
  ultimo_envio_em: null,
  ultimo_status_http: null,
  falhas_seguidas: 0,
  entregues: 0,
};

const I = '/api/v1/integracao';

/** As rotas da porta (`integracao-api.controller.ts`), na ordem do controller. */
export const ROTAS_DA_PORTA: readonly RotaDaPorta[] = [
  {
    metodo: 'GET',
    caminho: `${I}/loja`,
    resumo: 'Loja do token: nome, fuso, moeda, escopos concedidos e o cardápio online.',
    permissao: null,
    exemploResposta: { loja_id: LOJA, loja_nome: 'Centro', empresa_nome: 'Hamburgueria Exemplo', fuso: 'America/Sao_Paulo', moeda: 'BRL', escopos: ['pedidos.ler', 'cupons.ler'], cardapio_url: null },
  },
  {
    metodo: 'POST',
    caminho: `${I}/autorizacao/revogar`,
    resumo: 'Revoga a própria credencial. Idempotente por natureza: a chamada seguinte já volta 401.',
    permissao: null,
    escrita: 'substituicao',
    exemploResposta: { revogado: true, revogado_em: QUANDO },
  },
  {
    metodo: 'PUT',
    caminho: `${I}/webhook`,
    resumo: 'Registra (ou troca) o endereço e o segredo do aviso desta credencial. Registrar de novo religa o que estava pausado.',
    permissao: null,
    escrita: 'substituicao',
    exemploPedido: { url: 'https://app.exemplo.test/avisos/regem/conexao-1', segredo: 'whsec_<o segredo, em base64>' },
    exemploResposta: ESTADO_DO_AVISO,
  },
  {
    metodo: 'GET',
    caminho: `${I}/webhook`,
    resumo: 'Situação do aviso desta credencial (nunca o segredo). Sem registro, 404.',
    permissao: null,
    exemploResposta: ESTADO_DO_AVISO,
  },
  {
    metodo: 'DELETE',
    caminho: `${I}/webhook`,
    resumo: 'Para de avisar (apaga o endereço e o segredo). Sem registro, responde 204 do mesmo jeito.',
    permissao: null,
    escrita: 'substituicao',
    status: 204,
  },
  {
    metodo: 'GET',
    caminho: `${I}/pedidos`,
    resumo: 'Vendas da loja com cursor (ordem por atualizado_em e id; só o carimbado há mais de 15 s).',
    permissao: 'pedidos.ler',
    consulta: [...CONSULTA_POR_CURSOR, pInstanteInicial('confirmados_desde', 'a confirmação da venda')],
    exemploResposta: pagina({
      id: PEDIDO,
      versao: 2,
      atualizado_em: QUANDO,
      canal: 'cardapio',
      grupo_canal: 'cardapio',
      situacao: 'confirmado',
      receita_centavos: 6490,
      criado_em: QUANDO,
      confirmado_em: QUANDO,
      cancelado_em: null,
      itens: [{ id: '1f0c2a3b-0000-4000-8000-000000000012', produto_id: PRODUTO, nome: 'X-Burger', quantidade: '1', receita_centavos: 5990, custo_centavos: null }],
      unidade_id: LOJA,
      unidade_nome: 'Centro',
      tipo: 'entrega',
      taxa_entrega_centavos: 500,
    }),
  },
  {
    metodo: 'GET',
    caminho: `${I}/pedidos/bairros`,
    resumo:
      'Pedidos de entrega da loja por bairro (?de=AAAA-MM-DD&ate=AAAA-MM-DD, até 92 dias, no fuso da loja): só contas; bairro com ' +
      'menos de 5 pedidos vai para "outros", sem o nome. Só para os produtos da DMS (aplicativo de parceiro: 403).',
    permissao: 'pedidos.ler',
    // A permissão é do parceiro também, a rota não (o controller recusa o aplicativo de parceiro com 403): o manifesto
    // diz, para o portal não mostrar ao parceiro uma rota que ele não alcança (`x-dms-classes`, pacote 0.10.2).
    classes: ['dms'],
    consulta: [
      pDia('de', 'Primeiro dia (AAAA-MM-DD), no fuso da loja.', '2026-08-01'),
      pDia('ate', 'Último dia (AAAA-MM-DD), inclusive; a janela vai até 92 dias, contando os dois.', '2026-10-30'),
    ],
    exemploResposta: {
      loja_id: LOJA,
      de: '2026-08-01',
      ate: '2026-10-30',
      fuso: 'America/Sao_Paulo',
      minimo: 5,
      bairros: [{ bairro: 'Centro', cidade: 'Rio de Janeiro', uf: 'RJ', pedidos: 128, receita_micros: 7424000000 }],
      outros: { bairros: 6, pedidos: 14, receita_micros: 812000000 },
      sem_bairro: { pedidos: 3, receita_micros: 174000000 },
      retirada_e_balcao: { pedidos: 412 },
    },
  },
  {
    metodo: 'GET',
    caminho: `${I}/clientes/anonimizados`,
    resumo: 'Clientes anonimizados (excluídos) da empresa, com cursor: só o id.',
    permissao: 'clientes.anonimizacao.ler',
    consulta: CONSULTA_POR_CURSOR,
    exemploResposta: pagina({ id: CLIENTE, anonimizado_em: QUANDO, versao: 4, atualizado_em: QUANDO }),
  },
  {
    metodo: 'GET',
    caminho: `${I}/clientes`,
    resumo: 'Clientes da empresa com cursor (ordem por atualizado_em e id; só o carimbado há mais de 15 s).',
    permissao: 'clientes.ler',
    consulta: CONSULTA_POR_CURSOR,
    exemploResposta: pagina({
      id: CLIENTE,
      versao: 3,
      atualizado_em: QUANDO,
      nome: 'Cliente Exemplo',
      telefone: '+552133330000',
      canais: ['cardapio'],
      bairro: 'Centro',
      cidade: 'Rio de Janeiro',
      opt_out: { ativo: false, em: null, origem: null },
      aceite_marketing: { aceito: false, em: null, origem: null, texto: null },
      criado_em: QUANDO,
      removido: false,
    }),
  },
  {
    metodo: 'GET',
    caminho: `${I}/catalogo`,
    resumo:
      'Catálogo da loja: categorias, setores, produtos, variações, combos e adicionais, sem preço. Com catalogo.ifood.ler ' +
      'também, o produto traz preco_ifood_centavos e no_ifood, e a opção, preco_ifood_centavos.',
    permissao: 'catalogo.ler',
    consulta: [P_VERSAO],
    exemploResposta: {
      versao: '9f2c1a0b7d6e5f4a3b2c1d0e9f8a7b6c',
      atualizado: true,
      gerado_em: QUANDO,
      loja_id: LOJA,
      categorias: [{ id: CATEGORIA, nome: 'Burgers', categoria_pai_id: null, ordem: 1, ativo: true }],
      setores: [{ id: SETOR, nome: 'Montagem' }],
      produtos: [
        {
          id: PRODUTO,
          codigo: 'XB',
          nome: 'X-Burger',
          descricao: 'Pão, blend e queijo',
          tipo: 'simples',
          unidade_medida: 'un',
          categoria_id: CATEGORIA,
          vai_para_producao: true,
          setor_producao_id: SETOR,
          tempo_preparo_min: 12,
          ficha_id: FICHA,
          ativo: true,
          variacoes: [],
          combo: [],
          adicionais: [],
        },
      ],
    },
  },
  {
    metodo: 'GET',
    caminho: `${I}/fichas`,
    resumo: 'Fichas técnicas da loja, com os ingredientes de cada uma, sem custo.',
    permissao: 'fichas.ler',
    consulta: [P_VERSAO],
    exemploResposta: {
      versao: '41b7e0c9d8a7b6c5d4e3f2a1b0c9d8e7',
      atualizado: true,
      gerado_em: QUANDO,
      loja_id: LOJA,
      mesma_embalagem: false,
      fichas: [
        {
          id: FICHA,
          nome: 'X-Burger',
          categoria: 'lanche',
          rendimento: 1,
          rendimento_unidade: 'porção',
          porcao_tamanho: 1,
          porcao_unidade: 'unidade',
          setor_id: SETOR,
          ativo: true,
          ingredientes: [
            { ordem: 0, insumo_id: INSUMO, sub_ficha_id: null, nome: 'Pão brioche', quantidade: 1, unidade: 'unidade', quantidade_estoque: 1, unidade_estoque: 'unidade', fator_correcao: 1, so_delivery: false, so_balcao: false },
          ],
        },
      ],
    },
  },
  {
    metodo: 'GET',
    caminho: `${I}/producao`,
    resumo: 'Fila de produção da loja: os pedidos em produção e os concluídos das últimas 2 horas, sem o cliente e sem valores.',
    permissao: 'producao.ler',
    consulta: [P_VERSAO],
    exemploResposta: {
      versao: 'c07d5e1f2a3b4c5d6e7f8a9b0c1d2e3f',
      atualizado: true,
      gerado_em: QUANDO,
      loja_id: LOJA,
      kds: [
        {
          id: '1f0c2a3b-0000-4000-8000-000000000015',
          nome: 'KDS Montagem',
          ativo: true,
          canal: 'balcao',
          vai_para: '1f0c2a3b-0000-4000-8000-000000000016',
        },
        { id: '1f0c2a3b-0000-4000-8000-000000000016', nome: 'KDS Despacho', ativo: true, canal: null, vai_para: null },
      ],
      pedidos: [
        {
          id: '1f0c2a3b-0000-4000-8000-000000000013',
          numero: 41,
          origem: 'mesa',
          canal: null,
          consumo: 'local',
          status: 'preparo',
          setor_id: SETOR,
          tempo_preparo_min: 12,
          alterado: false,
          criado_em: QUANDO,
          iniciado_em: QUANDO,
          pronto_em: null,
          entregue_em: null,
          cancelado_em: null,
          kds_id: '1f0c2a3b-0000-4000-8000-000000000016',
          passagens: [{ kds_id: '1f0c2a3b-0000-4000-8000-000000000015', pronto_em: QUANDO, lado: 'impar', forcado: false }],
          itens: [{ id: '1f0c2a3b-0000-4000-8000-000000000014', produto_id: PRODUTO, ficha_id: FICHA, descricao: 'X-Burger', quantidade: 1 }],
        },
      ],
    },
  },
  {
    metodo: 'GET',
    caminho: `${I}/atendimento/canais`,
    resumo:
      'As contas do Instagram e as páginas do Facebook conectadas à Central de atendimento da empresa, lidas na hora: só o id e o @, ' +
      'sem mensagens nem dados de cliente. Listas vazias = nenhuma conta conectada.',
    permissao: 'atendimento.canais.ler',
    exemploResposta: { instagram: [{ ig_user_id: '17841400000000001', usuario: 'hamburgueriaexemplo' }], messenger: [{ pagina_id: '100000000000001' }] },
  },
  {
    metodo: 'GET',
    caminho: `${I}/clientes/audiencias`,
    resumo:
      'O tamanho de cada público do perfil do cliente na loja, lido na hora: quantos clientes e quantos aceitaram ofertas, ' +
      'sem nenhum cliente. De 1 a 4 sai null; perfil_ligado false = o módulo está desligado (lista vazia).',
    permissao: 'clientes.audiencias.ler',
    exemploResposta: {
      perfil_ligado: true,
      calculado_em: QUANDO,
      minimo: 5,
      clientes_com_perfil: 1840,
      aceitaram_ofertas: 212,
      publicos: [
        { chave: 'campeoes', rotulo: 'Campeões', grupo: 'segmento', clientes: 312, aceitaram_ofertas: 41 },
        { chave: 'dinheiro', rotulo: 'Pedem no dinheiro no bolso', grupo: 'evento', clientes: 88, aceitaram_ofertas: null },
      ],
    },
  },
  {
    metodo: 'GET',
    caminho: `${I}/cupons`,
    resumo: 'Cupons da loja com regra, validade e usos, com cursor (só o carimbado há mais de 15 s).',
    permissao: 'cupons.ler',
    consulta: CONSULTA_POR_CURSOR,
    exemploResposta: pagina(CUPOM_EXEMPLO),
  },
  {
    metodo: 'GET',
    caminho: `${I}/cupons/usos`,
    resumo: 'Usos de cupom nos pedidos da loja, com cursor, sem dado do cliente.',
    permissao: 'cupons.uso.ler',
    consulta: [...CONSULTA_POR_CURSOR, pInstanteInicial('desde', 'o uso do cupom, usado_em')],
    exemploResposta: pagina({ id: USO, versao: 1, atualizado_em: QUANDO, cupom_id: CUPOM, codigo: 'COMBODASEXTA', pedido_id: PEDIDO, usado_em: QUANDO, desconto_centavos: 649, removido: false }),
  },
  {
    metodo: 'POST',
    caminho: `${I}/cupons`,
    resumo: 'Cria um cupom na loja da credencial (nunca atualiza cupom existente: código repetido, 409 codigo-em-uso).',
    permissao: 'cupons.criar',
    escrita: 'chave',
    status: 201,
    exemploPedido: {
      codigo: 'COMBODASEXTA',
      nome: 'Combo de sexta',
      tipo: 'percentual',
      percentual: '10.00',
      teto_desconto_centavos: 1500,
      pedido_minimo_centavos: 4000,
      valido_de: '2026-10-23',
      valido_ate: '2026-10-25',
      max_usos: 200,
      condicoes: { max_por_cliente: 1 },
    },
    exemploResposta: CUPOM_EXEMPLO,
  },
  {
    metodo: 'POST',
    caminho: `${I}/cupons/{id}/desativar`,
    resumo: 'Desativa um cupom criado pela integração. Já inativo, 200 sem mudança; cupom de outra origem, 404.',
    permissao: 'cupons.criar',
    escrita: 'chave',
    exemploResposta: { ...CUPOM_EXEMPLO, versao: 2, ativo: false },
  },
  {
    metodo: 'POST',
    caminho: `${I}/marketing/resumo`,
    resumo:
      'Grava o resumo do marketing da loja para o Mister: um por tipo (semana, dia ou aviso) e referência, vencendo o mais novo ' +
      'pela hora de geração. Só números agregados, os links do Liame e as sugestões (campo fora do formato: 422 ' +
      'formato-invalido); o que o Liame ainda não mede vai null, nunca zero; até 64 KB. Sem a permissão: 403 permissao-retirada.',
    permissao: 'marketing.resumo.enviar',
    // Repetir deixa o mesmo estado: o envio troca o resumo guardado daquela loja, tipo e referência (Padrão §5).
    escrita: 'substituicao',
    exemploPedido: {
      formato: 1,
      tipo: 'semana',
      referencia: '2026-11-23',
      periodo: { de: '2026-11-23', ate: '2026-11-29' },
      gerado_em: '2026-11-30T10:00:00Z',
      blocos: {
        plano: {
          objetivo: 'engajamento',
          inicio: '2026-11-23',
          fim: '2026-12-20',
          formatos: [{ formato: 'foto', planejados: 4, publicados: 4, atrasados: 0, falharam: 0 }],
          aguardando_aprovacao: { quantidade: 0, prazo: null },
          proximos_7_dias: [{ dia: '2026-11-30', formato: 'reels', quantidade: 1 }],
          link: 'https://app.agencialiame.com/agenda?semana=2026-11-30',
        },
        // PC11b: o que o Liame ainda não mede vai `null` (o Mister diz "não medido", nunca zero).
        desempenho: {
          formatos: [{ formato: 'foto', posts: 4, alcance: 2360, visualizacoes: 5100, envios: 9, salvos: 14, comentarios: 3, alcance_medio: 590 }],
          seguidores_ganhos: null,
          visitas_perfil: null,
          melhores: [],
          piores: [],
        },
        sugestoes: {
          itens: [
            {
              acao: 'mudar',
              texto: 'Trocar 2 fotos por 2 Reels na próxima semana.',
              porque: 'O Reels alcança 3,7 vezes a foto nos últimos 50 posts.',
              numeros: [{ chave: 'alcance_medio_reels', valor: 3009 }, { chave: 'alcance_medio_foto', valor: 814 }],
              link: 'https://app.agencialiame.com/agenda?semana=2026-11-30',
            },
          ],
        },
      },
    },
    exemploResposta: {
      id: '1f0c2a3b-0000-4000-8000-000000000012',
      tipo: 'semana',
      referencia: '2026-11-23',
      gerado_em: '2026-11-30T10:00:00.000000Z',
      recebido_em: '2026-11-30T10:00:01.234567Z',
      situacao: 'gravado',
    },
  },
  // P55 (mig 603): o pedido do próximo plano, feito pelo presidente ao Mister. O aviso `marketing.plano.pedido` diz "há um
  // pedido para buscar"; a lista é a rede de segurança (o Liame lê de tempos em tempos, mesmo sem o aviso).
  {
    metodo: 'GET',
    caminho: `${I}/marketing/pedidos-de-plano`,
    resumo:
      'Os pedidos de plano da loja ainda abertos e no prazo (feitos ao Mister pelo presidente), do mais antigo ao mais novo, ' +
      'até 20. Só os campos do pedido; nunca a conversa. Sem a permissão: 403 permissao-retirada.',
    permissao: ESCOPO_DO_PEDIDO_DE_PLANO,
    exemploResposta: { pedidos: [PEDIDO_DE_PLANO_EXEMPLO] },
  },
  {
    metodo: 'GET',
    caminho: `${I}/marketing/pedidos-de-plano/{id}`,
    resumo:
      'Busca um pedido de plano pelo número e marca "buscado" (a partir daí, 1 hora para responder). O número é único: ' +
      'chegar duas vezes = o mesmo plano. Não achado, 404 pedido-nao-encontrado; passou do prazo, 410 pedido-vencido (não ' +
      'monte o plano); já respondido, volta como está.',
    permissao: ESCOPO_DO_PEDIDO_DE_PLANO,
    exemploResposta: { ...PEDIDO_DE_PLANO_EXEMPLO, situacao: 'buscado', buscado_em: '2026-12-21T12:01:30.000Z' },
  },
  {
    metodo: 'POST',
    caminho: `${I}/marketing/pedidos-de-plano/{id}/resposta`,
    resumo:
      'Responde o pedido: pronto (com o plano: início, fim, postagens, custo, fotos faltando, o dia de decidir e o link do ' +
      'Liame), nao_deu (com o motivo, de uma lista fechada) ou ja_havia (com quem pediu e quando). A mesma resposta de novo ' +
      'devolve a gravada (Idempotent-Replayed: true); outra, 409 resposta-em-conflito; passou do prazo, 409 pedido-vencido; ' +
      'campo fora do formato, 422 formato-invalido; mais de 8 KB, 413 corpo-grande.',
    permissao: ESCOPO_DO_PEDIDO_DE_PLANO,
    // Repetir deixa o mesmo estado: cada pedido tem UMA resposta (a igual devolve a gravada; outra, 409).
    escrita: 'substituicao',
    exemploPedido: {
      situacao: 'pronto',
      plano: {
        inicio: '2027-01-11',
        fim: '2027-02-10',
        postagens: 12,
        custo_usd: 1.4,
        fotos_faltando: 2,
        decidir_ate: '2027-01-08',
        link: 'https://app.agencialiame.com/agenda?semana=2027-01-11',
      },
    },
    exemploResposta: { id: PEDIDO_DE_PLANO, situacao: 'pronto', respondido_em: '2026-12-21T12:20:00.000Z' },
  },
  // mig 671 (`modules/mister/de-fora/porta.controller.ts`): o que os outros sistemas da DMS viram e pede a decisão da loja.
  {
    metodo: 'POST',
    caminho: `${I}/mister/propostas`,
    resumo:
      'Manda ao Mister uma situação que pede a decisão da loja (Padrão §15.6), assinada (§9) com o segredo da ligação e o webhook-id ' +
      'igual ao numero. A mesma chave não abre outra: igual, volta a guardada (Idempotent-Replayed: true); com fatos novos, atualiza. ' +
      'Empresa ou loja de fora da ligação: 404. Fora do catálogo ou mais de 20 abertas: 422. Mais de 60 por hora: 429. Sem a ' +
      'permissão: 403 permissao-retirada. Enquanto o recurso está desligado no Regem, 404.',
    permissao: 'mister.propostas.enviar',
    // Repetir deixa o mesmo estado: a situação é uma só para cada chave.
    escrita: 'substituicao',
    exemploPedido: PROPOSTA_EXEMPLO,
    exemploResposta: { id: '1f0c2a3b-0000-4000-8000-000000000015', situacao: 'aberta' },
  },
  {
    metodo: 'POST',
    caminho: `${I}/mister/propostas/encerrar`,
    resumo:
      'Diz que a situação acabou (resolvido) ou que não vale mais (cancelado), assinada como o envio. Fecha o aviso sem barulho. A ' +
      'chave que não existe responde igual à que já fechou.',
    permissao: 'mister.propostas.enviar',
    escrita: 'substituicao',
    exemploPedido: { chave: PROPOSTA_EXEMPLO.chave, motivo: 'resolvido' },
    exemploResposta: { encerrada: true },
  },
];

/** Os avisos (Standard Webhooks, Padrão §9): o tipo e o escopo vêm das tabelas do aviso, e o exemplo, de `corpoDoAviso`. */
function avisos() {
  const descricao: Record<string, string> = {
    'pedido.alterado': 'Uma venda mudou: leia de novo pelo cursor de /pedidos.',
    'cliente.anonimizado': 'Um cliente pediu para ser esquecido: apague o que tiver dele.',
    'cupom.alterado': 'Um cupom mudou: leia de novo pelo cursor de /cupons.',
    'cupom.usado': 'Um cupom foi usado num pedido: leia o uso em /cupons/usos.',
    'catalogo.alterado': 'O catálogo da loja mudou: leia /catalogo com ?versao=.',
    'fichas.alterado': 'As fichas da loja mudaram: leia /fichas com ?versao=.',
    'disponibilidade.alterada': 'Um produto ou adicional esgotou ou voltou na loja: leia /catalogo com ?versao=.',
  };
  const novidades: Novidade[] = [
    { recurso: 'venda', id: PEDIDO, versao: 3 },
    { recurso: 'cliente', id: CLIENTE, versao: 4 },
    { recurso: 'cupom', id: CUPOM, versao: 2 },
    { recurso: 'cupom_uso', id: USO, versao: 1, cupom_id: CUPOM, pedido_id: PEDIDO },
    { recurso: 'catalogo', id: null, versao: null },
    { recurso: 'fichas', id: null, versao: null },
    { recurso: 'disponibilidade', id: null, versao: null },
  ];
  const tabela: Record<string, { tipo: string; escopo: EscopoIntegracao }> = { ...EVENTO_DO_RECURSO, ...EVENTO_DO_RETRATO };
  return [
    ...novidades.map((n) => {
      const { tipo, escopo } = tabela[n.recurso];
      return { tipo, permissao: escopo, descricao: descricao[tipo] ?? tipo, exemplo: corpoDoAviso(n, LOJA) as Record<string, unknown> };
    }),
    // P55: não é uma novidade de recurso; o corpo sai da mesma função que a rotina usa.
    {
      tipo: TIPO_DO_AVISO_DO_PEDIDO,
      permissao: ESCOPO_DO_PEDIDO_DE_PLANO,
      descricao: 'Há um pedido de plano para buscar: leia /marketing/pedidos-de-plano/{id} em até 1 hora.',
      exemplo: corpoDoAvisoDoPedido(PEDIDO_DE_PLANO, LOJA) as Record<string, unknown>,
    },
  ];
}

/**
 * Põe os parâmetros de consulta de cada rota no `parameters` da operação (`in: query`), depois dos que o pacote gerou (o
 * de caminho e o `Idempotency-Key`). Mexe só no objeto recém-montado; rota da tabela que não está nos `paths` é defeito.
 */
function comAConsulta(m: ManifestoDms): ManifestoDms {
  const paths = m.paths as Record<string, Record<string, Record<string, unknown> | undefined> | undefined>;
  for (const r of ROTAS_DA_PORTA) {
    if (!r.consulta?.length) continue;
    const item = paths[r.caminho];
    const metodo = r.metodo.toLowerCase();
    const op = item?.[metodo];
    if (!item || !op) throw new Error(`manifesto sem a rota ${r.metodo} ${r.caminho}`);
    // no mesmo lugar em que o pacote põe os parâmetros: antes do corpo e das respostas
    const { parameters, requestBody, responses, ...resto } = op;
    item[metodo] = {
      ...resto,
      parameters: [
        ...(Array.isArray(parameters) ? (parameters as unknown[]) : []),
        ...r.consulta.map((p) => ({
          name: p.nome,
          in: 'query',
          required: p.obrigatorio,
          description: p.descricao,
          schema: { ...p.esquema },
          ...(p.exemplo !== undefined ? { example: p.exemplo } : {}),
        })),
      ],
      ...(requestBody !== undefined ? { requestBody } : {}),
      responses,
    };
  }
  return m;
}

let guardado: ManifestoDms | null = null;

/** O manifesto da porta (montado uma vez: é o mesmo enquanto o processo vive). */
export function manifestoDaPorta(): ManifestoDms {
  guardado ??= comAConsulta(montarManifesto({
    produto: 'regem',
    versao: VERSAO_DO_CONTRATO,
    titulo: 'Porta de integração do Regem',
    descricao:
      'A API que os aplicativos ligados à loja chamam: as vendas, os clientes, os cupons, o catálogo, as fichas e a fila ' +
      'de produção, com o que a loja autorizou. Credencial: o token do DMS ID com o segredo da ligação (DMS-Ligacao).',
    base: BASE_DO_MANIFESTO,
    permissoes: permissoes(),
    // 60/min por ligação para todos; o aplicativo de parceiro tem também um teto por empresa (todas as lojas dele nela).
    limite: [
      { porMinuto: LIMITE_INTEGRACAO_POR_MINUTO, por: 'ligacao' },
      { porMinuto: LIMITE_PARCEIRO_EMPRESA_POR_MINUTO, por: 'empresa' },
    ],
    rotas: ROTAS_DA_PORTA,
    avisos: avisos(),
    credenciais: ['dms_id'],
  }));
  return guardado;
}
