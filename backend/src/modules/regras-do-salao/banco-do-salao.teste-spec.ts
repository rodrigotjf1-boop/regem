import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AuthUser } from '../../auth/auth-user';
import { comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { TelemetriaExceptionFilter } from '../../common/telemetria-exception.filter';
import type { LinhaDaConferencia, LojaDoTeste } from '../prazos-pessoas/banco-dos-prazos.teste-spec';
import { BancoDaSaude, soATabela } from '../saude-trabalho/banco-da-saude.teste-spec';
import { VencimentoRegrasService } from '../vencimento-regras/vencimento-regras.service';
import { AjustesDoSalaoService } from './ajustes.service';
import { BaseDoSalaoService } from './base-do-salao.service';
import { CertificadoDoCursoService } from './certificado-do-curso.service';
import { CobrancasService } from './cobrancas.service';
import { CursoService } from './curso.service';
import { NaContaService } from './na-conta.service';
import { NoiteService } from './noite.service';
import { PlacasService } from './placas.service';
import { RecadosService } from './recados.service';
import { SalaoController } from './salao.controller';
import { SalaoRotina } from './salao.rotina';
import { SomService } from './som.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA AS SPECS das regras do salão com Postgres (não roda sozinho: o jest pega só `.spec.ts`). O banco é o da Saúde e segurança (schema próprio,
// as mesmas lojas e pessoas) com as regras por cidade (605), o Cardápio de papel (616) e as tabelas daqui. A escala, o cardápio e as contas
// são do banco dividido, e cada empresa só enxerga o que é dela. Das que não cabem aqui inteiras, só a tabela que os treinos leem: as regras da
// escala (604), os procedimentos assinados e o curso da cozinha (637) e o número do "enviar" (623). Tudo aqui é inventado.

export { codigos, recusaDe, recusou, SO_O_RELOGIO, URL_PG, type LojaDoTeste } from '../saude-trabalho/banco-da-saude.teste-spec';

/** Terça, 19/01/2027, 10:40 em São Paulo. As regras da carga foram conferidas em 30/12/2026, e valem até 28/06/2027. */
export const HOJE = '2027-01-19';
export const AGORA = new Date('2027-01-19T13:40:00Z');
export const SABADO = '2027-01-23';
/** A noite de sábado, 16/01/2027: das 05:00 de sábado às 05:00 de domingo, em São Paulo. */
export const SABADO_PASSADO = '2027-01-16';
const NA_NOITE = '2027-01-17T02:40:12.345678Z';

const DAQUI = ['salao_recado', 'salao_som', 'treino_quem', 'treino_aula', 'treino_config', 'salao_cobranca', 'salao_curso', 'salao_noite', 'salao_placa_foto', 'salao_config', 'salao_na_conta', 'cardapio_papel', 'escala_regra_loja', 'alimentos_assinatura', 'alimentos_funcao', 'sst_curso', 'compra_ajuste'];
/** Do banco dividido com as outras specs, dos filhos para os pais. */
const DO_BANCO_DIVIDIDO = ['comanda_item_complemento', 'comanda_item', 'comanda', 'produto_variacao', 'produto', 'categoria_produto', 'escala_alocacao', 'fiscal_config', 'guia_passo', 'guia', 'atendimento_chamado'];

export interface QuemMexe {
  presidente: AuthUser;
  /** Da Loja Centro, em São Paulo, e da Loja Norte, no Rio. */
  gerente: AuthUser;
  gerenteDoNorte: AuthUser;
  supervisora: AuthUser;
}
export interface Conta {
  loja?: LojaDoTeste | null;
  t?: string;
  em?: string;
  /** Quanto tempo a mesa ficou aberta. Sem dizer: fechou na hora. */
  minutos?: number;
  mesa?: string;
  taxa?: number;
  totem?: boolean;
  consumo?: string;
  status?: string;
  linhas?: [string | null, number, number, number?][];
}
export const TUDO = { bebida: true, musica: true, varanda: true, quilo: false, ingresso: false };
/** A loja que vem no cabeçalho de quem pede: o presidente vê todas, os outros, a deles. */
export const onde = (u: AuthUser): string | null => u.unidadeId ?? null;

export class BancoDoSalao extends BancoDaSaude {
  conferenciaDaNuvem: LinhaDaConferencia[] = [];
  conferenciaDaConta: LinhaDaConferencia[] = [];
  conferenciaDoTreino: LinhaDaConferencia[] = [];
  base!: BaseDoSalaoService;
  naConta!: NaContaService;
  placas!: PlacasService;
  noites!: NoiteService;
  curso!: CursoService;
  recados!: RecadosService;
  som!: SomService;
  rotina!: SalaoRotina;
  /** A porta de verdade: tudo o que a tela pede passa por ela, com a conferência do corpo. */
  porta!: SalaoController;
  /** O armazenamento das fotos, de mentira: o que ele apagou, e se está fora do ar. */
  readonly midia = { removidas: [] as string[], foraDoAr: false, remover: async (url: string) => !this.midia.foraDoAr && !!this.midia.removidas.push(url) };

  /** A leitura de foto, de mentira: devolve a resposta gravada e conta as chamadas. A IA nunca é chamada aqui. */
  readonly leitura = { resposta: { motivo: 'sem resposta' } as { texto: string } | { motivo: string }, chamadas: 0, chamar: async () => (this.leitura.chamadas++, this.leitura.resposta) };

  /** Na espera curta quem desiste é a migration, e não a spec vizinha que grava no mesmo banco (ERR-2083). */
  protected override aplicarTexto(sql: string): Promise<any> {
    const texto = comTravaDaEmpresa(sql.replace(/^set local lock_timeout = '\d+s';/m, "set local lock_timeout = '300ms';"));
    return repetirNaCorridaDeCatalogo(async () => {
      const c = await this.pool.connect();
      try {
        await c.query('begin');
        const r: any = await c.query(texto);
        await c.query('commit');
        return r;
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    }, 15, 100);
  }

  override async montar(): Promise<void> {
    await super.montar();
    for (const nome of ['605_vencimento_regra_cidade', '616_cardapio_de_papel']) await this.aplicar(nome);
    for (const [migration, tabela] of [['604_escala_regra_loja', 'escala_regra_loja'], ['637_alimentos_equipe_e_casos', 'alimentos_funcao'], ['637_alimentos_equipe_e_casos', 'alimentos_assinatura'], ['637_alimentos_equipe_e_casos', 'sst_curso'], ['623_pedido_pronto_e_precos', 'compra_ajuste']])
      await this.aplicarTexto(soATabela(migration, tabela));
    // As três daqui rodam duas vezes, como quando alguém repete o Run: vale a conferência da segunda.
    this.conferenciaDaNuvem = await this.asDuasVezes('649_regras_do_salao');
    this.conferenciaDaConta = await this.asDuasVezes('658_aviso_na_conta');
    this.conferenciaDoTreino = await this.asDuasVezes('663_treino_da_equipe');
    await this.q(`create table regra_de_fabrica as select * from vencimento_regra`);
    this.ligarOsServicos();
  }
  private async asDuasVezes(nome: string): Promise<LinhaDaConferencia[]> {
    await this.aplicar(nome);
    const r = await this.aplicar(nome);
    return (Array.isArray(r) ? r[r.length - 1] : r).rows;
  }
  private ligarOsServicos(): void {
    this.base = new BaseDoSalaoService(this.db, new VencimentoRegrasService(this.db));
    this.naConta = new NaContaService(this.base);
    this.placas = new PlacasService(this.db, this.base, this.naConta, this.auditoria, this.midia as any);
    this.noites = new NoiteService(this.db, this.base, this.naConta, this.auditoria);
    this.rotina = new SalaoRotina(this.db, this.base, this.naConta, this.placas, this.auditoria, this.midia as any);
    const certificado = new CertificadoDoCursoService(this.db, this.base, this.leitura as any);
    this.curso = new CursoService(this.db, this.base, certificado);
    this.recados = new RecadosService(this.db, this.base, this.auditoria);
    this.som = new SomService(this.db, this.base, this.auditoria);
    this.porta = new SalaoController(
      this.placas, this.noites, new AjustesDoSalaoService(this.db, this.base, this.naConta, this.auditoria), new CobrancasService(this.db, this.base, this.naConta, this.auditoria), this.curso, certificado, this.recados,
      this.som,
    );
  }
  /** Os mesmos serviços, com a trilha que falha: ou as duas gravações, ou nenhuma. */
  semATrilha(): SalaoController {
    return new SalaoController(
      new PlacasService(this.db, this.base, this.naConta, this.semTrilha, this.midia as any), new NoiteService(this.db, this.base, this.naConta, this.semTrilha),
      new AjustesDoSalaoService(this.db, this.base, this.naConta, this.semTrilha), new CobrancasService(this.db, this.base, this.naConta, this.semTrilha), this.curso,
      new CertificadoDoCursoService(this.db, this.base, this.leitura as any), new RecadosService(this.db, this.base, this.semTrilha), new SomService(this.db, this.base, this.semTrilha),
    );
  }

  override async limpar(): Promise<void> {
    await this.esvaziar([...DAQUI, ...DO_BANCO_DIVIDIDO]);
    await super.limpar();
    await this.q(`delete from vencimento_regra`);
    await this.q(`insert into vencimento_regra select * from regra_de_fabrica`);
    this.midia.removidas = [];
    this.midia.foraDoAr = false;
    [{ seq: this.trilhaAte }] = await this.q(`select coalesce(max(seq), 0) as seq from audit_log where tenant_id = $1`, [this.T]);
    await this.lugar(this.centro, 'SP', 'São Paulo', 3550308);
    await this.lugar(this.norte, 'RJ', 'Rio de Janeiro', 3304557);
  }
  override async desmontar(): Promise<void> {
    for (const t of DO_BANCO_DIVIDIDO) await this.admin?.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [[this.T, this.T2]]).catch(() => {});
    await super.desmontar();
  }

  lugar = (loja: LojaDoTeste, uf: string, municipio: string, codigo: number, t = this.T) =>
    this.q(`insert into fiscal_config (tenant_id, unidade_id, uf, municipio, codigo_municipio) values ($1, $2, $3, $4, $5)`, [t, loja.id, uf, municipio, codigo]);

  async quemMexe(): Promise<QuemMexe> {
    const { T, centro, norte } = this;
    return {
      presidente: await this.usuario(T, 'Paula Presidente', 'presidente', null),
      gerente: await this.usuario(T, 'Gil Gerente', 'gerente', centro),
      gerenteDoNorte: await this.usuario(T, 'Nara Gerente', 'gerente', norte),
      supervisora: await this.usuario(T, 'Sônia Supervisora', 'supervisao', centro),
    };
  }

  /** A sessão de quem trabalha, com o perfil dela: é assim que Tarefas e o Mural pedem. */
  quemE = (id: string, loja: { id: string } | null, t: string = this.T): AuthUser => ({ tenantId: t, colaboradorId: id, categoria: 'execucao', unidadeId: loja?.id ?? null }) as unknown as AuthUser;

  /** "O que a loja faz", pela porta. */
  contar = (u: AuthUser, loja: LojaDoTeste, o: Record<string, unknown> = {}) =>
    this.porta.responder(u, onde(u), { lojaId: loja.id, ...TUDO, lotacao: 120, reformaEm: null, versao: 0, ...o });

  fotoRef = (t = this.T): string => `https://midia.exemplo.com/regem/${t}/${randomUUID()}.jpg`;
  /** A foto da placa, pela porta. `dia`: gravada como se fosse daquele dia. */
  async foto(u: AuthUser, loja: LojaDoTeste, placa: string, dia?: string): Promise<string> {
    const id = randomUUID();
    await this.porta.porFoto(u, onde(u), placa, { lojaId: loja.id, id, fotoRef: this.fotoRef() });
    if (dia) await this.q(`update salao_placa_foto set dia = $2 where id = $1`, [id, dia]);
    return id;
  }

  /** O show do desenho: das 20:00 às 23:00, com a casa aberta das 18:00 à 01:00. */
  async show(u: AuthUser, loja: LojaDoTeste, dia = SABADO, o: Record<string, unknown> = {}): Promise<any> {
    return this.porta.marcar(u, onde(u), { lojaId: loja.id, id: randomUUID(), dia, tocaDe: '20:00', tocaAte: '23:00', abre: '18:00', fecha: '01:00', couvert: 1200, ...o });
  }
  private etiquetasDaqui = 1000;
  /** Um turno da noite na Escala, com a hora própria dele. */
  async naEscala(pessoaId: string, loja: LojaDoTeste, dia: string, de: string, ate: string, presenca = 'prevista'): Promise<string> {
    const [{ funcao }] = await this.q(`select funcao_id::text as funcao from colaborador where id = $1`, [pessoaId]);
    const etiqueta = await this.novo('etiqueta', { tenant_id: this.T, unidade_id: loja.id, setor_id: loja.setor, funcao_id: funcao, sigla: 'S', contador: ++this.etiquetasDaqui });
    return this.novo('escala_alocacao', {
      tenant_id: this.T, unidade_id: loja.id, data: dia, turno_id: loja.turno, etiqueta_id: etiqueta, colaborador_id: pessoaId, hora_inicio_override: de, hora_fim_override: ate, presenca,
    });
  }

  /** Uma conta fechada, com as linhas [produto, quantidade, preço, o que as escolhas somaram]. */
  async conta(o: Conta = {}): Promise<string> {
    const { loja = this.centro, t = this.T, em = NA_NOITE, minutos = 0, taxa = 0, linhas = [] } = o;
    const total = linhas.reduce((s, [, n, p]) => s + n * p, 0) * (1 + taxa / 100);
    const [{ id }] = await this.q(
      `insert into comanda (tenant_id, unidade_id, mesa, status, taxa_servico_pct, total, senha_prefixo, aberta_em, fechada_em, consumo)
       values ($1, $2, $3, $4, $5, round($6::numeric, 2), $7, $8::timestamptz - make_interval(mins => $9), $8::timestamptz, $10) returning id::text as id`,
      [t, loja?.id ?? null, o.mesa ?? null, o.status ?? 'fechada', taxa, total, o.totem ? 'T' : 'B', em, minutos, o.consumo ?? null],
    );
    for (const [produto, n, preco, escolhas] of linhas) {
      // A conta guarda o nome do item na hora da venda, como as telas de vender mandam.
      const [item] = await this.q(`select nome from produto where id = $1`, [produto]);
      const linha = await this.novo('comanda_item', { tenant_id: t, comanda_id: id, produto_id: produto, descricao: item?.nome ?? 'Item da conta', quantidade: n, preco_unitario: preco });
      if (escolhas) await this.novo('comanda_item_complemento', { tenant_id: t, comanda_item_id: linha, tipo: 'adicional', nome: 'Queijo', preco_delta: escolhas, quantidade: 3 });
    }
    return id;
  }

  /** O que desceu à loja. */
  async desceu(loja: LojaDoTeste): Promise<any> {
    const [l] = await this.q(`select ligado, regras, produtos, noites, updated_at as em from salao_na_conta where unidade_id = $1`, [loja.id]);
    return l ?? null;
  }
  /** A trilha não se apaga: cada teste só olha o que veio depois do começo dele. */
  trilhaAte = 0;
  /** O que a trilha guarda de uma ação daqui, da mais nova à mais antiga. */
  trilhaDaqui = (acao: string): Promise<any[]> =>
    this.q(`select detalhe, entidade_id::text as de, unidade_id::text as loja, actor_perfil as perfil from audit_log where tenant_id = $1 and acao = $2 and seq > $3 order by seq desc`, [
      this.T, `salao_${acao}`, this.trilhaAte,
    ]);

  /** Duas ao mesmo tempo, presas atrás da vez do salão: as duas partem do mesmo estado. */
  juntasNoSalao = <V>(...tarefas: Array<() => Promise<V>>): Promise<Array<PromiseSettledResult<V>>> =>
    this.aoMesmoTempo((c) => c.query('select pg_advisory_xact_lock(hashtext($1), 0)', [`salao:${this.T}`]), tarefas);
}

/** Para os roteiros de tela: o corpo inteiro com que uma falha sai pela porta, com a situação dela. */
export function pelaPorta(e: unknown): { status: number; corpo: any } {
  const saiu = { status: 0, corpo: null as any };
  const res = { headersSent: false, status: (s: number) => ((saiu.status = s), res), json: (c: any) => ((saiu.corpo = c), res), setHeader: () => undefined };
  const host: any = { getType: () => 'http', switchToHttp: () => ({ getRequest: () => ({ requestId: 'pedido-do-teste', url: '/x', method: 'POST' }), getResponse: () => res }) };
  new TelemetriaExceptionFilter().catch(e, host);
  return saiu;
}
export async function recusaPelaPorta(fazer: () => unknown): Promise<{ status: number; corpo: any }> {
  const e = await (async () => fazer())().then(() => null, (x) => x);
  if (typeof e?.getResponse !== 'function') throw e ?? new Error('não recusou');
  return pelaPorta(e);
}

/** O texto de uma migration, para quem confere o que ela cria. */
export const lerMigration = (nome: string): string => readFileSync(join(__dirname, '../../../../database/migrations', `${nome}.sql`), 'utf8');
