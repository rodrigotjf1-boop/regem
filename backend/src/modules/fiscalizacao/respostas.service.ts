import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { VencimentosService } from '../vencimentos/vencimentos.service';
import { alinharAsDatas } from './alinhar';
import { CasoDoBanco, oCru } from './casos.leitura';
import { colunasDoPrazo, conferirOPrazo, emColunas, prazoDoCorpo } from './corrigir';
import type { DecisaoDto, ProtocoloDto } from './dto/fiscalizacao.dto';
import { TEXTOS, conflito, exigirLigada, exigirPresidente, linhas, nomeDoAutor, recusar } from './fiscalizacao.comum';
import { Enviada, FotoConferida, TipoDeFoto, fotoConferida, guardarFoto } from './fotos.service';
import { Guardado, VezDoCasoService } from './vez-do-caso.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A RESPOSTA E A DECISÃO (QF-14): a conta só para com o protocolo, e quem entregou é uma pessoa. O Regem não entrega, não assina e não paga: ele anota o que já
// aconteceu. O papel em Vencimentos encerra e reabre na mesma transação, e cada passo se desfaz na ordem contrária: `passos` guarda como estava antes de cada um.

/** O que a entrega e a decisão mudam no caso. */
const DA_RESPOSTA = ['entregue_por', 'decisao', 'decisao_dia', 'decisao_centavos'] as const;
/** O que muda também quando o órgão abre um prazo novo. */
const DO_PRAZO = ['recebido_dia', 'recebido_hora', 'caixa_dia', 'prazo_unidade', 'prazo_quantos', 'prazo_ate', 'multa_centavos', 'rodada'] as const;
const SEM_RESPOSTA: Readonly<Record<string, null>> = { entregue_por: null, decisao: null, decisao_dia: null, decisao_centavos: null };

interface Passo {
  passo: 'protocolo' | 'decisao';
  /** A decisão abriu um prazo novo: voltar atrás também encerra o papel de novo. */
  reabriu: boolean;
  antes: { caso: Record<string, unknown>; papel?: Record<string, any> };
}
const estes = (l: Readonly<Record<string, unknown>>, campos: readonly string[]): Record<string, unknown> => Object.fromEntries(campos.map((k) => [k, l[k] ?? null]));

@Injectable()
export class RespostasDoFiscalService {
  constructor(
    private readonly vez: VezDoCasoService,
    private readonly vencimentos: VencimentosService,
  ) {}

  /**
   * "Já entreguei": o número do protocolo, ou "não me deram número" dito por quem entregou, o dia e quem entregou. `multa` é a que foi paga, sem defesa: não tem
   * protocolo. Dois toques valem um, e a foto do comprovante entra junto.
   */
  async protocolo(u: AuthUser, unidade: string | null, id: string, d: ProtocoloDto, arquivo: Enviada | undefined, agora = new Date()): Promise<Guardado> {
    exigirLigada();
    exigirPresidente(u);
    const foto = fotoConferida(arquivo);
    const como = d.como ?? 'defesa';
    const protocolo = d.numero?.replace(/\s+/g, ' ').trim() || null;
    if (como === 'multa') {
      if (protocolo || d.semNumero || d.quem) recusar(TEXTOS.multaNaoSeEntrega, 'MULTA_NAO_SE_ENTREGA');
    } else {
      if (protocolo && d.semNumero) recusar(TEXTOS.umOuOutro, 'UM_OU_OUTRO');
      if (!protocolo && !d.semNumero) recusar(TEXTOS.digaOProtocolo, 'DIGA_O_PROTOCOLO');
      if (!d.quem) recusar(TEXTOS.digaQuemEntregou, 'DIGA_QUEM_ENTREGOU');
    }
    const detalhe = { como, quem: d.quem ?? null, protocolo };
    return this.vez.naVez(u, unidade, id, agora, async (tx, { c }) => {
      if (await this.vez.jaFoi(tx, c, u, d.versao, 'entregou', { dia: d.dia, detalhe })) return this.soAFoto(tx, u, c, 'comprovante', foto);
      this.vez.conferirVersao(c, d.versao);
      this.vez.conferirAcao(c, 'protocolo');
      if (como === 'multa' && c.tipo !== 'auto') recusar(TEXTOS.multaSoNoAuto, 'MULTA_SO_NO_AUTO');
      if (d.dia > c.agora.dia) recusar(TEXTOS.diaAFrente, 'DIA_A_FRENTE');
      if (c.recebidoDia && d.dia < c.recebidoDia) recusar(TEXTOS.antesDeChegar, 'ANTES_DE_CHEGAR');

      const passo: Passo = { passo: 'protocolo', reabriu: false, antes: { caso: estes(await oCru(tx, u.tenantId, c.id), DA_RESPOSTA) } };
      const [encerrou] = linhas(
        await tx.execute(sql`
          update vencimento_papel
             set encerrado_como = ${como}, encerrado_dia = ${d.dia}::date, encerrado_protocolo = ${protocolo}::text, encerrado_em = clock_timestamp(), encerrado_por = ${u.colaboradorId}::uuid,
                 encerrado_por_nome = ${nomeDoAutor(u)}, atualizado_em = clock_timestamp()
           where id = ${c.papelId}::uuid and tenant_id = ${u.tenantId}::uuid and encerrado_em is null returning id`),
      );
      if (!encerrou) throw conflito(TEXTOS.mudou, 'MUDOU', { versao: c.versao });
      await this.vencimentos.anotar(tx, u, c.papelId as string, 'encerrou', { como, dia: d.dia, protocolo });
      if (foto) await guardarFoto(tx, u, 'comprovante', c.lojaId, { casoId: c.id }, foto);
      return this.vez.mudar(tx, c, u, [...emColunas({ ...SEM_RESPOSTA, entregue_por: d.quem ?? null }), sql`passos = passos || ${JSON.stringify([passo])}::jsonb`], {
        tipo: 'entregou', dia: d.dia, detalhe,
      });
    });
  }

