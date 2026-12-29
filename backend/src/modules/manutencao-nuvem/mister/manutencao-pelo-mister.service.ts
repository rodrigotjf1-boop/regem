import { HttpException, Inject, Injectable, Logger, type Type } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { AuthUser } from '../../../auth/auth-user';
import { uuidDeChave } from '../../../common/id-deterministico';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { semOsDados } from '../../compras-prontas/compras-prontas.comum';
import { deFora } from '../../governo/governo.textos';
import { AparelhoNovoDto, FeitoDto, ParadaDto, ServicoMudadoDto } from '../../manutencao/dto/manutencao.dto';
import { ManutencaoAgendaService } from '../../manutencao/manutencao-agenda.service';
import { ManutencaoAparelhosService } from '../../manutencao/manutencao-aparelhos.service';
import { ManutencaoEtiquetaService } from '../../manutencao/manutencao-etiqueta.service';
import { ManutencaoLeituraService } from '../../manutencao/manutencao-leitura.service';
import { conflito, proibido } from '../../manutencao/manutencao.comum';
import { MidiaService, type UploadedFileLike } from '../../midia/midia.service';
import { PedidoManutencaoService } from '../../pedido-manutencao/pedido-manutencao.service';
import { ConsertosService } from '../consertos/consertos.service';
import { CasoNovoDto, lerPelaPorta, PassoDto, QuedaRespondidaDto } from '../dto/manutencao-nuvem.dto';
import { SE_NINGUEM_VIER } from '../luz/caso.tela';
import { lerQuedas } from '../luz/casos.leitura';
import { CasosService } from '../luz/casos.service';
import { limiteDe } from '../luz/prazos-da-distribuidora';
import { QUEM_MANDA_E_UMA_PESSOA } from '../luz/textos-prontos';
import { type LojaNaNuvem, lojasNaNuvem } from '../manutencao-nuvem.comum';
import { OrcamentosService } from '../orcamentos/orcamentos.service';
import { PedeService } from '../pede/pede.service';
import { type AcaoDaManutencao, type AsFalas, type Ditado, type FotoDita, TEXTOS_DO_DITADO_DA_MANUTENCAO } from './ditado-da-manutencao';
import {
  agendaNaConversa,
  aparelhoNaConversa,
  aparelhosNaConversa,
  asManutencoes,
  casoNaConversa,
  doNomeNaConversa,
  type Erro,
  luzNaConversa,
  naoAcheiNaConversa,
  type Nomeado,
  oCasoAberto,
  oCasoPeloNome,
  ONDE_FICA,
  osAparelhos,
  osCasosAbertos,
  osDesteNome,
  type PerguntaDaManutencao,
  resumoNaConversa,
  servicoNaConversa,
  type TextoInteiro,
  textoProntoNaConversa,
  umSo,
} from './na-conversa';
import {
  abrirCaso,
  abrirConserto,
  type AFoto,
  anotarFeito,
  anotarPasso,
  asFotos,
  cadastrarAparelho,
  type DaEtiqueta,
  type FotoDaConversa,
  fotosGuardadas,
  type Gravar,
  guardarFotos,
  mudarPrazo,
  responderQueda,
  type ToqueNoAviso,
  type VouFazer,
} from './vou-fazer';

export interface LinkDaTela {
  rotulo: string;
  rota: string;
}
/** `ok` falso: `dados.erro` diz por quê. */
export interface RespostaDaManutencao {
  ok: boolean;
  dados: Record<string, unknown>;
  links: LinkDaTela[];
  textos?: TextoInteiro[];
}
type Parcial = Pick<RespostaDaManutencao, 'dados' | 'links'>;

/** As fotos que a pessoa mandou na conversa. Quem fala com o WhatsApp é o Mister: aqui só se pede. */
export interface FotosDaConversa {
  mandadas(): Promise<readonly FotoDaConversa[]>;
  /** A foto de novo. Nulo: o WhatsApp não a devolve mais, ou não é a mesma. */
  deNovo(f: AFoto): Promise<UploadedFileLike | null>;
}
export const SEM_FOTOS: FotosDaConversa = { mandadas: async () => [], deNovo: async () => null };

