import { timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { dataNoFusoDaLoja } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { codigoTemFormato, hashDoCodigo, nomeDaLoja } from '../admissao/link-da-admissao';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { abrirArquivo, resumoDoCodigo, semTraco } from './arquivo-guardado';
import { TEXTOS, anotarNoPedido, linhas, naoAchei, proibido, recusar, type Executor } from './dados.comum';
import * as f from './dados.frases';
import { ERROS_DA_COPIA } from './dados.regras';
import { AbrirCopiaDto, CODIGO_DA_COPIA } from './dto/dados-da-loja.dto';

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface PaginaDaCopia { loja: string; ate: string }

const iguais = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const naoAbre = () => naoAchei(TEXTOS.linkNaoAbre, 'LINK_NAO_ABRE');

/**
 * A PÁGINA DA CÓPIA (CD-7): quem tem o link vê só o nome da loja e até quando vale; os dados só saem com o código, que foi por outro caminho. O link
 * torto, o vencido e o fechado respondem a MESMA coisa. Cinco códigos errados e o arquivo sai na hora: quem erra não tenta para sempre, e a pessoa
 * pede outra à loja.
 */
@Injectable()
export class CopiaPublicaService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async ver(endereco: string, agora = new Date()): Promise<PaginaDaCopia> {
    const a = await this.aCopia(this.db, endereco, false);
    const hoje = dataNoFusoDaLoja(agora, a.fuso);
    return { loja: await nomeDaLoja(this.db, a.tenant_id, a.unidade_id), ate: f.diaComSemana(f.naLoja(new Date(a.vence_em), a.fuso).dia, hoje) };
  }

  /** O PDF, com o código certo. O erro fica contado mesmo quando a resposta é a recusa: ela só é lançada depois do commit (V98). */
  async abrir(endereco: string, corpo: unknown): Promise<Buffer> {
    const codigo = semTraco(lerPelaPorta(AbrirCopiaDto, corpo).codigo);
    // Faltou letra, ou veio uma que o código nunca tem: não conta como tentativa.
    if (!CODIGO_DA_COPIA.test(codigo)) recusar(TEXTOS.codigoDaCopia, 'CODIGO_INVALIDO');
    const r = await this.db.transaction(async (tx: any): Promise<{ conteudo: Buffer } | { restam: number }> => {
      const a = await this.aCopia(tx, endereco, true);
      const pessoa = { tenantId: String(a.tenant_id), colaboradorId: null, categoria: null };
      if (iguais(String(a.codigo_hash), resumoDoCodigo(endereco, codigo))) {
        const [l] = linhas(await tx.execute(sql`update dados_arquivo set aberturas = aberturas + 1, aberto_em = coalesce(aberto_em, now()) where id = ${a.id}::uuid returning conteudo`));
        if (!a.aberto_em) await anotarNoPedido(tx, a.pedido_id, pessoa, 'copia_aberta');
        return { conteudo: l.conteudo };
      }
      const restam = ERROS_DA_COPIA - Number(a.erros) - 1;
      await tx.execute(sql`
        update dados_arquivo set erros = erros + 1${restam ? sql`` : sql`, conteudo = null, saiu_em = now()`} where id = ${a.id}::uuid`);
      if (!restam) await anotarNoPedido(tx, a.pedido_id, pessoa, 'copia_venceu', { como: 'erros' });
      return { restam };
    });
    if ('conteudo' in r) return abrirArquivo(r.conteudo);
    if (!r.restam) throw proibido(TEXTOS.copiaFechou, 'CODIGO_FECHOU');
    throw proibido(`O código não bate. ${r.restam === 1 ? 'Resta 1 tentativa' : `Restam ${r.restam} tentativas`}.`, 'CODIGO_ERRADO');
  }

  /** A cópia que este endereço ainda abre. `travar`: segura a linha, e quem chega junto espera a conta do outro. */
  private async aCopia(ex: Executor, endereco: string, travar: boolean): Promise<any> {
    if (!codigoTemFormato(endereco)) throw naoAbre();
    const [a] = linhas(
      await ex.execute(sql`
        select a.id::text as id, a.tenant_id::text as tenant_id, a.pedido_id::text as pedido_id, a.codigo_hash, a.erros, a.vence_em, a.aberto_em,
               p.unidade_id::text as unidade_id, l.timezone as fuso
          from dados_arquivo a join dados_pedido p on p.id = a.pedido_id and p.tenant_id = a.tenant_id left join unidade l on l.id = p.unidade_id and l.tenant_id = p.tenant_id
         where a.endereco_hash = ${hashDoCodigo(endereco)} and a.tipo = 'copia' and a.conteudo is not null and a.vence_em > now() ${travar ? sql`for update of a` : sql``}`),
    );
    if (!a) throw naoAbre();
    return a;
  }
}
