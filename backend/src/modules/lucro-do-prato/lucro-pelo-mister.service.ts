import { HttpException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFuso } from '../../common/data';
import type { TextoInteiro } from '../manutencao-nuvem/mister/na-conversa';
import { porQueNaoVai } from '../manutencao-nuvem/mister/orcamento-na-conversa';
import { ConsumoService } from './consumo/consumo.service';
import { LucroDoPratoService } from './lucro-do-prato.service';
import {
  consumoNaConversa, descontoNaConversa, pratosNaConversa, rotaDasTaxas, SEM_CONCILIACAO, tarefasNaConversa, taxasNaConversa, type NaConversa, type PerguntaDoLucro,
} from './lucro-na-conversa';
import { exigirPresidente } from './lucro.comum';
import type { Lugar } from './conta-do-prato';
import { dequalPergunta, desfechoDaPergunta, escolherOVale, perguntaParaCopiar, type DestaPergunta, type PerguntaDita, type PerguntaPronta } from './taxas/pergunta-na-conversa';
import { PerguntasService } from './taxas/perguntas.service';
import { TaxasService } from './taxas/taxas.service';

type Link = NonNullable<NaConversa['link']>;
export type PerguntaPreparada =
  /** A mensagem numerada, para a pessoa conferir e mandar. */
  | { que: 'mostrar'; pronta: PerguntaPronta }
  /** O Regem não tem para quem mandar, ou o envio está desligado: o texto, e quem manda é a pessoa. */
  | { que: 'copiar'; dados: Record<string, unknown>; texto: TextoInteiro; link: Link }
  | { que: 'erro'; dados: Record<string, unknown>; link?: Link };

/** Um preço que o aviso propõe, com o produto dele. Nulo o preço: não há um a sugerir agora, ou é uma variação, que se muda no cadastro. */
export interface PrecoSugerido {
  prato: string;
  produtoId: string;
  nome: string;
  preco: { lugar: Lugar; de: number; para: number } | null;
}

const NAS_TAXAS_DO_MES = (mes?: string): Link => ({ rotulo: 'Ver a conta', rota: rotaDasTaxas(mes) });
/** A frase da recusa como a tela a diz. */
export function aRecusaEmTexto(e: HttpException): string {
  const r = e.getResponse() as string | { message?: unknown };
  const m = typeof r === 'string' ? r : r?.message;
  return typeof m === 'string' ? m : e.message;
}

/**
 * O LUCRO DE CADA PRATO, AS TAXAS E O CONSUMO PELA CONVERSA COM O MISTER (LP5): as respostas e a pergunta à operadora, pelos mesmos serviços da tela, com
 * a pessoa que está falando: a régua de quem vê o quê é a deles. As frases são de `lucro-na-conversa.ts` e `taxas/pergunta-na-conversa.ts`.
 *
 * Mudar preço não é daqui: é a ação `mudar_preco` do Mister, com o PIN na página dele, que grava pelo `LucroPrecoService`.
 */
@Injectable()
export class LucroPeloMisterService {
  constructor(
    private readonly lucro: LucroDoPratoService,
    private readonly taxas: TaxasService,
    private readonly consumo: ConsumoService,
    private readonly perguntas: PerguntasService,
  ) {}

  // ─── A pergunta ────────────────────────────────────────────────────────────

  /** A recusa sobe como veio: quem chama a diz. */
  async consultar(u: AuthUser, unidade: string | null, q: PerguntaDoLucro, agora = new Date()): Promise<NaConversa> {
    switch (q.assunto) {
      case 'pratos': {
        const t = await this.lucro.ler(u, unidade, dataNoFuso(agora));
        return t.vista === 'gerente' ? tarefasNaConversa(t) : pratosNaConversa(t, q.prato);
      }
      case 'taxas': {
        exigirPresidente(u);
        const t = await this.taxas.ler(u, unidade, q.mes ? { mes: q.mes } : {}, agora);
        return t.vista === 'presidente' ? taxasNaConversa(t) : { ok: false, dados: { erro: 'As taxas são do presidente.' } };
      }
      case 'consumo':
        return consumoNaConversa(await this.consumo.ler(u, unidade, {}, agora), q.conta);
      case 'desconto_no_pix': {
        const lojas = await this.taxas.doDesconto(u, unidade, agora);
        return lojas ? descontoNaConversa(lojas, q) : { ok: true, link: { rotulo: 'Ver as taxas', rota: rotaDasTaxas() }, dados: { falta: SEM_CONCILIACAO } };
      }
    }
  }

  // ─── A pergunta à operadora do vale ────────────────────────────────────────

