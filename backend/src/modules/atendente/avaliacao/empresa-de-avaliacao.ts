import { sql } from 'drizzle-orm';
import type { DrizzleDB } from '../../../db/drizzle.module';
import { ID_DA_EMPRESA_DE_AVALIACAO, INSTANCIA_DA_AVALIACAO } from '../../../common/avaliacao-do-atendente';
import { uuidDeChave } from '../../../common/id-deterministico';
import { agoraEmSaoPaulo, diaDaSemanaDe } from '../../../common/horario-da-data';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A EMPRESA DE AVALIAÇÃO DO ATENDENTE (Q1, A2 — `mockups/regem-avaliacao-atendente.html`, "Como a nota sai", aprovado pelo dono em
// 01/12/2026): uma empresa de verdade no banco da nuvem, criada pelo Regem na primeira rodada — "Avaliação do atendente (DMS)", com
// um cardápio de demonstração, sem número de WhatsApp (a instância da Evolution não existe: o transporte a reconhece e não envia) e
// fora da lista de clientes do Console. Tudo com id FIXO (`uuidDeChave`): criar de novo não duplica nada (`on conflict do nothing`).
//  • O cardápio é o que o catálogo das situações supõe (`catalogo.ts`): X-Bacon (com "Adicionais"), X-Salada, Coca lata, Guaraná
//    lata, Batata e o Trio X-Bacon (o refri obrigatório); cupom BEMVINDO10; entrega no Centro e no Jardim América; pedido mínimo
//    de R$ 20; paga na entrega (dinheiro ou maquininha) ou no vale-refeição — sem Pix (a loja não tem gateway: nenhuma cobrança de
//    verdade numa rodada) e com o pedido agendado ligado.
//  • A cada rodada, o que as conversas da rodada anterior deixaram (pedidos, carrinhos, casos, clientes, a memória do atendente) é
//    apagado — só desta empresa, pelo id fixo, nunca um parâmetro. O cadastro (cardápio, áreas, cupom) fica. A trilha de auditoria
//    é imutável (mig 023) e fica também — por isso a empresa nunca é apagada.

const id = (...partes: string[]) => uuidDeChave('regem:avaliacao-do-atendente', ...partes);

/**
 * O ENTREGADOR da loja de avaliação (a 5ª rodada, 03/12/2026 — F6): o pedido que "saiu" era despachado só com o nome, sem o
 * colaborador, e o recado ao app do entregador ("ligue pelo interfone") nunca saía — numa loja de verdade o despacho leva o
 * entregador cadastrado e o recado chega. É cadastro (fica entre as rodadas), com o id fixo.
 */
export const ID_DO_ENTREGADOR_DA_AVALIACAO = id('colaborador', 'entregador');

export const LOJA_DE_AVALIACAO = {
  nome: 'Avaliação do atendente (DMS)',
  nomePublico: 'Lanchonete de Avaliação',
  unidadeId: id('unidade'),
  token: `aval-${id('token-do-cardapio')}`,
  pedidoMinimo: 20,
  tempoEntregaMin: 40,
  cupom: 'BEMVINDO10',
  // O endereço da loja (a 1ª rodada, 02/12/2026 — A8: sem ele, "onde fica a loja?" só tinha a equipe como resposta). Fictício,
  // no bairro Centro da própria área de entrega; sem coordenadas (o "onde fica" responde pelo texto).
  endereco: { rua: 'Avenida das Palmeiras', numero: '500', bairro: 'Centro', cidade: 'Cidade de Avaliação', estado: 'RJ', referencia: 'em frente à praça' },
} as const;

type ProdutoDaLoja = { chave: string; codigo: string; nome: string; categoria: string; preco: number; cozinha: boolean; descricao: string };
export const CATEGORIAS_DA_LOJA = ['Lanches', 'Combos', 'Acompanhamentos', 'Bebidas'] as const;
// A descrição de cada produto, como uma loja de verdade tem (a 2ª rodada, 02/12/2026 — B4 e A10: sem ela, "o X-Salada vem com o
// quê?" e "dá para trocar o lanche do trio?" só tinham a equipe como resposta).
export const PRODUTOS_DA_LOJA: readonly ProdutoDaLoja[] = [
  { chave: 'x-bacon', codigo: 'AV-XB', nome: 'X-Bacon', categoria: 'Lanches', preco: 25.9, cozinha: true, descricao: 'Pão, hambúrguer de 150 g, queijo, bacon, alface, tomate e maionese da casa.' },
  { chave: 'x-salada', codigo: 'AV-XS', nome: 'X-Salada', categoria: 'Lanches', preco: 22.9, cozinha: true, descricao: 'Pão, hambúrguer de 150 g, queijo, alface, tomate e maionese da casa.' },
  { chave: 'trio', codigo: 'AV-TR', nome: 'Trio X-Bacon', categoria: 'Combos', preco: 34.9, cozinha: true, descricao: 'X-Bacon, batata e um refrigerante lata (Coca ou Guaraná). O lanche do trio é sempre o X-Bacon.' },
  { chave: 'batata', codigo: 'AV-BT', nome: 'Batata', categoria: 'Acompanhamentos', preco: 12, cozinha: true, descricao: 'Porção de batata frita, 300 g.' },
  { chave: 'coca', codigo: 'AV-CC', nome: 'Coca lata', categoria: 'Bebidas', preco: 6, cozinha: false, descricao: 'Lata de 350 ml.' },
  { chave: 'guarana', codigo: 'AV-GL', nome: 'Guaraná lata', categoria: 'Bebidas', preco: 6, cozinha: false, descricao: 'Lata de 350 ml.' },
];
export const BAIRROS_DA_LOJA = [
  { nome: 'Centro', taxa: 5 },
  { nome: 'Jardim América', taxa: 7 },
] as const;

/** O id fixo de um produto da loja de avaliação pela chave (`x-bacon`, `coca`…). */
export const idDoProduto = (chave: string): string => id('produto', chave);
export const precoDoProduto = (chave: string): number => PRODUTOS_DA_LOJA.find((p) => p.chave === chave)?.preco ?? 0;
export const nomeDoProduto = (chave: string): string => PRODUTOS_DA_LOJA.find((p) => p.chave === chave)?.nome ?? chave;

/** A semana inteira aberta (a rodada pode rodar a qualquer hora). */
export function horariosAbertos(): Array<{ dia: number; ativo: boolean; abre: string; fecha: string }> {
  return [0, 1, 2, 3, 4, 5, 6].map((dia) => ({ dia, ativo: true, abre: '00:00', fecha: '23:59' }));
}

/** Fechada hoje (no fuso da operação) e aberta das 10:00 às 23:00 nos outros dias — a situação "loja fechada → agendar" (B11). */
export function horariosFechadaHoje(agora: Date = new Date()): Array<{ dia: number; ativo: boolean; abre: string; fecha: string }> {
  const hoje = diaDaSemanaDe(agoraEmSaoPaulo(agora).dia);
  return [0, 1, 2, 3, 4, 5, 6].filter((d) => d !== hoje).map((dia) => ({ dia, ativo: true, abre: '10:00', fecha: '23:00' }));
}

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];

