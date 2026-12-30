import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { somarDias } from '../../common/data';
import { instanteDoRelogio } from '../../common/relogio-no-fuso';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { exigirCorpoVazio } from '../conta-do-dia/acesso-da-conta';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { pausaDaCamara } from './contas-da-loja';
import { EntraramDto } from './dto/loja.dto';
import { horaNaTela, nomes } from './frases-da-saude';
import { pedidoUsado } from './gravacao-na-pessoa';
import type { LojaLida } from './loja.leitura';
import { naLoja, pessoaDaLoja, type AnotadoNaLoja } from './na-loja';
import { anotar, conflito, exigirDisponivel, exigirQueGrave, linhas, listaPg, naoAchei, quemFaz, recusa, UUID } from './saude-trabalho.comum';

/** Até quantas horas para trás se diz que alguém entrou. */
export const HORAS_PARA_TRAS = 4;

/** A CÂMARA FRIA: quem entrou e a que horas. A pausa é lembrada na tela da cozinha pela rotina (`saude-loja.rotina.ts`). */
@Injectable()
export class SaudeCamaraService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  async entraram(u: AuthUser, unidade: string | null, loja: string, corpo: unknown, agora = new Date()): Promise<AnotadoNaLoja> {
    exigirDisponivel();
    exigirQueGrave(u);
    const d = lerPelaPorta(EntraramDto, corpo);
    return naLoja(this.db, u, unidade, loja, agora, async (tx, l) => {
      const quem = quemFaz(u);
      const pessoas = [...new Set(d.quem.map((id) => id.toLowerCase()))].map((id) => pessoaDaLoja(l, id).p);
      const [ja] = linhas(
        await tx.execute(sql`
          select id::text as id, unidade_id::text as loja, anotado_por::text as por, quem::text[] as quem from sst_camara where tenant_id = ${u.tenantId}::uuid and pedido = ${d.pedido}::uuid`),
      );
      if (ja) {
        if (ja.loja !== l.loja.id || ja.por !== quem.id || [...ja.quem].sort().join() !== pessoas.map((p) => p.id).sort().join()) throw pedidoUsado();
        return { feito: 'Já estava anotado.', repetido: true, anotacao: ja.id };
      }
      if (!l.camaras.length) throw conflito('Esta loja não tem câmara fria em Manutenção › Aparelhos.', 'SEM_CAMARA');
      const entrouEm = d.hora ? naHora(d.hora, l, agora) : agora;
      const dentro = l.camara.filter((c) => !c.saiuEm && pausaDaCamara(c.entrouEm.getTime()).ate > agora.getTime()).flatMap((c) => c.quem.map((x) => x.id));
      const repetidas = pessoas.filter((p) => dentro.includes(p.id));
      if (repetidas.length) throw conflito(`${nomes(repetidas.map((p) => p.nome))} já ${repetidas.length > 1 ? 'estão' : 'está'} na contagem de agora.`, 'JA_ESTA_DENTRO');
      const [nova] = linhas(
        await tx.execute(sql`
          insert into sst_camara (tenant_id, unidade_id, quem, entrou_em, pedido, anotado_por, anotado_por_nome)
          values (${u.tenantId}::uuid, ${l.loja.id}::uuid, ${listaPg(pessoas.map((p) => p.id))}::uuid[], ${entrouEm.toISOString()}::timestamptz, ${d.pedido}::uuid, ${quem.id}::uuid, ${quem.nome})
          returning id::text as id`),
      );
      await anotar(this.auditoria, tx, u, 'camara', { quantos: pessoas.length }, { unidadeId: l.loja.id });
      const pausa = pausaDaCamara(entrouEm.getTime());
      const hora = (ms: number): string => horaNaTela(new Date(ms), l.fuso);
      return {
        feito: `Anotado. A pausa é das ${hora(pausa.de)} às ${hora(pausa.ate)}${l.conta.frio?.lembra ? ', e a tela da cozinha lembra' : ''}.`, anotacao: nova.id,
      };
    });
  }

  async sairam(u: AuthUser, unidade: string | null, loja: string, contagem: string, corpo: unknown, agora = new Date()): Promise<AnotadoNaLoja> {
    exigirDisponivel();
    exigirQueGrave(u);
    exigirCorpoVazio(corpo);
    const id = UUID.test(contagem) ? contagem.toLowerCase() : null;
    return naLoja(this.db, u, unidade, loja, agora, async (tx, l) => {
      const [c] = id
        ? linhas(await tx.execute(sql`select saiu_em is not null as sairam from sst_camara where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and unidade_id = ${l.loja.id}::uuid`))
        : [];
      if (!c) throw naoAchei('Esta contagem não está mais aqui. Abra de novo.', 'ANOTACAO_NAO_ENCONTRADA');
      if (c.sairam) return { feito: 'Já estava anotado.', repetido: true, anotacao: id };
      await tx.execute(sql`update sst_camara set saiu_em = greatest(${agora.toISOString()}::timestamptz, entrou_em) where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and saiu_em is null`);
      await anotar(this.auditoria, tx, u, 'camara_saida', {}, { unidadeId: l.loja.id });
      return { feito: 'Anotado. A contagem parou.', anotacao: id };
    });
  }
}

/** A hora que a pessoa escreveu, no relógio da loja: a de hoje ou, logo depois da meia-noite, a de ontem. */
function naHora(hora: string, l: LojaLida, agora: Date): Date {
  const { hoje } = l.loja;
  const agoraMs = agora.getTime();
  const achada = [hoje, somarDias(hoje, -1)].map((dia) => instanteDoRelogio(`${dia}T${hora}`, l.fuso)).find((x) => x !== null && x.getTime() <= agoraMs);
  if (!achada || agoraMs - achada.getTime() > HORAS_PARA_TRAS * 3_600_000) throw recusa(`A hora tem de ser das últimas ${HORAS_PARA_TRAS} horas.`, 'HORA_FORA');
  return achada;
}
