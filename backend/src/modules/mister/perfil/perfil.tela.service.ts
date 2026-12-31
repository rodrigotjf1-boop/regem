import { BadRequestException, ConflictException, ForbiddenException, HttpException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../../auth/auth-user';
import { hojeISO } from '../../../common/data';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { MisterConversaConfigService } from '../mister-conversa-config.service';
import { MisterFerramentasService } from '../mister-ferramentas.service';
import type { NivelDoMister } from '../mister-agente.regras';
import { MisterPreferenciaService } from '../mister-preferencia.service';
import { assuntoPorAssunto, type AssuntoConhecido } from './perfil.conta';
import { COMECO, lerComeco, linhaDoComeco, ondeEstaNoComeco, type PerguntaDoComeco } from './perfil.comeco';
import { LEVA_A_QUIETO, type MotivoDaRecusa } from './perfil.recusas';
import { assuntosDe, NOME_DO_SOBRE, ORDEM_MAX, SOBRES, VIVAS_MAX, type Assunto, type Sobre } from './perfil.regras';
import { DESFAZIVEIS, instanteISO, MisterPerfilService, type Acao, type DonoDoPerfil, type Gravou } from './perfil.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "O QUE ELE APRENDEU DE MIM" NA TELA (Mister › Jeito e memória). Tudo sai de quem está logado: nenhuma rota recebe de quem é o perfil.

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
/** "O que mudou nos últimos 30 dias". */
const MUDOU_DIAS = 30;
const MUDOU_MAX = 40;

export interface PerfilNaTela {
  nivel: NivelDoMister;
  letras: number;
  cabem: number;
  assuntos: Assunto[];
  sobres: { valor: Sobre; nome: string }[];
  /** O resumo escrito de madrugada. Nunca manda nas linhas. */
  retrato: { texto: string; em: string } | null;
  /** "Perceber o meu jeito": quem liga é o presidente, para a empresa. `falhouEm`: a última madrugada não terminou, e o que está na tela é da anterior. */
  perceber: { ligado: boolean; podeLigar: boolean; ultimaEm: string | null; falhouEm: string | null };
  disse: { id: string; assunto: Assunto; sobre: Sobre; ordem: string; desde: string; /** Faz seis meses: continua assim? */ conferir: boolean }[];
  percebi: { id: string; assunto: Assunto; sobre: Sobre; ordem: string; vezes: number; de: number; provaDesde: string; saiEm: string }[];
  /** Nulo: a conta não respondeu agora. O resto da tela não depende dela. */
  porAssunto: AssuntoConhecido[] | null;
  mudou: { id: string; assunto: string; texto: string; como: string; em: string; desfaz: boolean }[];
  comeco: { pendente: PerguntaDoComeco | null; feitas: number };
}

@Injectable()
export class MisterPerfilTelaService {
  private readonly logger = new Logger('MisterPerfilTela');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly perfil: MisterPerfilService,
    private readonly ferramentas: MisterFerramentasService,
    private readonly config: MisterConversaConfigService,
    private readonly preferencia: MisterPreferenciaService,
  ) {}

  /** Quem está logado, com o acesso de agora. */
  private async dono(user: AuthUser): Promise<DonoDoPerfil> {
    const e = await this.ferramentas.escopoDaTela(user.tenantId, user.colaboradorId);
    if (!e) throw new ForbiddenException('O Mister fala com o presidente e com o gerente.');
    return { tenantId: e.tenantId, colaboradorId: e.colaboradorId, nivel: e.nivel };
  }

  async daTela(user: AuthUser): Promise<PerfilNaTela> {
    return this.montar(await this.dono(user));
  }

  private async montar(p: DonoDoPerfil): Promise<PerfilNaTela> {
    const agora = new Date();
    const [conversa, vivas, [f], mudou, porAssunto, ordens] = await Promise.all([
      this.config.daEmpresa(p.tenantId),
      this.perfil.vivas(this.db, p),
      this.db
        .execute(sql`
          select retrato, ${instanteISO('retrato_em')} as "retratoEm", ${instanteISO('noite_ok_em')} as "okEm", noite_falha as falha, ${instanteISO('noite_em')} as "noiteEm", comeco
            from mister_perfil where tenant_id = ${p.tenantId}::uuid and colaborador_id = ${p.colaboradorId}::uuid`)
        .then(linhas),
      this.oQueMudou(p),
      this.porAssunto(p, agora),
      this.preferencia.ordens(p),
    ]);
    const hoje = hojeISO();
    const ditas = vivas.filter((l) => l.situacao === 'ativa');
    const comeco = ondeEstaNoComeco(lerComeco(f?.comeco), { quieto: !!ordens.quieto, ditas: ditas.length > 0 });
    return {
      nivel: p.nivel, letras: ORDEM_MAX, cabem: VIVAS_MAX, assuntos: assuntosDe(p.nivel), sobres: SOBRES.map((valor) => ({ valor, nome: NOME_DO_SOBRE[valor] })),
      retrato: f?.retrato ? { texto: f.retrato, em: f.retratoEm } : null,
      perceber: { ligado: conversa.perceberJeito, podeLigar: p.nivel === 'presidente', ultimaEm: f?.okEm ?? null, falhouEm: f?.falha ? f.noiteEm : null },
      disse: ditas.map((l) => ({ id: l.id, assunto: l.assunto, sobre: l.sobre, ordem: l.ordem, desde: l.desde, conferir: l.reverEm <= hoje })),
      percebi: vivas
        .filter((l) => l.situacao === 'proposta')
        .map((l) => ({ id: l.id, assunto: l.assunto, sobre: l.sobre, ordem: l.ordem, vezes: Number(l.vezes), de: Number(l.de), provaDesde: String(l.provaDesde), saiEm: l.reverEm })),
      porAssunto, mudou,
      comeco: { pendente: comeco.faltam[0] ?? null, feitas: comeco.feitas },
    };
  }

  private async porAssunto(p: DonoDoPerfil, agora: Date): Promise<AssuntoConhecido[] | null> {
    try {
      const comIa = (await this.config.daEmpresa(p.tenantId)).iaDecide !== 'desligada';
      const [respostas, escolhas] = await Promise.all([this.perfil.respostas(p, agora), comIa ? this.perfil.escolhas(p, agora) : null]);
      return assuntoPorAssunto(p.nivel, respostas, escolhas);
    } catch (e: any) {
      this.logger.error(`a conta por assunto de uma pessoa da empresa ${p.tenantId} não foi lida — ${e?.message ?? e}`);
      return null;
    }
  }

  private async oQueMudou(p: DonoDoPerfil): Promise<PerfilNaTela['mudou']> {
    const dela = assuntosDe(p.nivel) as string[];
    return linhas(
      await this.db.execute(sql`
        select m.id::text as id, m.assunto, m.acao, m.quem, m.onde, m.antes, m.depois, ${instanteISO('m.em')} as em,
               exists (select 1 from mister_perfil_mudanca d where d.desfaz_id = m.id) as desfeita
          from mister_perfil_mudanca m
         where m.tenant_id = ${p.tenantId}::uuid and m.colaborador_id = ${p.colaboradorId}::uuid and m.em > clock_timestamp() - make_interval(days => ${MUDOU_DIAS}::int)
         order by m.ordem desc limit ${MUDOU_MAX}`),
    )
      .filter((m) => dela.includes(m.assunto) || m.acao === 'comecou')
      .map((m) => ({ id: m.id, assunto: m.assunto, texto: textoDaMudanca(m), como: comoMudou(m), em: m.em, desfaz: !m.desfeita && DESFAZIVEIS.includes(m.acao) }));
  }

  // ───────────────────────────── a pessoa muda ─────────────────────────────

  /** Devolve a tela inteira de novo: uma mudança mexe em mais de uma parte dela. */
  private async depois(p: DonoDoPerfil, r: Gravou): Promise<PerfilNaTela> {
    if (!r.ok) throw recusaNaTela(r);
    return this.montar(p);
  }

  async dizer(user: AuthUser, dto: unknown): Promise<PerfilNaTela> {
    const p = await this.dono(user);
    return this.depois(p, await this.perfil.dizer(p, daGaveta(dto), 'tela'));
  }
  async mudar(user: AuthUser, id: string, dto: unknown): Promise<PerfilNaTela> {
    const p = await this.dono(user);
    return this.depois(p, await this.perfil.mudar(p, id, daGaveta(dto), 'tela'));
  }
  async apagar(user: AuthUser, id: string): Promise<PerfilNaTela> {
    const p = await this.dono(user);
    return this.depois(p, await this.perfil.apagar(p, id, 'tela'));
  }
  async responder(user: AuthUser, id: string, dto: unknown): Promise<PerfilNaTela> {
    const { sim } = soCampos(dto, ['sim']);
    if (typeof sim !== 'boolean') throw new BadRequestException('Responda se é isso ou se não é.');
    const p = await this.dono(user);
    return this.depois(p, await this.perfil.responder(p, id, sim, 'tela'));
  }
  async continua(user: AuthUser, id: string): Promise<PerfilNaTela> {
    const p = await this.dono(user);
    return this.depois(p, await this.perfil.continua(p, id));
  }
  async desfazer(user: AuthUser, id: string): Promise<PerfilNaTela> {
    const p = await this.dono(user);
    return this.depois(p, await this.perfil.desfazer(p, id, 'tela'));
  }
  async apagarTudo(user: AuthUser): Promise<PerfilNaTela> {
    const p = await this.dono(user);
    await this.perfil.apagarTudo(p, 'tela');
    return this.montar(p);
  }

  /** Uma das três perguntas do primeiro dia. */
  async comeco(user: AuthUser, dto: unknown): Promise<PerfilNaTela> {
    const { pergunta, resposta } = soCampos(dto, ['pergunta', 'resposta']);
    const p = await this.dono(user);
    const qual = COMECO.find((x) => x === pergunta);
    const linha = qual ? linhaDoComeco(qual, resposta, p.nivel) : null;
    if (!qual || !linha) throw new BadRequestException('Escolha uma das respostas.');
    return this.depois(p, await this.perfil.responderAoComeco(p, qual, linha, 'tela'));
  }
}

