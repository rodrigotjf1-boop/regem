import { randomInt, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFusoDaLoja } from '../../common/data';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { SO_O_PAPEL_COM_ARQUIVO } from '../pacote-contador/papel-com-arquivo.teste-spec';
import { BancoDosPrazos, type LinhaDaConferencia, type LojaDoTeste } from '../prazos-pessoas/banco-dos-prazos.teste-spec';
import { mesmaPeca, type Exame, type PecaEntregue, type TreinoFeito } from './contas-da-saude';
import { EQUIPE_DO_DESENHO } from './equipe-do-desenho.teste-spec';
import type { Grupo, MotivoDaTroca } from './regras-da-saude';
import { ACOES, LOJAS_DO_DESENHO, NOMEACOES, PROGRAMAS } from './loja-do-desenho.teste-spec';
import { travaDaEmpresa } from './saude-trabalho.comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O banco de verdade da saúde e segurança: o dos prazos das pessoas (schema próprio, as mesmas empresas, lojas e pessoas) com as tabelas
// daqui por cima, a página da pessoa sem login (590), o uniforme da loja (607), as conversas do WhatsApp (215, 227 e 342), os avisos do
// Mister (417, 419 e 446) e o pacote do contador (631), por onde o papel do acidente sai. Das que não cabem aqui inteiras, só a tabela que a
// saúde lê: o entregador (594), o contato do contador (620) e a batida do servidor da loja (264).

export { recusaDe, SCHEMA, SO_O_RELOGIO, URL_PG, type LojaDoTeste } from '../prazos-pessoas/banco-dos-prazos.teste-spec';

export const DESTA_FRENTE = '632_saude_e_seguranca';
/** A loja, o acidente e as conversas (SS2 a SS4). */
export const DA_LOJA = '642_saude_loja_e_acidente';
/** Fora do schema da spec: a configuração do WhatsApp e os módulos ligados. */
const DO_BANCO_DIVIDIDO = ['cardapio_config', 'modulo_ativacao'];
/** Fora do schema também: o que a loja já usa em outras telas, e a parte "Loja" só lê. */
const DAS_OUTRAS_TELAS = [
  'ponto_ajuste', 'tarefa_instancia', 'tarefa_def', 'comunicado_leitura', 'comunicado', 'checklist_item', 'checklist', 'aparelho', 'equipamento', 'cupom', 'banner', 'campanha', 'ciencia', 'documento_controlado', 'alerta_kds',
];

/** Só uma tabela de uma migration, como ela a escreve. Quem a cria é o `aplicarTexto`, que trava a `empresa` primeiro (ERR-377). */
export const soATabela = (migration: string, tabela: string): string =>
  readFileSync(join(__dirname, '../../../../database/migrations', `${migration}.sql`), 'utf8').replace(/\r\n/g, '\n').match(new RegExp(`create table if not exists ${tabela} \\([\\s\\S]*?\\n\\);`))![0];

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

