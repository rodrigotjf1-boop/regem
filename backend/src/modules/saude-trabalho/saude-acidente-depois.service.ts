import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { uuidDeChave } from '../../common/id-deterministico';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { AcaoDaCausaDto, CausaDto } from './dto/acidente.dto';
import { pedidoUsado } from './gravacao-na-pessoa';
import { abrirLoja, pessoaDaLoja } from './na-loja';
import { novaAcao } from './saude-acoes.service';
import { exigirQueCaiba } from './saude-acidentes.service';
import { SaudeCasoService, type AnotadoNoCaso } from './saude-caso.service';
import { anotar, exigirDisponivel, exigirQueGrave, linhas, listaPg, quemFaz } from './saude-trabalho.comum';

/**
 * POR QUE ACONTECEU: o que falhou, por escrito, sem procurar culpado. O que muda vira ação do programa de riscos, com dono e data, na mesma
 * transação: ou fica tudo, ou nada.
 */
@Injectable()
export class SaudeAcidenteDepoisService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly casos: SaudeCasoService,
  ) {}

  async causa(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<AnotadoNoCaso> {
    exigirDisponivel();
    exigirQueGrave(u);
    const d = lerPelaPorta(CausaDto, corpo);
    const acoes = d.acoes.map((a, i) => ({ ...lerPelaPorta(AcaoDaCausaDto, a), pedido: uuidDeChave('saude-causa:', d.pedido, ':', String(i)) }));
    exigirQueCaiba({ oQueFalhou: d.oQueFalhou, ...Object.fromEntries(acoes.map((a, i) => [`acoes.${i}.oQue`, a.oQue])) });
    return this.casos.noCaso(u, unidade, id, agora, async (tx, x) => {
      const c = x.caso;
      const [{ n }] = linhas(await tx.execute(sql`select count(*)::int as n from sst_acao where tenant_id = ${u.tenantId}::uuid and pedido = any(${listaPg(acoes.map((a) => a.pedido))}::uuid[])`));
      const mesmoTexto = c.oQueFalhou === d.oQueFalhou;
      if (mesmoTexto && n === acoes.length) return { feito: 'Já estava guardado.', repetido: true };
      if (n) throw pedidoUsado();
      this.casos.conferirVersao(x, d.versao);
      const donos: string[] = [];
      if (acoes.length) {
        const { l } = await abrirLoja(tx, u, unidade, x.loja.id, agora);
        for (const a of acoes) {
          await novaAcao(tx, u, l, { oQue: a.oQue, quem: a.quem, ate: a.ate, pedido: a.pedido, acidenteId: x.id });
          donos.push(pessoaDaLoja(l, a.quem).p.nome);
        }
      }
      const quem = quemFaz(u);
      if (!mesmoTexto)
        await tx.execute(sql`
          update sst_acidente set o_que_falhou = ${d.oQueFalhou}, entendido_em = clock_timestamp(), entendido_por = ${quem.id}::uuid, entendido_por_nome = ${quem.nome}
           where id = ${x.id}::uuid and tenant_id = ${u.tenantId}::uuid`);
      await anotar(this.auditoria, tx, u, 'acidente_causa', { acoes: acoes.length }, { unidadeId: x.loja.id, soPresidente: true });
      return { feito: `Guardado.${asAcoes(donos)}` };
    });
  }
}

/** " 2 ações novas para Marina." */
function asAcoes(donos: readonly string[]): string {
  if (!donos.length) return '';
  const quantas = donos.length === 1 ? 'Uma ação nova' : `${donos.length} ações novas`;
  return new Set(donos).size === 1 ? ` ${quantas} para ${donos[0]}.` : ` ${quantas}, com dono e data.`;
}
