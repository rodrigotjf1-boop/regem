import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { SALDO_DO_TITULO } from '../../common/saldo-do-titulo';
import { centavos, conflito, ehPresidente, inteiro, linhas, lojasVisiveis, naoAchei, proibido, recusar, TEXTOS_DAS_CONTAS, UUID, veAConta, type Executor } from './contas.comum';
import { acoesDaConta, categoriaDe, type Acao, type Base, type Categoria } from './contas.regras';
import type { LinhaDaComparacao, Motivo, OrigemDaConta, Porque, TipoDaCobranca } from './quem-recebe';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CONTA COMO ELA ESTÁ AGORA — uma leitura só, para a gaveta e para toda escrita. Duas tabelas contam a mesma conta: `conta_pagar`
// (a cobrança, quem recebe, a conferência e a prova) e `titulo_financeiro` (a conta a pagar de sempre, que sincroniza com o servidor
// da loja). A que ainda não foi lançada só tem a primeira; a de antes da conferência só tem a segunda. O id que a tela manda pode ser
// o de qualquer uma das duas.

/** O instante em microssegundos, como texto: a data do JavaScript perde os microssegundos, e a comparação falharia. */
export const micros = (coluna: SQL): SQL => sql`coalesce((extract(epoch from ${coluna}) * 1000000)::bigint, 0)::text`;

/**
 * A situação que o título TEM de fato (o mesmo cálculo do Financeiro, FIN-R4-02): a conta que versões antigas deixaram "aberta" mas já
 * coberta pelas baixas conta como paga. O título vem com o apelido `t`.
 */
export const STATUS_DO_TITULO = sql`(case when t.status = 'aberto' and ${SALDO_DO_TITULO} <= 0 then 'pago' else t.status end)`;

/** A loja da conta: a gravada; sem ela, a única da empresa. A coluna vem com o apelido dado. */
export const lojaOuUnica = (coluna: SQL, tenantId: string | SQL): SQL => sql`coalesce(${coluna}, (
  select min(lu.id::text)::uuid from unidade lu where lu.tenant_id = ${tenantId}::uuid and lu.deleted_at is null having count(*) = 1))`;

/** De onde veio o título que não passou pela conferência. */
export function origemDoTitulo(origem: string | null | undefined): OrigemDaConta {
  return origem === 'mister' ? 'foto' : origem === 'recebimento' ? 'recebimento' : origem === 'compra' ? 'compra' : 'digitada';
}

