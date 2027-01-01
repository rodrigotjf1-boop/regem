import { HttpException, Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { perfilPadrao, podeAcessar } from '../../auth/permissoes';
import { caixaConferidoDisponivel } from '../../common/caixa-conferido';
import { uuidDeChave } from '../../common/id-deterministico';
import { padraoPorFotoDisponivel } from '../../common/padrao-por-foto';
import type { AreaPeloMister, FeitoPeloMister, LidoPeloMister, ProntoPeloMister, SemPronto, VistaDoMister } from '../../common/pelo-mister';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { lerCameras } from '../dados-da-loja/cameras-lidas';
import { nomeDaCamera } from '../dados-da-loja/cameras.regras';
import { lerAjustes } from '../dados-da-loja/os-ajustes';
import { PedidoManutencaoService } from '../pedido-manutencao/pedido-manutencao.service';
import {
  CASOS_ABERTOS_NA_CONVERSA, linhaDita, mudouNoCaixa, NAO_SE_DIZ_QUEM, oCaixaDito, oCaixaNaConversa, oQueFaltaParaLigar, oQueFicou, osCasosDe, osCasosDitos, oVideoNaConversa, qualCaixa, type CaixaDitado, type HoraParaOlhar,
} from './caixa-na-conversa';
import { lerCasos } from './caixa.leitura';
import { CaixaService, type CasoNaLista, type CasoNaTela, type OCaixaNaTela } from './caixa.service';
import { ROTA_DAS_CAMERAS, ROTA_DAS_FOTOS, ROTA_DO_CAIXA, rotaDoCaso } from './camera.nomes';
import { CamerasDoFarolService, type AsCamerasNaTela } from './cameras-do-farol.service';
import { aCameraDita, asCamerasNaConversa, CAMERAS_SO_DO_PRESIDENTE, oQueMudou, PEDIDO_ABERTO, type CameraDitada } from './cameras-na-conversa';
import { junta } from './contas-das-fotos';
import { semExplicar } from './contas-do-caixa';
import { FotoCertaService } from './foto-certa.service';
import { asLojasDe, ehPresidente, emMs, linhas, podeGravar, RelogioDaPeca } from './foto.comum';
import { aCertaDita, aOutraDita, asFotosNaConversa, doTexto, JA_MANDADA, PELA_FOTO_NAO_SE_DIZ, type CertaDitada, type OutraDitada } from './fotos-na-conversa';
import { mandadaAte, naHoraDela, type LojaNaFoto } from './fotos.leitura';
import { FotosService } from './fotos.service';
import { AINDA_NAO_DISPONIVEL, lerPergunta, type PerguntaDaConferencia } from './pergunta-da-conferencia';
import { RecortesService } from './recortes.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CONFERÊNCIA PELA FOTO E PELO CAIXA, PELO MISTER (OL4). Lê e faz pelos serviços das telas, com a loja e o perfil de cada uma.
//
//  • O CAIXA É SÓ DO PRESIDENTE. Para qualquer outro, a recusa é a de um assunto que não existe: nem ela conta que a conferência existe (OL-1).
//  • Nenhuma leitura daqui traz quem estava no turno. `turnosSemNome` diz ao Mister de quais turnos ele também não pode dizer, em nenhuma consulta.
//  • AS CÂMERAS são do presidente e, quando ele deixa, do gerente, como na tela. São lidas sem o que é do caixa, para qualquer um.

const SEM_ACESSO: SemPronto = { erro: 'Este perfil não abre as fotos do checklist no Regem.', porque: 'perfil', quemPode: 'o presidente, ou um gerente com Checklist & registros no perfil' };
const MUDOU = ['MUDOU_NO_MEIO', 'CASO_FECHADO', 'LINHA_JA_EXPLICADA', 'NADA_FALTA'];
const PERDEU: FeitoPeloMister = { feito: false, texto: 'o seu perfil não faz mais isso. Nada foi feito.' };
/** Com a hora dita, abre-se mais de um caso para achar qual teve aquela hora. */
const CASOS_POR_HORA = 6;
/** O Farol espera até 12 segundos por loja, e todas são lidas ao mesmo tempo: com mais do que isto, pergunta-se qual. */
const LOJAS_DE_UMA_VEZ = 4;

/** A tela no perfil de quem pergunta, como a porta dela pede. */
const abre = (u: AuthUser, tela: 'checklist' | 'manutencao'): boolean => ehPresidente(u) || (podeGravar(u) && podeAcessar(u.permissoes ?? perfilPadrao('gerente').permissoes, tela));
export const veOCaixa = (u: Pick<AuthUser, 'categoria'>): boolean => caixaConferidoDisponivel() && ehPresidente(u);

@Injectable()
export class CameraPeloMisterService implements AreaPeloMister {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly relogio: RelogioDaPeca,
    private readonly fotos: FotosService,
    private readonly certas: FotoCertaService,
    private readonly caixa: CaixaService,
    private readonly cameras: CamerasDoFarolService,
    private readonly manutencao: PedidoManutencaoService,
    private readonly recortes: RecortesService,
  ) {}

  async consultar(u: AuthUser, unidade: string | null, pedido: Record<string, unknown>, vista: VistaDoMister): Promise<LidoPeloMister | SemPronto> {
    const p = lerPergunta(pedido, { fotos: padraoPorFotoDisponivel(), caixa: veOCaixa(u), cameras: caixaConferidoDisponivel() && podeGravar(u) });
    if ('erro' in p) return p;
    if (p.assunto === 'cameras') {
      const telas = await this.asCameras(u, unidade);
      if ('erro' in telas) return telas;
      const lido = asCamerasNaConversa(telas.lidas, { qual: p.qual, podePedir: abre(u, 'manutencao'), variasLojas: telas.variasLojas });
      return 'erro' in lido ? (lido as unknown as SemPronto) : { dados: lido, rota: ROTA_DAS_CAMERAS };
    }
    if ((p.assunto === 'comida' || p.assunto === 'fotos') && !abre(u, 'checklist')) return SEM_ACESSO;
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

  /** As câmeras das lojas desta pessoa, sem o que é do caixa: a mesma leitura para o presidente e para o gerente. */
  private async asCameras(u: AuthUser, unidade: string | null): Promise<{ lidas: AsCamerasNaTela[]; variasLojas: boolean } | SemPronto> {
    if (!ehPresidente(u) && !(await lerAjustes(this.db, u.tenantId)).gerenteCameras) return CAMERAS_SO_DO_PRESIDENTE;
    const agora = this.relogio.agora();
    const lojas = naHoraDela(await asLojasDe(this.db, u, unidade), agora);
    if (lojas.length > LOJAS_DE_UMA_VEZ) return { erro: `Falta a loja: ${junta(lojas.map((l) => doTexto(l.nome, 40)))}. Pergunte qual.` };
    return { lidas: await Promise.all(lojas.map((l) => this.cameras.montar(u.tenantId, l, false, agora))), variasLojas: lojas.length > 1 };
  }

  /** Os casos por inteiro. Com a hora, só os que tiveram alguma coisa nela. */
  private async abertos(u: AuthUser, unidade: string | null, quais: readonly CasoNaLista[], hora: string | null): Promise<CasoNaTela[]> {
    const saida: CasoNaTela[] = [];
    for (const c of quais.slice(0, hora ? CASOS_POR_HORA : CASOS_ABERTOS_NA_CONVERSA)) saida.push(await this.caixa.um(u, unidade, c.id));
    return hora ? saida.filter((c) => [...c.faltam, ...c.voce, ...c.doCaixa].some((l) => l.hora === hora)) : saida;
  }

  /** A câmera, a hora que aparece no gravador e até quando ele guarda. O link abre o caso na tela: é só lá que a imagem existe. */
  private async oVideo(u: AuthUser, unidade: string | null, a: OCaixaNaTela, p: PerguntaDaConferencia, casos: readonly CasoNaTela[]): Promise<LidoPeloMister | SemPronto> {
    if (casos.length > 1) return qualCaixa(casos, a.lojas.length > 1);
    const [caso] = casos;
    const lojaId = caso?.lojaId ?? (a.lojas.length === 1 ? a.lojas[0].id : null);
    if (!lojaId) return { erro: `Falta a loja: ${junta(a.lojas.map((l) => doTexto(l.nome, 40)))}. Pergunte qual.` };
    const loja = naHoraDela(await asLojasDe(this.db, u, unidade), this.relogio.agora()).find((l) => l.id === lojaId)!;
    const cameras = (await lerCameras(this.db, u.tenantId, [lojaId])).get(lojaId)!;
    const olhar = caso ? [...caso.faltam, ...caso.voce].filter((l) => !p.hora || l.hora === p.hora) : [];
    const semImagem = olhar.every((l) => l.recorte.semImagem);
    return {
      dados: oVideoNaConversa({
        // O recorte é do registro que falta explicar ou que a pessoa explicou: o que o próprio caixa explica não tem.
        recorte: olhar.length ? { falta: caso.imagens.falta.map((f) => f.diz), semImagem } : null,
        horas: caso ? await this.asHorasDoCaso(u.tenantId, caso, p.hora, loja) : p.dia && p.hora ? [{ dia: p.dia, hora: p.hora, oque: '' }] : [],
        cameras: cameras.tem === null ? null : cameras.cameras.filter((c) => c.lugar === 'caixa').map((c) => ({ nome: nomeDaCamera(c) })),
        guardaDias: cameras.guardaDias, hoje: loja.hoje,
      }),
      ...(caso ? { rota: rotaDoCaso(caso.id), ...(olhar.length && !semImagem && !caso.imagens.falta.length ? { rotulo: 'Ver o recorte' } : {}) } : { rota: ROTA_DO_CAIXA }),
    };
  }
  private async asHorasDoCaso(tenantId: string, caso: CasoNaTela, hora: string | null, loja: LojaNaFoto): Promise<HoraParaOlhar[]> {
    const [c] = await lerCasos(this.db, tenantId, sql`k.id = ${caso.id}::uuid`);
    if (!c) return [];
    const falta = semExplicar(c);
    const daHora = hora ? c.linhas.filter((l) => l.hora === hora) : falta.length ? falta : c.linhas;
    const onde = await this.recortes.ondeNoGravador(this.db, tenantId, c, loja);
    return daHora.map((l) => ({ dia: loja.relogio.dia(Date.parse(l.em)), hora: l.hora, oque: linhaDita(l, false).split(', ').slice(1).join(', '), onde: onde.get(l.id) }));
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
    if (acao === 'camera_manutencao') {
      if (!caixaConferidoDisponivel()) return AINDA_NAO_DISPONIVEL;
      const telas = await this.asCameras(u, unidade);
      return 'erro' in telas ? telas : aCameraDita(telas.lidas, ditado, telas.variasLojas);
    }
    if (!padraoPorFotoDisponivel()) return AINDA_NAO_DISPONIVEL;
    if (!abre(u, 'checklist')) return SEM_ACESSO;
    const a = await this.fotos.aba(u, unidade);
    if (acao === 'foto_outra_pedir') return aOutraDita(a, ditado);
    const certa = aCertaDita(a, ditado);
    return 'erro' in certa ? certa : { ...certa, ditado: { ...certa.ditado, desde: await mandadaAte(this.db, u.tenantId, (certa.ditado as unknown as CertaDitada).certaId) } };
  }

  // ─── Fazer ─────────────────────────────────────────────────────────────────

  async fazer(u: AuthUser, acao: string, p: { lojaId: string | null; ditado: Record<string, unknown> }, chave: string): Promise<FeitoPeloMister> {
    if (!p.lojaId) return PERDEU;
    if (acao === 'caixa_explicar') return veOCaixa(u) ? this.anotarNoCaixa(u, p.lojaId, p.ditado as unknown as CaixaDitado, uuidDeChave('mister:caixa:', chave)) : PERDEU;
    if (acao === 'camera_manutencao') return this.pedirManutencao(u, p.lojaId, p.ditado as unknown as CameraDitada);
    if (!abre(u, 'checklist')) return PERDEU;
    if (acao === 'foto_outra_pedir') return { feito: true, texto: (await this.fotos.pedirOutra(u, p.lojaId, p.lojaId, (p.ditado as unknown as OutraDitada).fotoId)).feito };
    const d = p.ditado as unknown as CertaDitada;
    if ((await mandadaAte(this.db, u.tenantId, d.certaId)) !== d.desde) return { feito: false, texto: JA_MANDADA };
    // O id sai do que a mensagem viu: dois toques ao mesmo tempo, de duas pessoas, são o mesmo recado.
    const r = await this.certas.mandar(u, p.lojaId, d.certaId, { id: uuidDeChave('mister:foto:', d.certaId, ':', String(d.desde)), lojaId: p.lojaId, quando: d.quando, pontos: d.pontos });
    return { feito: true, texto: r.feito };
  }

  /** O id do pedido é o da parada: o aviso, a conversa e a tela abrem o mesmo. A câmera que mudou depois da mensagem é dita, e nada se pede. */
  private async pedirManutencao(u: AuthUser, lojaId: string, d: CameraDitada): Promise<FeitoPeloMister> {
    if (!caixaConferidoDisponivel() || !abre(u, 'manutencao')) return PERDEU;
    const telas = await this.asCameras(u, lojaId);
    const tela = 'erro' in telas ? null : telas.lidas.find((t) => t.loja.id === lojaId);
    if (!tela) return PERDEU;
    const mudou = oQueMudou(tela, d);
    if (mudou) return mudou;
    const { titulo, descricao, equipamentoRef, prioridade } = tela.cameras.find((c) => c.id === d.cameraId)!.manutencao!;
    await this.manutencao.criar(u.tenantId, u.colaboradorId ?? null, { id: d.pedidoId, titulo, descricao, equipamentoRef, prioridade }, lojaId);
    return { feito: true, texto: PEDIDO_ABERTO };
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
