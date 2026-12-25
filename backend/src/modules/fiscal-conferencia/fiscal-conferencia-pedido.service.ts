import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { FUSO_OPERACAO } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { chaveDoPedido, DIAS_DO_PEDIDO } from '../mister/mister-avisos-fiscal';
import { avisosLigados, regraQueVale } from '../mister/mister-avisos.regras';
import { pessoaVale } from '../mister/mister-vinculo.service';
import { ModuloService } from '../modulo/modulo.service';
import { PedirDto } from './dto/fiscal-conferencia.dto';
import {
  conflito, ehGerente, ehPresidente, emiteDeVerdade, exigirDisponivel, linhas, lojasVisiveis, naoAchei, naVezDaEmpresa, proibido, UUID,
} from './fiscal-conferencia.comum';
import { anotar, exigirOsVistos } from './fiscal-conferencia.gravacao';
import { lerConferencia, naRegraDaLoja } from './fiscal-conferencia.leitura';
import type { Situacao } from './fiscal-conferencia.regras';
import { comoChamar, podeSerPedido } from './fiscal-conferencia.telas';
import { noDia } from './fiscal-conferencia.textos';

/** Por que não há o que pedir ao presidente. */
const NADA_A_PEDIR: Record<Situacao, string> = {
  certo: 'Os códigos deste produto estão certos: o motivo é outro.',
  corrigido: 'Os códigos deste produto já foram corrigidos: o motivo é outro.',
  contador: 'O presidente já mandou este produto ao contador. Falta a resposta dele.',
  confirmou: 'O contador já respondeu sobre este produto. Falta só o presidente corrigir.',
  naplica: 'O presidente deixou este produto como está.',
  trava: 'Este produto não está à venda. Ele entra na conferência quando voltar ao cardápio.',
  combina: 'Este produto não está à venda. Ele entra na conferência quando voltar ao cardápio.',
};

/**
 * "PEDIR AO PRESIDENTE" (FR-12): o gerente vê o motivo e pede; quem corrige é o presidente. O pedido é uma linha FECHADA de `mister_aviso`,
 * que a volta dos avisos do Mister lê (`mister-avisos-fiscal.ts`): o recado vai a ele como os outros do fiscal, com as mesmas travas. Aqui
 * nada é mandado e nenhum código muda.
 */
