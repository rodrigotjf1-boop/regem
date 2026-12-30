import { Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { quandoFoi, quemFez } from '../dados-da-loja/dados.frases';
import { type PapelMandado, type ParaQuem, lerPapeisDoCaso, PacoteAvulsoService } from '../pacote-contador/pacote-avulso.service';
import { linhasDoPapel, ONDE_FICA_O_ADVOGADO, QUEM_RECEBE } from '../pacote-contador/pacote.avulso';
import { abrirArquivoDoPapel } from '../pacote-contador/pacote.arquivo-do-papel';
import { diasEntre } from '../perfil-cliente/calendario-regra';
import { LINHA, type MudarPastaDto, podePor } from './dto/pasta.dto';
import { conflito, exigirLigada, exigirPresidente, naoAchei, recusar, TEXTOS, UUID } from './fiscalizacao.comum';
import * as f from './fiscalizacao.frases';
import type { LinhaDaHistoria } from './fiscalizacao.historia';
import { acoesDoCaso } from './fiscalizacao.regras';
import { type Chave, CHAVES, type Periodo, temNota, veio } from './pasta.fatos';
import { aGaveta, type GavetaDaPasta } from './pasta.gavetas';
import { contarAPasta, dizerOLink, type LinkNaTela } from './pasta.historia';
import { type Gaveta, type ItemQueVai, type ItemSo, NOME_DO_PAPEL, quantosVao } from './pasta.itens';
import { NaoAbriu, PastaGrande } from './pasta.leitura.comum';
import {
  anotarNaPasta, escolhasDe, exigirQueCifre, garantirLinha, type EnvioLido, lerEnvios, lerLiberado, lerLinha, lerPassos, type LinhaDaPasta, type MudancaDaLinha, mudarLinha, oTextoQueFoi, type PassoDaPasta,
} from './pasta.linha';
import { asChaves, type PastaMontada, PastaMaterialService } from './pasta.material.service';
import { aLojaResponde, dizerPeriodo, DIAS_DA_PASTA, PODE_POR, QUE_DA_PASTA, queDaPasta, quemRecebe } from './pasta.regras';
import {
  asPecas, CUIDADOS, emUmSo, type Mudanca, nomeDaPasta, oQueMudou, oVisto, resumoDosCuidados, resumoDoTexto, TEXTO, umPapel, ZIP,
} from './pasta.saida';
import { DICA_DA_RESPOSTA, DICA_DO_TEXTO, textoDaPasta } from './pasta.texto';
import { type CasoNaVez, type Guardado, VezDoCasoService } from './vez-do-caso.service';

// A PASTA NA TELA (QF3): o que vai, o que falta e o que fica de fora, lido agora da peça que guarda cada papel; o que a pessoa tira, põe e escreve; e cada papel para
// abrir ou baixar. Só o presidente e o C&O passam daqui para dentro: a gerência é recusada antes de se olhar se o papel existe (QF-11).

export const DA_PASTA = {
  mudou: 'Esta pasta mudou enquanto você olhava. Veja como ela ficou e tente de novo.',
  naoEsta: 'Isto não está nesta pasta. Atualize a tela.',
  naoCabe: 'Este papel não entra por aqui.',
  libere: 'O dado de cliente só entra com a sua liberação, para este papel.',
  semACompra: 'Não achei esta compra sem nota. Atualize a tela.',
  umaPorVez: 'Mande uma mudança por vez.',
  diasTrocados: 'O primeiro dia vem antes do último.',
  diasAFrente: 'A pasta vai até hoje. Escolha outro dia.',
  diasDemais: 'A pasta junta até um ano. Escolha menos dias.',
  textoVazio: 'Escreva o texto, ou volte ao do Regem.',
  grande: 'Esta pasta passa do tamanho que o link leva. Tire um papel, ou escolha menos dias.',
  naoLi: 'Não consegui ler isto agora. Tente de novo.',
  semEnvio: 'Não achei este envio. Atualize a tela.',
  semCopia: 'O prazo do link passou, e o arquivo saiu daqui. O nome e o resumo de cada papel ficam.',
  semOPacote: 'O envio pelo Regem ainda não está ligado nesta conta. Você pode baixar a pasta.',
  muitas: 'São mudanças demais nesta pasta. Volte alguma antes.',
} as const;
const naoAbriu = (oQue: string) => conflito(`Não consegui abrir ${oQue.charAt(0).toLowerCase()}${oQue.slice(1)} agora. Tente de novo, ou tire da pasta.`, 'ARQUIVO_NAO_ABRIU');
/** O arquivo que não abriu e a pasta grande demais viram recusa com o motivo: a pasta nunca sai pela metade. */
export async function abrindo<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof NaoAbriu) throw naoAbriu(e.oQue);
    if (e instanceof PastaGrande) throw conflito(DA_PASTA.grande, 'PASTA_GRANDE');
    throw e;
  }
}
/** O papel que ainda espera na caixa e a visita que só orientou não têm pasta. */
export function exigirOPapel(v: CasoNaVez): void {
  if (v.c.papel === 'na_caixa') throw conflito(TEXTOS.faltaConferir, 'FALTA_CONFERIR');
  if (v.c.papel === 'sem_papel') throw conflito(TEXTOS.semPapel, 'SEM_PAPEL');
}

