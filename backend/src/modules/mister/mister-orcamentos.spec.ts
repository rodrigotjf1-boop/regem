import { mesmosNumeros } from '../compras-prontas/envio/envio';
import { mensagemDoOrcamento, resumoDeMandar } from '../manutencao-nuvem/mister/orcamento-na-conversa';
import type { PreviaDoOrcamento } from '../manutencao-nuvem/orcamentos/orcamentos-envio.service';
import { PROCEDIMENTO_DO_ORCAMENTO } from '../manutencao-nuvem/orcamentos/proposta-do-orcamento';
import { lerEnviar, pedeEsteEnviar } from './mister-compras';
import { apresentacaoDoOrcamento, comAChave, fuiEuQuePedi, nomeDoOrcamento, orcamentoMostrado, porQueOPin, TEXTOS_DO_ORCAMENTO as T } from './mister-orcamentos';

/* eslint-disable @typescript-eslint/no-explicit-any */

const mensagem = (numero: number, nome: string, quem = 'Caio, por e-mail'): PreviaDoOrcamento['mensagens'][number] => ({
  rascunhoId: `r-${numero}`, numero, versao: 1, fornecedor: { id: `f-${numero}`, nome }, canal: 'email', para: `contato${numero}@exemplo.test`, quem, onde: `contato${numero}@exemplo.test`, impede: [], emPdf: false,
  assunto: 'Pedido de orçamento: Teste, Loja Centro', texto: 'Olá. Aqui é da Teste, Loja Centro. Queremos um orçamento.\n\nServiço: limpeza do duto\nPrecisamos até: quarta, 10/02\n\nPor favor, mande o preço.', marcas: [],
});
const previa = (mensagens: PreviaDoOrcamento['mensagens'], mais: Partial<PreviaDoOrcamento> = {}): PreviaDoOrcamento => ({
  tipo: 'orcamento', orcamentoId: 'o-1', frase: `enviar ${mensagens.map((m) => m.numero).join(' e ')}`, acao: 'mandar', porque: null, mensagens, valorCentavos: null, teto: null, pin: false, avisosDoPin: [], ...mais,
});
const mostrado = (p: PreviaDoOrcamento) => ({ orcamentoId: 'o-1', lojaId: 'l-1', nome: 'Coifa e duto', previa: p });

describe('"enviar 9", digitado', () => {
  it('só a frase sozinha vale, com um número ou vários, como a pessoa escreve no celular', () => {
    for (const [dito, numeros] of [
      ['enviar 4', [4]], ['Enviar 4.', [4]], ['*enviar 7, 8 e 9*', [7, 8, 9]], ['“enviar 4”', [4]], ['ENVIAR 1 e 2!', [1, 2]], ['enviar 4 4', [4]], ['  enviar   12 ', [12]],
    ] as [string, number[]][])
      expect([dito, lerEnviar(dito)]).toEqual([dito, numeros]);
    for (const outra of ['pode mandar', 'não enviar 4', 'enviar', 'enviar 4 agora', 'pode enviar 4', '4', 'enviar 4?', 'enviar quatro', 'enviar 1234567', '', null, undefined]) expect([outra, lerEnviar(outra)]).toEqual([outra, null]);
  });

  it('os mesmos números, em qualquer ordem; a mais ou a menos, não', () => {
    expect([mesmosNumeros([7, 8], [8, 7]), mesmosNumeros([7], [7, 8]), mesmosNumeros([7, 8], [7]), mesmosNumeros([], [])]).toEqual([true, false, false, false]);
    expect(pedeEsteEnviar('Para mandar, digite *enviar 7, 8 e 9*.', [9, 8, 7])).toBe(true);
    expect(pedeEsteEnviar('Para mandar, digite *enviar 7*.', [7, 8])).toBe(false);
    // O número de outra coisa não é o da frase.
    expect(pedeEsteEnviar('O pedido de orçamento 7 já foi.', [7])).toBe(false);
  });

  it('responde ao último pedido desta frase: o meu diz "pedido de orçamento", e a conferência fiscal também usa "enviar"', () => {
    const { texto, memoria } = mensagemDoOrcamento(mostrado(previa([mensagem(6, 'Duto Limpo')])), null);
    const doFiscal = 'São 6 produtos. Para corrigir, digite "enviar 6".';
    const dasCompras = 'O rascunho 6 está pronto. Para mandar, digite enviar 6.';
    expect([fuiEuQuePedi([texto], [6]), fuiEuQuePedi([memoria], [6])]).toEqual([true, true]);
    expect([fuiEuQuePedi([memoria, doFiscal], [6]), fuiEuQuePedi([doFiscal, memoria], [6]), fuiEuQuePedi([dasCompras, memoria], [6])]).toEqual([true, false, false]);
    // O pedido de outro número, no meio, não atrapalha. Sem nenhum, não se adivinha.
    expect([fuiEuQuePedi(['digite "enviar 3"', memoria], [6]), fuiEuQuePedi([], [6]), fuiEuQuePedi([memoria], [7])]).toEqual([true, false, false]);
    // O que eu mesmo repito continua sendo meu; o que diz que os números são de mensagens diferentes não vira o último pedido.
    expect([T.digite('enviar 6'), T.semPin('enviar 6')].map((t) => fuiEuQuePedi([t, doFiscal], [6]))).toEqual([true, true]);
    for (const t of [T.misturados, T.deVarios]) expect([lerEnviar(t), /enviar\W+\d/i.test(t)]).toEqual([null, false]);
  });
});