export interface ContaAgora {
  /** O id que a tela usa: o da cobrança ou, sem ela, o do título. */
  id: string;
  contaId: string | null;
  tituloId: string | null;
  /** O que está gravado em `conta_pagar`; nulo = o título ainda não tem a linha da conferência. */
  gravada: 'segurada' | 'conferir' | 'lancada' | 'descartada' | 'desfeita' | null;
  /** `fora` = não é mais conta: descartada, desfeita ou com o título cancelado. */
  base: Base | 'fora';
  lojaId: string | null;
  loja: string | null;
  origem: OrigemDaConta;
  origemId: string | null;
  quem: string;
  descricao: string;
  categoria: Categoria;
  valorCentavos: number | null;
  /** O valor gravado na cobrança, o que foi conferido: diferente do de cima, o título mudou depois. */
  valorConferido: number | null;
  /** O que falta pagar do título (nulo antes de lançar). */
  saldoCentavos: number | null;
  vencimento: string | null;
  recorrencia: string;
  tipo: TipoDaCobranca;
  identidade: string | null;
  codigoDeBarras: string | null;
  linhaDigitavel: string | null;
  banco: string | null;
  recebeNome: string | null;
  recebeCnpj: string | null;
  recebeDocumento: string | null;
  recebePixTipo: string | null;
  /** Cifrada: só a conferência abre. */
  recebePix: string | null;
  recebePixMascara: string | null;
  /** O nome de quem recebe pelo Pix, como está na cobrança. */
  recebePixNome: string | null;
  fornecedorId: string | null;
  fornecedor: string | null;
  achadoPor: string | null;
  quemCobraId: string | null;
  todoMesId: string | null;
  porque: Porque | null;
  motivos: Motivo[];
  comparacao: LinhaDaComparacao[];
  conferidaEm: string | null;
  documentoId: string | null;
  fotoRef: string | null;
  mandada: { por: string | null; nome: string | null; perfil: string | null; em: string | null };
  lancada: { como: string | null; por: string | null; nome: string | null; em: string | null };
  liberada: { por: string | null; nome: string | null; em: string | null; motivo: string | null; liguei: string | null } | null;
  saiu: { por: string | null; nome: string | null; em: string | null; motivo: string | null } | null;
  corte: { avisoEm: string | null; recebidoEm: string | null; aPartirDe: string | null; ultimoDia: string | null } | null;
  tituloStatus: 'aberto' | 'pago' | 'cancelado' | null;
  /** De onde o título nasceu, quem o lançou e quando: o boleto que chega depois da mercadoria fica na conta do recebimento. */
  tituloOrigem: string | null;
  tituloPor: string | null;
  tituloPorNome: string | null;
  tituloEm: string | null;
  /** Já entrou alguma baixa que não foi estornada (a paga e a paga em parte). */
  temBaixa: boolean;
  esperando: { id: string; por: string | null; nome: string | null; em: string | null; onde: string | null } | null;
  /** A linha da conferência acabou de ser criada para um título que não tinha uma, e nada mais mudou nela (`mesmaVersao`). */
  intocada: boolean;
  /** A da tela: a cobrança e o título, juntos. Mudou qualquer um dos dois, mudou a versão. */
  versao: string;
}

/**
 * A conta é a que a pessoa viu? O título de antes da conferência não tem a linha dela, e a tela o mostra com a versão "0.…". Se alguém
 * só abriu a foto no meio, a linha nasceu e nada mais mudou: continua sendo a mesma conta.
 */
export function mesmaVersao(vista: string, agora: Pick<ContaAgora, 'versao' | 'intocada'>): boolean {
  if (vista === agora.versao) return true;
  return agora.intocada && vista.startsWith('0.') && vista.split('.')[1] === agora.versao.split('.')[1];
}

/** Esta pessoa pode fazer isto com a conta agora? Só o presidente poderia → 403; ninguém pode mais → 409, com a situação de agora. */
export function exigirAcao(c: Pick<ContaAgora, 'base' | 'temBaixa'>, u: { categoria: string }, acao: Acao): void {
  const olhando = { base: c.base, temBaixa: c.temBaixa, achadaNoExtrato: true };
  if (acoesDaConta(olhando, u.categoria).includes(acao)) return;
  if (!ehPresidente(u) && acoesDaConta(olhando, 'presidente').includes(acao)) throw proibido(TEXTOS_DAS_CONTAS.soPresidente, 'SO_PRESIDENTE');
  throw conflito(TEXTOS_DAS_CONTAS.mudou, 'CONTA_MUDOU', { situacao: c.base });
}
/** É a conta que a pessoa viu? */
export function exigirVersao(c: Pick<ContaAgora, 'base' | 'versao' | 'intocada'>, vista: string): void {
  if (!mesmaVersao(vista, c)) throw conflito(TEXTOS_DAS_CONTAS.mudou, 'CONTA_MUDOU', { situacao: c.base });
}
/** Sem o valor não há o que lançar: a recusa vem antes do PIN, na tela e na conversa. */
export function exigirValor(c: Pick<ContaAgora, 'valorCentavos'>): void {
  if (!c.valorCentavos) recusar('Falta o valor desta conta. Descarte e lance à mão, com o valor do papel.', 'SEM_VALOR');
}

const iso = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());
const texto = (v: unknown): string | null => (v == null || v === '' ? null : String(v));