export interface ParaPreparar {
  /** Nulo: já foi conferido quando a pessoa pediu. */
  falas: AsFalas | null;
  /** A sessão espera o PIN: nenhum valor em reais aparece. */
  semValores: boolean;
  fotos: FotosDaConversa;
}
/** O que a pessoa lê depois do toque. */
export interface Feito {
  texto: string;
  links: LinkDaTela[];
  /** As fotos que entraram no caso: elas não esperam mais. */
  guardadas?: readonly string[];
}
type Gravado = { texto: string; link: LinkDaTela | null; guardadas?: readonly string[] };

type Parte = 'agenda' | 'aparelhos' | 'luz';
const NOME_DA_PARTE: Record<Parte, string> = { agenda: 'Agenda da manutenção', aparelhos: 'Aparelhos', luz: 'Queimou com a luz' };
export const naTela = (parte: Parte, id?: string, rotulo = NOME_DA_PARTE[parte]): LinkDaTela => ({ rotulo, rota: `/manutencao?parte=${parte}${id ? `&abrir=${id}` : ''}` });

/** A frase da recusa como a tela a diz. */
export function aFraseDaRecusa(e: HttpException): string {
  const r = e.getResponse() as string | { message?: unknown };
  const m = typeof r === 'string' ? r : r?.message;
  return deFora(typeof m === 'string' ? m : e.message, 260);
}
const nao = (erro: string, links: LinkDaTela[] = []): RespostaDaManutencao => ({ ok: false, dados: { erro }, links });
const codigoDaRecusa = (e: HttpException): unknown => (e.getResponse() as { code?: unknown } | null)?.code;

/** Qual delas, pelo nome dito. Sem ele, ou sem achar, a recusa diz o que perguntar. */
export function esta(lista: readonly Nomeado[], qual: string): Nomeado | Erro {
  if (!qual) return { erro: TEXTOS_DO_DITADO_DA_MANUTENCAO.qual };
  return umSo(lista, qual) ?? { erro: naoAcheiNaConversa(qual, lista.map((x) => x.dito)) };
}

/**
 * A MANUTENÇÃO NA CONVERSA COM O MISTER (M4). É a única porta dele para esta área: lê e grava pelos serviços das telas, com a pessoa que está falando,
 * a loja dela e as mesmas recusas. Não contrata, não paga, não escolhe empresa, não abre protocolo e não diz como o aparelho está agora.
 */
@Injectable()
export class ManutencaoPeloMisterService {
  private readonly log = new Logger(ManutencaoPeloMisterService.name);

  constructor(
    private readonly pede: PedeService,
    private readonly consertos: ConsertosService,
    private readonly orcamentos: OrcamentosService,
    private readonly casos: CasosService,
    private readonly moduleRef: ModuleRef,
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
  ) {}

  /** A agenda e os aparelhos são da M1, que sobe também na loja e não sabe desta parte: os serviços dela se acham na hora. */
  private daM1<T>(peca: Type<T>): T {
    return this.moduleRef.get(peca, { strict: false });
  }

  // ───────────────────────────────────────────── a pergunta ────────────────────────────────

  async consultar(u: AuthUser, unidade: string | null, q: PerguntaDaManutencao, agora = Date.now()): Promise<RespostaDaManutencao> {
    try {
      if (q.texto) return await this.textoPronto(u, unidade, q.qual, q.texto, agora);
      return q.qual ? await this.peloNome(u, unidade, q, agora) : await this.daParte(u, unidade, q, agora);
    } catch (e) {
      if (e instanceof HttpException) return nao(aFraseDaRecusa(e));
      throw e;
    }
  }