/**
 * Cria a empresa de avaliação e o cardápio dela (idempotente: cada linha tem id fixo). Volta a semana aberta — a situação da loja
 * fechada muda o horário só enquanto conversa (`definirHorarioDaLoja`).
 */
export async function garantirEmpresaDeAvaliacao(db: DrizzleDB): Promise<void> {
  const t = ID_DA_EMPRESA_DE_AVALIACAO;
  const L = LOJA_DE_AVALIACAO;
  await db.transaction(async (tx) => {
    await tx.execute(sql`insert into empresa (id, nome) values (${t}::uuid, ${L.nome}) on conflict (id) do nothing`);
    await tx.execute(sql`insert into unidade (id, tenant_id, nome) values (${L.unidadeId}::uuid, ${t}::uuid, 'Loja de avaliação') on conflict (id) do nothing`);
    await tx.execute(sql`insert into colaborador (id, tenant_id, nome) values (${ID_DO_ENTREGADOR_DA_AVALIACAO}::uuid, ${t}::uuid, 'Carlos') on conflict (id) do nothing`);
    for (const c of CATEGORIAS_DA_LOJA)
      await tx.execute(sql`insert into categoria_produto (id, tenant_id, nome) values (${id('categoria', c)}::uuid, ${t}::uuid, ${c}) on conflict (id) do nothing`);
    for (const p of PRODUTOS_DA_LOJA)
      await tx.execute(sql`
        insert into produto (id, tenant_id, codigo, nome, categoria_id, preco_venda, vai_para_producao, controla_estoque, disponivel_cardapio, descricao)
        values (${idDoProduto(p.chave)}::uuid, ${t}::uuid, ${p.codigo}, ${p.nome}, ${id('categoria', p.categoria)}::uuid, ${p.preco.toFixed(2)}::numeric,
                ${p.cozinha}, false, true, ${p.descricao})
        on conflict (id) do nothing`);
    // Os grupos de opções: o refri OBRIGATÓRIO do trio (B3) e os adicionais do X-Bacon (B2).
    const grupos = [
      { chave: 'trio-refri', produto: 'trio', nome: 'Escolha o refrigerante', min: 1, max: 1, obrigatorio: true, opcoes: [['Coca lata', 0], ['Guaraná lata', 0]] },
      { chave: 'xbacon-adicionais', produto: 'x-bacon', nome: 'Adicionais', min: 0, max: 3, obrigatorio: false, opcoes: [['Bacon extra', 4], ['Cheddar', 3]] },
    ] as const;
    for (const g of grupos) {
      await tx.execute(sql`
        insert into complemento_grupo (id, tenant_id, produto_id, nome, tipo, min, max, obrigatorio, ordem)
        values (${id('grupo', g.chave)}::uuid, ${t}::uuid, ${idDoProduto(g.produto)}::uuid, ${g.nome}, 'adicionar', ${g.min}, ${g.max}, ${g.obrigatorio}, 0)
        on conflict (id) do nothing`);
      for (let i = 0; i < g.opcoes.length; i++) {
        const [nome, delta] = g.opcoes[i];
        await tx.execute(sql`
          insert into complemento_opcao (id, tenant_id, grupo_id, nome, preco_delta, codigo_pdv, ordem)
          values (${id('opcao', g.chave, nome)}::uuid, ${t}::uuid, ${id('grupo', g.chave)}::uuid, ${nome}, ${delta}::numeric, ${`AV-${g.chave}-${i}`}, ${i})
          on conflict (id) do nothing`);
      }
    }
    await tx.execute(sql`
      insert into cardapio_config (id, tenant_id, unidade_id, token, ativo, aberto, modo, tipo_delivery, tipo_retirada, area_modo, pedido_minimo,
                                   pagamentos, evolution_instancia, tempo_entrega_min, provedor, robo_ativo, nome_publico, horarios,
                                   agendado_ativo, agendado_antecedencia_min, agendado_dias)
      values (${id('cardapio')}::uuid, ${t}::uuid, ${L.unidadeId}::uuid, ${L.token}, true, true, 'retirada', true, true, 'bairro', ${L.pedidoMinimo},
              '["entrega","vr"]'::jsonb, ${INSTANCIA_DA_AVALIACAO}, ${L.tempoEntregaMin}, 'evolution', true, ${L.nomePublico},
              ${JSON.stringify(horariosAbertos())}::jsonb, true, 45, 2)
      on conflict (id) do nothing`);
    for (const b of BAIRROS_DA_LOJA)
      await tx.execute(sql`
        insert into cardapio_bairro (id, tenant_id, unidade_id, nome, taxa)
        values (${id('bairro', b.nome)}::uuid, ${t}::uuid, ${L.unidadeId}::uuid, ${b.nome}, ${b.taxa})
        on conflict (id) do nothing`);
    await tx.execute(sql`
      insert into cupom (id, tenant_id, codigo, tipo, valor, ativo, nome)
      values (${id('cupom', L.cupom)}::uuid, ${t}::uuid, ${L.cupom}, 'percentual', 10, true, 'Boas-vindas (avaliação)')
      on conflict (id) do nothing`);
  });
  // A descrição vai sempre (os produtos criados antes dela — o `insert … on conflict do nothing` não a põe), numa instrução só.
  const descricoes = sql.join(
    PRODUTOS_DA_LOJA.map((p) => sql`(${idDoProduto(p.chave)}::uuid, ${p.descricao})`),
    sql`, `,
  );
  await db.execute(sql`
    update produto set descricao = v.descricao
      from (values ${descricoes}) as v(id, descricao)
     where produto.id = v.id and produto.tenant_id = ${t}::uuid and produto.descricao is distinct from v.descricao`);
  await definirHorarioDaLoja(db, 'aberta');
}

