import { somarDias } from '../../common/data';
import { chaveTelefone } from '../../common/telefone-chave';
import type { PratoDoQuadro } from '../lucro-do-prato/quadro-do-lucro';
import { AjustesDoTetoService } from './ajustes-do-teto.service';
import { HOJE, naLoja, type BancoDasCampanhas, type LojaDoTeste, type Saida } from './banco-das-campanhas.teste-spec';
import { CampanhaPinService } from './campanha-pin.service';
import { CampanhasComTetoRotina } from './campanhas.rotina';
import { DecidirPropostaService } from './decidir.service';
import { MandarPropostaService } from './mandar.service';
import { MontarPropostaService } from './montar-proposta.service';
import { prato } from './prato-do-desenho.teste-spec';
import { PropostasService } from './propostas.service';
import { MODELO_DA_PROPOSTA, QuemRecebeService } from './quem-recebe.service';
import { ResultadosService } from './resultados.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O que as provas da proposta semeiam: gente que pediu, a venda de cada dia, o lote que vai sobrar. Os números são os do desenho. O quadro do
// lucro e o calendário têm as provas deles: aqui entram com a resposta pronta.

export type Gente = { id: string; telefone: string };
export type DaGente = { loja?: LojaDoTeste | null; dia?: string; hora?: string; produtoId?: string; canal?: string; saiu?: boolean; t?: string; importada?: boolean };

export type Mandada = { nome: string; loja?: LojaDoTeste | null; dia: string; r: number; p: number; c: number; q: number; sobra?: number | null; t?: string };
/** Os dois anúncios do desenho, como o Liame os manda. */
const DO_MES = { origem: 'plano', inicio: '2027-04-01', fim: '2027-04-30', situacao: 'no_ar', receita_centavos: 0 };
export const NO_INSTAGRAM = { ...DO_MES, nome: 'Praça Duplo, no Instagram', verba_planejada_centavos: 90000, verba_gasta_centavos: 42000, pedidos: 28, link: 'https://liame.example/plano' };
export const NO_GOOGLE = { ...DO_MES, nome: 'Hambúrguer perto de mim, no Google', verba_planejada_centavos: 60000, verba_gasta_centavos: 19800, pedidos: 33, link: 'https://liame.example/plano' };

const PRECO_DO_DESENHO: Record<string, Record<string, number>> = { 'Praça Duplo': { preco_promocional: 29.9 }, 'Batata grande': { preco_venda: 32.9 } };

export class Semente {
  private ultimo = 0;
  constructor(private readonly b: BancoDasCampanhas) {}

  /** Tantas pessoas, cada uma com um pedido. Sem dizer a loja, é a Centro; `null` é o pedido sem loja. */
  async gente(quantas: number, o: DaGente = {}): Promise<Gente[]> {
    const { loja = this.b.centro, dia = '2027-03-30', hora = '18:40', canal = 'cardapio', saiu = false, t = this.b.T, produtoId = null } = o;
    const base = this.ultimo;
    this.ultimo += quantas;
    return this.b.q(
      `with g as materialized (select i, gen_random_uuid() as cliente, gen_random_uuid() as comanda from generate_series(1, $2::int) i),
            c as (insert into cliente (id, tenant_id, nome, telefone, opt_out_marketing, importacao)
                  select cliente, $1::uuid, 'Cliente ' || ($3::int + i), '2198' || lpad(($3::int + i)::text, 7, '0'), $4, case when $9 then '{}'::jsonb end from g returning id, telefone),
            m as (insert into comanda (id, tenant_id, unidade_id, status, total, fechada_em) select comanda, $1::uuid, $5::uuid, 'fechada', 0, $6::timestamptz from g where $8::uuid is not null returning id),
            i as (insert into comanda_item (tenant_id, comanda_id, descricao, produto_id, quantidade) select $1::uuid, comanda, 'Item', $8::uuid, 1 from g where $8::uuid is not null returning id),
            p as (insert into pedido_externo (tenant_id, unidade_id, canal, status, cliente_id, criado_em, comanda_id)
                  select $1::uuid, $5::uuid, $7, 'concluido', cliente, $6::timestamptz + make_interval(secs => i), case when $8::uuid is not null then comanda end from g returning id)
       select c.id, c.telefone from c join g on g.cliente = c.id where (select count(*) from p) >= 0 order by g.i`,
      [t, quantas, base, saiu, loja?.id ?? null, naLoja(dia, hora), canal, produtoId, !!o.importada],
    );
  }