  private async daParte(u: AuthUser, unidade: string | null, q: PerguntaDaManutencao, agora: number): Promise<RespostaDaManutencao> {
    const m1 = this.daM1(ManutencaoLeituraService);
    switch (q.assunto) {
      case 'agenda':
        return { ok: true, dados: agendaNaConversa(await m1.agenda(u, unidade, agora), await this.pede.lista(u, unidade, agora)), links: [naTela('agenda')] };
      case 'aparelhos':
        return { ok: true, dados: aparelhosNaConversa(await m1.aparelhos(u, unidade, agora), await this.consertos.lista(u, unidade, agora)), links: [naTela('aparelhos')] };
      case 'luz': {
        const luz = await this.casos.lista(u, unidade, agora);
        const [so, outro] = luz.casos;
        // Com um caso só, a pergunta é sobre ele: vai inteiro, com cada data.
        if (so && !outro) return { ok: true, dados: luzNaConversa(luz, [casoNaConversa(await this.casos.ver(u, unidade, so.id, agora))]), links: [naTela('luz', so.id)] };
        return { ok: true, dados: luzNaConversa(luz, []), links: [naTela('luz')] };
      }
      default: {
        const agenda = await m1.agenda(u, unidade, agora);
        const aparelhos = await m1.aparelhos(u, unidade, agora);
        const { semValores } = await this.consertos.lista(u, unidade, agora);
        const dados = resumoNaConversa({ agenda, aparelhos, luz: await this.casos.lista(u, unidade, agora), pede: await this.pede.lista(u, unidade, agora), semValores });
        return { ok: true, dados, links: [naTela('agenda')] };
      }
    }
  }

  private async peloNome(u: AuthUser, unidade: string | null, q: PerguntaDaManutencao, agora: number): Promise<RespostaDaManutencao> {
    if (q.assunto === 'luz') {
      const caso = oCasoPeloNome(await this.casos.lista(u, unidade, agora), q.qual);
      if (caso) return 'erro' in caso ? nao(caso.erro) : { ok: true, ...(await this.caso(u, unidade, caso.id, agora)) };
    }
    const m1 = this.daM1(ManutencaoLeituraService);
    const estes = osDesteNome(q, asManutencoes(await m1.agenda(u, unidade, agora)), osAparelhos(await m1.aparelhos(u, unidade, agora)));
    if ('erro' in estes) return nao(estes.erro);
    const servico = estes.servico && (await this.servico(u, unidade, estes.servico.id, agora));
    const aparelho = estes.aparelho && (await this.aparelho(u, unidade, estes.aparelho.id, agora));
    return {
      ok: true,
      dados: doNomeNaConversa({ aparelho: aparelho?.dados ?? null, servico: servico?.dados ?? null, semCaso: q.assunto === 'luz' }),
      links: [...(servico?.links ?? []), ...(aparelho?.links ?? [])],
    };
  }

  private async servico(u: AuthUser, unidade: string | null, id: string, agora: number): Promise<Parcial> {
    const t = await this.daM1(ManutencaoLeituraService).servico(u, unidade, id, agora);
    const { orcamento } = await this.orcamentos.doServico(u, unidade, id, agora);
    const laudo = t.papel?.abrir ? [{ rotulo: 'O laudo, em Vencimentos', rota: t.papel.abrir }] : [];
    return { dados: servicoNaConversa(t, orcamento), links: [naTela('agenda', id, 'A manutenção'), ...laudo] };
  }

  private async aparelho(u: AuthUser, unidade: string | null, id: string, agora: number): Promise<Parcial> {
    const ficha = await this.daM1(ManutencaoLeituraService).aparelho(u, unidade, id, agora);
    const consertos = await this.consertos.ficha(u, unidade, id, agora);
    const orcamento = consertos.orcamentoId ? await this.orcamentos.ver(u, unidade, consertos.orcamentoId, agora) : null;
    const caso = consertos.casoId ? await this.caso(u, unidade, consertos.casoId, agora) : null;
    return { dados: aparelhoNaConversa({ ficha, consertos, orcamento, caso: caso?.dados ?? null }), links: [naTela('aparelhos', id, 'A ficha do aparelho'), ...(caso?.links ?? [])] };
  }

  private async caso(u: AuthUser, unidade: string | null, id: string, agora: number): Promise<Parcial> {
    return { dados: casoNaConversa(await this.casos.ver(u, unidade, id, agora)), links: [naTela('luz', id, 'O caso da luz')] };
  }

