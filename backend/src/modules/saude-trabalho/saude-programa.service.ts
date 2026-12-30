import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { exigirCorpoVazio } from '../conta-do-dia/acesso-da-conta';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { TIPO_DO_PROGRAMA } from '../vencimentos/vencimentos.regras';
import { VencimentosService } from '../vencimentos/vencimentos.service';
import { porQueRever, programaAte } from './contas-da-loja';
import { ProgramaDto } from './dto/loja.dto';
import { diaBr } from './frases-da-saude';
import { conferirDia, pedidoUsado } from './gravacao-na-pessoa';
import type { LojaLida } from './loja.leitura';
import { abrirLoja, conferirVersaoDaLoja, lojaParaEla, naLoja, type AnotadoNaLoja } from './na-loja';
import {
  anotar, conflito, exigirDisponivel, exigirQueGrave, linhas, naoAchei, quemFaz, recusa, travaDaEmpresa, uuidOuNada, type Executor,
} from './saude-trabalho.comum';

/**
 * O PROGRAMA DE RISCOS: o dia em que foi feito e o papel dele. O papel mora em Vencimentos, com o prazo de lá, e os dois entram na mesma
 * transação: ou o papel e a data, ou nenhum. É por aqui, e só por aqui, que "Rever agora" vira "Em dia".
 */
