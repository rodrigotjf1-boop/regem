import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { deFora } from '../governo/governo.textos';
import { escrito } from '../manutencao-nuvem/mister/ditado-da-manutencao';
import type { LinkDaTela } from '../manutencao-nuvem/mister/manutencao-pelo-mister.service';
import { acharPeloNome } from '../manutencao-nuvem/mister/na-conversa';
import { BaseDoSalaoService } from '../regras-do-salao/base-do-salao.service';
import { type OuErro, type ProntoDoSalao, type RespostaDoSalao, umaPessoa } from '../regras-do-salao/salao-pelo-mister.service';
import { aLojaDaGravacao, asLojasDe, type LojaVista } from '../regras-do-salao/salao.comum';
import { lerTreinos } from './aulas.leitura';
import { type AbaDosTreinos, type AulaNaGaveta, type AulaNaLista, AulasService } from './aulas.service';
import { EscreverAulaService } from './escrever-aula.service';
import { lerATexto, lerOProcedimento, oQueSobrouNaAula, type TextoDaAula } from './so-do-procedimento';
import { exigirTreino } from './treino.comum';
import {
  aulaMandada, aulaNaConversa, linhasDaAula, ONDE_FICAM_AS_AULAS, ONDE_SE_MUDA, type PerguntaDosTreinos, procedimentosNaConversa, ROTA_DO_PROCEDIMENTO, treinosNaConversa, trocarNoTexto,
} from './treinos-na-conversa';

export interface MandarAula {
  aulaId: string;
  versao: number;
  /** O procedimento que a pessoa viu ao lado da aula. */
  marca: string;
  pessoas: string[];
  novos: boolean;
  /** O texto com o pedaço trocado. Nulo: o que já está guardado. */
  texto: TextoDaAula | null;
  mesmoAssim: boolean;
}

const AS_AULAS: LinkDaTela = { rotulo: ONDE_FICAM_AS_AULAS, rota: '/docs?aba=treinos' };
const erro = (porque: string): { erro: string } => ({ erro: porque });
const nao = (porque: string, links: LinkDaTela[] = [AS_AULAS]): RespostaDoSalao => ({ ok: false, dados: { erro: porque }, links });
const sim = (dados: Record<string, unknown>, ...links: LinkDaTela[]): RespostaDoSalao => ({ ok: true, dados, links });
const nomes = (l: readonly { nome: string }[]): string => `${l.slice(0, 15).map((x) => deFora(x.nome, 100)).join('; ')}${l.length > 15 ? ` e mais ${l.length - 15}` : ''}`;

/**
 * AS AULAS DA EQUIPE NA CONVERSA COM O MISTER (fase ST5): a única porta dele para esta área, pelos serviços da tela. A aula sai só do procedimento que a
 * casa escreveu, só vai depois de a pessoa ler e mandar, e chega a cada um no turno dele. Quem errou a pergunta não se sabe aqui.
 */
