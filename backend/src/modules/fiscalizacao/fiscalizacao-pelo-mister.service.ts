import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { naLoja } from '../dados-da-loja/dados.frases';
import { CasosLeituraService, type CasoAberto, type LinhaDaLista, type ListaDoGerente, type ListaDoPresidente, type PontoNaTela } from './casos-leitura.service';
import {
  acharPelasPalavras, anotacaoDitada, fotoDita, orgaoDoDitado, orientacaoDitada, qualCompraDita, qualPapelDito, qualPontoDito, tarefasDitadas, TEXTOS_DO_FISCAL_DITADO, visitaDitada, type AnotacaoDitada,
  type OrientacaoDitada, type PerguntaDoFiscal, type VisitaDitada,
} from './ditado-do-fiscal';
import {
  abriu, anotou, deuComoFeito, DO_PRESIDENTE, minhaParteNaConversa, mostrarNaConversa, naoEDele, ONDE_FICA, oQueFazerNaConversa, orientou, pagarNaConversa, papeisNaConversa, papelNaConversa, PAPEL_DEIXADO,
  passou, pastaNaConversa, perguntou, visitasNaConversa, vouAbrir, vouAnotar, vouDarComoFeito, vouOrientar, vouPassar, vouPerguntar, type VouFazer,
} from './fiscalizacao-na-conversa';
import { conflito, ehPresidente, emUmaLinha, exigirDaLoja, exigirLigada, exigirPresidente, lojasVisiveis } from './fiscalizacao.comum';
import { NOME_DO_ORGAO, type Orgao } from './fiscalizacao.regras';
import { PapeisParaMostrarService, type MostrarNaTela } from './mostrar.service';
import { PapeisDoFiscalService } from './papeis.service';
import type { ItemSo } from './pasta.itens';
import { PastaService } from './pasta.service';
import { PontosDaLojaService } from './pontos.service';
import { VisitasService, type VisitaNaTela, type VisitasNaTela } from './visitas.service';

const TELA = '/vencimentos?parte=fiscalizacao';
const doPapel = (id: string): string => `${TELA}&abrir=${id}`;
const daPasta = (id: string): string => `${TELA}&pasta=${id}`;
const daVisita = (id: string): string => `${TELA}&visita=${id}`;

/** `rota`: a parte da tela que o link abre. `ok` falso: `dados.erro` diz por quê. */
export interface NaConversa {
  ok: boolean;
  dados: Record<string, unknown>;
  rota: string | null;
}
const sim = (dados: Record<string, unknown>, rota: string | null): NaConversa => ({ ok: true, dados, rota });
const nao = (erro: string): NaConversa => ({ ok: false, dados: { erro }, rota: null });

/** O que se vai fazer, conferido: o que a mensagem mostra, e o que o toque grava (`ditado`). `alvo`: uma ação igual que ainda espera resposta é a mesma. */
export type Pronto<T> = VouFazer & { lojaId: string; ditado: T; alvo: string };
export type Recusa = { erro: string; doPresidente?: true };
type OuErro<T> = T | Recusa;
type Endereco = (rota: string) => string;
type Falas = readonly string[];

export type AbrirVisita = VisitaDitada;
/** `antes`: o que a visita dizia quando a mensagem saiu. Se alguém mudou na tela no meio, o toque não passa por cima (V125). */
export interface AnotarVisita extends AnotacaoDitada { visita: string; antes: { nome: string | null; matricula: string | null } }
/** `visita` nula: ninguém abriu, e o mesmo toque abre e termina. */
export interface SoOrientou { visita: string | null; orgao: Orgao; pediu: string[]; ate: string | null }
export interface PassarALoja { caso: string; pediu: string[]; ate: string }
/** `caso` só vem do presidente: a gerência não conhece o número dele (QF-11). */
export interface DarComoFeito { ponto: string; caso: string | null; dia: string; foto: number | null }
export interface PerguntarNaPasta { caso: string; quem: string; compras: string[] }

