import { randomInt, randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { CampanhaService } from '../campanha/campanha.service';
import { BancoDosPrazos, SCHEMA, type LinhaDaConferencia } from '../prazos-pessoas/banco-dos-prazos.teste-spec';
import { RelacionamentoService } from '../relacionamento/relacionamento.service';
import { TetoService, type Cobranca, type Mensagem } from './teto.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O banco de verdade das campanhas com teto: o dos Prazos (schema próprio, as mesmas empresas, lojas e pessoas) com as campanhas, as
// automáticas, o gasto do WhatsApp e a daqui (650) por cima. O pedido, o cliente e o produto são do banco dividido, e a empresa daqui só enxerga
// o que é dela.

export { recusaDe, SO_O_RELOGIO, URL_PG, type LojaDoTeste } from '../prazos-pessoas/banco-dos-prazos.teste-spec';

export const DESTA_FRENTE = '650_campanhas_com_teto';

/** O dia e a hora do desenho: segunda, 12/04/2027, 10:00 na loja. */
export const HOJE = '2027-04-12';
export const AGORA = new Date('2027-04-12T13:00:00Z');
export const MES = '2027-04-01';
/** A hora da loja num instante do banco. */
export const naLoja = (dia: string, hora: string): string => new Date(`${dia}T${hora}:00-03:00`).toISOString();

const CADEIA = [
  '195_campanhas', '198_campanha_instancia_tipo', '225_whatsapp_numero', '226_campanha_marketing', '227_whatsapp_template', '228_campanha_ab_cliques',
  '229_whatsapp_template_botoes_carrossel', '236_whatsapp_template_evento', '239_whatsapp_template_cabecalho_midia', '240_whatsapp_template_lto_cabecalho_var',
  '300_marketing_consentimento', '356_relacionamento_automaticas', '357_aniversario_do_cliente', '358_sentimos_sua_falta', '445_whatsapp_gasto', '448_whatsapp_gasto_fonte',
  '451_whatsapp_gasto_modelos_erro', '459_perfil_do_cliente', '463_cliente_evento_sensibilidade', '464_relacionamento_volta_pelo_ritmo', '465_campanha_grupo_de_controle',
  '466_cardapio_interacao', '471_clube_de_recompra_base', '477_campanha_premio_surpresa', '480_campanha_hora_habitual', '481_lembrete_viu_na_conversa',
  '486_automatica_inicio_mes', '562_campanha_chave_da_criacao', '438_vaga_aviso',
];

const DAQUI = [
  'vaga_aviso', 'campanha_pin', 'campanha_proposta', 'campanha_gasto', 'campanha_teto_reserva', 'campanha_teto_mes', 'campanha_teto', 'campanha_envio', 'campanha', 'relacionamento_envio',
  'relacionamento_config', 'whatsapp_gasto', 'whatsapp_gasto_leitura', 'whatsapp_template', 'whatsapp_numero', 'marketing_optout', 'marketing_consentimento', 'cliente_escolha',
];
/** Dos filhos para os pais. */
const DO_BANCO_DIVIDIDO = [
  'pedido_externo', 'comanda_item', 'movimento_estoque', 'lote', 'cliente', 'cardapio_config', 'produto', 'ficha_ingrediente', 'ficha_tecnica', 'item_estoque',
];

export interface QuemMexe {
  presidente: AuthUser;
  gerente: AuthUser;
  gerenteDoNorte: AuthUser;
}

/** O que saiu pelo WhatsApp de mentira. */
export type Saida = { para: string; texto?: string; modelo?: string; params?: string[] };
export interface Zap {
  saidas: Saida[];
  campanhas: CampanhaService;
  automaticas: RelacionamentoService;
  /** Uma volta do envio das campanhas, com a pausa entre duas mensagens já passada. */
  volta(vezes?: number): Promise<void>;
}

export class BancoDasCampanhas extends BancoDosPrazos {
  conferenciaDaqui: LinhaDaConferencia[] = [];

  override async montar(): Promise<void> {
    await super.montar();
    for (const nome of [...CADEIA, DESTA_FRENTE]) await this.aplicar(nome);
    const r = await this.aplicar(DESTA_FRENTE);
    this.conferenciaDaqui = (Array.isArray(r) ? r[r.length - 1] : r).rows;
  }

  override async limpar(): Promise<void> {
    await this.esvaziar(DAQUI);
    await this.esvaziar(DO_BANCO_DIVIDIDO);
    await super.limpar();
  }

  override async desmontar(): Promise<void> {
    for (const t of DO_BANCO_DIVIDIDO) await this.admin?.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [[this.T, this.T2]]).catch(() => {});
    await super.desmontar();
  }

  async quemMexe(): Promise<QuemMexe> {
    const { T, centro, norte } = this;
    return {
      presidente: await this.usuario(T, 'Paula Presidente', 'presidente', null), gerente: await this.usuario(T, 'Gil Gerente', 'gerente', centro),
      gerenteDoNorte: await this.usuario(T, 'Nara Gerente', 'gerente', norte),
    };
  }

  auditoria = (): AuditoriaService => new AuditoriaService(this.db);
  teto = (): TetoService => new TetoService(this.db);

  /** O teto já escolhido, como a tela o deixa. */
  async comTeto(centavos: number, o: { t?: string; pct?: number; porSemana?: number; agora?: Date } = {}): Promise<void> {
    const { t = this.T, agora = AGORA } = o;
    await this.q(
      `insert into campanha_teto (tenant_id, teto_centavos, pct_sem_receber, propostas_por_semana) values ($1, $2, $3, $4)
       on conflict (tenant_id) do update set teto_centavos = excluded.teto_centavos`,
      [t, centavos, o.pct ?? 10, o.porSemana ?? 1],
    );
    await this.db.transaction((tx: any) => this.teto().aplicar(tx, t, centavos, agora));
  }
  async mes(mes = MES, t = this.T): Promise<{ usado: number; marcado: number; ajuste: number; teto: number; chegou: boolean } | null> {
    const [l] = await this.q(
      `select usado_dm::int as usado, marcado_dm::int as marcado, ajuste_dm::int as ajuste, teto_dm::int as teto, chegou_em is not null as chegou from campanha_teto_mes where tenant_id = $1 and mes = $2`,
      [t, mes],
    );
    return l ?? null;
  }

  /** As três tabelas do Liame que a leitura do anúncio usa, só com as colunas dela. Sem elas, a tela tem de dizer que não leu. */
  comOLiame = (): Promise<any> =>
    this.aplicarTexto(`
      create table if not exists integracao_token_loja (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, unidade_id uuid, cliente text not null,
        escopos text[] not null default '{}', revogado_em timestamptz, expira_em timestamptz, criado_em timestamptz not null default now());
      create table if not exists integracao_ligacao (id uuid primary key, tenant_id uuid not null, revogado_em timestamptz);
      create table if not exists marketing_resumo (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, unidade_id uuid not null, cliente text not null, tipo text not null,
        periodo_de date, periodo_ate date, gerado_em timestamptz not null, blocos jsonb not null);
      delete from integracao_token_loja; delete from integracao_ligacao; delete from marketing_resumo;`);

  // ─── quem recebe ───────────────────────────────────────────────────────

  /** Um celular que não é de ninguém, e que não se repete. */
  telefone = (): string => `2199${String(randomInt(0, 10_000_000)).padStart(7, '0')}`;
  async clienteDe(nome: string, telefone = this.telefone(), t = this.T): Promise<{ id: string; telefone: string }> {
    return { id: await this.novo('cliente', { tenant_id: t, nome, telefone }), telefone };
  }

  /** Uma campanha criada, com um envio na fila para cada telefone. */
  async campanha(telefones: readonly string[], o: Record<string, unknown> & { t?: string } = {}): Promise<{ id: string; envios: string[] }> {
    const { t = this.T, ...campos } = o;
    const id = await this.novo('campanha', { tenant_id: t, segmento: 'todos', tipo: 'avulsa', mensagem: 'Hoje tem batata em dobro.', status: 'enviando', instancia_tipo: 'marketing', total: telefones.length, ...campos });
    const envios: string[] = [];
    for (const telefone of telefones) envios.push(await this.novo('campanha_envio', { campanha_id: id, tenant_id: t, telefone, variante: 'A' }));
    return { id, envios };
  }
  async automatica(tipo: string, telefone: string, o: Record<string, unknown> & { t?: string } = {}): Promise<string> {
    const { t = this.T, ...campos } = o;
    const { chaveTelefone } = await import('../../common/telefone-chave');
    return this.novo('relacionamento_envio', { tenant_id: t, tipo, chave_telefone: chaveTelefone(telefone), referencia: randomUUID().slice(0, 8), telefone, dia: HOJE, oferta: tipo !== 'cashback', ...campos });
  }
  mensagem = (o: Partial<Mensagem> & { envioId?: string } = {}): Mensagem => ({
    tenantId: this.T, origem: 'automatica', envioId: randomUUID(), tipo: 'aniversario', telefone: this.telefone(), oferta: true, cobranca: 'marketing' as Cobranca, ...o,
  });

  /** As campanhas e as automáticas de verdade, com um WhatsApp de mentira. `falha` devolve o erro com que a próxima mensagem cai. */
  zap(o: { provedor?: 'cloud' | 'evolution'; falha?: (s: Saida) => Error | null; comTeto?: boolean } = {}): Zap {
    const oficial = (o.provedor ?? 'cloud') === 'cloud';
    const saidas: Saida[] = [];
    const sair = async (s: Saida) => {
      const erro = o.falha?.(s);
      if (erro) throw erro;
      saidas.push(s);
    };
    const numeros: any = { resolver: async () => (oficial ? { provedor: 'cloud', phoneId: '1' } : { provedor: 'evolution', instancia: 'loja-1' }) };
    const cloud: any = { limiteEnvio: async () => null, enviarTemplate: (_t: string, para: string, modelo: string, _i: string, params: string[]) => sair({ para, modelo, params }) };
    const whatsapp: any = { enviarPorInstancia: (_t: string, _i: string, para: string, texto: string) => sair({ para, texto }) };
    const teto = o.comTeto === false ? undefined : this.teto();
    const campanhas = new CampanhaService(this.db, whatsapp, numeros, cloud, undefined, undefined, teto);
    const automaticas = new RelacionamentoService(this.db, numeros, cloud, whatsapp, undefined, teto);
    const volta = async (vezes = 1) => {
      for (let i = 0; i < vezes; i++) {
        // O banco vive hoje, e o Regem daqui, em 2027: a pausa negativa deixa a próxima mensagem sair já.
        await this.q(`update campanha set intervalo_seg = -100000000 where tenant_id = any($1::uuid[])`, [[this.T, this.T2]]);
        await campanhas.worker();
      }
    };
    return { saidas, campanhas, automaticas, volta };
  }
  situacoes = (campanhaId: string): Promise<{ telefone: string; status: string; erro: string | null }[]> =>
    this.q(`select telefone, status, erro from campanha_envio where campanha_id = $1 order by id`, [campanhaId]);

  // ─── a corrida, sem sorte ──────────────────────────────────────────────

  /**
   * Segura uma linha, solta as operações e só a larga quando todas estão presas atrás dela: o cruzamento acontece sempre, e não quando dá. Olha
   * só as conexões deste arquivo, porque no CI o banco é dividido.
   */
  async cruzando<R>(segurar: string, valores: unknown[], operacoes: (() => Promise<R>)[]): Promise<PromiseSettledResult<R>[]> {
    const c = await this.pool.connect();
    try {
      await c.query('begin');
      const { rows: [eu] } = await c.query('select pg_backend_pid() as pid');
      expect((await c.query(segurar, valores)).rows).not.toHaveLength(0);
      const todas = Promise.allSettled(operacoes.map((f) => f()));
      for (let i = 0; i < 200; i++) {
        const { rows: [{ n }] } = await this.admin.query(
          `with recursive atras(pid) as (
             select a.pid from pg_stat_activity a where a.application_name = $2 and $1::int = any(pg_blocking_pids(a.pid))
             union select a.pid from pg_stat_activity a join atras x on x.pid = any(pg_blocking_pids(a.pid)) where a.application_name = $2)
           select count(*)::int as n from atras`, [eu.pid, SCHEMA],
        );
        if (n >= operacoes.length) break;
        if (i === 199) throw new Error(`só ${n} de ${operacoes.length} esperaram a linha`);
        await new Promise((r) => setTimeout(r, 20));
      }
      await c.query('commit');
      return await todas;
    } finally {
      await c.query('rollback').catch(() => {});
      c.release();
    }
  }
}