/** A conta pelo id dela ou pelo do título. `null` = não existe nesta empresa (ou é conta a receber). */
export async function lerConta(ex: Executor, tenantId: string, id: string): Promise<ContaAgora | null> {
  if (!UUID.test(id)) return null;
  const [l] = linhas(
    await ex.execute(sql`
      with alvo as (
        select c.id as conta_id, c.titulo_id from conta_pagar c
         where c.tenant_id = ${tenantId}::uuid and (c.id = ${id}::uuid or c.titulo_id = ${id}::uuid)
         order by (c.id = ${id}::uuid) desc limit 1
      ), par as (
        select conta_id, titulo_id from alvo
        union all
        select null::uuid, ${id}::uuid where not exists (select 1 from alvo)
      )
      select c.id::text as "contaId", t.id::text as "tituloId", c.situacao as gravada,
             l.id::text as "lojaId", lj.nome as loja,
             c.origem, c.origem_id::text as "origemId", t.origem as "tituloOrigem", t.origem_id::text as "tituloOrigemId",
             c.quem, c.descricao, c.categoria, c.valor_centavos as "valorCentavos", to_char(c.vencimento, 'YYYY-MM-DD') as vencimento, c.recorrencia,
             t.descricao as "tituloDescricao", t.categoria as "tituloCategoria", t.valor as "tituloValor", to_char(t.vencimento, 'YYYY-MM-DD') as "tituloVencimento",
             t.recorrencia as "tituloRecorrencia", t.foto_ref as "tituloFoto", t.created_at as "tituloEm", t.criado_por_id::text as "tituloPor",
             (select nome from colaborador where id = t.criado_por_id and tenant_id = ${tenantId}::uuid) as "tituloPorNome",
             case when t.id is not null then ${SALDO_DO_TITULO} end as saldo,
             case when t.id is not null then ${STATUS_DO_TITULO} end as "tituloStatus",
             exists (select 1 from lancamento_caixa b where b.tenant_id = ${tenantId}::uuid and b.titulo_id = t.id and b.tipo = 'saida' and b.estorno_de is null
                        and not exists (select 1 from lancamento_caixa e where e.tenant_id = b.tenant_id and e.estorno_de = b.id)) as "temBaixa",
             coalesce(c.tipo_cobranca, 'sem_codigo') as tipo, c.identidade, c.codigo_barras as "codigoDeBarras", c.linha_digitavel as "linhaDigitavel", c.banco,
             c.recebe_nome as "recebeNome", c.recebe_cnpj as "recebeCnpj", c.recebe_documento as "recebeDocumento", c.recebe_pix_tipo as "recebePixTipo",
             c.recebe_pix as "recebePix", c.recebe_pix_mascara as "recebePixMascara", c.recebe_pix_nome as "recebePixNome",
             f.id::text as "fornecedorId", f.nome as fornecedor, c.achado_por as "achadoPor", c.quem_cobra_id::text as "quemCobraId", c.todo_mes_id::text as "todoMesId",
             c.porque, c.motivos, c.comparacao, c.conferida_em as "conferidaEm", c.documento_id::text as "documentoId", c.foto_ref as "fotoRef",
             c.mandada_por::text as "mandadaPor", c.mandada_por_nome as "mandadaNome", c.mandada_perfil as "mandadaPerfil", c.mandada_em as "mandadaEm",
             c.lancada_como as "lancadaComo", c.lancada_por::text as "lancadaPor", c.lancada_por_nome as "lancadaNome", c.lancada_em as "lancadaEm",
             c.liberada_por::text as "liberadaPor", c.liberada_por_nome as "liberadaNome", c.liberada_em as "liberadaEm", c.liberada_motivo as "liberadaMotivo", c.liberada_liguei as "liberadaLiguei",
             c.saiu_por::text as "saiuPor", c.saiu_por_nome as "saiuNome", c.saiu_em as "saiuEm", c.saiu_motivo as "saiuMotivo",
             to_char(c.corte_aviso_em, 'YYYY-MM-DD') as "corteAvisoEm", to_char(c.corte_recebido_em, 'YYYY-MM-DD') as "corteRecebidoEm",
             to_char(c.corte_a_partir_de, 'YYYY-MM-DD') as "corteAPartirDe", to_char(c.corte_ultimo_dia, 'YYYY-MM-DD') as "corteUltimoDia",
             e.id::text as "esperandoId", e.ja_paguei_por::text as "esperandoPor", e.ja_paguei_por_nome as "esperandoNome", e.ja_paguei_em as "esperandoEm", e.ja_paguei_onde as "esperandoOnde",
             coalesce(c.criado_em = c.updated_at, false) as intocada,
             ${micros(sql`c.updated_at`)} || '.' || ${micros(sql`t.updated_at`)} as versao
        from par p
        left join conta_pagar c on c.id = p.conta_id and c.tenant_id = ${tenantId}::uuid
        left join titulo_financeiro t on t.id = p.titulo_id and t.tenant_id = ${tenantId}::uuid and t.tipo = 'pagar'
        left join lateral (select ${lojaOuUnica(sql`coalesce(c.unidade_id, t.unidade_id)`, tenantId)} as id) l on true
        left join unidade lj on lj.id = l.id and lj.tenant_id = ${tenantId}::uuid
        left join fornecedor f on f.id = coalesce(c.fornecedor_id, t.fornecedor_id) and f.tenant_id = ${tenantId}::uuid
        left join conta_pagar_baixa e on e.titulo_id = t.id and e.tenant_id = ${tenantId}::uuid and e.situacao = 'esperando'
       where c.id is not null or t.id is not null`),
  );
  return l ? montar(l) : null;
}

