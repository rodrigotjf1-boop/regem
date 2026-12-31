import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../../auth/auth-user';
import { somarDias } from '../../../common/data';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { lojasVisiveis } from '../../cozinha/cozinha.comum';
import { IaEmpresaService } from '../../ia/ia-empresa.service';
import { diaDe, linhas, type Loja } from '../avaliacoes.comum';
import { lerAvaliacoes, type Lida } from '../avaliacoes.leitura';
import { mediaDasNotas } from '../avaliacoes.regras';
import { lerDecisoes, osMotivos, type MotivoNaTela } from '../motivos/motivos.leitura';
import { chaveDoMotivo, type Decidido } from '../motivos/motivos.regras';
import { MotivosService } from '../motivos/motivos.service';
import { lerAjuste, oQueJaSaiu, quemDeu, type Ajuste } from '../problemas/limite';
import type { Problema } from '../problemas/problemas.leitura';
import { ProblemasService, type Contexto } from '../problemas/problemas.service';
import { mensagemDe } from '../problemas/problemas.textos';
import { TENTATIVAS_DA_ROTINA } from '../proposta';
import { daDesculpa, daNova, daSemana, doLimite, doMotivo, doRecado, doResultado, type CasoParaAvisar } from './avisos-da-reputacao';

/** Quem lê é o Mister, para a empresa inteira: a régua de quem recebe o quê é dele, aviso por aviso. */
const PELA_EMPRESA = (tenantId: string, categoria: 'presidente' | 'gerente' = 'presidente'): AuthUser =>
  ({ tenantId, colaboradorId: null, categoria, unidadeId: null, origem: 'mister' }) as unknown as AuthUser;

type Leitura = { tenantId: string; agora: number; lojas: Loja[]; varias: boolean; todas: Lida[]; ajuste: Ajuste };

/**
 * O QUE HÁ PARA AVISAR (RC5), pelas mesmas contas das telas: a avaliação que espera resposta, o motivo que se repete, quem teve problema, o limite
 * dos brindes e a semana. Só lê o que está guardado: não chama lugar nenhum, não escreve com a IA e não grava nada.
 */
