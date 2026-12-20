import 'reflect-metadata';
import { createHash } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { cnpjMascarado, exigirMei, exigirVerValores, podeEditar } from './acesso-ao-motofrete';
import { ARQUIVO_DE_OUTRO_TIPO, ARQUIVO_GRANDE, lerArquivo, LIMITE_DO_ARQUIVO } from './arquivo-do-motofrete';
import { AjustesDoMotofreteDto, CadastroDoEntregadorDto, DocumentoDaPastaDto, NotaDoPrestadorDto, semVazios, SubstitutoDto } from './dto/motofrete.dto';
import { nomeDaNota, numeroDaNota } from './nfse-do-prestador.service';
import { msgNfseDeOutroValor, perfilQueVale, quantasANotaCobre } from './pagamento-do-prestador';
import {
  diasDeSaidas,
  esperaDoKm,
  metrosDaRota,
  ressarcimentoDaSaida,
  semEnderecoNoMapa,
  TENTATIVAS_DO_KM,
  type SaidaMedida,
} from './saidas-do-entregador';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O motofrete (frente 5 da contratação, fase 11), a parte sem banco: as portas recusam o que a tela não manda, o arquivo vale pelos
// bytes, o pagamento do MEI é só por entrega, o número da nota tem uma forma só, e a soma do km nunca esconde a saída sem a medida.

const recusa = (f: () => unknown): { status: number; corpo: any } => {
  try {
    f();
  } catch (e) {
    if (e instanceof HttpException) return { status: e.getStatus(), corpo: e.getResponse() };
    throw e;
  }
  throw new Error('não recusou');
};

describe('motofrete · as portas', () => {
  it('o ajuste só aceita true ou false de verdade', () => {
    expect(lerPelaPorta(AjustesDoMotofreteDto, { documentosTravam: false })).toEqual({ documentosTravam: false });
    for (const ruim of ['true', 'false', 1, 0, null, undefined]) expect(recusa(() => lerPelaPorta(AjustesDoMotofreteDto, { documentosTravam: ruim })).status).toBe(400);
  });

  it('o cadastro: o campo ausente fica de fora, null tira, e o que a tela não manda é recusado', () => {
    expect(lerPelaPorta(CadastroDoEntregadorDto, {})).toEqual({});
    expect(lerPelaPorta(CadastroDoEntregadorDto, { kmCentavos: null, cnpj: null })).toEqual({ kmCentavos: null, cnpj: null });
    expect(lerPelaPorta(CadastroDoEntregadorDto, { veiculo: 'a_pe', kmCentavos: 10000 })).toEqual({ veiculo: 'a_pe', kmCentavos: 10000 });
    for (const ruim of [{ veiculo: 'patins' }, { veiculo: null }, { kmCentavos: 0 }, { kmCentavos: 10001 }, { kmCentavos: 1.5 }, { kmCentavos: '60' }, { cnpj: 1 }, { vinculo: 'clt' }])
      expect(recusa(() => lerPelaPorta(CadastroDoEntregadorDto, ruim)).status).toBe(400);
  });

  it('o formulário vazio é o campo que não veio, mas só nos opcionais', () => {
    expect(lerPelaPorta(DocumentoDaPastaDto, semVazios({ venceEm: '', substitutoId: '' }, ['venceEm', 'substitutoId']))).toEqual({});
    expect(semVazios({ numero: '' }, ['venceEm'])).toEqual({ numero: '' });
    expect(recusa(() => lerPelaPorta(DocumentoDaPastaDto, { venceEm: '01/02/2027' })).status).toBe(400);
    expect(recusa(() => lerPelaPorta(DocumentoDaPastaDto, { substitutoId: 'outro' })).status).toBe(400);
  });

  it('a nota: o valor vem em centavos inteiros, em texto', () => {
    const boa = { numero: '37', emitidaEm: '2026-12-19', cnpj: '11.222.333/0001-81', valorCentavos: '14950' };
    expect(lerPelaPorta(NotaDoPrestadorDto, boa)).toEqual(boa);
    for (const valorCentavos of ['0', '-1', '149.50', '149,50', '', 14950.5, '1e3'])
      expect(recusa(() => lerPelaPorta(NotaDoPrestadorDto, { ...boa, valorCentavos })).status).toBe(400);
    for (const falta of ['numero', 'emitidaEm', 'cnpj', 'valorCentavos'])
      expect(recusa(() => lerPelaPorta(NotaDoPrestadorDto, { ...boa, [falta]: undefined })).status).toBe(400);
    expect(recusa(() => lerPelaPorta(SubstitutoDto, {})).status).toBe(400);
  });
});

