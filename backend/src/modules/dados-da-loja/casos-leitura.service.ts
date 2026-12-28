import { Inject, Injectable } from '@nestjs/common';
import { SQL, sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFusoDaLoja } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { lerAdvogado } from '../governo/governo.comum';
import { abrirArquivo } from './arquivo-guardado';
import { AparelhoDaLoja, abreOsAparelhos, mudouNoMeio, osAparelhos } from './caso-alcance';
import type { FatosDaTela } from './caso-fatos';
import {
  AnexoDoCaso, Aparelho, CasoComConta, CasoInteiro, Como, EnvioDoCaso, casoInteiro, casosInteiros, lerAnexos, lerCasos, naHoraDaLoja, naOrdemDoPrazo, oUltimo, regemSaiuEm,
} from './caso-lido';
import {
  AcaoDoCaso, DICA_DAS_PERGUNTAS, NoMeioTempo, OQueTinha, PassoNaTela, PerguntaNaTela, PrazoNaTela, aDecisao, acoesDoCaso, asPerguntas, cabecaDoCaso, dicaDosPrazos, faixaDaGerencia, faixaDoCaso,
  faltamPassos, fraseDoEventoDoCaso, oQueEstavaNele, ondeOCasoEsta, osPassos, osPrazos, quantosFaltam, tituloDoCaso, tituloDoQueTinha,
} from './caso.frases';
import { oRegistro } from './caso-registro';
import { Rascunho, aoAdvogado, oQueVaiADms, osRascunhos } from './caso-textos';
import { gerarFolha } from './copia-pdf';
import { TEXTOS, UUID, ehPresidente, exigirDaLoja, exigirPresidente, linhas, lojaDaEscrita, naoAchei, recorteDe } from './dados.comum';
import { Faixa, LinhaDeDados, Tom, diaComSemana, naLoja, quandoFoi } from './dados.frases';
import { aEquipeQuePodeVer } from './cameras-lidas';
import { DIAS_NA_GERENCIA } from './dados.regras';
import { deQuemFala } from './de-quem-fala';
import { EXTENSAO, Papel } from './papeis.service';
import { QuemRecebeService } from './quem-recebe.service';
import { quemOlha } from './vez-do-caso.service';
import { GrupoDeDado, OQueHouve, SituacaoDoCaso } from './vazamento.regras';

/** Agora, no relógio de uma loja: é o que o diálogo já traz escrito, e o último instante que ele aceita. */
export interface AgoraNaLoja { hoje: string; hora: string }
export interface CasoNaLista {
  id: string;
  numero: number;
  titulo: string;
  loja: string | null;
  /** O dia em que a loja soube: "terça, 18/05". */
  quando: string;
  /** Para o presidente, o que pede ou onde está; para a gerência, só os passos que faltam. */
  pede: string;
  tom: Tom;
}
export interface ListaDeCasos {
  papel: 'presidente' | 'gerente';
  lojas: (AgoraNaLoja & { id: string; nome: string })[];
  casos: CasoNaLista[];
}
export interface OpcoesDoCaso extends AgoraNaLoja {
  lojaId: string;
  /** `voce`: quem está com a tela aberta, para ele se achar na lista. */
  equipe: { id: string; nome: string; detalhe: string; voce: boolean }[];
  /** Vazio também para quem não abre "Servidor local": a lista de aparelhos é de lá. */
  aparelhos: AparelhoDaLoja[];
  /** O Mister avisa o presidente quando este caso for aberto? Nulo: quem abre é o presidente. */
  avisa: boolean | null;
}

