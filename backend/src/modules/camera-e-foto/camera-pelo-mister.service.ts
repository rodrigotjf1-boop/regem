import { HttpException, Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { caixaConferidoDisponivel } from '../../common/caixa-conferido';
import { uuidDeChave } from '../../common/id-deterministico';
import { padraoPorFotoDisponivel } from '../../common/padrao-por-foto';
import type { AreaPeloMister, FeitoPeloMister, LidoPeloMister, ProntoPeloMister, SemPronto, VistaDoMister } from '../../common/pelo-mister';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { lerCameras } from '../dados-da-loja/cameras-lidas';
import { nomeDaCamera } from '../dados-da-loja/cameras.regras';
import {
  CASOS_ABERTOS_NA_CONVERSA, linhaDita, mudouNoCaixa, NAO_SE_DIZ_QUEM, oCaixaDito, oCaixaNaConversa, oQueFaltaParaLigar, oQueFicou, osCasosDe, osCasosDitos, oVideoNaConversa, qualCaixa, type CaixaDitado, type HoraParaOlhar,
} from './caixa-na-conversa';
import { lerCasos } from './caixa.leitura';
import { CaixaService, type CasoNaLista, type CasoNaTela, type OCaixaNaTela } from './caixa.service';
import { ROTA_DAS_FOTOS, ROTA_DO_CAIXA } from './camera.nomes';
import { junta } from './contas-das-fotos';
import { semExplicar } from './contas-do-caixa';
import { FotoCertaService } from './foto-certa.service';
import { asLojasDe, ehPresidente, emMs, linhas, podeGravar, RelogioDaPeca } from './foto.comum';
import { aCertaDita, aOutraDita, asFotosNaConversa, doTexto, JA_MANDADA, PELA_FOTO_NAO_SE_DIZ, type CertaDitada, type OutraDitada } from './fotos-na-conversa';
import { mandadaAte, naHoraDela } from './fotos.leitura';
import { FotosService } from './fotos.service';
import { AINDA_NAO_DISPONIVEL, lerPergunta, type PerguntaDaConferencia } from './pergunta-da-conferencia';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CONFERÊNCIA PELA FOTO E PELO CAIXA, PELO MISTER (OL4). Lê e faz pelos serviços das telas, com a loja e o perfil de cada uma.
//
//  • O CAIXA É SÓ DO PRESIDENTE. Para qualquer outro, a recusa é a de um assunto que não existe: nem ela conta que a conferência existe (OL-1).
//  • Nenhuma leitura daqui traz quem estava no turno. `turnosSemNome` diz ao Mister de quais turnos ele também não pode dizer, em nenhuma consulta.

const SEM_ACESSO: SemPronto = { erro: 'Este perfil não abre as fotos do checklist no Regem.', porque: 'perfil', quemPode: 'o presidente, ou um gerente com Checklist & registros no perfil' };
const MUDOU = ['MUDOU_NO_MEIO', 'CASO_FECHADO', 'LINHA_JA_EXPLICADA', 'NADA_FALTA'];
const PERDEU: FeitoPeloMister = { feito: false, texto: 'o seu perfil não faz mais isso. Nada foi feito.' };
/** Com a hora dita, abre-se mais de um caso para achar qual teve aquela hora. */
const CASOS_POR_HORA = 6;

export const veOCaixa = (u: Pick<AuthUser, 'categoria'>): boolean => caixaConferidoDisponivel() && ehPresidente(u);

@Injectable()
export class CameraPeloMisterService implements AreaPeloMister {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly relogio: RelogioDaPeca,
    private readonly fotos: FotosService,
    private readonly certas: FotoCertaService,
    private readonly caixa: CaixaService,
  ) {}

  async consultar(u: AuthUser, unidade: string | null, pedido: Record<string, unknown>, vista: VistaDoMister): Promise<LidoPeloMister | SemPronto> {
    const p = lerPergunta(pedido, { fotos: padraoPorFotoDisponivel(), caixa: veOCaixa(u) });
    if ('erro' in p) return p;
    if (p.assunto === 'comida') return PELA_FOTO_NAO_SE_DIZ;
    if (p.assunto === 'quem') return NAO_SE_DIZ_QUEM;
    if (p.assunto === 'fotos') {
      const lido = asFotosNaConversa(await this.fotos.aba(u, unidade), p.qual);
      return 'erro' in lido ? (lido as unknown as SemPronto) : { dados: lido, rota: ROTA_DAS_FOTOS };
    }
    const a = await this.caixa.aba(u, unidade);
    if (p.assunto === 'ligar' || (p.assunto === 'caixa' && !a.ligar.ligado && !a.casos.length)) return { dados: oQueFaltaParaLigar(a.ligar), rota: ROTA_DO_CAIXA };
    const quais = osCasosDe(a.casos, p);
    const abertos = await this.abertos(u, unidade, quais, p.hora);
    if (p.assunto === 'video') return this.oVideo(u, unidade, a, p, abertos);
    return { dados: oCaixaNaConversa(a, p.hora ? abertos : quais, abertos.slice(0, CASOS_ABERTOS_NA_CONVERSA), vista.valores), rota: ROTA_DO_CAIXA };
  }

  /** Os casos por inteiro. Com a hora, só os que tiveram alguma coisa nela. */
  private async abertos(u: AuthUser, unidade: string | null, quais: readonly CasoNaLista[], hora: string | null): Promise<CasoNaTela[]> {
    const saida: CasoNaTela[] = [];
    for (const c of quais.slice(0, hora ? CASOS_POR_HORA : CASOS_ABERTOS_NA_CONVERSA)) saida.push(await this.caixa.um(u, unidade, c.id));
    return hora ? saida.filter((c) => [...c.faltam, ...c.voce, ...c.doCaixa].some((l) => l.hora === hora)) : saida;
  }

  /** A câmera, a hora no dia do calendário (o turno que passa da meia-noite tem dois) e até quando o gravador guarda. */
  private async oVideo(u: AuthUser, unidade: string | null, a: OCaixaNaTela, p: PerguntaDaConferencia, casos: readonly CasoNaTela[]): Promise<LidoPeloMister | SemPronto> {
    if (casos.length > 1) return qualCaixa(casos, a.lojas.length > 1);
    const [caso] = casos;
    const lojaId = caso?.lojaId ?? (a.lojas.length === 1 ? a.lojas[0].id : null);
    if (!lojaId) return { erro: `Falta a loja: ${junta(a.lojas.map((l) => doTexto(l.nome, 40)))}. Pergunte qual.` };
    const loja = naHoraDela(await asLojasDe(this.db, u, unidade), this.relogio.agora()).find((l) => l.id === lojaId)!;
    const cameras = (await lerCameras(this.db, u.tenantId, [lojaId])).get(lojaId)!;
    const olhar = caso ? [...caso.faltam, ...caso.voce].filter((l) => !p.hora || l.hora === p.hora) : [];
    return {
      dados: oVideoNaConversa({
        // O recorte é do registro que falta explicar ou que a pessoa explicou: o que o próprio caixa explica não tem.
        recorte: olhar.length ? { falta: caso.imagens.falta.map((f) => f.diz), semImagem: olhar.every((l) => l.recorte.semImagem) } : null,
        horas: caso ? await this.asHorasDoCaso(u.tenantId, caso, p.hora, loja.relogio.dia) : p.dia && p.hora ? [{ dia: p.dia, hora: p.hora, oque: '' }] : [],
        cameras: cameras.tem === null ? null : cameras.cameras.filter((c) => c.lugar === 'caixa').map((c) => ({ nome: nomeDaCamera(c) })),
        guardaDias: cameras.guardaDias, hoje: loja.hoje,
      }),
      rota: ROTA_DO_CAIXA,
    };
  }
  private async asHorasDoCaso(tenantId: string, caso: CasoNaTela, hora: string | null, dia: (ms: number) => string): Promise<HoraParaOlhar[]> {
    const [c] = await lerCasos(this.db, tenantId, sql`k.id = ${caso.id}::uuid`);
    if (!c) return [];
    const falta = semExplicar(c);
    const daHora = hora ? c.linhas.filter((l) => l.hora === hora) : falta.length ? falta : c.linhas;
    return daHora.map((l) => ({ dia: dia(Date.parse(l.em)), hora: l.hora, oque: linhaDita(l, false).split(', ').slice(1).join(', ') }));
  }

  // ─── Propor ────────────────────────────────────────────────────────────────

  async preparar(u: AuthUser, unidade: string | null, acao: string, pedido: Record<string, unknown>, vista: VistaDoMister): Promise<ProntoPeloMister | SemPronto> {
    const ditado = pedido.naConferencia;
    if (acao === 'caixa_explicar') {
      if (!veOCaixa(u)) return AINDA_NAO_DISPONIVEL;
      const a = await this.caixa.aba(u, unidade);
      const quais = osCasosDitos(a.casos, ditado, a.lojas.length > 1);
      if ('erro' in quais) return quais;
      const casos: CasoNaTela[] = [];
      for (const c of quais.slice(0, CASOS_POR_HORA)) casos.push(await this.caixa.um(u, unidade, c.id));
      return oCaixaDito(casos, ditado, vista.valores, a.lojas.length > 1);
    }
    if (!padraoPorFotoDisponivel()) return AINDA_NAO_DISPONIVEL;
    if (!podeGravar(u)) return SEM_ACESSO;
    const a = await this.fotos.aba(u, unidade);
    if (acao === 'foto_outra_pedir') return aOutraDita(a, ditado);
    const certa = aCertaDita(a, ditado);
    return 'erro' in certa ? certa : { ...certa, ditado: { ...certa.ditado, desde: await mandadaAte(this.db, u.tenantId, (certa.ditado as unknown as CertaDitada).certaId) } };
  }

  // ─── Fazer ─────────────────────────────────────────────────────────────────

  async fazer(u: AuthUser, acao: string, p: { lojaId: string | null; ditado: Record<string, unknown> }, chave: string): Promise<FeitoPeloMister> {
    if (!p.lojaId) return PERDEU;
    if (acao === 'caixa_explicar') return veOCaixa(u) ? this.anotarNoCaixa(u, p.lojaId, p.ditado as unknown as CaixaDitado, uuidDeChave('mister:caixa:', chave)) : PERDEU;
    if (!podeGravar(u)) return PERDEU;
    if (acao === 'foto_outra_pedir') return { feito: true, texto: (await this.fotos.pedirOutra(u, p.lojaId, p.lojaId, (p.ditado as unknown as OutraDitada).fotoId)).feito };
    const d = p.ditado as unknown as CertaDitada;
    if ((await mandadaAte(this.db, u.tenantId, d.certaId)) !== d.desde) return { feito: false, texto: JA_MANDADA };
    // O id sai do que a mensagem viu: dois toques ao mesmo tempo, de duas pessoas, são o mesmo recado.
    const r = await this.certas.mandar(u, p.lojaId, d.certaId, { id: uuidDeChave('mister:foto:', d.certaId, ':', String(d.desde)), lojaId: p.lojaId, quando: d.quando, pontos: d.pontos });
    return { feito: true, texto: r.feito };
  }

  /** O caso que mudou entre a mensagem e o toque volta como está agora, sem gravar nada. */
  private async anotarNoCaixa(u: AuthUser, lojaId: string, d: CaixaDitado, id: string): Promise<FeitoPeloMister> {
    const base = { id, versao: d.versao, ...(d.texto ? { texto: d.texto } : {}) };
    try {
      const caso = d.faz === 'explicar' ? await this.caixa.explicar(u, lojaId, d.casoId, { ...base, linhas: d.linhas, motivo: d.motivo }) : await this.caixa.conversa(u, lojaId, d.casoId, { ...base, resultado: d.resultado });
      return { feito: true, texto: oQueFicou(d, caso) };
    } catch (e) {
      const r: any = e instanceof HttpException ? e.getResponse() : null;
      if (!MUDOU.includes(r?.code)) throw e;
      return { feito: false, texto: mudouNoCaixa(d, r.details?.caso ?? null) };
    }
  }

  /** Os turnos com um caso: em nenhuma consulta do Mister se diz quem estava neles. */
  async turnosSemNome(u: AuthUser): Promise<{ id: string; de: number; ate: number }[]> {
    if (!veOCaixa(u)) return [];
    const lidos = linhas(
      await this.db.execute(sql`
        select s.id::text as id, ${emMs(sql`s.aberta_em`)} as de, ${emMs(sql`coalesce(s.fechada_em, k.turno_fechado_em)`)} as ate
          from caixa_caso k join caixa_sessao s on s.id = k.sessao_id and s.tenant_id = k.tenant_id
         where k.tenant_id = ${u.tenantId}::uuid`),
    );
    return lidos.map((l) => ({ id: String(l.id), de: Number(l.de), ate: Number(l.ate) }));
  }
}
