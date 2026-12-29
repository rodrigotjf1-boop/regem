import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { EnvioNaTela } from '../../compras-prontas/envio/envio.telas';
import type { NumeroAchado, PreviaDoOrcamento } from '../orcamentos/orcamentos-envio.service';
import type { OrcamentosService } from '../orcamentos/orcamentos.service';
import type { TelaDoOrcamento } from '../orcamentos/orcamentos.tela';
import {
  ateQuando,
  deQuemSao,
  desfechoDeMandar,
  type EmpresaDita,
  escolherEmpresas,
  lerPedidoDeOrcamento,
  mensagemDoOrcamento,
  mostreiOMesmo,
  oQueMostrei,
  osPedidos,
  paraComparar,
  porQueNaoEstes,
  porQueNaoPedir,
  porQueNaoVai,
  resumoDeMandar,
} from './orcamento-na-conversa';

// O pedido de orçamento na conversa, a partir das respostas que o servidor deu de verdade (as mesmas do roteiro das telas, gravadas pela
// `manutencao-nuvem-roteiro-pg.spec.ts`).

type Novo = Awaited<ReturnType<OrcamentosService['novo']>>;
const GRAVADAS: Record<string, unknown> = JSON.parse(readFileSync(join(__dirname, '../../../../../frontend/roteiros/manutencao-nuvem-respostas.json'), 'utf8'));
const de = <T>(nome: string): T => {
  if (!(nome in GRAVADAS)) throw new Error(`não há a resposta "${nome}"`);
  return structuredClone(GRAVADAS[nome]) as T;
};
const NOVO = de<Novo>('orcamento novo · duto');
const FALTA_MANDAR = de<TelaDoOrcamento>('orcamento · duto, falta mandar');
const JA_FORAM = de<TelaDoOrcamento>('orcamento · duto');
const UMA = de<PreviaDoOrcamento>('previa · uma, conhecida');
const AS_TRES = de<PreviaDoOrcamento>('previa · as três, com o PIN');
const mostrado = (previa: PreviaDoOrcamento) => ({ orcamentoId: 'o', lojaId: 'centro', nome: 'Coifa e duto', previa });
const linhaDe = (t: TelaDoOrcamento, nome: string): string => t.empresas.find((e) => e.nome === nome)!.id;

describe('o que a pessoa disse', () => {
  it('lê só os campos dela: o vazio é "não disse", e o que não é número ou nome cai fora', () => {
    expect(lerPedidoDeOrcamento({})).toEqual({ tipo: null, qual: '', oQue: '', ate: '', empresas: [], numeros: [] });
    expect(
      lerPedidoDeOrcamento({
        tipoDoOrcamento: 'conserto_de_aparelho', qual: ' geladeira  dos molhos ', oQueOrcar: 'troca do compressor', precisaAte: '2027-02-10', aQuem: ['Duto Limpo', 'Duto Limpo', '', 7], numeros: [9, '7', 9, 0, -2, 1.5, 'nove', 9_999_999],
      }),
    ).toEqual({ tipo: 'conserto_de_aparelho', qual: 'geladeira dos molhos', oQue: 'troca do compressor', ate: '2027-02-10', empresas: ['Duto Limpo', '7'], numeros: [9, 7] });
    expect(lerPedidoDeOrcamento({ tipoDoOrcamento: 'compra', oQueOrcar: '.', aQuem: 'Duto Limpo', numeros: '9' })).toMatchObject({ tipo: null, oQue: '', empresas: [], numeros: [] });
  });

  it('até quando: o dia dito, conferido; sem ele, o da agenda', () => {
    expect(ateQuando('', '2027-02-10', '2027-01-28')).toEqual({ ate: '2027-02-10' });
    expect(ateQuando('', null, '2027-01-28')).toEqual({ ate: null });
    expect(ateQuando('2027-02-05', '2027-02-10', '2027-01-28')).toEqual({ ate: '2027-02-05' });
    expect(ateQuando('2027-01-28', null, '2027-01-28')).toEqual({ ate: '2027-01-28' });
    expect(ateQuando('2027-01-27', null, '2027-01-28')).toEqual({ erro: expect.stringMatching(/já passou/) });
    expect(ateQuando('2027-02-30', null, '2027-01-28')).toEqual({ erro: expect.stringMatching(/não existe/) });
  });

  it('o que não dá para pedir diz por quê e onde se resolve', () => {
    expect(porQueNaoPedir(NOVO)).toBeNull();
    expect(porQueNaoPedir({ ...NOVO, emUso: false })).toMatch(/fora da agenda\. Primeiro ela volta, em Tarefas › Manutenção\.$/);
    expect(porQueNaoPedir({ ...NOVO, emUso: false, de: { ...NOVO.de, que: 'aparelho' } })).toMatch(/fora de uso/);
    expect(porQueNaoPedir({ ...NOVO, naoPede: 'O presidente deixou os pedidos de orçamento só com ele.' })).toBe(
      'O presidente deixou os pedidos de orçamento só com ele. O orçamento que a loja receber pode ser anotado em Tarefas › Manutenção.',
    );
  });
});

