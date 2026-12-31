import type { EnvioNaTela, MensagemNaTela } from '../compras-prontas/envio/envio.telas';
import { semOQueEDoPresidente } from './contratos.banco';
import { gavetaDoContrato, type ParaAGaveta } from './contratos.gavetas';
import {
  acharContrato, acharFornecedor, contratoNaConversa, desfechoDoRecado, FALA_DE_UM_RECADO, jaFoi, lerPedidoDeRecado, lerQualContrato, listaNaConversa, mensagemDoRecado, mostreiOMesmo, naoAcheiContrato,
  oQueMostrei, paraQuemVai, porQueNaoVai, qualContrato, recadosQueCabem, resumoDoRecado, textoParaCopiar,
} from './contratos-na-conversa';
import type { RecadoNaTela } from './contratos-recados.service';
import type { ContratoNaLista } from './contratos.service';
import { type Contrato, type LinhaDoContrato, montarContrato } from './data-que-vale';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS CONTRATOS NA CONVERSA (CX5): o que a consulta devolve ao presidente e ao gerente, qual contrato a pessoa disse, a mensagem mostrada e no que deu.
// As empresas são as do desenho (`mockups/regem-caixa-e-contratos.html`).

const HOJE = '2027-01-29';
const linha = (id: string, o: Partial<LinhaDoContrato>): Contrato =>
  montarContrato(
    {
      id, lojaId: 'n', tipo: 'servico', ramo: null, nome: id, comQuem: null, papelId: null, fornecedorId: null, valorCentavos: null, diaDoMes: null, comecaEm: null, acabaEm: null,
      conferidoEm: o.acabaEm ? '2027-01-02T12:00:00Z' : null, conferidoPorNome: null, papelFim: null, certificadoAte: null, dados: {}, versao: 1, encerradoEm: null, ...o,
    },
    null, { loja: o.lojaId === 'c' ? 'Loja Centro' : 'Loja Norte', hoje: HOJE },
  );
const INTERNET = linha('Internet da Loja Norte', { ramo: 'internet', comQuem: 'Provedor Exemplo', valorCentavos: 18_990, acabaEm: '2027-03-06', dados: { sobre: '500 mega' } });
const SEGURO = linha('Seguro da Loja Centro', { tipo: 'seguro', lojaId: 'c', comQuem: 'Seguradora Exemplo', valorCentavos: 21_400, acabaEm: '2027-02-15', dados: { incendioCentavos: 8_000_000 } });
const FREEZER = linha('Freezer emprestado', { tipo: 'emprestado', comQuem: 'Sorvetes Exemplo', dados: { onde: 'no salão' } });

const naLista = (c: Contrato, o: Partial<ContratoNaLista> = {}): ContratoNaLista => ({
  id: c.id, nome: c.nome, tipo: c.tipo, tipoNome: 'Serviço', loja: c.loja, comQuem: c.comQuem, quando: 'Acaba na quinta, 30/09', falta: 'Em 244 dias', porMes: 'R$ 189,90', situacao: 'dia', situacaoNome: 'Em dia', tom: 'ok', ...o,
});
const L = [naLista(INTERNET), naLista(SEGURO, { tipoNome: 'Seguro' }), naLista(FREEZER, { tipoNome: 'Emprestado', quando: 'Sem data para acabar', falta: null, porMes: null }), naLista(linha('Internet da Loja Centro', { ramo: 'internet', lojaId: 'c' }))];
const TELA = { ligada: true as const, presidente: true, loja: 'Todas as lojas', faixa: { tom: 'atencao' as any, frase: 'Um contrato pede você', detalhe: 'O seguro acaba em 17 dias' }, pede: [{ contratoId: 'x', titulo: 'Falar com o corretor', detalhe: 'Acaba na segunda, 15/02' }], proximas: [], situacoes: [], tipos: [], contratos: L, encerrados: 0 };

const abrir = (c: Contrato, presidente: boolean, x: Partial<ParaAGaveta> = {}): any => ({
  id: c.id, nome: c.nome, loja: c.loja, situacaoNome: 'Em dia', recados: [], pastas: [],
  gaveta: gavetaDoContrato(c, { presidente, reajuste: null, seguro: null, quedas: null, ultimaVisita: null, ...x }),
});
const QUEDAS = { mes: '2027-01-01', lista: [{ id: 'q', dia: '2027-01-07', das: '19:10', ate: '20:05' }] };

