import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { caixa90DiasLigado } from '../../common/caixa-90-dias';
import { contratosDaLojaLigado } from '../../common/contratos-da-loja';
import { dataNoFusoDaLoja } from '../../common/data';
import { fusoValido } from '../../common/dia-util';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { lerVendasPorCanal } from '../conciliacao/conciliacao.fontes';
import { ehSuporte } from '../dados-da-loja/dados.comum';
import { diasEntre, somarMeses } from '../vencimento-regras/vencimento-regras';
import { valorDoEstoque } from '../vencimentos/leitor/o-que-a-loja-tem';
import { LeitorService } from '../vencimentos/leitor/leitor.service';
import { mesSugeridoDoIndice, seguroContraALoja, type SeguroContraALoja } from './contas-do-contrato';
import { type EnvioNaTela, envioNaTela } from '../compras-prontas/envio/envio.telas';
import { lerUltimos } from '../compras-prontas/envio/envio.banco';
import { lerContratos, lerQuedas, lerQuedasVistas, lerReajustes, lojasDaPessoa, type LojaDoContrato, type QuedaLida, type Reajuste } from './contratos.banco';
import { type AjusteDosContratos, conflito, ehPresidente, exigirDaLoja, exigirLigada, exigirPresidente, lerAjuste, lerHistoria, linhas, listaPg, naoAchei, TEXTOS, UUID, type Executor } from './contratos.comum';
import { coberturaDoIncendio, gavetaDoContrato, type Gaveta } from './contratos.gavetas';
import { historiaEscrita, type NaHistoria } from './contratos.historia';
import { naOrdem, NOME_DA_SITUACAO, NOME_DO_TIPO, proximaData, situacaoDoContrato, SITUACOES, TIPOS_DE_CONTRATO, type RamoDoServico, type SituacaoDoContrato, type TipoDeContrato } from './contratos.regras';
import { comMaiuscula, contarSituacoes, emReais, falta, faixaDosContratos, oQuePede, lembrarEm, quando, tomDe, type DeFora, type Faixa, type Pedido, type Tom } from './contratos.textos';
import type { Contrato, DadosDoContrato } from './data-que-vale';
import { lerPastas, lerUltimasPastas } from './pasta.banco';
import { comoForam, type PastaQueFoi } from './pasta.como-foi';
import { TIPOS_COM_PASTA } from './pasta.itens';
import { lerDoContrato, lerMandados } from './recados.banco';
import { DO_GERENTE, NOME_DO_RECADO, OPCOES_DA_RESPOSTA, textoDaResposta, type RecadoDoContrato, type Resposta } from './recados.textos';

/** "O que pede você" mostra os que mais apertam; os outros estão na lista, com a situação. */
const NO_ALTO = 6;
const TETO_DOS_FORNECEDORES = 500;

export interface ContratoNaLista {
  id: string;
  nome: string;
  tipo: TipoDeContrato;
  tipoNome: string;
  loja: string;
  comQuem: string | null;
  /** "Acaba na segunda, 15/02". */
  quando: string;
  /** "Em 17 dias", quando há um dia. */
  falta: string | null;
  porMes: string | null;
  situacao: SituacaoDoContrato;
  situacaoNome: string;
  tom: Tom;
}
export type ContratosNaTela =
  | { ligada: false }
  | {
      ligada: true;
      presidente: boolean;
      loja: string;
      faixa: Faixa | null;
      pede: Pedido[];
      proximas: { contratoId: string; nome: string; quando: string; falta: string }[];
      situacoes: { valor: SituacaoDoContrato; nome: string; quantos: number }[];
      tipos: { valor: TipoDeContrato; nome: string }[];
      contratos: ContratoNaLista[];
      /** Quantos já acabaram para a loja: a tela oferece "Ver os que acabaram". */
      encerrados: number;
    };

