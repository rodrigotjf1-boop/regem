import { Inject, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { vagasEmOrdem } from '../../common/vagas-em-ordem';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { mandarAoTrabalhador } from '../admissao/comum/mensagem-ao-trabalhador';
import { semTabela } from '../contas-a-pagar/contas.comum';
import { EMPRESAS_EM_PARALELO, porEmpresaComLimite } from '../integracoes/ifood/ifood.poller';
import { ModuloService } from '../modulo/modulo.service';
import { MODULO_VAGAS } from '../vagas/pagina-para-o-robo';
import { VagasService } from '../vagas/vagas.service';
import { WhatsappCloudService } from '../whatsapp/whatsapp-cloud.service';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import { diaDe, emMs, horaDe, instante, lerAjustes, linhas, noHistorico, oErro } from './vagas-em-ordem.comum';
import { diaEscrito, lembraNaVespera, lembraNoDia, vespera } from './vagas.contas';

const MIN = 60_000;
/** O lembrete da véspera sai entre estas horas, no relógio da loja; o do dia, nunca antes da primeira. */
const DAS = '09:00';
const ATE = '20:00';
const ANTES_DA_CONVERSA_MS = 120 * MIN;
/** O que o histórico da ficha guarda do lembrete: não conta como resposta da loja. */
const DE_DO_LEMBRETE = 'lembrete_da_entrevista';

type Marcada = { id: string; candidatoId: string; nome: string; telefone: string; saiu: boolean; escolheuEm: number; inicio: number; naVespera: boolean; noDia: boolean; lojaId: string; loja: string; fuso: string | null };

/**
 * O LEMBRETE DA ENTREVISTA (CV4): na véspera, duas horas antes, ou nos dois, conforme o ajuste. Só para quem escolheu o horário, pelo número da loja e
 * com a conversa aberta; o que não puder sair fica marcado para a loja avisar. A vez de cada lembrete se guarda antes de mandar: ele sai uma vez só.
 */
@Injectable()
export class VagasEmOrdemRotina {
  private readonly log = new Logger('VagasEmOrdem');
  private rodando = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly paginas: VagasService,
    private readonly modulos: ModuloService,
    private readonly cloud: WhatsappCloudService,
    private readonly whatsapp: WhatsappService,
  ) {}

  // ONDE RODA: só na nuvem, e só com a peça ligada (as tabelas são só nuvem, mig 664). A cada 5 minutos; a vez de cada lembrete mora no convite.
  @Interval(5 * MIN)
  async rodar(): Promise<void> {
    if (!vagasEmOrdem() || this.rodando) return;
    this.rodando = true;
    try {
      await this.volta();
    } catch (e) {
      if (!semTabela(e)) this.log.error(`a volta das vagas em ordem falhou: ${oErro(e)}`); // o banco sem a 664 ainda
    } finally {
      this.rodando = false;
    }
  }

  /** `soDaEmpresa`: só no teste (V32). */
  async volta(agora = new Date(), soDaEmpresa?: string): Promise<{ lembrados: number }> {
    if (!vagasEmOrdem()) return { lembrados: 0 };
    const empresas: { tenantId: string }[] = linhas(await this.db.execute(sql`
      select distinct h.tenant_id::text as "tenantId" from entrevista_horario h join empresa e on e.id = h.tenant_id and e.deleted_at is null
       where h.convite_id is not null and h.cancelado_em is null and h.inicio > ${instante(agora.getTime())} and h.inicio < ${instante(agora.getTime() + 48 * 60 * MIN)}
         ${soDaEmpresa ? sql`and h.tenant_id = ${soDaEmpresa}::uuid` : sql``} order by 1`));
    let lembrados = 0;
    await porEmpresaComLimite(empresas, EMPRESAS_EM_PARALELO, async ({ tenantId }) => {
      await this.daEmpresa(tenantId, agora).then(
        (n) => (lembrados += n),
        (e: unknown) => this.log.warn(`o lembrete da entrevista não saiu (empresa ${tenantId.slice(0, 8)}): ${oErro(e)}`),
      );
    });
    return { lembrados };
  }

  private async daEmpresa(tenantId: string, agora: Date): Promise<number> {
    const { lembrete } = await lerAjustes(this.db, tenantId);
    const marcadas: Marcada[] = linhas(await this.db.execute(sql`
      select k.id::text as id, c.id::text as "candidatoId", c.nome, c.telefone, c.comunicacao_cancelada_em is not null as saiu, ${emMs(sql`k.escolheu_em`)} as "escolheuEm", ${emMs(sql`h.inicio`)} as inicio,
             k.lembrou_vespera is not null as "naVespera", k.lembrou_no_dia is not null as "noDia", u.id::text as "lojaId", u.nome as loja, u.timezone as fuso
        from entrevista_horario h
        join entrevista_convite k on k.id = h.convite_id and k.tenant_id = h.tenant_id and k.encerrado_em is null and k.escolheu_em is not null
        join candidato c on c.id = k.candidato_id and c.tenant_id = h.tenant_id
        join unidade u on u.id = h.unidade_id and u.tenant_id = h.tenant_id and u.deleted_at is null
       where h.tenant_id = ${tenantId}::uuid and h.cancelado_em is null and h.inicio > ${instante(agora.getTime())} and h.inicio < ${instante(agora.getTime() + 48 * 60 * MIN)} order by h.inicio, h.id`));
    const ligadas = await this.modulos.ativoNasLojas(tenantId, [...new Set(marcadas.map((m) => m.lojaId))], MODULO_VAGAS);
    let n = 0;
    for (const m of marcadas.filter((x) => ligadas.get(x.lojaId))) {
      const qual = qualLembrete(m, agora);
      if (qual && (qual === 'vespera' ? lembraNaVespera(lembrete) : lembraNoDia(lembrete)) && (await this.lembrar(tenantId, m, qual, agora))) n++;
    }
    return n;
  }

  private async lembrar(tenantId: string, m: Marcada, qual: 'vespera' | 'dia', agora: Date): Promise<boolean> {
    const coluna = qual === 'vespera' ? sql.raw('lembrou_vespera') : sql.raw('lembrou_no_dia');
    const [vez] = linhas(await this.db.execute(sql`
      update entrevista_convite set ${coluna} = ${instante(agora.getTime())} where id = ${m.id}::uuid and tenant_id = ${tenantId}::uuid and ${coluna} is null and encerrado_em is null returning id`));
    if (!vez || acabouDeEscolher(m, qual, agora)) return false;
    const { nome: empresa } = await this.paginas.lojaPublica(tenantId, m.lojaId);
    const hora = horaDe(m.inicio, m.fuso);
    const quando = qual === 'vespera' ? `é amanhã, ${diaEscrito(diaDe(m.inicio, m.fuso))}, às ${hora}` : `é hoje, às ${hora}`;
    const texto = `Oi, ${String(m.nome ?? '').trim().split(/\s+/)[0]}. A sua conversa com a ${empresa} ${quando}, na ${m.loja}. Se não puder vir, responda esta mensagem.`;
    const { resultado } = m.saiu ? { resultado: 'fora_da_janela' as const } : await mandarAoTrabalhador({ db: this.db, cloud: this.cloud, whatsapp: this.whatsapp, log: this.log }, tenantId, m.telefone, [{ texto }]);
    await this.db.transaction(async (tx) => {
      // A ficha antes do convite, como em todas as portas.
      const [c] = linhas(await tx.execute(sql`select 1 from candidato where id = ${m.candidatoId}::uuid and tenant_id = ${tenantId}::uuid for update`));
      if (!c) return;
      await tx.execute(sql`update entrevista_convite set lembrete_a_mao = ${resultado !== 'enviado'} where id = ${m.id}::uuid and tenant_id = ${tenantId}::uuid`);
      if (resultado === 'enviado')
        await noHistorico(tx, { id: m.candidatoId, tenantId }, { id: null, nome: 'Regem' }, { tipo: 'comunicacao', texto: 'Lembrete da entrevista mandado pelo WhatsApp da loja', de: DE_DO_LEMBRETE, para: qual }, agora);
    });
    return resultado === 'enviado';
  }
}

function qualLembrete(m: Marcada, agora: Date): 'vespera' | 'dia' | null {
  const hoje = diaDe(agora.getTime(), m.fuso);
  const hora = horaDe(agora.getTime(), m.fuso);
  const dia = diaDe(m.inicio, m.fuso);
  if (!m.noDia && dia === hoje && m.inicio - agora.getTime() <= ANTES_DA_CONVERSA_MS) return 'dia';
  if (!m.naVespera && hoje === vespera(dia) && hora >= DAS && hora < ATE) return 'vespera';
  return null;
}
/** Quem escolheu agora há pouco não precisa ser lembrado do que acabou de fazer. */
const acabouDeEscolher = (m: Marcada, qual: 'vespera' | 'dia', agora: Date): boolean =>
  qual === 'vespera' ? diaDe(m.escolheuEm, m.fuso) === diaDe(agora.getTime(), m.fuso) : agora.getTime() - m.escolheuEm < ANTES_DA_CONVERSA_MS;