const T = {
  qualLoja: 'Falta saber de qual loja. Pergunte e mande o nome em loja.',
  semVisita: 'Não há visita de fiscal aberta nesta loja. Se ele está aí agora, siga por visita_do_fiscal_abrir. Se já foi embora e só orientou, por visita_do_fiscal_orientou.',
  semPapel: 'Nenhum papel de fiscal guardado. Se chegou um, peça a foto de cada página.',
  naoAchei: 'Não achei esse papel. Diga os que há e pergunte qual é.',
  faltaConferir: 'O presidente ainda não conferiu este papel. Antes de passar qualquer coisa, ele confere e guarda, na tela.',
  naoPassa: 'Este papel já está encerrado: não dá mais para passar tarefa por ele.',
  nadaArrumar: 'Não há nada na lista da loja para dar como feito.',
  semCompra: 'Não há compra sem nota nesta pasta. Se a pergunta é outra, a pessoa escreve no texto, na tela.',
  aLojaResponde: 'Este papel é a própria loja que responde: não há a quem escrever a pergunta. O texto se muda na tela.',
  pedeFoto: 'A empresa pede foto para dar uma tarefa como feita. Peça a foto de como ficou nesta conversa, e proponha de novo com o número dela.',
  mudou: 'Alguém anotou outro nome ou outra matrícula nesta visita depois que eu perguntei. Nada foi gravado: confira na tela.',
  acabou: 'Esta visita já acabou. Nada foi anotado.',
} as const;
export { T as RECUSAS_NA_CONVERSA };

/**
 * QUANDO O FISCAL CHEGA, NA CONVERSA COM O MISTER (fase QF4). É a única porta dele para esta área: lê pelas contas da tela e grava pelos serviços dela, com a pessoa que
 * está falando, a loja dela e as mesmas recusas. Mandar a pasta, liberar dado de cliente, anotar o protocolo e a decisão são só na tela.
 *
 * O gerente nunca recebe daqui nada do papel, do valor nem da defesa (QF-11): a lista dele já nasce sem isso, e nenhuma função daqui abre o papel para ele.
 */
