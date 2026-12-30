import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { idDoAutor } from '../../common/autor-da-acao';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { exigirCorpoVazio } from '../conta-do-dia/acesso-da-conta';
import { DocumentoService } from '../documento/documento.service';
import { linkVencido, linkVivoPeloCodigo, type LinkVivo } from '../convocacao/link-do-trabalhador';
import { dataEHoraNaLoja } from '../convocacao/textos';
import { MuralService } from '../mural/mural.service';
import { nomeDaAnotacao } from './frases-da-saude';
import { doAviso, itensParaConfirmar, type ItemParaConfirmar } from './para-confirmar';
import { esperaPorEla } from './pessoa-na-tela';
import { avisoParaEla } from './saude-mural.service';
import { exigirDisponivel, linhas, naoAchei, naVezDaEmpresa, saudeESegurancaDisponivel, UUID, type Executor } from './saude-trabalho.comum';
import { lerEquipeDaSaude, type EquipeDaSaude, type PessoaLida } from './saude-trabalho.leitura';

// O QUE A PRÓPRIA PESSOA CONFIRMA: que leu o texto do extintor, que fez um treino, que recebeu um equipamento, que leu a nomeação da
// prevenção (e aí a ciência do papel, em Documentos, vai junto) e que leu o aviso do mural que a loja lembrou. Só o que é dela, e só ela: em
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
const TABELA = { treino: 'sst_treino', entrega: 'sst_entrega', nomeacao: 'sst_nomeacao' } as const;
const ehDaqui = (que: string): que is keyof typeof TABELA => Object.keys(TABELA).includes(que);

const jaLeu = async (ex: Executor, ela: Ela, id: string): Promise<boolean> =>
  linhas(
    await ex.execute(sql`
      select 1 from sst_mural x join comunicado_leitura l on l.comunicado_id = x.comunicado_id and l.tenant_id = x.tenant_id
       where x.id = ${id}::uuid and x.tenant_id = ${ela.tenantId}::uuid and l.colaborador_id = ${ela.id}::uuid`),
  ).length > 0;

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
    const [l] = linhas(await this.db.execute(sql`select exists (select 1 from sst_treino where ${dela}) or exists (select 1 from sst_entrega where ${dela}) or exists (select 1 from sst_nomeacao where ${dela}) as algo`));
    const aviso = await avisoParaEla(this.db, ela.tenantId, ela.id);
    const doMural = aviso ? [doAviso(aviso)] : [];
    if (!l.algo) return doMural;
    const { x, e } = await this.ler(this.db, ela, agora);
    return [...(x ? itensParaConfirmar(x, e.ajustes.confirma) : []), ...doMural];
  }

  private async ler(ex: Executor, ela: Ela, agora: Date): Promise<{ e: EquipeDaSaude; x: PessoaLida | null }> {
    const e = await lerEquipeDaSaude(ex, { tenantId: ela.tenantId, unidade: null, presidente: true }, agora, [ela.id]);
    return { e, x: e.pessoas[0] ?? null };
  }

  private async confirmar(ela: Ela, por: Por, que: string, linha: string, agora: Date): Promise<Confirmou> {
    if (que === 'aviso') return { ...(await this.leuOAviso(ela, linha)), itens: await this.itens(ela, agora) };
    if (!ehDaqui(que)) throw naoEspera();
    const feito = await naVezDaEmpresa(this.db, ela.tenantId, async (tx): Promise<Omit<Confirmou, 'itens'>> => {
      const { e, x } = await this.ler(tx, ela, agora);
      if (!x) throw naoEspera();
      const esta = <T extends { id: string }>(l: readonly T[]): T | undefined => l.find((y) => y.id === String(linha).toLowerCase());
      const { treinos, entregas, nomeada } = esperaPorEla(x, e.ajustes.confirma);
      const l = que === 'treino' ? esta(treinos) : que === 'entrega' ? esta(entregas) : esta(nomeada ? [nomeada] : []);
      if (!l) {
        const ja = que === 'treino' ? esta(x.treinos) : que === 'entrega' ? esta(x.entregas) : esta(x.nomeada ? [x.nomeada] : []);
        if (!ja?.confirmadoEm) throw naoEspera();
        return { feito: `Já estava confirmado, em ${dataEHoraNaLoja(ja.confirmadoEm, x.fuso)}.`, repetida: true };
      }
      // A leitura do extintor só ganha o dia agora: é quando ela leu.
      const { hoje } = x.loja;
      const semDia = 'dia' in l && !l.dia;
      await tx.execute(sql`
        update ${sql.identifier(TABELA[que])} set confirmado_em = clock_timestamp(), confirmado_como = ${por.como} ${semDia ? sql`, dia = ${hoje}::date` : sql``}
         where id = ${l.id}::uuid and tenant_id = ${ela.tenantId}::uuid and colaborador_id = ${ela.id}::uuid and confirmado_em is null and desfeito_em is null`);
      if ('documentoId' in l && l.documentoId) await new DocumentoService(tx as DrizzleDB).darCiencia(ela.tenantId, l.documentoId, ela.id);
      await this.auditoria.registrarNaTransacao(tx, {
        tenantId: ela.tenantId, unidadeId: x.loja.id, atorId: ela.id, atorPerfil: por.perfil, atorTipo: 'colaborador', tipo: 'colaborador', acao: 'saude_trabalho_confirmou',
        entidadeTipo: 'colaborador', entidadeId: ela.id, detalhe: { pessoa: x.p.nome, confirmou: 'de' in l ? 'nomeação da prevenção' : nomeDaAnotacao(l), dia: 'dia' in l && l.dia ? l.dia : hoje }, origem: por.origem,
      });
      return { feito: 'Confirmado.', repetida: false };
    });
    return { ...feito, itens: await this.itens(ela, agora) };
  }

  /** A leitura é a do mural, a mesma de quem lê por lá: ela não vai para a trilha, porque lá também não vai. */
  private async leuOAviso(ela: Ela, linha: string): Promise<Omit<Confirmou, 'itens'>> {
    const id = String(linha).toLowerCase();
    const aviso = await avisoParaEla(this.db, ela.tenantId, ela.id);
    if (aviso?.id !== id) {
      if (UUID.test(id) && (await jaLeu(this.db, ela, id))) return { feito: 'Você já tinha lido.', repetida: true };
      throw naoEspera();
    }
    await new MuralService(this.db).confirmarLeitura({ tenantId: ela.tenantId, colaboradorId: ela.id } as AuthUser, aviso.comunicadoId);
    return { feito: 'Obrigado por ler.', repetida: false };
  }
}