describe('para quem vai', () => {
  const dita = (nome: string, ...achadas: string[]): EmpresaDita => ({ nome, achadas: achadas.map((n) => ({ fornecedorId: `cadastro de ${n}`, nome: n })) });
  const novas = (x: ReturnType<typeof escolherEmpresas>) => ('erro' in x ? x : x.novas);

  it('sem nomes e sem orçamento aberto: quem costuma fazer este serviço e está no cadastro, até o limite da loja', () => {
    const [limpo] = NOVO.empresas;
    // A "Esgoto Fácil" a loja só conhece pelo nome: fica de fora.
    expect(escolherEmpresas({ novo: NOVO, aberto: null, ditas: [] })).toEqual({ daqui: [], novas: [limpo.fornecedorId] });
    const quatro = ['a', 'b', 'c', 'd'].map((id) => ({ ...limpo, fornecedorId: id }));
    expect(novas(escolherEmpresas({ novo: { ...NOVO, empresas: quatro }, aberto: null, ditas: [] }))).toEqual(['a', 'b', 'c']);
    expect(novas(escolherEmpresas({ novo: { ...NOVO, empresas: quatro, quantas: 1 }, aberto: null, ditas: [] }))).toEqual(['a']);
    // Um orçamento só não se compara com nada.
    expect([paraComparar(1, 3), paraComparar(2, 3), paraComparar(3, 3)]).toEqual([expect.stringMatching(/comparar com mais 2 empresas/), expect.stringMatching(/comparar com mais uma empresa,/), null]);
  });

  it('quem só veio por outro serviço não entra sozinho: a pergunta diz quem é', () => {
    const gordura = de<Novo>('orcamento novo · gordura');
    expect(escolherEmpresas({ novo: gordura, aberto: null, ditas: [] })).toEqual({
      erro: 'Pergunte a quais empresas pedir, até 3, e chame de novo com os nomes: o pedido só vai a quem está em Cadastros › Fornecedores. Já fizeram outro serviço aqui: Duto Limpo. A loja conhece, mas não cadastrou: Esgoto Fácil (fez a última vez).',
    });
  });

  it('sem ninguém no cadastro: pergunta a quem, e diz quem a loja conhece só pelo nome', () => {
    const semNinguem = { ...NOVO, empresas: NOVO.empresas.filter((e) => !e.fornecedorId) };
    expect(escolherEmpresas({ novo: semNinguem, aberto: null, ditas: [] })).toEqual({
      erro: 'Pergunte a quais empresas pedir, até 3, e chame de novo com os nomes: o pedido só vai a quem está em Cadastros › Fornecedores. A loja conhece, mas não cadastrou: Esgoto Fácil (já fez um serviço aqui).',
    });
    expect(escolherEmpresas({ novo: { ...semNinguem, empresas: [], quantas: 1 }, aberto: null, ditas: [] })).toEqual({ erro: expect.stringMatching(/uma de cada vez, e chame de novo .*Fornecedores\.$/) });
  });

  it('com um orçamento aberto: as que ainda não receberam; quando todas já receberam, diz isso e pergunta', () => {
    expect(escolherEmpresas({ novo: NOVO, aberto: FALTA_MANDAR, ditas: [] })).toEqual({ daqui: FALTA_MANDAR.empresas.map((e) => e.id), novas: [] });
    expect(escolherEmpresas({ novo: { ...NOVO, quantas: 2 }, aberto: FALTA_MANDAR, ditas: [] })).toEqual({ daqui: FALTA_MANDAR.empresas.slice(0, 2).map((e) => e.id), novas: [] });
    expect(escolherEmpresas({ novo: NOVO, aberto: JA_FORAM, ditas: [] })).toEqual({ erro: expect.stringMatching(/já receberam o pedido ou já responderam/) });
  });

  it('com nomes: só elas, achadas no orçamento ou no cadastro, sem acento nem maiúscula', () => {
    expect(escolherEmpresas({ novo: NOVO, aberto: FALTA_MANDAR, ditas: [dita('a exaustec'), dita('Exaustão Rio', 'Exaustão Rio')] })).toEqual({ daqui: [linhaDe(FALTA_MANDAR, 'Exaustec')], novas: ['cadastro de Exaustão Rio'] });
    // A mesma dita duas vezes entra uma vez só.
    expect(novas(escolherEmpresas({ novo: NOVO, aberto: null, ditas: [dita('Duto', 'Duto Limpo'), dita('duto limpo', 'Duto Limpo')] }))).toEqual(['cadastro de Duto Limpo']);
  });

  it('o nome que ninguém tem, o que serve a duas e o que passa do limite não viram pedido', () => {
    const erro = (ditas: EmpresaDita[], mais: Partial<Novo> = {}, aberto: TelaDoOrcamento | null = null): string => {
      const x = escolherEmpresas({ novo: { ...NOVO, ...mais }, aberto, ditas });
      return 'erro' in x ? x.erro : `não recusou: ${JSON.stringify(x)}`;
    };
    expect(erro([dita('Zé das Coifas')])).toBe('Não achei "Zé das Coifas" em Cadastros › Fornecedores, e o pedido só vai a quem está lá. A pessoa cadastra a empresa, com o e-mail ou o WhatsApp dela, e pede de novo.');
    expect(erro([dita('Duto', 'Duto Limpo', 'Duto Bom')])).toMatch(/^Há mais de um: Duto Limpo; Duto Bom\./);
    expect(erro([dita('A', 'A'), dita('B', 'B')], { quantas: 1 })).toMatch(/^Nesta loja, o pedido vai para uma empresa de cada vez\. Quem muda isso é o presidente/);
    expect(erro([dita('A', 'A'), dita('B', 'B')], { cabem: 1 })).toMatch(/só mais 1/);
    expect(erro([dita('A', 'A')], { cabem: 0 })).toMatch(/nenhuma mais/);
  });

  it('quem já recebeu ou já respondeu não recebe de novo: diz como está, com as palavras da empresa marcadas como dela', () => {
    const jaRespondeu = escolherEmpresas({ novo: NOVO, aberto: JA_FORAM, ditas: [dita('Exaustec')] });
    expect(jaRespondeu).toEqual({ erro: expect.stringMatching(/^A mensagem não vai agora a esta empresa\. Exaustec: respondeu\..*Ela escreveu: "Duto, filtros e laudo com foto"/) });
    const soPeloNome = { ...FALTA_MANDAR, empresas: FALTA_MANDAR.empresas.map((e) => ({ ...e, fornecedorId: null, pode: { ...e.pode, mandar: false } })) };
    expect(escolherEmpresas({ novo: NOVO, aberto: soPeloNome, ditas: [dita('Exaustec')] })).toEqual({ erro: expect.stringMatching(/Ela não está em Cadastros › Fornecedores: quem fala com ela é a loja\.$/) });
  });
});

