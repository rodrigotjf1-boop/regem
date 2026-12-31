import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { BancoDoSalao, onde, SABADO, type QuemMexe } from '../regras-do-salao/banco-do-salao.teste-spec';
import { CobrancasService } from '../regras-do-salao/cobrancas.service';
import { SalaoPeloMisterService } from '../regras-do-salao/salao-pelo-mister.service';
import { SCHEMA, soATabela } from '../saude-trabalho/banco-da-saude.teste-spec';
import { OsTreinos } from '../treino-equipe/os-treinos.teste-spec';
import { SalaoParaAvisarService } from '../treino-equipe/salao-para-avisar.service';
import { TreinosPeloMisterService } from '../treino-equipe/treinos-pelo-mister.service';
import { DO_MISTER, SO_AS_TABELAS } from './banco-da-saude-no-mister.teste-spec';
import { situacoesDoSalaoNaVolta } from './mister-avisos-salao.leitura';
import { MisterAvisosService } from './mister-avisos.service';
import { MisterDaSaude, type AreaDaProva, type Dita, type Passo } from './mister-da-saude.teste-spec';
import { MisterSalaoService } from './mister-salao.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA SPECS: as regras do salão e os treinos no Mister (fase ST5), com o banco de verdade: o do salão, com as tabelas do Mister por cima, e a conversa inteira, da
// mensagem que chega à que sai. De mentira, só o que é de fora: o WhatsApp, a IA (a da conversa e a que escreve a aula) e o DMS Graph.

export const diz = (frase: string): Passo => ({ diz: frase });
export const ditas = (l: readonly Dita[]): string[] => l.map((d) => d.texto);

/** A Loja Centro do desenho. */
export interface ACasa {
  quem: QuemMexe;
  /** Com o curso, das 17:00 às 22:00 de sábado. */
  ana: string;
  /** Sem ele, das 18:00 à 01:00. */
  caio: string;
  /** Sem ele, e de folga no sábado. */
  duda: string;
  noite: { id: string; versao: number };
  lanche: string;
}

export class BancoDoSalaoNoMister extends BancoDoSalao {
  private doMister: string[] = [];

  override async montar(): Promise<void> {
    await super.montar();
    for (const nome of DO_MISTER) await this.aplicar(nome);
    for (const [migration, tabela] of SO_AS_TABELAS) await this.aplicarTexto(soATabela(migration, tabela));
    this.doMister = (await this.q(`select tablename from pg_tables where schemaname = $1 and tablename like 'mister\\_%' order by tablename`, [SCHEMA])).map((l) => l.tablename as string);
  }
  /** De uma vez, sem a ordem de quem aponta para quem, e de novo no impasse com a spec vizinha (ERR-481). */
  override async limpar(): Promise<void> {
    await repetirNoImpasse(() => this.q(`truncate ${this.doMister.join(', ')} cascade`), { tentativas: 8 });
    await super.limpar();
  }
  /** O perfil do gerente sem Checklist & registros. */
  async semOChecklist(u: AuthUser): Promise<void> {
    const [{ id }] = await this.q(
      `insert into perfil_acesso (tenant_id, nome, nivel, permissoes) values ($1, 'Gerente sem o checklist', 'gerente', '{"checklist": false}') on conflict (tenant_id, nivel) do update set permissoes = excluded.permissoes returning id`, [this.T],
    );
    await this.q(`update colaborador set perfil_acesso_id = $2 where id = $1`, [u.colaboradorId, id]);
  }
  /** O retrato das contas e da Escala: nada aqui pode mudar nenhuma das duas. */
  contasEEscala = async (): Promise<string> =>
    (await this.q(
      `select md5((select coalesce(string_agg(x::text, '|' order by x.id), '') from comanda x where x.tenant_id = $1) || (select coalesce(string_agg(x::text, '|' order by x.id), '') from comanda_item x where x.tenant_id = $1)
                || (select coalesce(string_agg(x::text, '|' order by x.id), '') from escala_alocacao x where x.tenant_id = $1)) as h`, [this.T],
    ))[0].h;
  propostas = (): Promise<Array<{ procedimento: string; situacao: string; parametros: any; loja: string | null }>> =>
    this.q(`select procedimento, situacao, parametros, unidade_id::text as loja from mister_proposta where tenant_id = $1 order by criada_em, id`, [this.T]);
  avisos = (): Promise<Array<{ tipo: string; chave: string; aberto: boolean }>> =>
    this.q(`select tipo, chave, resolvido_em is null as aberto from mister_aviso where tenant_id = $1 order by aberto_em, tipo, chave`, [this.T]);
}

export class MisterDoSalao extends MisterDaSaude {
  readonly treinos: OsTreinos;
  /** A leitura para os avisos, sem nada guardado de uma volta anterior: cada prova começa com uma. */
  paraAvisar!: SalaoParaAvisarService;

  constructor(readonly doSalao: BancoDoSalaoNoMister) {
    super(doSalao as any);
    this.treinos = new OsTreinos(doSalao);
  }
  protected override daArea(): AreaDaProva {
    const { db, auditoria, base, placas, noites, curso, recados, som, naConta, T } = this.doSalao;
    this.treinos.ligar();
    this.novaLeitura();
    return {
      prontos: [
        [SalaoPeloMisterService, new SalaoPeloMisterService(db, base, placas, noites, new CobrancasService(db, base, naConta, auditoria), curso, recados, som)],
        [TreinosPeloMisterService, new TreinosPeloMisterService(db, base, this.treinos.aulas, this.treinos.escrever)],
      ],
      doMister: [MisterSalaoService],
      situacoes: (agora) => {
        const avisos = this.um(MisterAvisosService) as any;
        return situacoesDoSalaoNaVolta(db, this.paraAvisar, (empresas, tipo) => avisos.comOAvisoLigado(empresas, tipo), [T], agora) as ReturnType<AreaDaProva['situacoes']>;
      },
    };
  }
  /** O show de sábado, a escala dele, três vendas de balcão com a taxa, e as três pessoas que falam com o Mister. */
  async aCasa(): Promise<ACasa> {
    const { doSalao: b } = this;
    const { T, centro } = b;
    const quem = await b.quemMexe();
    const [ana, caio, duda] = [await b.pessoa(T, 'Ana', centro), await b.pessoa(T, 'Caio', centro), await b.pessoa(T, 'Duda', centro)];
    await b.contar(quem.presidente, centro);
    await b.porta.anotarCurso(quem.gerente, onde(quem.gerente), ana, { lojaId: centro.id, id: randomUUID(), dia: '2026-09-10' });
    await b.naEscala(ana, centro, SABADO, '17:00', '22:00');
    await b.naEscala(caio, centro, SABADO, '18:00', '01:00');
    const { id, versao } = await b.show(quem.gerente, centro);
    const lanche = await b.novo('produto', { tenant_id: T, unidade_id: null, nome: 'X-Bacon', preco_venda: 30 });
    for (let i = 0; i < 3; i++) await b.conta({ taxa: 10, linhas: [[lanche, 1, 30]] });
    await this.ligar(quem.presidente, 'Paula');
    await this.ligar(quem.gerente, 'Gil');
    await this.ligar(quem.gerenteDoNorte, 'Nara');
    return { quem, ana, caio, duda, noite: { id, versao }, lanche };
  }
  novaLeitura(): void {
    this.paraAvisar = new SalaoParaAvisarService(this.doSalao.db, this.doSalao.base, this.doSalao.curso);
  }
  override denovo(): void {
    super.denovo();
    this.treinos.limpar();
    this.novaLeitura();
  }
}