@Injectable()
export class FiscalizacaoPeloMisterService {
  private readonly log = new Logger('FiscalizacaoPeloMister');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly casos: CasosLeituraService,
    private readonly visitas: VisitasService,
    private readonly mostrar: PapeisParaMostrarService,
    private readonly pontos: PontosDaLojaService,
    private readonly papeis: PapeisDoFiscalService,
    private readonly pasta: PastaService,
  ) {}

  // ─── A pergunta ──────────────────────────────────────────────────────────

  /** O que fazer com o fiscal ao lado: não é dado de ninguém, e responde mesmo se o resto não for lido. */
  oQueFazer(orgao: Orgao | null): NaConversa {
    return sim(oQueFazerNaConversa(orgao), TELA);
  }

  async consultar(u: AuthUser, unidade: string | null, q: PerguntaDoFiscal, agora = new Date()): Promise<NaConversa> {
    try {
      exigirLigada();
      exigirDaLoja(u);
      if (q.assunto === 'agora') return await this.agoraNaLoja(u, unidade, q.orgao, agora);
      const l = await this.casos.listar(u, unidade, {}, agora);
      if (l.papel === 'gerente') return sim(q.assunto === 'minha_parte' ? minhaParteNaConversa(l) : naoEDele(l), TELA);
      if (q.assunto === 'pagar') return await this.antesDePagar(u, unidade, l, q, agora);
      if (q.assunto === 'pasta') return await this.aPasta(u, unidade, l, q, agora);
      return await this.osPapeis(u, unidade, l, q, agora);
    } catch (e) {
      return nao(aRecusa(e).erro);
    }
  }

  private async agoraNaLoja(u: AuthUser, unidade: string | null, orgao: Orgao | null, agora: Date): Promise<NaConversa> {
    let v: VisitasNaTela;
    try {
      v = await this.visitas.ver(u, unidade, agora);
    } catch (e) {
      // Com o fiscal ao lado, a resposta nunca fica vazia.
      if (e instanceof HttpException) throw e;
      this.log.error(`Não li as visitas abertas para a conversa: ${emUmaLinha(e)}`);
      return sim({ ...oQueFazerNaConversa(orgao), naoLi: 'As visitas e os papéis para mostrar não foram lidos agora. Diga para abrir a tela.' }, TELA);
    }
    const { uma, qual } = aDeAgora(v.visitas, orgao);
    const lojaId = uma?.lojaId ?? (v.lojas.length === 1 ? v.lojas[0].id : null);
    const mostrar = qual && lojaId ? await this.paraMostrar(u, lojaId, qual, agora) : null;
    return sim({ ...oQueFazerNaConversa(qual, v.lembrarFotos), ...visitasNaConversa(v), ...(mostrar ? mostrarNaConversa(mostrar) : {}) }, uma ? daVisita(uma.id) : TELA);
  }
  /** Nulo: não deu para ler agora. A visita segue sem ele. */
  private async paraMostrar(u: AuthUser, lojaId: string, orgao: Orgao, agora: Date): Promise<MostrarNaTela | null> {
    try {
      return await this.mostrar.listar(u, lojaId, { orgao, lojaId }, agora);
    } catch (e) {
      this.log.error(`Não li os papéis para mostrar, na conversa: ${emUmaLinha(e)}`);
      return null;
    }
  }

  private async osPapeis(u: AuthUser, unidade: string | null, l: ListaDoPresidente, q: PerguntaDoFiscal, agora: Date): Promise<NaConversa> {
    const qual = qualSeAbre(l.itens, q);
    if (!qual) return sim(papeisNaConversa(l), TELA);
    if ('erro' in qual) return nao(qual.erro);
    const c = await this.casos.abrir(u, unidade, qual.papel.id, agora);
    return sim({ ...papelNaConversa(c), ...(l.itens.length > 1 ? { outrosPapeis: l.itens.length - 1 } : {}) }, c.pasta === 'texto' ? daPasta(c.id) : doPapel(c.id));
  }

  private async antesDePagar(u: AuthUser, unidade: string | null, l: ListaDoPresidente, q: PerguntaDoFiscal, agora: Date): Promise<NaConversa> {
    const dito = q.papel || q.orgao ? qualPapel(l.itens, q.papel, q.orgao) : null;
    if (dito && 'erro' in dito) return nao(dito.erro);
    const vivos = l.itens.filter((x) => x.papel === 'papel' && x.situacao !== 'fim').slice(0, 8);
    const abertos: CasoAberto[] = [];
    for (const x of dito ? [dito.papel] : vivos) abertos.push(await this.casos.abrir(u, unidade, x.id, agora));
    const um = oDaMulta(abertos);
    return 'erro' in um ? nao(um.erro) : sim(pagarNaConversa(um.c), doPapel(um.c.id));
  }

  private async aPasta(u: AuthUser, unidade: string | null, l: ListaDoPresidente, q: PerguntaDoFiscal, agora: Date): Promise<NaConversa> {
    const qual = qualPapel(comPasta(l.itens), q.papel, q.orgao);
    if ('erro' in qual) return nao(qual.erro);
    const p = await this.pasta.ver(u, unidade, qual.papel.id, agora);
    return sim(pastaNaConversa(p), daPasta(p.id));
  }

  // ─── "O fiscal está aqui" ────────────────────────────────────────────────

  async prepararAbrir(u: AuthUser, unidade: string | null, ditado: unknown, falas: Falas, agora = new Date()): Promise<OuErro<Pronto<AbrirVisita>>> {
    return this.conferindo(u, async () => {
      const d = visitaDitada(ditado, falas);
      if ('erro' in d) return d;
      const v = await this.visitas.ver(u, unidade, agora);
      const loja = v.lojas.length === 1 ? v.lojas[0] : null;
      if (!loja) return { erro: T.qualLoja };
      const ja = v.visitas.find((x) => x.lojaId === loja.id && x.orgao === d.visita.orgao);
      if (ja) return { erro: `Já há uma visita aberta deste órgão: ${ja.faixas.olhando.titulo}. O que a pessoa contou agora entra nela, por visita_do_fiscal_anotar.` };
      return { lojaId: loja.id, ditado: d.visita, alvo: `${loja.id}:${d.visita.orgao}`, ...vouAbrir(d.visita, loja.nome, ehPresidente(u)) };
    });
  }

  /** O toque: a visita primeiro, que é o que avisa o presidente, e então o nome. Aberta, a pessoa nunca ouve que "não deu". */
  async abrir(u: AuthUser, lojaId: string, d: AbrirVisita, chave: string, endereco: Endereco, agora = new Date()): Promise<string> {
    const { id, jaEstava } = await this.visitas.comecar(u, lojaId, { chave, orgao: d.orgao, lojaId });
    let naoAnotei: string | null = null;
    const antes = await this.aVisita(u, lojaId, id, agora);
    if (!antes) throw conflito(T.acabou, 'VISITA_ACABOU');
    // Só o que está em branco: outra pessoa pode ter anotado primeiro, na tela.
    const falta = { ...(d.nome && !antes.fiscal?.nome ? { nome: d.nome } : {}), ...(d.matricula && !antes.fiscal?.matricula ? { matricula: d.matricula } : {}) };
    if (Object.keys(falta).length) {
      try {
        await this.visitas.fiscal(u, lojaId, id, { ...falta, versao: antes.versao });
      } catch (e) {
        naoAnotei = e instanceof HttpException ? oMotivo(e) : 'Algo falhou no meio. Confira na tela.';
        this.log.warn(`a visita foi aberta pelo Mister, e o nome do fiscal não entrou (${codigoDe(e) ?? emUmaLinha(e)})`);
      }
    }
    const mostrar = await this.paraMostrar(u, lojaId, d.orgao, agora);
    return abriu(antes, { presidente: ehPresidente(u), jaEstava, mostrar, nomeAnotado: Object.keys(falta).length > 0 && !naoAnotei, naoAnotei, aqui: endereco(daVisita(id)) });
  }
  private async aVisita(u: AuthUser, lojaId: string, id: string, agora: Date): Promise<VisitaNaTela | undefined> {
    return (await this.visitas.ver(u, lojaId, agora)).visitas.find((x) => x.id === id);
  }

  // ─── O que se anota numa visita aberta ───────────────────────────────────

  async prepararAnotar(u: AuthUser, unidade: string | null, ditado: unknown, falas: Falas, agora = new Date()): Promise<OuErro<Pronto<AnotarVisita>>> {
    return this.conferindo(u, async () => {
      const d = anotacaoDitada(ditado, falas);
      if ('erro' in d) return d;
      const q = qualVisita((await this.visitas.ver(u, unidade, agora)).visitas, orgaoDoDitado(ditado));
      if ('erro' in q) return q;
      return q.visita ? anotarNela(q.visita, d.anotacao) : { erro: T.semVisita };
    });
  }

  async anotar(u: AuthUser, lojaId: string, d: AnotarVisita, chave: string, endereco: Endereco, agora = new Date()): Promise<string> {
    const v = await this.aVisita(u, lojaId, d.visita, agora);
    if (!v) throw conflito(T.acabou, 'VISITA_ACABOU');
    const mudou = (campo: 'nome' | 'matricula'): boolean => !!d[campo] && (v.fiscal?.[campo] ?? null) !== d.antes[campo] && v.fiscal?.[campo] !== d[campo];
    if (mudou('nome') || mudou('matricula')) throw conflito(T.mudou, 'MUDOU');
    const feitas: string[] = [];
    let versao = v.versao;
    try {
      if (d.nome || d.matricula) {
        ({ versao } = await this.visitas.fiscal(u, lojaId, d.visita, { versao, ...(d.nome ? { nome: d.nome } : {}), ...(d.matricula ? { matricula: d.matricula } : {}) }));
        feitas.push('fiscal');
      }
      if (d.perguntou) {
        await this.visitas.pergunta(u, lojaId, d.visita, { chave, texto: d.perguntou });
        feitas.push('pergunta');
      }
      if (d.saiu) {
        await this.visitas.saiu(u, lojaId, d.visita, { versao, saiu: true });
        feitas.push('saiu');
      }
    } catch (e) {
      // O que já entrou, entrou: a pessoa ouve o que ficou e o que não.
      if (!feitas.length || !(e instanceof HttpException)) throw e;
      return anotou(d, feitas, oMotivo(e), endereco(daVisita(d.visita)));
    }
    return anotou(d, feitas, null, endereco(daVisita(d.visita)));
  }

  // ─── "Só olhou e foi embora" ─────────────────────────────────────────────

  async prepararOrientou(u: AuthUser, unidade: string | null, ditado: unknown, falas: Falas, agora = new Date()): Promise<OuErro<Pronto<SoOrientou>>> {
    return this.conferindo(u, async () => {
      const l = await this.visitas.ver(u, unidade, agora);
      const q = qualVisita(l.visitas, orgaoDoDitado(ditado));
      if ('erro' in q) return q;
      const loja = q.visita ? l.lojas.find((x) => x.id === q.visita!.lojaId) : l.lojas.length === 1 ? l.lojas[0] : undefined;
      if (!loja) return { erro: T.qualLoja };
      const d = orientacaoDitada(ditado, falas, loja.hoje);
      return 'erro' in d ? d : soOrientouNaLoja(q.visita, d.orientacao, loja);
    });
  }

  /** O toque repetido entra na mesma visita: a chave é a mesma, e a que já terminou assim responde o que há. */
  async orientou(u: AuthUser, lojaId: string, d: SoOrientou, chave: string, endereco: Endereco, agora = new Date()): Promise<string> {
    const de = d.visita ? { id: d.visita, versao: (await this.aVisita(u, lojaId, d.visita, agora))?.versao ?? 1 } : await this.visitas.comecar(u, lojaId, { chave, orgao: d.orgao, lojaId });
    await this.visitas.orientou(u, lojaId, de.id, { versao: de.versao, ...(d.pediu.length ? { texto: d.pediu.join('\n'), ate: d.ate ?? undefined } : {}) }, agora);
    return orientou(d, await this.hojeNa(u, lojaId, agora), endereco(TELA));
  }

  // ─── O que a loja arruma ─────────────────────────────────────────────────

  async prepararPassar(u: AuthUser, unidade: string | null, ditado: unknown, falas: Falas, agora = new Date()): Promise<OuErro<Pronto<PassarALoja>>> {
    return this.conferindo(u, async () => {
      const qual = await this.doPresidente(u, unidade, ditado, agora, (l) => l.itens.filter((x) => x.situacao !== 'fim'));
      if ('erro' in qual) return qual;
      const c = await this.casos.abrir(u, unidade, qual.papel.id, agora);
      if (!c.acoes.includes('ponto')) return { erro: c.papel === 'na_caixa' ? T.faltaConferir : T.naoPassa };
      const d = tarefasDitadas(ditado, falas, c.agora.dia);
      return 'erro' in d ? d : passarALoja(qual.papel, d, c.agora.dia);
    });
  }
  async passar(u: AuthUser, lojaId: string, d: PassarALoja, chave: string, endereco: Endereco, agora = new Date()): Promise<string> {
    const { novos } = await this.pontos.criar(u, lojaId, d.caso, { chave, texto: d.pediu.join('\n'), ate: d.ate }, agora);
    return passou(novos, d.ate, await this.hojeNa(u, lojaId, agora), endereco(doPapel(d.caso)));
  }

  async prepararFeito(u: AuthUser, unidade: string | null, ditado: unknown, agora = new Date()): Promise<OuErro<Pronto<DarComoFeito>>> {
    return this.conferindo(u, async () => qualFicouPronto(ditado, await this.osPontos(u, unidade, agora)));
  }
  /** `arquivo` nulo: sem foto. */
  async darComoFeito(u: AuthUser, lojaId: string, d: DarComoFeito, arquivo: Buffer | null, endereco: Endereco, agora = new Date()): Promise<string> {
    await this.pontos.feito(u, lojaId, d.ponto, { dia: d.dia }, arquivo ? { buffer: arquivo } : undefined, agora);
    const meus = d.caso ? (await this.casos.abrir(u, lojaId, d.caso, agora)).pontos : (await this.osPontos(u, lojaId, agora)).map((x) => x.ponto);
    return deuComoFeito(!!arquivo, meus.filter((p) => !p.feito).length, endereco(d.caso ? doPapel(d.caso) : TELA));
  }
  /** O que esta pessoa pode dar como feito. O presidente abre cada papel; a gerência só tem a lista dela, sem o número do caso. */
  private async osPontos(u: AuthUser, unidade: string | null, agora: Date): Promise<PontoParaFazer[]> {
    const l = await this.casos.listar(u, unidade, {}, agora);
    if (l.papel === 'gerente') return daGerencia(l);
    const todos: PontoParaFazer[] = [];
    for (const x of l.itens.filter((i) => i.papel !== 'na_caixa' && i.situacao !== 'fim').slice(0, 12)) {
      const c = await this.casos.abrir(u, unidade, x.id, agora);
      todos.push(...c.pontos.map((ponto) => ({ ponto, lojaId: c.lojaId, loja: c.loja, hoje: c.agora.dia, caso: c.id, pedeFoto: c.pedeFoto })));
    }
    return todos;
  }

  /** As coisas para arrumar que a foto desta conversa pode mostrar. Falhou a leitura: nenhuma, e a foto segue como sempre. */
  async aFotoServe(u: AuthUser, unidade: string | null, agora = new Date()): Promise<PontoNaTela[]> {
    try {
      exigirLigada();
      exigirDaLoja(u);
      return (await this.osPontos(u, unidade, agora)).map((x) => x.ponto).filter((p) => !p.feito || p.semFoto);
    } catch (e) {
      if (!(e instanceof HttpException)) this.log.error(`Não li a lista da loja para a foto da conversa: ${emUmaLinha(e)}`);
      return [];
    }
  }

  // ─── O papel que o fiscal deixou ─────────────────────────────────────────

  /**
   * A foto do papel já foi para a caixa do presidente, pela porta do leitor. Com uma visita aberta na loja, ela é a que ele deixou: a visita acaba, e o papel fica com o
   * dia, a hora e o órgão dela. Devolve o que se diz a quem mandou. Nulo: a foto não é de um papel de fiscal, e a conversa segue como sempre.
   */
  async oPapelDaVisita(u: AuthUser, lojaId: string, hash: string, agora = new Date()): Promise<string | null> {
    try {
      exigirLigada();
      exigirDaLoja(u);
      return (await this.papeis.daVisitaPelaFoto(u, lojaId, hash, agora)) ? PAPEL_DEIXADO : null;
    } catch (e) {
      // O papel já está com o presidente: ele diz na tela o dia em que chegou.
      this.log.warn(`o papel mandado pela conversa não foi ligado à visita (${codigoDe(e) ?? emUmaLinha(e)})`);
      return null;
    }
  }

  // ─── A pergunta a quem responde ──────────────────────────────────────────

  async prepararPergunta(u: AuthUser, unidade: string | null, ditado: unknown, agora = new Date()): Promise<OuErro<Pronto<PerguntarNaPasta>>> {
    return this.conferindo(u, async () => {
      const qual = await this.doPresidente(u, unidade, ditado, agora, (l) => comPasta(l.itens));
      if ('erro' in qual) return qual;
      const p = await this.pasta.ver(u, unidade, qual.papel.id, agora);
      return perguntarSobre(qual.papel, p.recebe?.nome ?? null, p.so, qualCompraDita(ditado));
    });
  }
  /** Uma mudança por compra, cada uma com a versão que a de antes devolveu. A que já está escrita não muda nada. */
  async perguntar(u: AuthUser, lojaId: string, d: PerguntarNaPasta, endereco: Endereco, agora = new Date()): Promise<string> {
    let { versao } = await this.pasta.ver(u, lojaId, d.caso, agora);
    for (const compra of d.compras) ({ versao } = await this.pasta.mudar(u, lojaId, d.caso, { versao, perguntar: compra }, agora));
    return perguntou(d.quem, d.compras.length, endereco(daPasta(d.caso)));
  }

  // ─── Por dentro ──────────────────────────────────────────────────────────

  /** O dia de hoje no relógio desta loja. */
  private async hojeNa(u: AuthUser, lojaId: string, agora: Date): Promise<string> {
    const [loja] = await lojasVisiveis(this.db, u, lojaId);
    return naLoja(agora, loja?.fuso ?? null).dia;
  }
  private async conferindo<R>(u: AuthUser, fazer: () => Promise<OuErro<R>>): Promise<OuErro<R>> {
    try {
      exigirLigada();
      exigirDaLoja(u);
      return await fazer();
    } catch (e) {
      return aRecusa(e);
    }
  }
  /** O papel de que o presidente fala. A gerência ouve de quem ele é, e nada mais. */
  private async doPresidente(u: AuthUser, unidade: string | null, ditado: unknown, agora: Date, dos: (l: ListaDoPresidente) => LinhaDaLista[]): Promise<OuErro<{ papel: LinhaDaLista }>> {
    if (!ehPresidente(u)) return { erro: DO_PRESIDENTE, doPresidente: true };
    exigirPresidente(u);
    return qualPapel(dos((await this.casos.listar(u, unidade, {}, agora)) as ListaDoPresidente), qualPapelDito(ditado), orgaoDoDitado(ditado));
  }
}