interface DoCasoNaTela {
  id: string;
  numero: number;
  versao: number;
  titulo: string;
  cabeca: string;
  faixa: Faixa;
  passos: PassoNaTela[];
  /** Tinha foto de cliente nele? Nulo: ninguém disse. Só existe quando um aparelho sumiu. */
  fotos: { tem: boolean | null } | null;
  /** `voce`: tirar o Regem de todos os aparelhos tira deste também. */
  quemUsava: { nome: string; voce: boolean } | null;
  aparelho: { nome: string; tipo: string } | null;
  /** O boletim guardado (e, para o presidente, também a prova do aviso e o comprovante). */
  anexos: { id: string; tipo: AnexoDoCaso['tipo']; quando: string }[];
  /** `desde`: o primeiro dia que "Já fiz" aceita. */
  dias: AgoraNaLoja & { desde: string };
}
export interface CasoDaGerencia extends DoCasoNaTela { papel: 'gerente' }
export interface CasoDoPresidente extends DoCasoNaTela {
  papel: 'presidente';
  situacao: SituacaoDoCaso;
  prazos: PrazoNaTela[];
  dica: string | null;
  tinha: { titulo: string; itens: OQueTinha[] };
  perguntas: PerguntaNaTela[];
  dicaDasPerguntas: string;
  /** Vazio enquanto falta decidir. */
  decisao: LinhaDeDados[];
  acoes: AcaoDoCaso[];
  rascunhos: Rascunho[];
  /** Quem ajuda a decidir, dos Ajustes: o nome e por onde dá para falar com ele. */
  advogado: { nome: string | null; email: boolean; whatsapp: boolean } | null;
  /** O texto que o presidente confere antes de mandar. */
  aoAdvogado: string;
  aDms: LinhaDeDados[];
  envios: { id: string; para: EnvioDoCaso['para']; porOnde: EnvioDoCaso['porOnde']; situacao: EnvioDoCaso['situacao']; quando: string }[];
  aconteceu: { quando: string; texto: string }[];
  /** O primeiro dia que cada diálogo aceita: o aviso vem depois de a loja saber; o resto, depois do aviso. */
  marcos: { soube: string; pessoas: string | null; anpd: string | null };
  /** Os fatos como estão, para "Corrigir". */
  fatos: Required<Omit<FatosDaTela, 'dados'>> & { dados: GrupoDeDado[]; oQue: OQueHouve; aparelho: Aparelho | null; como: Como | null; lojaId: string | null };
}

/**
 * O QUE A TELA LÊ DE UM CASO (CD3). Duas respostas, montadas à parte: a do presidente (e do C&O) e a da gerência, que só leva os passos. O prazo, o que
 * estava no aparelho, as perguntas, a decisão e os rascunhos não vão a ela em campo nenhum (CD-13): o servidor não manda, a tela não esconde.
 */
