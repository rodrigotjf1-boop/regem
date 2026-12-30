import { enderecoDoPedido, telefoneParaMostrar } from './pasta.cliente';
import { contaDaBebida } from './pasta.estoque';
import { osTresBlocos } from './pasta.itens';
import { aDose, oNumeroDela } from './pasta.leitura.bebidas';
import { recortar, soANota } from './pasta.leitura.comida';
import { nomeLimpo } from './pasta.leitura.comum';
import { asLicencasPedidas } from './pasta.leitura.loja';
import { semRepetirONome } from './pasta.material.service';
import { osCitados } from './pasta.regras';
import { BEBIDAS, pastaDoDesenho } from './pasta-do-desenho.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS REGRAS DA LEITURA (QF3), sem banco: o que o papel cita, o que cabe nos dias dele, a dose que as vendas mostram e o dado de cliente que se pode escrever.

describe('o que o papel cita', () => {
  const cita = (nomes: string[], palavras: string): string[] => osCitados(nomes, (n) => n, palavras);
  it('pelo nome inteiro, ou pela primeira palavra dele; quem não é citado fica fora', () => {
    expect(cita(['Câmara fria', 'Câmara de congelados', 'Freezer'], 'A CAMARA FRIA estava a 9 °C')).toEqual(['Câmara fria']);
    expect(cita(['Geladeira 1', 'Geladeira do bar', 'Estufa'], 'As geladeiras sem termômetro')).toEqual(['Geladeira 1', 'Geladeira do bar']);
  });
  it('nenhum citado: o papel vale para todos', () => {
    expect(cita(['Câmara fria', 'Freezer'], 'Planilha de temperatura incompleta')).toEqual(['Câmara fria', 'Freezer']);
    expect(cita([], 'câmara fria')).toEqual([]);
  });
  it('as licenças pelo nome; sem nome, as que o órgão costuma pedir', () => {
    expect(asLicencasPedidas('vigilancia', "Comprovante de dedetização e da caixa d'água")).toEqual(['pragas', 'caixa_dagua']);
    expect(asLicencasPedidas('bombeiros', 'Luz de emergência')).toEqual(['avcb', 'extintores']);
  });
});

describe('a planilha dos dias que o papel pede', () => {
  const dia = (d: string, situacoes: string[]) => ({ dia: d, foraDeHora: [], horas: situacoes.map((situacao) => ({ situacao, medidas: [] })) });
  const mes: any = {
    mes: '2027-04', feitas: 5, pedidas: 7,
    equipamentos: [{ id: 'a', nome: 'Câmara fria', dias: [dia('2027-04-05', ['medida', 'branco']), dia('2027-04-06', ['medida', 'futura']), dia('2027-04-07', ['branco'])] }, { id: 'b', nome: 'Freezer', dias: [dia('2027-04-06', ['medida'])] }],
    brancos: [{ equipamentoId: 'a', dia: '2027-04-05' }, { equipamentoId: 'a', dia: '2027-04-07' }, { equipamentoId: 'b', dia: '2027-04-06' }], foras: [],
  };
  it('os números se contam de novo só sobre eles, e o branco continua branco', () => {
    const r = recortar(mes, { de: '2027-04-05', ate: '2027-04-06' }, new Set(['a']), () => '2027-04-06');
    expect([r.feitas, r.pedidas, r.equipamentos.map((e) => e.nome), r.brancos.map((b) => b.dia)]).toEqual([2, 3, ['Câmara fria'], ['2027-04-05']]);
  });
  it('a nota da vez fora da faixa sai sem a medida de depois, que a pasta mostra com a hora', () => {
    expect(soANota('Comida: separei. A porta não fechava. Depois, 4 °C.')).toBe('Comida: separei. A porta não fechava');
    expect([soANota('Depois, −2,5 °C.'), soANota('')]).toEqual([null, null]);
    expect(soANota('Ninguém mediu de novo.')).toBe('Ninguém mediu de novo');
  });
});