// ─── O que se escolhe com o que já foi lido ──────────────────────────────────
// Sem banco: a conversa e a avaliação do Mister usam as mesmas (V74).

const quais = (l: readonly string[]): string => l.slice(0, 8).join('; ');
export const comPasta = (l: readonly LinhaDaLista[]): LinhaDaLista[] => l.filter((x) => x.papel === 'papel' && x.situacao !== 'fim');
const seChama = (x: LinhaDaLista): string => `${x.orgao} ${x.que} ${x.assunto ?? ''} ${x.loja}`;

/** O papel de que se fala, entre os que a pessoa vê. */
export function qualPapel(itens: readonly LinhaDaLista[], dito: string, orgao: Orgao | null): OuErro<{ papel: LinhaDaLista }> {
  if (!itens.length) return { erro: T.semPapel };
  const a = acharPelasPalavras([dito, orgao ? NOME_DO_ORGAO[orgao] : ''].join(' '), itens, seChama);
  if ('x' in a) return { papel: a.x };
  const osQueHa = quais(('varios' in a ? a.varios : itens).map((x) => `${x.orgao}, ${x.que}, ${x.loja}`));
  return { erro: 'varios' in a ? `Há mais de um papel assim: ${osQueHa}. Pergunte qual é e mande as palavras dele.` : `${T.naoAchei} Os que há: ${osQueHa}.` };
}

