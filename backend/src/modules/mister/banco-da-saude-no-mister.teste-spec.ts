import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { BancoDaSaude, SCHEMA, soATabela } from '../saude-trabalho/banco-da-saude.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA SPECS: a saúde e segurança no Mister (fase SS4), com o banco de verdade: o da saúde, com as tabelas do Mister por cima. Todas elas, e não só as que a
// conversa usa, porque uma das provas procura em cada uma o que contaram de um acidente.

/** Na ordem em que a nuvem as recebeu. A 417, a 419, a 446 e a 598 o banco da saúde já tem. */
export const DO_MISTER = [
  '415_ia_por_empresa', '418_mister_perguntas', '420_mister_relatorios', '424_mister_avaliacao', '428_mister_proposta', '432_mister_melhoria_decisao', '433_mister_proposta_link',
  '435_mister_instrucao_troca', '436_mister_numero_provedor', '437_mister_numero_qr', '439_mister_documento', '440_mister_conversa_config', '441_mister_nota',
  '443_mister_link_publico', '444_mister_recado', '447_mister_jeito', '449_mister_memoria', '452_mister_vigia', '462_mister_resumo_em_arquivo', '468_mister_desligamento',
  '472_mister_regra', '475_mister_lista_compra', '476_mister_sessao_pin', '478_mister_padrao', '484_mister_aparelho', '490_mister_analises', '491_mister_padrao_descarte',
  '492_mister_dado_informado', '493_mister_voz_com_emocao', '495_mister_lista_lida', '496_mister_boletim_do_ramo', '498_mister_linha_amanha', '501_mister_ligar_pela_ia',
  '502_mister_ia_forte_nas_tarefas', '503_mister_modelos_de_compra', '506_mister_respostas_escritas', '507_mister_pin_falado', '508_mister_aprendizado', '509_mister_imagem_na_conversa',
  '518_mister_documento_codigo_unico', '558_mister_marketing_ajustes', '574_mister_cache_e_citacao', '592_mister_diario', '595_mister_para_voce',
];

/** A 434 confere as restrições dela pelo nome no banco inteiro, e o banco de teste já pode tê-las em outro schema: daqui, só as tabelas. */
export const SO_AS_TABELAS = [['434_mister_analise', 'mister_analise'], ['434_mister_analise', 'mister_analise_proposta']] as const;

export class BancoDaSaudeNoMister extends BancoDaSaude {
  /** As tabelas do Mister, lidas do banco: a que uma migration nova criar entra sozinha na lista de cima e na procura. */
  doMister: string[] = [];

  override async montar(): Promise<void> {
    await super.montar();
    for (const nome of DO_MISTER) await this.aplicar(nome);
    for (const [migration, tabela] of SO_AS_TABELAS) await this.aplicarTexto(soATabela(migration, tabela));
    this.doMister = (await this.q(`select tablename from pg_tables where schemaname = $1 and tablename like 'mister\\_%' order by tablename`, [SCHEMA])).map((l) => l.tablename as string);
  }
  /**
   * As do Mister moram só no schema da spec: esvaziam de uma vez, sem a ordem de quem aponta para quem. E de novo no impasse: a spec que apaga a
   * pessoa dela no mesmo banco passa por estas tabelas, que apontam para a pessoa (ERR-481).
   */
  override async limpar(): Promise<void> {
    await repetirNoImpasse(() => this.q(`truncate ${this.doMister.join(', ')} cascade`), { tentativas: 8 });
    await super.limpar();
  }

  /** Em que tabelas do Mister ficou gravado um texto assim. */
  async ondeFicou(padrao: RegExp): Promise<string[]> {
    const achadas: string[] = [];
    for (const t of this.doMister) if ((await this.q(`select 1 from ${t} x where to_jsonb(x)::text ~* $1 limit 1`, [padrao.source])).length) achadas.push(t);
    return achadas;
  }
  /** Até onde vai a trilha da empresa. Ela só cresce: cada prova olha do ponto em que começou. */
  marcoDaTrilha = async (): Promise<string> => (await this.q('select coalesce(max(seq), 0)::text as n from audit_log where tenant_id = $1', [this.T]))[0].n;
  trilhaDesde = (marco: string): Promise<Array<{ acao: string; detalhe: any }>> =>
    this.q('select acao, detalhe from audit_log where tenant_id = $1 and seq > $2::bigint order by seq', [this.T, marco]);

  propostas = (): Promise<Array<{ id: string; procedimento: string; situacao: string; parametros: any; resultado: any; loja: string | null }>> =>
    this.q(`select id::text as id, procedimento, situacao, parametros, resultado, unidade_id::text as loja from mister_proposta where tenant_id = $1 order by criada_em, id`, [this.T]);
}
