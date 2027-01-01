import { Inject, Injectable } from '@nestjs/common';
import { somarDias } from '../../../common/data';
import { diaCurto } from '../../../common/horario-da-data';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { comMaiuscula, noDia } from '../../fiscal-conferencia/fiscal-conferencia.textos';
import type { PinDaPagina } from '../mister-aprovacao';
import type { EscopoDoMister } from '../mister-ferramentas.service';
import { lerAjustes, type AjustesDasAutorizacoes } from './ajustes';
import { AutorizacoesService, ve } from './autorizacoes.service';
import { comoAntes, ultimoQuePassou } from './boleto';
import { AINDA_NAO, CATALOGO, CONFERE_O_LIMITE, DIAS, DIAS_DE_PROVA, lojasDitas, naLoja, NUNCA, ondeVale, TIPOS, type Dias, type Tipo } from './catalogo';
import { diasDaProva, lerPortao } from './portao';
import { hojeNa, horaNa, lojasDaEmpresa, naoEncontrada, UUID, type Loja, type Quem } from './comum';
import { DEU_LUGAR, diaDito, diasEntre, estaViva, faltaDito, lojasSemEla, vezes } from './contas';
import { planosPorPedir } from './fatos';
import { lerAutorizacoes, lerForas, lerUsos, lojasDela, nomesDe, type Autorizacao, type Uso } from './leitura';
import { lojasLigadas, PRECISA, tipoNoAr } from './ligacao';
import { ofertasPara, pedidosAbertos } from './oferta';
import { AutorizacoesPinService } from './pin.service';
import { chaveDaVespera, lerVesperas, semVespera, vesperaDe } from './vespera';
import { gavetaDe, linhaDaLista, type MaisDaGaveta, naOrdem, nomeComLoja, porqueParou, quandoFoi, resumoDosUsos, usoDeHoje, verComo, type GavetaDaAutorizacao, type LinhaDaLista, type ProximaVez, type Tom, type UsoNaTela, type Visao, type Vista } from './tela';

// MISTER › AUTORIZAÇÕES (AG12, fase SQ2; `mockups/regem-mister-autorizacoes.html`): o que a tela lê. Só leitura: dar, parar e o resto moram
// em `autorizacoes.service.ts`. O gerente recebe só o que é da loja dele, e nunca as que são da empresa inteira.

/** Por quanto tempo a que acabou continua na lista. */
const DIAS_NA_LISTA = 90;
/** E por quanto tempo a que parou sozinha pede uma resposta no alto da tela. */
const DIAS_PEDINDO = 30;

export type OQuePede = 'sozinha' | 'proxima' | 'acaba' | 'pedido' | 'oferta';
const ORDEM_DO_QUE_PEDE: Readonly<Record<OQuePede, number>> = { sozinha: 0, proxima: 1, acaba: 2, pedido: 3, oferta: 4 };
export interface ItemQuePede {
  chave: string;
  qual: OQuePede;
  nome: string;
  texto: string;
  /** O que a pessoa pode tocar. Sem ação, `selo` diz a situação. */
  acao: { texto: string; faz: 'ver' | 'desta' | 'renovar' | 'oferta' | 'pedido' } | null;
  selo: { tom: Tom; dito: string } | null;
  autorizacaoId: string | null;
  tipo: Tipo;
  /** Nula no que é da empresa inteira: a autorização já dada, e a frase do boleto por foto. */
  loja: { id: string; nome: string } | null;
  /** Só na oferta: as vezes em que a pessoa aprovou, da mais nova para a mais velha. */
  respostas: { oQue: string; quando: string }[];
}
export interface TelaDasAutorizacoes {
  nivel: 'presidente' | 'gerente';
  onde: string;
  lojas: { id: string; nome: string }[];
  lidoEm: string;
  /** O presidente sem PIN de aprovação não assina nada. */
  semPin: boolean;
  podeParar: boolean;
  /** O que o gerente pode pedir: o que ainda não vale na loja dele. */
  pedir: { tipo: Tipo; nome: string; lojas: { id: string; nome: string }[] }[];
  pede: ItemQuePede[];
  fez: { linhas: UsoNaTela[]; resumo: string };
  parar: { botao: string; quais: string[] } | null;
  lista: LinhaDaLista[];
}