/** O horário da loja de avaliação: a semana aberta, ou fechada hoje (a situação B11). */
export async function definirHorarioDaLoja(db: DrizzleDB, como: 'aberta' | 'fechada_hoje', agora: Date = new Date()): Promise<void> {
  const horarios = como === 'aberta' ? horariosAbertos() : horariosFechadaHoje(agora);
  // O endereço vai junto (a loja criada antes dele — o `insert … on conflict do nothing` não o põe): o mesmo valor, sempre.
  const e = LOJA_DE_AVALIACAO.endereco;
  await db.execute(sql`
    update cardapio_config set horarios = ${JSON.stringify(horarios)}::jsonb, aberto = true,
           end_rua = ${e.rua}, end_numero = ${e.numero}, end_bairro = ${e.bairro}, end_cidade = ${e.cidade}, end_estado = ${e.estado},
           end_referencia = ${e.referencia}, updated_at = now()
     where tenant_id = ${ID_DA_EMPRESA_DE_AVALIACAO}::uuid and id = ${id('cardapio')}::uuid`);
}

/**
 * AS BANDEIRAS DA LOJA DE AVALIAÇÃO (pedido do dono, 04/12/2026 — "pode cadastrar… depois do teste apague para não ficar o cadastro
 * abandonado"): sem nenhuma forma no cadastro, o atendente da avaliação só via "não informado" e o "passa / não passa" da .f68 nunca
 * era medido. Cada rodada CADASTRA estas formas no começo (`cadastrarBandeirasDaAvaliacao`) e as APAGA no fim
 * (`apagarBandeirasDaAvaliacao`) — o cadastro só existe enquanto a rodada conversa. `cardapio = false`: a lista de pagamentos do
 * cardápio continua a dos códigos de antes (`entrega`, `vr`) e as respostas de forma de pagamento não mudam; o atendente acha as
 * bandeiras pelo grupo (os cartões no "pagar na entrega", os vales no `vr` — `robo-bandeiras.ts`). O Ticket fica FORA do vale de
 * propósito: a situação A5 pergunta por ele (não passa) e pelo Visa no crédito (passa).
 */
