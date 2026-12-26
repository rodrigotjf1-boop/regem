import { sql } from 'drizzle-orm';
import { contasConferidasLigada } from '../../common/contas-conferidas';
import { dataNoFusoDaLoja } from '../../common/data';
import type { DrizzleDB } from '../../db/drizzle.module';
import { lojaOuUnica, micros } from '../contas-a-pagar/conta-agora';
import { porqueAConferir } from '../contas-a-pagar/contas-na-conversa';
import { centavos, inteiro, linhas, listaPg } from '../contas-a-pagar/contas.comum';
import { categoriaDe, soDoPresidente, type Categoria } from '../contas-a-pagar/contas.regras';
import { textoDoMotivo, type Motivo, type Porque } from '../contas-a-pagar/quem-recebe';
import { ehDaAgenda } from './mister-agenda';
import { ehAvisoDaAgenda } from './mister-avisos-agenda';
import { BOTOES, botoesDoAvisoDasContas, ehDeUmaConta, reaisDe, situacaoDaContaSegurada, venceEm } from './mister-avisos-contas';
import { ehDasContas, podeNasContas } from './mister-contas';
import type { EscopoDoMister } from './mister-ferramentas.service';
import type { CartaoParaVoce } from './mister-para-voce';
import { ehAvisoObrigatorio } from './mister-travas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS CONTAS EM "PARA VOCÊ" (fase C3 de Contas a pagar; decisão do protótipo: área Financeiro, pela identidade da cobrança). A segurada e
// a que pede a conferência esperam aqui quem pode resolver, com os mesmos botões da conversa.
//
//  • UMA CONTA, UM CARTÃO: o pedido do PIN à espera vence o aviso e a conta; o aviso da segurada vence a conta. O aviso obrigatório
//    (o de corte) nunca some.
//  • O "sim" vale para uma conta só: não existe botão que junte duas.
//  • Quem vê é a régua da tela Financeiro › Contas a pagar: a segurada é do presidente; o gerente vê a da loja dele, sem aluguel nem
//    seguro, e sem o valor quando o perfil não mostra valores.

export interface ContaNaEspera {
  id: string;
  versao: string;
  situacao: 'segurada' | 'conferir';
  tituloId: string | null;
  lojaId: string | null;
  fuso: string | null;
  quem: string;
  categoria: Categoria;
  centavos: number | null;
  vencimento: string | null;
  porque: Porque | null;
  motivos: Motivo[];
  fornecedor: string | null;
  telefone: string | null;
  desde: string;
}
/** Quantas a tela lê: as que vencem antes na frente. */
export const CONTAS_NA_TELA = 300;

/** As que esperam ESTA pessoa. Com a conferência desligada, nenhuma. */
export async function lerContasNaEspera(db: DrizzleDB, e: EscopoDoMister): Promise<ContaNaEspera[]> {
  if (!contasConferidasLigada() || !podeNasContas(e)) return [];
  const presidente = e.nivel === 'presidente';
  // O presidente de todas as lojas vê também a que está sem loja.
  const dela = presidente && !e.presa ? sql`` : sql`and l.id = any(${listaPg(e.lojas.map((x) => x.id))}::uuid[])`;
  const lidas = linhas(
    await db.execute(sql`
      select c.id::text as id, c.situacao, c.quem, c.categoria, t.id::text as "tituloId", t.categoria as "tituloCategoria", l.id::text as "lojaId", lj.timezone as fuso,
             t.valor as "tituloValor", c.valor_centavos as "valorCentavos", to_char(coalesce(t.vencimento, c.vencimento), 'YYYY-MM-DD') as vencimento,
             c.porque, c.motivos, f.nome as fornecedor, nullif(btrim(case when r.fornecedor_id is not null then r.telefone else f.telefone end), '') as telefone,
             to_char(coalesce(c.mandada_em, c.criado_em) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as desde,
             ${micros(sql`c.updated_at`)} || '.' || ${micros(sql`t.updated_at`)} as versao
        from conta_pagar c
        left join titulo_financeiro t on t.id = c.titulo_id and t.tenant_id = c.tenant_id
        left join fornecedor f on f.id = c.fornecedor_id and f.tenant_id = c.tenant_id
        left join fornecedor_recebe r on r.fornecedor_id = f.id and r.tenant_id = f.tenant_id
        left join lateral (select ${lojaOuUnica(sql`coalesce(c.unidade_id, t.unidade_id)`, sql`c.tenant_id`)} as id) l on true
        left join unidade lj on lj.id = l.id and lj.tenant_id = c.tenant_id
       where c.tenant_id = ${e.tenantId}::uuid and c.situacao in ('conferir', ${presidente ? 'segurada' : 'conferir'}) and (t.id is null or t.status <> 'cancelado') ${dela}
       order by coalesce(t.vencimento, c.vencimento) nulls last, c.id limit ${CONTAS_NA_TELA}`),
  );
  return lidas
    .map((l): ContaNaEspera => ({
      id: String(l.id), versao: String(l.versao), situacao: l.situacao, tituloId: l.tituloId ?? null, lojaId: l.lojaId ?? null, fuso: l.fuso ?? null, quem: String(l.quem ?? ''),
      // Com o título, vale o que está nele: a mesma régua de `lerConta`, que é quem recusa ou aceita o toque.
      categoria: l.tituloId ? categoriaDe(l.tituloCategoria) : ((l.categoria ?? 'outra') as Categoria),
      centavos: l.tituloId ? centavos(l.tituloValor) : inteiro(l.valorCentavos), vencimento: l.vencimento ?? null, porque: l.porque ?? null, motivos: (l.motivos ?? []) as Motivo[],
      fornecedor: l.fornecedor ?? null, telefone: l.telefone ?? null, desde: String(l.desde),
    }))
    .filter((c) => presidente || !soDoPresidente(c.categoria));
}