  /**
   * "Chegou a decisão": aceita encerra; a multa que ficou encerra, ou abre o prazo para recorrer; e quando pediram mais papéis começa um prazo novo, que é o do papel
   * que chegou agora. O dia, a hora e o prazo do primeiro papel deixam de valer, e voltam se a pessoa desfizer.
   */
  async decisao(u: AuthUser, unidade: string | null, id: string, d: DecisaoDto, arquivo: Enviada | undefined, agora = new Date()): Promise<Guardado> {
    exigirLigada();
    exigirPresidente(u);
    const foto = fotoConferida(arquivo);
    const prazo = prazoDoCorpo(d) ?? null;
    if (d.como === 'aceita' && prazo) recusar(TEXTOS.aceitaNaoTemPrazo, 'ACEITA_NAO_TEM_PRAZO');
    if (d.como !== 'multa' && d.valor !== undefined && d.valor !== null) recusar(TEXTOS.valorSoNaMulta, 'VALOR_SO_NA_MULTA');
    if (d.como === 'mais_papeis' && !prazo) recusar(TEXTOS.prazoIncompleto, 'PRAZO_INCOMPLETO');
    const recurso = d.como === 'multa' && !!prazo && prazo !== 'sem';
    const abre = recurso || d.como === 'mais_papeis';
    const novoPrazo = abre ? prazo : null;
    const valor = d.valor ?? null;
    // O prazo novo vai no detalhe: o mesmo toque com outro prazo não é o mesmo toque.
    const detalhe = { como: d.como, valor, recurso, prazoComo: d.prazoComo ?? null, prazoQuantos: d.prazoQuantos ?? null, prazoAte: d.prazoAte ?? null };
    return this.vez.naVez(u, unidade, id, agora, async (tx, { c }) => {
      if (await this.vez.jaFoi(tx, c, u, d.versao, 'decidiu', { dia: d.dia, detalhe })) return this.soAFoto(tx, u, c, 'decisao', foto);
      this.vez.conferirVersao(c, d.versao);
      this.vez.conferirAcao(c, 'decisao');
      if (d.dia > c.agora.dia) recusar(TEXTOS.diaAFrente, 'DIA_A_FRENTE');
      if (c.entregueDia && d.dia < c.entregueDia) recusar(TEXTOS.antesDaEntrega, 'ANTES_DA_ENTREGA');

      const cru = await oCru(tx, u.tenantId, c.id);
      const papelId = c.papelId as string;
      const passo: Passo = { passo: 'decisao', reabriu: abre, antes: { caso: estes(cru, abre ? [...DA_RESPOSTA, ...DO_PRAZO] : DA_RESPOSTA) } };
      let colunas: Record<string, unknown>;
      if (abre) {
        conferirOPrazo({ prazo: novoPrazo, recebidoDia: d.dia, caixaDia: null });
        passo.antes.papel = await this.oPapel(tx, u, papelId);
        await this.abrirOPapel(tx, u, c);
        colunas = {
          ...SEM_RESPOSTA, recebido_dia: d.dia, recebido_hora: null, caixa_dia: null, ...colunasDoPrazo(novoPrazo), rodada: c.rodada + 1,
          multa_centavos: valor ?? cru.multa_centavos ?? null,
        };
      } else {
        colunas = { decisao: d.como, decisao_dia: d.dia, decisao_centavos: valor };
      }
      if (foto) await guardarFoto(tx, u, 'decisao', c.lojaId, { casoId: c.id }, foto);
      const r = await this.vez.mudar(tx, c, u, [...emColunas(colunas), sql`passos = passos || ${JSON.stringify([passo])}::jsonb`], { tipo: 'decidiu', dia: d.dia, detalhe });
      if (abre) await alinharAsDatas(tx, u.tenantId, agora, papelId);
      return r;
    });
  }

