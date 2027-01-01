import { createHash, randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import type { AuthUser } from '../../auth/auth-user';
import { idTarefaInstancia } from '../../common/id-deterministico';
import * as schema from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { BancoDosPrazos, SCHEMA, type LojaDoTeste } from '../prazos-pessoas/banco-dos-prazos.teste-spec';
import { soATabela } from '../saude-trabalho/banco-da-saude.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA AS SPECS da conferência pela foto e pelo caixa com Postgres (não roda sozinho: o jest pega só `.spec.ts`). As tabelas da migration 654
// existem nas duas pontas, e por isso são as do banco dividido; o que é só da nuvem e esta peça lê (a ligação com o DMS Graph e os incidentes da
// loja) nasce no schema da spec. Cada empresa só enxerga o que é dela, e tudo aqui é inventado.

export { recusaDe, SO_O_RELOGIO, URL_PG, type LojaDoTeste } from '../prazos-pessoas/banco-dos-prazos.teste-spec';
export { codigos, recusou } from '../saude-trabalho/banco-da-saude.teste-spec';

/** O "hoje" do protótipo: segunda, 12/07/2027, às 10:00 em São Paulo. */
export const HOJE = '2027-07-12';
export const AGORA = new Date('2027-07-12T13:00:00Z');

/** Do banco dividido com as outras specs, dos filhos para os pais. */
const ENTRE_UM_E_OUTRO = [
  ...['caixa_recorte', 'caixa_recorte_ajuste', 'camera_leitura', 'dados_camera_placa', 'dados_camera_quem', 'dados_camera', 'dados_camera_loja', 'dados_ajuste', 'integracao_token_loja', 'pedido_manutencao'],
  'mister_aviso_regra', 'foto_recado', 'foto_conferida', 'foto_certa', 'caixa_caso', 'camera_foto_ajuste', 'graph_ligacao', 'vigia_incidente', 'alerta_kds', 'tarefa_instancia', 'tarefa_def', 'escala_alocacao', 'escala_regra', 'etiqueta',
  'ciencia', 'documento_controlado', 'atendimento_chamado', 'sangria_correcao', 'lancamento_caixa', 'tipo_sangria', 'retirada_nao_buscada', 'comanda_item', 'pedido_externo', 'comanda', 'caixa_sessao', 'equipamento',
  'produto', 'modulo_ativacao', 'entitlement', 'colaborador',
];

export interface QuemMexe {
  presidente: AuthUser;
  /** Da Loja Centro e da Loja Norte. */
  gerente: AuthUser;
  gerenteDoNorte: AuthUser;
  supervisora: AuthUser;
  cozinheira: AuthUser;
}
/** A loja que vem no cabeçalho de quem pede: o presidente vê todas; os outros, a deles. */
export const onde = (u: AuthUser): string | null => u.unidadeId ?? null;

/** Uma impressão inventada: a mesma palavra, a mesma impressão. */
export const impressao = (palavra: string): string => createHash('sha256').update(palavra).digest('hex');

/** O que é só da nuvem e a conferência do caixa lê: as câmeras que a loja contou e a ligação com o Farol. Dos pais para os filhos. */
const DA_NUVEM: readonly (readonly [string, string])[] = [
  ['414_vigia_incidente', 'vigia_incidente'], ['450_graph_ligacao', 'graph_ligacao'], ['617_leitor_de_documentos', 'ponto_afastamento'], ['604_escala_regra_loja', 'escala_regra_loja'],
  ['295_integracao_token_loja', 'integracao_token_loja'], ['329_integracao_ligacao', 'integracao_ligacao'], ['624_dados_da_loja', 'dados_ajuste'], ['634_cameras_e_vazamento', 'dados_camera_loja'],
  ['634_cameras_e_vazamento', 'dados_camera'], ['634_cameras_e_vazamento', 'dados_camera_quem'], ['634_cameras_e_vazamento', 'dados_camera_placa'], ['634_cameras_e_vazamento', 'dados_caso'],
  ['634_cameras_e_vazamento', 'dados_anexo'], ['419_mister_avisos', 'mister_aviso_regra'],
];
export const A_DO_RECORTE = '667_recorte_do_caixa';
export const A_DO_SOZINHO = '670_recorte_sozinho';

export class BancoDaFoto extends BancoDosPrazos {
  auditoria!: AuditoriaService;

  override async montar(): Promise<void> {
    this.admin = new Pool({ connectionString: process.env.TEST_PG_URL, max: 2 });
    await this.admin.query(`create schema ${SCHEMA}`);
    this.pool = new Pool({ connectionString: process.env.TEST_PG_URL, max: 8, application_name: SCHEMA, options: `-c search_path=${SCHEMA},public -c timezone=UTC` });
    this.db = drizzle(this.pool, { schema });
    for (const [migration, tabela] of DA_NUVEM) await this.aplicarTexto(soATabela(migration, tabela));
    // Como depois da 302 (a autorização da empresa inteira) e da 634 (os ajustes das câmeras).
    await this.aplicarTexto(`alter table integracao_token_loja alter column unidade_id drop not null, drop constraint if exists ck_integracao_token_loja_escopos;
      alter table dados_ajuste add column if not exists guarda_imagem_dias integer not null default 30, add column if not exists perguntar_meses integer not null default 6,
        add column if not exists gerente_cameras boolean not null default true;`);
    await this.aplicar(A_DO_RECORTE);
    await this.aplicar(A_DO_SOZINHO);
    this.auditoria = new AuditoriaService(this.db);
    await this.q(`insert into empresa (id, nome) values ($1, 'Burger da Praça'), ($2, 'Outra empresa do teste')`, [this.T, this.T2]);
    this.centro = await this.loja(this.T, 'Loja Centro');
    this.norte = await this.loja(this.T, 'Loja Norte');
  }
  override async limpar(): Promise<void> {
    await this.esvaziar(ENTRE_UM_E_OUTRO);
    [{ seq: this.trilhaAte }] = await this.q(`select coalesce(max(seq), 0) as seq from audit_log where tenant_id = any($1::uuid[])`, [[this.T, this.T2]]);
  }
  override async desmontar(): Promise<void> {
    for (const t of ENTRE_UM_E_OUTRO) await this.admin?.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [[this.T, this.T2]]).catch(() => {});
    await super.desmontar();
  }

  /** A trilha não se apaga: cada teste só olha o que veio depois do começo dele. */
  trilhaAte = 0;
  trilha = (parte = ''): Promise<any[]> =>
    this.q(`select acao, detalhe, entidade_id::text as de, unidade_id::text as loja, actor_id::text as ator, actor_perfil as perfil from audit_log where tenant_id = $1 and acao like $2 and seq > $3 order by seq`, [
      this.T, `%${parte}%`, this.trilhaAte,
    ]);

  async quemMexe(): Promise<QuemMexe> {
    const { T, centro, norte } = this;
    return {
      presidente: await this.usuario(T, 'Paula Presidente', 'presidente', null),
      gerente: await this.usuario(T, 'Marina Gerente', 'gerente', centro),
      gerenteDoNorte: await this.usuario(T, 'Paulo Gerente', 'gerente', norte),
      supervisora: await this.usuario(T, 'Sônia Supervisora', 'supervisao', centro),
      cozinheira: await this.usuario(T, 'Célia Cozinheira', 'execucao', centro),
    };
  }

  /** A migration do recorte outra vez, como quando alguém repete o Run: a conferência do fim dela. */
  deNovoADoRecorte = async (qual = A_DO_RECORTE): Promise<{ objeto: string; ok: boolean }[]> => {
    const r = await this.aplicar(qual);
    return (Array.isArray(r) ? r[r.length - 1] : r).rows;
  };

  // ─── As tarefas e as fotos ──────────────────────────────────────────────

  fotoRef = (t = this.T): string => `https://midia.exemplo.com/regem/${t}/${randomUUID()}.jpg`;
  /** A foto que ainda está no disco do servidor da loja. */
  fotoNaLoja = (t = this.T): string => `http://192.168.0.10:4000/api/v1/publico/midia/${t}/${randomUUID()}.jpg`;

  tarefa(loja: LojaDoTeste, titulo: string, o: Record<string, unknown> = {}, t = this.T): Promise<string> {
    return this.novo('tarefa_def', { tenant_id: t, unidade_id: loja.id, titulo, origem: 'recorrente', recorrencia_tipo: 'diaria', ...o });
  }
  /** A tarefa num dia. Com `fotos`, já feita, às 09:00 de São Paulo. */
  async noDia(def: string, loja: LojaDoTeste, dia: string, o: { fotos?: string[]; marcas?: unknown[]; em?: string; por?: string | null } = {}, t = this.T): Promise<string> {
    const id = idTarefaInstancia(def, loja.id, dia);
    const feita = !!o.fotos;
    await this.q(
      `insert into tarefa_instancia (id, tenant_id, unidade_id, tarefa_def_id, data, estado, fotos, foto_ref, fotos_marcas, concluido_em, concluido_por_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [id, t, loja.id, def, dia, feita ? 'feita' : 'pendente', JSON.stringify(o.fotos ?? []), o.fotos?.[0] ?? null, JSON.stringify(o.marcas ?? []), feita ? (o.em ?? `${dia}T12:00:00Z`) : null, o.por ?? null],
    );
    return id;
  }
  /** Escalada no dia, no turno da loja (das 18:00). */
  async noTurno(colaboradorId: string, loja: LojaDoTeste, dia: string): Promise<string> {
    const [{ tem }] = await this.q('select exists (select 1 from escala_regra where colaborador_id = $1) as tem', [colaboradorId]);
    if (!tem) await this.escala(colaboradorId, loja, []);
    return this.alocada(colaboradorId, loja, dia);
  }
  /** A foto certa que a nuvem derivou, direto no banco: é assim que ela chega à loja. */
  async certa(def: string, loja: LojaDoTeste, o: Record<string, unknown> = {}, t = this.T): Promise<string> {
    const [{ titulo }] = await this.q('select titulo from tarefa_def where id = $1', [def]);
    return this.novo('foto_certa', {
      id: randomUUID(), tenant_id: t, unidade_id: loja.id, tarefa_def_id: def, tarefa: titulo, versao: 1, nome: 'Burger da Casa', tipo: 'prato', url: this.fotoRef(t),
      pontos: JSON.stringify(['Molho à vista', 'Queijo derretido', 'Batata até a borda']), compara: true, recusa_repetida: true, vale_desde: '2027-05-01T12:00:00Z', ...o,
    });
  }
}