// ─────────────────────────────── uma conta, um cartão ───────────────────────────────

const asDuasChaves = (x: { contaId?: unknown; tituloId?: unknown } | null | undefined): string[] => [x?.contaId, x?.tituloId].filter((v): v is string => typeof v === 'string' && v !== '');

/** As contas, e as guias da agenda, com um pedido de PIN de pé: o cartão do pedido é o delas. */
export function contasNoPedido(pedidos: readonly { procedimento: string; parametros?: any }[]): ReadonlySet<string> {
  return new Set(
    pedidos.flatMap((p) => (ehDaAgenda(p.procedimento) ? daGuia(p.parametros?.guiaId) : ehDasContas(p.procedimento) || p.procedimento === 'pagar_conta' ? asDuasChaves(p.parametros) : [])),
  );
}
const daGuia = (id: unknown): string[] => (typeof id === 'string' && id ? [id] : []);
/** O aviso de uma conta, ou de uma guia, que já está no pedido do PIN sai da lista; o obrigatório, nunca. */
export const avisoJaNoPedido = (a: { tipo: string; dados?: any }, noPedido: ReadonlySet<string>): boolean =>
  !ehAvisoObrigatorio(a.tipo) && (ehAvisoDaAgenda(a.tipo) ? daGuia(a.dados?.guia?.id) : ehDeUmaConta(a) ? asDuasChaves(a.dados) : []).some((id) => noPedido.has(id));
/** As que ainda não têm cartão. `comAviso` = as contas com o aviso da segurada aberto nesta lista. */
export const semOutroCartao = (contas: readonly ContaNaEspera[], noPedido: ReadonlySet<string>, comAviso: ReadonlySet<string>): ContaNaEspera[] =>
  contas.filter((c) => !noPedido.has(c.id) && !(c.tituloId && noPedido.has(c.tituloId)) && !(c.situacao === 'segurada' && comAviso.has(c.id)));

// ─────────────────────────────── o cartão ───────────────────────────────

const SEM_VALOR = 'Não li o valor desta conta: ele está no papel.';

/** Os botões são os da conversa: quem toca é conferido de novo, e lançar ou liberar abre o pedido do PIN. */
export function cartaoDaConta(c: ContaNaEspera, e: Pick<EscopoDoMister, 'nivel' | 'verValores'>, agora: Date): CartaoParaVoce {
  const temValor = !!c.centavos;
  const cartao = {
    id: `conta:${c.id}`, fonte: 'conta' as const, situacao: 'espera' as const, area: 'Financeiro' as const, unidadeId: c.lojaId, loja: null, obrigatorio: false, desde: c.desde, ate: c.vencimento, nota: null,
    podeCiente: false, podeAgoraNao: false, podeCalar: false, podeRefazer: false, perguntaSeFezFalta: false,
  };
  const toque = (b: { id: string; titulo: string }) => ({ ...b, nivel: 'toque' as const });
  const juntar = (partes: (string | false | null)[], com: string) => partes.filter((p): p is string => !!p).join(com);
  if (c.situacao === 'segurada') {
    // O mesmo texto do aviso, para a conta que ainda não tem um.
    const s = situacaoDaContaSegurada({
      tenantId: '', lojaId: c.lojaId, loja: null, fuso: c.fuso, id: c.id, versao: c.versao, quem: c.quem, centavos: e.verValores ? c.centavos : null, vencimento: c.vencimento,
      motivos: c.motivos.map((m) => textoDoMotivo(m, e.verValores)), fornecedor: c.fornecedor, telefone: c.telefone, mandou: { nome: null, perfil: null }, pediu: null,
    }, agora);
    return {
      ...cartao, tipo: s.tipo, titulo: s.titulo,
      porque: juntar([s.detalhe, temValor ? 'Liberar pede o seu PIN, e vale só para esta conta.' : SEM_VALOR], '\n\n'),
      semResposta: 'a conta continua segurada, fora das contas a pagar',
      botoes: botoesDoAvisoDasContas({ tipo: s.tipo, dados: { ...s.dados, semValor: !temValor } }, e.nivel).map(toque),
    };
  }
  const linha = juntar([temValor && e.verValores && reaisDe(c.centavos as number), c.vencimento && venceEm(c.vencimento, dataNoFusoDaLoja(agora, c.fuso))], ' · ');
  return {
    ...cartao, tipo: 'conta_conferir', titulo: `Conta para conferir: ${c.quem}`,
    porque: juntar([linha, porqueAConferir(c.porque), temValor ? 'Lançar pede o seu PIN de aprovação.' : SEM_VALOR], '\n\n'),
    semResposta: c.tituloId ? 'a conta continua a conferir' : 'a conta continua fora das contas a pagar',
    botoes: [...(temValor ? [BOTOES.lancar(c.id, c.versao)] : []), BOTOES.verAConta(c.id)].map(toque),
  };
}