describe('a bebida', () => {
  it('a dose é a menor venda, quando as outras são múltiplas dela', () => {
    expect([aDose([0.05, 0.1, 0.05]), aDose([0.0666666667, 0.133333333]), aDose([0.05, 0.075]), aDose([])]).toEqual([0.05, 0.0666666667, null, null]);
  });
  it('a loja contou antes do fim: a conta para no dia em que ela contou, e a venda inteira continua dita', () => {
    const b = BEBIDAS[2];
    const c = contaDaBebida({ ...b, contou: { dia: '2027-03-15', quantidade: 2 }, ateAContagem: { comNota: b.comNota, semNota: b.semNota, vendeu: 220 * (b.dose as number), perdas: 0, producao: 0 } });
    expect([c.vendeu, c.vendeuTudo, c.deveria, c.contou, c.sobra]).toEqual([220, 254, 35, 30, -5]);
  });
  it('o número da nota: o escrito; sem ele, o que está na chave; sem os dois, sem nota', () => {
    expect([oNumeroDela({ numero: '4512', chave: null }), oNumeroDela({ numero: null, chave: null })]).toEqual(['Nota 4512', 'Sem nota']);
  });
});

describe('o dado de cliente que o presidente liberou', () => {
  it('o telefone: a central do aplicativo não passa por telefone de pessoa', () => {
    const nao = 'O aplicativo não informa o telefone do cliente';
    expect(telefoneParaMostrar({ canal: 'ifood', telefone: '0800 000 0000 ID: 1' })).toBe(nao);
    expect(telefoneParaMostrar({ canal: '99food', telefone: null })).toBe(nao);
    expect(telefoneParaMostrar({ canal: 'cardapio', telefone: '0800 000 0000' })).toBe(nao);
    expect(telefoneParaMostrar({ canal: 'cardapio', telefone: ' 11 97000-0001 ' })).toBe('11 97000-0001');
    expect(telefoneParaMostrar({ canal: 'cardapio', telefone: null })).toBe('Sem o telefone');
  });
  it('o endereço numa linha; quem buscou não tem', () => {
    expect(enderecoDoPedido({ tipo: 'entrega', rua: 'Rua  das Flores', numero: '10', bairro: 'Centro', cidade: 'São Paulo', uf: 'SP', cep: '' })).toBe('Rua das Flores, 10, Centro, São Paulo/SP');
    expect(enderecoDoPedido({ tipo: 'entrega', endereco: 'Rua A, 5' })).toBe('Rua A, 5');
    expect([enderecoDoPedido({ tipo: 'retirada', rua: 'Rua A' }), enderecoDoPedido(null)]).toEqual(['O cliente buscou na loja', 'Sem o endereço']);
  });
  it('"O que fica de fora" lista só o que continua fora', () => {
    const fora = (liberado: any, tirados: string[] = []) => osTresBlocos(pastaDoDesenho('procon', { liberado, tirados })).fora[0];
    expect(fora(null)).toBe('Nome, telefone e endereço de cliente. O papel não pede.');
    expect(fora({ campos: ['nome'] })).toBe('Telefone e endereço de cliente. Você liberou só nome.');
    expect(fora({ campos: ['nome', 'telefone', 'endereco'] })).toBe('Quanto a loja ganha em cada dose.');
    // Tirou da pasta o que tinha liberado: volta a ficar de fora inteiro.
    expect(fora({ campos: ['nome', 'telefone', 'endereco'] }, ['clientes'])).toBe('Nome, telefone e endereço de cliente. O papel não pede.');
  });
});

describe('o nome dos arquivos', () => {
  it('cabe no Windows, e dois iguais não se escrevem um por cima do outro', () => {
    expect(nomeLimpo('Nota 12/3: carne?  "boa"')).toBe('Nota 12-3- carne- -boa-');
    expect(semRepetirONome([{ nome: 'Foto.png' }, { nome: 'foto.png' }, { nome: 'Lista' }, { nome: 'Lista' }]).map((x) => x.nome)).toEqual(['Foto.png', 'foto (2).png', 'Lista', 'Lista (2)']);
  });
});