@Injectable()
export class ReputacaoParaAvisarService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ia: IaEmpresaService,
    private readonly motivos: MotivosService,
    private readonly problemas: ProblemasService,
  ) {}

  async paraAvisar(tenantId: string, quando: Date): Promise<CasoParaAvisar[]> {
    const agora = quando.getTime();
    const lojas = await lojasVisiveis(this.db, PELA_EMPRESA(tenantId), null);
    if (!lojas.length) return [];
    const [todas, ajuste] = await Promise.all([lerAvaliacoes(this.db, { tenantId, lojas, semLoja: true, agora }), lerAjuste(this.db, tenantId)]);
    const l: Leitura = { tenantId, agora, lojas, varias: lojas.length > 1, todas, ajuste };
    const { casos: dosMotivos, notas } = await this.dosMotivos(l);
    const { lista } = await this.problemas.ler(PELA_EMPRESA(tenantId), null, agora);
    return [...(await this.asNovas(l, notas)), ...dosMotivos, ...(await this.asDesculpas(l, lista)), ...(await this.doMes(l, lista))];
  }

  /**
   * O que o aviso diz ainda pede alguém AGORA? Conferido na hora de mandar, a cada vez que ele é mostrado e no toque: entre a leitura e a
   * mensagem, alguém pode ter resolvido pela tela. Um lugar para cada aviso, na mesma ordem.
   */
  async aindaPedem(tenantId: string, avisos: readonly { casos?: unknown }[], agora = new Date()): Promise<boolean[]> {
    const vivos = new Set((await this.paraAvisar(tenantId, agora)).map((c) => c.chave));
    return avisos.map((a) => Array.isArray(a.casos) && a.casos.some((c) => vivos.has(c)));
  }

  private async asNovas(l: Leitura, noMotivo: ReadonlySet<string>): Promise<CasoParaAvisar[]> {
    if (!l.todas.some((a) => a.sit === 'responder')) return [];
    const temIa = await this.ia.temAcesso(l.tenantId);
    const o = { avisarAte: l.ajuste.avisarAte, temIa, desistiu: (a: Lida) => a.tentativas >= TENTATIVAS_DA_ROTINA, noMotivo, varias: l.varias, agora: l.agora };
    return l.todas.flatMap((a) => daNova(a, o) ?? []);
  }

  private async dosMotivos({ tenantId, agora, lojas, todas }: Leitura): Promise<{ casos: CasoParaAvisar[]; notas: Set<string> }> {
    const hoje = diaDe(agora, null);
    const decisoes = await lerDecisoes(this.db, tenantId, hoje);
    const motivos = osMotivos(todas, decisoes, agora);
    if (!motivos.length && !decisoes.size) return { casos: [], notas: new Set() };
    const daLoja = (id: string | null) => ({ loja: lojas.length > 1 ? (lojas.find((x) => x.id === id)?.nome ?? null) : null, fuso: lojas.find((x) => x.id === id)?.fuso ?? null });
    const resultados = [...decisoes.values()].flatMap((d) => doResultado(d, this.depoisDe(d, todas), { ...daLoja(d.lojaId), hoje }) ?? []);
    const contados = new Set(resultados.map((r) => chaveDoMotivo({ lojaId: r.lojaId, motivo: r.motivo! })));
    const [recebem, temPresidente] = await Promise.all([this.motivos.quemRecebe(tenantId), this.temPresidente(tenantId)]);
    const dos = motivos.flatMap((lido): CasoParaAvisar[] => {
      const m: MotivoNaTela = { ...lido, loja: daLoja(lido.lojaId).loja };
      const [chave, { fuso }] = [chaveDoMotivo(m), daLoja(m.lojaId)];
      const ultima = decisoes.get(chave);
      const abertas = m.pedidos.map((p) => todas.find((a) => a.id === p.id)!).filter((a) => a.sit === 'responder');
      const caso = m.estado === 'olhando' && ultima ? doRecado(ultima, m, fuso) : contados.has(chave) ? null
        : doMotivo(m, { fuso, avisar: this.motivos.nomeDe(recebem, m.lojaId), temPresidente, ultima, prontas: abertas.length > 0 && abertas.every((a) => !a.delicada && !!a.proposta) });
      return caso ? [caso] : [];
    });
    return { casos: [...resultados, ...dos], notas: new Set(motivos.flatMap((m) => m.pedidos.map((p) => p.id))) };
  }
  /** Quantas chegaram com o mesmo motivo depois da conversa com a cozinha. */
  private depoisDe(d: Decidido, todas: readonly Lida[]): number {
    return todas.filter((a) => a.lugar !== 'google' && a.motivo === d.motivo && a.lojaId === d.lojaId && a.emMs > d.emMs && a.dia <= d.olharAte).length;
  }

  private async asDesculpas({ tenantId, agora, varias, ajuste }: Leitura, lista: readonly Problema[]): Promise<CasoParaAvisar[]> {
    const ctx: Contexto = { ajuste, brindes: new Map() };
    const casos: CasoParaAvisar[] = [];
    for (const p of lista) {
      if (!['mandar', 'conferir', 'fechada'].includes(p.sit)) continue;
      // O brinde é o que quem manda nesta loja pode dar: o prêmio que só a presidência libera não se promete à gerência.
      const quem = PELA_EMPRESA(tenantId, p.presidente ? 'presidente' : ajuste.quemManda);
      const cabem = p.sit === 'mandar' && ajuste.limites && p.conferencia?.o !== 'saiu_certo' ? (await this.problemas.osQueCabem(quem, ctx, p, agora)).cabem : [];
      const caso = daDesculpa(p, { varias, quemManda: ajuste.quemManda, brinde: cabem[0] ?? null, mensagem: mensagemDe({ ...this.problemas.houve(p), nome: p.nome }), agora });
      if (caso) casos.push(caso);
    }
    return casos;
  }

  /** O limite que acaba e, às segundas, a semana que passou. */
  private async doMes({ tenantId, agora, todas, ajuste }: Leitura, lista: readonly Problema[]): Promise<CasoParaAvisar[]> {
    const hoje = diaDe(agora, null);
    const segunda = new Date(`${hoje}T12:00:00Z`).getUTCDay() === 1;
    if (!ajuste.limites && !(segunda && ajuste.resumoSemanal)) return [];
    const [saiu] = await oQueJaSaiu(this.db, tenantId, [{ lojaId: null, chave: null, hoje, fuso: null }]);
    const limite = doLimite(ajuste.limites, saiu.mes, hoje);
    if (!segunda || !ajuste.resumoSemanal) return limite ? [limite] : [];
    const [de, ate] = [somarDias(hoje, -7), somarDias(hoje, -1)];
    const daSemanaPassada = todas.filter((a) => a.dia >= de && a.dia <= ate);
    const nossas = daSemanaPassada.filter((a) => a.lugar !== 'google');
    const notas = nossas.flatMap((a) => (a.nota === null ? [] : [a.nota]));
    const semana = daSemana({
      segunda: hoje, de, ate, avaliacoes: nossas.length, media: mediaDasNotas([{ soma: notas.reduce((t, n) => t + n, 0), n: notas.length }]),
      semResposta: daSemanaPassada.filter((a) => a.sit === 'responder' || a.sit === 'conferindo').length, noGoogle: daSemanaPassada.length - nossas.length,
      limites: ajuste.limites, saiuNoMes: saiu.mes, quemDeu: await quemDeu(this.db, tenantId, hoje), valeu: this.problemas.valeu(lista, agora).com,
    });
    return [...(limite ? [limite] : []), ...(semana ? [semana] : [])];
  }

  private async temPresidente(tenantId: string): Promise<boolean> {
    const [l] = linhas(await this.db.execute(sql`
      select exists (
        select 1 from mister_vinculo g join colaborador c on c.id = g.colaborador_id and c.tenant_id = g.tenant_id and c.deleted_at is null
          left join funcao f on f.id = c.funcao_id left join perfil_acesso p on p.id = c.perfil_acesso_id
         where g.tenant_id = ${tenantId}::uuid and g.ligado_em is not null and g.telefone is not null and g.pausado_em is null and coalesce(p.nivel, f.categoria::text) = 'presidente') as tem`));
    return l?.tem === true;
  }
}