  /** Estas pessoas já receberam uma oferta (uma automática) neste dia. */
  async jaRecebeu(gente: readonly Gente[], dia = '2027-04-09', o: { oferta?: boolean; tipo?: string } = {}): Promise<void> {
    await this.b.q(
      `insert into relacionamento_envio (tenant_id, tipo, chave_telefone, referencia, telefone, dia, oferta, status, enviado_em)
       select $1, $5, x.chave, 'de-antes-' || $3::text, x.tel, $3::date, $4, 'enviado', $6::timestamptz from unnest($2::text[], $7::text[]) as x(tel, chave)`,
      [this.b.T, gente.map((g) => g.telefone), dia, o.oferta ?? true, o.tipo ?? 'aniversario', naLoja(dia, '15:00'), gente.map((g) => chaveTelefone(g.telefone))],
    );
  }
  /** Mandou SAIR para o número da loja. */
  sair = (g: Gente): Promise<unknown> => this.b.novo('marketing_optout', { tenant_id: this.b.T, telefone: `55${g.telefone}` });
  async idade(gente: readonly Gente[], temMais: boolean, em = '2027-04-01'): Promise<void> {
    await this.b.q(`insert into cliente_escolha (tenant_id, cliente_id, escolha, valor, origem, em) select $1, x, 'maior_de_18', $3, 'cardapio_perfil', $4 from unnest($2::uuid[]) x`, [
      this.b.T, gente.map((g) => g.id), temMais, naLoja(em, '12:00'),
    ]);
  }

  /** Os pratos do desenho custam no cadastro o que o quadro do lucro diz deles: a mensagem anuncia o preço que o cardápio cobra. */
  produto = (nome: string, o: Record<string, unknown> = {}): Promise<string> => this.b.novo('produto', { tenant_id: this.b.T, nome, preco_venda: 34.8, ...PRECO_DO_DESENHO[nome], ...o });

  /** A venda do balcão em cada dia, em centavos. */
  async vendas(loja: LojaDoTeste, dias: readonly (readonly [string, number])[]): Promise<void> {
    await this.b.q(
      `insert into comanda (tenant_id, unidade_id, status, total, fechada_em) select $1, $2, 'fechada', x.centavos / 100.0, x.quando from unnest($3::timestamptz[], $4::int[]) as x(quando, centavos)`,
      [this.b.T, loja.id, dias.map(([d]) => naLoja(d, '20:00')), dias.map(([, c]) => c)],
    );
  }
  /** Dez semanas da Loja Centro, com a terça fraca do desenho nas seis últimas. Antes delas a terça vendia bem, e não conta. */
  async aTercaFraca(loja = this.b.centro): Promise<void> {
    const MEDIAS = [624000, 312000, 0, 326000, 348000, 691000, 785000];
    const TERCAS = [226000, 219000, 208000, 215000, 204000, 212000];
    const dias: [string, number][] = [];
    let terca = 0;
    for (let d = somarDias(HOJE, -1); d >= somarDias(HOJE, -70); d = somarDias(d, -1)) {
      const semana = new Date(`${d}T12:00:00Z`).getUTCDay();
      dias.push([d, semana === 2 ? (TERCAS[terca++] ?? 900000) : MEDIAS[semana]]);
    }
    await this.vendas(loja, dias);
  }

  /** 62 kg de batata que vencem em 18/04, numa loja que usa 6 kg por dia: sobram 20. Devolve os produtos que levam batata. */
  async aBatata(loja = this.b.norte, o: { tem?: number; vence?: string; porDia?: number; desde?: number } = {}): Promise<{ item: string; produtoId: string }> {
    const { T } = this.b;
    const item = await this.b.novo('item_estoque', { tenant_id: T, unidade_id: loja.id, nome: 'Batata', unidade_medida: 'kg' });
    await this.b.novo('lote', { tenant_id: T, unidade_id: loja.id, item_id: item, quantidade: o.tem ?? 62, validade: o.vence ?? '2027-04-18', entrada: '2027-04-10' });
    const ficha = await this.b.novo('ficha_tecnica', { tenant_id: T, nome: 'Batata grande' });
    await this.b.novo('ficha_ingrediente', { tenant_id: T, ficha_id: ficha, item_id: item, insumo_nome: 'Batata', quantidade: 0.4, unidade: 'kg' });
    await this.b.q(
      `insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, data, ref_tipo) select $1, $2, $3, 'saida', $4, $5::date - i, 'venda' from generate_series(1, $6::int) i`,
      [T, loja.id, item, o.porDia ?? 6, HOJE, o.desde ?? 56],
    );
    return { item, produtoId: await this.produto('Batata grande', { ficha_id: ficha }) };
  }

