import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { DrizzleDB } from '../../../db/drizzle.module';
import { ID_DA_EMPRESA_DE_AVALIACAO, INSTANCIA_DA_AVALIACAO, PHONE_ID_DA_AVALIACAO } from '../../../common/avaliacao-do-atendente';
import { uuidDeChave } from '../../../common/id-deterministico';
import { agoraEmSaoPaulo, diaDaSemanaDe } from '../../../common/horario-da-data';
import { repetirNoImpasse } from '../../../common/repetir-no-impasse';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A EMPRESA DE AVALIAÇÃO DO ATENDENTE (Q1, A2 — `mockups/regem-avaliacao-atendente.html`, "Como a nota sai", aprovado pelo dono em
// 01/12/2026): uma empresa de verdade no banco da nuvem, criada pelo Regem na primeira rodada — "Avaliação do atendente (DMS)", com
// um cardápio de demonstração, sem número de WhatsApp de verdade (desde 04/12/2026 fala pela API oficial, como a loja real, com um
// número fictício que o transporte reconhece e nunca envia — `PHONE_ID_DA_AVALIACAO`; a instância da Evolution também não existe) e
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
  // O tempo da RETIRADA (a 19ª rodada, 04/12/2026 — C1, ERR-1399): sem ele, "meu pedido de retirada fica pronto quando?" não
  // tinha prazo (o `prazoParaOAcompanhar` usa `tempo_retirada_min` na retirada) e o atendente só tinha "não consigo garantir".
  // A loja real tem 20 min.
  tempoRetiradaMin: 20,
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
  // B19 (ERR-1896, a noite de 22/12/2026): a escolha obrigatória com UMA opção ("Molho", só o da casa) entra sozinha.
  { chave: 'cachorro', codigo: 'AV-CQ', nome: 'Cachorro-quente', categoria: 'Lanches', preco: 16.9, cozinha: true, descricao: 'Pão, duas salsichas, purê de batata, milho, batata palha e o molho da casa.' },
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

const MEIA_HORA = 30;
const hhmmDe = (min: number) => {
  const m = ((min % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

/**
 * A JANELA EM VOLTA DA HORA DA RODADA, em meia hora cheia (horário de São Paulo): abre `antesMin` antes e fecha `depoisMin` depois —
 * `depoisMin` negativo fecha ANTES de agora (a entrega que já encerrou). A janela que passa da meia-noite fica com o "fecha" menor
 * que o "abre" (a madrugada do dia seguinte — a regra do `horario-da-data.ts`, como a loja real: 19:00 às 00:30).
 */
export function janelaEmVolta(agora: Date, antesMin: number, depoisMin: number): { abre: string; fecha: string } {
  const [h, m] = agoraEmSaoPaulo(agora).hhmm.split(':').map(Number);
  const agoraMin = h * 60 + m;
  const abre = Math.floor((agoraMin - antesMin) / MEIA_HORA) * MEIA_HORA;
  const fim = agoraMin + depoisMin;
  const fecha = depoisMin >= 0 ? Math.ceil(fim / MEIA_HORA) * MEIA_HORA : Math.floor(fim / MEIA_HORA) * MEIA_HORA;
  return { abre: hhmmDe(abre), fecha: hhmmDe(fecha) };
}

const semanaCom = (j: { abre: string; fecha: string }) => [0, 1, 2, 3, 4, 5, 6].map((dia) => ({ dia, ativo: true, ...j }));

/**
 * OS HORÁRIOS DE VERDADE DA LOJA DE AVALIAÇÃO (pedido do dono, 04/12/2026 — "todas as possibilidades da loja real"; a 14ª rodada: a
 * semana 00:00–23:59 fazia o atendente dizer "aberta 24 horas" no A8). Como a Mister Burger (entrega 19:00–00:30, retirada até
 * 02:30): horário SEPARADO da entrega e da retirada, a retirada fechando mais tarde. A rodada roda a qualquer hora, então as janelas
 * ficam em volta da hora dela — abrem 3 h antes; a entrega fecha 5 h depois (cobre o agendado do preparo, 3 h depois, mudado para
 * meia hora mais tarde — C11) e a retirada 6 h depois.
 *  • `so_retirada` (a situação B17, a loja real de 04/12: "só retirada agora"): a entrega fechou meia hora atrás; a retirada segue
 *    aberta por mais 2 h.
 */
export function horariosEmVolta(
  agora: Date,
  como: 'aberta' | 'so_retirada',
): { entrega: ReturnType<typeof semanaCom>; retirada: ReturnType<typeof semanaCom> } {
  return como === 'aberta'
    ? { entrega: semanaCom(janelaEmVolta(agora, 180, 300)), retirada: semanaCom(janelaEmVolta(agora, 180, 360)) }
    : { entrega: semanaCom(janelaEmVolta(agora, 300, -30)), retirada: semanaCom(janelaEmVolta(agora, 300, 120)) };
}

/** Fechada hoje (no fuso da operação) e aberta das 10:00 às 23:00 nos outros dias — a situação "loja fechada → agendar" (B11). */
export function horariosFechadaHoje(agora: Date = new Date()): Array<{ dia: number; ativo: boolean; abre: string; fecha: string }> {
  const hoje = diaDaSemanaDe(agoraEmSaoPaulo(agora).dia);
  return [0, 1, 2, 3, 4, 5, 6].filter((d) => d !== hoje).map((dia) => ({ dia, ativo: true, abre: '10:00', fecha: '23:00' }));
}

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];

// O IMPASSE (V93, ERR-1802): cada transação desta empresa é idempotente — grava linhas de id fixo com `on conflict`, ou apaga e
// muda só o que é desta empresa — e nada sai para fora antes do commit; por isso repete quando o Postgres a derruba num impasse
// (40P01) ou numa falha de serialização (`repetirNoImpasse`). No banco do CI as specs rodam juntas, e outra pode estar reaplicando
// uma migration com DDL na mesma tabela (a `chat_ponte` da 366): a rodada não fecha mais como "a empresa de avaliação não ficou
// pronta" por isso.

/**
 * Cria a empresa de avaliação e o cardápio dela (idempotente: cada linha tem id fixo). Volta a semana aberta — a situação da loja
 * fechada muda o horário só enquanto conversa (`definirHorarioDaLoja`).
 */
export async function garantirEmpresaDeAvaliacao(db: DrizzleDB): Promise<void> {
  const t = ID_DA_EMPRESA_DE_AVALIACAO;
  const L = LOJA_DE_AVALIACAO;
  await repetirNoImpasse(() => db.transaction(async (tx) => {
    await tx.execute(sql`insert into empresa (id, nome) values (${t}::uuid, ${L.nome}) on conflict (id) do nothing`);
    await tx.execute(sql`insert into unidade (id, tenant_id, nome) values (${L.unidadeId}::uuid, ${t}::uuid, 'Loja de avaliação') on conflict (id) do nothing`);
    // O Perfil do cliente ligado, como na loja real (ERR-1399): é ele que põe a frase de ciência no resumo (`ciencia-no-pedido.ts`).
    // Sem ele, a rodada da .f107 (31/12/2026) terminou sem a frase aparecer em nenhuma conversa.
    await tx.execute(sql`
      insert into modulo_ativacao (id, tenant_id, modulo, ativo) values (${id('modulo', 'perfil_cliente')}::uuid, ${t}::uuid, 'perfil_cliente', true)
      on conflict do nothing`);
    await tx.execute(sql`insert into colaborador (id, tenant_id, nome) values (${ID_DO_ENTREGADOR_DA_AVALIACAO}::uuid, ${t}::uuid, 'Carlos') on conflict (id) do nothing`);
    for (const c of CATEGORIAS_DA_LOJA)
      await tx.execute(sql`insert into categoria_produto (id, tenant_id, nome) values (${id('categoria', c)}::uuid, ${t}::uuid, ${c}) on conflict (id) do nothing`);
    for (const p of PRODUTOS_DA_LOJA)
      await tx.execute(sql`
        insert into produto (id, tenant_id, codigo, nome, categoria_id, preco_venda, vai_para_producao, controla_estoque, disponivel_cardapio, descricao)
        values (${idDoProduto(p.chave)}::uuid, ${t}::uuid, ${p.codigo}, ${p.nome}, ${id('categoria', p.categoria)}::uuid, ${p.preco.toFixed(2)}::numeric,
                ${p.cozinha}, false, true, ${p.descricao})
        on conflict (id) do nothing`);
    // Os grupos de opções: o refri OBRIGATÓRIO do trio (B3), os adicionais do X-Bacon (B2) e o molho OBRIGATÓRIO com uma opção só
    // do Cachorro-quente (B19 — a opção única entra sozinha, ERR-1896).
    const grupos = [
      { chave: 'trio-refri', produto: 'trio', nome: 'Escolha o refrigerante', min: 1, max: 1, obrigatorio: true, opcoes: [['Coca lata', 0], ['Guaraná lata', 0]] },
      { chave: 'xbacon-adicionais', produto: 'x-bacon', nome: 'Adicionais', min: 0, max: 3, obrigatorio: false, opcoes: [['Bacon extra', 4], ['Cheddar', 3]] },
      { chave: 'cachorro-molho', produto: 'cachorro', nome: 'Molho', min: 1, max: 1, obrigatorio: true, opcoes: [['Molho da casa', 0]] },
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
                                   pagamentos, evolution_instancia, wa_cloud_phone_id, tempo_entrega_min, tempo_retirada_min, provedor, robo_ativo,
                                   nome_publico, horarios, agendado_ativo, agendado_antecedencia_min, agendado_dias)
      values (${id('cardapio')}::uuid, ${t}::uuid, ${L.unidadeId}::uuid, ${L.token}, true, true, 'retirada', true, true, 'bairro', ${L.pedidoMinimo},
              '["entrega","vr"]'::jsonb, ${INSTANCIA_DA_AVALIACAO}, ${PHONE_ID_DA_AVALIACAO}, ${L.tempoEntregaMin}, ${L.tempoRetiradaMin}, 'cloud', true,
              ${L.nomePublico},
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
  }));
  // A descrição vai sempre (os produtos criados antes dela — o `insert … on conflict do nothing` não a põe), numa instrução só.
  const descricoes = sql.join(
    PRODUTOS_DA_LOJA.map((p) => sql`(${idDoProduto(p.chave)}::uuid, ${p.descricao})`),
    sql`, `,
  );
  await db.execute(sql`
    update produto set descricao = v.descricao
      from (values ${descricoes}) as v(id, descricao)
     where produto.id = v.id and produto.tenant_id = ${t}::uuid and produto.descricao is distinct from v.descricao`);
  // O CANAL DA LOJA REAL (pedido do dono, 04/12/2026 — "a avaliação pela API oficial"): a Cloud API da Meta, com o número fictício
  // que o transporte nunca envia (`PHONE_ID_DA_AVALIACAO`). A loja criada antes (na Evolution — o `insert … on conflict do nothing`
  // não muda) passa a ele aqui. A instância da Evolution fica: o transporte dela também não envia nada por ela.
  await db.execute(sql`
    update cardapio_config set provedor = 'cloud', wa_cloud_phone_id = ${PHONE_ID_DA_AVALIACAO}, updated_at = now()
     where tenant_id = ${t}::uuid and id = ${id('cardapio')}::uuid
       and (provedor is distinct from 'cloud' or wa_cloud_phone_id is distinct from ${PHONE_ID_DA_AVALIACAO})`);
  // O tempo da retirada (C1 da 19ª rodada) na loja criada antes dele: o `insert … on conflict do nothing` não o põe.
  await db.execute(sql`
    update cardapio_config set tempo_retirada_min = ${L.tempoRetiradaMin}, updated_at = now()
     where tenant_id = ${t}::uuid and id = ${id('cardapio')}::uuid and tempo_retirada_min is distinct from ${L.tempoRetiradaMin}`);
  await definirHorarioDaLoja(db, 'aberta');
  await garantirChatDaAvaliacao(db);
}

/** A ponte simulada do chat da loja de avaliação (Q9): um `equipamento` do tipo `ponte_chat` de id fixo. */
export const ID_DA_PONTE_DA_AVALIACAO = id('equipamento', 'ponte-do-chat');
/** As duas plataformas "logadas" na ponte simulada — a régua de quem envia pelo canal (`quemRespondePeloCanalNoBanco`). */
const PLATAFORMAS_DA_PONTE = { ifood: { logado: true }, '99food': { logado: true } };

/**
 * O CHAT DO iFOOD E DA 99 NA AVALIAÇÃO (Q9, F2a — 09/12/2026, o protótipo aprovado: "a conversa inteira conferida na avaliação do
 * atendente antes de ir ao ar"). A loja de avaliação ganha o que uma loja com a ponte tem:
 *  - os ajustes do robô com o chat ligado e o ATENDENTE respondendo (`chat_ponte_ligada`, `chat_robo_responde`, `chat_robo_modo`).
 *    A linha nasce com os padrões de fábrica nas outras colunas — os mesmos que os leitores usam sem linha (`l ? l.x !== false :
 *    true`), então o WhatsApp da avaliação não muda;
 *  - uma PONTE SIMULADA: o equipamento `ponte_chat` com as duas plataformas logadas, para a régua de "alguém envia pelo canal"
 *    deixar o atendente responder (sem ela, a resposta vira caso — ERR-382). Ela não tem segredo de pareamento (`segredo_hash`
 *    nulo): nenhum programa entra por ela (`aparelhoDaPonte` recusa), e o token é sorteado e nunca guardado. O que o atendente
 *    "responde" fica na fila de saída (`chat_plataforma_msg`) da empresa de avaliação — nada sai para plataforma nenhuma.
 * O sinal de vida da ponte vale 2 min (`VIVA_POR_MS`): a conversa o renova a cada vez (`renovarPonteDaAvaliacao`). Idempotente.
 */
export async function garantirChatDaAvaliacao(db: DrizzleDB): Promise<void> {
  const t = ID_DA_EMPRESA_DE_AVALIACAO;
  const u = LOJA_DE_AVALIACAO.unidadeId;
  await repetirNoImpasse(() => db.transaction(async (tx) => {
    await tx.execute(sql`
      insert into robo_config (tenant_id, chat_ponte_ligada, chat_robo_responde, chat_robo_modo)
      values (${t}::uuid, true, true, 'atendente')
      on conflict (tenant_id) do update
        set chat_ponte_ligada = true, chat_robo_responde = true, chat_robo_modo = 'atendente', atualizado_em = now()
        where robo_config.chat_ponte_ligada is distinct from true or robo_config.chat_robo_responde is distinct from true
           or robo_config.chat_robo_modo is distinct from 'atendente'`);
    await tx.execute(sql`
      insert into equipamento (id, tenant_id, unidade_id, tipo, nome, token, ativo)
      values (${ID_DA_PONTE_DA_AVALIACAO}::uuid, ${t}::uuid, ${u}::uuid, 'ponte_chat', 'Ponte do chat (avaliação, simulada)', ${randomBytes(24).toString('hex')}, true)
      on conflict (id) do nothing`);
    await tx.execute(sql`
      insert into chat_ponte (equipamento_id, tenant_id, unidade_id, plataformas, papel, visto_em)
      values (${ID_DA_PONTE_DA_AVALIACAO}::uuid, ${t}::uuid, ${u}::uuid, ${JSON.stringify(PLATAFORMAS_DA_PONTE)}::jsonb, 'auto', now())
      on conflict (equipamento_id) do update
        set plataformas = excluded.plataformas, papel = 'auto', pausada_em = null, visto_em = now(), atualizado_em = now()`);
  }));
}

/** O sinal de vida da ponte simulada (a cada vez de uma conversa do chat): sem ele, depois de 2 min ninguém "envia" pelo canal. */
export async function renovarPonteDaAvaliacao(db: DrizzleDB): Promise<void> {
  await db.execute(sql`
    update chat_ponte set visto_em = now(), atualizado_em = now()
     where tenant_id = ${ID_DA_EMPRESA_DE_AVALIACAO}::uuid and equipamento_id = ${ID_DA_PONTE_DA_AVALIACAO}::uuid`);
}

/**
 * O horário da loja de avaliação: aberta (a entrega e a retirada em volta da hora da rodada, cada uma com o seu horário), só a
 * retirada aberta (a situação B17) ou fechada hoje (a situação B11 — o mesmo horário para todos os tipos).
 */
export async function definirHorarioDaLoja(
  db: DrizzleDB,
  como: 'aberta' | 'fechada_hoje' | 'so_retirada',
  agora: Date = new Date(),
): Promise<void> {
  const separados = como === 'fechada_hoje' ? null : horariosEmVolta(agora, como);
  const horarios = separados ? separados.entrega : horariosFechadaHoje(agora);
  const daRetirada = separados ? separados.retirada : horarios;
  // O endereço vai junto (a loja criada antes dele — o `insert … on conflict do nothing` não o põe): o mesmo valor, sempre.
  const e = LOJA_DE_AVALIACAO.endereco;
  await db.execute(sql`
    update cardapio_config set horarios = ${JSON.stringify(horarios)}::jsonb, horario_unico = ${!separados},
           horarios_retirada = ${JSON.stringify(daRetirada)}::jsonb, aberto = true,
           end_rua = ${e.rua}, end_numero = ${e.numero}, end_bairro = ${e.bairro}, end_cidade = ${e.cidade}, end_estado = ${e.estado},
           end_referencia = ${e.referencia}, updated_at = now()
     where tenant_id = ${ID_DA_EMPRESA_DE_AVALIACAO}::uuid and id = ${id('cardapio')}::uuid`);
}

/**
 * A CHUVA DA LOJA DE AVALIAÇÃO (C18, F2b do tempo estimado — mig 561): o "Está chovendo" marcado como o botão do painel marca
 * (`tempo_chuva`, a marca aberta vale 2 h; uma aberta por loja — o índice parcial), só enquanto a situação da chuva conversa; no fim,
 * "Parou de chover" fecha. A rodada que morreu no meio deixa a marca: a limpeza do começo apaga (`TABELAS_DA_RODADA`).
 */
export async function definirChuvaDaLoja(db: DrizzleDB, chovendo: boolean): Promise<void> {
  const t = ID_DA_EMPRESA_DE_AVALIACAO;
  const u = LOJA_DE_AVALIACAO.unidadeId;
  if (chovendo) {
    await db.execute(sql`
      insert into tempo_chuva (tenant_id, unidade_id, ate, fonte)
      values (${t}::uuid, ${u}::uuid, clock_timestamp() + interval '2 hours', 'botao')
      on conflict (unidade_id) where fim is null
      do update set ate = greatest(tempo_chuva.ate, excluded.ate), atualizado_em = clock_timestamp()`);
    return;
  }
  await db.execute(sql`
    update tempo_chuva set fim = clock_timestamp(), fim_motivo = 'parou', atualizado_em = clock_timestamp()
     where tenant_id = ${t}::uuid and unidade_id = ${u}::uuid and fim is null`);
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
 * A VITRINE E OS BENEFÍCIOS DA LOJA DE AVALIAÇÃO (pedido do dono, 04/12/2026 — "adicionar à loja de avaliação todas as possibilidades
 * e ferramentas da loja real"; a Mister Burger tem cashback de 3% sem o frete, fidelidade de 10 pedidos e banners no cardápio). Como
 * as bandeiras: existem só enquanto a rodada conversa — cadastrados no começo (`cadastrarVitrineEBeneficiosDaAvaliacao`) e apagados
 * no fim por qualquer caminho (`apagarVitrineEBeneficiosDaAvaliacao`), com id fixo:
 *  • a Batata com preço de promoção (R$ 12,00 → R$ 9,90) e um banner com a chamada dela (o "tem promoção?" — A14);
 *  • o cashback de 5% sem o frete, válido por 45 dias (o saldo do cliente da A12 nasce no preparo, pelo movimento — o gatilho soma);
 *  • a fidelidade ligada, com o plano "A cada 10 pedidos, um lanche por nossa conta": 100% em três produtos marcados, como o da
 *    loja-piloto (ERR-1977, 25/12/2026 — antes era R$ 20 de desconto, e a rodada não via o prêmio que a loja dá). Os pontos do cliente
 *    da A13 e o prêmio do da B21 nascem no preparo.
 */
export const VITRINE_DA_AVALIACAO = {
  promocao: { produto: 'batata', preco: 9.9 },
  banner: { titulo: 'Batata em promoção', textoTitulo: 'Batata por R$ 9,90', textoChamada: 'Só no cardápio online', imagemRef: 'avaliacao/banner-batata.png' },
  cashback: { percentual: 5, base: 'sem_frete', prazoDias: 45 },
  fidelidade: { nome: 'A cada 10 pedidos, um lanche por nossa conta', meta: 10, percentual: 100, produtos: ['x-bacon', 'x-salada', 'trio'], prazoDias: 30 },
} as const;

export const idDoBannerDaAvaliacao = (): string => id('banner', 'promocao');
export const idDoCashbackDaAvaliacao = (): string => id('cashback-plano', 'valor');
export const idDaFidelidadeDaAvaliacao = (): string => id('fidelidade-plano', 'pedidos');

/** Cadastra (ou volta a deixar como deve ser) a promoção, o banner, o cashback e a fidelidade da loja de avaliação. Idempotente. */
export async function cadastrarVitrineEBeneficiosDaAvaliacao(db: DrizzleDB): Promise<void> {
  const t = ID_DA_EMPRESA_DE_AVALIACAO;
  const V = VITRINE_DA_AVALIACAO;
  await repetirNoImpasse(() => db.transaction(async (tx) => {
    await tx.execute(sql`
      update produto set preco_promocional = ${V.promocao.preco.toFixed(2)}::numeric
       where tenant_id = ${t}::uuid and id = ${idDoProduto(V.promocao.produto)}::uuid`);
    await tx.execute(sql`
      insert into banner (id, tenant_id, imagem_ref, titulo, link, ordem, ativo, texto_titulo, texto_chamada)
      values (${idDoBannerDaAvaliacao()}::uuid, ${t}::uuid, ${V.banner.imagemRef}, ${V.banner.titulo},
              ${`item:${idDoProduto(V.promocao.produto)}`}, 0, true, ${V.banner.textoTitulo}, ${V.banner.textoChamada})
      on conflict (id) do update
         set imagem_ref = excluded.imagem_ref, titulo = excluded.titulo, link = excluded.link, ativo = true,
             texto_titulo = excluded.texto_titulo, texto_chamada = excluded.texto_chamada, aparece_de = null, aparece_ate = null
       where banner.tenant_id = ${t}::uuid`);
    await tx.execute(sql`
      insert into cashback_plano (id, tenant_id, tipo, ativo, status, percentual, base, regras, prazo_resgate_dias)
      values (${idDoCashbackDaAvaliacao()}::uuid, ${t}::uuid, 'valor', true, 'ativo', ${V.cashback.percentual}, ${V.cashback.base}, '[]'::jsonb,
              ${V.cashback.prazoDias})
      on conflict (id) do update
         set tipo = 'valor', ativo = true, status = 'ativo', percentual = excluded.percentual, base = excluded.base,
             prazo_resgate_dias = excluded.prazo_resgate_dias
       where cashback_plano.tenant_id = ${t}::uuid`);
    await tx.execute(sql`
      insert into fidelidade_plano (id, tenant_id, nome, ativo, status, qualificador_tipo, qualificador_ids, pontos_meta, recompensa_tipo,
                                    recompensa_valor, recompensa_produtos, prazo_resgate_dias)
      values (${idDaFidelidadeDaAvaliacao()}::uuid, ${t}::uuid, ${V.fidelidade.nome}, true, 'ativo', 'qualquer', '[]'::jsonb, ${V.fidelidade.meta},
              'percentual_produtos', ${V.fidelidade.percentual}, ${JSON.stringify(V.fidelidade.produtos.map((p) => idDoProduto(p)))}::jsonb,
              ${V.fidelidade.prazoDias})
      on conflict (id) do update
         set nome = excluded.nome, ativo = true, status = 'ativo', qualificador_tipo = 'qualquer', pontos_meta = excluded.pontos_meta,
             recompensa_tipo = excluded.recompensa_tipo, recompensa_valor = excluded.recompensa_valor,
             recompensa_produtos = excluded.recompensa_produtos,
             prazo_resgate_dias = excluded.prazo_resgate_dias
       where fidelidade_plano.tenant_id = ${t}::uuid`);
    await tx.execute(sql`
      update cardapio_config set fidelidade_ativa = true, updated_at = now()
       where tenant_id = ${t}::uuid and id = ${id('cardapio')}::uuid`);
  }));
}

/**
 * Desfaz a vitrine e os benefícios da loja de avaliação (só os ids fixos desta empresa). O plano da fidelidade leva junto os pontos,
 * os prêmios e os ajustes (chave estrangeira em cascata); o saldo de pontos (`fidelidade_cliente`, sem chave) sai por último — apagar
 * um prêmio recalcula esse saldo pelo gatilho. O movimento do cashback fica até a limpeza da próxima rodada (`TABELAS_DA_RODADA`).
 */
export async function apagarVitrineEBeneficiosDaAvaliacao(db: DrizzleDB): Promise<void> {
  const t = ID_DA_EMPRESA_DE_AVALIACAO;
  await repetirNoImpasse(() => db.transaction(async (tx) => {
    await tx.execute(sql`
      update cardapio_config set fidelidade_ativa = false, updated_at = now()
       where tenant_id = ${t}::uuid and id = ${id('cardapio')}::uuid`);
    await tx.execute(sql`delete from fidelidade_plano where tenant_id = ${t}::uuid and id = ${idDaFidelidadeDaAvaliacao()}::uuid`);
    await tx.execute(sql`delete from fidelidade_cliente where tenant_id = ${t}::uuid`);
    await tx.execute(sql`delete from cashback_plano where tenant_id = ${t}::uuid and id = ${idDoCashbackDaAvaliacao()}::uuid`);
    await tx.execute(sql`delete from banner where tenant_id = ${t}::uuid and id = ${idDoBannerDaAvaliacao()}::uuid`);
    await tx.execute(sql`
      update produto set preco_promocional = null
       where tenant_id = ${t}::uuid and id = ${idDoProduto(VITRINE_DA_AVALIACAO.promocao.produto)}::uuid`);
  }));
}

/**
 * O HISTÓRICO DE VENDAS DA LOJA DE AVALIAÇÃO (a 26ª rodada, 05/12/2026 — A10, nota 6, ERR-1459): "qual o lanche mais pedido?" três
 * vezes e o atendente repetiu "não tenho o ranking" e a mesma comparação — a loja de avaliação começava cada rodada SEM vendas, e a
 * busca do atendente vinha sem o `maisPedidos` que a loja real tem (`maisVendidosDoRobo`: os itens das vendas que contam —
 * `comandasQueContam` — dos últimos 30 dias, pelo menos 5 de cada). Seis comandas FECHADAS entre 2 e 12 dias atrás — X-Bacon 14,
 * Trio X-Bacon 9, X-Salada 6 (as bebidas e a batata ficam abaixo do mínimo) —, sem cliente, telefone nem pedido do canal (vendas
 * da loja: entram pela `fechada_em`): não entram nos pedidos de nenhuma situação, no "pedido
 * igual" nem nas conferências (que leem o `pedido_externo`). Ids fixos (de novo = nada); apagadas com o resto no começo da rodada
 * seguinte (`comanda_item` e `comanda` estão em TABELAS_DA_RODADA).
 */
export const HISTORICO_DE_VENDAS_DA_AVALIACAO: ReadonlyArray<{ dias: number; itens: ReadonlyArray<readonly [string, number]> }> = [
  { dias: 2, itens: [['x-bacon', 3], ['coca', 2]] },
  { dias: 3, itens: [['trio', 2], ['x-salada', 1]] },
  { dias: 5, itens: [['x-bacon', 4], ['batata', 1]] },
  { dias: 7, itens: [['trio', 3], ['x-salada', 2], ['guarana', 1]] },
  { dias: 9, itens: [['x-bacon', 4], ['trio', 2], ['x-salada', 1]] },
  { dias: 12, itens: [['x-bacon', 3], ['trio', 2], ['x-salada', 2], ['coca', 1]] },
];

/** Grava o histórico de vendas da loja de avaliação (as comandas fechadas que dão o `maisPedidos`). Idempotente. */
export async function cadastrarHistoricoDeVendasDaAvaliacao(db: DrizzleDB): Promise<void> {
  const t = ID_DA_EMPRESA_DE_AVALIACAO;
  const u = LOJA_DE_AVALIACAO.unidadeId;
  const comandas = HISTORICO_DE_VENDAS_DA_AVALIACAO.map((h, i) => {
    const total = h.itens.reduce((s, [chave, qtd]) => s + Math.round(precoDoProduto(chave) * 100) * qtd, 0) / 100;
    return sql`(${id('historico', 'comanda', String(i))}::uuid, ${t}::uuid, ${u}::uuid, 'fechada', ${total.toFixed(2)}::numeric,
      now() - ${h.dias}::int * interval '1 day' - interval '30 minutes', now() - ${h.dias}::int * interval '1 day')`;
  });
  const itens = HISTORICO_DE_VENDAS_DA_AVALIACAO.flatMap((h, i) =>
    h.itens.map(
      ([chave, qtd], j) =>
        sql`(${id('historico', 'item', String(i), String(j))}::uuid, ${t}::uuid, ${id('historico', 'comanda', String(i))}::uuid,
          ${idDoProduto(chave)}::uuid, ${nomeDoProduto(chave)}, ${qtd}::numeric, ${precoDoProduto(chave).toFixed(2)}::numeric)`,
    ),
  );
  await repetirNoImpasse(() => db.transaction(async (tx) => {
    await tx.execute(sql`
      insert into comanda (id, tenant_id, unidade_id, status, total, aberta_em, fechada_em)
      values ${sql.join(comandas, sql`, `)}
      on conflict (id) do nothing`);
    await tx.execute(sql`
      insert into comanda_item (id, tenant_id, comanda_id, produto_id, descricao, quantidade, preco_unitario)
      values ${sql.join(itens, sql`, `)}
      on conflict (id) do nothing`);
  }));
}

/**
 * O que as conversas deixam, das folhas para a raiz (a chave estrangeira de um pedido manda apagar antes o que aponta para ele).
 * Só tabelas de MOVIMENTO: o cadastro da loja fica.
 */
export const TABELAS_DA_RODADA = [
  // A chuva marcada na C18 (mig 561): a rodada que morreu no meio da conversa dela deixa a marca aberta.
  'tempo_chuva',
  // A conversa gravada pela API oficial (04/12/2026 — a avaliação pelo canal da loja real): o que o cliente simulado mandou, o que o
  // atendente "mandou" (com o wamid de mentira) e a marca da fala do robô.
  'whatsapp_do_robo',
  'whatsapp_mensagem',
  'atendente_turno',
  'atendente_resposta',
  'entregador_aviso',
  // O chat do iFood e da 99 pela ponte simulada (Q9, 09/12/2026): as falas e as respostas da rodada, e o recado à entrega sem
  // entregador (mig 571). A ponte e os ajustes do chat ficam (são o cadastro da loja de avaliação).
  'chat_plataforma_msg',
  'entrega_recado',
  // O pedido sobre os dados que a E7 e a E9 anotam (mig 624): os eventos dele saem juntos.
  'dados_pedido',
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
  // O que a vitrine e os benefícios da rodada deixam (04/12/2026): o vale do cashback, os pontos, prêmios e ajustes da fidelidade e,
  // por último entre eles, o saldo de pontos (apagar um prêmio ou um ajuste recalcula esse saldo pelo gatilho); o uso do cupom.
  'cashback_vale',
  'fidelidade_ponto',
  'fidelidade_resgate',
  'fidelidade_ajuste',
  'fidelidade_cliente',
  'cupom_uso',
  'nota_fiscal',
  'pedido_externo',
  'lancamento_caixa',
  'comanda_item',
  'comanda',
  'cliente_endereco',
  // A frase de ciência só vai a quem ainda não a recebeu: sem apagar a linha, ela só apareceria na primeira rodada.
  'cliente_aviso_perfil',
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

/**
 * A FALA DO CLIENTE SIMULADO NA CONVERSA GRAVADA, como a entrada da API oficial grava (`whatsapp-cloud.service.ts`, `processar`):
 * a conferência dos botões repetidos ("nesta vez" = depois da última mensagem do cliente — `botoes-repetidos.ts`), a reação e o
 * "digitando" leem dela. Sem ela, os botões de uma vez anterior contariam como repetidos e a resposta sairia sem eles — o que a loja
 * real não faz. O `wamid` é a marca da vez (única): gravar de novo não duplica.
 */
export async function gravarFalaDoCliente(db: DrizzleDB, telefone: string, nome: string | null, texto: string, wamid: string): Promise<void> {
  await db.execute(sql`
    insert into whatsapp_mensagem (tenant_id, telefone, direcao, tipo, texto, wamid, nome_contato)
    values (${ID_DA_EMPRESA_DE_AVALIACAO}::uuid, ${telefone}, 'entrada', 'text', ${texto}, ${wamid}, ${nome})
    on conflict do nothing`);
}