export interface PastaLida {
  v: CasoNaVez;
  linha: LinhaDaPasta;
  liberado: Awaited<ReturnType<typeof lerLiberado>>;
  p: PastaMontada;
  /** O que o Regem escreve com os registros de agora, e o que vale: o da pessoa, ou ele. */
  doRegem: string;
  texto: string;
  /** Cada papel, a página separada e o texto, em resumo. */
  retrato: Record<string, string>;
  visto: string;
}
/** O que já saiu, e o que quem recebe hoje já tem. */
export interface OsEnvios { envios: EnvioLido[]; links: Map<string, PapelMandado[]>; chegaram: EnvioLido[] }

export interface EnvioNaTela { id: string; quando: string; quem: string; nomes: string; soONovo: boolean; papeis: number; links: LinkNaTela[] }
export interface PastaNaTela {
  id: string;
  versao: number;
  titulo: string;
  topo: f.Faixa;
  /** Nulo: a loja responde, e a resposta sai para a pessoa assinar. */
  recebe: { quem: 'advogado' | 'contadora'; nome: string; para: string } | null;
  dias: Periodo & { dito: string; mudados: boolean };
  hoje: string;
  vai: (ItemQueVai & { posto: boolean })[];
  tirados: ItemQueVai[];
  /** O que ainda dá para pôr. */
  outros: { chave: Chave; nome: string }[];
  /** O que a pessoa pôs e não achou registro: não está em `vai`, e também dá para tirar. */
  postos: { chave: Chave; nome: string }[];
  so: ItemSo[];
  fora: string[];
  liberado: { campos: readonly string[]; de: string; ate: string; pedidos: readonly string[]; motivo: string } | null;
  texto: { texto: string; dica: string; marca: string; editado: boolean; mudou: boolean };
  /** O papel encerrado não muda mais, e o entregue já tem o protocolo. */
  pode: { mudar: boolean; protocolo: boolean };
  /** Nulo: não há a quem mandar. `impede`: por que não dá agora, e onde se acerta. `jaFoi`: quem recebe já tem esta pasta, e `mudouDepois` diz o que falta a ele. */
  envio: { impede: (NonNullable<ParaQuem['impede']> & { onde: { texto: string; rota: string } | null }) | null; pessoas: ParaQuem['pessoas']; papeis: number; deFora: number; jaFoi: boolean } | null;
  envios: EnvioNaTela[];
  mudouDepois: Mudanca[];
  historia: LinhaDaHistoria[];
  visto: string;
}
export interface Baixado { bytes: Buffer; nome: string; mime: string }

const GAVETAS: readonly Gaveta[] = ['temperaturas', 'vendas', 'notas'];
const doPapel = (chave: string): Chave => chave.split(':')[0] as Chave;
const DEMAIS = 200;

