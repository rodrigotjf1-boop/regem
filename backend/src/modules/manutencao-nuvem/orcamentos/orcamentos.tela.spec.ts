import type { EnvioLido } from '../../compras-prontas/envio/envio.banco';
import { relogioDaLoja } from '../../cozinha/cozinha-contas';
import type { LojaNaNuvem } from '../manutencao-nuvem.comum';
import type { EmpresaLida } from './orcamentos.leitura';
import { type ParaATela, podeSair, resumoDoOrcamento, telaDoOrcamento } from './orcamentos.tela';
import type { OrcamentoDePe } from './orcamentos-de-pe';

/* eslint-disable @typescript-eslint/no-explicit-any */

const HOJE = '2027-01-28';
const AGORA = Date.parse('2027-01-28T10:00:00-03:00');
const loja = { id: 'loja', nome: 'Loja Centro', fuso: 'America/Sao_Paulo', agora: AGORA, hoje: HOJE, relogio: relogioDaLoja('America/Sao_Paulo'), nuvem: { quantasEmpresas: 3 } } as unknown as LojaNaNuvem;

const empresa = (id: string, mais: Partial<EmpresaLida> = {}): EmpresaLida => ({
  id,
  fornecedorId: `cadastro-${id}`,
  nome: id,
  rascunhoId: `rascunho-${id}`,
  precoCentavos: null,
  vemEm: null,
  inclui: null,
  naoFaz: false,
  anotadoEm: mais.precoCentavos !== undefined || mais.naoFaz ? AGORA - 60_000 : null,
  anotadoPor: 'marina',
  anotadoPorNome: 'Marina Lopes',
  escolhidaEm: null,
  escolhidaPorNome: null,
  ...mais,
});
const orcamento = (empresas: EmpresaLida[], mais: Partial<OrcamentoDePe['o']> = {}, vale = true): OrcamentoDePe =>
  ({
    o: { id: 'o', lojaId: 'loja', servicoId: 's', aparelhoId: null, oQue: 'limpeza do duto', ate: '2027-02-10', encerradoEm: null, versao: 4, criadoEm: AGORA - 86_400_000, criadoPorNome: 'Marina Lopes', empresas, ...mais },
    de: { que: 'servico', id: 's', nome: 'Coifa e duto', loja, emUso: true },
    vale,
  }) as unknown as OrcamentoDePe;
const envio = (situacao: string, mais: Partial<Record<keyof EnvioLido, unknown>> = {}): EnvioLido =>
  ({
    id: 'envio', rascunhoId: 'r', numero: 9, versao: 1, lojaId: 'loja', listaId: null, fornecedor: { id: 'f', nome: 'Duto Limpo', telefone: '(21) 90000-0000' }, situacao, canal: 'whatsapp', para: '(21) 90000-0031',
    contato: 'Caio', texto: 'Olá', quem: { id: 'ana', nome: 'Ana Prado' }, motivo: null, reservadoEm: new Date(AGORA - 60_000).toISOString(), responderAte: null, respondidoEm: null, respostas: [], ...mais,
  }) as unknown as EnvioLido;
const tela = (x: OrcamentoDePe, p: Partial<ParaATela> = {}, envios: Record<string, EnvioLido> = {}) =>
  telaDoOrcamento(x, { lojas: [loja], ve: true, muda: true, quemId: 'ana', naoPede: null, comprasLigada: true, quem: 'Loja Centro', envios: new Map(Object.entries(envios)), ...p });

