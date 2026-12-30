import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFusoDaLoja } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { exigirCorpoVazio } from '../conta-do-dia/acesso-da-conta';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { MuralService } from '../mural/mural.service';
import { PublicarNoMuralDto } from './dto/loja.dto';
import { plural } from './frases-da-saude';
import { pedidoUsado } from './gravacao-na-pessoa';
import { AVISO_DA_VACINA } from './loja-na-tela';
import { conferirVersaoDaLoja, naLoja, type AnotadoNaLoja } from './na-loja';
import { anotar, exigirDisponivel, exigirQueGrave, linhas, naoAchei, quemFaz, type Executor } from './saude-trabalho.comum';

/** O aviso que espera uma pessoa: publicado na loja dela, lembrado, e que ela ainda não leu. */
export interface AvisoParaEla {
  id: string;
  comunicadoId: string;
  titulo: string;
  corpo: string;
}
/** Só depois do "Lembrar quem não leu". Antes disso ele está no mural, como qualquer outro. */
export async function avisoParaEla(ex: Executor, tenantId: string, pessoa: string): Promise<AvisoParaEla | null> {
  const [m] = linhas(
    await ex.execute(sql`
      select m.id, m.comunicado_id, m.titulo, m.corpo from colaborador c
        join lateral (
          select x.id::text as id, x.comunicado_id::text as comunicado_id, x.lembrado_em, k.titulo, k.corpo
            from sst_mural x join comunicado k on k.id = x.comunicado_id and k.tenant_id = x.tenant_id and k.deleted_at is null
           where x.tenant_id = c.tenant_id and x.unidade_id = c.unidade_id order by x.dia desc, x.ordem desc limit 1) m on true
       where c.id = ${pessoa}::uuid and c.tenant_id = ${tenantId}::uuid and c.status = 'ativo' and c.deleted_at is null and m.lembrado_em is not null
         and not exists (select 1 from comunicado_leitura l where l.comunicado_id = m.comunicado_id::uuid and l.colaborador_id = c.id)`),
  );
  return m ? { id: m.id, comunicadoId: m.comunicado_id, titulo: m.titulo, corpo: m.corpo } : null;
}

/** O AVISO DA VACINA E DO EXAME PREVENTIVO: o texto pronto, publicado no mural da loja, e quem ainda não leu. Nunca se pergunta mais que isso. */
@Injectable()
export class SaudeMuralService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  async publicar(u: AuthUser, unidade: string | null, loja: string, corpo: unknown, agora = new Date()): Promise<AnotadoNaLoja> {
    exigirDisponivel();
    exigirQueGrave(u);
    const d = lerPelaPorta(PublicarNoMuralDto, corpo);
    return naLoja(this.db, u, unidade, loja, agora, async (tx, l) => {
      const quem = quemFaz(u);
      const lojaId = l.loja.id!;
      const [ja] = linhas(
        await tx.execute(sql`select id::text as id, unidade_id::text as loja, anotado_por::text as por from sst_mural where tenant_id = ${u.tenantId}::uuid and pedido = ${d.pedido}::uuid`),
      );
      if (ja) {
        if (ja.loja !== lojaId || ja.por !== quem.id) throw pedidoUsado();
        return { feito: 'Já estava no mural.', repetido: true, anotacao: ja.id };
      }
      conferirVersaoDaLoja(u, l, d.versao);
      const aviso = await new MuralService(tx as DrizzleDB).publicar(u, { ...AVISO_DA_VACINA, audiencia: 'loja', unidadeId: lojaId, fixado: false });
      const [novo] = linhas(
        await tx.execute(sql`
          insert into sst_mural (tenant_id, unidade_id, comunicado_id, dia, pedido, anotado_por, anotado_por_nome)
          values (${u.tenantId}::uuid, ${lojaId}::uuid, ${aviso.id}::uuid, ${l.loja.hoje}::date, ${d.pedido}::uuid, ${quem.id}::uuid, ${quem.nome}) returning id::text as id`),
      );
      await anotar(this.auditoria, tx, u, 'mural', { dia: l.loja.hoje }, { unidadeId: lojaId });
      return { feito: 'Publicado no mural. Mostro quem leu.', anotacao: novo.id };
    });
  }

  /** O lembrete aparece em Tarefas, e na página de quem não entra no Regem. Um por dia. */
  async lembrar(u: AuthUser, unidade: string | null, loja: string, aviso: string, corpo: unknown, agora = new Date()): Promise<AnotadoNaLoja> {
    exigirDisponivel();
    exigirQueGrave(u);
    exigirCorpoVazio(corpo);
    return naLoja(this.db, u, unidade, loja, agora, async (tx, l) => {
      const { mural } = l;
      if (!mural || mural.id !== String(aviso).toLowerCase()) throw naoAchei('Este aviso não é mais o do mural. Abra de novo.', 'AVISO_NAO_ENCONTRADO');
      const faltam = l.pessoas.length - mural.leram.length;
      if (faltam <= 0) return { feito: 'Todos desta loja já leram.', repetido: true, anotacao: mural.id };
      if (mural.lembradoEm && dataNoFusoDaLoja(mural.lembradoEm, l.fuso) === l.loja.hoje) return { feito: 'Já lembrei hoje. Quem não leu ainda vê o aviso em Tarefas.', repetido: true, anotacao: mural.id };
      await tx.execute(sql`update sst_mural set lembrado_em = ${agora.toISOString()}::timestamptz where id = ${mural.id}::uuid and tenant_id = ${u.tenantId}::uuid`);
      await anotar(this.auditoria, tx, u, 'mural_lembrete', { faltam }, { unidadeId: l.loja.id });
      return { feito: `Lembrete para ${plural(faltam, 'pessoa', 'pessoas')}. Aparece em Tarefas, no celular de cada uma.`, anotacao: mural.id };
    });
  }
}