describe('os números ditos', () => {
  const meu = (numero: number, orcamentoId = 'o'): NumeroAchado => ({ numero, daqui: { orcamentoId, empresaId: `linha ${numero}`, lojaId: 'centro' } });
  const das_compras = (numero: number): NumeroAchado => ({ numero, daqui: null });

  it('todos do mesmo orçamento, na ordem em que foram ditos', () => {
    expect(deQuemSao([9, 7], [meu(7), meu(9)])).toEqual({ que: 'deste', orcamentoId: 'o', lojaId: 'centro', empresas: ['linha 9', 'linha 7'] });
  });
  it('das compras, misturados, de dois orçamentos ou nenhum: cada um diz o que é', () => {
    const porque = (numeros: number[], achados: NumeroAchado[]): string => {
      const d = deQuemSao(numeros, achados);
      return d.que === 'deste' ? 'deste' : `${d.que}: ${porQueNaoEstes(d)}`;
    };
    expect(porque([4], [das_compras(4)])).toBe('das_compras: O número 4 é de uma mensagem das compras, e não de um orçamento da manutenção.');
    expect(porque([4, 5], [das_compras(4), das_compras(5)])).toBe('das_compras: Os números 4 e 5 são de mensagens das compras, e não de um orçamento da manutenção.');
    expect(porque([4, 9], [das_compras(4), meu(9)])).toMatch(/^misturados: .*uma de cada vez\.$/);
    expect(porque([7, 9], [meu(7, 'o'), meu(9, 'outro')])).toMatch(/^de_varios: .*orçamentos diferentes/);
    expect(porque([9, 10], [meu(9)])).toBe('nao_achei: Não achei o número 10 entre as mensagens que esta pessoa vê.');
    expect(porque([10], [])).toMatch(/^nao_achei:/);
  });
});