describe('a situação de cada empresa', () => {
  it('sai do que a loja anotou; sem anotação, do envio; e sem envio, de por onde o pedido vai', () => {
    const casos: [Partial<EmpresaLida>, EnvioLido | null, Partial<ParaATela>, string, string][] = [
      [{ precoCentavos: 100, escolhidaEm: AGORA }, null, {}, 'escolhida', 'Escolhida'],
      [{ precoCentavos: 100 }, envio('mandado'), {}, 'respondeu', 'Respondeu'],
      [{ naoFaz: true }, envio('mandado'), {}, 'nao_faz', 'Não faz'],
      [{}, null, {}, 'falta_mandar', 'Falta mandar'],
      [{}, null, { comprasLigada: false }, 'por_fora', 'Esperando a resposta'],
      [{ fornecedorId: null }, null, {}, 'por_fora', 'Esperando a resposta'],
      [{}, envio('mandado'), {}, 'mandado', 'Esperando a resposta'],
      [{}, envio('mandado', { respondidoEm: new Date(AGORA).toISOString() }), {}, 'respondido', 'Respondeu: falta anotar'],
      [{}, envio('mandado', { responderAte: new Date(AGORA - 1000).toISOString() }), {}, 'sem_resposta', 'Sem resposta'],
      [{}, envio('nao_saiu', { motivo: 'O e-mail dele não foi aceito.' }), {}, 'nao_saiu', 'Não saiu'],
      [{}, envio('nao_sei'), {}, 'nao_sei', 'Não sei se foi'],
      [{}, envio('mandando', { reservadoEm: new Date(AGORA - 5 * 60_000).toISOString() }), {}, 'nao_sei', 'Não sei se foi'],
      [{}, envio('nao_entregue'), {}, 'nao_entregue', 'Não chegou a ela'],
    ];
    for (const [mais, ultimo, p, situacao, selo] of casos) {
      const [e] = tela(orcamento([empresa('x', mais)]), p, ultimo ? { 'rascunho-x': ultimo } : {}).empresas;
      expect([situacao, selo]).toEqual([e.situacao, e.selo]);
      expect(e.linha.length).toBeGreaterThan(5);
    }
  });

  it('a mensagem pode ir de novo quando não saiu ou não chegou, e nunca com uma a caminho ou depois da resposta', () => {
    const e = { anotadoEm: null, fornecedorId: 'f' };
    expect(podeSair(e, null)).toBe(true);
    expect((['nao_saiu', 'nao_entregue', 'mandando', 'mandado', 'nao_sei'] as const).map((situacao) => podeSair(e, { situacao }))).toEqual([true, true, false, false, false]);
    expect([podeSair({ ...e, anotadoEm: 1 }, null), podeSair({ ...e, fornecedorId: null }, null)]).toEqual([false, false]);
    // Quem não manda pedido não ganha o botão, e com o envio desligado ninguém ganha.
    for (const p of [{ naoPede: 'Só o presidente' }, { comprasLigada: false }]) expect(tela(orcamento([empresa('x')]), p).empresas[0].pode.mandar).toBe(false);
  });

  it('quem não vê valores não recebe o campo do preço, nem a sugestão, e só corrige o que ele mesmo anotou', () => {
    const x = orcamento([empresa('dela', { precoCentavos: 98_000, inclui: 'Laudo, R$ 50 a mais por foto' }), empresa('outra', { precoCentavos: 1, anotadoPor: 'ana' }), empresa('calada')]);
    const veio = tela(x, { ve: false, quemId: 'marina' }, { 'rascunho-calada': envio('mandado', { respostas: [{ em: '2027-01-28T09:00:00-03:00', texto: 'R$ 980,00', quem: null }], respondidoEm: '2027-01-28T09:00:00-03:00' }) });
    expect(JSON.stringify(veio)).not.toMatch(/R\$\s*\d|980|precoCentavos|sugestao/);
    expect(veio.empresas.map((e) => [e.preco, e.pode.anotar, e.pode.escolher])).toEqual([['Com o presidente', true, false], ['Com o presidente', false, false], [null, true, false]]);
    expect(veio.empresas[0].inclui).toBe('Tem valores: quem vê os valores lê aqui.');
    expect(tela(x).empresas.map((e) => [e.precoCentavos, e.pode.anotar, e.pode.escolher])).toEqual([[98_000, true, true], [1, true, true], [null, true, false]]);
  });
});

describe('o orçamento na tela', () => {
  it('o resumo conta os que chegaram e os que faltam, ou diz a escolhida', () => {
    const [com, sem, nao] = [empresa('Com', { precoCentavos: 10 }), empresa('Sem'), empresa('Nao', { naoFaz: true })];
    expect(resumoDoOrcamento([sem], HOJE)).toBe('Ninguém respondeu ainda');
    expect(resumoDoOrcamento([nao], HOJE)).toBe('Nenhuma faz este serviço');
    expect(resumoDoOrcamento([com, sem, nao], HOJE)).toBe('1 orçamento chegou, 1 sem resposta');
    expect(resumoDoOrcamento([com, { ...com, nome: 'B' }], HOJE)).toBe('2 orçamentos chegaram');
    expect(resumoDoOrcamento([{ ...com, escolhidaEm: 1, vemEm: '2027-02-06' }, sem], HOJE)).toBe('Escolhida: Com, para sábado, 06/02');
  });

  it('o que acabou não oferece nada, e diz por quê; o que vale traz o texto para copiar a quem pede', () => {
    const vale = tela(orcamento([empresa('x')]));
    expect(vale).toMatchObject({ aberto: true, fim: null, precisa: 'Precisa até quarta, 10/02', pode: { pedirMais: true, encerrar: true, porque: null } });
    expect(vale.texto).toContain('Olá. Aqui é da Loja Centro.');
    expect(tela(orcamento([empresa('x')]), { muda: false })).toMatchObject({ texto: null, pode: { pedirMais: false, encerrar: false } });
    const feito = tela(orcamento([empresa('x', { precoCentavos: 10 })], {}, false));
    expect(feito).toMatchObject({ aberto: false, fim: 'O serviço já foi feito: este orçamento acabou.', pode: { pedirMais: false, encerrar: false } });
    expect(feito.empresas[0].pode).toEqual({ anotar: false, escolher: false, desfazerEscolha: false, mandar: false, resolver: false });
    expect(tela(orcamento([empresa('x')], { encerradoEm: AGORA }, false)).fim).toMatch(/^Encerrado /);
    expect(tela(orcamento([empresa('x')], { ate: '2027-01-20' })).precisa).toBe('Precisa o quanto antes');
    // Dez empresas é o teto: não cabe mais nenhuma.
    expect(tela(orcamento(Array.from({ length: 10 }, (_, i) => empresa(`e${i}`))))).toMatchObject({ cabem: 0, pode: { pedirMais: false } });
  });
});