@Injectable()
export class TreinosPeloMisterService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly base: BaseDoSalaoService,
    private readonly aulas: AulasService,
    private readonly escrever: EscreverAulaService,
  ) {}

  async consultar(u: AuthUser, unidade: string | null, q: PerguntaDosTreinos): Promise<RespostaDoSalao> {
    exigirTreino();
    if (q.procedimentos) {
      const loja = await this.umaLoja(u, unidade);
      if ('erro' in loja) return nao(loja.erro);
      return sim(procedimentosNaConversa((await this.aulas.procedimentos(u, unidade, loja.id)).procedimentos, loja.nome), AS_AULAS);
    }
    const aba = await this.aulas.aba(u, unidade);
    if (!q.qualAula) return sim(treinosNaConversa(aba), AS_AULAS);
    const a = aAulaDita(aba, q.qualAula);
    if ('erro' in a) return sim({ nota: a.erro, ...treinosNaConversa(aba) }, AS_AULAS);
    return this.umaAula(await this.aulas.uma(u, unidade, a.lojaId, a.id));
  }

  /** "Prepara uma aula sobre a limpeza da chapa": a proposta, tirada do procedimento da casa, para a pessoa ler. Nada chega à equipe. */
  async preparar(u: AuthUser, unidade: string | null, d: { procedimento: string; deNovo: boolean }): Promise<RespostaDoSalao> {
    exigirTreino();
    const loja = await this.umaLoja(u, unidade);
    if ('erro' in loja) return nao(loja.erro);
    const { procedimentos } = await this.aulas.procedimentos(u, unidade, loja.id);
    if (!procedimentos.length) return nao(String(procedimentosNaConversa([], loja.nome).nota), [{ rotulo: ONDE_SE_MUDA.documento, rota: '/docs' }]);
    const p = qualProcedimento(procedimentos, d.procedimento);
    if ('erro' in p) return nao(p.erro);
    let g = p.aulaId ? await this.aulas.uma(u, unidade, loja.id, p.aulaId) : await this.aulas.nova(u, unidade, { lojaId: loja.id, id: randomUUID(), origem: p.origem, procedimentoId: p.id });
    const espera = g.situacao === 'pedir' || g.situacao === 'refazer';
    if (espera && !g.escrevendo && (!g.texto || d.deNovo)) g = await this.escrever.pedir(u, unidade, loja.id, g.versao, g.id);
    return this.umaAula(g);
  }

  private umaAula(g: AulaNaGaveta): RespostaDoSalao {
    const { deOndeSaiu: de } = g;
    return sim(aulaNaConversa(g), AS_AULAS, ...(de && (g.sobrou.length || de.mudou) ? [{ rotulo: ONDE_SE_MUDA[de.origem], rota: ROTA_DO_PROCEDIMENTO[de.origem] }] : []));
  }

  // ─── Mandar ──────────────────────────────────────────────────────────────────

  async prepararMandar(u: AuthUser, unidade: string | null, en: Record<string, unknown>): Promise<OuErro<ProntoDoSalao<MandarAula>>> {
    exigirTreino();
    const aba = await this.aulas.aba(u, unidade);
    const esperam = aba.aulas.filter((a) => a.situacao === 'pedir' || a.situacao === 'refazer');
    if (!esperam.length) return erro('Não há aula esperando para ser mandada. Para fazer uma, use preparar_aula com o procedimento da casa.');
    const qual = aAulaDita({ aulas: esperam }, escrito(en.qualAula, 80));
    if ('erro' in qual) return qual;
    const g = await this.aulas.uma(u, unidade, qual.lojaId, qual.id);
    const v = oQueVaiNaAula(g, en);
    return 'erro' in v ? v : aulaPronta(g, v, v.mudou ? await this.oQueSobra(u, unidade, g, v.texto) : g.sobrou);
  }
  /** O que a mensagem mostrou. O texto novo é gravado antes, e a aula só sai se o procedimento e ela continuam como a pessoa viu. */
  async mandar(u: AuthUser, lojaId: string, d: MandarAula): Promise<string> {
    let { versao } = d;
    if (d.texto) ({ versao } = await this.aulas.mudarTexto(u, lojaId, d.aulaId, { lojaId, versao, ...d.texto }));
    return aulaMandada(await this.aulas.mandar(u, lojaId, d.aulaId, { lojaId, versao, marca: d.marca, pessoas: d.pessoas, novos: d.novos, ...(d.mesmoAssim ? { mesmoAssim: true } : {}) }));
  }

  private async oQueSobra(u: AuthUser, unidade: string | null, g: AulaNaGaveta, texto: TextoDaAula): Promise<string[]> {
    const loja = await this.base.uma(this.db, u.tenantId, await aLojaDaGravacao(this.db, u, unidade, g.lojaId));
    const [a] = (await lerTreinos(this.db, u.tenantId, [loja], this.base.agora(), { aula: g.id })).aulas;
    return a?.procedimento ? oQueSobrouNaAula(texto, lerOProcedimento(a.procedimento.nome, a.procedimento.texto)) : [];
  }

  // ─── Por dentro ──────────────────────────────────────────────────────────────

  private async umaLoja(u: AuthUser, unidade: string | null): Promise<OuErro<LojaVista>> {
    const lojas = await asLojasDe(this.db, u, unidade);
    if (lojas.length === 1) return lojas[0];
    return erro(lojas.length ? `De qual loja? ${nomes(lojas)}.` : 'Não há loja para a aula.');
  }
}

// ─── O que a pessoa disse, sobre o que a tela mostra. Puras: a avaliação do Mister passa por aqui também ───