describe('a mensagem mostrada', () => {
  it('uma empresa conhecida: o texto inteiro, para quem vai e, por último, o que digitar', () => {
    const { texto, memoria } = mensagemDoOrcamento(mostrado(UMA), null);
    expect(texto).toBe(
      [
        '*Pedido de orçamento 1: Coifa e duto*',
        'Vai para Duto Limpo: Caio, por e-mail, em dutolimpo@exemplo.test.',
        UMA.mensagens[0].texto,
        'Para mandar, digite *enviar 1*.',
      ].join('\n\n'),
    );
    expect(memoria).toBe('Mostrei o pedido de orçamento 1 (Coifa e duto), para Duto Limpo. Ainda não foi. Para mandar, a pessoa digita "enviar 1".');
  });

  it('as três do desenho: a lista com o número de cada uma, o mesmo texto, por que o PIN entra e a frase', () => {
    const { texto, memoria } = mensagemDoOrcamento(mostrado(AS_TRES), 'Loja Centro', 'Mudou desde que eu mostrei. Confira como está agora:');
    expect(texto).toBe(
      [
        'Mudou desde que eu mostrei. Confira como está agora:',
        '*Pedidos de orçamento 1, 2 e 3: Coifa e duto*\nLoja Centro',
        '1. Duto Limpo: Caio, por e-mail, em dutolimpo@exemplo.test.\n2. Exaustec, por e-mail, em exaustec@exemplo.test.\n3. Coifa & Cia, por e-mail, em coifacia@exemplo.test.',
        `O mesmo texto para todas:\n${AS_TRES.mensagens[0].texto}`,
        AS_TRES.avisosDoPin.join('\n'),
        'Para mandar, digite *enviar 1, 2 e 3*.',
      ].join('\n\n'),
    );
    expect(AS_TRES.avisosDoPin.join(' ')).toMatch(/PIN/);
    expect(memoria).toContain('os pedidos de orçamento 1, 2 e 3');
  });

  it('o PIN é avisado também quando o motivo não o cita; o PDF e o WhatsApp dizem como vai', () => {
    const [m] = UMA.mensagens;
    const outra = { ...UMA, pin: true, avisosDoPin: ['O contato de Duto Limpo mudou desde o último envio.'], mensagens: [{ ...m, canal: 'whatsapp' as const, quem: 'Caio, por WhatsApp', onde: 'Final 31. Aceitou receber em 12/01.', emPdf: true }] };
    const { texto } = mensagemDoOrcamento(mostrado(outra), null);
    expect(texto).toContain('Vai para Duto Limpo: Caio, por WhatsApp. Final 31. Aceitou receber em 12/01.\n');
    expect(texto).toContain('O texto vai num PDF, junto da mensagem.\nO contato de Duto Limpo mudou desde o último envio.\nDepois de digitar, peço o seu PIN de aprovação.');
  });

  it('a página do PIN e a tela repetem o que vai, a quem e o que se pede', () => {
    expect(resumoDeMandar(mostrado(AS_TRES)).split('\n')).toEqual([
      'Mandar os pedidos de orçamento 1, 2 e 3: Coifa e duto.',
      '• Duto Limpo: Caio, por e-mail, em dutolimpo@exemplo.test',
      '• Exaustec, por e-mail, em exaustec@exemplo.test',
      '• Coifa & Cia, por e-mail, em coifacia@exemplo.test',
      '• Serviço: limpeza do duto, com laudo (coifa e duto)',
      '• Precisamos até: quarta, 10/02',
    ]);
    expect(osPedidos([9])).toBe('o pedido de orçamento 9');
  });

  it('sem canal, não vai, e diz o que falta', () => {
    const [m] = UMA.mensagens;
    expect(porQueNaoVai(UMA)).toBeNull();
    expect(porQueNaoVai({ mensagens: [{ ...m, canal: null, para: null, quem: null, onde: null, impede: ['Falta o e-mail dele.', 'Falta o WhatsApp dele.'] }] })).toBe('Não dá para mandar a Duto Limpo. Falta o e-mail dele. Falta o WhatsApp dele.');
  });

  it('o que a pessoa viu é o que vai: outra versão, outro contato ou outro texto é outra mensagem', () => {
    const viu = oQueMostrei(AS_TRES);
    expect(viu).toHaveLength(3);
    expect(mostreiOMesmo(viu, [...oQueMostrei(AS_TRES)].reverse())).toBe(true);
    for (const muda of [{ versao: 2 }, { para: 'outro@exemplo.test' }, { texto: 'Olá.' }, { canal: 'whatsapp' as const }]) expect(mostreiOMesmo(viu, [{ ...viu[0], ...muda }, viu[1], viu[2]])).toBe(false);
    expect(mostreiOMesmo(viu, viu.slice(0, 2))).toBe(false);
  });
});