  /** Uma campanha que já saiu: `r` receberam e `p` deles pediram; `c` ficaram sem receber e `q` pediram. Quem não pediu a tempo traz um pedido
   *  cancelado e um de nove dias depois: nenhum dos dois conta. */
  async mandada(o: Mandada): Promise<{ id: string; campanha: string }> {
    const { T } = this.b;
    const { t = T, loja = null, r, p, c, q, dia, sobra = null } = o;
    const gente = await this.gente(r + c, { loja: loja ?? this.b.centro, dia: '2027-01-05', t });
    const saiu = naLoja(dia, '18:00');
    const campanha = await this.b.novo('campanha', {
      tenant_id: t, segmento: 'proposta', tipo: 'avulsa', mensagem: o.nome, template_nome: MODELO_DA_PROPOSTA, status: 'concluida', instancia_tipo: 'marketing', total: r, enviados: r, inicia_em: saiu, criado_em: saiu,
    });
    await this.b.q(
      `insert into campanha_envio (campanha_id, tenant_id, cliente_id, telefone, variante, status, enviado_em)
       select $1, $2, x.id, x.tel, 'A', case when x.i <= $5 then 'enviado' else 'controle' end, case when x.i <= $5 then $6::timestamptz + make_interval(secs => x.i) end
         from unnest($3::uuid[], $4::text[]) with ordinality as x(id, tel, i)`,
      [campanha, t, gente.map((g) => g.id), gente.map((g) => g.telefone), r, saiu],
    );
    const pediram = [...gente.slice(0, p), ...gente.slice(r, r + q)].map((g) => g.id);
    const pedido = (ids: string[], dias: number, status: string) =>
      this.b.q(`insert into pedido_externo (tenant_id, unidade_id, canal, status, cliente_id, criado_em) select $1, $2, 'cardapio', $5, x, $3::timestamptz + make_interval(days => $6) from unnest($4::uuid[]) x`, [
        t, (loja ?? this.b.centro).id, saiu, ids, status, dias,
      ]);
    await pedido(pediram, 2, 'concluido');
    const naoPediram = gente.map((g) => g.id).filter((id) => !pediram.includes(id));
    await pedido(naoPediram, 1, 'cancelado');
    await pedido(naoPediram, 9, 'concluido');
    const [{ n }] = await this.b.q(`select coalesce(max(numero), 0) + 1 as n from campanha_proposta where tenant_id = $1`, [t]);
    const id = await this.b.novo('campanha_proposta', {
      tenant_id: t, unidade_id: loja?.id ?? null, numero: n, motivo: 'escrita', situacao: 'marcada', nome: o.nome, mensagem: o.nome, sai_em: saiu, publico: JSON.stringify({ dias: 90 }),
      conta: sobra === null ? null : JSON.stringify({ preco: 2990, cheio: 2990, ingredientes: 1410, embalagem: 190, impostoETaxa: 239, sobra }), campanha_id: campanha, criada_em: saiu, decidida_em: saiu,
    });
    return { id, campanha };
  }
  /** As quatro mandadas do desenho. */
  async asQuatro(): Promise<Record<'carnaval' | 'costela' | 'pascoa' | 'chuva', { id: string; campanha: string }>> {
    const { centro, norte } = this.b;
    return {
      carnaval: await this.mandada({ nome: 'Carnaval em casa', dia: '2027-02-05', r: 290, p: 38, c: 32, q: 2, sobra: 1160 }),
      costela: await this.mandada({ nome: 'Quarta da costela', loja: norte, dia: '2027-03-17', r: 180, p: 14, c: 20, q: 2, sobra: 980 }),
      pascoa: await this.mandada({ nome: 'Combo da Páscoa', dia: '2027-03-25', r: 310, p: 52, c: 34, q: 2, sobra: 1240 }),
      chuva: await this.mandada({ nome: 'Frete grátis na chuva', loja: centro, dia: '2027-04-08', r: 240, p: 31, c: 27, q: 2, sobra: 710 }),
    };
  }