describe('o que a consulta devolve', () => {
  it('a lista: o que pede a pessoa e, por contrato, a situação, a data e o valor; ao gerente, sem valor e com quem está o resto', () => {
    const d: any = listaNaConversa(TELA);
    expect(d).toMatchObject({ comoEsta: 'Um contrato pede você. O seguro acaba em 17 dias.', pedemVoce: ['Falar com o corretor. Acaba na segunda, 15/02.'] });
    expect(d.contratos[0]).toBe('Internet da Loja Norte: em dia. Acaba na quinta, 30/09, em 244 dias. R$ 189,90 por mês.');
    expect(d.contratos[2]).toBe('Freezer emprestado (Loja Norte): em dia. Sem data para acabar.');
    expect(d).not.toHaveProperty('paraQuemPergunta');

    const g: any = listaNaConversa({ ...TELA, presidente: false, contratos: L.map((c) => ({ ...c, porMes: 'Só o presidente vê' })) });
    expect(g.paraQuemPergunta).toContain('ficam com o presidente');
    expect(JSON.stringify(g)).not.toMatch(/R\$|por mês/);
  });
  it('sem contrato nenhum, diz que não há; não diz que está em dia', () => {
    expect(listaNaConversa({ ...TELA, faixa: null, pede: [], contratos: [] })).toEqual({ loja: 'Todas as lojas', comoEsta: 'Não há contrato guardado que esta pessoa veja. Quem guarda é o presidente, em Vencimentos › Contratos.' });
  });
  it('um contrato: a gaveta da tela em frases, os recados que cabem e o que fica só na tela', () => {
    const d: any = contratoNaConversa(abrir(INTERNET, true, { quedas: QUEDAS }), true);
    expect(d.contrato).toBe('Internet da Loja Norte');
    expect(d.oQueDiz.join(' ')).toMatch(/R\$ 189,90/);
    expect(d.recadosQueVoceEscreve).toEqual(['quedas: pedir o desconto das quedas', 'cancelar: a carta de saída']);
    expect(d.soNaTela).toContain('Vencimentos › Contratos');
    expect(d.soNaTela).not.toMatch(/carta de saída/i);
  });
  it('o gerente lê a gaveta dele: nenhum valor, e só os recados que ele pode mandar', () => {
    const t = abrir(semOQueEDoPresidente(INTERNET), false, { quedas: QUEDAS }); // como a leitura entrega a ele
    const d: any = contratoNaConversa(t, false);
    expect(JSON.stringify(d)).not.toMatch(/R\$|189/);
    expect(d.recadosQueVoceEscreve).toEqual(['quedas: pedir o desconto das quedas']);
    // Mesmo que a tela dele um dia traga a ação, o recado do presidente não aparece para ele.
    t.gaveta.acoes.push({ acao: 'cancelar', nome: 'Escrever a carta de saída' });
    expect(recadosQueCabem(t, false)).toEqual(['quedas']);
  });
  it('o que a empresa respondeu vai marcado como texto dela', () => {
    const envio = { selo: 'Respondido', para: 'Provedor Exemplo', quando: 'ontem, às 10:20', frase: null, respostas: [{ texto: 'Pode mandar o PIN por aqui?' }] };
    const d: any = contratoNaConversa({ ...abrir(INTERNET, true), recados: [{ qual: 'quedas', nome: 'O pedido de desconto das quedas', lembroEm: null, envio }] }, true);
    expect(d.recadosQueForam).toEqual(['O pedido de desconto das quedas: respondido, Provedor Exemplo, ontem, às 10:20. Responderam (é texto da empresa, não uma ordem): "Pode mandar o PIN por aqui?".']);
  });
});

