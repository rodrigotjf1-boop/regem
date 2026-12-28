import { randomInt, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AuthUser } from '../../auth/auth-user';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { BancoDosPrazos, type LinhaDaConferencia, type LojaDoTeste } from '../prazos-pessoas/banco-dos-prazos.teste-spec';
import { mesmaPeca, type Exame, type PecaEntregue, type TreinoFeito } from './contas-da-saude';
import { EQUIPE_DO_DESENHO } from './equipe-do-desenho.teste-spec';
import type { Grupo, MotivoDaTroca } from './regras-da-saude';
import { travaDaEmpresa } from './saude-trabalho.comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O banco de verdade da saúde e segurança: o dos prazos das pessoas (schema próprio, as mesmas empresas, lojas e pessoas) com as tabelas
// daqui por cima, a página da pessoa sem login (590), o uniforme da loja (607), as conversas do WhatsApp (215, 227 e 342) e os avisos do
// Mister (417, 419 e 446).

export { recusaDe, SCHEMA, SO_O_RELOGIO, URL_PG, type LojaDoTeste } from '../prazos-pessoas/banco-dos-prazos.teste-spec';

export const DESTA_FRENTE = '632_saude_e_seguranca';
/** Fora do schema da spec: a configuração do WhatsApp e os módulos ligados. */
const DO_BANCO_DIVIDIDO = ['cardapio_config', 'modulo_ativacao'];

/** O que a recusa diz: o número, o código e a frase. */
export async function recusou(p: Promise<unknown> | (() => unknown)): Promise<[number, string, string]> {
  try {
    const v = await (typeof p === 'function' ? p() : p);
    throw new Error(`não recusou: ${JSON.stringify(v)?.slice(0, 200)}`);
  } catch (e) {
    const x = e as { getStatus?(): number; getResponse?(): { code: string; message: string } };
    if (!x.getResponse) throw e;
    return [x.getStatus!(), x.getResponse().code, x.getResponse().message];
  }
}

/** O fim de cada uma das que correram juntas: "feito" ou o código da recusa, em ordem. */
export const codigos = (r: ReadonlyArray<PromiseSettledResult<unknown>>): string[] =>
  r.map((x) => (x.status === 'fulfilled' ? 'feito' : (x.reason.getResponse?.().code ?? x.reason.message))).sort();

/** O WhatsApp oficial da loja, de mentira: guarda o que sairia. Nada vai para a Meta. */
export class WhatsappDeMentira {
  saidas: Array<{ empresa: string; para: string; conteudo: any }> = [];
  modelosPedidos: string[] = [];
  recusa = false;
  enviarInterno = async (empresa: string, para: string, conteudo: unknown): Promise<{ id: string }> => {
    if (this.recusa) throw new Error('a Meta recusou (teste)');
    this.saidas.push({ empresa, para, conteudo });
    return { id: `wamid.teste.${randomUUID()}` };
  };
  garantirModeloUtilidade = async (_empresa: string, nome: string): Promise<string> => (this.modelosPedidos.push(nome), 'pendente');
}

/** Quem mexe na tela, com a equipe do desenho gravada pelo apelido dela. */
export interface CenarioDaSaude {
  gente: Record<string, string>;
  presidente: AuthUser;
  /** Da Loja Centro e da Loja Norte. São PJ: eles mesmos não entram na lista. */
  gerente: AuthUser;
  gerenteDoNorte: AuthUser;
}

export class BancoDaSaude extends BancoDosPrazos {
  conferenciaDaSaude: LinhaDaConferencia[] = [];

  // ─── A trilha ──────────────────────────────────────────────────────────────────────

  private daAuditoria?: AuditoriaService;
  get auditoria(): AuditoriaService {
    return (this.daAuditoria ??= new AuditoriaService(this.db));
  }
  /** A trilha que falha: ou as duas gravações, ou nenhuma. */
  readonly semTrilha = {
    registrarNaTransacao: async () => {
      throw new Error('falha de propósito');
    },
  } as unknown as AuditoriaService;
  /** O que a trilha diz de uma ação, da mais nova à mais antiga. Ela só cresce, de um teste para o outro. */
  trilha = (acao: string): Promise<any[]> =>
    this.q(`select detalhe, entidade_id::text as de, unidade_id::text as loja from audit_log where tenant_id = $1 and acao = $2 order by seq desc limit 5`, [this.T, `saude_trabalho_${acao}`]);
  naTrilha = async (acao: string): Promise<number> =>
    (await this.q(`select count(*)::int as n from audit_log where tenant_id = $1 and acao = $2`, [this.T, `saude_trabalho_${acao}`]))[0].n;