export interface OpcaoDeAutorizar {
  tipo: Tipo;
  nome: string;
  volta: string;
  situacao: 'livre' | 'ja_vale' | 'sem_ligacao';
  /** "Já vale na Loja Centro.", ou o que falta para dar. */
  nota: string | null;
  /** Onde ainda dá para autorizar. `todas`: nas lojas todas de uma vez. */
  lojas: { id: string; nome: string }[];
  todas: boolean;
  limites: number[];
  /** O limite é em reais, e não em vezes. */
  emReais?: true;
  por: string;
  /** Até quanto cada um, em centavos. Vazio nos que não têm valor. */
  valores: number[];
  deInicio: { limite: number; valor?: number; dias: Dias };
  confere: string[];
  paraSozinha: string[];
  avisaAntes: string;
}
export interface TelaDeDar {
  nivel: 'presidente' | 'gerente';
  onde: string;
  todasAsLojas: { ids: string[]; nome: string } | null;
  semPin: boolean;
  dias: Dias[];
  /** Como ele conta o que fez, pelo ajuste da empresa. */
  contaDepois: string;
  opcoes: OpcaoDeAutorizar[];
  aindaNao: { linhas: { nome: string; como: string }[]; texto: string; dias: number; de: number; dica: string };
  nunca: string[];
}

const CONTAR_DITO: Readonly<Record<AjustesDasAutorizacoes['contar'], string>> = { resumo: 'No resumo do dia', hora: 'Na hora, no WhatsApp', os_dois: 'Na hora e no resumo do dia' };

/** O que esta pessoa vê agora, lido uma vez por pedido. */
interface Lido {
  e: EscopoDoMister;
  v: Visao;
  ajustes: AjustesDasAutorizacoes;
  minhas: Loja[];
  todas: Loja[];
  autorizacoes: Autorizacao[];
  usos: Uso[];
  vistas: Vista[];
  foras: Awaited<ReturnType<typeof lerForas>>;
  hoje: string;
}