/** O papel que a pergunta quer aberto: o que ela diz ou, sem dizer, o único que ainda corre. Nulo: são todos, e vale a lista. */
export function qualSeAbre(itens: readonly LinhaDaLista[], q: Pick<PerguntaDoFiscal, 'papel' | 'orgao'>): OuErro<{ papel: LinhaDaLista }> | null {
  if (q.papel || q.orgao) return qualPapel(itens, q.papel, q.orgao);
  const [um, outro] = itens.filter((x) => x.situacao !== 'fim');
  return um && !outro ? { papel: um } : null;
}
/** "Prefiro pagar logo", sem dizer qual: o que tem multa esperando. Sem nenhum, o único papel que há. */
export function oDaMulta<C extends { titulo: string; sub: string; antesDePagar: unknown }>(abertos: readonly C[]): OuErro<{ c: C }> {
  const comMulta = abertos.filter((c) => c.antesDePagar);
  const servem = comMulta.length ? comMulta : abertos;
  if (!servem.length) return { erro: T.semPapel };
  if (servem.length === 1) return { c: servem[0] };
  return { erro: `Há mais de um papel: ${quais(servem.map((c) => `${c.titulo}, ${c.sub}`))}. Pergunte de qual a pessoa fala e mande em qualPapelDoFiscal.` };
}