  /**
   * "Desfazer": volta o último passo, e o prazo volta a correr. A foto fica: ela é a prova do que aconteceu. O papel que foi encerrado pela tela de Vencimentos não
   * tem passo guardado aqui, e volta a pedir resposta do mesmo jeito.
   */
  desfazer(u: AuthUser, unidade: string | null, id: string, versao: number, agora = new Date()): Promise<Guardado> {
    exigirLigada();
    exigirPresidente(u);
    return this.vez.naVez(u, unidade, id, agora, async (tx, { c }) => {
      if (await this.vez.jaFoi(tx, c, u, versao, 'desfez')) return { id: c.id, versao: c.versao };
      this.vez.conferirVersao(c, versao);
      this.vez.conferirAcao(c, 'desfazer');
      const [l] = linhas(await tx.execute(sql`select passos -> -1 as passo from fiscalizacao_caso where id = ${c.id}::uuid and tenant_id = ${u.tenantId}::uuid`));
      const p = (l?.passo ?? null) as Passo | null;
      if (p?.reabriu && p.antes.papel) await this.encerrarDeNovo(tx, u, c, p.antes.papel);
      else if (p?.passo !== 'decisao') await this.abrirOPapel(tx, u, c);
      const r = await this.vez.mudar(tx, c, u, [...emColunas(p?.antes.caso ?? SEM_RESPOSTA), sql`passos = passos - (-1)`], { tipo: 'desfez', detalhe: { passo: p?.passo ?? 'protocolo' } });
      await alinharAsDatas(tx, u.tenantId, agora, c.papelId as string);
      return r;
    });
  }

  /** O mesmo toque de novo: a foto que não tinha chegado na primeira vez ainda entra. */
  private async soAFoto(tx: any, u: AuthUser, c: CasoDoBanco, tipo: TipoDeFoto, foto: FotoConferida | null): Promise<Guardado> {
    if (foto) await guardarFoto(tx, u, tipo, c.lojaId, { casoId: c.id }, foto);
    return { id: c.id, versao: c.versao };
  }

  // ── o papel em Vencimentos ─────────────────────────────────────────────────────────────────────────────

  /** Como o papel está em Vencimentos, para voltar a ser igual. */
  private async oPapel(tx: any, u: AuthUser, papelId: string): Promise<Record<string, any>> {
    const [l] = linhas(
      await tx.execute(sql`
        select jsonb_build_object('vence_em', p.vence_em, 'folga_dias', p.folga_dias, 'como', p.encerrado_como, 'dia', p.encerrado_dia, 'protocolo', p.encerrado_protocolo, 'em', p.encerrado_em,
                                  'por', p.encerrado_por, 'por_nome', p.encerrado_por_nome, 'conta', (select d.conta from vencimento_data d where d.papel_id = p.id and d.decide)) as papel
          from vencimento_papel p where p.id = ${papelId}::uuid and p.tenant_id = ${u.tenantId}::uuid`),
    );
    return l.papel;
  }
  private async abrirOPapel(tx: any, u: AuthUser, c: CasoDoBanco): Promise<void> {
    await tx.execute(sql`
      update vencimento_papel
         set encerrado_como = null, encerrado_dia = null, encerrado_protocolo = null, encerrado_em = null, encerrado_por = null, encerrado_por_nome = null, atualizado_em = clock_timestamp()
       where id = ${c.papelId}::uuid and tenant_id = ${u.tenantId}::uuid`);
    await this.vencimentos.anotar(tx, u, c.papelId as string, 'reabriu', { como: c.multaPaga ? 'multa' : 'defesa', dia: c.entregueDia });
  }
  private async encerrarDeNovo(tx: any, u: AuthUser, c: CasoDoBanco, a: Record<string, any>): Promise<void> {
    await tx.execute(sql`
      update vencimento_papel
         set vence_em = ${a.vence_em}::date, folga_dias = ${a.folga_dias}::int, encerrado_como = ${a.como}, encerrado_dia = ${a.dia}::date, encerrado_protocolo = ${a.protocolo}::text,
             encerrado_em = ${a.em}::timestamptz, encerrado_por = ${a.por}::uuid, encerrado_por_nome = ${a.por_nome}, atualizado_em = clock_timestamp()
       where id = ${c.papelId}::uuid and tenant_id = ${u.tenantId}::uuid`);
    // O gatilho da ficha escreve que uma pessoa escolheu a data; ela só voltou a ser a de antes.
    if (a.conta) await tx.execute(sql`update vencimento_data set conta = ${a.conta} where papel_id = ${c.papelId}::uuid and tenant_id = ${u.tenantId}::uuid and decide`);
    await this.vencimentos.anotar(tx, u, c.papelId as string, 'encerrou', { como: a.como, dia: a.dia, protocolo: a.protocolo });
  }
}