@Injectable()
export class AutorizacoesTelaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly autorizacoes: AutorizacoesService,
    private readonly pin: AutorizacoesPinService,
  ) {}

  private async ler(u: Quem, agora: Date): Promise<Lido> {
    const e = await this.autorizacoes.escopo(u);
    const [todas, ajustes] = await Promise.all([lojasDaEmpresa(this.db, e.tenantId), lerAjustes(this.db, e.tenantId)]);
    const minhas = todas.filter((l) => e.lojas.some((x) => x.id === l.id));
    const hoje = hojeNa(minhas[0] ?? { fuso: null }, agora);
    const autorizacoes = await lerAutorizacoes(this.db, e.tenantId, todas, agora);
    const quais = autorizacoes.filter((a) => a.ultima && ve(e, a) && !(a.fim && DEU_LUGAR.includes(a.fim)) && diasEntre(a.fimEm ? a.fimEm.slice(0, 10) : a.ate, hoje) <= DIAS_NA_LISTA);
    const [usos, foras] = await Promise.all([lerUsos(this.db, e.tenantId, quais.map((a) => a.raizId), hoje), lerForas(this.db, e.tenantId, quais.map((a) => a.id))]);
    const nomes = await nomesDe(this.db, e.tenantId, [...quais.flatMap((a) => [a.assinadaPor, a.fimPor]), ...foras.map((f) => f.por)]);
    const v: Visao = { presidente: e.nivel === 'presidente', quem: u.colaboradorId, lojas: minhas, agora, nomes };
    return { e, v, ajustes, minhas, todas, autorizacoes, usos, foras, hoje, vistas: quais.map((a) => verComo(a, v, usos, foras)).sort(naOrdem) };
  }

  /** Só o presidente assina; sem o PIN de aprovação, ainda não dá. */
  private async semPin(e: EscopoDoMister, u: Quem): Promise<boolean> {
    return e.nivel === 'presidente' && faltaCriar(await this.pin.pagina(u));
  }

  // ─── a tela ────────────────────────────────────────────────────────────────

  async daTela(u: Quem, agora = new Date()): Promise<TelaDasAutorizacoes> {
    const l = await this.ler(u, agora);
    const { e, v, ajustes, minhas, vistas } = l;
    const vivas = vistas.filter((x) => estaViva(x.situacao));
    const podeParar = v.presidente || ajustes.gerentePara;
    const [pede, semPin, pedir] = await Promise.all([this.oQuePede(l, agora), this.semPin(e, u), v.presidente ? [] : this.oQueDaParaPedir(l)]);
    return {
      nivel: v.presidente ? 'presidente' : 'gerente', onde: minhas.length ? lojasDitas(minhas) : '', lojas: minhas.map(({ id, nome }) => ({ id, nome })), lidoEm: agora.toISOString(), semPin, podeParar, pedir, pede,
      fez: { linhas: fezNoDia(l, null), resumo: resumoDosUsos(vistas) },
      parar: vivas.length && podeParar ? { botao: v.presidente ? 'Parar todas' : `Parar as ${daLojaDita(minhas)}`, quais: vivas.map((x) => `${CATALOGO[x.a.tipo].nome}, ${ondeVale(x.lojas)}`) } : null,
      lista: vistas.map(linhaDaLista),
    };
  }

  /** O que ele fez num dia (nulo: hoje) nas lojas desta pessoa, do mais novo para o mais velho: as palavras são as da tela. */
  async doDia(u: Quem, dia: string | null, agora = new Date()): Promise<UsoNaTela[]> {
    return fezNoDia(await this.ler(u, agora), dia);
  }

  /** O que pede uma resposta agora, na ordem de quem espera há mais: parou, vai acontecer, acaba, alguém pediu, o Mister oferece. */
  private async oQuePede(l: Lido, agora: Date): Promise<ItemQuePede[]> {
    const { e, v, ajustes, vistas, minhas, hoje } = l;
    const itens: ItemQuePede[] = [];
    const base = (x: Vista) => ({ nome: nomeComLoja(x, v), autorizacaoId: x.a.id, tipo: x.a.tipo, loja: null, respostas: [] });
    const vivas = vistas.filter((x) => estaViva(x.situacao));
    for (const x of vistas) {
      if (x.situacao === 'sozinha' && x.parou && diasEntre(x.parou.dia, x.hoje) <= DIAS_PEDINDO && !vivas.some((y) => y.a.tipo === x.a.tipo && x.lojas.every((a) => y.lojas.some((b) => b.id === a.id))))
        itens.push({ ...base(x), chave: `sozinha:${x.a.id}`, qual: 'sozinha', texto: `Parou sozinha ${diaDito(x.parou.dia, x.hoje)}, ${porqueParou(x.parou.fim, x.a.tipo)}`, acao: { texto: 'Ver', faz: 'ver' }, selo: null });
      if (x.situacao === 'acaba')
        itens.push({
          ...base(x), chave: `acaba:${x.a.id}`, qual: 'acaba', texto: `Acaba ${faltaDito(x.a.ate, x.hoje)}, ${noDia(x.a.ate, x.hoje)}`,
          acao: v.presidente ? { texto: 'Renovar', faz: 'renovar' } : null, selo: v.presidente ? null : { tom: 'warn', dito: 'Acaba logo' },
        });
      const p = await this.proxima(l, x, agora);
      const falta = p ? diasEntre(x.hoje, p.dia) : -1;
      if (p && v.presidente && falta <= ajustes.avisarAntes)
        itens.push({
          ...base(x), chave: `proxima:${x.a.id}`, qual: 'proxima', acao: { texto: 'Não desta vez', faz: 'desta' }, selo: null,
          texto: p.espera ? 'Ele não conseguiu avisar você antes, e espera a sua resposta em Mister › Para você' : `${comMaiuscula(faltaDito(p.dia, x.hoje))}, às ${p.hora}`,
        });
    }
    const uma = (tipo: Tipo, loja: Loja) => ({ nome: `${CATALOGO[tipo].nome}${minhas.length > 1 ? `, ${loja.nome}` : ''}`, autorizacaoId: null, tipo, loja: { id: loja.id, nome: loja.nome } });
    for (const p of await pedidosAbertos(this.db, e.tenantId, minhas, v.presidente ? null : v.quem))
      itens.push({
        ...uma(p.tipo, p.loja), chave: `pedido:${p.id}`, qual: 'pedido', respostas: [],
        texto: v.presidente ? `${p.quem || 'O gerente'} pediu ${diaDito(hojeNa(p.loja, new Date(p.em)), hoje)}.${p.porque ? ` "${p.porque}"` : ''}` : `Você pediu ${diaDito(hojeNa(p.loja, new Date(p.em)), hoje)}`,
        acao: v.presidente ? { texto: 'Ver', faz: 'pedido' } : null, selo: v.presidente ? null : { tom: 'info', dito: 'Com o presidente' },
      });
    const doBoleto = v.presidente && tipoNoAr('boleto') ? await comoAntes(this.db, e.tenantId, minhas[0] ?? { fuso: null }, agora) : null;
    if (doBoleto?.esperando)
      itens.push({
        chave: 'oferta:boleto', qual: 'oferta', nome: CATALOGO.boleto.nome, autorizacaoId: null, tipo: 'boleto', loja: null, respostas: [], acao: { texto: 'Ver', faz: 'oferta' }, selo: null,
        texto: doBoleto.vale
          ? `Continua como está até ${diaCurto(doBoleto.ate)}. Depois, só com a sua assinatura.`
          : `Desde ${diaCurto(somarDias(doBoleto.ate, 1))}, ele pergunta antes de anotar. Para voltar, assine a frase.`,
      });
    if (v.presidente)
      for (const o of await ofertasPara(this.db, e.tenantId, v.quem, minhas, l.autorizacoes, ajustes, agora))
        itens.push({
          ...uma(o.tipo, o.loja), chave: `oferta:${o.tipo}:${o.loja.id}`, qual: 'oferta', texto: `Você aprovou ${vezes(o.respostas.length)} seguidas. Quer que ele faça sozinho?`, acao: { texto: 'Ver', faz: 'oferta' }, selo: null,
          respostas: o.respostas.slice(0, 10).map((r) => ({ oQue: r.oQue, quando: quandoFoi(hojeNa(o.loja, new Date(r.em)), horaNa(o.loja, new Date(r.em)), hojeNa(o.loja, agora)) })),
        });
    return itens.sort((a, b) => ORDEM_DO_QUE_PEDE[a.qual] - ORDEM_DO_QUE_PEDE[b.qual]);
  }

  /** A próxima vez marcada: só a que avisa antes, e que ninguém dispensou nem já saiu. */
  private async proxima(l: Lido, x: Vista, agora: Date): Promise<ProximaVez | null> {
    if (!CATALOGO[x.a.tipo].avisaAntes || !estaViva(x.situacao)) return null;
    const lojas = lojasDela(x.a);
    const fatos = (await planosPorPedir(this.db, l.e.tenantId, lojas, agora)).filter((f) => !l.usos.some((u) => u.fato === f.chave)).sort((a, b) => (a.em < b.em ? -1 : 1));
    const f = fatos[0];
    const loja = f && lojas.find((y) => y.id === f.unidadeId);
    if (!loja) return null;
    // A hora combinada no aviso da véspera. A empresa que o desligou não espera nada: vale a hora do fato.
    const e = (await semVespera(this.db, l.e.tenantId)) ? null : vesperaDe(f, loja, x.a.assinadaPor, (await lerVesperas(this.db, l.e.tenantId, [f])).get(chaveDaVespera(f)), agora);
    const em = new Date(e?.combinado ?? f.em);
    return { dia: hojeNa(loja, em), hora: horaNa(loja, em), acaba: String(f.dados.ultimoDia), espera: e?.fase === 'pergunta' };
  }

  // ─── a gaveta ──────────────────────────────────────────────────────────────

  async daGaveta(u: Quem, id: string, agora = new Date()): Promise<GavetaDaAutorizacao> {
    if (!UUID.test(id)) {
      await this.autorizacoes.escopo(u);
      throw naoEncontrada();
    }
    const l = await this.ler(u, agora);
    const x = l.vistas.find((y) => y.a.id === id);
    if (!x) throw naoEncontrada();
    return gavetaDe(x, l.v, l.foras, l.v.presidente ? await this.proxima(l, x, agora) : null, l.v.presidente || l.ajustes.gerentePara, x.a.tipo === 'boleto' ? await this.doBoleto(l, x) : {});
  }
  /** O boleto que passou do limite, e o ajuste da empresa quando ele manda perguntar sempre. */
  private async doBoleto(l: Lido, x: Vista): Promise<MaisDaGaveta> {
    const [passou, ligadas] = await Promise.all([ultimoQuePassou(this.db, l.e.tenantId, x.a, x.hoje), lojasLigadas('boleto', this.db, l.e.tenantId, x.lojas)]);
    return {
      passou,
      repare: ligadas.length || !tipoNoAr('boleto') ? null : { texto: 'O ajuste do boleto por foto manda perguntar toda vez. Enquanto estiver assim, ele pergunta antes de anotar.', abrir: { texto: 'Ver o ajuste', rota: '/mister?parte=avisos' } },
    };
  }

  // ─── "Dar uma" ─────────────────────────────────────────────────────────────

  async paraDar(u: Quem, agora = new Date()): Promise<TelaDeDar> {
    const l = await this.ler(u, agora);
    const { e, v, ajustes, minhas, todas, hoje } = l;
    const opcoes: OpcaoDeAutorizar[] = [];
    // A que gasta só é oferecida com o portão aberto. Até lá, ela fica em "Ainda não", com os dias que já passaram.
    const portao = await lerPortao(this.db, e.tenantId, agora);
    for (const tipo of TIPOS.filter((t) => tipoNoAr(t) && (v.presidente || !CATALOGO[t].soPresidente) && (portao.aberto || !CATALOGO[t].soDepoisDaProva))) {
      const t = CATALOGO[tipo];
      const { livres, ligadas, valem } = await this.ondeFalta(l, tipo);
      const abertas = livres.filter((x) => ligadas.some((y) => y.id === x.id));
      opcoes.push({
        tipo, nome: t.nome, volta: t.volta, situacao: abertas.length ? 'livre' : livres.length ? 'sem_ligacao' : 'ja_vale',
        nota: abertas.length ? (valem.length ? `Já vale ${ondeVale(valem)}.` : null) : livres.length ? PRECISA[tipo] : null, lojas: abertas.map(({ id, nome }) => ({ id, nome })),
        todas: abertas.length > 1 && abertas.length === todas.length, limites: [...t.limites], ...(t.limiteEmReais ? { emReais: true as const } : {}), por: t.por === 'mes' ? 'mês' : 'dia', valores: [...(t.valores ?? [])],
        deInicio: { limite: t.deInicio.limite, ...(t.deInicio.valor ? { valor: t.deInicio.valor } : {}), dias: ajustes.diasNova },
        confere: [...t.confere, CONFERE_O_LIMITE], paraSozinha: ['Duas falhas seguidas.', 'Dois "não era para fazer" em 30 dias.', 'O seu acesso ao Regem terminou.', t.cai],
        avisaAntes: t.avisaAntes ? `${ajustes.avisarAntes === 1 ? 'Na véspera' : 'Dois dias antes'}, em "O que pede você", com o botão "Não desta vez"` : 'Não. Aqui não dá tempo',
      });
    }
    const jaEntrou = (x: (typeof AINDA_NAO)[number]): boolean => !!x.tipo && portao.aberto && tipoNoAr(x.tipo);
    return {
      nivel: v.presidente ? 'presidente' : 'gerente', onde: minhas.length ? lojasDitas(minhas) : '', semPin: await this.semPin(e, u), dias: [...DIAS], contaDepois: CONTAR_DITO[ajustes.contar], opcoes,
      todasAsLojas: minhas.length > 1 && minhas.length === todas.length ? { ids: minhas.map((x) => x.id), nome: lojasDitas(minhas) } : null, nunca: [...NUNCA],
      aindaNao: {
        linhas: AINDA_NAO.filter((x) => !jaEntrou(x)).map(({ nome, como }) => ({ nome, como })), texto: `Mexem com dinheiro. Entram depois de ${DIAS_DE_PROVA} dias sem nenhum erro nas primeiras.`, de: DIAS_DE_PROVA,
        // A conta olha a empresa inteira. Ao gerente, ela diria que existe uma autorização que ele não vê.
        ...(v.presidente
          ? { dias: portao.dias ?? 0, dica: `${diasDaProva(portao)}${portao.ultimoErro ? ` O último erro foi ${noDia(portao.ultimoErro, hoje)}.` : ''}` }
          : { dias: 0, dica: 'A conta é da empresa inteira, e quem a acompanha é o presidente.' }),
      },
    };
  }

  /** Onde este tipo ainda não vale, e onde a ligação de que ele depende está de pé. */
  private async ondeFalta(l: Lido, tipo: Tipo): Promise<{ livres: Loja[]; ligadas: Loja[]; valem: Loja[] }> {
    const vivas = l.autorizacoes.filter((a) => a.tipo === tipo && estaViva(a.situacao)).map((a) => ({ tipo, lojas: lojasDela(a).map((x) => x.id) }));
    const ids = lojasSemEla(tipo, l.minhas.map((x) => x.id), vivas);
    return { livres: l.minhas.filter((x) => ids.includes(x.id)), valem: l.minhas.filter((x) => !ids.includes(x.id)), ligadas: await lojasLigadas(tipo, this.db, l.e.tenantId, l.minhas) };
  }

  private async oQueDaParaPedir(l: Lido): Promise<TelaDasAutorizacoes['pedir']> {
    const saida: TelaDasAutorizacoes['pedir'] = [];
    for (const tipo of TIPOS.filter((t) => tipoNoAr(t) && !CATALOGO[t].soPresidente)) {
      const { livres } = await this.ondeFalta(l, tipo);
      if (livres.length) saida.push({ tipo, nome: CATALOGO[tipo].nome, lojas: livres.map(({ id, nome }) => ({ id, nome })) });
    }
    return saida;
  }
}

/** Do mais novo ao mais velho. No mesmo instante, vale a ordem do registro, que é a da leitura. */
const fezNoDia = (l: Lido, dia: string | null): UsoNaTela[] => {
  const lugar = new Map(l.usos.map((u, i) => [u.id, i]));
  return l.vistas
    .flatMap((x) => x.usos.filter((y) => y.dia === (dia ?? x.hoje) && y.situacao !== 'nao_desta_vez').map((y) => ({ em: y.em, lugar: lugar.get(y.id) ?? 0, linha: usoDeHoje(y, x, l.v) })))
    .sort((a, b) => (a.em === b.em ? a.lugar - b.lugar : a.em < b.em ? 1 : -1))
    .map((f) => f.linha);
};
export const faltaCriar = (p: PinDaPagina): boolean => p.tipo !== 'aprovacao';
const daLojaDita = (lojas: readonly Loja[]): string => (lojas.length === 1 ? naLoja(lojas[0].nome).replace(/^na /, 'da ').replace(/^em /, 'de ') : 'das suas lojas');
