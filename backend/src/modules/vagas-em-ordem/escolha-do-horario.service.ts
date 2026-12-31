import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { vagasEmOrdem } from '../../common/vagas-em-ordem';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { codigoTemFormato, hashDoCodigo } from '../admissao/link-da-admissao';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ModuloService } from '../modulo/modulo.service';
import { MODULO_VAGAS } from '../vagas/pagina-para-o-robo';
import { VagasService } from '../vagas/vagas.service';
import { conflito, diaDe, emMs, horaDe, instante, linhas, noHistorico, UUID, type Executor, type Loja } from './vagas-em-ordem.comum';
import { horariosDas, vagasDas } from './vagas-em-ordem.leitura';
import { diaEscrito, quandoEscrito } from './vagas.contas';

export interface PaginaDaEscolha {
  /**
   * `escolher`: a pessoa ainda não marcou. `marcado`: o horário dela. `avisado`: ela disse que não pode ir. `encerrado`: o link não vale; é a mesma
   * resposta para o código errado, o vencido e o trocado por outro, para a página não dizer se ele existiu.
   */
  situacao: 'escolher' | 'marcado' | 'avisado' | 'encerrado';
  empresa: string | null;
  loja: string | null;
  vaga: string | null;
  quando: string | null;
  /** O primeiro nome de quem convidou. */
  com: string | null;
  marcado: string | null;
  horarios: Array<{ id: string; escrito: string }>;
}
const ENCERRADO: PaginaDaEscolha = { situacao: 'encerrado', empresa: null, loja: null, vaga: null, quando: null, com: null, marcado: null, horarios: [] };
/** Quem escolheu ainda abre a página até um dia depois da conversa. */
const DEPOIS_DA_CONVERSA_MS = 86_400_000;
const PELO_LINK = { id: null, nome: 'A própria pessoa, pelo link' };

type Convite = {
  id: string; tenantId: string; candidatoId: string; vagaId: string | null; loja: Loja; com: string | null; venceEm: number; escolheuEm: number | null; naoPodeEm: number | null; encerrado: boolean;
  horarioId: string | null; inicio: number | null;
};

/**
 * A PÁGINA EM QUE A PESSOA ESCOLHE O HORÁRIO DA ENTREVISTA (`/h/<código>`, CV4). Pública e sem login: a prova é o código do link, e o banco só tem a
 * marca dele. A página mostra a loja, a vaga e as horas, e nenhum dado da pessoa. Escolher marca a entrevista e não muda a situação da ficha.
 *
 * Um horário é de uma pessoa só (V98): a ficha, o convite e o horário são travados nesta ordem, por todas as portas, e a gravação só vale no horário
 * ainda livre. A segunda pessoa recebe os que sobraram.
 */
