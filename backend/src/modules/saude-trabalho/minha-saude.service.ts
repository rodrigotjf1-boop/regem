import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { idDoAutor } from '../../common/autor-da-acao';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { exigirCorpoVazio } from '../conta-do-dia/acesso-da-conta';
import { linkVencido, linkVivoPeloCodigo, type LinkVivo } from '../convocacao/link-do-trabalhador';
import { dataEHoraNaLoja } from '../convocacao/textos';
import { nomeDaAnotacao } from './frases-da-saude';
import { itensParaConfirmar, type ItemParaConfirmar } from './para-confirmar';
import { esperaPorEla } from './pessoa-na-tela';
import { exigirDisponivel, linhas, naoAchei, naVezDaEmpresa, saudeESegurancaDisponivel, type Executor } from './saude-trabalho.comum';
import { lerEquipeDaSaude, type EquipeDaSaude, type PessoaLida } from './saude-trabalho.leitura';

// O QUE A PRÓPRIA PESSOA CONFIRMA: que leu o texto do extintor, que fez um treino, que recebeu um equipamento. Só o que é dela, e só ela: em
// Tarefas, pela sessão dela; sem login, pela página do link que chegou no celular dela. Não há rota em que outra pessoa confirme.
//
// O de outra pessoa, o que alguém desfez e o que não existe têm a mesma resposta. Confirmar de novo devolve a primeira vez.

/** Quem confirma e por onde. */
interface Ela {
  tenantId: string;
  id: string;
}
type Por = { como: 'celular'; perfil: string; origem: string } | { como: 'pagina'; perfil: null; origem: 'pagina' };

export interface ParaEla {
  itens: ItemParaConfirmar[];
}
export interface Confirmou extends ParaEla {
  feito: string;
  /** Já estava confirmado: nada foi gravado de novo. */
  repetida: boolean;
}

const naoEspera = () => naoAchei('Isto não espera mais por você. Atualize a tela.', 'ANOTACAO_NAO_ENCONTRADA');
const TABELA = { treino: 'sst_treino', entrega: 'sst_entrega' } as const;

@Injectable()
export class MinhaSaudeService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** Em Tarefas. Com a peça desligada, ou para o suporte da DMS, nada aparece e nada é lido. */
  async emTarefas(u: AuthUser, agora = new Date()): Promise<ParaEla> {
    const id = idDoAutor(u);
    if (!saudeESegurancaDisponivel() || !id) return { itens: [] };
    return { itens: await this.itens({ tenantId: u.tenantId, id }, agora) };
  }

  async naPagina(codigo: unknown, agora = new Date()): Promise<ParaEla> {
    if (!saudeESegurancaDisponivel()) return { itens: [] };
    return { itens: await this.itens(await this.doLink(codigo), agora) };
  }

  async confirmarEmTarefas(u: AuthUser, que: string, linha: string, corpo: unknown, agora = new Date()): Promise<Confirmou> {
    exigirDisponivel();
    exigirCorpoVazio(corpo);
    const id = idDoAutor(u);
    if (!id) throw naoEspera();
    return this.confirmar({ tenantId: u.tenantId, id }, { como: 'celular', perfil: u.categoria, origem: u.origem ?? 'web' }, que, linha, agora);
  }

  async confirmarNaPagina(codigo: unknown, que: string, linha: string, corpo: unknown, agora = new Date()): Promise<Confirmou> {
    exigirDisponivel();
    const ela = await this.doLink(codigo);
    exigirCorpoVazio(corpo);
    return this.confirmar(ela, { como: 'pagina', perfil: null, origem: 'pagina' }, que, linha, agora);
  }

  private async doLink(codigo: unknown): Promise<Ela> {
    const link: LinkVivo | null = await linkVivoPeloCodigo(this.db, codigo);
    if (!link) throw linkVencido();
    return { tenantId: link.tenantId, id: link.colaboradorId };
  }

  /** Tarefas abre muitas vezes, e quase nunca há o que confirmar: só com algo esperando a pessoa é lida inteira. */
  private async itens(ela: Ela, agora: Date): Promise<ItemParaConfirmar[]> {
    const dela = sql`tenant_id = ${ela.tenantId}::uuid and colaborador_id = ${ela.id}::uuid and confirmado_em is null and desfeito_em is null`;
    const [l] = linhas(await this.db.execute(sql`select exists (select 1 from sst_treino where ${dela}) or exists (select 1 from sst_entrega where ${dela}) as algo`));
    if (!l.algo) return [];
    const { x, e } = await this.ler(this.db, ela, agora);
    return x ? itensParaConfirmar(x, e.ajustes.confirma) : [];
  }

  private async ler(ex: Executor, ela: Ela, agora: Date): Promise<{ e: EquipeDaSaude; x: PessoaLida | null }> {
    const e = await lerEquipeDaSaude(ex, { tenantId: ela.tenantId, unidade: null, presidente: true }, agora, [ela.id]);
    return { e, x: e.pessoas[0] ?? null };
  }

  private async confirmar(ela: Ela, por: Por, que: string, linha: string, agora: Date): Promise<Confirmou> {
    if (que !== 'treino' && que !== 'entrega') throw naoEspera();
    const feito = await naVezDaEmpresa(this.db, ela.tenantId, async (tx): Promise<Omit<Confirmou, 'itens'>> => {
      const { e, x } = await this.ler(tx, ela, agora);
      if (!x) throw naoEspera();
      const esta = <T extends { id: string }>(l: readonly T[]): T | undefined => l.find((y) => y.id === String(linha).toLowerCase());
      const { treinos, entregas } = esperaPorEla(x, e.ajustes.confirma);
      const l = que === 'treino' ? esta(treinos) : esta(entregas);
      if (!l) {
        const ja = que === 'treino' ? esta(x.treinos) : esta(x.entregas);
        if (!ja?.confirmadoEm) throw naoEspera();
        return { feito: `Já estava confirmado, em ${dataEHoraNaLoja(ja.confirmadoEm, x.fuso)}.`, repetida: true };
      }
      // A leitura do extintor só ganha o dia agora: é quando ela leu.
      const { hoje } = x.loja;
      await tx.execute(sql`
        update ${sql.identifier(TABELA[que])} set confirmado_em = clock_timestamp(), confirmado_como = ${por.como} ${l.dia ? sql`` : sql`, dia = ${hoje}::date`}
         where id = ${l.id}::uuid and tenant_id = ${ela.tenantId}::uuid and colaborador_id = ${ela.id}::uuid and confirmado_em is null and desfeito_em is null`);
      await this.auditoria.registrarNaTransacao(tx, {
        tenantId: ela.tenantId, unidadeId: x.loja.id, atorId: ela.id, atorPerfil: por.perfil, atorTipo: 'colaborador', tipo: 'colaborador', acao: 'saude_trabalho_confirmou',
        entidadeTipo: 'colaborador', entidadeId: ela.id, detalhe: { pessoa: x.p.nome, confirmou: nomeDaAnotacao(l), dia: l.dia ?? hoje }, origem: por.origem,
      });
      return { feito: 'Confirmado.', repetida: false };
    });
    return { ...feito, itens: await this.itens(ela, agora) };
  }
}