  /** O Liame ligado nesta loja e o resumo do dia que ele mandou, com estes anúncios. */
  async doLiame(loja: LojaDoTeste, itens: readonly Record<string, unknown>[] | null, o: { em?: string; escopos?: string[] } = {}): Promise<void> {
    const { T } = this.b;
    const em = o.em ?? naLoja(HOJE, '06:00');
    const id = await this.b.novo('integracao_token_loja', { tenant_id: T, unidade_id: loja.id, cliente: 'liame', escopos: o.escopos ?? ['marketing.resumo.enviar'], criado_em: naLoja('2027-02-01', '10:00') });
    await this.b.novo('integracao_ligacao', { id, tenant_id: T });
    if (itens)
      await this.b.novo('marketing_resumo', { tenant_id: T, unidade_id: loja.id, cliente: 'liame', tipo: 'dia', periodo_de: HOJE, periodo_ate: HOJE, gerado_em: em, blocos: JSON.stringify({ campanhas: { itens } }) });
  }

  /** O modelo da mensagem, já aprovado pela Meta. */
  modelo = (status = 'aprovado', t = this.b.T): Promise<string> => this.b.novo('whatsapp_template', { tenant_id: t, nome: MODELO_DA_PROPOSTA, idioma: 'pt_BR', corpo: 'Oi, {{1}}! {{2}}', status });
}

export type Pecas = ReturnType<typeof pecas>;
/** Os serviços de verdade, com o WhatsApp, o quadro do lucro e o calendário de mentira. */
export function pecas(
  b: BancoDasCampanhas, o: { pratos?: PratoDoQuadro[]; datas?: any[]; provedor?: 'cloud' | 'evolution'; semNumero?: boolean; porDia?: number | null; falha?: (s: Saida) => Error | null } = {},
) {
  const oficial = (o.provedor ?? 'cloud') === 'cloud';
  const zap = b.zap({ provedor: o.provedor, falha: o.falha });
  const numeros: any = { resolver: async () => (oficial ? { provedor: 'cloud', phoneId: o.semNumero ? null : '1' } : { provedor: 'evolution', instancia: o.semNumero ? null : 'loja-1' }) };
  const cloud: any = { limiteEnvio: async () => (o.porDia == null ? null : { limite: o.porDia }), garantirModeloRelacionamento: jest.fn(), atualizarModelo: jest.fn() };
  const lucro: any = { ler: jest.fn(async () => ({ pratos: o.pratos ?? [] })) };
  const calendario: any = { listarComEfeito: jest.fn(async () => o.datas ?? []) };
  const [teto, auditoria] = [b.teto(), b.auditoria()];
  const quem = new QuemRecebeService(b.db, numeros, teto);
  const propostas = new PropostasService(b.db, quem, teto);
  const montar = new MontarPropostaService(b.db, quem, lucro, calendario);
  const pin = new CampanhaPinService(b.db, auditoria);
  return {
    zap, cloud, lucro, calendario, teto, quem, propostas, montar, pin,
    mandar: new MandarPropostaService(b.db, propostas, quem, teto, zap.campanhas, cloud, pin, auditoria),
    decidir: new DecidirPropostaService(b.db, propostas, montar, auditoria),
    ajustes: new AjustesDoTetoService(b.db, teto, quem, cloud, pin, auditoria),
    rotina: new CampanhasComTetoRotina(b.db, teto, montar),
    resultados: new ResultadosService(b.db),
  };
}

export const PRACA_DUPLO = (produtoId: string) => prato({ produtoId, nome: 'Praça Duplo', cheio: 3480, preco: 2990, ingredientes: 1410, embalagem: 190 });
export const BATATA_GRANDE = (produtoId: string) => prato({ produtoId, nome: 'Batata grande', cheio: 3290, ingredientes: 1520, embalagem: 210, vendeu: 200 });
