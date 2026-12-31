import { HttpException, Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { caixa90DiasLigado } from '../../common/caixa-90-dias';
import { contratosDaLojaLigado } from '../../common/contratos-da-loja';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { Caixa90DiasService } from '../caixa-90-dias/caixa-90-dias.service';
import { aFraseDaRecusa, type LinkDaTela } from '../manutencao-nuvem/mister/manutencao-pelo-mister.service';
import { limpo, type TextoInteiro } from '../manutencao-nuvem/mister/na-conversa';
import { ONDE_FICAM_OS_CONTRATOS } from './avisos-do-contrato';
import {
  acharContrato,
  acharFornecedor,
  contratoNaConversa,
  desfechoDoRecado,
  jaFoi,
  listaNaConversa,
  naoAcheiContrato,
  porQueNaoVai,
  PRECISO_DO_QUAL,
  qualContrato,
  QUEM_TEM_ESTE_RECADO,
  type RecadoDito,
  type RecadoMostrado,
  textoParaCopiar,
} from './contratos-na-conversa';
import { ContratosPinService } from './contratos-pin.service';
import { ContratosRecadosService, type RecadoNaTela } from './contratos-recados.service';
import { ehPresidente, TEXTOS } from './contratos.comum';
import { ContratosDaLojaService } from './contratos.service';
import { lerRecado, type RecadoLido } from './recados.banco';
import { DEPOIS_DE_MANDAR, DO_GERENTE, NOME_DO_RECADO, type RecadoDoContrato, recadoDaCompra } from './recados.textos';

/** `ok` falso: `dados.erro` diz por quê. */
export interface RespostaDosContratos {
  ok: boolean;
  dados: Record<string, unknown>;
  links: LinkDaTela[];
}
export type RecadoPreparado =
  /** A mensagem numerada, para a pessoa conferir e mandar. */
  | { que: 'mostrar'; mostrado: RecadoMostrado; links: LinkDaTela[] }
  /** O Regem não manda este: o texto inteiro, para a pessoa copiar. */
  | { que: 'copiar'; dados: Record<string, unknown>; texto: TextoInteiro; links: LinkDaTela[] }
  | { que: 'erro'; dados: Record<string, unknown>; links: LinkDaTela[] };

/** De quem é o número digitado: de um recado que esta pessoa vê, de mais de um, ou de outra parte do Regem. */
export type DeQuemE = { que: 'este'; recado: RecadoLido } | { que: 'varios' | 'de_outro' };

export const OS_CONTRATOS: LinkDaTela = { rotulo: ONDE_FICAM_OS_CONTRATOS, rota: '/vencimentos?parte=contratos' };
const oContrato = (id: string): LinkDaTela => ({ rotulo: 'O contrato', rota: `/vencimentos?parte=contratos&abrir=${id}` });
const O_CAIXA: LinkDaTela = { rotulo: 'O caixa dos próximos dias', rota: '/financeiro' };
const DESLIGADA = 'Os contratos da loja ainda não estão disponíveis nesta empresa.';
const nao = (erro: string, links: LinkDaTela[] = []): RespostaDosContratos => ({ ok: false, dados: { erro }, links });
const erro = (porque: string, links: LinkDaTela[] = []): Extract<RecadoPreparado, { que: 'erro' }> => ({ que: 'erro', dados: { erro: porque }, links });

/**
 * OS CONTRATOS E OS RECADOS NA CONVERSA COM O MISTER (CX5). É a única porta dele para esta área: lê e prepara pelos serviços das telas, com a pessoa que
 * está falando, a loja dela e as mesmas recusas. Não assina, não renova, não cancela e não paga: o recado pede, só sai depois de a pessoa digitar
 * "enviar" e o número, e quem responde é a empresa.
 */
@Injectable()
export class ContratosPeloMisterService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly contratos: ContratosDaLojaService,
    private readonly recados: ContratosRecadosService,
    private readonly caixa: Caixa90DiasService,
    private readonly pin: ContratosPinService,
  ) {}

  // ───────────────────────────────────────────── a consulta ────────────────────────────

  /** Os contratos que esta pessoa vê ou, com o nome, a gaveta de um. */
  async consultar(u: AuthUser, unidade: string | null, qual: string, agora = new Date()): Promise<RespostaDosContratos> {
    const t = await this.contratos.listar(u, unidade, agora);
    if (!t.ligada) return nao(DESLIGADA);
    if (!qual || !t.contratos.length) return { ok: true, dados: listaNaConversa(t), links: [OS_CONTRATOS] };
    const achado = acharContrato(t.contratos, qual);
    // O gerente que pergunta do aluguel não fica sabendo se há um: a lista dele já diz com quem é.
    if ('nenhum' in achado) return { ok: true, dados: { nota: naoAcheiContrato(qual, t.contratos), ...listaNaConversa(t) }, links: [OS_CONTRATOS] };
    if ('varios' in achado) return { ok: true, dados: { nota: qualContrato(achado.varios), ...listaNaConversa(t, achado.varios) }, links: [OS_CONTRATOS] };
    const d = await this.contratos.detalhe(u, unidade, achado.um.id, agora);
    return { ok: true, dados: contratoNaConversa(d, t.presidente), links: [oContrato(d.id)] };
  }

  // ───────────────────────────────────────────── o recado ──────────────────────────────

  /** A mensagem de agora, para a pessoa conferir. É aqui que o recado ganha o número; nada sai. */
  async preparar(u: AuthUser, unidade: string | null, d: RecadoDito, agora = new Date()): Promise<RecadoPreparado> {
    if (!contratosDaLojaLigado()) return erro(DESLIGADA);
    try {
      if (d.numero !== null) {
        const de = await this.deQuemE(u, unidade, [d.numero], agora);
        return de.que === 'este' ? await this.mostrar(u, unidade, de.recado, agora) : erro(`Não achei o recado nº ${d.numero} entre os que esta pessoa vê.`);
      }
      if (!d.qual) return erro(PRECISO_DO_QUAL);
      if (d.qual === 'compra') return await this.daCompra(u, d.deQual, agora);
      if (!ehPresidente(u) && !DO_GERENTE.has(d.qual)) return erro(TEXTOS.soPresidente);
      return await this.doContrato(u, unidade, d.qual, d.deQual, agora);
    } catch (e) {
      if (e instanceof HttpException) return erro(aFraseDaRecusa(e));
      throw e;
    }
  }

  private async doContrato(u: AuthUser, unidade: string | null, qual: RecadoDoContrato, dito: string, agora: Date): Promise<RecadoPreparado> {
    const t = await this.contratos.listar(u, unidade, agora);
    if (!t.ligada) return erro(DESLIGADA);
    // Sem dizer de qual: só há dúvida entre os do tipo que este recado serve.
    const servem = t.contratos.filter((c) => c.tipo === QUEM_TEM_ESTE_RECADO[qual]);
    const deLa = dito ? acharContrato(servem, dito) : servem.length === 1 ? { um: servem[0] } : servem.length ? { varios: servem } : { nenhum: true as const };
    const achado = dito && 'nenhum' in deLa ? acharContrato(t.contratos, dito) : deLa;
    if ('nenhum' in achado) return erro(naoAcheiContrato(dito || NOME_DO_RECADO[qual], t.contratos), [OS_CONTRATOS]);
    if ('varios' in achado) return erro(qualContrato(achado.varios), [OS_CONTRATOS]);
    return this.pronto(u, await this.recados.abrir(u, unidade, achado.um.id, qual, agora), achado.um.id);
  }

  /** O pedido de outra data ao fornecedor: a data é a que o caixa dos próximos dias achou, e o texto, o dele. */
  private async daCompra(u: AuthUser, dito: string, agora: Date): Promise<RecadoPreparado> {
    if (!ehPresidente(u)) return erro(TEXTOS.soPresidente);
    if (!caixa90DiasLigado()) return erro('O caixa dos próximos dias ainda não está disponível nesta empresa.');
    const compras = await this.asCompras(u);
    if (!compras.length) return erro('Agora não há compra que valha a pena pedir para outro dia: o caixa não tem um aperto que ela resolva.', [O_CAIXA]);
    const achadas = dito ? acharFornecedor(compras, dito) : compras;
    if (!achadas.length) return erro(`Não achei "${dito}" entre as compras que o caixa sugere para outro dia: ${compras.map((c) => c.nome).join('; ')}.`, [O_CAIXA]);
    if (achadas.length > 1) return erro(`Pergunte qual das compras: ${achadas.map((c) => c.frase).join('; ')}.`, [O_CAIXA]);
    return this.pronto(u, await this.recados.abrirDaCompra(u, { chave: achadas[0].chave }, agora), null);
  }

  /** As compras que o caixa sugere para outro dia, com a chave da saída de agora. */
  private async asCompras(u: AuthUser): Promise<{ chave: 'compra-1' | 'compra-2'; nome: string; frase: string; sobre: string }[]> {
    const c = await this.caixa.ler(u, {});
    if (!c.ligada) return [];
    return (c.conta?.opcoes ?? []).flatMap((o) =>
      (o.chave === 'compra-1' || o.chave === 'compra-2') && o.recado && o.mudanca
        ? [{ chave: o.chave, nome: o.mudanca.nome, frase: o.nome, sobre: recadoDaCompra({ ...o.mudanca, texto: o.recado }).sobre }]
        : [],
    );
  }

  private async pronto(u: AuthUser, r: RecadoNaTela, contratoId: string | null): Promise<RecadoPreparado> {
    const links = [contratoId ? oContrato(contratoId) : O_CAIXA];
    if (r.ultimo && !r.previa) return erro(jaFoi(r.ultimo), links);
    const porque = porQueNaoVai(r);
    if (porque || !r.previa) {
      const dados = limpo({
        mandei: `O texto de ${NOME_DO_RECADO[r.qual]} (${r.sobre}) vai inteiro numa mensagem só dele, logo depois da sua resposta. Não repita nem resuma o texto.`,
        porQueNaoMando: porque,
        depois: DEPOIS_DE_MANDAR[r.qual],
      });
      return { que: 'copiar', dados, texto: textoParaCopiar(r), links };
    }
    const { previa } = r;
    const lido = await lerRecado(this.db, u.tenantId, previa.mensagens[0].rascunhoId);
    return lido ? { que: 'mostrar', mostrado: { contratoId, lojaId: lido.lojaId, recado: { ...r, previa } }, links } : erro('Este recado não está mais aqui.', links);
  }

  // ───────────────────────────────────────────── "enviar 9" ────────────────────────────

  /** O número é um só para todas as mensagens da empresa: só responde por ele quem o vê aqui. */
  async deQuemE(u: AuthUser, unidade: string | null, numeros: readonly number[], agora = new Date()): Promise<DeQuemE> {
    const meus = await this.recados.pelosNumeros(u, unidade, numeros, agora);
    if (!meus.length) return { que: 'de_outro' };
    return numeros.length > 1 ? { que: 'varios' } : { que: 'este', recado: meus[0] };
  }

  /** O recado como está agora, ou por que ele não vai. Nada sai. */
  async mostrar(u: AuthUser, unidade: string | null, r: RecadoLido, agora = new Date()): Promise<RecadoPreparado> {
    try {
      if (r.contratoId) return await this.pronto(u, await this.recados.abrir(u, unidade, r.contratoId, r.qual, agora), r.contratoId);
      if (!caixa90DiasLigado()) return erro('O caixa dos próximos dias ainda não está disponível nesta empresa.');
      const esta = (await this.asCompras(u)).find((c) => c.sobre === r.sobre);
      return esta ? await this.pronto(u, await this.recados.abrirDaCompra(u, { chave: esta.chave }, agora), null) : erro('O caixa mudou, e pedir esta data não vale mais. Veja como ele está agora.', [O_CAIXA]);
    } catch (e) {
      if (e instanceof HttpException) return erro(aFraseDaRecusa(e));
      throw e;
    }
  }

  /** Esta pessoa ainda não criou o PIN de aprovação. */
  async semPin(u: AuthUser): Promise<boolean> {
    return (await this.pin.pagina(u)).tipo === 'criar';
  }

  /** Só com a proposta confirmada por esta pessoa. A recusa da porta sobe como veio. */
  async mandar(u: AuthUser, propostaId: string, agora = new Date()): Promise<{ feita: boolean; texto: string }> {
    return desfechoDoRecado(await this.recados.mandarPelaProposta(u, propostaId, agora));
  }
}
