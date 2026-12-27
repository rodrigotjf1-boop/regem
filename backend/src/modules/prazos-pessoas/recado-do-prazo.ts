import { abaixoDoPiso, afastamentosDeHoje, prazoDaRescisao, proximoPagamento } from './contas-dos-prazos';
import { datasDasFerias, periodoDeFerias } from './ferias';
import { diasDas } from './ferias-em-aberto';
import { foraDoBanco, type ContextoDaGaveta } from './gaveta-do-prazo';
import { oQueFalta, oQueFaltaEscrito, parteDaExperiencia, type LinhaDoPrazo, type PessoaDosPrazos } from './linhas-dos-prazos';
import type { AssuntoDoRecado, Recado } from './recados';

// O QUE CADA RECADO LEVA: os números e as datas da mensagem, tirados das mesmas contas da gaveta (V74). Sem banco e sem relógio.

/** Os que saem de um prazo da lista. A conta da saída e a convenção têm a própria tela. */
export type RecadoDaGaveta = Exclude<AssuntoDoRecado, 'custo' | 'convencao'>;
export const ehDaGaveta = (a: AssuntoDoRecado): a is RecadoDaGaveta => a !== 'custo' && a !== 'convencao';

const MONTAR: { [A in RecadoDaGaveta]: (p: PessoaDosPrazos, l: LinhaDoPrazo, c: ContextoDaGaveta) => Extract<Recado, { assunto: A }> } = {
  dados: (p, _l, c) => ({ assunto: 'dados', pessoa: p.nome, falta: oQueFaltaEscrito(oQueFalta(p, c.comValores, c.hoje)) }),
  renovacao: (p) => ({ assunto: 'renovacao', pessoa: p.nome, entrou: p.admissao!, vaiAte: p.experiencia!.fim2 }),
  encerramento: (p, _l, c) => {
    const { fim } = parteDaExperiencia(p.experiencia!, c.hoje);
    return { assunto: 'encerramento', pessoa: p.nome, fim, pagarAte: prazoDaRescisao(fim, c.loja.feriadosDaCidade).seguro };
  },
  rescisao: (p, _l, c) => {
    const { prazo, seguro } = prazoDaRescisao(p.saiuEm!, c.loja.feriadosDaCidade);
    const cai = foraDoBanco(prazo, c.loja);
    return { assunto: 'rescisao', pessoa: p.nome, saiuEm: p.saiuEm!, prazo, seguro, porque: cai ? `Ele ${cai}.` : '', contaChegou: p.rescisao.contaEm !== null };
  },
  previdencia: (p, _l, c) => {
    const s = afastamentosDeHoje(p.afastamentos, c.hoje)!;
    return { assunto: 'previdencia', pessoa: p.nome, dias: s.dias, quais: s.quais };
  },
  piso: (p, _l, c) => {
    const folha = proximoPagamento(c.hoje, c.loja.feriadosDaCidade);
    const { desde } = abaixoDoPiso({ salario: p.salario!, piso: p.piso!.centavos, pisoDesde: p.piso!.desde, admissao: p.admissao, ate: folha.doMes })!;
    return {
      assunto: 'piso', pessoa: p.nome, funcao: p.funcao, salario: p.salario!, piso: p.piso!.centavos, pisoEspecial: c.convencao?.pisoEspecial ?? null,
      pagamento: folha.dia, desde,
    };
  },
  ferias: (p, l, c) => {
    const m = p.naEscala.find((x) => l.id.endsWith(x.id))!;
    const dias = diasDas(m);
    // Marcadas direto na Escala, ninguém disse de que período são: a mensagem também não diz.
    const periodo = m.combinada && p.admissao ? periodoDeFerias(p.admissao, m.combinada.periodo) : null;
    return {
      assunto: 'ferias', pessoa: p.nome, comeca: m.comeca, termina: m.termina, dias, periodo: periodo && { inicio: periodo.inicio, fim: periodo.fim },
      pagarAte: datasDasFerias(m.comeca, dias, c.loja.feriadosDaCidade).pagar,
    };
  },
};

/** Só quando a gaveta oferece o botão `recado_<assunto>`: é ela que diz se o recado cabe agora. */
export const recadoDoPrazo = (assunto: RecadoDaGaveta, l: LinhaDoPrazo, c: ContextoDaGaveta): Recado => MONTAR[assunto](c.pessoa!, l, c);