  private async textoPronto(u: AuthUser, unidade: string | null, qual: string, texto: NonNullable<PerguntaDaManutencao['texto']>, agora: number): Promise<RespostaDaManutencao> {
    const caso = oCasoAberto(await this.casos.lista(u, unidade, agora), qual);
    if ('erro' in caso) return nao(caso.erro);
    const links = [naTela('luz', caso.id, 'O caso da luz')];
    const pronto = textoProntoNaConversa(await this.casos.ver(u, unidade, caso.id, agora), texto);
    return 'erro' in pronto ? nao(pronto.erro, links) : { ok: true, dados: pronto.dados, links, textos: [pronto.texto] };
  }

  /** Os casos de queda de luz que correm nas lojas desta pessoa: é o que a foto que ela manda pode completar. */
  async casosEmAndamento(u: AuthUser, unidade: string | null, agora = Date.now()): Promise<string[]> {
    return osCasosAbertos(await this.casos.lista(u, unidade, agora));
  }

  // ───────────────────────────────────────────── antes do toque ────────────────────────────

  /** O que vai ser gravado, com as palavras da mensagem. Nada é gravado aqui, e a recusa do serviço aparece antes da pergunta. */
  async preparar(u: AuthUser, unidade: string | null, acao: AcaoDaManutencao, d: Ditado, x: ParaPreparar, agora = Date.now()): Promise<VouFazer | Erro> {
    try {
      switch (acao) {
        case 'manutencao_feita':
        case 'mudar_prazo_da_manutencao': {
          const m1 = this.daM1(ManutencaoLeituraService);
          const s = esta(asManutencoes(await m1.agenda(u, unidade, agora)), d.qual);
          if ('erro' in s) return s;
          const tela = await m1.servico(u, unidade, s.id, agora);
          return acao === 'manutencao_feita' ? anotarFeito(s, tela, d, x.falas, u.nome ?? null) : mudarPrazo(s, tela, x);
        }
        case 'abrir_conserto': {
          const a = await this.oAparelho(u, unidade, d.qual, agora);
          if ('erro' in a) return a;
          const consertos = await this.consertos.ficha(u, unidade, a.id, agora);
          const caso = consertos.casoId ? await this.casos.ver(u, unidade, consertos.casoId, agora) : null;
          return abrirConserto(a, { ficha: await this.daM1(ManutencaoLeituraService).aparelho(u, unidade, a.id, agora), consertos, caso }, d, x.falas);
        }
        case 'queda_de_luz': {
          if (!d.aLuz) return { erro: TEXTOS_DO_DITADO_DA_MANUTENCAO.aLuz };
          if (d.aLuz !== 'um_parou') return responderQueda(await this.casos.lista(u, unidade, agora), d.aLuz);
          const a = await this.oAparelho(u, unidade, d.qual, agora);
          return 'erro' in a ? a : abrirCaso(a, await this.casos.novo(u, unidade, a.id, agora), d, x.falas);
        }
        case 'anotar_no_caso_da_luz': {
          const c = oCasoAberto(await this.casos.lista(u, unidade, agora), d.qual);
          if ('erro' in c) return c;
          return anotarPasso(c, await this.casos.achar(this.db, u, await lojasNaNuvem(this.db, u, unidade, agora), c.id), d, x.falas);
        }
        case 'guardar_fotos_do_caso': {
          const c = oCasoAberto(await this.casos.lista(u, unidade, agora), d.qual);
          if ('erro' in c) return c;
          return guardarFotos(c, await this.casos.achar(this.db, u, await lojasNaNuvem(this.db, u, unidade, agora), c.id), d, await x.fotos.mandadas());
        }
        case 'cadastrar_aparelho': {
          const [loja, outra] = await lojasNaNuvem(this.db, u, unidade, agora);
          if (!loja || outra) return { erro: TEXTOS_DO_DITADO_DA_MANUTENCAO.loja };
          const tela = await this.daM1(ManutencaoLeituraService).aparelhos(u, unidade, agora);
          const cadastro = (de: Ditado, etiqueta: DaEtiqueta | null) => cadastrarAparelho(tela, { loja, hoje: loja.hoje, etiqueta }, de, x.falas);
          if (!d.fotos.length) return cadastro(d, null);
          // A leitura da foto gasta: primeiro se confere o resto.
          const semAFoto = cadastro({ ...d, marcaModelo: '', serie: '' }, null);
          if ('erro' in semAFoto) return semAFoto;
          const etiqueta = await this.lerAEtiqueta(u, loja.id, d.fotos, x.fotos);
          return 'erro' in etiqueta ? etiqueta : cadastro(d, etiqueta);
        }
      }
    } catch (e) {
      if (e instanceof HttpException) return { erro: aFraseDaRecusa(e) };
      throw e;
    }
  }