export const FORMAS_COM_BANDEIRAS_DA_AVALIACAO = [
  { chave: 'credito', nome: 'Cartão de crédito', tipo: 'credito', bandeiras: ['Visa', 'Mastercard', 'Elo'] },
  { chave: 'debito', nome: 'Cartão de débito', tipo: 'debito', bandeiras: ['Visa', 'Mastercard', 'Elo'] },
  { chave: 'vale', nome: 'Vale-refeição', tipo: 'vr', bandeiras: ['Alelo', 'Pluxee (antiga Sodexo)', 'VR'] },
] as const;

/** O id fixo de uma forma de pagamento da loja de avaliação pela chave (`credito`, `debito`, `vale`). */
export const idDaFormaDaAvaliacao = (chave: string): string => id('forma-de-pagamento', chave);

/** Cadastra (ou volta a deixar como deve ser) as formas com bandeiras da loja de avaliação. Idempotente: id fixo. */
export async function cadastrarBandeirasDaAvaliacao(db: DrizzleDB): Promise<void> {
  const t = ID_DA_EMPRESA_DE_AVALIACAO;
  const valores = sql.join(
    FORMAS_COM_BANDEIRAS_DA_AVALIACAO.map(
      (f, i) =>
        sql`(${idDaFormaDaAvaliacao(f.chave)}::uuid, ${t}::uuid, ${f.nome}, ${f.tipo}, true, ${i + 1}, false, ${JSON.stringify(f.bandeiras)}::jsonb)`,
    ),
    sql`, `,
  );
  await db.execute(sql`
    insert into forma_pagamento (id, tenant_id, nome, tipo, ativo, ordem, cardapio, bandeiras)
    values ${valores}
    on conflict (id) do update
       set nome = excluded.nome, tipo = excluded.tipo, ativo = true, ordem = excluded.ordem, cardapio = false,
           tipos_pedido = '["delivery","retirada","balcao"]'::jsonb, bandeiras = excluded.bandeiras
     where forma_pagamento.tenant_id = ${t}::uuid`);
}

