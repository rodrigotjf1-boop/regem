import type { AuthUser } from '../../auth/auth-user';
import { perfilPadrao } from '../../auth/permissoes';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { CampanhasParaAvisarService } from '../campanhas-com-teto/campanhas-para-avisar.service';
import { CampanhasPeloMisterService } from '../campanhas-com-teto/campanhas-pelo-mister.service';
import { pecas, Semente, type Pecas } from '../campanhas-com-teto/semente-das-campanhas.teste-spec';
import type { PratoDoQuadro } from '../lucro-do-prato/quadro-do-lucro';
import { SCHEMA } from '../prazos-pessoas/banco-dos-prazos.teste-spec';
import { soATabela } from '../saude-trabalho/banco-da-saude.teste-spec';
import { AvisoDaEscolhaService } from '../vagas-em-ordem/aviso-da-escolha.service';
import { BancoDasVagas } from '../vagas-em-ordem/banco-das-vagas.teste-spec';
import { pecasDasVagas, type PecasDasVagas } from '../vagas-em-ordem/pecas-das-vagas.teste-spec';
import { VagasPeloMisterService } from '../vagas-em-ordem/vagas-pelo-mister.service';
import { DO_MISTER, SO_AS_TABELAS } from './banco-da-saude-no-mister.teste-spec';
import { situacoesDasCampanhasNaVolta } from './mister-avisos-campanhas.leitura';
import { situacoesDasVagasNaVolta } from './mister-avisos-vagas.leitura';
import { MisterCampanhasVagasToquesService } from './mister-campanhas-vagas-toques.service';
import { MisterCampanhasService } from './mister-campanhas.service';
import { type AreaDaProva, type Dita, MisterDaSaude, type Passo } from './mister-da-saude.teste-spec';
import { MisterPropostasService } from './mister-propostas.service';
import { MisterVagasService } from './mister-vagas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA SPECS: as campanhas com teto e as vagas em ordem no Mister (fase CV5), com o banco de verdade: o das vagas (que já é o das campanhas), com as
// tabelas do Mister por cima. A conversa é a de prova da saúde e segurança, com os serviços de verdade destas duas áreas.

/** As do Mister que o banco dos prazos ainda não tem. A 419 e a 598 ele já aplica. */
const CADEIA = [...DO_MISTER, '417_mister_numero_e_entrada', '446_mister_aviso_valores'].sort();

export class BancoDasCampanhasEVagasNoMister extends BancoDasVagas {
  doMister: string[] = [];

  override async montar(): Promise<void> {
    await super.montar();
    for (const nome of CADEIA) await this.aplicar(nome);
    for (const [migration, tabela] of SO_AS_TABELAS) await this.aplicarTexto(soATabela(migration, tabela));
    this.doMister = (await this.q(`select tablename from pg_tables where schemaname = $1 and tablename like 'mister\\_%' order by tablename`, [SCHEMA])).map((l) => l.tablename as string);
  }
  /** As do Mister moram só no schema da spec, e apontam para a pessoa: esvaziam antes dela, de novo no impasse (ERR-481). */
  override async limpar(): Promise<void> {
    await repetirNoImpasse(() => this.q(`truncate ${this.doMister.join(', ')} cascade`), { tentativas: 8 });
    // O Liame de uma prova não vale na outra. Só as tabelas daqui: as de mesmo nome do banco dividido não são desta spec.
    await this.q(['marketing_resumo', 'integracao_ligacao', 'integracao_token_loja'].map((t) => `drop table if exists ${SCHEMA}.${t}`).join('; '));
    await super.limpar();
    await this.q(`update colaborador set perfil_acesso_id = null where tenant_id = $1 and perfil_acesso_id is not null`, [this.T]);
    await this.esvaziar(['perfil_acesso', 'modulo_ativacao']);
  }