describe('motofrete · quem pode', () => {
  it('a supervisão só vê; sem "Ver valores em R$", o valor não se grava nem se baixa; o que é do MEI é só dele', () => {
    expect(['presidente', 'gerente', 'supervisao', 'execucao'].map((categoria) => podeEditar({ categoria } as any))).toEqual([true, true, false, false]);
    expect(recusa(() => exigirVerValores({ permissoes: {} } as any, 'A NFS-e')).status).toBe(403);
    expect(() => exigirVerValores({ permissoes: { ver_financeiro: true } } as any, 'A NFS-e')).not.toThrow();
    expect(recusa(() => exigirMei({ vinculo: 'pj' }, 'A NFS-e'))).toMatchObject({ status: 400, corpo: { code: 'SO_DO_MEI' } });
    expect(() => exigirMei({ vinculo: 'mei' }, 'A NFS-e')).not.toThrow();
  });

  it('o CNPJ sai mascarado, também o que tem letras', () => {
    expect(cnpjMascarado('12345678000195')).toBe('**.345.678/0001-**');
    expect(cnpjMascarado('12ABC34501DE35')).toBe('**.ABC.345/01DE-**');
    expect(cnpjMascarado(null)).toBeNull();
  });
});

describe('motofrete · o arquivo vale pelos bytes', () => {
  const PDF = Buffer.from('%PDF-1.4 teste');
  it('PDF e foto passam com o sha256 do original; o disfarçado, o vazio e o grande não', () => {
    expect(lerArquivo(undefined)).toBeNull();
    expect(lerArquivo({ buffer: PDF })).toEqual({ bytes: PDF, mime: 'application/pdf', sha256: createHash('sha256').update(PDF).digest('hex') });
    expect(lerArquivo({ buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]) })?.mime).toBe('image/jpeg');
    // A extensão e o tipo que o navegador diz não contam: só `buffer` chega aqui.
    for (const falso of [Buffer.from('MZ programa'), Buffer.from('<html><script>'), Buffer.alloc(0)])
      expect(recusa(() => lerArquivo({ buffer: falso, originalname: 'cnh.pdf', mimetype: 'application/pdf' } as any))).toMatchObject({
        status: 400,
        corpo: { code: 'MOTOFRETE_ARQUIVO_INVALIDO', message: ARQUIVO_DE_OUTRO_TIPO },
      });
    expect(recusa(() => lerArquivo({ buffer: Buffer.concat([PDF, Buffer.alloc(LIMITE_DO_ARQUIVO)]) }))).toMatchObject({
      status: 413,
      corpo: { code: 'MOTOFRETE_ARQUIVO_GRANDE', message: ARQUIVO_GRANDE },
    });
  });
});