describe('o que a IA e a pessoa recebem', () => {
  it('à IA vai que a mensagem está abaixo, com os números e os nomes: nem o texto, nem o endereço, nem a frase de mandar', () => {
    const p = previa([mensagem(7, 'Duto Limpo'), mensagem(8, 'Exaustec')]);
    const dados = orcamentoMostrado(p, 'Diga isto junto.');
    expect(dados).toEqual({ mostrada: true, numeros: [7, 8], para: ['Duto Limpo', 'Exaustec'], nota: 'Diga isto junto.', siga: expect.stringContaining('não diga que mandou') });
    expect(JSON.stringify(dados)).not.toMatch(/Olá|exemplo\.test|enviar/);
    expect(orcamentoMostrado(p, null)).not.toHaveProperty('nota');
  });

  it('pedida duas vezes na mesma resposta, a mensagem tem a mesma chave, em qualquer ordem', () => {
    const m = { texto: 'x', memoria: 'y' };
    expect(comAChave(m, [{ id: 'b' }, { id: 'a' }])).toEqual({ ...m, chave: 'orcamento:a,b' });
  });

  it('esperando a frase, o cartão diz onde digitar; esperando o PIN, a página diz o que vai e quem escolhe', () => {
    const p = previa([mensagem(7, 'Duto Limpo'), mensagem(8, 'Exaustec', 'Exaustec, por e-mail')], { pin: true });
    const parametros = { resumo: resumoDeMandar(mostrado(p)), frase: p.frase, numeros: [7, 8] };
    const itens = [
      'Duto Limpo: Caio, por e-mail, em contato7@exemplo.test', 'Exaustec, por e-mail, em contato8@exemplo.test', 'Serviço: limpeza do duto', 'Precisamos até: quarta, 10/02',
    ];
    expect(apresentacaoDoOrcamento({ procedimento: PROCEDIMENTO_DO_ORCAMENTO, parametros }, 'frase')).toEqual({
      titulo: 'Mandar os pedidos de orçamento 7 e 8: Coifa e duto.', itens, detalhe: 'Para mandar, digite "enviar 7 e 8" na conversa.', valor: null, botao: 'Mandar',
    });
    expect(apresentacaoDoOrcamento({ procedimento: PROCEDIMENTO_DO_ORCAMENTO, parametros }, 'pin')).toEqual({
      titulo: 'Mandar os pedidos de orçamento 7 e 8: Coifa e duto?', itens, detalhe: expect.stringMatching(/^Vai a mensagem que você viu.*quem escolhe e fecha com a empresa é você\.$/), valor: null, botao: 'Mandar',
    });
    expect(apresentacaoDoOrcamento({ procedimento: 'manutencao_feita', parametros }, 'pin')).toBeNull();
    // A linha velha, sem os parâmetros, ainda diz do que se trata.
    expect(apresentacaoDoOrcamento({ procedimento: PROCEDIMENTO_DO_ORCAMENTO }, 'pin')).toMatchObject({ titulo: 'Mandar o pedido de orçamento?', itens: [] });
  });

  it('o que venceu tem nome, e a mensagem do link diz o que vai, por que o PIN e até quando', () => {
    expect([nomeDoOrcamento({ numeros: [9] }), nomeDoOrcamento({ numeros: [7, 8] }), nomeDoOrcamento(null)]).toEqual([
      'para mandar o pedido de orçamento 9', 'para mandar os pedidos de orçamento 7 e 8', 'para mandar o pedido de orçamento',
    ]);
    expect(porQueOPin({ avisosDoPin: [] })).toBeNull();
    expect(T.link('Mandar o pedido de orçamento 9.', 'O PIN entra porque Exaustec é contato novo.', '11:10')).toBe(
      'Vou fazer:\nMandar o pedido de orçamento 9.\n\nO PIN entra porque Exaustec é contato novo.\n\nConfirme no Regem com o seu PIN de aprovação. O pedido vale até 11:10.',
    );
    expect(T.link('x', null, '11:10')).not.toMatch(/null|\n\n\n/);
  });

  it('nenhuma frase promete o que não se sabe, nem diz que o Regem contrata', () => {
    const frases = Object.values(T).map((f) => (typeof f === 'function' ? (f as any)('enviar 9', null, '11:10') : f));
    for (const f of frases) expect(f).not.toMatch(/contratei|contratad|fechei|—|null|undefined/i);
    expect(T.naoConfirmado).toMatch(/Confira em Tarefas › Manutenção antes de mandar de novo/);
  });
});
