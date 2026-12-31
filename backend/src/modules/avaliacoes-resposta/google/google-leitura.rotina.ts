import { Inject, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { sql, type SQL } from 'drizzle-orm';
import { avaliacoesComResposta } from '../../../common/avaliacoes-com-resposta';
import { ehServidorLocal } from '../../../common/modo';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { semTabela } from '../../contas-a-pagar/contas.comum';
import { EMPRESAS_EM_PARALELO, porEmpresaComLimite } from '../../integracoes/ifood/ifood.poller';
import { guardarDeFora } from '../avaliacoes-de-fora';
import { guardarNoRegistro } from '../registro/do-google';
import { instante, linhas, oErro } from '../avaliacoes.comum';
import { DIAS_DE_GUARDA_DO_GOOGLE } from '../avaliacoes.regras';
import { googleNoAr } from './google-config';
import { GoogleLigacaoService } from './google-ligacao.service';
import { GoogleRecusou } from './google-perfil';

const MIN = 60_000;
const DIA_MS = 24 * 60 * MIN;
/** Cada loja é lida de meia em meia hora. A hora da última vez mora no banco: um deploy não a perde (V104). */
export const MINUTOS_ENTRE_LEITURAS = 30;
const LOJAS_POR_VOLTA = 200;
/** O lugar que não confirmou a resposta neste tempo não vai confirmar mais: ela volta para a pessoa, com o texto. */
export const DIAS_ESPERANDO_CONFIRMAR = 3;

/** O presidente não desligou a leitura nos ajustes. O que já se leu fica até a guarda de 30 dias acabar. */
export const lendoOGoogle = (tenant: SQL): SQL => sql`not exists (select 1 from avaliacao_ajuste j where j.tenant_id = ${tenant} and not j.ler_google)`;

type Loja = { tenantId: string; lojaId: string };

/**
 * A leitura das avaliações do Google e a limpeza do que tem prazo para sair. A limpeza não depende das chaves: o que se leu do Google sai em 30
 * dias mesmo com a peça desligada, porque é a regra dele.
 */
@Injectable()
export class GoogleLeituraRotina {
  private readonly log = new Logger('GoogleAvaliacoes');
  private rodando = false;

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB, private readonly ligacao: GoogleLigacaoService) {}

  // ONDE RODA: só na nuvem (as tabelas são só nuvem, mig 647). A cada 5 minutos, e cada loja é lida de meia em meia hora.
  @Interval(5 * MIN)
  async rodar(): Promise<void> {
    if (ehServidorLocal() || this.rodando) return;
    this.rodando = true;
    try {
      await this.volta();
    } catch (e) {
      if (!semTabela(e)) this.log.error(`a volta das avaliações falhou: ${oErro(e)}`); // o banco sem a 647 ainda
    } finally {
      this.rodando = false;
    }
  }

  /** `soDaEmpresa`: só no teste (V32). */
  async volta(agora = Date.now(), soDaEmpresa?: string): Promise<{ lidas: number }> {
    await this.limpar(agora, soDaEmpresa);
    if (!googleNoAr()) return { lidas: 0 };
    const antesDe = instante(agora - MINUTOS_ENTRE_LEITURAS * MIN);
    const vez: Loja[] = linhas(await this.db.execute(sql`
      select g.tenant_id::text as "tenantId", g.unidade_id::text as "lojaId" from avaliacao_google g join unidade l on l.id = g.unidade_id and l.deleted_at is null
       where g.situacao = 'ligada' and ${lendoOGoogle(sql`g.tenant_id`)} and (g.tentada_em is null or g.tentada_em < ${antesDe}) ${soDaEmpresa ? sql`and g.tenant_id = ${soDaEmpresa}::uuid` : sql``}
       order by g.tentada_em nulls first, g.unidade_id limit ${LOJAS_POR_VOLTA}`));
    let lidas = 0;
    await porEmpresaComLimite(vez, EMPRESAS_EM_PARALELO, async (l) => {
      try {
        if (await this.lerLoja(l, agora)) lidas++;
      } catch (e) {
        // O Google que recusou já ficou anotado na loja. A falha de uma não para as outras.
        this.log.warn(`uma loja não foi lida: ${e instanceof GoogleRecusou ? e.message : oErro(e)}`);
      }
    });
    return { lidas };
  }

  private async lerLoja({ tenantId, lojaId }: Loja, agora: number): Promise<boolean> {
    // A vez é reservada no banco: duas instâncias não leem a mesma loja ao mesmo tempo (V151).
    const [l] = linhas(await this.db.execute(sql`
      update avaliacao_google set tentada_em = ${instante(agora)}
       where unidade_id = ${lojaId}::uuid and tenant_id = ${tenantId}::uuid and situacao = 'ligada' and (tentada_em is null or tentada_em < ${instante(agora - MINUTOS_ENTRE_LEITURAS * MIN)})
      returning acesso_cifrado as acesso, perfil`));
    if (!l) return false;
    const desde = agora - DIAS_DE_GUARDA_DO_GOOGLE * DIA_MS;
    let r: Awaited<ReturnType<GoogleLigacaoService['google']['avaliacoes']>>;
    try {
      r = await this.ligacao.google.avaliacoes(await this.ligacao.renovar(l.acesso), l.perfil, desde);
    } catch (e) {
      if (e instanceof GoogleRecusou) await this.ligacao.anotarFalha(tenantId, lojaId, e.motivo);
      throw e;
    }
    await guardarDeFora(this.db, { tenantId, lugar: 'google', lojaId }, r.itens, agora);
    // A que não veio numa leitura inteira foi apagada lá. A leitura que não trouxe nenhuma não prova nada: aí a limpeza de 30 dias resolve (V153).
    if (r.completa && r.itens.length)
      await this.db.execute(sql`
        delete from avaliacao_externa where tenant_id = ${tenantId}::uuid and unidade_id = ${lojaId}::uuid and lugar = 'google' and envio_situacao is distinct from 'mandando'
           and externo_id not in (${sql.join(r.itens.map((i) => sql`${i.externoId}`), sql`, `)})`);
    const [ainda] = linhas(await this.db.execute(sql`
      update avaliacao_google set lida_em = ${instante(agora)}, falha = null where unidade_id = ${lojaId}::uuid and tenant_id = ${tenantId}::uuid and perfil = ${l.perfil} returning unidade_id`));
    // Desligaram, ou trocaram o perfil, enquanto a leitura corria: o que ela trouxe não é mais desta loja.
    if (!ainda) await this.db.execute(sql`delete from avaliacao_externa where tenant_id = ${tenantId}::uuid and unidade_id = ${lojaId}::uuid and lugar = 'google'`);
    // O texto some em 30 dias; o dia, o assunto e o que a loja fez ficam para o registro do mês.
    else await guardarNoRegistro(this.db, { tenantId, lojaId, perfil: l.perfil });
    return !!ainda;
  }

  /** O que tem prazo para sair, e a resposta que ninguém confirmou. */
  private async limpar(agora: number, soDaEmpresa?: string): Promise<void> {
    const da = soDaEmpresa ? sql`and tenant_id = ${soDaEmpresa}::uuid` : sql``;
    await this.db.execute(sql`delete from avaliacao_externa where lugar = 'google' and avaliada_em < ${instante(agora - DIAS_DE_GUARDA_DO_GOOGLE * DIA_MS)} ${da}`);
    await this.db.execute(sql`delete from avaliacao_google_pedido where vence_em < ${instante(agora - DIA_MS)} ${da}`);
    await this.db.execute(sql`delete from avaliacao_pin where erros_em < ${instante(agora - DIA_MS)} ${da}`);
    if (!avaliacoesComResposta()) return;
    await this.db.execute(sql`
      update avaliacao_externa set envio_situacao = 'recusada', envio_motivo = 'nao_confirmada', versao = versao + 1
       where envio_situacao in ('mandando', 'conferindo') and envio_em < ${instante(agora - DIAS_ESPERANDO_CONFIRMAR * DIA_MS)} ${da}`);
  }
}