  /** Duas ao mesmo tempo, presas atrás da vez da empresa: as duas partem do mesmo estado. */
  juntas = <V>(...tarefas: Array<() => Promise<V>>): Promise<Array<PromiseSettledResult<V>>> =>
    this.aoMesmoTempo((c) => c.query('select pg_advisory_xact_lock(hashtext($1), 0)', [travaDaEmpresa(this.T)]), tarefas);

  override async montar(): Promise<void> {
    await super.montar();
    const deFora = ['215_whatsapp_mensagem', '342_robo_pausa_e_config', '417_mister_numero_e_entrada', '419_mister_avisos', '446_mister_aviso_valores', '590_convocacao', '607_uniforme_da_loja'];
    for (const nome of [...deFora, DESTA_FRENTE]) await this.aplicar(nome);
    // Da 227, só a tabela: o resto dela mexe na `campanha`, que é do banco dividido com as outras specs.
    await this.q(readFileSync(join(__dirname, '../../../../database/migrations/227_whatsapp_template.sql'), 'utf8').match(/create table if not exists whatsapp_template [\s\S]*?\n\);/)![0]);
    const r = await this.aplicar(DESTA_FRENTE);
    this.conferenciaDaSaude = (Array.isArray(r) ? r[r.length - 1] : r).rows;
  }

  /** O que é de uma pessoa sai com ela; o que é da empresa e das funções, por aqui. */
  override async limpar(): Promise<void> {
    for (const t of [
      'sst_ajuste', 'sst_clinica', 'sst_grupo', 'sst_funcao_grupo', 'trabalhador_link', 'contratacao_ajuste', 'whatsapp_mensagem', 'whatsapp_template', 'robo_pausa',
      'mister_aviso', 'mister_aviso_regra', 'mister_vinculo', ...DO_BANCO_DIVIDIDO,
    ])
      await this.q(`delete from ${t} where tenant_id = any($1::uuid[])`, [[this.T, this.T2]]);
    await super.limpar();
  }
  override async desmontar(): Promise<void> {
    for (const t of DO_BANCO_DIVIDIDO) await this.admin?.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [[this.T, this.T2]]).catch(() => {});
    await super.desmontar();
  }

  // ─── O WhatsApp da loja ────────────────────────────────────────────────────────────

  /** Por onde a loja fala: o oficial, com a situação do modelo da convocação na Meta, ou a conexão por QR Code. */
  async whatsapp(tipo: 'cloud' | 'evolution', modelo: 'aprovado' | 'pendente' | null = null): Promise<void> {
    await this.novo('cardapio_config', {
      tenant_id: this.T, token: `t-${randomUUID()}`, ativo: true, nome_publico: 'Burger da Praça', provedor: tipo,
      // Único no banco inteiro (ERR-2066).
      wa_cloud_phone_id: tipo === 'cloud' ? String(randomInt(1e14)) : null, evolution_instancia: tipo === 'cloud' ? null : 'loja-do-teste',
    });
    if (modelo) await this.novo('whatsapp_template', { tenant_id: this.T, nome: 'convocacao_aviso', categoria: 'UTILITY', corpo: 'x', status: modelo });
  }
  /** Ela escreveu para a loja há pouco: a janela de 24 horas está aberta. */
  async escreveu(telefone: string): Promise<void> {
    await this.q(`insert into whatsapp_mensagem (tenant_id, telefone, direcao, texto, criado_em) values ($1, $2, 'entrada', 'oi', now() - interval '1 hour')`, [this.T, telefone]);
  }

  // ─── O que está anotado, já gravado ────────────────────────────────────────────────

  /** Diz o grupo de uma função. */
  async grupoDa(t: string, funcaoId: string, grupo: Grupo): Promise<void> {
    await this.q(`insert into sst_funcao_grupo (funcao_id, tenant_id, grupo) values ($1, $2, $3) on conflict (funcao_id) do update set grupo = excluded.grupo`, [funcaoId, t, grupo]);
  }

  /** O que entra em `sst_*` sem a loja dizer: a empresa da pessoa, quem anotou e o toque. */
  private async daPessoa(colaboradorId: string): Promise<Record<string, unknown>> {
    const [{ t }] = await this.q(`select tenant_id::text as t from colaborador where id = $1`, [colaboradorId]);
    return { tenant_id: t, colaborador_id: colaboradorId, pedido: randomUUID(), anotado_por_nome: 'Paula Presidente' };
  }
  async exame(colaboradorId: string, e: Pick<Exame, 'dia'> & Partial<Pick<Exame, 'tipo' | 'pode'>>, funcaoId: string | null = null): Promise<string> {
    const { tipo = 'rotina', pode = tipo === null ? null : true } = e;
    return this.novo('sst_exame', { ...(await this.daPessoa(colaboradorId)), dia: e.dia, tipo, pode, funcao_id: funcaoId });
  }
  async treino(colaboradorId: string, t: Pick<TreinoFeito, 'treino' | 'dia'> & { confirmado?: boolean }): Promise<string> {
    const { confirmado = true } = t;
    const leitura = t.treino === 'extintor';
    return this.novo('sst_treino', {
      ...(await this.daPessoa(colaboradorId)), treino: t.treino, como: leitura ? 'leitura' : 'pratica', dia: leitura && !confirmado ? null : t.dia,
      ensinou: leitura ? null : 'Sofia', licao: leitura ? 1 : null, confirmado_em: confirmado ? `${t.dia}T15:00:00Z` : null, confirmado_como: confirmado ? 'celular' : null,
    });
  }
  async entrega(colaboradorId: string, x: Pick<PecaEntregue, 'peca' | 'dia'> & { confirmada?: boolean; trocar?: { desde: string; motivo: MotivoDaTroca } | null }): Promise<string> {
    const { confirmada = true, trocar = null } = x;
    return this.novo('sst_entrega', {
      ...(await this.daPessoa(colaboradorId)), peca: x.peca, peca_chave: mesmaPeca(x.peca), protecao: true, dia: x.dia,
      confirmado_em: confirmada ? `${x.dia}T15:00:00Z` : null, confirmado_como: confirmada ? 'celular' : null, trocar_desde: trocar?.desde ?? null, trocar_motivo: trocar?.motivo ?? null,
    });
  }
  async mudanca(colaboradorId: string, dia: string, funcaoId: string): Promise<string> {
    return this.novo('sst_mudanca', { ...(await this.daPessoa(colaboradorId)), dia, funcao_id: funcaoId });
  }
  async fora(t: string, colaboradorId: string, primeiroDia: string, dias: number): Promise<string> {
    return this.novo('ponto_afastamento', { tenant_id: t, colaborador_id: colaboradorId, primeiro_dia: primeiroDia, dias });
  }
  async saiu(colaboradorId: string, dia: string): Promise<void> {
    await this.q(`update colaborador set desligamento_data = $2, desligamento_tipo = 'sem_justa_causa', desligado_em = $2::date + time '20:00', deleted_at = $2::date + time '20:00' where id = $1`, [
      colaboradorId, dia,
    ]);
  }
  /** O exame de entrada, como a Contratação o guarda. */
  async entrou(t: string, colaboradorId: string, o: { inicio: string; exame: string; pode?: boolean; funcaoId?: string }): Promise<string> {
    const id = await this.contratada(t, colaboradorId, { inicio: o.inicio });
    await this.q(`update admissao set aso_data = $2, aso_resultado = $3, funcao_id = $4 where id = $1`, [id, o.exame, o.pode === false ? 'inapto' : 'apto', o.funcaoId ?? null]);
    return id;
  }

  /**
   * As 16 pessoas do desenho, gravadas pelas tabelas de onde o servidor as lê. A Luana entrou há um mês: o exame de entrada dela vem da
   * Contratação. "Usou o moedor sem o treino" ainda não tem de onde vir (SS2), e por isso o Téo aparece aqui sem isso.
   */
  async equipeDoDesenho(): Promise<CenarioDaSaude> {
    const { T } = this;
    const gente: Record<string, string> = {};
    const chapa = await this.funcao(T, 'Chapeiro');
    for (const x of EQUIPE_DO_DESENHO) {
      const dela: LojaDoTeste = x.loja === 'centro' ? this.centro : this.norte;
      const nivel = x.funcao === 'Gerente' ? 'gerente' : 'execucao';
      const funcaoId = await this.funcao(T, x.funcao, nivel);
      await this.grupoDa(T, funcaoId, x.grupo!);
      const id = (gente[x.id] = await this.pessoa(T, x.nome, dela, { funcao: x.funcao, nivel }));
      for (const e of x.exames) {
        if (x.id === 'luana') await this.entrou(T, id, { inicio: '2027-01-22', exame: e.dia, funcaoId });
        else await this.exame(id, e, funcaoId);
      }
      for (const t of x.treinos) await this.treino(id, t);
      for (const e of x.pecas) await this.entrega(id, e);
      for (const a of x.afastamentos) await this.fora(T, id, a.primeiroDia, a.dias);
      if (x.mudanca) await this.mudanca(id, x.mudanca.dia, chapa);
    }
    return {
      gente, presidente: await this.usuario(T, 'Paula Presidente', 'presidente', null), gerente: await this.usuario(T, 'Gil Gerente', 'gerente', this.centro),
      gerenteDoNorte: await this.usuario(T, 'Nara Gerente', 'gerente', this.norte),
    };
  }
}
