import { randomInt, randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { CANCELADO_PELO_CLIENTE } from '../../common/cancelamento-pelo-cliente';
import { chaveTelefone } from '../../common/telefone-chave';
import { MAPA, Meio, linhasDaLimpeza } from './mapa-dos-dados';

/* eslint-disable @typescript-eslint/no-explicit-any */

// UMA LINHA EM CADA TABELA QUE O "APAGAR" TOCA, com o nome, o telefone, a rua e um recado da pessoa em toda coluna que pode levá-los, e uma em
// cada tabela que fica. Lê o catálogo do banco: a tabela que entrar no mapa ganha a linha sozinha, e só pede uma entrada em `PROPRIO` quando
// tem uma lista fechada de valores ou aponta outra tabela.

export type Consulta = (texto: string, valores?: any[]) => Promise<any[]>;

export interface Gente {
  tenantId: string;
  unidadeId: string;
  nome: string;
  /** Como o cadastro guarda, e o MESMO número escrito de outro jeito (com o +55 e sem o 9). */
  telefone: string;
  outroJeito: string;
  rua: string;
}

export interface LinhaSemeada {
  tabela: string;
  chave: Record<string, any>;
}

export interface Semeada extends Gente {
  clienteId: string;
  candidatoId: string;
  pedidoId: string;
  comandaId: string;
  cozinhaId: string;
  pedidoDeDadosId: string;
  /** O cupom que qualquer um usa e o que só ela usa. */
  cupomId: string;
  cupomSoDelaId: string;
  linhas: LinhaSemeada[];
}

const LETRAS = 'abcdefghijlmnoprstuvxz';
const letras = (n: number) => Array.from({ length: n }, () => LETRAS[randomInt(LETRAS.length)]).join('');
const inteiro = () => randomInt(1, 2_000_000_000);
const emDias = (dias: number) => new Date(Date.now() + dias * 86_400_000);

/** Uma pessoa sorteada: o nome, a rua e o número não se repetem no banco, e a busca por eles só acha o que é dela. */
export function novaPessoa(tenantId: string, unidadeId: string, igualA: Partial<Gente> = {}): Gente {
  const fim = `${randomInt(6, 10)}${String(randomInt(0, 10_000_000)).padStart(7, '0')}`;
  return {
    tenantId, unidadeId, nome: `Quitéria ${letras(10)}`, telefone: `119${fim}`, outroJeito: `+55 (11) ${fim.slice(0, 4)}-${fim.slice(4)}`, rua: `Rua ${letras(10)}`, ...igualA,
  };
}

/** Os 8 últimos algarismos do telefone dela e as palavras que só ela tem, para procurar no banco inteiro. */
export const marcasDe = (g: Gente) => ({ palavras: [g.nome.split(' ')[1], g.rua.split(' ')[1]], fim: g.telefone.slice(-8) });

type Contexto = Omit<Semeada, 'linhas'> & { texto: string; campanhaId: string; planoId: string; corridaId: string };

const ITENS = (x: Contexto) => JSON.stringify([{ nome: 'Lanche da casa', quantidade: 1, preco: 20, observacao: x.texto }]);

/** O que a tabela pede: a lista fechada de valores, a tabela que ela aponta e o texto no formato certo. O resto o catálogo diz. */
const PROPRIO: Record<string, (x: Contexto) => Record<string, any>> = {
  // ── quem é, a venda e o pedido
  cliente: (x) => ({ id: x.clienteId, nome: x.nome, telefone: x.telefone }),
  candidato: (x) => ({ id: x.candidatoId, nome: x.nome, telefone: x.telefone, protocolo: letras(8), consentimento_em: emDias(-3), consentimento_versao: '1', expurgo_em: emDias(300) }),
  comanda: (x) => ({ id: x.comandaId, status: 'fechada', motivo_cancelamento: `${CANCELADO_PELO_CLIENTE}: ${x.texto}` }),
  pedido_externo: (x) => ({
    id: x.pedidoId, comanda_id: x.comandaId, cliente_id: x.clienteId, canal: 'cardapio', status: 'concluido', numero: inteiro(), criado_em: emDias(-3), concluido_em: emDias(-3),
    cliente_nome: x.nome, cliente_telefone: x.outroJeito, cliente_telefone2: x.telefone, itens: ITENS(x), motivo_cancelamento: `${CANCELADO_PELO_CLIENTE}: ${x.texto}`,
  }),
  producao_pedido: (x) => ({ id: x.cozinhaId, comanda_id: x.comandaId }),
  dados_pedido: (x) => ({ id: x.pedidoDeDadosId, numero: inteiro(), quem: 'cliente', quer: 'apagar', por_onde: 'whatsapp', pediu_dia: emDias(-1), nome: x.nome }),
  // ── o que anda com o pedido
  entregador_aviso: () => ({ colaborador_id: randomUUID(), origem: 'robo', motivo: 'outro' }),
  encomenda_recorrencia: (x) => ({ itens: ITENS(x) }),
  pedido_avaliacao: (x) => ({ nota: 5, origem: 'pagina', comentario: x.texto }),
  avaliacao_externa: (x) => ({ lugar: 'ifood', nota: 2, texto: x.texto, proposta: x.texto }),
  avaliacao_desculpa: (x) => ({ tentativa: randomUUID(), situacao: 'mandada', texto: x.texto, compensacao: 'nada', valor_centavos: 0, via: 'conversa', dia: '2027-01-13', falha: x.texto }),
  avaliacao_pedida: (x) => ({ resultado: 'falhou', motivo: x.texto }),
  aplicativo_contestacao: (x) => ({ motivo_dito: 'naorecebeu', contestado_em: emDias(-2), valor_centavos: 2000, resposta: 'nao_aceitou', respondido_em: emDias(-1), resposta_motivo: x.texto }),
  atendimento_chamado: (x) => ({ status: 'aberto', decisao: null, nivel_manual: JSON.stringify({ nivel: 2, motivo: x.texto }) }),
  cupom_uso: (x) => ({ cupom_id: x.cupomId }),
  campanha_envio: (x) => ({ campanha_id: x.campanhaId, status: 'falha', erro: x.texto }),
  campanha_gasto: () => ({ mes: '2026-12-01', origem: 'automatica', tipo: 'volta', cobranca: 'marketing', oferta: true, preco_dm: 3217 }),
  relacionamento_envio: (x) => ({ tipo: 'volta', referencia: letras(8), telefone: x.telefone, status: 'falha', motivo: x.texto }),
  // ── a conversa e o papel
  robo_carrinho: () => ({ status: 'registrado' }),
  robo_pausa: () => ({ motivo: 'manual' }),
  chat_plataforma_msg: (x) => ({ canal: 'ifood', direcao: 'entrada', autor: 'cliente', texto: x.texto, estado: 'recebida' }),
  entrega_recado: (x) => ({ canal: 'ifood', texto: x.texto }),
  entrega_fora_corrida_pedido: (x) => ({ corrida_id: x.corridaId }),
  edge_comando: (x) => ({ comando: 'imprimir', dados: JSON.stringify({ pedidoId: x.pedidoId, comandaId: x.comandaId, conteudo: x.texto }) }),
  // ── o benefício
  cashback_movimento: () => ({ tipo: 'valor', delta: 8.4, origem: 'credito' }),
  cashback_saldo: () => ({ tipo: 'pontos' }),
  fidelidade_ponto: (x) => ({ plano_id: x.planoId }),
  fidelidade_ajuste: (x) => ({ plano_id: x.planoId, delta: 3 }),
  fidelidade_resgate: (x) => ({ plano_id: x.planoId }),
  fidelidade_cliente: (x) => ({ plano_id: x.planoId }),
  clube_direito: () => ({ ferramenta: 'surpresa', gatilho: 'campanha', ref: letras(12), forma: 'raspadinha', codigo: letras(32) }),
  cupom_regra: (x) => ({ cupom_id: x.cupomSoDelaId }),
  // ── o pedido de dados e o cadastro
  dados_arquivo: (x) => ({
    pedido_id: x.pedidoDeDadosId, tipo: 'copia', conteudo: Buffer.from(x.texto), mime: 'application/pdf', bytes: 10, vence_em: emDias(7), endereco_hash: letras(20), codigo_hash: letras(20),
  }),
  retirada_cliente: () => ({ situacao: 'bloqueado' }),
  marketing_consentimento: (x) => ({ acao: 'aceite', telefone_chave: chaveTelefone(x.telefone) }),
  cardapio_interacao: (x) => ({ tipo: 'busca', termo: x.nome }),
  cliente_escolha: () => ({ escolha: 'maior_de_18', origem: 'painel' }),
  cliente_aviso_perfil: () => ({ resposta: 'continuou', origem: 'whatsapp' }),
  cliente_declarado: () => ({ chave: 'apelido' }),
  cliente_evento_sensibilidade: () => ({ tipo: 'feriado' }),
  cliente_aniversario: () => ({ dia: 10, mes: 5, informado_em: emDias(-3) }),
  // ── a vaga
  mister_aviso: (x) => ({ tipo: 'candidato_novo', dados: JSON.stringify({ candidatoId: x.candidatoId, nome: x.nome }) }),
  pre_entrevista: () => ({ canal: 'cloud' }),
  candidato_evento: () => ({ tipo: 'anotacao' }),
  candidato_experiencia: () => ({ tipo: 'trabalho', vinculo: 'informal' }),
  candidato_curso: () => ({ situacao: 'concluido' }),
  // ── o que fica
  nota_fiscal: (x) => ({ comanda_id: x.comandaId, serie: 1, numero: inteiro(), status: 'autorizada', xml: x.texto }),
  fiscal_evento: (x) => ({ justificativa: x.texto }),
  marketing_optout: (x) => ({ telefone: x.telefone, cliente_id: x.clienteId }),
  candidato_decisao: (x) => ({ candidato_id: x.candidatoId, candidato_nome: x.nome, telefone: x.telefone, decisao: 'clt_5x2', expurgo_em: emDias(700) }),
  colaborador: (x) => ({ nome: x.nome, telefone: x.telefone }),
};

/** As que vêm antes, porque as outras apontam para elas; e as que ficam, para provar que ficam. */
const PRIMEIRO = ['cliente', 'candidato', 'comanda', 'pedido_externo', 'producao_pedido', 'dados_pedido'];
export const FICAM = ['candidato_decisao', 'colaborador', 'fiscal_evento', 'marketing_optout', 'nota_fiscal'];

interface Coluna {
  tabela: string;
  nome: string;
  tipo: string;
  obrigatoria: boolean;
  padrao: boolean;
  /** Tem lista fechada de valores, aponta outra tabela ou não se repete: só se preenche quando é obrigatória ou está em `PROPRIO`. */
  presa: boolean;
  chave: boolean;
}

const COLUNAS = `
  select c.relname as tabela, a.attname as nome, format_type(a.atttypid, null) as tipo, a.attnotnull as obrigatoria,
         (a.atthasdef or a.attidentity <> '' or a.attgenerated <> '') as padrao,
         (exists (select 1 from pg_constraint k where k.conrelid = c.oid and k.contype in ('c', 'f', 'p', 'u') and a.attnum = any(k.conkey))
          or exists (select 1 from pg_index i where i.indrelid = c.oid and i.indisunique and a.attnum = any(i.indkey))) as presa,
         exists (select 1 from pg_constraint k where k.conrelid = c.oid and k.contype = 'p' and a.attnum = any(k.conkey)) as chave
    from pg_attribute a join pg_class c on c.oid = a.attrelid
   where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
   order by c.relname, a.attnum`;

const E_TEXTO = /^(text|character|citext|jsonb?|bytea)/;

function doTipo(tipo: string, texto: string): any {
  if (tipo.endsWith('[]')) return [texto];
  if (/^jsonb?$/.test(tipo)) return JSON.stringify({ texto });
  if (tipo === 'bytea') return Buffer.from(texto);
  if (E_TEXTO.test(tipo)) return texto;
  if (tipo === 'uuid') return randomUUID();
  if (tipo === 'boolean') return true;
  if (tipo === 'date' || tipo.startsWith('timestamp')) return emDias(-1);
  if (tipo.startsWith('time')) return '12:00';
  return 1;
}

/** O valor da coluna por onde a linha é achada. O telefone vai escrito do outro jeito, para provar que acha assim mesmo; na conversa, como o WhatsApp o manda. */
const doMeio = (meio: Meio, x: Contexto): any => ({
  cadastro: x.clienteId, candidato: x.candidatoId, pedido: x.pedidoId, comanda: x.comandaId, cozinha: x.cozinhaId, telefone: x.outroJeito, chave: chaveTelefone(x.telefone),
  conversa: `${x.tenantId}:${x.outroJeito.replace(/\D/g, '')}:assunto`,
})[meio];

/** O catálogo se lê uma vez: o banco do arquivo de teste não muda de forma no meio. */
let catalogo: Promise<Coluna[]> | null = null;

/** Semeia a pessoa inteira. `on conflict do nothing`: o gatilho do extrato já criou o saldo, e a mesma pessoa pode ser semeada duas vezes. */
export async function semearAPessoa(q: Consulta, g: Gente): Promise<Semeada> {
  const todas = await (catalogo ??= q(COLUNAS) as Promise<Coluna[]>);
  const doMapa = new Map(MAPA.map((l) => [l.tabela, l]));
  const { cupomId, cupomSoDelaId, campanhaId, planoId, corridaId } = await oDaLoja(q, g);
  const x: Contexto = {
    ...g, cupomId, cupomSoDelaId, campanhaId, planoId, corridaId, clienteId: randomUUID(), candidatoId: randomUUID(), pedidoId: randomUUID(), comandaId: randomUUID(), cozinhaId: randomUUID(),
    pedidoDeDadosId: randomUUID(), texto: `${g.nome}, ${g.outroJeito}, ${g.rua}, 731`,
  };

  const linhas: LinhaSemeada[] = [];
  const limpeza = linhasDaLimpeza('cliente', 'candidato').map((l) => l.tabela);
  for (const tabela of [...PRIMEIRO, ...limpeza.filter((t) => !PRIMEIRO.includes(t)), ...FICAM]) {
    const l = doMapa.get(tabela)!;
    const colunas = todas.filter((c) => c.tabela === tabela);
    const valores: Record<string, any> = { ...PROPRIO[tabela]?.(x) };
    for (const [meio, onde] of l.destino === 'fica' ? [] : (Object.entries(l.achar ?? {}) as [Meio, string][])) if (!onde.includes('->>')) valores[onde] ??= doMeio(meio, x);
    for (const c of colunas) {
      if (c.nome in valores) continue;
      const texto = E_TEXTO.test(c.tipo);
      const sairia = l.destino === 'sai' || (l.destino === 'sem_nome' && c.nome in (l.limpar ?? {}));
      if (c.nome === 'tenant_id') valores.tenant_id = x.tenantId;
      else if (c.nome === 'unidade_id') valores.unidade_id = x.unidadeId;
      else if (sairia && !c.presa && (texto || l.limpar?.[c.nome] === 'null')) valores[c.nome] = doTipo(c.tipo, x.texto);
      else if (c.obrigatoria && !c.padrao) valores[c.nome] = doTipo(c.tipo, letras(20));
    }
    const nomes = Object.keys(valores);
    const chave = colunas.filter((c) => c.chave).map((c) => c.nome);
    const r = await q(
      `insert into ${tabela} (${nomes.join(', ')}) values (${nomes.map((_, i) => `$${i + 1}`).join(', ')}) on conflict do nothing returning ${chave.join(', ')}`,
      nomes.map((n) => valores[n]),
    ).catch((e) => Promise.reject(new Error(`semear ${tabela}: ${e.message}`)));
    if (r[0]) linhas.push({ tabela, chave: r[0] });
  }
  return { ...x, linhas };
}

/** O que é da loja e as linhas da pessoa apontam: dois cupons, a campanha, o plano de pontos e a corrida do entregador de fora. */
async function oDaLoja(q: Consulta, g: Gente) {
  const [c1, c2] = await q(`insert into cupom (tenant_id, codigo) values ($1, $2), ($1, $3) returning id`, [g.tenantId, letras(10), letras(10)]);
  const [ca] = await q(`insert into campanha (tenant_id, segmento, mensagem) values ($1, 'todos', 'Oi!') returning id`, [g.tenantId]);
  const [pl] = await q(`insert into fidelidade_plano (tenant_id, nome) values ($1, 'Pontos da casa') returning id`, [g.tenantId]);
  const [co] = await q(
    `insert into entrega_fora_corrida (tenant_id, unidade_id, servico, chave, dia, cotacao_id, aprovado_centavos, centavos, prev_chega_em) values ($1, $2, 'ifood', $3, $4, 'c1', 1120, 1120, $5) returning id`,
    [g.tenantId, g.unidadeId, randomUUID(), '2027-01-13', emDias(-3)],
  );
  return { cupomId: c1.id as string, cupomSoDelaId: c2.id as string, campanhaId: ca.id as string, planoId: pl.id as string, corridaId: co.id as string };
}

/** As linhas de alguém, como estão agora: para provar que ninguém mexeu nelas. */
export async function fotoDasLinhas(q: Consulta, linhas: LinhaSemeada[]): Promise<Record<string, any>> {
  const foto: Record<string, any> = {};
  for (const { tabela, chave } of linhas) {
    const colunas = Object.keys(chave);
    const [l] = await q(`select to_jsonb(t) as linha from ${tabela} t where ${colunas.map((c, i) => `t.${c} = $${i + 1}`).join(' and ')}`, colunas.map((c) => chave[c]));
    foto[tabela] = l?.linha ?? null;
  }
  return foto;
}

/** Quem olha o banco INTEIRO: todas as tabelas, uma sessão só. A tabela que nunca recebeu linha (tamanho zero) não se lê: é a maioria. */
export async function olhoNoBanco(url: string) {
  const c = new Client({ connectionString: url });
  await c.connect();
  await c.query(`
    create function pg_temp.foto() returns jsonb language plpgsql as $f$
    declare t text; vazia boolean; v text; tudo jsonb := '{}';
    begin
      for t, vazia in select c.relname, pg_relation_size(c.oid) = 0 from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' loop
        v := '';
        if not vazia then execute format('select coalesce(md5(string_agg(x::text, ''|'' order by x::text collate "C")), '''') from public.%I x', t) into v; end if;
        tudo := tudo || jsonb_build_object(t, v);
      end loop;
      return tudo;
    end $f$;
    create function pg_temp.onde_esta(palavras text, fim text) returns text[] language plpgsql as $f$
    declare t text; colunas text; n bigint; achou text[] := '{}';
    begin
      for t, colunas in
        select c.relname, string_agg(format(case when a.atttypid = 'bytea'::regtype then 'encode(x.%I, ''escape'')' else 'x.%I::text' end, a.attname), ', ')
          from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
         where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and pg_relation_size(c.oid) > 0 and format_type(a.atttypid, null) ~ '^(text|character|citext|jsonb?|bytea)'
         group by c.relname order by c.relname
      loop
        execute format('select count(*) from (select lower(concat_ws('' '', %s)) as tudo from public.%I x) s
          where s.tudo ~ $1 or regexp_replace(regexp_replace(s.tudo, ''[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}'', '' '', ''g''), ''[^0-9]'', '''', ''g'') like $2', colunas, t)
          into n using palavras, '%' || fim || '%';
        if n > 0 then achou := achou || t; end if;
      end loop;
      return achou;
    end $f$`);
  return {
    /** O resumo de cada tabela do banco: igual antes e depois = nada mudou em lugar nenhum. */
    foto: async (): Promise<Record<string, string>> => (await c.query(`select pg_temp.foto() as f`)).rows[0].f,
    /** As tabelas em que a pessoa ainda aparece: pelo nome, pela rua ou pelo telefone, escrito de qualquer jeito. */
    ondeEsta: async (g: Gente): Promise<string[]> => {
      const { palavras, fim } = marcasDe(g);
      return (await c.query(`select pg_temp.onde_esta($1, $2) as t`, [palavras.join('|'), fim])).rows[0].t;
    },
    fechar: () => c.end(),
  };
}