@Injectable()
export class EscolhaDoHorarioService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly paginas: VagasService,
    private readonly modulos: ModuloService,
    private readonly auditoria: AuditoriaService,
  ) {}

  async ver(codigo: unknown, agora = new Date()): Promise<PaginaDaEscolha> {
    const k = await this.pelaChave(this.db, codigo);
    return k ? this.pagina(k, agora) : ENCERRADO;
  }

  async escolher(codigo: unknown, horarioId: string, agora = new Date()): Promise<PaginaDaEscolha> {
    const antes = await this.pelaChave(this.db, codigo);
    if (!antes || !UUID.test(horarioId)) return antes ? this.pagina(antes, agora) : ENCERRADO;
    const r = await repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        const k = await this.travar(tx, antes, codigo);
        // Já marcou, avisou que não pode, ou o link venceu nesse meio tempo: nada se grava, e a página mostra como está.
        if (!k || !podeEscolher(k, agora)) return 'nada' as const;
        const [h] = linhas(await tx.execute(sql`
          select id::text as id, convite_id is null as livre, ${emMs(sql`inicio`)} as inicio from entrevista_horario
           where id = ${horarioId}::uuid and tenant_id = ${k.tenantId}::uuid and unidade_id = ${k.loja.id}::uuid and cancelado_em is null and inicio > ${instante(agora.getTime())} for update`));
        if (!h?.livre) return 'tomado' as const;
        await tx.execute(sql`update entrevista_horario set convite_id = ${k.id}::uuid, tomado_em = ${instante(agora.getTime())} where id = ${horarioId}::uuid and convite_id is null`);
        await tx.execute(sql`update entrevista_convite set escolheu_em = ${instante(agora.getTime())} where id = ${k.id}::uuid`);
        await tx.execute(sql`update candidato set entrevista_em = ${instante(h.inicio)}, atualizado_em = clock_timestamp() where id = ${k.candidatoId}::uuid and tenant_id = ${k.tenantId}::uuid`);
        await noHistorico(tx, { id: k.candidatoId, tenantId: k.tenantId }, PELO_LINK, { tipo: 'entrevista', texto: `Escolheu a entrevista: ${escrito(h.inicio, k.loja)}` }, agora);
        return 'marcou' as const;
      }),
    );
    if (r === 'tomado')
      throw conflito('Este horário acabou de ser escolhido por outra pessoa. Escolha outro.', 'HORARIO_TOMADO', { horarios: await this.horariosLivres(antes, agora) });
    if (r === 'marcou') await this.naTrilha(antes, 'escolheu');
    return this.ver(codigo, agora);
  }

  /** "Não vou poder ir": o horário volta para as outras pessoas, e a loja vê o recado na ficha. */
  async naoPosso(codigo: unknown, agora = new Date()): Promise<PaginaDaEscolha> {
    const antes = await this.pelaChave(this.db, codigo);
    if (!antes) return ENCERRADO;
    const avisou = await repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        const k = await this.travar(tx, antes, codigo);
        if (!k || k.encerrado || !vale(k, agora) || (k.inicio !== null && k.inicio <= agora.getTime())) return false;
        await tx.execute(sql`update entrevista_convite set nao_pode_em = ${instante(agora.getTime())}, encerrado_em = ${instante(agora.getTime())} where id = ${k.id}::uuid`);
        await tx.execute(sql`update entrevista_horario set convite_id = null, tomado_em = null where convite_id = ${k.id}::uuid and tenant_id = ${k.tenantId}::uuid`);
        if (k.inicio !== null) await tx.execute(sql`update candidato set entrevista_em = null, atualizado_em = clock_timestamp() where id = ${k.candidatoId}::uuid and tenant_id = ${k.tenantId}::uuid`);
        const texto = k.inicio === null ? 'Avisou que não pode ir à entrevista' : `Avisou que não pode ir à entrevista de ${escrito(k.inicio, k.loja)}`;
        await noHistorico(tx, { id: k.candidatoId, tenantId: k.tenantId }, PELO_LINK, { tipo: 'entrevista', texto }, agora);
        return true;
      }),
    );
    if (avisou) await this.naTrilha(antes, 'nao_pode');
    return this.ver(codigo, agora);
  }

  // ─── por dentro ─────────────────────────────────────────────────────────

  private async pelaChave(ex: Executor, codigo: unknown): Promise<Convite | null> {
    if (!vagasEmOrdem() || !codigoTemFormato(codigo)) return null;
    const [k] = linhas(await ex.execute(sql`
      select k.id::text as id, k.tenant_id::text as "tenantId", k.candidato_id::text as "candidatoId", k.vaga_id::text as "vagaId", k.criado_por_nome as com, ${emMs(sql`k.vence_em`)} as "venceEm",
             ${emMs(sql`k.escolheu_em`)} as "escolheuEm", ${emMs(sql`k.nao_pode_em`)} as "naoPodeEm", k.encerrado_em is not null as encerrado,
             u.id::text as "lojaId", u.nome as "lojaNome", u.timezone as fuso, h.id::text as "horarioId", ${emMs(sql`h.inicio`)} as inicio
        from entrevista_convite k
        join unidade u on u.id = k.unidade_id and u.tenant_id = k.tenant_id and u.deleted_at is null
        join empresa e on e.id = k.tenant_id and e.deleted_at is null
        left join entrevista_horario h on h.convite_id = k.id and h.tenant_id = k.tenant_id and h.cancelado_em is null
       where k.codigo_hash = ${hashDoCodigo(codigo)}`));
    if (!k) return null;
    const { lojaId, lojaNome, fuso, ...resto } = k;
    return { ...resto, loja: { id: lojaId, nome: String(lojaNome ?? ''), fuso: fuso ?? null } };
  }

  /** A ficha e o convite, travados nesta ordem (a mesma de quem convida), e lidos de novo. */
  private async travar(tx: Executor, k: Convite, codigo: unknown): Promise<Convite | null> {
    const [c] = linhas(await tx.execute(sql`select 1 from candidato where id = ${k.candidatoId}::uuid and tenant_id = ${k.tenantId}::uuid for update`));
    if (!c) return null;
    await tx.execute(sql`select 1 from entrevista_convite where id = ${k.id}::uuid for update`);
    return this.pelaChave(tx, codigo);
  }

  private async pagina(k: Convite, agora: Date): Promise<PaginaDaEscolha> {
    const avisado = k.naoPodeEm !== null;
    if (!avisado && (k.encerrado || !vale(k, agora))) return ENCERRADO;
    if (!(await this.modulos.ativo(k.tenantId, k.loja.id, MODULO_VAGAS))) return ENCERRADO;
    const { nome: empresa } = await this.paginas.lojaPublica(k.tenantId, k.loja.id);
    if (avisado) return { ...ENCERRADO, situacao: 'avisado', empresa, loja: k.loja.nome };
    const vaga = (await vagasDas(this.db, k.tenantId, [k.loja])).vagas.find((v) => v.id === k.vagaId);
    const comum = { empresa, loja: k.loja.nome, vaga: vaga?.nome ?? null, quando: vaga ? quandoEscrito(vaga) : null, com: String(k.com ?? '').trim().split(/\s+/)[0] || null };
    if (k.inicio !== null) return { ...comum, situacao: 'marcado', marcado: escrito(k.inicio, k.loja), horarios: [] };
    return { ...comum, situacao: 'escolher', marcado: null, horarios: await this.horariosLivres(k, agora) };
  }

  private horariosLivres = async (k: Convite, agora: Date): Promise<PaginaDaEscolha['horarios']> =>
    (await horariosDas(this.db, k.tenantId, [k.loja], agora)).filter((h) => !h.quem).map((h) => ({ id: h.id, escrito: `${diaEscrito(h.dia)}, às ${h.hora}` }));

  private naTrilha = (k: Convite, acao: string): Promise<unknown> =>
    this.auditoria.registrar({
      tenantId: k.tenantId, atorId: null, atorPerfil: null, tipo: 'pessoas', acao: `vagas_entrevista_${acao}`, detalhe: {}, origem: 'link', unidadeId: k.loja.id, entidadeTipo: 'candidato',
      entidadeId: k.candidatoId,
    });
}

const escrito = (inicio: number, loja: Loja): string => `${diaEscrito(diaDe(inicio, loja.fuso))}, às ${horaDe(inicio, loja.fuso)}`;
/** O link vence em sete dias para quem não escolheu; quem escolheu o usa até a conversa. */
const vale = (k: Convite, agora: Date): boolean => (k.inicio !== null ? k.inicio + DEPOIS_DA_CONVERSA_MS > agora.getTime() : k.escolheuEm === null && k.venceEm > agora.getTime());
const podeEscolher = (k: Convite, agora: Date): boolean => !k.encerrado && k.inicio === null && vale(k, agora);
