import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { caixa90DiasLigado } from '../../common/caixa-90-dias';
import { contratosDaLojaLigado } from '../../common/contratos-da-loja';
import { Caixa90DiasService } from './caixa-90-dias.service';
import { TEXTOS_DO_CAIXA } from './caixa-90-dias.comum';
import { CaixaGravacaoService } from './caixa-gravacao.service';
import {
  anotadaComo, caixaNaConversa, emprestimoNaConversa, lerAssuntoDoCaixa, lerEmprestimo, limiteNaConversa, oQueAnoto, RETIRADA_DESLIGADA, retiradaDita, retiradasNaConversa, type RetiradaParaAnotar,
} from './caixa-na-conversa';

/** `ok` falso: `dados.erro` diz por quê. */
export interface RespostaDoCaixa {
  ok: boolean;
  dados: Record<string, unknown>;
  links: { rotulo: string; rota: string }[];
}
const NA_TELA = { rotulo: 'O caixa dos próximos dias', rota: '/financeiro' };
const nao = (erro: string): RespostaDoCaixa => ({ ok: false, dados: { erro }, links: [NA_TELA] });

/**
 * O CAIXA DOS PRÓXIMOS DIAS NA CONVERSA COM O MISTER (CX5). É a única porta dele para esta área, com a pessoa que está falando e as recusas da tela: só o
 * presidente. Tudo aqui lê e faz conta, menos uma coisa: a anotação do que foi uma retirada que já saiu do banco, que só grava depois do botão. Não paga,
 * não antecipa, não pede empréstimo, não muda a data de conta nenhuma e não guarda proposta.
 */
@Injectable()
export class CaixaPeloMisterService {
  constructor(
    private readonly caixa: Caixa90DiasService,
    private readonly gravacao: CaixaGravacaoService,
  ) {}

  /** O caixa, o limite do banco, a conta de um empréstimo que ofereceram ou as retiradas dos sócios. Nada é guardado. */
  async consultar(u: AuthUser, en: Readonly<Record<string, unknown>>): Promise<RespostaDoCaixa> {
    if (!caixa90DiasLigado()) return nao(TEXTOS_DO_CAIXA.desligado);
    const assunto = lerAssuntoDoCaixa(en);
    if (assunto === 'retiradas') {
      const { socios } = await this.caixa.apoio(u);
      return socios ? { ok: true, dados: retiradasNaConversa(socios), links: [NA_TELA] } : nao(RETIRADA_DESLIGADA);
    }
    const dito = assunto === 'emprestimo' ? lerEmprestimo(en) : null;
    if (dito && 'erro' in dito) return nao(dito.erro);
    const c = await this.caixa.ler(u, {});
    if (!c.ligada) return nao(TEXTOS_DO_CAIXA.desligado);
    const dados = dito ? emprestimoNaConversa(dito.proposta, c) : assunto === 'limite' ? limiteNaConversa(c, await this.caixa.credito(u)) : caixaNaConversa(c, contratosDaLojaLigado());
    return { ok: true, dados, links: [NA_TELA] };
  }

  /** O que a pessoa disse sobre uma retirada, conferido com o extrato. Nada é gravado. `falas` nulas: já foi conferido quando ela pediu. */
  async prepararRetirada(u: AuthUser, en: Readonly<Record<string, unknown>>, falas: readonly string[] | null): Promise<{ retirada: RetiradaParaAnotar; titulo: string; linhas: string[] } | { erro: string }> {
    if (!caixa90DiasLigado()) return { erro: TEXTOS_DO_CAIXA.desligado };
    const { socios } = await this.caixa.apoio(u);
    if (!socios) return { erro: RETIRADA_DESLIGADA };
    const r = retiradaDita(en, socios, u.colaboradorId, falas);
    return 'erro' in r ? r : { retirada: r, ...oQueAnoto(r) };
  }

  /** Depois do botão. A retirada que mudou, ou que saiu do extrato, recusa como na tela. */
  async anotarRetirada(u: AuthUser, r: RetiradaParaAnotar): Promise<{ texto: string; links: RespostaDoCaixa['links'] }> {
    await this.gravacao.dizerRetirada(u, r.id, { oQueE: r.oQueE, versao: r.versao, ...(r.quemId ? { quemId: r.quemId } : { quem: r.quem }) });
    return { texto: anotadaComo(r.oQueE), links: [NA_TELA] };
  }
}