/** O que os diálogos da gaveta mostram ou já trazem preenchido. Só do presidente. */
export interface ParaPreencher {
  nome: string;
  ramo: RamoDoServico | null;
  comQuem: string | null;
  fornecedorId: string | null;
  valorCentavos: number | null;
  diaDoMes: number | null;
  comecaEm: string | null;
  acabaEm: string | null;
  dados: DadosDoContrato;
  indice: string | null;
  mesDoReajuste: number | null;
  /** O que o papel diz da data que falta conferir. */
  conferir: { dia: string; outroDia: string | null; onde: string | null; trecho: string | null } | null;
  /** O papel em Vencimentos, para abrir. */
  papel: { id: string; temArquivo: boolean } | null;
  /** Do aluguel: o mês do boleto, o valor de antes e até que mês costuma ir o índice. */
  boleto: { mes: string; baseCentavos: number | null; indiceMes: string } | null;
  reajusteId: string | null;
  respostas: typeof OPCOES_DA_RESPOSTA | null;
}
/** Um recado deste contrato, com o que foi feito dele. */
export interface RecadoDaGaveta {
  qual: RecadoDoContrato;
  /** "As perguntas ao corretor". */
  nome: string;
  /** O dia em que ele volta a pedir, se ninguém responder. Nulo: não foi, já responderam ou o dia passou. */
  lembroEm: string | null;
  envio: EnvioNaTela;
}
export interface DetalheDoContrato {
  id: string;
  versao: number;
  nome: string;
  tipo: TipoDeContrato;
  loja: string;
  lojaId: string | null;
  hoje: string;
  situacao: SituacaoDoContrato;
  situacaoNome: string;
  encerrado: boolean;
  gaveta: Gaveta;
  historia: NaHistoria[];
  /** Os recados que alguém mandou daqui, do mais novo para o mais antigo. */
  recados: RecadoDaGaveta[];
  /** As pastas que foram ao advogado, da mais nova para a mais antiga. Só do presidente. */
  pastas: PastaQueFoi[];
  /** As quedas que a gaveta mostra, com o id de cada uma: quem anotou errado tira. */
  quedas: QuedaLida[];
  /** As que o Regem viu, deste mês e do passado, e ninguém anotou ainda: a janela já as traz com a hora. */
  vistas: QuedaLida[];
  preencher: ParaPreencher | null;
}

/** Uma linha da lista, para quem está olhando. */
export function contratoNaLista(c: Contrato, presidente: boolean): ContratoNaLista {
  const s = situacaoDoContrato(c, c.hoje);
  const p = proximaData(c, c.hoje);
  return {
    id: c.id,
    nome: c.nome,
    tipo: c.tipo,
    tipoNome: NOME_DO_TIPO[c.tipo],
    loja: c.loja,
    comQuem: c.comQuem,
    quando: quando(p, c.hoje),
    falta: p.dia ? comMaiuscula(falta(p.dia, c.hoje)) : null,
    porMes: !presidente ? 'Só o presidente vê' : c.valorCentavos ? emReais(c.valorCentavos) : null,
    situacao: s,
    situacaoNome: NOME_DA_SITUACAO[s],
    tom: tomDe(s),
  };
}

/** O que cada contrato tem além da linha dele. */
interface AMais extends DeFora {
  seguro: (SeguroContraALoja & { estoqueCentavos: number | null }) | null;
  reajuste: Reajuste | null;
}

/**
 * OS CONTRATOS DA LOJA, SÓ A LEITURA (CX-10 a CX-13): a lista com o que pede a pessoa, e a gaveta de cada um. O que vale de cada contrato quem diz é
 * `contratos.banco.ts`; a situação, `contratos.regras.ts`; a frase, `contratos.textos.ts` e `contratos.gavetas.ts`. O gerente recebe só o que é dele
 * e sem valor: o que não é nem chega aqui.
 */
