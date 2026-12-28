import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { LIMITE_DA_ADMISSAO, tipoPelosBytes, type MimeDaAdmissao } from '../admissao/arquivo-da-admissao';
import { sha256 } from '../vencimentos/arquivo-do-papel';
import { estaVivo } from './casos.leitura';
import { Autor, TEXTOS, UUID, ehPresidente, exigirDaLoja, exigirLigada, linhas, listaPg, lojasVisiveis, naoAchei, nomeDoAutor, recusar, type Executor } from './fiscalizacao.comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS FOTOS (mig 633, `fiscalizacao_foto`): o que o fiscal olhou, o antes e o depois do conserto, o comprovante da entrega e o papel da decisão. Até 5 MB, e o
// tipo sai dos bytes, nunca do nome (V127). A foto do PAPEL não mora aqui: ela é de Vencimentos.

export type TipoDeFoto = 'visita' | 'antes' | 'depois' | 'comprovante' | 'decisao';
export interface Enviada {
  buffer?: Buffer;
}
export interface FotoConferida {
  bytes: Buffer;
  mime: MimeDaAdmissao;
  hash: string;
}
/** De que é a foto: uma coisa só. */
export type DeQueEAFoto = { visitaId: string } | { casoId: string } | { pontoId: string };
export interface FotoAberta {
  bytes: Buffer;
  mime: string;
  nome: string;
}

/** A foto que veio com o pedido. `null` = não veio nenhuma. */
export function fotoConferida(f: Enviada | undefined): FotoConferida | null {
  const bytes = f?.buffer;
  if (!bytes?.length) return null;
  if (bytes.length > LIMITE_DA_ADMISSAO) recusar(TEXTOS.fotoGrande, 'FOTO_GRANDE', 413);
  const mime = tipoPelosBytes(bytes);
  if (!mime) return recusar(TEXTOS.naoEFoto, 'NAO_E_FOTO');
  return { bytes, mime, hash: sha256(bytes) };
}

/** Guarda a foto. O mesmo arquivo na mesma coisa é uma foto só: aí volta `null`, e nada muda. */
export async function guardarFoto(ex: Executor, quem: Autor, tipo: TipoDeFoto, lojaId: string, de: DeQueEAFoto, f: FotoConferida): Promise<string | null> {
  const visita = 'visitaId' in de ? de.visitaId : null;
  const caso = 'casoId' in de ? de.casoId : null;
  const ponto = 'pontoId' in de ? de.pontoId : null;
  const [l] = linhas(
    await ex.execute(sql`
      insert into fiscalizacao_foto (tenant_id, unidade_id, tipo, visita_id, caso_id, ponto_id, arquivo, mime, bytes, sha256, por, por_nome)
      values (${quem.tenantId}::uuid, ${lojaId}::uuid, ${tipo}, ${visita}::uuid, ${caso}::uuid, ${ponto}::uuid, ${f.bytes}, ${f.mime}, ${f.bytes.length}, ${f.hash},
              ${quem.colaboradorId}::uuid, ${nomeDoAutor(quem)})
      on conflict do nothing returning id::text as id`),
  );
  return l?.id ?? null;
}

const EXTENSAO: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
const NOME: Record<TipoDeFoto, string> = { visita: 'visita', antes: 'como-estava', depois: 'como-ficou', comprovante: 'comprovante', decisao: 'decisao' };

@Injectable()
export class FotosDaFiscalizacaoService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /**
   * Uma foto. O presidente abre as dos papéis que estão na lista e as das visitas. A gerência abre só a do conserto, da loja dela, e a da visita que ela está
   * acompanhando agora: o comprovante e a decisão são do papel, e para ela não existem (QF-11).
   */
  async abrir(u: AuthUser, unidade: string | null, id: string): Promise<FotoAberta> {
    exigirLigada();
    exigirDaLoja(u);
    const lojas = UUID.test(id) ? await lojasVisiveis(this.db, u, unidade) : [];
    const [f] = lojas.length
      ? linhas(
          await this.db.execute(sql`
            select f.tipo, f.mime, coalesce(f.caso_id, x.caso_id)::text as "casoId", v.terminou_em is null as "visitaAberta"
              from fiscalizacao_foto f
              left join fiscalizacao_ponto x on x.id = f.ponto_id
              left join fiscalizacao_visita v on v.id = f.visita_id
             where f.id = ${id}::uuid and f.tenant_id = ${u.tenantId}::uuid and f.unidade_id = any(${listaPg(lojas.map((l) => l.id))}::uuid[])`),
        )
      : [];
    if (!f || !this.podeVer(u, f) || (f.casoId && !(await estaVivo(this.db, u.tenantId, lojas, f.casoId)))) throw naoAchei(TEXTOS.naoAcheiFoto, 'FOTO_NAO_ENCONTRADA');
    const [a] = linhas(await this.db.execute(sql`select arquivo from fiscalizacao_foto where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid`));
    if (!a) throw naoAchei(TEXTOS.naoAcheiFoto, 'FOTO_NAO_ENCONTRADA');
    return { bytes: Buffer.isBuffer(a.arquivo) ? a.arquivo : Buffer.from(a.arquivo), mime: f.mime, nome: `${NOME[f.tipo as TipoDeFoto]}.${EXTENSAO[f.mime] ?? 'bin'}` };
  }
  private podeVer(u: AuthUser, f: { tipo: TipoDeFoto; visitaAberta: boolean }): boolean {
    return ehPresidente(u) || f.tipo === 'antes' || f.tipo === 'depois' || (f.tipo === 'visita' && f.visitaAberta);
  }
}