  propostas = (): Promise<Array<{ id: string; procedimento: string; situacao: string; parametros: any; resultado: any }>> =>
    this.q(`select id::text as id, procedimento, situacao, parametros, resultado from mister_proposta where tenant_id = $1 order by criada_em, id`, [this.T]);
  /** Em que tabelas do Mister ficou gravado um texto assim. */
  async ondeFicou(padrao: RegExp): Promise<string[]> {
    const achadas: string[] = [];
    for (const t of this.doMister) if ((await this.q(`select 1 from ${t} x where to_jsonb(x)::text ~* $1 limit 1`, [padrao.source])).length) achadas.push(t);
    return achadas;
  }
  /** Tira (ou põe) uma área do perfil desta pessoa. */
  async comPerfil(u: AuthUser, areas: Record<string, boolean>): Promise<void> {
    const id = await this.novo('perfil_acesso', { tenant_id: u.tenantId, nome: `Perfil de ${u.nome}`, nivel: u.categoria, permissoes: JSON.stringify({ ...perfilPadrao(u.categoria as any).permissoes, ...areas }) });
    await this.q(`update colaborador set perfil_acesso_id = $2 where id = $1`, [u.colaboradorId, id]);
  }
}

export class MisterDasCampanhasEVagas extends MisterDaSaude {
  /** O que o quadro do lucro diria dos pratos. */
  readonly pratos: PratoDoQuadro[] = [];
  campanhas!: Pecas;
  vagas!: PecasDasVagas;
  semente!: Semente;
  private paraAvisar!: CampanhasParaAvisarService;

  constructor(readonly b: BancoDasCampanhasEVagasNoMister) {
    // A conversa de prova só usa deste banco a consulta, a trilha e a empresa. Aqui a trilha se faz na hora: ela pede o banco já montado.
    super(Object.create(b, { auditoria: { get: () => b.auditoria() } }));
  }

  protected override daArea(): AreaDaProva {
    const { b } = this;
    const c = (this.campanhas = pecas(b, { pratos: this.pratos }));
    const v = (this.vagas = pecasDasVagas(b));
    return {
      prontos: [
        [CampanhasPeloMisterService, new CampanhasPeloMisterService(c.propostas, c.resultados, c.decidir, c.mandar, c.pin)],
        [VagasPeloMisterService, new VagasPeloMisterService(v.telas, v.convites, v.abertas)],
        [AvisoDaEscolhaService, this.daEscolha()],
      ],
      doMister: [MisterCampanhasService, MisterVagasService, MisterCampanhasVagasToquesService],
      situacoes: async (agora) => [...(await situacoesDasCampanhasNaVolta(b.db, [b.T], agora, this.paraAvisar)), ...(await situacoesDasVagasNaVolta(b.db, v.modulos, [b.T], agora))],
    };
  }
  /** Quem recebe o aviso da escolha, pela mesma régua da entrega. */
  daEscolha = (): AvisoDaEscolhaService => new AvisoDaEscolhaService(this.b.db, (this.vagas ?? pecasDasVagas(this.b)).modulos);

  override denovo(): void {
    super.denovo();
    for (const l of [this.pratos, this.campanhas.zap.saidas, this.vagas.saidas, this.vagas.avisados]) l.length = 0;
    this.semente = new Semente(this.b);
    // Ele guarda o que leu por alguns minutos, e o relógio de cada prova começa na mesma hora.
    this.paraAvisar = new CampanhasParaAvisarService(this.b.db, this.campanhas.propostas, this.campanhas.resultados);
  }

  /** A página compara o prazo com o relógio do Regem, que aqui está parado noutro dia, e a gravação, com o do banco: vale o mais tarde dos dois. */
  digitaOPin = async (d: Dita, pin: string): Promise<Dita[]> => {
    const codigo = d.link?.url.split('/m/')[1];
    if (!codigo) throw new Error(`sem o link do PIN: ${d.texto}`);
    await this.b.q(`update mister_proposta set vence_em = greatest(now(), $2::timestamptz) + interval '20 minutes' where tenant_id = $1 and situacao = 'proposta' and vence_em > now()`, [this.b.T, new Date()]);
    return this.dizendo([], () => this.um(MisterPropostasService).autorizarPeloLink(codigo, pin));
  };

  /** As ferramentas que foram oferecidas à IA no último pedido. */
  oferecidas = (): string[] => (this.pedidos[this.pedidos.length - 1]?.tools ?? []).map((t: any) => t.name as string);
}

export const diz = (frase: string): Passo => ({ diz: frase });
export const semNbsp = (s: string): string => s.replace(/\u00a0/g, ' ');
export const ditas = (l: readonly Dita[]): string[] => l.map((d) => semNbsp(d.texto));
/** O que saiu para esta pessoa. */
export const para = (l: readonly Dita[], quem: string): Dita[] => l.filter((d) => d.para === quem);