@Injectable()
export class ContratosDaLojaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly leitor: LeitorService,
  ) {}

  /** Desligada, ou para o suporte da DMS, a parte não aparece: Vencimentos continua como é. */
  async listar(user: AuthUser, unidade: string | null, agora = new Date()): Promise<ContratosNaTela> {
    if (!contratosDaLojaLigado() || ehSuporte(user)) return { ligada: false };
    const lojas = await lojasDaPessoa(this.db, user, unidade, agora);
    const presidente = ehPresidente(user);
    const todos = await lerContratos(this.db, this.leitor, user, lojas, { comEncerrados: true });
    const L = this.emOrdem(todos.filter((c) => !c.encerradoEm));
    const { ajuste } = await lerAjuste(this.db, user.tenantId);
    const aMais = await this.juntar(user, L, lojas, ajuste);
    const datas = L.map((c) => ({ c, p: proximaData(c, c.hoje) }))
      .filter((x) => x.p.dia && x.p.dia >= x.c.hoje)
      .sort((a, b) => (a.p.dia! < b.p.dia! ? -1 : a.p.dia! > b.p.dia! ? 1 : 0));
    const quantos = contarSituacoes(L);
    const tipos = new Set(L.map((c) => c.tipo));
    return {
      ligada: true,
      presidente,
      loja: lojas.length === 1 ? lojas[0].nome : 'Todas as lojas',
      faixa: faixaDosContratos(L, presidente),
      pede: L.flatMap((c) => oQuePede(c, presidente, aMais.get(c.id)!) ?? []).slice(0, NO_ALTO),
      proximas: datas.map(({ c, p }) => ({ contratoId: c.id, nome: c.nome, quando: quando(p, c.hoje), falta: comMaiuscula(falta(p.dia!, c.hoje)) })),
      situacoes: SITUACOES.map((s) => ({ valor: s, nome: NOME_DA_SITUACAO[s], quantos: quantos[s] })),
      tipos: TIPOS_DE_CONTRATO.filter((t) => tipos.has(t)).map((t) => ({ valor: t, nome: NOME_DO_TIPO[t] })),
      contratos: L.map((c) => contratoNaLista(c, presidente)),
      encerrados: todos.length - L.length,
    };
  }

  /** Os que já acabaram para a loja, do mais novo para o mais antigo. */
  async encerrados(user: AuthUser, unidade: string | null): Promise<ContratoNaLista[]> {
    exigirLigada();
    exigirDaLoja(user);
    const lojas = await lojasDaPessoa(this.db, user, unidade);
    const L = (await lerContratos(this.db, this.leitor, user, lojas, { comEncerrados: true })).filter((c) => c.encerradoEm);
    return L.sort((a, b) => (a.encerradoEm! < b.encerradoEm! ? 1 : -1)).map((c) => contratoNaLista(c, ehPresidente(user)));
  }

  async detalhe(user: AuthUser, unidade: string | null, id: string, agora = new Date()): Promise<DetalheDoContrato> {
    exigirLigada();
    exigirDaLoja(user);
    const lojas = await lojasDaPessoa(this.db, user, unidade, agora);
    const c = await this.achar(this.db, user, lojas, id);
    const presidente = ehPresidente(user);
    const { ajuste } = await lerAjuste(this.db, user.tenantId);
    const x = (await this.juntar(user, [c], lojas, ajuste)).get(c.id)!;
    const quedas = c.ramo === 'internet' ? await this.quedasDoMes(this.db, user.tenantId, c) : null;
    // O contrato que não diz a loja só tem quedas vistas quando a empresa tem uma loja só.
    const daQueda = lojas.find((l) => l.id === c.lojaId) ?? (!c.lojaId && lojas.length === 1 ? lojas[0] : null);
    const vistas = quedas && daQueda && !c.encerradoEm ? await lerQuedasVistas(this.db, user.tenantId, c.id, daQueda, somarMeses(`${c.hoje.slice(0, 7)}-01`, -1)) : [];
    const situacao = situacaoDoContrato(c, c.hoje);
    const fuso = (lojas.find((l) => l.id === c.lojaId) ?? lojas[0])?.fuso ?? null;
    return {
      id: c.id,
      versao: c.versao,
      nome: c.nome,
      tipo: c.tipo,
      loja: c.loja,
      lojaId: c.lojaId,
      hoje: c.hoje,
      situacao,
      situacaoNome: c.encerradoEm ? 'Acabou para a loja' : NOME_DA_SITUACAO[situacao],
      encerrado: !!c.encerradoEm,
      gaveta: gavetaDoContrato(c, { presidente, reajuste: x.reajuste, seguro: x.seguro, quedas, vistas: vistas.length, ultimaVisita: c.ramo === 'pragas' ? await this.ultimaVisita(user, c) : null }),
      historia: historiaEscrita(await lerHistoria(this.db, user.tenantId, c.id), fuso, c.hoje),
      recados: c.versao ? await this.recados(user, c, lojas, agora) : [],
      pastas: presidente && TIPOS_COM_PASTA.has(c.tipo) ? await comoForam(this.db, user.tenantId, await lerPastas(this.db, user.tenantId, c.id), fuso, c.hoje) : [],
      quedas: quedas?.lista ?? [],
      vistas,
      preencher: presidente ? this.preencher(c, x.reajuste) : null,
    };
  }

  /** O contrato que a pessoa vê, ou 404: o que não é dela responde como o que não existe. */
  async achar(ex: Executor, user: AuthUser, lojas: readonly LojaDoContrato[], id: string): Promise<Contrato> {
    const [c] = UUID.test(id) ? await lerContratos(ex, this.leitor, user, lojas, { id: id.toLowerCase(), comEncerrados: true }) : [];
    if (!c) throw naoAchei(TEXTOS.naoAchei, 'CONTRATO_NAO_ENCONTRADO');
    return c;
  }

  /** Todos os contratos em uso da empresa, para saber de qual deles é cada pagamento. Só quem monta a pasta do presidente chama. */
  async todosDaEmpresa(user: AuthUser, agora = new Date()): Promise<Contrato[]> {
    exigirPresidente(user);
    return lerContratos(this.db, this.leitor, user, await lojasDaPessoa(this.db, user, null, agora));
  }

  /** As quedas deste mês; sem nenhuma, as do mês passado, que ainda dá para pedir. */
  async quedasDoMes(ex: Executor, tenantId: string, c: Contrato): Promise<{ mes: string; lista: QuedaLida[] }> {
    const este = `${c.hoje.slice(0, 7)}-01`;
    const passado = somarMeses(este, -1);
    const L = await lerQuedas(ex, tenantId, c.id, passado, c.hoje);
    const deste = L.filter((q) => q.dia >= este);
    const lista = deste.length ? deste : L;
    return { mes: deste.length || !L.length ? este : passado, lista };
  }

  /** As lojas, os fornecedores e os tipos, para os formulários. Só do presidente: é ele quem guarda e muda. */
  async opcoes(user: AuthUser, unidade: string | null) {
    exigirLigada();
    exigirPresidente(user);
    const lojas = await lojasDaPessoa(this.db, user, unidade);
    const fornecedores = linhas(
      await this.db.execute(sql`
        select id::text as id, nome from fornecedor where tenant_id = ${user.tenantId}::uuid and deleted_at is null order by lower(nome), id limit ${TETO_DOS_FORNECEDORES}`),
    ).map((f) => ({ id: String(f.id), nome: String(f.nome) }));
    return { lojas: lojas.map((l) => ({ id: l.id, nome: l.nome, hoje: l.hoje })), fornecedores, caixaLigado: caixa90DiasLigado() };
  }

  /**
   * Para a conta de um mês da proposta: quanto cada aplicativo vendeu no último mês inteiro, pela mesma leitura da conciliação. É só a sugestão do
   * campo: o que vale é o que a pessoa escreve.
   */
  async vendasPorAplicativo(user: AuthUser, unidade: string | null, id: string): Promise<{ mes: string; vendas: { nome: string; centavos: number }[] }> {
    exigirLigada();
    exigirPresidente(user);
    const lojas = await lojasDaPessoa(this.db, user, unidade);
    const c = await this.achar(this.db, user, lojas, id);
    const mes = somarMeses(`${c.hoje.slice(0, 7)}-01`, -1);
    const soma = new Map<string, number>();
    for (const v of await lerVendasPorCanal(this.db, user.tenantId, mes, ultimoDia(mes)))
      if (!c.lojaId || v.unidadeId === c.lojaId) soma.set(v.plataforma, (soma.get(v.plataforma) ?? 0) + v.centavos);
    return { mes, vendas: [...soma].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([p, centavos]) => ({ nome: NOME_DO_APLICATIVO[p] ?? p, centavos })) };
  }

  /** O texto da resposta à proposta, para copiar e responder no Portal. */
  async resposta(user: AuthUser, unidade: string | null, id: string, qual: Resposta): Promise<{ texto: string }> {
    exigirLigada();
    exigirPresidente(user);
    const c = await this.achar(this.db, user, await lojasDaPessoa(this.db, user, unidade), id);
    if (c.tipo !== 'proposta') throw conflito(TEXTOS.naoCabe, 'NAO_CABE');
    return { texto: textoDaResposta(qual, c) };
  }

  // ─────────────────────────────────────────────── as peças ─────────────────────────────

  /** Cada loja tem o dia dela: a ordem usa o de cada contrato, que só difere na virada do dia. */
  private emOrdem(L: Contrato[]): Contrato[] {
    return L.length ? naOrdem(L, L.reduce((m, c) => (c.hoje > m ? c.hoje : m), L[0].hoje)) : [];
  }

  /** O que cada contrato tem a mais, lido de uma vez para a lista inteira. */
  async juntar(user: AuthUser, L: readonly Contrato[], lojas: readonly LojaDoContrato[], ajuste: AjusteDosContratos): Promise<Map<string, AMais>> {
    const presidente = ehPresidente(user);
    const reajustes = presidente ? await lerReajustes(this.db, user.tenantId, L.filter((c) => c.tipo === 'aluguel').map((c) => c.id)) : new Map<string, Reajuste>();
    const quedas = await this.contarQuedas(user.tenantId, L.filter((c) => c.ramo === 'internet'));
    const mandados = await lerMandados(this.db, user.tenantId, L.filter((c) => c.versao).map((c) => c.id));
    const pastas = await this.ultimasPastas(user, presidente ? L : [], lojas);
    const estoques = new Map<string, number | null>();
    const de = new Map<string, AMais>();
    for (const c of L) {
      const reajuste = reajustes.get(c.id) ?? null;
      const noDiaDaLoja = (em: Date) => dataNoFusoDaLoja(em, fusoValido((lojas.find((l) => l.id === c.lojaId) ?? lojas[0])?.fuso ?? null));
      de.set(c.id, {
        seguro: presidente && c.tipo === 'seguro' ? await this.seguroContraOQueTem(this.db, user.tenantId, c, lojas, estoques) : null,
        reajuste,
        // O boleto do mês do reajuste, enquanto ninguém o conferiu (CX-12).
        conferirBoleto:
          presidente && ajuste.conferirReajuste && c.tipo === 'aluguel' && c.mesDoReajuste === Number(c.hoje.slice(5, 7)) && reajuste?.mes.slice(0, 7) !== c.hoje.slice(0, 7) &&
          (!c.comecaEm || diasEntre(c.comecaEm, c.hoje) > 300),
        quedas: quedas.get(c.id) ?? null,
        pasta: pastas.get(c.id) ?? null,
        mandados: mandados
          .filter((m) => m.contratoId === c.id)
          .map((m) => ({ qual: m.qual, sobre: m.sobre, dia: noDiaDaLoja(m.em), respondeu: m.respondidoEm && noDiaDaLoja(m.respondidoEm), porMensagem: m.porMensagem })),
      });
    }
    return de;
  }

  /** O seguro contra o que a loja tem hoje. O contrato de todas as lojas soma o estoque de cada uma; faltou o de uma, falta o de todas. */
  async seguroContraOQueTem(ex: Executor, tenantId: string, c: Contrato, lojas: readonly LojaDoContrato[], lidos = new Map<string, number | null>()): Promise<NonNullable<AMais['seguro']>> {
    const quais = c.lojaId ? [c.lojaId] : lojas.map((l) => l.id);
    for (const id of quais) if (!lidos.has(id)) lidos.set(id, emCentavos(await valorDoEstoque(ex, tenantId, id)));
    const valores = quais.map((id) => lidos.get(id) ?? null);
    const estoqueCentavos = valores.length && valores.every((v) => v !== null) ? valores.reduce<number>((s, v) => s + v!, 0) : null;
    return { ...seguroContraALoja({ estoqueCentavos, equipamentosCentavos: c.dados.equipamentosCentavos ?? null, cobreCentavos: coberturaDoIncendio(c) }), estoqueCentavos };
  }

  /** O gerente vê os recados que ele mesmo pode mandar: os outros falam do que é só do presidente. */
  private async recados(user: AuthUser, c: Contrato, lojas: readonly LojaDoContrato[], agora: Date): Promise<RecadoDaGaveta[]> {
    const L = (await lerDoContrato(this.db, user.tenantId, c.id)).filter((r) => ehPresidente(user) || DO_GERENTE.has(r.qual));
    const envios = await lerUltimos(this.db, user.tenantId, L.map((r) => r.rascunhoId));
    const fuso = (lojas.find((l) => l.id === c.lojaId) ?? lojas[0])?.fuso ?? null;
    return L.flatMap((r) => {
      const e = envios.get(r.rascunhoId);
      if (!e) return [];
      const volta = e.situacao === 'mandado' && !e.respondidoEm ? lembrarEm(dataNoFusoDaLoja(new Date(e.reservadoEm), fusoValido(fuso))) : null;
      return [{ qual: r.qual, nome: comMaiuscula(NOME_DO_RECADO[r.qual]), lembroEm: volta && volta > c.hoje ? volta : null, envio: envioNaTela(e, { fuso }, agora, true) }];
    });
  }

  /** A última pasta de cada contrato que foi mesmo ao advogado, e se ele já abriu. */
  private async ultimasPastas(user: AuthUser, L: readonly Contrato[], lojas: readonly LojaDoContrato[]): Promise<Map<string, { dia: string; abriu: boolean }>> {
    const com = L.filter((c) => TIPOS_COM_PASTA.has(c.tipo));
    const de = new Map<string, { dia: string; abriu: boolean }>();
    if (!com.length) return de;
    const gravadas = await lerUltimasPastas(this.db, user.tenantId, com.map((c) => c.id));
    for (const c of com) {
      const dele = gravadas.filter((p) => p.contratoId === c.id);
      if (!dele.length) continue;
      const [p] = await comoForam(this.db, user.tenantId, dele, (lojas.find((l) => l.id === c.lojaId) ?? lojas[0])?.fuso ?? null, c.hoje);
      if (p.foi && (p.vale || p.abriu)) de.set(c.id, { dia: p.dia, abriu: p.abriu });
    }
    return de;
  }

  /** Quantas quedas cada internet teve neste mês; sem nenhuma, no mês passado. */
  private async contarQuedas(tenantId: string, L: readonly Contrato[]): Promise<Map<string, { quantas: number; mes: string }>> {
    const com = L.filter((c) => c.versao);
    if (!com.length) return new Map();
    const r = linhas(
      await this.db.execute(sql`
        select contrato_id::text as contrato, date_trunc('month', dia)::date::text as mes, count(*)::int as quantas from contrato_loja_queda
         where tenant_id = ${tenantId}::uuid and contrato_id = any(${listaPg(com.map((c) => c.id))}::uuid[]) and tirada_em is null
         group by 1, 2 order by 1, 2 desc`),
    );
    const de = new Map<string, { quantas: number; mes: string }>();
    for (const c of com) {
      const este = `${c.hoje.slice(0, 7)}-01`;
      const dela = r.find((l) => l.contrato === c.id && l.mes >= somarMeses(este, -1) && l.mes <= este);
      if (dela) de.set(c.id, { quantas: Number(dela.quantas), mes: dela.mes });
    }
    return de;
  }

  /** O dia do último papel de controle de pragas desta loja que a pessoa vê em Vencimentos. */
  private async ultimaVisita(user: AuthUser, c: Contrato): Promise<string | null> {
    if (!c.lojaId) return null;
    const [p] = linhas(
      await this.db.execute(sql`
        select p.criado_em as em, u.timezone as fuso
          from vencimento_papel p join unidade u on u.id = p.unidade_id and u.tenant_id = p.tenant_id
         where p.tenant_id = ${user.tenantId}::uuid and p.unidade_id = ${c.lojaId}::uuid and p.tipo = 'pragas' and p.situacao = 'guardado' and p.apagado_em is null
           ${ehPresidente(user) ? sql`` : sql`and p.quem_abre = 'loja'`}
         order by p.criado_em desc limit 1`),
    );
    return p ? dataNoFusoDaLoja(new Date(p.em), fusoValido(p.fuso)) : null;
  }

  private preencher(c: Contrato, reajuste: Reajuste | null): ParaPreencher {
    const mes = c.hoje.slice(0, 7);
    const f = c.doPapel.fim;
    return {
      nome: c.nome,
      ramo: c.ramo,
      comQuem: c.comQuem,
      fornecedorId: c.fornecedorId,
      valorCentavos: c.valorCentavos,
      diaDoMes: c.diaDoMes,
      comecaEm: c.comecaEm,
      acabaEm: c.acabaEm,
      dados: c.dados,
      indice: c.indice,
      mesDoReajuste: c.mesDoReajuste,
      conferir: f && !c.conferido ? { dia: f.dia, outroDia: f.outroDia, onde: f.onde, trecho: f.trecho } : null,
      papel: c.papel ? { id: c.papel.id, temArquivo: c.papel.temArquivo } : null,
      boleto: c.tipo === 'aluguel' ? { mes, baseCentavos: c.valorCentavos, indiceMes: mesSugeridoDoIndice(mes) } : null,
      reajusteId: reajuste?.id ?? null,
      respostas: c.tipo === 'proposta' ? OPCOES_DA_RESPOSTA : null,
    };
  }
}

const emCentavos = (reais: number | null): number | null => (reais === null ? null : Math.round(reais * 100));
const ultimoDia = (mes: string): string => new Date(Date.UTC(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)), 0)).toISOString().slice(0, 10);
const NOME_DO_APLICATIVO: Readonly<Record<string, string>> = { ifood: 'iFood', '99food': '99', anotaai: 'Anota AI' };
