import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { dataNoFuso, FUSO_OPERACAO, somarDias } from '../../common/data';
import { noFuso } from '../../common/fuso-sql';
import { diaCurto } from '../../common/horario-da-data';
import { iaDoDonoAberta } from '../../common/ia-do-dono';
import type { AreaQueAvisa, AvisoPeloMister, AvisosDaEmpresa } from '../../common/pelo-mister';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { ondeVale } from '../mister/autorizacoes/catalogo';
import { acessosDaEmpresa, alcanceDaLigacao, type Alcance } from './acesso';
import { linhas, listaPg } from './comum';
import { ONDE_FICA_A_IA, ROTA_DA_IA, ROTA_DO_QUE_ELA_LEU, type AVISOS_DA_IA_LIGADA } from './ia.nomes';
import { ateDepoisDeRenovar, AVISA_ANTES, deQuem, situacaoDaLigacao, type Ia } from './ligacao.contas';
import { desligar, oQueEla, porqueParou, renovar, type AParada } from './ligacoes-na-conversa';
import { ajusteDaEmpresa } from './ligacoes.service';

// OS DOIS AVISOS DA IA LIGADA (VI3, com os botões da VI4). Só leitura, e só ao presidente: é quem liga, renova e religa.
//
//  • `ia_ligada_parou`: passou do limite de consultas por hora, ou um código dela apareceu duas vezes. Uma vez por parada.
//  • `ia_ligada_vencendo`: faltam 7 dias ou menos. Uma vez por prazo: renovou, o aviso fecha calado.
//  • O aviso leva só o que o Regem sabe (a IA, de quem ela é, a hora, os números): o que a IA buscou fica na tela.

/** Passou uma semana e ninguém a quis de volta: o aviso sai, e a tela continua mostrando. */
const DIAS_AVISANDO = 7;

interface LigacaoParaAvisar { id: string; unidadeId: string | null; ia: Ia; dono: string; ate: string; versao: number; parou: AParada | null; fuso: string }
type Da = (typeof AVISOS_DA_IA_LIGADA)[number];

/** O aviso desta ligação, com o que ela alcança agora. Nulo: nada a dizer. */
export function avisoDaIa(l: LigacaoParaAvisar, alcance: Alcance | null, hoje: string, valeDias: number): AvisoPeloMister | null {
  const em = situacaoDaLigacao({ parou: !!l.parou, ate: l.ate, temAcesso: !!alcance }, hoje);
  const dela = deQuem(l.ia, l.dono);
  if ((em !== 'parada' && em !== 'vencendo') || !alcance) return null;
  const comum = { lojaId: l.unidadeId, podeAbrir: true, aQualquerHora: false, fuso: l.fuso };
  const ligacao = { id: l.id, ia: l.ia, dono: l.dono, lojaId: null, ve: `${oQueEla(alcance.assuntos)} ${ondeVale(alcance.lojas)}` };
  if (em === 'parada')
    return {
      ...comum, tipo: 'ia_ligada_parou' satisfies Da, marco: `ia:${l.id}:parou:${l.parou!.dia}T${l.parou!.hora}`, titulo: `Parei a ligação do ${dela}`,
      detalhe: `${porqueParou(l.parou!)} Ela só leu: nada mudou na loja.\n\nFoi você, ou alguém da loja? Ela está em ${ONDE_FICA_A_IA}.`, semResposta: 'ela continua parada, sem ler nada',
      botoes: [
        { titulo: 'Reconheço', rota: ROTA_DA_IA, diz: `Para ela voltar a ler, religue com o seu PIN de aprovação, em ${ONDE_FICA_A_IA}. Até lá, ela continua parada.` },
        { titulo: 'Não reconheço', faz: { acao: 'ia_desligar', pronto: desligar({ ...ligacao, parou: true }) } },
        { titulo: 'Ver o que ela leu', rota: ROTA_DO_QUE_ELA_LEU, diz: `Está em ${ONDE_FICA_A_IA}, em "O que ela leu".` },
      ],
    };
  return {
    ...comum, tipo: 'ia_ligada_vencendo' satisfies Da, marco: `ia:${l.id}:vence:${l.ate}`, titulo: `A ligação do ${dela} vale só até ${diaCurto(l.ate)}`, prazo: l.ate,
    detalhe: `Ela vê ${ligacao.ve}. Depois desse dia, não lê mais nada.\n\nRenovo por mais ${valeDias} dias? Só com o seu PIN, por aqui ou em ${ONDE_FICA_A_IA}.`, semResposta: 'a ligação vence, e ela não lê mais nada',
    botoes: [
      { titulo: 'Renovar', faz: { acao: 'ia_renovar', pronto: renovar({ ...ligacao, versao: l.versao, ate: l.ate }, ateDepoisDeRenovar(l.ate, valeDias, hoje)) } },
      { titulo: 'Deixar vencer', responde: `Certo. Ela lê até ${diaCurto(l.ate)}, e depois para sozinha.` },
    ],
  };
}