@Injectable()
export class PastaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly vez: VezDoCasoService,
    private readonly material: PastaMaterialService,
    private readonly avulso: PacoteAvulsoService,
  ) {}

  /** A pasta como está agora. Fora de transação: cada papel é lido da peça dele (V136). */
  async ler(u: AuthUser, unidade: string | null, id: string, agora: Date): Promise<PastaLida> {
    const { v, linha, liberado } = await this.decidido(u, unidade, id, agora);
    const p = await this.material.montar(u, unidade, v, escolhasDe(linha, liberado), agora);
    const doRegem = textoDaPasta(p.m, p.blocos);
    const texto = linha.texto ?? doRegem;
    return {
      v, linha, liberado, p, doRegem, texto, visto: oVisto(p.blocos, p.retrato, texto),
      retrato: { ...p.retrato, [CUIDADOS]: resumoDosCuidados(p.m, p.blocos), [TEXTO]: resumoDoTexto(texto) },
    };
  }
  private async decidido(u: AuthUser, unidade: string | null, id: string, agora: Date) {
    const v = await this.vez.olhar(u, unidade, id, agora);
    exigirOPapel(v);
    const linha = await lerLinha(this.db, u.tenantId, v.c.id);
    return { v, linha, liberado: await lerLiberado(this.db, u.tenantId, v.c.id, linha) };
  }

  /** Quem recebe este papel, hoje. Nulo: a loja responde. */
  async paraQuem(u: AuthUser, v: CasoNaVez): Promise<ParaQuem | null> {
    const recebe = quemRecebe(v.c);
    return recebe && this.avulso.paraQuem(u.tenantId, queDaPasta(v.c.orgao), recebe === 'advogado' ? 'advogado' : 'escritorio');
  }
  /**
   * O que já saiu. `chegaram`: só o que foi ao mesmo destino, saiu, e chegou a TODOS os que recebem hoje. Trocou o advogado, ou entrou alguém no escritório, a pasta vai
   * inteira de novo: quem recebe nunca fica com um pedaço achando que é tudo.
   */
  async osEnvios(u: AuthUser, v: CasoNaVez, pessoas: ParaQuem['pessoas']): Promise<OsEnvios> {
    const envios = await lerEnvios(this.db, u.tenantId, v.c.id);
    const links = new Map<string, PapelMandado[]>();
    if (envios.length) for (const que of QUE_DA_PASTA) for (const [id, l] of await lerPapeisDoCaso(this.db, u.tenantId, que, envios.map((e) => e.id))) links.set(id, [...(links.get(id) ?? []), ...l]);
    const saiu = (e: EnvioLido): boolean => {
      const l = links.get(e.id) ?? [];
      return l.length > 0 && l.every((x) => x.situacao !== 'nao_saiu');
    };
    return { envios, links, chegaram: envios.filter((e) => e.para === quemRecebe(v.c) && saiu(e) && pessoas.every((x) => e.contatos.includes(x.id))) };
  }

  async ver(u: AuthUser, unidade: string | null, id: string, agora = new Date()): Promise<PastaNaTela> {
    exigirLigada();
    exigirPresidente(u);
    const l = await this.ler(u, unidade, id, agora);
    const { v, p, linha } = l;
    const { c, loja } = v;
    const para = await this.paraQuem(u, v);
    const { envios, links, chegaram } = await this.osEnvios(u, v, para?.pessoas ?? []);
    const recebe = quemRecebe(c);
    const hoje = c.agora.dia;
    return {
      id: c.id, versao: linha.versao, titulo: `${f.nomeDoOrgao(c)} · ${c.loja}`, topo: f.topoDoCaso(c), hoje,
      recebe: recebe && { quem: recebe, nome: (recebe === 'advogado' ? p.quem.advogado : p.quem.contadora) ?? (recebe === 'advogado' ? 'o advogado' : 'a contabilidade'), para: f.aQuem(recebe, p.quem) },
      dias: { ...p.m.periodo, dito: dizerPeriodo(p.m.periodo, hoje), mudados: !!linha.dias },
      vai: p.blocos.vai.map((i) => ({ ...i, posto: linha.postos.includes(doPapel(i.chave)) })), tirados: p.blocos.tirados,
      outros: PODE_POR.filter((k) => !p.m.chaves.includes(k)).map((chave) => ({ chave, nome: NOME_DO_PAPEL[chave] })),
      postos: linha.postos.filter((k) => !p.blocos.vai.some((i) => doPapel(i.chave) === k)).map((chave) => ({ chave, nome: NOME_DO_PAPEL[chave] })),
      so: p.blocos.so, fora: p.blocos.fora,
      liberado: l.liberado && { campos: l.liberado.campos, de: l.liberado.de, ate: l.liberado.ate, pedidos: l.liberado.pedidos, motivo: l.liberado.motivo },
      texto: { texto: l.texto, dica: aLojaResponde(c) ? DICA_DA_RESPOSTA : DICA_DO_TEXTO, marca: resumoDoTexto(l.doRegem), editado: linha.texto !== null, mudou: linha.texto !== null && linha.textoDe !== resumoDoTexto(l.doRegem) },
      pode: { mudar: !c.encerradoDia, protocolo: acoesDoCaso(c).includes('protocolo') },
      envio: para && { impede: c.encerradoDia ? { code: 'JA_ENCERRADO', frase: TEXTOS.jaEncerrado, onde: null } : oQueImpede(para, recebe), pessoas: para.pessoas, papeis: quantosVao(p.blocos), deFora: p.blocos.fora.length, jaFoi: chegaram.length > 0 },
      envios: envios.map((e) => ({
        id: e.id, quando: quandoFoi(e.em, loja.fuso, hoje), quem: quemFez(e.porId, e.porNome, u.colaboradorId), nomes: e.nomes, soONovo: e.soONovo, papeis: e.papeis,
        links: (links.get(e.id) ?? []).map((x) => dizerOLink(x, { fuso: loja.fuso, hoje })),
      })).reverse(),
      mudouDepois: chegaram.length ? oQueMudou(p.blocos, l.retrato, chegaram.map((e) => e.retrato)) : [],
      historia: contarAPasta(await lerPassos(this.db, u.tenantId, c.id), { eu: u.colaboradorId, fuso: loja.fuso, hoje }), visto: l.visto,
    };
  }

  // ── o que a pessoa muda ─────────────────────────────────────────────────

  /** Uma mudança por vez. A que já está feita responde o que há, e a de quem viu a pasta de antes é recusada (V141, V149). */
  async mudar(u: AuthUser, unidade: string | null, id: string, d: MudarPastaDto, agora = new Date()): Promise<Guardado> {
    exigirLigada();
    exigirPresidente(u);
    this.umaPorVez(d);
    if (d.perguntar !== undefined) await this.exigirACompra(u, unidade, id, d.perguntar, agora);
    return this.vez.naVez(u, unidade, id, agora, async (tx, v) => {
      exigirOPapel(v);
      if (v.c.encerradoDia) throw conflito(TEXTOS.jaEncerrado, 'JA_ENCERRADO');
      const linha = await garantirLinha(tx, u, v.c.id);
      const liberado = await lerLiberado(tx, u.tenantId, v.c.id, linha);
      const muda = this.aMudanca(d, linha, asChaves(v.c, escolhasDe(linha, liberado)), v.c.agora.dia);
      if (!muda) return { id: v.c.id, versao: linha.versao };
      if (linha.versao !== d.versao) throw conflito(DA_PASTA.mudou, 'MUDOU', { versao: linha.versao });
      const versao = await mudarLinha(tx, u, v.c.id, muda.linha);
      await anotarNaPasta(tx, u, v.c.id, muda.passo, muda.detalhe);
      await this.vez.trilha(tx, u, 'pasta_mudou', { lojaId: v.c.lojaId, id: v.c.id }, { passo: muda.passo, ...muda.detalhe });
      return { id: v.c.id, versao };
    });
  }
  private umaPorVez(d: MudarPastaDto): void {
    if ((d.de === undefined) !== (d.ate === undefined) || (d.de === null) !== (d.ate === null)) recusar('Diga os dois dias, ou nenhum.', 'DIAS_PELA_METADE');
    if (typeof d.texto === 'string' ? !d.textoDe : d.textoDe !== undefined) recusar('Mande o texto com o resumo do que você editou.', 'CORPO_INVALIDO');
    const feitas = [d.tirar, d.por, d.perguntar, d.naoPerguntar, d.de, d.texto].filter((x) => x !== undefined).length;
    if (feitas !== 1) recusar(DA_PASTA.umaPorVez, 'UMA_POR_VEZ');
  }
  /** Nulo: já está assim. */
  private aMudanca(d: MudarPastaDto, l: LinhaDaPasta, chaves: { pede: readonly Chave[]; todas: readonly Chave[] }, hoje: string): { linha: MudancaDaLinha; passo: PassoDaPasta; detalhe: Record<string, unknown> } | null {
    const sem = <T extends string>(lista: readonly T[], x: string): T[] => lista.filter((k) => k !== x);
    const mais = (lista: readonly string[], x: string): string[] => {
      if (lista.length >= DEMAIS) throw conflito(DA_PASTA.muitas, 'MUDANCAS_DEMAIS');
      return [...lista, x];
    };
    if (d.tirar !== undefined) {
      const papel = doPapel(d.tirar);
      // O que a própria pessoa pôs, e o papel não pede, volta a ser "outro papel".
      if (d.tirar === papel && l.postos.includes(papel) && !chaves.pede.includes(papel)) return { linha: { postos: sem(l.postos, papel) }, passo: 'tirou', detalhe: { chave: papel } };
      if (l.tirados.includes(d.tirar)) return null;
      if (!chaves.todas.includes(papel)) {
        if (podePor(d.tirar)) return null;
        throw conflito(DA_PASTA.naoEsta, 'NAO_ESTA_NA_PASTA');
      }
      return { linha: { tirados: mais(l.tirados, d.tirar) }, passo: 'tirou', detalhe: { chave: d.tirar } };
    }
    if (d.por !== undefined) {
      const papel = doPapel(d.por);
      if (papel === 'clientes') throw conflito(DA_PASTA.libere, 'FALTA_LIBERAR');
      if (l.tirados.includes(d.por)) return { linha: { tirados: sem(l.tirados, d.por) }, passo: 'pos', detalhe: { chave: d.por } };
      if (chaves.todas.includes(papel)) return null;
      if (d.por !== papel || !podePor(papel)) throw conflito(DA_PASTA.naoCabe, 'NAO_CABE');
      return { linha: { postos: CHAVES.filter((k) => k === papel || l.postos.includes(k)) }, passo: 'pos', detalhe: { chave: papel } };
    }
    if (d.perguntar !== undefined) return l.pediuTirar.includes(d.perguntar) ? null : { linha: { pediuTirar: mais(l.pediuTirar, d.perguntar) }, passo: 'pediu_tirar', detalhe: {} };
    if (d.naoPerguntar !== undefined) return l.pediuTirar.includes(d.naoPerguntar) ? { linha: { pediuTirar: sem(l.pediuTirar, d.naoPerguntar) }, passo: 'pediu_tirar', detalhe: { desistiu: true } } : null;
    if (d.de !== undefined) return this.osDias(d.de, d.ate ?? null, l, hoje);
    if (d.texto === null) return l.texto === null ? null : { linha: { texto: null }, passo: 'texto', detalhe: { voltou: true } };
    const texto = linhasDoPapel(d.texto);
    if (texto.length < 2) recusar(DA_PASTA.textoVazio, 'SEM_TEXTO');
    exigirQueCifre();
    return texto === l.texto && d.textoDe === l.textoDe ? null : { linha: { texto: { texto, de: d.textoDe as string } }, passo: 'texto', detalhe: {} };
  }
  private osDias(de: string | null, ate: string | null, l: LinhaDaPasta, hoje: string): { linha: MudancaDaLinha; passo: PassoDaPasta; detalhe: Record<string, unknown> } | null {
    if (de === null || ate === null) return l.dias ? { linha: { dias: null }, passo: 'dias', detalhe: {} } : null;
    if (de > ate) recusar(DA_PASTA.diasTrocados, 'DIAS_TROCADOS');
    if (ate > hoje) recusar(DA_PASTA.diasAFrente, 'DIA_A_FRENTE');
    if (diasEntre(de, ate) >= DIAS_DA_PASTA) recusar(DA_PASTA.diasDemais, 'DIAS_DEMAIS');
    return l.dias?.de === de && l.dias.ate === ate ? null : { linha: { dias: { de, ate } }, passo: 'dias', detalhe: { de, ate } };
  }
  /** A pergunta é sobre uma compra que está na conta, sem nota. */
  private async exigirACompra(u: AuthUser, unidade: string | null, id: string, compra: string, agora: Date): Promise<void> {
    const { p } = await this.soEstes(u, unidade, id, agora, () => ['notas']);
    const { notas } = p.m.fatos;
    if (notas && !veio(notas) && notas.nao === 'nao_li') throw conflito(DA_PASTA.naoLi, 'NAO_LI');
    if (!veio(notas) || !notas.v.notas.some((n) => n.id === compra && !temNota(n))) throw naoAchei(DA_PASTA.semACompra, 'COMPRA_NAO_ENCONTRADA');
  }

  // ── cada papel ──────────────────────────────────────────────────────────

  /** Só o que a gaveta ou o arquivo precisa. O que a pessoa tirou da parte do fiscal ainda se abre: ele continua à vista. */
  private async soEstes(u: AuthUser, unidade: string | null, id: string, agora: Date, quais: (chaves: readonly Chave[]) => readonly Chave[]): Promise<{ v: CasoNaVez; p: PastaMontada }> {
    const { v, linha, liberado } = await this.decidido(u, unidade, id, agora);
    return { v, p: await this.material.montar(u, unidade, v, { ...escolhasDe(linha, liberado), tirados: [] }, agora, (chaves) => quais(chaves).filter((k) => chaves.includes(k))) };
  }

  async gaveta(u: AuthUser, unidade: string | null, id: string, chave: string, agora = new Date()): Promise<GavetaDaPasta> {
    exigirLigada();
    exigirPresidente(u);
    const qual = GAVETAS.find((g) => g === chave);
    if (!qual) throw naoAchei(DA_PASTA.naoEsta, 'NAO_ESTA_NA_PASTA');
    // A conta que o fiscal faz precisa das compras e das vendas.
    const { p } = await this.soEstes(u, unidade, id, agora, () => (qual === 'notas' ? ['vendas', 'notas'] : [qual]));
    const g = p.m.chaves.includes(qual) ? aGaveta(qual, p.m, p.blocos) : null;
    if (g) return g;
    const lido = p.m.fatos[qual];
    throw lido && 'nao' in lido && lido.nao === 'nao_li' ? conflito(DA_PASTA.naoLi, 'NAO_LI') : naoAchei(DA_PASTA.naoEsta, 'NAO_ESTA_NA_PASTA');
  }

  /** `peca`: só a foto de uma das notas. */
  async papel(u: AuthUser, unidade: string | null, id: string, chave: string, peca: string | undefined, agora = new Date()): Promise<Baixado> {
    exigirLigada();
    exigirPresidente(u);
    if (!LINHA.test(chave)) throw naoAchei(DA_PASTA.naoEsta, 'NAO_ESTA_NA_PASTA');
    const { v, p } = await this.soEstes(u, unidade, id, agora, () => [doPapel(chave)]);
    const item = p.blocos.vai.find((i) => i.chave === chave && i.estado === 'vai');
    if (!item) throw naoAchei(DA_PASTA.naoEsta, 'NAO_ESTA_NA_PASTA');
    const arquivos = (await abrindo(() => p.arquivos((k) => k === chave))).filter((a) => peca === undefined || a.peca === peca);
    if (!arquivos.length) throw naoAchei(DA_PASTA.naoEsta, 'NAO_ESTA_NA_PASTA');
    if (chave === 'clientes') await this.anotarABaixa(u, unidade, v.c.id, agora, { chave });
    return umPapel(arquivos, item);
  }

  /** A pasta inteira, num arquivo só: a mesma que vai pelo link. */
  async baixar(u: AuthUser, unidade: string | null, id: string, agora = new Date()): Promise<Baixado> {
    exigirLigada();
    exigirPresidente(u);
    const { v, p, texto } = await this.ler(u, unidade, id, agora);
    const bytes = emUmSo(await abrindo(async () => asPecas(p.m, p.blocos, texto, await p.arquivos())));
    await this.anotarABaixa(u, unidade, v.c.id, agora, {});
    return { bytes, nome: nomeDaPasta(p.m), mime: ZIP };
  }
  private anotarABaixa(u: AuthUser, unidade: string | null, id: string, agora: Date, detalhe: { chave?: string }): Promise<void> {
    return this.vez.naVez(u, unidade, id, agora, async (tx, v) => {
      await anotarNaPasta(tx, u, v.c.id, 'baixou', detalhe);
      await this.vez.trilha(tx, u, 'pasta_baixou', { lojaId: v.c.lojaId, id: v.c.id }, detalhe);
    });
  }

  // ── a cópia do que saiu ─────────────────────────────────────────────────

  private async oEnvio(u: AuthUser, unidade: string | null, id: string, envio: string, agora: Date): Promise<{ v: CasoNaVez; e: EnvioLido }> {
    const v = await this.vez.olhar(u, unidade, id, agora);
    const e = UUID.test(envio) ? (await lerEnvios(this.db, u.tenantId, v.c.id)).find((x) => x.id === envio.toLowerCase()) : null;
    if (!e) throw naoAchei(DA_PASTA.semEnvio, 'ENVIO_NAO_ENCONTRADO');
    return { v, e };
  }
  async envio(u: AuthUser, unidade: string | null, id: string, envio: string, agora = new Date()) {
    exigirLigada();
    exigirPresidente(u);
    const { v, e } = await this.oEnvio(u, unidade, id, envio, agora);
    return {
      id: e.id, nomes: e.nomes, soONovo: e.soONovo, papeis: e.papeis, texto: (await oTextoQueFoi(this.db, u.tenantId, v.c.id, e.id)) ?? '',
      arquivo: e.arquivo && { nome: e.arquivo.nome, bytes: e.arquivo.bytes, sha256: e.arquivo.sha256, abre: e.arquivo.temConteudo, pecas: e.arquivo.pecas },
    };
  }
  /** O mesmo arquivo que foi, byte a byte, enquanto o prazo do link não passa. */
  async copia(u: AuthUser, unidade: string | null, id: string, envio: string, agora = new Date()): Promise<Baixado> {
    exigirLigada();
    exigirPresidente(u);
    const { v, e } = await this.oEnvio(u, unidade, id, envio, agora);
    const bytes = e.arquivo?.temConteudo ? await abrirArquivoDoPapel(this.db, u.tenantId, e.arquivo.id) : null;
    if (!bytes || !e.arquivo) throw naoAchei(DA_PASTA.semCopia, 'SEM_A_COPIA');
    await this.anotarABaixa(u, unidade, v.c.id, agora, {});
    return { bytes, nome: e.arquivo.nome, mime: ZIP };
  }
}

/** Por que não dá para mandar agora, com o lugar onde se acerta. */
function oQueImpede({ impede }: ParaQuem, recebe: ReturnType<typeof quemRecebe>): NonNullable<PastaNaTela['envio']>['impede'] {
  if (!impede) return null;
  if (impede.code === 'PACOTE_INDISPONIVEL') return { ...impede, frase: DA_PASTA.semOPacote, onde: null };
  const { texto, rota } = recebe === 'advogado' ? ONDE_FICA_O_ADVOGADO : QUEM_RECEBE;
  return { ...impede, onde: impede.code === 'SEM_QUEM_RECEBA' || impede.code === 'SEM_ADVOGADO' ? { texto, rota } : null };
}