  /** A mesma leitura que a ficha usa. Aqui só se lê: a foto entra na ficha no toque. */
  private async lerAEtiqueta(u: AuthUser, lojaId: string, ditas: Ditado['fotos'], fotos: FotosDaConversa): Promise<DaEtiqueta | Erro> {
    const achadas = asFotos(ditas, await fotos.mandadas());
    if ('erro' in achadas) return achadas;
    const { midiaId, sha256 } = (achadas.find((f) => f.como === 'etiqueta') ?? achadas[0]).foto;
    const arquivo = await fotos.deNovo({ midiaId, sha256 });
    if (!arquivo) return { erro: TEXTOS_DO_DITADO_DA_MANUTENCAO.fotoNaoVeio };
    const { marcaModelo, serie, btu } = await this.daM1(ManutencaoEtiquetaService).paraALoja({ tenantId: u.tenantId, unidadeId: lojaId }, arquivo);
    return { foto: { midiaId, sha256 }, marcaModelo, serie, btu };
  }

  private async oAparelho(u: AuthUser, unidade: string | null, qual: string, agora: number): Promise<Nomeado | Erro> {
    return esta(osAparelhos(await this.daM1(ManutencaoLeituraService).aparelhos(u, unidade, agora)), qual);
  }

  // ───────────────────────────────────────────── o toque ──────────────────────────────────

  /**
   * O que a mensagem mostrou, pelo serviço da tela, com o corpo conferido de novo pela porta dela. A recusa do serviço sobe como veio, com o motivo.
   * `chave` é uma por toque: a repetição cai na mesma linha.
   */
  async executar(u: AuthUser, lojaId: string, p: Pick<VouFazer, 'grava' | 'depois'>, chave: string, agora = Date.now(), fotos: Pick<FotosDaConversa, 'deNovo'> = SEM_FOTOS): Promise<Feito> {
    await this.suaLoja(u, lojaId, agora);
    const { texto, link, guardadas } = await this.gravar(u, lojaId, p.grava, chave, agora, fotos);
    return { texto: [texto, ...p.depois].join('\n'), links: link ? [link] : [], ...(guardadas ? { guardadas } : {}) };
  }

  /**
   * O toque no botão de um aviso. A versão é a de agora: a pessoa responde sobre um dia, e não sobre o que uma tela mostrava. Se a resposta não couber
   * mais, quem diz é o serviço da tela. `lojaId` é a do aviso, e quem chama já conferiu que ela é desta pessoa.
   */
  async peloAviso(u: AuthUser, lojaId: string, t: ToqueNoAviso, chave: string, agora = Date.now()): Promise<Feito> {
    const loja = await this.suaLoja(u, lojaId, agora);
    if (t.que === 'queda') {
      const [q] = await lerQuedas(this.db, u.tenantId, [loja.id], { ids: [t.id] });
      return this.executar(u, loja.id, { grava: { que: 'queda', quedaId: t.id, corpo: { versao: q?.versao ?? 1, resposta: t.resposta } }, depois: [] }, chave, agora);
    }
    const { caso, estado } = await this.casos.achar(this.db, u, [loja], t.id);
    // O dia ainda não acabou: eles podem vir.
    const aindaPodem = t.veio === 'ninguem' && t.dia === loja.hoje && !estado.conta.vistoria && limiteDe(estado.prazos.vistoria) === loja.hoje;
    const corpo = { versao: caso.versao, dia: t.dia, ...(t.veio === 'ninguem' ? { tipo: 'ninguem_veio' as const } : { tipo: 'vistoria' as const, como: t.veio }) };
    return this.executar(u, loja.id, { grava: { que: 'passo', casoId: caso.id, corpo }, depois: aindaPodem ? [SE_NINGUEM_VIER] : [] }, chave, agora);
  }