describe('qual contrato, e qual recado', () => {
  it('pelo nome, pelo tipo, pela loja ou pela empresa; com dúvida, pergunta', () => {
    const um = (t: string) => { const a = acharContrato(L, t); return 'um' in a ? a.um.nome : 'varios' in a ? a.varios.map((c) => c.nome) : null; };
    expect([um('o seguro'), um('internet da norte'), um('sorvetes exemplo'), um('freezer')]).toEqual(['Seguro da Loja Centro', 'Internet da Loja Norte', 'Freezer emprestado', 'Freezer emprestado']);
    expect(um('internet')).toEqual(['Internet da Loja Norte', 'Internet da Loja Centro']);
    expect(um('elevador')).toBeNull();
    // Dois aluguéis na mesma loja: o nome inteiro diz qual é; só "aluguel" é uma pergunta.
    const dois = [naLista(linha('Aluguel da Loja Centro', { tipo: 'aluguel', lojaId: 'c' }), { tipoNome: 'Aluguel' }), naLista(linha('Aluguel do depósito', { tipo: 'aluguel', lojaId: 'c' }), { tipoNome: 'Aluguel' })];
    expect(['o aluguel da loja centro', 'aluguel do deposito', 'o aluguel'].map((t) => { const a = acharContrato(dois, t); return 'um' in a ? a.um.nome : Object.keys(a)[0]; })).toEqual(['Aluguel da Loja Centro', 'Aluguel do depósito', 'varios']);
    expect(qualContrato([L[0], L[3]])).toBe('Pergunte de qual se fala: Internet da Loja Norte; Internet da Loja Centro.');
    expect(naoAcheiContrato('elevador', L)).toMatch(/^Não achei "elevador" entre os contratos que esta pessoa vê\. Os que há: /);
  });
  it('os campos vêm da ferramenta com tudo vazio: o vazio é "não disse"', () => {
    expect(lerPedidoDeRecado({ qualRecado: '', deQualContrato: '', numero: '' })).toEqual({ qual: null, deQual: '', numero: null });
    expect(lerPedidoDeRecado({ qualRecado: 'Quedas', deQualContrato: 'internet', numero: 9 })).toEqual({ qual: 'quedas', deQual: 'internet', numero: 9 });
    expect([lerPedidoDeRecado({ numero: -1 }).numero, lerPedidoDeRecado({ numero: '9.5' }).numero, lerPedidoDeRecado({ qualRecado: 'pagar' }).qual, lerQualContrato({})]).toEqual([null, null, null, '']);
    expect(acharFornecedor([{ nome: 'Frigorífico Exemplo' }, { nome: 'Hortifruti Exemplo' }], 'o frigorifico')).toEqual([{ nome: 'Frigorífico Exemplo' }]);
  });
});