export function aAulaDita(aba: Pick<AbaDosTreinos, 'aulas'>, dito: string): OuErro<AulaNaLista> {
  const quais = (l: readonly AulaNaLista[]): string => l.slice(0, 10).map((a) => `"${deFora(a.nome, 100)}" (${a.loja})`).join('; ');
  const achadas = dito ? acharPeloNome(aba.aulas, dito, (a) => [a.nome, a.procedimento]) : aba.aulas;
  if (achadas.length === 1) return achadas[0];
  if (!aba.aulas.length) return erro('Ainda não há aula nesta loja.');
  return erro(achadas.length ? `Qual aula? ${quais(achadas)}.` : `Não achei esta aula. As que existem: ${quais(aba.aulas)}.`);
}
export function qualProcedimento<P extends { nome: string }>(procedimentos: readonly P[], dito: string): OuErro<P> {
  if (!dito) return erro(`Sobre qual procedimento? Os da casa: ${nomes(procedimentos)}.`);
  const achados = acharPeloNome(procedimentos, dito, (p) => [p.nome]);
  if (achados.length === 1) return achados[0];
  return erro(
    achados.length
      ? `Há mais de um procedimento com este nome: ${nomes(achados)}. Pergunte qual é.`
      : `A casa não tem um procedimento com este nome, e a aula só sai de um: não invente o conteúdo. Os que existem: ${nomes(procedimentos)}. Quem escreve um novo é a casa, em ${ONDE_SE_MUDA.documento} ou em ${ONDE_SE_MUDA.guia}.`,
  );
}

type NaMensagem = { texto: TextoDaAula; mudou: boolean; recebem: { id: string; nome: string }[] };
/** O texto, com o pedaço que a pessoa mandou trocar, e quem recebe: os nomes ditos ou, sem dizer, quem a aula já alcança. */
export function oQueVaiNaAula(g: AulaNaGaveta, en: Record<string, unknown>): OuErro<NaMensagem> {
  if (!g.deOndeSaiu) return erro(`O procedimento "${deFora(g.procedimento, 100)}" saiu do ar. Sem ele, a aula não é mandada.`);
  if (!g.texto) return erro(g.escrevendo ? 'Ainda estou escrevendo esta aula. Peça de novo daqui a um minuto.' : 'Esta aula ainda não tem texto. Escreva com preparar_aula, e mostre à pessoa antes de mandar.');
  const novo = comATroca(g.texto, escrito(en.trocar, 160), escrito(en.por, 160));
  if ('erro' in novo) return novo;
  const recebem = quemRecebe(g, Array.isArray(en.paraQuem) ? en.paraQuem.map((x) => escrito(x, 80)).filter(Boolean) : []);
  if ('erro' in recebem) return recebem;
  return recebem.length || g.novos ? { ...novo, recebem } : erro('Ninguém receberia esta aula agora. Pergunte para quem ela vai.');
}
function comATroca(t: TextoDaAula, de: string, por: string): OuErro<{ texto: TextoDaAula; mudou: boolean }> {
  if (!de) return { texto: t, mudou: false };
  if (!por) return erro('Diga também o que entra no lugar, em "por".');
  const novo = trocarNoTexto(t, de, por);
  if (!novo) return erro(`A aula não diz "${de}". Leia o texto dela e copie o pedaço como está escrito.`);
  const lida = lerATexto(novo);
  return 'recusa' in lida ? erro(lida.recusa) : { texto: lida.texto, mudou: true };
}
function quemRecebe(g: AulaNaGaveta, ditos: readonly string[]): OuErro<{ id: string; nome: string }[]> {
  if (!ditos.length) return g.quem.map(({ id, nome }) => ({ id, nome }));
  const escolhidos = new Map<string, { id: string; nome: string }>();
  for (const dito of ditos) {
    const p = umaPessoa(g.equipe, dito, 'quem recebe');
    if ('erro' in p) return p;
    escolhidos.set(p.id, { id: p.id, nome: p.nome });
  }
  return [...escolhidos.values()];
}
/** A mensagem que a pessoa autoriza. `sobrou`: o que a aula diz e o procedimento não. */
export function aulaPronta(g: AulaNaGaveta, v: NaMensagem, sobrou: string[]): ProntoDoSalao<MandarAula> {
  const quando = new Map(g.quem.map((q) => [q.id, q.quando]));
  const de = g.deOndeSaiu!;
  return {
    titulo: `Mandar a aula "${v.texto.nome}" (${g.loja})`,
    linhas: linhasDaAula({ nome: v.texto.nome, loja: g.loja, texto: v.texto, sobrou, procedimento: de.nome, origem: de.origem, recebem: v.recebem.map((p) => ({ nome: p.nome, quando: quando.get(p.id) ?? null })), novos: g.novos }),
    ditado: { aulaId: g.id, versao: g.versao, marca: de.marca, pessoas: v.recebem.map((p) => p.id), novos: g.novos, texto: v.mudou ? v.texto : null, mesmoAssim: sobrou.length > 0 }, alvo: g.id, lojaId: g.lojaId,
  };
}