  private async suaLoja(u: AuthUser, lojaId: string, agora: number): Promise<LojaNaNuvem> {
    const [loja] = await lojasNaNuvem(this.db, u, lojaId, agora);
    if (!loja) throw proibido('Esta loja não está entre as suas.', 'SEM_ACESSO');
    return loja;
  }

  private async gravar(u: AuthUser, lojaId: string, g: Gravar, chave: string, agora: number, fotos: Pick<FotosDaConversa, 'deNovo'>): Promise<Gravado> {
    switch (g.que) {
      case 'feito': {
        const { texto } = await this.daM1(ManutencaoAgendaService).feito(u, lojaId, g.servicoId, lerPelaPorta(FeitoDto, { ...g.corpo, id: chave }), agora);
        return { texto, link: naTela('agenda', g.servicoId, 'A manutenção') };
      }
      case 'prazo': {
        const { texto } = await this.daM1(ManutencaoAgendaService).mudar(u, lojaId, g.servicoId, lerPelaPorta(ServicoMudadoDto, g.corpo), agora);
        return { texto, link: naTela('agenda', g.servicoId, 'A manutenção') };
      }
      case 'conserto':
        return { texto: await this.pedirConserto(u, lojaId, g, chave, agora), link: { rotulo: 'Os pedidos de manutenção', rota: '/manutencao' } };
      case 'caso': {
        const { texto } = await this.casos.abrir(u, lojaId, lerPelaPorta(CasoNovoDto, { ...g.corpo, id: chave }), agora);
        // O caso já está aberto: a anotação de parado que falhar não o desfaz, e a pessoa fica sabendo, como na tela.
        const naFicha = g.parada && (await this.depoisDe('Não consegui anotar na ficha que ele está parado: anote por lá.', () => this.anotarParada(u, lojaId, g.corpo.aparelhoId, g.parada!, chave, agora)));
        return { texto: [texto, ...(naFicha ? [naFicha] : []), QUEM_MANDA_E_UMA_PESSOA].join('\n'), link: naTela('luz', chave, 'O caso da luz') };
      }
      case 'queda':
        return { texto: (await this.casos.responder(u, lojaId, g.quedaId, lerPelaPorta(QuedaRespondidaDto, g.corpo), agora)).texto, link: null };
      case 'passo': {
        const { texto } = await this.casos.passo(u, lojaId, g.casoId, lerPelaPorta(PassoDto, { ...g.corpo, id: chave }), agora);
        return { texto, link: naTela('luz', g.casoId, 'O caso da luz') };
      }
      case 'fotos':
        return { ...(await this.porAsFotosNoCaso(u, lojaId, g, chave, agora, fotos)), link: naTela('luz', g.casoId, 'O caso da luz') };
      case 'aparelho': {
        // Sem a foto, o aparelho entra do mesmo jeito: o que se leu dela está no cadastro.
        let etiquetaRef: string | null = null;
        const semAFoto = g.etiqueta && (await this.depoisDe('A foto da etiqueta não ficou na ficha: ponha por lá.', async () => (etiquetaRef = await this.guardarAFoto(u, g.etiqueta!, fotos))));
        const { texto } = await this.daM1(ManutencaoAparelhosService).incluir(u, lojaId, lerPelaPorta(AparelhoNovoDto, { ...g.corpo, ...(etiquetaRef ? { etiquetaRef } : {}), id: chave }), agora);
        return { texto: [texto, ...(semAFoto ? [semAFoto] : [])].join('\n'), link: naTela('aparelhos', chave, 'A ficha do aparelho') };
      }
    }
  }