/** Com o fiscal ao lado: a visita aberta, se é uma só, e de onde ele é. */
export function aDeAgora(abertas: readonly VisitaNaTela[], orgao: Orgao | null): { uma: VisitaNaTela | null; qual: Orgao | null } {
  const [aberta, outra] = abertas.filter((x) => !orgao || x.orgao === orgao);
  const uma = aberta && !outra ? aberta : null;
  return { uma, qual: orgao ?? uma?.orgao ?? null };
}
/** A visita aberta de que se fala. Nula: não há nenhuma. */
export function qualVisita(abertas: readonly VisitaNaTela[], orgao: Orgao | null): OuErro<{ visita: VisitaNaTela | null }> {
  const l = orgao ? abertas.filter((x) => x.orgao === orgao) : abertas;
  if (l.length < 2) return { visita: l[0] ?? null };
  return { erro: `Há mais de uma visita aberta: ${quais(l.map((x) => `${x.quem}, na ${x.loja}`))}. Pergunte de qual a pessoa fala e mande o orgao ou a loja.` };
}

/** Só o que ainda não está lá. */
export function anotarNela(v: VisitaNaTela, a: AnotacaoDitada): OuErro<Pronto<AnotarVisita>> {
  const antes = { nome: v.fiscal?.nome ?? null, matricula: v.fiscal?.matricula ?? null };
  const novo: AnotacaoDitada = {
    nome: a.nome === antes.nome ? null : a.nome, matricula: a.matricula === antes.matricula ? null : a.matricula,
    perguntou: v.perguntas.some((p) => p.texto === a.perguntou) ? null : a.perguntou, saiu: a.saiu && !v.saiu,
  };
  if (!novo.nome && !novo.matricula && !novo.perguntou && !novo.saiu) return { erro: 'Isso já está anotado na visita. Diga isso, e o que ainda falta, se faltar.' };
  return { lojaId: v.lojaId, ditado: { visita: v.id, ...novo, antes }, alvo: `${v.id}:${JSON.stringify(novo)}`, ...vouAnotar(v, novo) };
}

