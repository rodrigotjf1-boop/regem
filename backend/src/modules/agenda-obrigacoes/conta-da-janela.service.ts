import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { exigirPresidente } from '../contas-a-pagar/contas.comum';
import { FiscalConferenciaDentroForaService } from '../fiscal-conferencia/fiscal-conferencia-dentro-fora.service';
import { conferenciaFiscalDisponivel } from '../fiscal-conferencia/fiscal-conferencia.comum';
import type { CreditoDasCompras, DentroOuFora } from '../fiscal-conferencia/fiscal-conferencia.dentro-fora';
import type { OndeFica } from '../fiscal-conferencia/fiscal-conferencia.textos';
import { exigirAgenda } from './agenda.comum';
import { BaseDaAgenda, type Vista } from './base-da-agenda.service';
import type { Obrigacao } from './obrigacao-da-agenda';
import type { Tipo } from './obrigacoes';

/** As duas escolhas que a conta "por dentro × por fora" ajuda a fazer. */
const COM_A_CONTA: readonly Tipo[] = ['janela_ibs_cbs', 'janela_simples'];
/** Onde fica a conta inteira, com cada linha, os números usados e a planilha para o contador. */
const A_CONTA_INTEIRA: OndeFica = { texto: 'Financeiro › Notas fiscais › Por dentro × por fora', rota: '/notas?aba=conta' };
const CREDITOS_NA_TELA: readonly { credito: CreditoDasCompras; nome: string }[] = [
  { credito: 'nenhuma', nome: 'Se nenhuma compra der crédito' },
  { credito: 'metade', nome: 'Se metade das compras der crédito' },
  { credito: 'todas', nome: 'Se todas as compras derem crédito (o máximo)' },
];

/** O que a gaveta da janela mostra da conta do Fiscal. Os números vêm prontos de lá: aqui não se soma nada. */
export function contaNaTela(d: DentroOuFora) {
  if (d.situacao !== 'pronta') return { situacao: d.situacao, titulo: d.titulo, texto: d.texto, onde: d.onde };
  return {
    situacao: d.situacao,
    quem: d.quem,
    periodo: d.periodo,
    dentroCentavos: d.dentro.totalCentavos,
    fora: CREDITOS_NA_TELA.map(({ credito, nome }) => ({ credito, nome, centavos: d.fora[credito].totalCentavos })),
    // O melhor caso de quem paga por fora: se nem ele compensa, os outros dois também não.
    titulo: d.fora.todas.titulo,
    texto: d.fora.todas.texto,
    naoSabe: d.naoSabe,
    fontes: d.fontes,
    onde: A_CONTA_INTEIRA,
  };
}
export type ContaNaTela = ReturnType<typeof contaNaTela>;

/**
 * Os números da janela de escolha do IBS e da CBS (AO-12) e da do Simples. A conta é a do Fiscal, uma só: a agenda nunca faz uma segunda.
 * Sem ela (a conferência fiscal desligada, a janela fechada ou outra obrigação), a gaveta fica com as perguntas para o contador.
 */
@Injectable()
export class ContaDaJanelaService {
  constructor(
    private readonly base: BaseDaAgenda,
    private readonly fiscal: FiscalConferenciaDentroForaService,
  ) {}

  async ler(user: AuthUser, unidade: string | null, id: string): Promise<{ conta: ContaNaTela | null }> {
    exigirAgenda();
    exigirPresidente(user);
    const { v, o } = await this.base.achar(user, unidade, id);
    if (!COM_A_CONTA.includes(o.tipo) || o.situacao === 'fechada' || !conferenciaFiscalDisponivel()) return { conta: null };
    return { conta: contaNaTela(await this.fiscal.ler(user, this.lojaDaConta(v, o), this.base.agora())) };
  }

  /** Com mais de uma empresa na conta, o Fiscal pede uma loja, e tem de ser uma desta empresa: a escolha vale para o CNPJ dela. */
  private lojaDaConta(v: Vista, o: Obrigacao): string | null {
    if (v.cadastro.empresas.length === 1) return null;
    const lojas = v.cadastro.empresas.find((e) => e.lugar === o.empresa)?.lojas ?? [];
    return (lojas.find((l) => l.cnpj) ?? lojas[0])?.id ?? null;
  }
}