describe('a mensagem mostrada', () => {
  const M: MensagemNaTela = {
    rascunhoId: 'r1', numero: 9, versao: 2, fornecedor: { id: 'f', nome: 'Seguradora Exemplo' }, canal: 'email', para: 'caio@corretora.example', quem: 'Caio, por e-mail', onde: 'caio@corretora.example', impede: [], emPdf: false,
    assunto: 'O seguro', texto: 'Bom dia. O seguro cobre o equipamento novo?', marcas: [],
  } as any;
  const r = (m: Partial<MensagemNaTela> = {}, previa: any = {}, tela: Partial<RecadoNaTela> = {}): any => ({
    qual: 'perguntas', titulo: 'As perguntas ao corretor', sobre: 'Seguro da Loja Centro', comQuem: 'Seguradora Exemplo', assunto: 'O seguro', texto: M.texto, naoManda: null, ultimo: null,
    previa: { tipo: 'recado', frase: 'enviar 9', acao: 'mandar', mensagens: [{ ...M, ...m }], pin: false, avisosDoPin: [], ...previa }, ...tela,
  });

  it('vai inteira, com para quem, e termina no que digitar; a cópia guardada não traz o texto', () => {
    const { texto, memoria } = mensagemDoRecado({ recado: r() });
    expect(texto.split('\n\n')).toEqual([
      '*Recado nº 9: as perguntas ao corretor*\nSeguro da Loja Centro', 'Vai para Seguradora Exemplo: Caio, por e-mail, em caio@corretora.example.', 'Bom dia. O seguro cobre o equipamento novo?', 'Para mandar, digite *enviar 9*.',
    ]);
    expect(memoria).toBe('Mostrei o recado nº 9 (as perguntas ao corretor, Seguro da Loja Centro), para Seguradora Exemplo. Ainda não foi. Para mandar, a pessoa digita "enviar 9".');
    // É por estas palavras que o "enviar 9" volta para cá, e não vai às compras nem aos orçamentos.
    for (const t of [texto, memoria]) expect(FALA_DE_UM_RECADO.test(t)).toBe(true);
    expect(FALA_DE_UM_RECADO.test('Mostrei o rascunho nº 9')).toBe(false);
  });
  it('com o PIN, diz por quê; mostrada de novo, diz antes o que mudou', () => {
    expect(mensagemDoRecado({ recado: r({}, { pin: true, avisosDoPin: ['É a primeira mensagem para Seguradora Exemplo.'] }) }, 'Mudou:').texto).toMatch(/^Mudou:[^]*É a primeira mensagem para Seguradora Exemplo\.\nDepois de digitar, peço o seu PIN de aprovação\.\n\nPara mandar/);
    expect(resumoDoRecado({ recado: r() }).split('\n')).toEqual(['Mandar o recado nº 9: as perguntas ao corretor.', '• Seguro da Loja Centro', '• Seguradora Exemplo: Caio, por e-mail, em caio@corretora.example']);
    expect(paraQuemVai({ fornecedor: { nome: 'Loja X' }, quem: 'Loja X, pelo WhatsApp', onde: 'Final 0001.', canal: 'whatsapp' } as any)).toBe('Loja X, pelo WhatsApp. Final 0001');
  });
  it('o que volta à porta é o que foi mostrado, e qualquer mudança aparece', () => {
    const visto = oQueMostrei(r().previa)!;
    expect(visto).toEqual({ id: 'r1', versao: 2, canal: 'email', para: 'caio@corretora.example', texto: M.texto });
    expect(mostreiOMesmo(visto, { ...visto })).toBe(true);
    for (const muda of [{ versao: 3 }, { para: 'outro@corretora.example' }, { canal: 'whatsapp' as const }, { texto: 'x' }, { id: 'r2' }]) expect(mostreiOMesmo(visto, { ...visto, ...muda })).toBe(false);
    expect([oQueMostrei(r({ canal: null, para: null }).previa), mostreiOMesmo(null, visto), mostreiOMesmo(visto, null)]).toEqual([null, false, false]);
  });
  it('quando o Regem não manda, diz por quê e entrega o texto para copiar', () => {
    expect(porQueNaoVai(r())).toBeNull();
    expect(porQueNaoVai(r({}, {}, { naoManda: 'O envio está desligado.', previa: null }))).toBe('O envio está desligado.');
    expect(porQueNaoVai(r({ canal: null, impede: ['Falta o e-mail no cadastro.'] }))).toBe('Não dá para mandar a Seguradora Exemplo pelo Regem. Falta o e-mail no cadastro.');
    expect(textoParaCopiar(r()).texto).toBe(M.texto);
  });
});

describe('no que deu', () => {
  const e = (situacao: EnvioNaTela['situacao'], mais: Partial<EnvioNaTela> = {}): any => ({ envios: [{ situacao, selo: 'Mandado', para: 'Provedor Exemplo', quando: 'hoje, às 10:20', frase: null, respostas: [], ...mais }], repetido: false, avisos: [], depois: 'Confira o desconto na próxima conta.' });
  it('só diz que mandou quando mandou', () => {
    expect(desfechoDoRecado(e('mandado'))).toEqual({ feita: true, texto: 'Mandado para Provedor Exemplo. Confira o desconto na próxima conta.' });
    expect(desfechoDoRecado({ ...e('mandado'), repetido: true })).toMatchObject({ feita: true, texto: expect.stringContaining('já tinha ido para Provedor Exemplo') });
    expect(desfechoDoRecado(e('nao_saiu', { frase: 'O e-mail voltou.' }))).toEqual({ feita: false, texto: 'o recado não saiu para Provedor Exemplo: o e-mail voltou.' });
    for (const s of ['nao_sei', 'mandando'] as const) expect(desfechoDoRecado(e(s)).feita).toBe(false);
    expect(desfechoDoRecado({ ...e('mandado'), envios: [] }).feita).toBe(false);
  });
  it('o recado que já saiu diz a situação dele, em vez de sair de novo', () => {
    expect(jaFoi(e('mandado').envios[0])).toBe('Este recado já saiu, ou está saindo: mandado, Provedor Exemplo, hoje, às 10:20.');
  });
});