describe('no que deu', () => {
  const envio = (situacao: EnvioNaTela['situacao'], para: string, frase: string | null = null): EnvioNaTela => ({ situacao, para, frase }) as EnvioNaTela;

  it('diz para quem foi, e que quem escolhe é a pessoa; por e-mail, onde a resposta chega', () => {
    expect(desfechoDeMandar([envio('mandado', 'Caio, por WhatsApp')], [], false)).toEqual({
      feita: true, texto: 'Mandado para Caio, por WhatsApp. Os orçamentos ficam lado a lado em Tarefas › Manutenção, e quem escolhe é você.',
    });
    expect(desfechoDeMandar([envio('mandado', 'Caio, por e-mail'), envio('mandado', 'Exaustec, por e-mail')], ['Anote o que ficou por fora.'], true).texto).toBe(
      'Mandado para Caio, por e-mail; Exaustec, por e-mail. Os orçamentos ficam lado a lado em Tarefas › Manutenção, e quem escolhe é você. A resposta vai para o seu e-mail: quando ela chegar, anote lá o preço e o dia. Anote o que ficou por fora.',
    );
  });
  it('o que não saiu e o que não se sabe não são "mandado"', () => {
    const parte = desfechoDeMandar([envio('mandado', 'Caio, por e-mail'), envio('nao_saiu', 'Exaustec, por e-mail', 'O e-mail não foi aceito.'), envio('nao_sei', 'Coifa & Cia, por WhatsApp')], [], false);
    expect(parte.feita).toBe(true);
    expect(parte.texto).toMatch(/^Mandado para Caio, por e-mail\. Não saiu para Exaustec, por e-mail: o e-mail não foi aceito\. Para Coifa & Cia, por WhatsApp: não sei se a mensagem foi/);
    expect(desfechoDeMandar([envio('nao_saiu', 'Caio, por e-mail')], [], false)).toEqual({ feita: false, texto: 'a mensagem não saiu para Caio, por e-mail.' });
    expect(desfechoDeMandar([envio('nao_sei', 'Caio, por e-mail')], [], true)).toEqual({ feita: false, texto: expect.stringMatching(/^Para Caio, por e-mail: não sei se a mensagem foi/) });
  });
});