export function soOrientouNaLoja(v: VisitaNaTela | null, o: OrientacaoDitada, loja: { id: string; nome: string; hoje: string }): OuErro<Pronto<SoOrientou>> {
  const orgao = v?.orgao ?? o.orgao;
  if (!orgao) return { erro: TEXTOS_DO_FISCAL_DITADO.orgao };
  const d = { visita: v?.id ?? null, orgao, pediu: o.pediu, ate: o.ate };
  return { lojaId: loja.id, ditado: d, alvo: `${loja.id}:${JSON.stringify(d)}`, ...vouOrientar({ ...o, orgao }, loja.nome, loja.hoje) };
}

export const passarALoja = (p: LinhaDaLista, d: { pediu: string[]; ate: string }, hoje: string): Pronto<PassarALoja> => ({
  lojaId: p.lojaId, ditado: { caso: p.id, ...d }, alvo: `${p.id}:${JSON.stringify(d)}`, ...vouPassar(p, d.pediu, d.ate, hoje),
});

/** Um ponto da lista da loja, com o que a gravação precisa. */
export interface PontoParaFazer { ponto: PontoNaTela; lojaId: string; loja: string; hoje: string; caso: string | null; pedeFoto: boolean }
export const daGerencia = (l: ListaDoGerente): PontoParaFazer[] => {
  const [loja] = l.lojas;
  return loja ? l.pontos.map((ponto) => ({ ponto, lojaId: loja.id, loja: loja.nome, hoje: loja.hoje, caso: null, pedeFoto: l.pedeFoto })) : [];
};
/** O que ficou pronto, entre o que ainda falta; ou, com a foto na mão, o que está feito sem foto. */
export function qualFicouPronto(ditado: unknown, todos: readonly PontoParaFazer[]): OuErro<Pronto<DarComoFeito>> {
  const foto = fotoDita(ditado);
  const servem = todos.filter((x) => !x.ponto.feito || (foto !== null && x.ponto.semFoto));
  if (!servem.length) return { erro: T.nadaArrumar };
  const a = acharPelasPalavras(qualPontoDito(ditado), servem, (x) => `${x.ponto.texto} ${x.loja}`);
  if (!('x' in a)) {
    const lista = quais(('varios' in a ? a.varios : servem).map((x) => `"${x.ponto.texto}"${x.caso ? `, na ${x.loja}` : ''}`));
    return { erro: `${'varios' in a ? 'Há mais de uma coisa assim' : 'Não achei isso na lista. O que falta'}: ${lista}. Pergunte qual ficou pronta e mande em oQueFicouPronto.` };
  }
  const { ponto, lojaId, caso, hoje, pedeFoto } = a.x;
  if (pedeFoto && foto === null && !ponto.fotos.some((f) => f.tipo === 'depois')) return { erro: T.pedeFoto };
  return { lojaId, ditado: { ponto: ponto.id, caso, dia: hoje, foto }, alvo: `${ponto.id}:${foto ?? ''}`, ...vouDarComoFeito(ponto, foto, ponto.feito) };
}