/** "Téo" vira "teo": o apelido por que a prova chama cada um. */
export const apelidoDe = (nome: string): string => nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(' ')[0];
/** O texto que o desenho segurou. */
export const TEXTO_QUE_PROMETE = 'Hoje tem frete grátis no bairro. Passou de 40 minutos, o lanche é grátis!';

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
  conferenciaDaLoja: LinhaDaConferencia[] = [];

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
    this.daTrilha(`saude_trabalho_${acao}`);
  /** A que só o presidente lê: a do acidente. */
  trilhaDoAcidente = (acao: string): Promise<any[]> => this.daTrilha(`so_presidente_saude_trabalho_acidente${acao}`);
  private daTrilha = (acao: string): Promise<any[]> =>
    this.q(`select detalhe, entidade_id::text as de, unidade_id::text as loja from audit_log where tenant_id = $1 and acao = $2 order by seq desc limit 5`, [this.T, acao]);
  naTrilha = async (acao: string): Promise<number> =>
    (await this.q(`select count(*)::int as n from audit_log where tenant_id = $1 and acao = $2`, [this.T, `saude_trabalho_${acao}`]))[0].n;

  /** Duas ao mesmo tempo, presas atrás da vez da empresa: as duas partem do mesmo estado. */
  juntas = <V>(...tarefas: Array<() => Promise<V>>): Promise<Array<PromiseSettledResult<V>>> =>
    this.aoMesmoTempo((c) => c.query('select pg_advisory_xact_lock(hashtext($1), 0)', [travaDaEmpresa(this.T)]), tarefas);

  override async montar(): Promise<void> {
    await super.montar();
    const deFora = ['215_whatsapp_mensagem', '342_robo_pausa_e_config', '417_mister_numero_e_entrada', '419_mister_avisos', '446_mister_aviso_valores', '590_convocacao', '607_uniforme_da_loja',
      '195_campanhas', '198_campanha_instancia_tipo', '226_campanha_marketing', '227_whatsapp_template', '228_campanha_ab_cliques',
      '477_campanha_premio_surpresa'];
    for (const nome of [...deFora, DESTA_FRENTE]) await this.aplicar(nome);
    for (const [migration, tabela] of [['594_entregador_motofrete', 'entregador_cadastro'], ['620_agenda_obrigacoes', 'obrigacao_ajuste'], ['264_sync_marcador_status_fila', 'edge_status']])
      await this.aplicarTexto(soATabela(migration, tabela));
    const aConferencia = (r: any): LinhaDaConferencia[] => (Array.isArray(r) ? r[r.length - 1] : r).rows;
    this.conferenciaDaSaude = aConferencia(await this.aplicar(DESTA_FRENTE));
    for (const nome of ['631_pacote_do_contador', DA_LOJA]) await this.aplicar(nome);
    this.conferenciaDaLoja = aConferencia(await this.aplicar(DA_LOJA));
    await this.aplicarTexto(SO_O_PAPEL_COM_ARQUIVO); // o papel avulso de hoje leva arquivo (644)
  }

  /** O que é de uma pessoa sai com ela; o que é da empresa e das funções, por aqui. */
  override async limpar(): Promise<void> {
    for (const t of [
      'sst_ajuste', 'sst_clinica', 'sst_grupo', 'sst_funcao_grupo', 'sst_acidente', 'sst_acao', 'sst_programa', 'sst_nomeacao', 'sst_mural', 'sst_camara', 'sst_texto', 'sst_pin',
      'pacote_recado', 'pacote_avulso', 'pacote_contato', 'pacote_pessoa', 'trabalhador_link', 'contratacao_ajuste', 'whatsapp_mensagem', 'whatsapp_template', 'robo_pausa',
      'mister_aviso', 'mister_aviso_regra', 'mister_vinculo', 'obrigacao_ajuste', 'edge_status', ...DO_BANCO_DIVIDIDO,
    ])
      await this.q(`delete from ${t} where tenant_id = any($1::uuid[])`, [[this.T, this.T2]]);
    await this.esvaziar(DAS_OUTRAS_TELAS);
    await super.limpar();
  }
  override async desmontar(): Promise<void> {
    for (const t of [...DAS_OUTRAS_TELAS, ...DO_BANCO_DIVIDIDO]) await this.admin?.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [[this.T, this.T2]]).catch(() => {});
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

  // ─── O ponto e o escritório do contador ────────────────────────────────────────────

  private nsr = 0;
  /** Uma batida no terminal da loja, com o instante escrito no relógio dela. */
  bateu = (colaboradorId: string, loja: LojaDoTeste, tipo: 'entrada' | 'intervalo_inicio' | 'intervalo_fim' | 'saida', quando: string): Promise<string> =>
    this.novo('ponto_marcacao', { tenant_id: this.T, unidade_id: loja.id, colaborador_id: colaboradorId, nsr: ++this.nsr, tipo, marcado_em: `${quando}:00-03:00`, origem: 'terminal' });

  /** Quem recebe no escritório, com o contato já conferido. */
  noEscritorio = (nome: string, cuida: 'folha' | 'fiscal' | 'tudo' = 'folha', email = `${apelidoDe(nome)}@escritorio.exemplo`): Promise<string> =>
    this.novo('pacote_pessoa', { tenant_id: this.T, nome, cuida, email, whatsapp: `55119${String(randomInt(1e8)).padStart(8, '0')}`, confirmado_em: '2026-01-02T12:00:00Z', criado_em: '2026-01-02T12:00:00Z' });

  /**
   * O papel do contador vale pelo relógio do banco, e o da prova fica parado no dia do desenho. Aqui os dois são um só, no dia em que a prova
   * roda: assim ela não depende de que dia é hoje.
   */
  async noRelogioDoBanco(): Promise<Date> {
    const agora = new Date((await this.q('select clock_timestamp() as agora'))[0].agora);
    jest.setSystemTime(agora);
    return agora;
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

  // ─── A loja ────────────────────────────────────────────────────────────────

  /** Um aparelho, como a Manutenção o guarda: o id nasce na tela. */
  aparelho = (loja: LojaDoTeste, nome: string, tipo: string, comprado_em: string | null = null): Promise<string> =>
    this.novo('aparelho', { id: randomUUID(), tenant_id: this.T, unidade_id: loja.id, nome, tipo, comprado_em });
  /** Uma tarefa que alguém concluiu, como Tarefas a guarda. */
  async tarefaFeita(loja: LojaDoTeste, titulo: string, quem: string, quando: string, foto: string | null = null, recorrencia_tipo = 'avulsa'): Promise<string> {
    const def = await this.novo('tarefa_def', { tenant_id: this.T, unidade_id: loja.id, titulo, recorrencia_tipo });
    await this.novo('tarefa_instancia', {
      tenant_id: this.T, unidade_id: loja.id, tarefa_def_id: def, data: dataNoFusoDaLoja(new Date(quando), 'America/Sao_Paulo'), colaborador_resolvido_id: quem, estado: 'feita', concluido_em: quando,
      concluido_por_id: quem, foto_ref: foto,
    });
    return def;
  }

  /** As duas lojas do desenho (`loja-do-desenho.teste-spec.ts`), gravadas pelas tabelas de onde o servidor as lê, e a equipe delas. */
  async lojasDoDesenho(): Promise<CenarioDaSaude> {
    const c = await this.equipeDoDesenho();
    const daqui = (l: LojaDoTeste) => ({ tenant_id: this.T, unidade_id: l.id, pedido: randomUUID(), anotado_por_nome: 'Paula Presidente' });
    for (const [qual, loja] of [['centro', this.centro], ['norte', this.norte]] as const) {
      const [p, n, conta] = [PROGRAMAS[qual], NOMEACOES[qual], LOJAS_DO_DESENHO[qual]];
      await this.novo('sst_programa', { ...daqui(loja), feito_em: p.feitoEm, saude_mental: p.saudeMental });
      await this.novo('sst_nomeacao', {
        ...daqui(loja), colaborador_id: c.gente[apelidoDe(n.nome)], de: n.de, treino_em: n.treinoEm, confirmado_em: `${n.de}T15:00:00Z`, confirmado_como: 'celular',
      });
      for (const a of ACOES[qual]) await this.novo('sst_acao', { ...daqui(loja), o_que: a.oQue, quem: a.quem, quem_id: c.gente[apelidoDe(a.quem)], ate: a.ate, feita_em: a.feitaEm });
      const { dia, hora, quem } = conta.saida.ultima!;
      await this.tarefaFeita(loja, 'Foto da saída livre e do extintor', c.gente[apelidoDe(quem!)], `${dia}T${hora}:00-03:00`, `foto-da-saida-${qual}`, 'diaria');
      if (conta.mural) {
        const comunicado_id = await this.novo('comunicado', { tenant_id: this.T, titulo: 'Vacina e exame preventivo', corpo: 'x', audiencia: 'loja', unidade_id: loja.id });
        await this.novo('sst_mural', { ...daqui(loja), comunicado_id, dia: conta.mural.dia });
        const leram = EQUIPE_DO_DESENHO.filter((x) => x.loja === qual).slice(0, conta.mural.leram);
        for (const x of leram) await this.novo('comunicado_leitura', { tenant_id: this.T, comunicado_id, colaborador_id: c.gente[x.id] });
      }
    }
    // Na Centro, o Téo moeu a carne sem o treino, chegou a fritadeira, e a campanha promete pressa.
    await this.tarefaFeita(this.centro, 'Moer a carne', c.gente.teo, '2027-02-21T17:00:00-03:00');
    await this.aparelho(this.centro, 'Fritadeira nova', 'fritadeira', '2027-02-18');
    await this.novo('sst_texto', {
      tenant_id: this.T, unidade_id: null, onde: 'campanha', nome: 'Campanha', texto: TEXTO_QUE_PROMETE, trecho: 'Passou de 40 minutos, o lanche é grátis!', que: 'atraso',
      anotado_por_nome: 'Marina', anotado_em: '2027-02-22T18:00:00Z',
    });
    // Na Norte, a câmara fria com a tela da cozinha ligada.
    await this.aparelho(this.norte, 'Câmara fria', 'frio', '2024-05-02');
    await this.novo('equipamento', { tenant_id: this.T, unidade_id: this.norte.id, nome: 'Tela da cozinha', tipo: 'kds', ativo: true, token: randomUUID() });
    await this.novo('sst_camara', { ...daqui(this.norte), quem: [c.gente.diego, c.gente.sofia], entrou_em: '2027-02-23T08:00:00-03:00', lembrado_em: '2027-02-23T09:40:00-03:00' });
    return c;
  }
}