/** A conta, se ESTA pessoa a vê. */
export async function procurarConta(ex: Executor, user: AuthUser, unidade: string | null, id: string): Promise<ContaAgora | null> {
  const c = await lerConta(ex, user.tenantId, id);
  return c && veAConta(user, unidade, await lojasVisiveis(ex, user, unidade), c) ? c : null;
}
/** A que ela não vê não existe para ela: a recusa não diz que é de outra loja. */
export async function contaDaPessoa(ex: Executor, user: AuthUser, unidade: string | null, id: string): Promise<ContaAgora> {
  const c = await procurarConta(ex, user, unidade, id);
  if (!c) throw naoAchei(TEXTOS_DAS_CONTAS.naoAchei, 'CONTA_NAO_ENCONTRADA');
  return c;
}

function montar(l: any): ContaAgora {
  const gravada = (l.gravada ?? null) as ContaAgora['gravada'];
  const tituloStatus = (l.tituloStatus ?? null) as ContaAgora['tituloStatus'];
  // O título cancelado (também o que a loja cancelou) tira a conta da lista, esteja ela como estiver.
  const base: ContaAgora['base'] = tituloStatus === 'cancelado' || gravada === 'descartada' || gravada === 'desfeita' ? 'fora'
    : gravada === 'segurada' || gravada === 'conferir' ? gravada
      : !tituloStatus ? 'fora' : tituloStatus === 'pago' ? 'paga' : l.esperandoId ? 'esperando' : 'aberta';
  const temTitulo = !!l.tituloId;
  return {
    id: String(l.contaId ?? l.tituloId),
    contaId: texto(l.contaId),
    tituloId: texto(l.tituloId),
    gravada,
    base,
    lojaId: texto(l.lojaId),
    loja: texto(l.loja),
    origem: (l.origem ?? origemDoTitulo(l.tituloOrigem)) as OrigemDaConta,
    origemId: texto(l.contaId ? l.origemId : l.tituloOrigemId),
    quem: String(l.quem ?? l.fornecedor ?? l.tituloDescricao ?? ''),
    descricao: String((temTitulo ? l.tituloDescricao : null) ?? l.descricao ?? ''),
    // Depois de lançada, vale o que está no título: a categoria e o vencimento podem ter sido corrigidos nele.
    categoria: temTitulo ? categoriaDe(l.tituloCategoria) : ((l.categoria ?? 'outra') as Categoria),
    valorCentavos: temTitulo ? centavos(l.tituloValor) : inteiro(l.valorCentavos),
    valorConferido: inteiro(l.valorCentavos),
    saldoCentavos: temTitulo ? Math.max(0, centavos(l.saldo)) : null,
    vencimento: temTitulo ? texto(l.tituloVencimento) : texto(l.vencimento),
    recorrencia: String((temTitulo ? l.tituloRecorrencia : l.recorrencia) ?? 'nenhuma'),
    tipo: l.tipo as TipoDaCobranca,
    identidade: texto(l.identidade),
    codigoDeBarras: texto(l.codigoDeBarras),
    linhaDigitavel: texto(l.linhaDigitavel),
    banco: texto(l.banco),
    recebeNome: texto(l.recebeNome),
    recebeCnpj: texto(l.recebeCnpj),
    recebeDocumento: texto(l.recebeDocumento),
    recebePixTipo: texto(l.recebePixTipo),
    recebePix: texto(l.recebePix),
    recebePixMascara: texto(l.recebePixMascara),
    recebePixNome: texto(l.recebePixNome),
    fornecedorId: texto(l.fornecedorId),
    fornecedor: texto(l.fornecedor),
    achadoPor: texto(l.achadoPor),
    quemCobraId: texto(l.quemCobraId),
    todoMesId: texto(l.todoMesId),
    porque: (l.porque ?? null) as Porque | null,
    motivos: (l.motivos ?? []) as Motivo[],
    comparacao: (l.comparacao ?? []) as LinhaDaComparacao[],
    conferidaEm: iso(l.conferidaEm),
    documentoId: texto(l.documentoId),
    fotoRef: texto(l.fotoRef ?? l.tituloFoto),
    mandada: l.contaId
      ? { por: texto(l.mandadaPor), nome: texto(l.mandadaNome), perfil: texto(l.mandadaPerfil), em: iso(l.mandadaEm) }
      : { por: texto(l.tituloPor), nome: texto(l.tituloPorNome), perfil: null, em: iso(l.tituloEm) },
    lancada: { como: texto(l.lancadaComo), por: texto(l.lancadaPor), nome: texto(l.lancadaNome), em: iso(l.lancadaEm ?? (l.contaId ? null : l.tituloEm)) },
    liberada: l.liberadaEm ? { por: texto(l.liberadaPor), nome: texto(l.liberadaNome), em: iso(l.liberadaEm), motivo: texto(l.liberadaMotivo), liguei: texto(l.liberadaLiguei) } : null,
    saiu: l.saiuEm ? { por: texto(l.saiuPor), nome: texto(l.saiuNome), em: iso(l.saiuEm), motivo: texto(l.saiuMotivo) } : null,
    corte: l.corteAvisoEm || l.corteRecebidoEm || l.corteAPartirDe
      ? { avisoEm: texto(l.corteAvisoEm), recebidoEm: texto(l.corteRecebidoEm), aPartirDe: texto(l.corteAPartirDe), ultimoDia: texto(l.corteUltimoDia) } : null,
    tituloStatus,
    tituloOrigem: texto(l.tituloOrigem),
    tituloPor: texto(l.tituloPor),
    tituloPorNome: texto(l.tituloPorNome),
    tituloEm: iso(l.tituloEm),
    temBaixa: !!l.temBaixa,
    esperando: l.esperandoId ? { id: String(l.esperandoId), por: texto(l.esperandoPor), nome: texto(l.esperandoNome), em: iso(l.esperandoEm), onde: texto(l.esperandoOnde) } : null,
    intocada: !!l.intocada,
    versao: String(l.versao),
  };
}