const SEM_NOTA = 'sem_nota:';
/** A compra sem nota de que a pessoa fala vira a pergunta a quem responde. Nada sai da conta. `todas`: ela falou de todas. */
export function perguntarSobre(p: LinhaDaLista, quem: string | null, so: readonly ItemSo[], dito: string): OuErro<Pronto<PerguntarNaPasta>> {
  if (!quem) return { erro: T.aLojaResponde };
  const compras = so.filter((i) => i.chave.startsWith(SEM_NOTA));
  if (!compras.length) return { erro: T.semCompra };
  const a = /^tod[oa]s\b/i.test(dito) ? { todas: true as const } : acharPelasPalavras(dito, compras, (i) => `${i.nome} ${i.sub}`);
  const delas = 'todas' in a ? [...compras] : 'x' in a ? [a.x] : null;
  if (!delas) {
    const ha = 'varios' in a ? a.varios : compras;
    return { erro: `Há mais de uma compra sem nota, ou não achei essa: ${quais(ha.map((i) => i.nome))}. Pergunte qual, ou se são todas, e mande em compra.` };
  }
  const ids = delas.map((i) => i.chave.slice(SEM_NOTA.length));
  return { lojaId: p.lojaId, ditado: { caso: p.id, quem, compras: ids }, alvo: `${p.id}:${ids.join(',')}`, ...vouPerguntar(p, quem, delas.map((i) => i.nome)) };
}

const codigoDe = (e: unknown): string | undefined => {
  const r = e instanceof HttpException ? e.getResponse() : null;
  return r && typeof r === 'object' ? (r as { code?: string }).code : undefined;
};
/** O motivo da recusa, como a tela o diz. */
const oMotivo = (e: HttpException): string => {
  const r = e.getResponse() as { message?: unknown } | string;
  return String((typeof r === 'string' ? r : r?.message) ?? e.message).slice(0, 260);
};
/** A recusa volta com o motivo; a falha de verdade sobe. */
function aRecusa(e: unknown): Recusa {
  if (!(e instanceof HttpException)) throw e;
  return codigoDe(e) === 'ESCOLHA_A_LOJA' ? { erro: T.qualLoja } : { erro: oMotivo(e), ...(codigoDe(e) === 'SO_PRESIDENTE' ? { doPresidente: true as const } : {}) };
}
