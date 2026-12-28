import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { naLoja } from '../dados-da-loja/dados.frases';
import { PontoLido, estaVivo, lerPontos } from './casos.leitura';
import { pedeFoto } from './casos-leitura.service';
import type { FeitoDto, NovosPontosDto } from './dto/fiscalizacao.dto';
import {
  TEXTOS, UUID, anotar, conflito, exigirDaLoja, exigirLigada, exigirPresidente, linhas, listaPg, lojasVisiveis, naoAchei, nomeDoAutor, recusar, type Loja,
} from './fiscalizacao.comum';
import { Enviada, fotoConferida, guardarFoto } from './fotos.service';
import { pontosDoTexto, porNaLista, tirarDaLista } from './na-lista-da-loja';
import { VezDoCasoService } from './vez-do-caso.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE A LOJA ARRUMA (QF-13), na tela: o presidente põe na lista e tira; quem arruma é a gerência da loja, com a foto de como ficou. Nenhuma resposta daqui fala do
// papel (QF-11), e nada daqui muda a versão do caso: a loja arrumando não derruba o que o presidente está escrevendo.

@Injectable()
export class PontosDaLojaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly vez: VezDoCasoService,
  ) {}

  /** "Pôr na lista da loja": uma coisa por linha, cada uma com a tarefa dela. */
  async criar(u: AuthUser, unidade: string | null, casoId: string, d: NovosPontosDto, agora = new Date()): Promise<{ ok: true; novos: number }> {
    exigirLigada();
    exigirPresidente(u);
    const textos = pontosDoTexto(d.texto);
    if (!textos.length) recusar(TEXTOS.semNada, 'SEM_NADA');
    return this.vez.naVez(u, unidade, casoId, agora, async (tx, { c }) => {
      this.vez.conferirAcao(c, 'ponto');
      if (d.ate && d.ate < c.agora.dia) recusar(TEXTOS.ateAntes, 'ATE_ANTES');
      const novos = await porNaLista(tx, u, { casoId: c.id, lojaId: c.lojaId, chave: d.chave, textos, ate: d.ate ?? null, hoje: c.agora.dia });
      if (novos) await this.vez.trilha(tx, u, 'ponto_novo', { lojaId: c.lojaId, id: c.id }, { quantos: novos });
      return { ok: true as const, novos };
    });
  }

  /**
   * "Já fiz": quem cuida da loja, ou o presidente. A tarefa se conclui junto. Feito sem foto, a foto ainda entra depois; feito por outra pessoa, ou em outro dia, a
   * segunda resposta conta que já estava.
   */
  async feito(u: AuthUser, unidade: string | null, id: string, d: FeitoDto, arquivo: Enviada | undefined, agora = new Date()): Promise<{ ok: true }> {
    exigirLigada();
    exigirDaLoja(u);
    const foto = fotoConferida(arquivo);
    return this.naVez(u, unidade, id, async (tx, p, loja) => {
      const quem = { lojaId: loja.id, id: p.id, oQue: 'fiscalizacao_ponto' as const };
      if (p.feitoDia) {
        const nova = foto && !!(await guardarFoto(tx, u, 'depois', loja.id, { pontoId: p.id }, foto));
        if (nova) {
          await anotar(tx, u, { casoId: p.casoId }, 'foto', { detalhe: { ponto: p.id } });
          await this.vez.trilha(tx, u, 'foto', quem, {}, 'gerencia');
        }
        if (!foto && (p.feitoDia !== d.dia || p.feitoPorId !== u.colaboradorId)) throw conflito(TEXTOS.jaFeito, 'JA_FEITO');
        return;
      }
      if (d.dia > naLoja(agora, loja.fuso).dia) recusar(TEXTOS.diaAFrente, 'DIA_A_FRENTE');
      const desde = await this.desdeQuando(tx, u, p, loja);
      if (desde && d.dia < desde) recusar(TEXTOS.antesDaVisita, 'ANTES_DA_VISITA');
      if (!foto && !p.comFoto && (await pedeFoto(tx, u.tenantId))) recusar(TEXTOS.pedeFoto, 'PEDE_FOTO');
      if (foto) await guardarFoto(tx, u, 'depois', loja.id, { pontoId: p.id }, foto);
      await tx.execute(sql`
        update fiscalizacao_ponto set feito_dia = ${d.dia}::date, feito_em = clock_timestamp(), feito_por = ${u.colaboradorId}::uuid, feito_por_nome = ${nomeDoAutor(u)}
         where id = ${p.id}::uuid and tenant_id = ${u.tenantId}::uuid`);
      if (p.tarefaId) {
        await tx.execute(sql`
          update tarefa_instancia set estado = 'feita', motivo = null, concluido_por_id = ${u.colaboradorId}::uuid, concluido_em = clock_timestamp(), updated_at = clock_timestamp()
           where tenant_id = ${u.tenantId}::uuid and tarefa_def_id = ${p.tarefaId}::uuid and deleted_at is null and estado <> 'feita'`);
      }
      await anotar(tx, u, { casoId: p.casoId }, 'ponto_feito', { dia: d.dia, detalhe: { ponto: p.id, comFoto: !!foto || p.comFoto } });
      await this.vez.trilha(tx, u, 'ponto_feito', quem, { dia: d.dia, comFoto: !!foto }, 'gerencia');
    });
  }

  /** "Desfazer": volta para a lista, e a tarefa volta a pedir. A foto fica: ela aconteceu. */
  async desfazer(u: AuthUser, unidade: string | null, id: string): Promise<{ ok: true }> {
    exigirLigada();
    exigirDaLoja(u);
    return this.naVez(u, unidade, id, async (tx, p, loja) => {
      if (!p.feitoDia) return;
      await tx.execute(sql`
        update fiscalizacao_ponto set feito_dia = null, feito_em = null, feito_por = null, feito_por_nome = null where id = ${p.id}::uuid and tenant_id = ${u.tenantId}::uuid`);
      if (p.tarefaId) {
        await tx.execute(sql`
          update tarefa_instancia set estado = 'pendente', concluido_por_id = null, concluido_em = null, updated_at = clock_timestamp()
           where tenant_id = ${u.tenantId}::uuid and tarefa_def_id = ${p.tarefaId}::uuid and deleted_at is null and estado = 'feita'`);
      }
      await anotar(tx, u, { casoId: p.casoId }, 'ponto_desfeito', { detalhe: { ponto: p.id } });
      await this.vez.trilha(tx, u, 'ponto_desfeito', { lojaId: loja.id, id: p.id, oQue: 'fiscalizacao_ponto' }, {}, 'gerencia');
    });
  }

  /** "Tirar da lista", só o presidente, e só o que não foi feito. */
  async tirar(u: AuthUser, unidade: string | null, id: string): Promise<{ ok: true }> {
    exigirLigada();
    exigirPresidente(u);
    const [saiu] = UUID.test(id)
      ? linhas(await this.db.execute(sql`select unidade_id::text as "lojaId" from fiscalizacao_ponto where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and tirado_em is not null`))
      : [];
    if (saiu && (await lojasVisiveis(this.db, u, unidade)).some((l) => l.id === saiu.lojaId)) return { ok: true };
    return this.naVez(u, unidade, id, async (tx, p, loja) => {
      if (p.feitoDia) throw conflito(TEXTOS.jaFeito, 'JA_FEITO');
      await tirarDaLista(tx, u, [p]);
      await anotar(tx, u, { casoId: p.casoId }, 'ponto_tirado', { detalhe: { ponto: p.id } });
      await this.vez.trilha(tx, u, 'ponto_tirado', { lojaId: loja.id, id: p.id, oQue: 'fiscalizacao_ponto' }, {}, 'gerencia');
    });
  }

  /** O ponto, seguro, de uma loja que a pessoa vê e de um caso que ainda está na lista. O que não é dela não existe. */
  private naVez(u: AuthUser, unidade: string | null, id: string, fn: (tx: any, p: PontoLido, loja: Loja) => Promise<void>): Promise<{ ok: true }> {
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        const lojas = UUID.test(id) ? await lojasVisiveis(tx, u, unidade) : [];
        const [seguro] = lojas.length
          ? linhas(
              await tx.execute(sql`
                select caso_id::text as "casoId" from fiscalizacao_ponto
                 where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and unidade_id = any(${listaPg(lojas.map((l) => l.id))}::uuid[]) for update`),
            )
          : [];
        const [p] = seguro && (await estaVivo(tx, u.tenantId, lojas, seguro.casoId)) ? await lerPontos(tx, u.tenantId, sql`x.id = ${id}::uuid`) : [];
        if (!p) throw naoAchei(TEXTOS.naoAcheiPonto, 'PONTO_NAO_ENCONTRADO');
        await fn(tx, p, lojas.find((l) => l.id === p.lojaId)!);
        return { ok: true as const };
      }),
    );
  }

  /** O primeiro dia em que dava para arrumar: o da visita, ou o da chegada do papel (o que a pessoa disse; senão, o que está escrito nele). Ninguém disse: `null`. */
  private async desdeQuando(tx: any, u: AuthUser, p: PontoLido, loja: Loja): Promise<string | null> {
    const [c] = linhas(
      await tx.execute(sql`
        select coalesce(c.recebido_dia::text, jsonb_path_query_first(x.campos, '$[*] ? (@.chave == "ciencia").partes.dia') #>> '{}') as dia, v.comecou_em as visita
          from fiscalizacao_caso c left join fiscalizacao_visita v on v.id = c.visita_id left join vencimento_ficha x on x.papel_id = c.papel_id
         where c.id = ${p.casoId}::uuid and c.tenant_id = ${u.tenantId}::uuid`),
    );
    return [c?.dia, c?.visita && naLoja(new Date(c.visita), loja.fuso).dia].filter(Boolean).sort()[0] ?? null;
  }
}