@Injectable()
export class FiscalConferenciaPedidoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly modulos: ModuloService,
  ) {}

  /** O recado chega a um presidente? Sem isso o pedido nem é oferecido: "pedi" seria mentira. */
  async presidenteRecebe(tenantId: string): Promise<boolean> {
    if (!avisosLigados() || !(await this.modulos.ativo(tenantId, null, 'mister'))) return false;
    try {
      const [l] = linhas(await this.db.execute(sql`
        select r.ligado, r.destinos, ${emiteDeVerdade(sql`um.tenant_id`)} as emite,
               exists (select 1 from mister_vinculo g
                         join colaborador c on c.id = g.colaborador_id and c.tenant_id = g.tenant_id
                         left join funcao f on f.id = c.funcao_id
                         left join perfil_acesso p on p.id = c.perfil_acesso_id
                         join empresa emp on emp.id = g.tenant_id
                        where g.tenant_id = um.tenant_id and g.ligado_em is not null and g.telefone is not null and g.pausado_em is null
                          and coalesce(p.nivel, f.categoria::text) = 'presidente' and ${pessoaVale()}) as alguem
          from (select ${tenantId}::uuid as tenant_id) um
          left join mister_aviso_regra r on r.tenant_id = um.tenant_id and r.tipo = 'fiscal_trava'`));
      const regra = regraQueVale('fiscal_trava', l.destinos ? { ligado: l.ligado, destinos: l.destinos } : null);
      return !!l.emite && !!l.alguem && regra.ligado && regra.destinos.includes('presidente');
    } catch (e: any) {
      if (e?.code === '42P01' || e?.cause?.code === '42P01') return false;
      throw e;
    }
  }

  /** O pedido do gerente. O mesmo produto, do mesmo jeito, vale um pedido a cada 7 dias. */
  async pedir(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()) {
    exigirDisponivel();
    if (ehPresidente(u)) throw conflito('Quem corrige é você: não precisa pedir.', 'VOCE_CORRIGE');
    if (!ehGerente(u)) throw proibido('Quem pede ao presidente é o gerente da loja.', 'SO_GERENTE');
    const { versao } = lerPelaPorta(PedirDto, corpo);
    if (!UUID.test(id)) throw naoAchei('Produto não encontrado.', 'PRODUTO_NAO_ENCONTRADO');
    const visto = { id: id.toLowerCase(), versao };
    const [loja] = await lojasVisiveis(this.db, u, unidade);
    const lida = naRegraDaLoja(await lerConferencia(this.db, u.tenantId, agora, { ids: [visto.id] }), loja.id);
    const [p] = exigirOsVistos(lida, [visto]);
    if (!podeSerPedido(p)) return { ok: true as const, avisado: false, mensagem: NADA_A_PEDIR[p.situacao] };
    if (!(await this.presidenteRecebe(u.tenantId)))
      return {
        ok: true as const, avisado: false,
        mensagem: 'O presidente não recebe este aviso pelo Mister agora. Fale com ele: o produto está em Financeiro › Notas fiscais › Conferência.',
      };

    const porNome = comoChamar(u.nome) ?? 'O gerente';
    const chave = chaveDoPedido(p.id);
    const dados = JSON.stringify({ pedido: true, produtoId: p.id, versao: p.versao, por: u.colaboradorId, porNome });
    const feitoEm = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const [antes] = linhas(await tx.execute(sql`
        select to_char(max(aberto_em) at time zone ${FUSO_OPERACAO}, 'YYYY-MM-DD') as dia from mister_aviso
         where tenant_id = ${u.tenantId}::uuid and tipo = 'fiscal_trava' and chave = ${chave} and dados ->> 'versao' = ${p.versao}
           and aberto_em > now() - make_interval(days => ${DIAS_DO_PEDIDO}::int)`));
      if (antes?.dia) return String(antes.dia);
      await tx.execute(sql`
        insert into mister_aviso (tenant_id, unidade_id, tipo, chave, situacao, titulo, dados, resolvido_em)
        values (${u.tenantId}::uuid, ${loja.id}::uuid, 'fiscal_trava', ${chave}, 'resolvido', ${`${porNome} pediu para corrigir ${p.nome}`.slice(0, 200)},
                ${dados}::jsonb, clock_timestamp())`);
      await anotar(this.auditoria, tx, u, 'pediu_ao_presidente', { produto: p.nome, situacao: p.situacao, loja: loja.nome }, p.id);
      return null;
    });
    return {
      ok: true as const, avisado: true,
      mensagem: feitoEm ? `Este pedido já foi feito ${noDia(feitoEm, lida.hoje)}.` : 'Pedido feito.',
    };
  }

  /** Quem pediu este produto nos últimos dias: a proposta de corrigir leva o nome, e o Mister conta a ele o desfecho. */
  async deQuem(tenantId: string, produtoId: string): Promise<{ por: string; porNome: string } | null> {
    const [l] = linhas(await this.db.execute(sql`
      select dados ->> 'por' as por, dados ->> 'porNome' as "porNome" from mister_aviso
       where tenant_id = ${tenantId}::uuid and tipo = 'fiscal_trava' and chave = ${chaveDoPedido(produtoId)}
         and aberto_em > now() - make_interval(days => ${DIAS_DO_PEDIDO}::int)
       order by aberto_em desc limit 1`));
    return l?.por && UUID.test(l.por) ? { por: String(l.por), porNome: String(l.porNome ?? '') } : null;
  }
}