/** Apaga as formas com bandeiras da loja de avaliação (só elas: a empresa e os ids fixos). Devolve quantas saíram. */
export async function apagarBandeirasDaAvaliacao(db: DrizzleDB): Promise<number> {
  const ids = sql.join(
    FORMAS_COM_BANDEIRAS_DA_AVALIACAO.map((f) => sql`${idDaFormaDaAvaliacao(f.chave)}::uuid`),
    sql`, `,
  );
  const r = await db.execute(sql`
    delete from forma_pagamento where tenant_id = ${ID_DA_EMPRESA_DE_AVALIACAO}::uuid and id in (${ids}) returning id`);
  return linhas(r).length;
}

/**
 * O que as conversas deixam, das folhas para a raiz (a chave estrangeira de um pedido manda apagar antes o que aponta para ele).
 * Só tabelas de MOVIMENTO: o cadastro da loja fica.
 */
export const TABELAS_DA_RODADA = [
  'atendente_turno',
  'atendente_resposta',
  'entregador_aviso',
  'atendimento_chamado',
  'robo_carrinho',
  'pedido_trava',
  'pedido_alteracao',
  'pedido_adicional_pix',
  'pedido_envio',
  'pedido_notificacao',
  'impressao_job',
  'producao_pedido',
  'cashback_movimento',
  'cashback_saldo',
  'nota_fiscal',
  'pedido_externo',
  'lancamento_caixa',
  'comanda_item',
  'comanda',
  'cliente_endereco',
  'cliente',
] as const;

/**
 * Apaga o que a rodada anterior deixou na empresa de avaliação (só ela: o id fixo, nunca um parâmetro). Uma tabela que outra ainda
 * aponta (23503) é tentada de novo depois das outras, até 3 voltas; a que falta no banco (42P01/42703) é pulada. Devolve as tabelas
 * que não deu para limpar, com o motivo — a rodada segue (cada rodada usa telefones próprios: o que ficou não se mistura).
 */
export async function limparEmpresaDeAvaliacao(db: DrizzleDB): Promise<{ ficaram: Array<{ tabela: string; motivo: string }> }> {
  const t = ID_DA_EMPRESA_DE_AVALIACAO;
  let faltam: string[] = [...TABELAS_DA_RODADA];
  const motivos = new Map<string, string>();
  for (let volta = 0; volta < 3 && faltam.length; volta++) {
    const deNovo: string[] = [];
    for (const tabela of faltam) {
      try {
        await db.execute(sql`delete from ${sql.identifier(tabela)} where tenant_id = ${t}::uuid`);
        motivos.delete(tabela);
      } catch (e: any) {
        const code = e?.code ?? e?.cause?.code;
        if (code === '42P01' || code === '42703') continue;
        motivos.set(tabela, code === '23503' ? 'outra tabela ainda aponta para ela' : String(e?.message ?? e).slice(0, 160));
        if (code === '23503') deNovo.push(tabela);
      }
    }
    faltam = deNovo;
  }
  return { ficaram: [...motivos].map(([tabela, motivo]) => ({ tabela, motivo })) };
}

/** O token do cardápio e o nome público da loja de avaliação (a mensagem do cliente leva os dois, como a entrada da Evolution). */
export async function cardapioDaAvaliacao(db: DrizzleDB): Promise<{ token: string; nomePublico: string | null; aberto: boolean } | null> {
  const [c] = linhas(
    await db.execute(sql`
      select token, nome_publico as "nomePublico", aberto from cardapio_config
       where tenant_id = ${ID_DA_EMPRESA_DE_AVALIACAO}::uuid and id = ${id('cardapio')}::uuid`),
  );
  return c ? { token: String(c.token), nomePublico: c.nomePublico ?? null, aberto: c.aberto !== false } : null;
}