@Injectable()
export class SaudeProgramaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly vencimentos: VencimentosService,
  ) {}

  /** "Já foi revisto": o dia do papel novo, com o arquivo quando há um para trocar em Vencimentos. */
  async revisto(u: AuthUser, unidade: string | null, loja: string, corpo: unknown, arquivo?: { buffer?: Buffer }, agora = new Date()): Promise<AnotadoNaLoja> {
    exigirDisponivel();
    exigirQueGrave(u);
    const d = lerPelaPorta(ProgramaDto, corpo);
    const saudeMental = d.saudeMental === 'nao_sei' ? null : d.saudeMental === 'sim';
    const { l } = await abrirLoja(this.db, u, unidade, loja, agora);
    const lojaId = l.loja.id!;
    const ja = await this.mesmoToque(this.db, u, lojaId, d.pedido, d.feitoEm, saudeMental);
    if (!ja) {
      conferirVersaoDaLoja(u, l, d.versao);
      this.conferir(l, d.feitoEm);
      const venceEm = programaAte({ feitoEm: d.feitoEm });
      const dentro = (tx: Executor, papelId: string): Promise<void> => this.gravar(tx, u, unidade, lojaId, { ...d, saudeMental, papelId }, agora);
      const papel = await this.vencimentos.emUsoDoTipo(u, lojaId, lojaId, TIPO_DO_PROGRAMA);
      const comArquivo = !!arquivo?.buffer?.length;
      if (papel && (await this.ehDeUmPrograma(u, papel.id))) {
        if (!comArquivo) throw recusa('Mande a foto ou o PDF do programa novo: ele entra em Vencimentos no lugar do anterior.', 'ARQUIVO_FALTA');
        if (venceEm <= l.loja.hoje) throw recusa(`Um programa de ${diaBr(d.feitoEm)} já passou dos 2 anos. Confira o dia do papel novo.`, 'DIA_FORA');
        await repetirNoImpasse(() => this.vencimentos.renovar(u, lojaId, papel.id, { venceEm }, arquivo as { buffer: Buffer }, { dentro, programa: true }));
      } else if (papel) {
        await repetirNoImpasse(() => this.vencimentos.editar(u, lojaId, papel.id, { venceEm }, comArquivo ? (arquivo as { buffer: Buffer }) : undefined, { dentro }));
      } else {
        const r = await repetirNoImpasse(() =>
          this.vencimentos.guardar(u, lojaId, { unidadeId: lojaId, tipo: TIPO_DO_PROGRAMA, venceEm }, comArquivo ? (arquivo as { buffer: Buffer }) : undefined, { dentro }));
        // O mesmo arquivo já estava em Vencimentos, e o papel não foi gravado de novo: falta ligar os dois.
        if ('jaGuardado' in r) await repetirNoImpasse(() => this.db.transaction((tx) => dentro(tx, r.id)));
      }
    }
    const aberta = await abrirLoja(this.db, u, unidade, loja, agora);
    const p = aberta.l.programa;
    const falta = p ? porQueRever(p, aberta.l.conta.mudou, aberta.l.loja.hoje) : [];
    const feito = ja ? 'Já estava anotado.' : `Anotado. ${falta.length ? 'Ainda há o que rever.' : `Vale até ${diaBr(programaAte({ feitoEm: d.feitoEm }))}.`}`;
    return { feito, repetido: ja, anotacao: null, loja: lojaParaEla(u, aberta) };
  }

  async desfazer(u: AuthUser, unidade: string | null, loja: string, programa: string, corpo: unknown, agora = new Date()): Promise<AnotadoNaLoja> {
    exigirDisponivel();
    exigirQueGrave(u);
    exigirCorpoVazio(corpo);
    const id = uuidOuNada(programa);
    return naLoja(this.db, u, unidade, loja, agora, async (tx, l) => {
      const [linha] = linhas(
        await tx.execute(sql`
          select desfeito_em is not null as desfeito, to_char(feito_em, 'YYYY-MM-DD') as dia from sst_programa
           where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and unidade_id = ${l.loja.id}::uuid`),
      );
      if (!linha) throw naoAchei('Esta anotação não está mais aqui. Abra de novo.', 'ANOTACAO_NAO_ENCONTRADA');
      if (linha.desfeito) return { feito: 'Já estava desfeito.', repetido: true };
      if (l.programa?.id !== id) throw conflito('Já há um programa mais novo nesta loja. Abra de novo.', 'LOJA_MUDOU');
      const quem = quemFaz(u);
      await tx.execute(sql`update sst_programa set desfeito_em = clock_timestamp(), desfeito_por = ${quem.id}::uuid, desfeito_por_nome = ${quem.nome} where id = ${id}::uuid`);
      await anotar(this.auditoria, tx, u, 'programa_desfeito', { dia: linha.dia }, { unidadeId: l.loja.id });
      return { feito: l.programa.papel ? 'Desfeito. O papel continua em Vencimentos.' : 'Desfeito.' };
    });
  }

  private conferir(l: LojaLida, feitoEm: string): void {
    const { hoje } = l.loja;
    conferirDia(feitoEm, { de: `${Number(hoje.slice(0, 4)) - 10}${hoje.slice(4)}`.replace('-02-29', '-02-28'), ate: hoje });
    if (l.programa && feitoEm <= l.programa.feitoEm)
      throw recusa(`O programa anotado é de ${diaBr(l.programa.feitoEm)}. O novo tem de ser de depois. Se aquele dia está errado, desfaça e anote de novo.`, 'DIA_FORA');
  }

  private async mesmoToque(ex: Executor, u: AuthUser, lojaId: string, pedido: string, feitoEm: string, saudeMental: boolean | null): Promise<boolean> {
    const [l] = linhas(
      await ex.execute(sql`
        select unidade_id::text as loja, anotado_por::text as por, to_char(feito_em, 'YYYY-MM-DD') as dia, saude_mental from sst_programa
         where tenant_id = ${u.tenantId}::uuid and pedido = ${pedido}::uuid limit 1`),
    );
    if (!l) return false;
    if (l.loja !== lojaId || l.por !== quemFaz(u).id || l.dia !== feitoEm || (l.saude_mental ?? null) !== saudeMental) throw pedidoUsado();
    return true;
  }

  private async ehDeUmPrograma(u: AuthUser, papel: string): Promise<boolean> {
    return linhas(await this.db.execute(sql`select 1 from sst_programa where tenant_id = ${u.tenantId}::uuid and papel_id = ${papel}::uuid and desfeito_em is null limit 1`)).length > 0;
  }

  /** Dentro da transação de Vencimentos: a vez da empresa, a loja como está agora, e a linha com o papel. */
  private async gravar(tx: Executor, u: AuthUser, unidade: string | null, lojaId: string, d: ProgramaDados, agora: Date): Promise<void> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${travaDaEmpresa(u.tenantId)}), 0)`);
    const { l } = await abrirLoja(tx, u, unidade, lojaId, agora);
    conferirVersaoDaLoja(u, l, d.versao);
    this.conferir(l, d.feitoEm);
    const quem = quemFaz(u);
    await tx.execute(sql`
      insert into sst_programa (tenant_id, unidade_id, feito_em, saude_mental, papel_id, pedido, anotado_por, anotado_por_nome)
      values (${u.tenantId}::uuid, ${lojaId}::uuid, ${d.feitoEm}::date, ${d.saudeMental}, ${d.papelId}::uuid, ${d.pedido}::uuid, ${quem.id}::uuid, ${quem.nome})`);
    await anotar(this.auditoria, tx, u, 'programa', { dia: d.feitoEm, saudeMental: d.saudeMental }, { unidadeId: lojaId });
  }
}
type ProgramaDados = { feitoEm: string; saudeMental: boolean | null; papelId: string; pedido: string; versao: string };