/** Só os campos da tela; o que vier a mais é recusado com o motivo. */
function soCampos<C extends string>(dto: unknown, campos: readonly C[]): Partial<Record<C, unknown>> {
  const d = (dto && typeof dto === 'object' && !Array.isArray(dto) ? dto : {}) as Record<string, unknown>;
  const aMais = Object.keys(d).filter((k) => !(campos as readonly string[]).includes(k));
  if (aMais.length) throw new BadRequestException(`Campo desconhecido: ${aMais.join(', ').slice(0, 80)}.`);
  return d as Partial<Record<C, unknown>>;
}
const daGaveta = (dto: unknown) => soCampos(dto, ['assunto', 'sobre', 'ordem']);

function recusaNaTela(r: Extract<Gravou, { ok: false }>): HttpException {
  const corpo = { message: r.erro, code: r.codigo.toUpperCase(), ...(LEVA_A_QUIETO.includes(r.codigo as MotivoDaRecusa) ? { vaiPara: 'quieto' } : {}) };
  if (r.codigo === 'nao_achei') return new NotFoundException(corpo);
  return ['ja_mudou', 'ja_desfeita', 'repetida', 'cheio'].includes(r.codigo) ? new ConflictException(corpo) : new BadRequestException(corpo);
}

interface MudancaLida {
  acao: Acao;
  onde: 'tela' | 'conversa' | 'noite';
  antes: string | null;
  depois: string | null;
}
export function textoDaMudanca(m: Pick<MudancaLida, 'acao' | 'antes' | 'depois'>): string {
  switch (m.acao) {
    case 'mudou': return `${m.depois} Antes era: ${m.antes}`;
    case 'apagou': return `Apagado: ${m.antes}`;
    case 'recusou': return `Não é: ${m.antes}`;
    case 'venceu': return `Saiu sem a sua resposta: ${m.antes}`;
    case 'desfez': return m.depois ? `Voltou: ${m.depois}` : `Desfeito: ${m.antes}`;
    default: return String(m.depois);
  }
}
const FEZ: Record<Acao, string> = { disse: 'disse', mudou: 'mudou', apagou: 'apagou', confirmou: 'confirmou', recusou: 'respondeu', desfez: 'desfez', comecou: 'respondeu', venceu: '' };
export const comoMudou = (m: Pick<MudancaLida, 'acao' | 'onde'>): string => (m.acao === 'venceu' ? 'o Mister tirou sozinho, depois de 90 dias' : `você ${FEZ[m.acao]} ${m.onde === 'tela' ? 'nesta tela' : 'na conversa'}`);