  /** Cada foto é um passo do caso. A que falhar não segura as outras, e a pessoa sabe qual mandar de novo; se nenhuma entrou, a recusa sobe com o motivo. */
  private async porAsFotosNoCaso(u: AuthUser, lojaId: string, g: Extract<Gravar, { que: 'fotos' }>, chave: string, agora: number, fotos: Pick<FotosDaConversa, 'deNovo'>): Promise<Pick<Gravado, 'texto' | 'guardadas'>> {
    const lojas = await lojasNaNuvem(this.db, u, lojaId, agora);
    const oCaso = async () => (await this.casos.achar(this.db, u, lojas, g.casoId)).caso;
    const jaEntraram = new Set((await oCaso()).passos.map((p) => p.id));
    const guardadas: string[] = [];
    const faltaram: FotoDita['como'][] = [];
    let recusa: unknown = null;
    for (const f of g.fotos) {
      try {
        const id = uuidDeChave(chave, ':foto:', f.midiaId);
        if (!jaEntraram.has(id)) {
          const fotoRef = await this.guardarAFoto(u, f, fotos);
          // Cada passo muda a versão do caso, e uma foto cabe nele a qualquer hora.
          const { versao } = await oCaso();
          await this.casos.passo(u, lojaId, g.casoId, lerPelaPorta(PassoDto, { id, versao, tipo: 'foto', dia: f.dia, como: f.como, fotoRef }), agora);
        }
        guardadas.push(f.midiaId);
      } catch (e) {
        if (!(e instanceof HttpException)) this.log.error(`uma foto da conversa não entrou no caso: ${semOsDados(e)}`);
        recusa ??= e;
        faltaram.push(f.como);
      }
    }
    if (!guardadas.length) throw recusa;
    return { texto: fotosGuardadas(guardadas.length, faltaram), guardadas };
  }

  /** A foto da conversa passa a ser da loja: vai para onde as fotos das telas ficam. */
  private async guardarAFoto(u: AuthUser, f: AFoto, fotos: Pick<FotosDaConversa, 'deNovo'>): Promise<string> {
    const arquivo = await fotos.deNovo(f);
    if (!arquivo) throw conflito('Não consegui pegar a foto de novo no WhatsApp: mande outra vez.', 'FOTO_NAO_VEIO');
    return (await this.daM1(MidiaService).upload(u.tenantId, arquivo)).url;
  }

  /** Antes da vistoria, a anotação no caso vem primeiro, como na tela: se o caso mudou no meio, nada foi feito. */
  private async pedirConserto(u: AuthUser, lojaId: string, { pedido, antes }: Extract<Gravar, { que: 'conserto' }>, chave: string, agora: number): Promise<string> {
    if (antes) {
      const { loja } = await this.casos.achar(this.db, u, await lojasNaNuvem(this.db, u, lojaId, agora), antes.casoId);
      await this.casos.passo(u, lojaId, antes.casoId, lerPelaPorta(PassoDto, { id: uuidDeChave(chave, ':antes'), versao: antes.versao, tipo: 'conserto_antes', dia: loja.hoje }), agora);
    }
    const abrir = () => this.daM1(PedidoManutencaoService).criar(u.tenantId, u.colaboradorId ?? null, { ...pedido, id: chave }, lojaId);
    const falta = antes ? await this.depoisDe(`Ficou anotado no caso que o conserto é antes da vistoria, mas o pedido não foi aberto: abra em ${ONDE_FICA}.`, abrir) : void (await abrir());
    return falta ?? `Pedido aberto. Acompanhe em ${ONDE_FICA}, em Pedidos.`;
  }

  private async anotarParada(u: AuthUser, lojaId: string, aparelhoId: string, p: { versao: string; dia: string }, chave: string, agora: number): Promise<void> {
    try {
      await this.daM1(ManutencaoAparelhosService).parada(u, lojaId, aparelhoId, lerPelaPorta(ParadaDto, { id: uuidDeChave(chave, ':parou'), versao: p.versao, tipo: 'parou', dia: p.dia }), agora);
    } catch (e) {
      if (!(e instanceof HttpException && codigoDaRecusa(e) === 'JA_ESTA_PARADO')) throw e;
    }
  }

  /** O segundo passo do mesmo toque: o primeiro já valeu, e o que faltou é dito. Nulo = feito. */
  private async depoisDe(oQueFaltou: string, fazer: () => Promise<unknown>): Promise<string | null> {
    try {
      await fazer();
      return null;
    } catch (e) {
      if (!(e instanceof HttpException)) this.log.error(`o segundo passo de um toque da manutenção falhou: ${semOsDados(e)}`);
      return oQueFaltou;
    }
  }
}
