import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { DecidirTextoDto } from './dto/loja.dto';
import { ONDE_SE_ESCREVE } from './loja-na-tela';
import type { OndeEsta } from './loja.leitura';
import { naLoja, type AnotadoNaLoja } from './na-loja';
import { anotar, ehPresidente, exigirDisponivel, exigirQueGrave, linhas, naoAchei, proibido, quemFaz, UUID } from './saude-trabalho.comum';

/**
 * O TEXTO QUE PROMETE PRESSA, decidido na parte "Loja": "Não vai mais ao ar" ou, só o presidente, "Publicar assim mesmo". Liberar não publica
 * nada: quem escreveu volta ao lugar de sempre, e aquele trecho passa. Quem segura o texto é `segurar-pressa.ts`.
 */
@Injectable()
export class SaudeTextosService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  async decidir(u: AuthUser, unidade: string | null, loja: string, texto: string, corpo: unknown, agora = new Date()): Promise<AnotadoNaLoja> {
    exigirDisponivel();
    exigirQueGrave(u);
    const { decisao } = lerPelaPorta(DecidirTextoDto, corpo);
    if (decisao === 'publicou' && !ehPresidente(u)) throw proibido('Quem libera um texto que promete pressa é o presidente.', 'NIVEL');
    const id = UUID.test(texto) ? texto.toLowerCase() : null;
    return naLoja(this.db, u, unidade, loja, agora, async (tx, l) => {
      const [t] = id
        ? linhas(
            await tx.execute(sql`
              select onde, nome, decisao from sst_texto
               where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and (unidade_id is null or unidade_id = ${l.loja.id}::uuid)`),
          )
        : [];
      if (!t || (t.decisao && t.decisao !== decisao)) throw naoAchei('Este texto não espera mais uma decisão. Abra de novo.', 'TEXTO_NAO_ENCONTRADO');
      if (t.decisao) return { feito: 'Já estava decidido.', repetido: true, anotacao: id };
      const quem = quemFaz(u);
      await tx.execute(sql`
        update sst_texto set decisao = ${decisao}, decidido_em = clock_timestamp(), decidido_por = ${quem.id}::uuid, decidido_por_nome = ${quem.nome}
         where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and decidido_em is null`);
      await anotar(this.auditoria, tx, u, 'texto_decidido', { onde: t.onde, nome: t.nome, decisao }, { unidadeId: l.loja.id });
      return {
        feito: decisao === 'publicou' ? `Liberado. Agora volte a ${ONDE_SE_ESCREVE[t.onde as OndeEsta].texto} e publique: este texto passa.` : 'Saiu da lista. O texto não foi ao ar.',
        anotacao: id,
      };
    });
  }
}