@Injectable()
export class IaParaAvisarService implements AreaQueAvisa {
  readonly semWhatsapp = true;
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async ler(empresas: readonly string[] | null, agora: Date): Promise<{ empresas: AvisosDaEmpresa[]; naoLidas: string[] } | null> {
    return iaDoDonoAberta() ? { empresas: await this.lidas(empresas, agora), naoLidas: [] } : null;
  }

  async reler(tenantId: string, agora: Date): Promise<AvisosDaEmpresa | null> {
    return (await this.lidas([tenantId], agora))[0] ?? { tenantId, lidaEm: agora.getTime(), avisos: [] };
  }

  /** As que pararam nesta semana e as que vencem em 7 dias, de todas as empresas numa consulta só. */
  private async lidas(empresas: readonly string[] | null, agora: Date): Promise<AvisosDaEmpresa[]> {
    const hoje = dataNoFuso(agora);
    const lidas = linhas(
      await this.db.execute(sql`
        select l.id::text as id, l.tenant_id::text as "tenantId", l.unidade_id::text as "unidadeId", l.colaborador_id::text as "colaboradorId", l.ia, l.assuntos, l.ate::text as ate, l.versao, c.nome as dono,
               l.parou_por as por, to_char(${noFuso('l.parou_em')}, 'YYYY-MM-DD') as dia, to_char(${noFuso('l.parou_em')}, 'HH24:MI') as hora, l.parou_com as consultas, l.parou_limite as limite,
               (select u.timezone from unidade u where u.tenant_id = l.tenant_id and u.deleted_at is null and (l.unidade_id is null or u.id = l.unidade_id) order by u.nome, u.id limit 1) as fuso
          from ia_dono_ligacao l
          join empresa e on e.id = l.tenant_id and e.deleted_at is null
          join colaborador c on c.id = l.colaborador_id and c.tenant_id = l.tenant_id
         where l.desligada_em is null ${empresas ? sql`and l.tenant_id = any(${listaPg(empresas)}::uuid[])` : sql``}
           and (l.parou_em > ${agora.toISOString()}::timestamptz - make_interval(days => ${DIAS_AVISANDO}::int)
                or (l.parou_em is null and l.ate between ${hoje}::date and ${somarDias(hoje, AVISA_ANTES)}::date))
         order by l.tenant_id, l.ligada_em, l.id limit 500`),
    );
    const porEmpresa = new Map<string, typeof lidas>();
    for (const l of lidas) porEmpresa.set(l.tenantId, [...(porEmpresa.get(l.tenantId) ?? []), l]);
    const saida: AvisosDaEmpresa[] = [];
    for (const [tenantId, dasDela] of porEmpresa) {
      const acesso = new Map((await acessosDaEmpresa(this.db, tenantId)).map((a) => [a.colaboradorId, a]));
      const { valeDias } = await ajusteDaEmpresa(this.db, tenantId);
      const avisos = dasDela.flatMap((r) => {
        const numero = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
        const l: LigacaoParaAvisar = {
          id: r.id, unidadeId: r.unidadeId ?? null, ia: r.ia, dono: String(r.dono ?? ''), ate: r.ate, versao: Number(r.versao), fuso: r.fuso ?? FUSO_OPERACAO,
          parou: r.por ? { por: r.por, dia: r.dia, hora: r.hora, consultas: numero(r.consultas), limite: numero(r.limite) } : null,
        };
        return avisoDaIa(l, alcanceDaLigacao({ unidadeId: l.unidadeId, assuntos: r.assuntos }, acesso.get(r.colaboradorId) ?? null), hoje, valeDias) ?? [];
      });
      saida.push({ tenantId, lidaEm: agora.getTime(), avisos });
    }
    return saida;
  }
}