  /** A mensagem pronta para a pessoa conferir, ou por que ela não fica pronta. Nada sai daqui. */
  async prepararPergunta(u: AuthUser, unidade: string | null, dita: PerguntaDita, agora = Date.now()): Promise<PerguntaPreparada> {
    try {
      exigirPresidente(u);
      const t = await this.taxas.ler(u, unidade, dita.mes ? { mes: dita.mes } : {}, new Date(agora));
      if (t.vista !== 'presidente' || t.falta) return { que: 'erro', dados: { erro: SEM_CONCILIACAO }, link: NAS_TAXAS_DO_MES() };
      const v = escolherOVale(t, dita.operadora);
      if ('erro' in v) return { que: 'erro', dados: { ...v }, link: NAS_TAXAS_DO_MES(t.mes) };
      return await this.mostrarPergunta(u, { loja: v.unidadeId, mes: t.mes, operadora: v.operadora }, agora);
    } catch (e) {
      if (e instanceof HttpException && e.getStatus() < 500) return { que: 'erro', dados: { erro: aRecusaEmTexto(e) }, link: NAS_TAXAS_DO_MES(dita.mes ?? undefined) };
      throw e;
    }
  }

  /** A mesma mensagem, com os números de agora: é o que se confere quando a pessoa digita "enviar 71". */
  async mostrarPergunta(u: AuthUser, qual: { loja: string; mes: string; operadora: string }, agora = Date.now()): Promise<PerguntaPreparada> {
    const link = NAS_TAXAS_DO_MES(qual.mes);
    try {
      // Só o que a porta da tela aceita: a pergunta achada pelo número traz mais do que isso.
      const p = await this.perguntas.previa(u, qual.loja, { loja: qual.loja, mes: qual.mes, operadora: qual.operadora }, agora);
      if (p.tipo === 'espera') return { que: 'erro', dados: { erro: p.frase, siga: 'Diga que a mensagem ainda não está pronta e por quê. Não dê prazo e não escreva a mensagem você.' }, link };
      if (p.tipo === 'copiar') return { que: 'copiar', dados: { naoSaiDaqui: p.frase, assunto: p.assunto, siga: 'O texto vai logo abaixo, numa mensagem só dele. Diga por que o Regem não manda e que quem manda é a pessoa. Não copie o texto.' }, texto: perguntaParaCopiar(qual.operadora, p.texto), link };
      const porque = porQueNaoVai(p);
      if (porque) return { que: 'erro', dados: { erro: porque }, link };
      return { que: 'mostrar', pronta: { perguntaId: p.id, lojaId: qual.loja, operadora: qual.operadora, mes: qual.mes, previa: p } };
    } catch (e) {
      if (e instanceof HttpException && e.getStatus() < 500) return { que: 'erro', dados: { erro: aRecusaEmTexto(e) }, link };
      throw e;
    }
  }

  /** "Enviar 71": é de uma pergunta à operadora que esta pessoa vê? */
  async deQualPergunta(u: AuthUser, unidade: string | null, numeros: readonly number[]): Promise<DestaPergunta> {
    return dequalPergunta(numeros, await this.perguntas.pelosNumeros(u, unidade, numeros));
  }

  /** Esta pessoa ainda não criou o PIN de aprovação. */
  async semPin(u: AuthUser): Promise<boolean> {
    return (await this.perguntas.pagina(u)).tipo === 'criar';
  }

  /** Só com a proposta confirmada por esta pessoa. A recusa da porta sobe como veio. */
  async mandarPergunta(u: AuthUser, propostaId: string, operadora: string, agora = Date.now()): Promise<{ feita: boolean; texto: string }> {
    const { envios, avisos, pergunta } = await this.perguntas.mandarPelaProposta(u, propostaId, agora);
    return desfechoDaPergunta(operadora, envios, avisos, pergunta.responderAte);
  }

  // ─── O aviso do prato ──────────────────────────────────────────────────────

  /** O preço que a tela poria agora em cada um destes pratos, na loja do aviso. O que saiu do cardápio não vem. */
  async precosSugeridos(u: AuthUser, unidade: string | null, pratos: readonly string[], agora = new Date()): Promise<PrecoSugerido[]> {
    const t = await this.lucro.ler(u, unidade, dataNoFuso(agora));
    if (t.vista !== 'lucro') return [];
    const de = new Map(t.pratos.map((p) => [p.id, p]));
    return pratos.flatMap((id) => {
      const p = de.get(id);
      if (!p) return [];
      const s = !p.variacao && p.sugestao && 'para' in p.sugestao ? p.sugestao : null;
      return [{ prato: p.id, produtoId: p.produtoId, nome: p.nome, preco: s && { lugar: s.lugar, de: s.de, para: s.para } }];
    });
  }

  /** "Deixar assim", em cada um: o último dia em que eles não pedem nada. */
  async deixarAssim(u: AuthUser, pratos: readonly string[], agora = new Date()): Promise<string | null> {
    let ate: string | null = null;
    for (const prato of pratos) ({ ate } = await this.lucro.deixar(u, { prato }, dataNoFuso(agora)));
    return ate;
  }
}