@Injectable()
export class CasosLeituraService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly recebe: QuemRecebeService,
  ) {}

  async listar(u: AuthUser, unidade: string | null, agora = new Date()): Promise<ListaDeCasos> {
    const { lojas, onde } = await recorteDe(this.db, u, unidade);
    const xs = await this.osQueVe(u, onde, agora);
    const daLoja = lojas.map((l) => ({ id: l.id, nome: l.nome, ...this.agoraNaLoja(agora, l.fuso) }));
    const comum = ({ c }: CasoInteiro) => ({ id: c.id, numero: c.numero, titulo: tituloDoCaso(c), loja: c.loja, quando: diaComSemana(c.soubeDia, c.hoje) });
    if (ehPresidente(u)) return { papel: 'presidente', lojas: daLoja, casos: xs.sort((a, b) => naOrdemDoPrazo(a.c, b.c)).map((x) => ({ ...comum(x), ...ondeOCasoEsta(x.c) })) };
    const casos = xs.map((x) => {
      const faltam = quantosFaltam(x.c, x.feitos);
      return { ...comum(x), pede: faltamPassos(faltam), tom: (faltam ? 'crit' : 'ok') as Tom };
    });
    return { papel: 'gerente', lojas: daLoja, casos };
  }

  /** Os casos que a pessoa vê. À gerência, os que ainda têm passo por fazer e os de há pouco. Também para o Mister. `onde`: o recorte dela. */
  async osQueVe(u: AuthUser, onde: SQL, agora: Date): Promise<CasoInteiro[]> {
    const xs = await casosInteiros(this.db, u.tenantId, await lerCasos(this.db, u.tenantId, onde), agora);
    if (ehPresidente(u)) return xs;
    const desde = agora.getTime() - DIAS_NA_GERENCIA * 86_400_000;
    return xs.filter((x) => quantosFaltam(x.c, x.feitos) > 0 || x.c.criadoEm.getTime() >= desde);
  }

  /** O que "Sumiu ou vazou" e "Corrigir" escolhem: quem usava e qual era o aparelho, da loja do caso. */
  async opcoes(u: AuthUser, unidade: string | null, lojaId: string | undefined, agora = new Date()): Promise<OpcoesDoCaso> {
    exigirDaLoja(u);
    const loja = await lojaDaEscrita(this.db, u, unidade, lojaId);
    const relogio = this.agoraNaLoja(agora, loja.fuso);
    const equipe = (await aEquipeQuePodeVer(this.db, u, loja.id)).map((p) => ({ ...p, voce: p.id === u.colaboradorId }));
    return {
      lojaId: loja.id, ...relogio, equipe, aparelhos: abreOsAparelhos(u) ? await osAparelhos(this.db, u.tenantId, loja, relogio.hoje) : [],
      avisa: await this.recebe.doCaso(u, loja.id),
    };
  }

  async ver(u: AuthUser, unidade: string | null, id: string, agora = new Date()): Promise<CasoDoPresidente | CasoDaGerencia> {
    const x = await casoInteiro(this.db, u, unidade, id, agora);
    const { c, eventos, feitos, envios } = x;
    const eu = u.colaboradorId;
    const presidente = ehPresidente(u);
    const quando = (em: Date): string => quandoFoi(em, c.fuso, c.hoje);
    const anexos = (await lerAnexos(this.db, u.tenantId, c.id)).filter((a) => presidente || a.tipo === 'boletim');
    const comum: DoCasoNaTela = {
      id: c.id, numero: c.numero, versao: c.versao, titulo: tituloDoCaso(c), cabeca: cabecaDoCaso(c, eu),
      faixa: presidente ? faixaDoCaso(c, eu) : faixaDaGerencia(c, quantosFaltam(c, feitos), await this.recebe.presidenteSabe(c)),
      passos: osPassos(c, feitos, quemOlha(u)),
      fotos: c.oQue === 'aparelho' ? { tem: c.fotosNele } : null,
      quemUsava: c.usavaId ? { nome: c.usavaNome ?? '', voce: c.usavaId === eu } : null,
      aparelho: c.equipamentoId ? { nome: c.equipamentoNome ?? '', tipo: c.equipamentoTipo ?? '' } : null,
      anexos: anexos.map((a) => ({ id: a.id, tipo: a.tipo, quando: quando(a.em) })),
      dias: { ...this.agoraNaLoja(agora, c.fuso), desde: naHoraDaLoja(c, c.foiEm ?? new Date(c.soubeEm.getTime() - 86_400_000)).dia },
    };
    if (!presidente) return { papel: 'gerente', ...comum };
    const fala = await deQuemFala(this.db, u, c.lojaId);
    const advogado = await lerAdvogado(this.db, u.tenantId);
    const rascunhos = osRascunhos(c, feitos, fala);
    const mandado = oUltimo(eventos, 'advogado');
    return {
      papel: 'presidente', ...comum, situacao: c.situacao, prazos: osPrazos(c, envios, agora), dica: dicaDosPrazos(c),
      tinha: { titulo: tituloDoQueTinha(c), itens: oQueEstavaNele(c, oUltimo(eventos, 'fotos'), eu) },
      perguntas: asPerguntas(c, feitos, await this.meioTempo(x)), dicaDasPerguntas: DICA_DAS_PERGUNTAS,
      decisao: aDecisao(c, eu, mandado?.detalhe.nome ?? null), acoes: acoesDoCaso(c, envios), rascunhos,
      advogado: advogado ? { nome: advogado.escritorio, email: !!advogado.email, whatsapp: !!advogado.whatsapp } : null,
      aoAdvogado: aoAdvogado(c, feitos, advogado?.escritorio ?? null, rascunhos.length), aDms: oQueVaiADms(c, fala),
      envios: envios.map((e) => ({ id: e.id, para: e.para, porOnde: e.porOnde, situacao: e.situacao, quando: quando(e.em) })),
      aconteceu: eventos.map((e) => ({ quando: quando(e.em), texto: fraseDoEventoDoCaso(e, c, c.hoje, eu) })),
      marcos: { soube: c.soubeDia, pessoas: c.avisouPessoasDia, anpd: c.avisouAnpdDia },
      fatos: this.osFatos(c),
    };
  }

  /** O registro do caso, para guardar 5 anos. Também o do caso que ainda corre: é a prova de que a loja está cuidando. */
  async registro(u: AuthUser, unidade: string | null, id: string, agora = new Date()): Promise<Papel> {
    exigirPresidente(u);
    const x = await casoInteiro(this.db, u, unidade, id, agora);
    const bytes = await gerarFolha(oRegistro(x, await this.meioTempo(x), await lerAnexos(this.db, u.tenantId, x.c.id)));
    return { nome: `registro-caso-${x.c.numero}.pdf`, mime: 'application/pdf', bytes };
  }

  /** A gerência só abre a foto do boletim, que é passo dela. O resto responde como o que não existe. */
  async anexo(u: AuthUser, unidade: string | null, id: string, anexoId: string): Promise<Papel> {
    const { c } = await casoInteiro(this.db, u, unidade, id, new Date());
    const [a] = UUID.test(anexoId)
      ? linhas(await this.db.execute(sql`select tipo, mime, conteudo from dados_anexo where id = ${anexoId}::uuid and caso_id = ${c.id}::uuid and tenant_id = ${u.tenantId}::uuid`))
      : [];
    if (!a || (a.tipo !== 'boletim' && !ehPresidente(u))) throw naoAchei(TEXTOS.semAnexo, 'SEM_ARQUIVO');
    const nome = { boletim: 'boletim', aviso: 'prova-do-aviso', declaracao: 'comprovante-anpd' }[a.tipo as AnexoDoCaso['tipo']];
    return { nome: `${nome}-caso-${c.numero}.${EXTENSAO[a.mime] ?? 'pdf'}`, mime: String(a.mime), bytes: abrirArquivo(a.conteudo) };
  }

  /** O que mudou no Regem com aquele acesso, do sumiço até ele sair do aparelho. Sem uma das pontas, não dá para saber. Também para o Mister. */
  async meioTempo({ c, feitos }: Pick<CasoInteiro, 'c' | 'feitos'>): Promise<NoMeioTempo> {
    const saiu = regemSaiuEm(feitos);
    if (!c.usavaId || !c.foiEm || !saiu) return { mudancas: null };
    return { mudancas: await mudouNoMeio(this.db, c.tenantId, c.usavaId, c.foiEm, saiu) };
  }

  private osFatos(c: CasoComConta): CasoDoPresidente['fatos'] {
    const foi = c.foiEm ? naHoraDaLoja(c, c.foiEm) : null;
    const soube = naHoraDaLoja(c, c.soubeEm);
    const daTela = c.oQue === 'pessoa_errada' || c.oQue === 'outro';
    return {
      oQue: c.oQue, aparelho: c.aparelho, como: c.como, lojaId: c.lojaId, foiDia: foi?.dia ?? null, foiHora: foi?.hora ?? null, soubeDia: soube.dia, soubeHora: soube.hora, descricao: c.descricao,
      usavaId: c.usavaId, equipamentoId: c.equipamentoId, whatsappNele: c.whatsappNele, dados: daTela ? [...c.alcance.grupos] : [], quantas: daTela ? c.alcance.dito : null,
    };
  }

  private agoraNaLoja(agora: Date, fuso: string | null): AgoraNaLoja {
    return { hoje: dataNoFusoDaLoja(agora, fuso), hora: naLoja(agora, fuso).hora };
  }
}