describe('motofrete · o pagamento do MEI e a nota', () => {
  it('o MEI recebe só por entrega, mesmo com diária no perfil ou no padrão da loja; os outros, o perfil gravado', () => {
    const cfg = { modelo: 'diaria_taxas', diariaCentavos: 8000, taxaEntregaCentavos: 500, taxaFixaCentavos: 300, baseTaxa: 'fixa', periodicidade: 'semana' };
    expect(perfilQueVale(cfg, 'mei')).toEqual({ ...cfg, modelo: 'so_taxas', diariaCentavos: 0, taxaFixaCentavos: 0 });
    for (const v of ['intermitente', 'clt', 'pj', 'autonomo', null]) expect(perfilQueVale(cfg, v)).toBe(cfg);
  });

  it('o número da nota tem uma forma só: "0037" e "37" são a mesma', () => {
    expect([' 0037 ', '37', '000', 'a 12', 'A   12'].map(numeroDaNota)).toEqual(['37', '37', '', 'A 12', 'A 12']);
    expect(nomeDaNota('2026/12 "37"', 'application/pdf')).toBe('nfse-2026-12-37.pdf');
    expect(nomeDaNota('//', 'image/png')).toBe('nfse-nota.png');
  });

  it('a recusa do valor diz os dois; com o mesmo valor, foi uma entrega sem taxa que saiu da conta', () => {
    expect(msgNfseDeOutroValor(14950, 123456)).toBe(
      'A NFS-e anexada é de R$ 149,50 e as entregas que ela cobre somam R$ 1.234,56 agora. Tire a nota e anexe a do valor certo.',
    );
    expect(msgNfseDeOutroValor(1600, 1600)).toBe('Uma entrega que esta NFS-e cobre foi cancelada ou já foi acertada. Tire a nota e anexe de novo.');
  });

  it('a nota cobre as entregas da mais antiga em diante, o maior começo que dá o valor dela', () => {
    const pelaTaxa = (_entregas: number, taxas: number) => taxas;
    const cobre = (taxas: number[], valor: number) => quantasANotaCobre(taxas, valor, pelaTaxa);
    expect(cobre([800, 800, 1000], 2600)).toBe(3); // tudo
    expect(cobre([800, 800, 1000], 1600)).toBe(2); // só as primeiras: a última ficou para a próxima nota
    expect(cobre([800, 0, 800, 1000], 1600)).toBe(3); // a sem taxa no meio entra junto
    expect(cobre([800, 800, 0, 0, 1000], 1600)).toBe(4); // e as sem taxa no fim também
    expect(cobre([800, 800, 0], 1600)).toBe(3);
    // Nenhum começo dá o valor: a soma de entregas salteadas não serve.
    for (const valor of [1800, 1000, 2700, 100]) expect([valor, cobre([800, 800, 1000], valor)]).toEqual([valor, 0]);
    expect(cobre([], 800)).toBe(0);
    // O valor fixo por entrega: quem decide é a quantidade, não a taxa do pedido.
    const fixa = (entregas: number) => entregas * 700;
    expect(quantasANotaCobre([800, 0, 1000, 500], 2100, fixa)).toBe(3);
    expect(quantasANotaCobre([800, 0, 1000, 500], 2600, fixa)).toBe(0);
  });
});

describe('motofrete · o km das saídas', () => {
  const s = (o: Partial<SaidaMedida>): SaidaMedida => ({ data: '2026-12-19', id: 'a', saiuEm: null, voltouEm: null, paradas: 1, metros: 5000, kmCentavos: 60, motivo: null, ...o });

  it('soma por dia; com uma saída sem a medida, o dia diz quantas faltam', () => {
    const dias = diasDeSaidas(
      [s({ id: 'a', metros: 5500 }), s({ id: 'b', metros: 1250 }), s({ id: 'c', metros: null, kmCentavos: null, motivo: 'x' }), s({ id: 'd', data: '2026-12-18' })],
      new Map([['2026-12-19', 'conta-1']]),
      true,
    );
    expect(dias.map((d) => [d.data, d.saidas.length, d.metros, d.pendentes, d.ressarcirCentavos, d.contaId])).toEqual([
      ['2026-12-19', 3, 6750, 1, 405, 'conta-1'],
      ['2026-12-18', 1, 5000, 0, 300, null],
    ]);
    expect(dias[0].saidas[2]).toEqual({ id: 'c', saiuEm: null, voltouEm: null, paradas: 1, metros: null, motivo: 'x' });
  });

  it('sem "Ver valores em R$", sem nenhuma medida ou com uma medida sem o valor por km, o total em reais não sai', () => {
    expect(diasDeSaidas([s({})], new Map(), false)[0].ressarcirCentavos).toBeNull();
    expect(diasDeSaidas([s({ metros: null })], new Map(), true)[0].ressarcirCentavos).toBeNull();
    expect(diasDeSaidas([s({}), s({ id: 'b', kmCentavos: null })], new Map(), true)[0].ressarcirCentavos).toBeNull();
    expect(ressarcimentoDaSaida(1234, 75)).toBe(93);
  });

  it('a espera cresce e, na oitava falha, para', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9].map(esperaDoKm)).toEqual([5, 30, 120, 720, 1440, 1440, 1440, null, null]);
    expect(TENTATIVAS_DO_KM).toBe(8);
  });

  it('só a resposta "Ok" com uma distância vale', () => {
    expect(metrosDaRota({ code: 'Ok', routes: [{ distance: 11234.6 }] })).toBe(11235);
    for (const ruim of [null, {}, { code: 'NoRoute', routes: [] }, { code: 'Ok', routes: [] }, { code: 'Ok', routes: [{ distance: '11' }] }, { code: 'Ok', routes: [{ distance: -1 }] }])
      expect(metrosDaRota(ruim)).toBeNull();
    expect([semEnderecoNoMapa(1), semEnderecoNoMapa(2)]).toEqual(['O mapa não achou o endereço de 1 parada.', 'O mapa não achou o endereço de 2 paradas.']);
  });
});
