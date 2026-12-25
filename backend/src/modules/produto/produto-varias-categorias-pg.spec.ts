import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { ValidationPipe } from '@nestjs/common';
import * as schema from '../../db/schema';
import { codigoDoDia } from '../../common/numero-do-dia.teste-spec';
import { idCategoriaExtra } from '../../common/id-deterministico';
import { CashbackService } from '../cashback/cashback.service';
import { CardapioService } from '../cardapio/cardapio.service';
import { buscarNoCardapio } from '../cardapio/robo-consultas';
import { folhaDoMenu } from '../cardapio/cardapio-em-imagem/desenho';
import { categoriaDaChave, comparar, ignoradosAmbiguos, juntarAparicoes, type DoApp, type DoRegem } from '../conferencia/conferencia.regras';
import { FichasService } from '../fichas/fichas.service';
import { FidelidadeService } from '../fidelidade/fidelidade.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { SyncService } from '../sync/sync.service';
import { TABELAS_DESDE_ZERO, TABELAS_SYNC, modoPush } from '../sync/sync-config';
import { VendasService } from '../vendas/vendas.service';
import { RelatoriosService } from '../relatorios/relatorios.service';
import { secoesDoPdf } from '../whatsapp/secoes-do-pdf';
import * as servidoresDaEmpresa from '../../common/servidores-da-empresa';
import { FRASE_CATEGORIAS_EXTRAS_DEMAIS, FRASE_JUNTAR_SO_NA_NUVEM, lerListaDeCategorias, MAX_CATEGORIAS_EXTRAS, ondeApareceAgora, VERSAO_MINIMA_CATEGORIAS_EXTRAS } from './categorias-extras';
import { CreateProdutoDto } from './dto/create-produto.dto';
import { UpdateProdutoDto } from './dto/update-produto.dto';
import {
  efeitoDoJuntar,
  lerPedidoDoJuntar,
  nomeBase,
  paresParaJuntar,
  trocaDaRecorrencia,
  type EstruturaDoProduto,
  type ProdutoDoCadastro,
} from './juntar-copias';
import { ProdutoService } from './produto.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O MESMO PRODUTO EM VÁRIAS CATEGORIAS, COM UM CÓDIGO PDV SÓ (mig 610; protótipo `mockups/regem-produto-varias-categorias.html`,
// VC-1 a VC-12). O pedido do dono (Mister Burguer, 22/12/2026, o primeiro dia só com o Regem): "ter como colocar o código PDV no
// mesmo produto que tem em categorias diferentes, como nos outros apps. Se não, ficamos com um produto sem código, e não vai
// ser contado de forma correta nos relatórios." Antes, a loja DUPLICAVA o produto para pô-lo em outra categoria — a cópia
// nascia sem código, a venda se dividia em dois produtos e a cópia não ligava ao iFood nem à 99.
//
// As regras puras sem banco; o cadastro, o cardápio, o fechamento do pedido, o "Juntar" e o sync contra o Postgres
// (TEST_PG_URL), com os serviços de verdade.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('produto-varias-categorias-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const pipe = new ValidationPipe({ whitelist: true, transform: true });
const validar = (dto: any, body: unknown) => pipe.transform(body, { type: 'body', metatype: dto });
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';

describe('onde o produto aparece agora (VC-4) — a mesma regra no menu e no fechamento', () => {
  const fechadas = (...ids: string[]) => (c: string) => ids.includes(c);

  it('a principal aberta: ela e as extras abertas; a extra fechada fica de fora', () => {
    expect(ondeApareceAgora(A, [B, C], fechadas())).toEqual({ categoriaId: A, categoriasExtras: [B, C] });
    expect(ondeApareceAgora(A, [B, C], fechadas(B))).toEqual({ categoriaId: A, categoriasExtras: [C] });
    // A principal repetida na lista nunca aparece duas vezes.
    expect(ondeApareceAgora(A, [A, B], fechadas())).toEqual({ categoriaId: A, categoriasExtras: [B] });
  });

  it('a principal fechada e uma extra aberta: a extra faz as vezes da principal (o menu antigo continua mostrando)', () => {
    expect(ondeApareceAgora(A, [B, C], fechadas(A))).toEqual({ categoriaId: B, categoriasExtras: [C] });
    expect(ondeApareceAgora(A, [B, C], fechadas(A, B))).toEqual({ categoriaId: C, categoriasExtras: [] });
  });

  it('todas fechadas: o produto sai (null); sem categoria nenhuma, aparece como sempre', () => {
    expect(ondeApareceAgora(A, [B], fechadas(A, B))).toBeNull();
    expect(ondeApareceAgora(A, [], fechadas(A))).toBeNull();
    expect(ondeApareceAgora(null, undefined, fechadas(A))).toEqual({ categoriaId: null, categoriasExtras: [] });
  });
});

describe('a lista "Também aparece em" que chega (V16, V158)', () => {
  it('ausente = não mexe; vazia = nenhuma; ids em minúsculas e sem espaço', () => {
    expect(lerListaDeCategorias(undefined)).toBeUndefined();
    expect(lerListaDeCategorias([])).toEqual([]);
    expect(lerListaDeCategorias([` ${A.toUpperCase()} `, B])).toEqual([A, B]);
  });

  it('recusa com o motivo: não lista, item que não é categoria, repetida, mais de 20', () => {
    expect(() => lerListaDeCategorias(null)).toThrow(/precisa ser uma lista/);
    expect(() => lerListaDeCategorias('x')).toThrow(/precisa ser uma lista/);
    expect(() => lerListaDeCategorias([A, 'Bebidas'])).toThrow(/não é uma categoria/);
    expect(() => lerListaDeCategorias([A, A.toUpperCase()])).toThrow(/A mesma categoria apareceu duas vezes/);
    const muitas = Array.from({ length: MAX_CATEGORIAS_EXTRAS + 1 }, () => randomUUID());
    expect(() => lerListaDeCategorias(muitas)).toThrow(/no máximo 20 categorias/);
  });

  it('a porta da API guarda os dois campos (o `whitelist` descartava calado — V100) e recusa o que não é id', async () => {
    const base = { nome: 'Milk-shake', categoriaId: A, precoVenda: 18 };
    await expect(validar(CreateProdutoDto, { ...base, categoriasExtras: [B, C] })).resolves.toMatchObject({ categoriasExtras: [B, C] });
    await expect(validar(UpdateProdutoDto, { categoriasExtras: [B], categoriasExtrasAntes: [] })).resolves.toMatchObject({
      categoriasExtras: [B],
      categoriasExtrasAntes: [],
    });
    await expect(validar(CreateProdutoDto, { ...base, categoriasExtras: ['Bebidas'] })).rejects.toBeTruthy();
    await expect(validar(CreateProdutoDto, { ...base, categoriasExtras: [B, B] })).rejects.toBeTruthy();
    await expect(validar(UpdateProdutoDto, { categoriasExtrasAntes: ['x'] })).rejects.toBeTruthy();
  });

  // Os textos que voltam do `ValidationPipe` (o que a tela mostra no toast).
  const mensagens = async (dto: any, body: unknown): Promise<string[]> => {
    try {
      await validar(dto, body);
    } catch (e: any) {
      const m = e?.getResponse?.()?.message;
      return Array.isArray(m) ? m : [String(m)];
    }
    throw new Error('esperava recusa');
  };

  it('(revisão 13) mais de 20 categorias, a repetida e a que não é id: recusa em português, a frase do teto igual à da tela (V40, V158)', async () => {
    const base = { nome: 'Milk-shake', categoriaId: A, precoVenda: 18 };
    const muitas = Array.from({ length: MAX_CATEGORIAS_EXTRAS + 1 }, () => randomUUID());
    expect(await mensagens(CreateProdutoDto, { ...base, categoriasExtras: muitas })).toEqual([FRASE_CATEGORIAS_EXTRAS_DEMAIS]);
    expect(await mensagens(UpdateProdutoDto, { categoriasExtras: muitas })).toEqual([FRASE_CATEGORIAS_EXTRAS_DEMAIS]);
    expect(await mensagens(CreateProdutoDto, { ...base, categoriasExtras: [B, B] })).toEqual([
      'A mesma categoria apareceu duas vezes em "Também aparece em".',
    ]);
    expect(await mensagens(CreateProdutoDto, { ...base, categoriasExtras: ['Bebidas'] })).toEqual([
      '"Também aparece em" tem um item que não é uma categoria.',
    ]);
    // A tela diz o mesmo teto (`frontend/src/lib/produto-varias-categorias.ts`; o `check:varias-categorias` compara).
    expect(FRASE_CATEGORIAS_EXTRAS_DEMAIS).toBe(`Um produto aparece em no máximo ${MAX_CATEGORIAS_EXTRAS} categorias além da principal.`);
  });

  it('(r2-3) o PATCH do produto NÃO aceita `ativo`: a porta o descarta (inativar é só pelo "Juntar"; reativar, pela ação própria)', async () => {
    const r: any = await validar(UpdateProdutoDto, { nome: 'Milk-shake', ativo: false });
    expect(r).toEqual(expect.objectContaining({ nome: 'Milk-shake' }));
    expect(r).not.toHaveProperty('ativo');
    expect((await validar(UpdateProdutoDto, { ativo: true })) as any).not.toHaveProperty('ativo');
  });
});

describe('as cópias para juntar (VC-8) — a regra sem banco', () => {
  const p = (o: Partial<ProdutoDoCadastro> & { id: string; nome: string }): ProdutoDoCadastro => ({
    codigo: null,
    categoriaId: A,
    categoriaNome: 'Lanches',
    precoVenda: '30.00',
    precoCardapio: null,
    fichaId: null,
    tipo: 'simples',
    ativo: true,
    disponivelBalcao: true,
    disponivelCardapio: true,
    ...o,
  });

  it('o nome sem acento, sem caixa e sem o "(cópia)" do Duplicar (quantos houver)', () => {
    expect(nomeBase('  Milk-Shake de Morango (cópia) (Cópia) ')).toBe('milk-shake de morango');
    expect(nomeBase('Açaí')).toBe('acai');
  });

  it('a cópia sem código, à venda, de outra categoria e com UM original de mesmo nome com código', () => {
    const original = p({ id: 'o1', nome: 'X-Burger', codigo: 'XB', categoriaId: A });
    const copia = p({ id: 'c1', nome: 'X-Burger (cópia)', categoriaId: B, categoriaNome: 'Promoções' });
    const pares = paresParaJuntar([original, copia], new Map(), new Map([['o1', [C]]]));
    expect(pares).toHaveLength(1);
    expect(pares[0]).toMatchObject({
      copia: { id: 'c1' },
      original: { id: 'o1', categoriasExtras: [C] },
      usos: [],
      efeito: { categoriasAcrescentadas: [{ id: B, nome: 'Promoções' }], canaisLigadosNoOriginal: [] },
    });
  });

  it('(revisão 3 e 7) o efeito: TODAS as categorias da cópia que o original não tem, e o canal em que só a cópia vendia', () => {
    const nomes = new Map([
      [A, 'Lanches'],
      [B, 'Promoções'],
      [C, 'Combos'],
    ]);
    const original = { ...p({ id: 'o1', nome: 'X-Burger', codigo: 'XB', categoriaId: A, disponivelCardapio: false }), categoriasExtras: [] };
    const D = randomUUID();
    const copia = {
      ...p({ id: 'c1', nome: 'X-Burger (cópia)', categoriaId: B, categoriaNome: 'Promoções', disponivelBalcao: false }),
      // C entra; A já é a principal do original; D é uma categoria excluída (sem nome): fica de fora.
      categoriasExtras: [C, A, D],
    };
    expect(efeitoDoJuntar(copia, original, (id) => nomes.get(id))).toEqual({
      categoriasAcrescentadas: [
        { id: B, nome: 'Promoções' },
        { id: C, nome: 'Combos' },
      ],
      canaisLigadosNoOriginal: ['cardapio'],
    });
    // O original que já vende nos dois: nenhum canal é ligado; a categoria que ele já tem como extra não entra de novo.
    expect(efeitoDoJuntar(copia, { ...original, disponivelCardapio: true, categoriasExtras: [C] }, (id) => nomes.get(id))).toEqual({
      categoriasAcrescentadas: [{ id: B, nome: 'Promoções' }],
      canaisLigadosNoOriginal: [],
    });
  });

  it('(revisão 6, r4-3) o pedido do "Juntar" leva o original e o que a tela mostrou, com o valor exato — as recorrências também (V141, V158)', () => {
    const esperado = { categoriasAcrescentadas: [B.toUpperCase()], canaisLigadosNoOriginal: ['balcao'], recorrenciasTrocadas: [] };
    expect(lerPedidoDoJuntar({ originalId: A, esperado })).toEqual({
      originalId: A,
      esperado: { categoriasAcrescentadas: [B], canaisLigadosNoOriginal: ['balcao'], recorrenciasTrocadas: [] },
    });
    const recusa = (corpo: unknown) => {
      try {
        lerPedidoDoJuntar(corpo);
      } catch (e: any) {
        return e.getResponse();
      }
      throw new Error('esperava recusa');
    };
    expect(recusa({ originalId: A })).toMatchObject({ code: 'JUNTAR_INVALIDO' });
    expect(recusa({ originalId: A, esperado, outro: 1 })).toMatchObject({ code: 'JUNTAR_INVALIDO', message: expect.stringContaining('outro') });
    expect(recusa({ originalId: A, esperado: { ...esperado, canaisLigadosNoOriginal: ['ifood'] } })).toMatchObject({ code: 'JUNTAR_INVALIDO' });
    expect(recusa({ originalId: A, esperado: { ...esperado, categoriasAcrescentadas: ['Bebidas'] } })).toMatchObject({ code: 'JUNTAR_INVALIDO' });
    expect(recusa({ originalId: 'x', esperado })).toMatchObject({ code: 'ORIGINAL_INVALIDO' });
    // (r3) As encomendas recorrentes que o diálogo mostrou: só ids.
    expect(lerPedidoDoJuntar({ originalId: A, esperado: { ...esperado, recorrenciasTrocadas: [C.toUpperCase()] } }).esperado).toEqual({
      categoriasAcrescentadas: [B],
      canaisLigadosNoOriginal: ['balcao'],
      recorrenciasTrocadas: [C],
    });
    expect(recusa({ originalId: A, esperado: { ...esperado, recorrenciasTrocadas: ['seg 08:00'] } })).toMatchObject({ code: 'JUNTAR_INVALIDO' });
    expect(recusa({ originalId: A, esperado: { ...esperado, recorrenciasTrocadas: C } })).toMatchObject({ code: 'JUNTAR_INVALIDO' });
    // (r4-3) E obrigatórias: não existe "tela de antes" (o "Juntar" nunca foi à produção sem elas) — ausente = 400 com o motivo.
    const { recorrenciasTrocadas: _, ...semRecs } = esperado;
    expect(recusa({ originalId: A, esperado: semRecs })).toMatchObject({
      code: 'JUNTAR_INVALIDO',
      message: expect.stringContaining('"esperado.recorrenciasTrocadas"'),
    });
  });

  it('(r3) a recorrência passa ao original pelo NOME da variação e da escolha; o que o original não tem vira a falta com a frase', () => {
    const grupo = (id: string, nome: string, extra: Partial<EstruturaDoProduto['grupos'][number]> = {}) => ({
      id,
      nome,
      min: null,
      max: null,
      obrigatorio: false,
      regra: null,
      ...extra,
    });
    const copia: EstruturaDoProduto = {
      variacoes: [{ id: 'vc', nome: '500 ml' }],
      grupos: [grupo('gc', 'Adicionais')],
      opcoes: [
        { id: 'oc1', grupoId: 'gc', grupo: 'Adicionais', nome: 'Leite em pó' },
        { id: 'oc2', grupoId: 'gc', grupo: 'Adicionais', nome: 'Paçoca' },
      ],
    };
    const original: EstruturaDoProduto = {
      variacoes: [{ id: 'vo', nome: ' 500 ML ' }],
      grupos: [grupo('go', 'adicionais', { max: 1 })],
      opcoes: [
        { id: 'oo1', grupoId: 'go', grupo: 'adicionais', nome: 'leite em po' },
        { id: 'oo2', grupoId: 'go', grupo: 'adicionais', nome: 'Paçoca' },
      ],
    };
    const doOutro = { produtoId: 'outro', variacaoId: 'vx', quantidade: 3 };
    // O item de outro produto fica como está; o da cópia leva os ids do original e guarda a observação do cliente.
    expect(
      trocaDaRecorrencia([doOutro, { produtoId: 'c', variacaoId: 'vc', quantidade: 1, complementos: ['oc1'], observacao: 'bem gelado' }], 'c', 'o', copia, original),
    ).toEqual({
      tipo: 'trocar',
      itens: [doOutro, { produtoId: 'o', variacaoId: 'vo', quantidade: 1, complementos: ['oo1'], observacao: 'bem gelado' }],
      de: [{ indice: 1, produtoId: 'c', variacaoId: 'vc', complementos: ['oc1'] }],
    });
    // Sem item da cópia: nada a trocar (a lista não conta essa recorrência).
    expect(trocaDaRecorrencia([doOutro], 'c', 'o', copia, original)).toEqual({ tipo: 'trocar', itens: [doOutro], de: [] });
    // Passa do máximo do original (1 em "adicionais").
    expect(trocaDaRecorrencia([{ produtoId: 'c', quantidade: 1, complementos: ['oc1', 'oc2'] }], 'c', 'o', copia, original)).toEqual({
      tipo: 'falta',
      falta: 'passa do máximo de 1 em "adicionais" do original',
    });
    // A etapa obrigatória do original sem escolha.
    const comObrigatoria = { ...original, grupos: [...original.grupos, grupo('gb', 'Borda', { obrigatorio: true })] };
    expect(trocaDaRecorrencia([{ produtoId: 'c', quantidade: 1 }], 'c', 'o', copia, comObrigatoria)).toEqual({
      tipo: 'falta',
      falta: 'não tem a escolha em "Borda", que o original pede',
    });
    // A variação que o original não tem.
    expect(trocaDaRecorrencia([{ produtoId: 'c', variacaoId: 'vc', quantidade: 1 }], 'c', 'o', copia, { ...original, variacoes: [] })).toEqual({
      tipo: 'falta',
      falta: 'escolheu a variação "500 ml", que o original não tem',
    });
    // A escolha que nem a cópia tem mais (a rotina já a recusa hoje): o "Juntar" não mexe nem segura.
    expect(trocaDaRecorrencia([{ produtoId: 'c', quantidade: 1, complementos: ['sumiu'] }], 'c', 'o', copia, original)).toEqual({ tipo: 'quebrada' });
  });

  it('(r4-1) as etapas pela MESMA conta da rotina das 05:40 (a repetição conta) e com a regra de cada etapa do original (V74)', () => {
    const etapa = (id: string, extra: Partial<EstruturaDoProduto['grupos'][number]> = {}) => ({
      id,
      nome: 'Cobertura',
      min: 2,
      max: 3,
      obrigatorio: false,
      regra: 'varias_com_repeticao',
      ...extra,
    });
    const com = (g: EstruturaDoProduto['grupos'][number], opcao: string): EstruturaDoProduto => ({
      variacoes: [],
      grupos: [g],
      opcoes: [{ id: opcao, grupoId: g.id, grupo: 'Cobertura', nome: 'Chocolate' }],
    });
    const doisChocolates = [{ produtoId: 'c', quantidade: 1, complementos: ['cc', 'cc'] }];
    // (a) "2x Chocolate" numa etapa com repetição de mínimo 2: a rotina aceita — o "Juntar" troca (antes: `falta`, sem saída).
    expect(trocaDaRecorrencia(doisChocolates, 'c', 'o', com(etapa('gc'), 'cc'), com(etapa('go'), 'oc'))).toEqual({
      tipo: 'trocar',
      itens: [{ produtoId: 'o', quantidade: 1, complementos: ['oc', 'oc'] }],
      de: [{ indice: 0, produtoId: 'c', variacaoId: null, complementos: ['cc', 'cc'] }],
    });
    // (b) A regra do original é outra: a rotina recusaria todo dia, calada — o "Juntar" segura com a frase.
    expect(trocaDaRecorrencia(doisChocolates, 'c', 'o', com(etapa('gc'), 'cc'), com(etapa('go', { max: 1, min: 0 }), 'oc'))).toEqual({
      tipo: 'falta',
      falta: 'passa do máximo de 1 em "Cobertura" do original',
    });
    expect(
      trocaDaRecorrencia(doisChocolates, 'c', 'o', com(etapa('gc', { min: 0 }), 'cc'), com(etapa('go', { min: 0, regra: 'varias_sem_repeticao' }), 'oc')),
    ).toEqual({ tipo: 'falta', falta: 'escolheu 2x "Chocolate" em "Cobertura", e o original não repete a escolha' });
    expect(trocaDaRecorrencia([{ produtoId: 'c', quantidade: 1, complementos: ['cc'] }], 'c', 'o', com(etapa('gc', { min: 0 }), 'cc'), com(etapa('go'), 'oc'))).toEqual({
      tipo: 'falta',
      falta: 'não tem as 2 escolhas em "Cobertura", que o original pede',
    });
    // A repetição que a etapa da cópia NÃO conta (o cliente recebe um Chocolate hoje) vai uma vez só — senão o original, que
    // repete, cobraria dois (e passaria do máximo de 1).
    expect(
      trocaDaRecorrencia(doisChocolates, 'c', 'o', com(etapa('gc', { min: 0, regra: 'varias_sem_repeticao' }), 'cc'), com(etapa('go', { min: 0, max: 1 }), 'oc')),
    ).toEqual({
      tipo: 'trocar',
      itens: [{ produtoId: 'o', quantidade: 1, complementos: ['oc'] }],
      de: [{ indice: 0, produtoId: 'c', variacaoId: null, complementos: ['cc', 'cc'] }],
    });
  });

  it('(r4-2) a recorrência que nem nas etapas da CÓPIA passa (a rotina já a recusa hoje) não é mexida nem segura o "Juntar" — também com outro item em falta antes', () => {
    const ponto = (id: string) => ({ id, nome: 'Ponto da carne', min: 0, max: 1, obrigatorio: true, regra: 'uma' });
    const adicionais = (id: string) => ({ id, nome: 'Adicionais', min: 0, max: 3, obrigatorio: false, regra: 'varias_sem_repeticao' });
    const copia: EstruturaDoProduto = {
      variacoes: [],
      grupos: [ponto('pc'), adicionais('ac')],
      opcoes: [
        { id: 'aoPontoC', grupoId: 'pc', grupo: 'Ponto da carne', nome: 'Ao ponto' },
        { id: 'cheddarC', grupoId: 'ac', grupo: 'Adicionais', nome: 'Cheddar' },
      ],
    };
    const original: EstruturaDoProduto = {
      variacoes: [],
      grupos: [ponto('po'), adicionais('ao')],
      opcoes: [{ id: 'aoPontoO', grupoId: 'po', grupo: 'Ponto da carne', nome: 'Ao ponto' }],
    };
    // O "Ponto da carne" obrigatório que entrou na cópia depois da recorrência: a rotina já a recusa — `quebrada`, não `falta`.
    expect(trocaDaRecorrencia([{ produtoId: 'c', quantidade: 1 }], 'c', 'o', copia, original)).toEqual({ tipo: 'quebrada' });
    // Dois itens: o 1º leva o que o original não tem (seria `falta`), o 2º não passa na cópia — a recorrência inteira já é
    // recusada hoje (o pedido é um só): `quebrada`.
    expect(
      trocaDaRecorrencia(
        [
          { produtoId: 'c', quantidade: 1, complementos: ['aoPontoC', 'cheddarC'] },
          { produtoId: 'c', quantidade: 1 },
        ],
        'c',
        'o',
        copia,
        original,
      ),
    ).toEqual({ tipo: 'quebrada' });
    // Controle: o mesmo 1º item sozinho segura o "Juntar" com a frase.
    expect(trocaDaRecorrencia([{ produtoId: 'c', quantidade: 1, complementos: ['aoPontoC', 'cheddarC'] }], 'c', 'o', copia, original)).toEqual({
      tipo: 'falta',
      falta: 'escolheu "Cheddar" em "Adicionais", que o original não tem',
    });
  });

  it('fica de fora: a cópia com código, fora de venda, na mesma categoria, sem categoria, e o nome com dois originais', () => {
    const original = p({ id: 'o1', nome: 'X-Burger', codigo: 'XB', categoriaId: A });
    const casos = [
      p({ id: 'c1', nome: 'X-Burger (cópia)', codigo: 'XB2', categoriaId: B }),
      p({ id: 'c2', nome: 'X-Burger (cópia)', categoriaId: B, disponivelBalcao: false, disponivelCardapio: false }),
      p({ id: 'c3', nome: 'X-Burger (cópia)', categoriaId: A }),
      p({ id: 'c4', nome: 'X-Burger (cópia)', categoriaId: null }),
      p({ id: 'c5', nome: 'X-Burger (cópia)', categoriaId: B, ativo: false }),
    ];
    expect(paresParaJuntar([original, ...casos], new Map(), new Map())).toEqual([]);
    const outroOriginal = p({ id: 'o2', nome: 'x-burger', codigo: 'XB9', categoriaId: C });
    expect(paresParaJuntar([original, outroOriginal, p({ id: 'c6', nome: 'X-Burger', categoriaId: B })], new Map(), new Map())).toEqual([]);
  });

  it('a cópia usada em outro cadastro vem com os usos (o "Juntar" recusa)', () => {
    const usos = [{ tipo: 'combo' as const, id: 'cb1', nome: 'Combo Família' }];
    const pares = paresParaJuntar(
      [p({ id: 'o1', nome: 'Batata', codigo: 'BT', categoriaId: A }), p({ id: 'c1', nome: 'Batata (cópia)', categoriaId: B })],
      new Map([['c1', usos]]),
      new Map(),
    );
    expect(pares[0].usos).toEqual(usos);
  });
});

describe('"Conferir com os apps": o mesmo item em duas categorias do app é UMA linha (VC-9, C-6, V57)', () => {
  const app = (o: Partial<DoApp> & { id: string; nome: string }): DoApp => ({ pdv: null, grupos: [], precos: [], promoDe: null, pausado: false, ...o });
  const regem = (o: Partial<DoRegem> & { id: string; nome: string }): DoRegem => ({ codigo: null, preco: null, marcado: true, ativo: true, ...o });
  const milkshake = regem({ id: 'p1', nome: 'Milk-shake', codigo: 'MS1', preco: 18 });
  const conferir = (doApp: DoApp[], doRegem: DoRegem[] = [milkshake]) =>
    comparar({ canal: 'ifood', tipo: 'item', doApp, doRegem, ignorados: new Set() });

  it('o mesmo código e o mesmo nome em Bebidas e Sobremesas: uma linha "igual", ligada ao produto, com as duas categorias', () => {
    const linhas = conferir([
      app({ id: 'i1', pdv: 'MS1', nome: 'Milk-shake', grupos: ['Bebidas'], precos: [18] }),
      app({ id: 'i2', pdv: 'MS1', nome: 'MILK-SHAKE', grupos: ['Sobremesas'], precos: [18] }),
    ]);
    // Antes (o código antigo): duas linhas "não dá para ligar — código repetido no app".
    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toMatchObject({ chave: 'pdv:MS1', situacao: 'igual', motivo: null, grupos: ['Bebidas', 'Sobremesas'], regem: { id: 'p1' } });
  });

  it('o preço diferente entre as categorias do app aparece como "preço diferente nos grupos"', () => {
    const linhas = conferir([
      app({ id: 'i1', pdv: 'MS1', nome: 'Milk-shake', grupos: ['Bebidas'], precos: [18] }),
      app({ id: 'i2', pdv: 'MS1', nome: 'Milk-shake', grupos: ['Sobremesas'], precos: [19] }),
    ]);
    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toMatchObject({ situacao: 'preco', motivo: 'precosDiferentesNosGrupos', precos: [18, 19] });
  });

  it('pausado só se estiver pausado em todas as categorias do app', () => {
    const umaPausada = juntarAparicoes([
      app({ id: 'i1', pdv: 'MS1', nome: 'Milk-shake', grupos: ['Bebidas'], pausado: true }),
      app({ id: 'i2', pdv: 'MS1', nome: 'Milk-shake', grupos: ['Sobremesas'], pausado: false }),
    ]);
    expect(umaPausada).toHaveLength(1);
    expect(umaPausada[0].pausado).toBe(false);
    const todas = juntarAparicoes([
      app({ id: 'i1', pdv: 'MS1', nome: 'Milk-shake', grupos: ['Bebidas'], pausado: true }),
      app({ id: 'i2', pdv: 'MS1', nome: 'Milk-shake', grupos: ['Sobremesas'], pausado: true }),
    ]);
    expect(todas[0].pausado).toBe(true);
  });

  it('o mesmo código com NOME diferente continua "código repetido no app" (o aceite não saberia qual é)', () => {
    const linhas = conferir([
      app({ id: 'i1', pdv: 'MS1', nome: 'Milk-shake', grupos: ['Bebidas'], precos: [18] }),
      app({ id: 'i2', pdv: 'MS1', nome: 'Milk-shake de morango', grupos: ['Sobremesas'], precos: [18] }),
    ]);
    expect(linhas.map((l) => [l.situacao, l.motivo])).toEqual([
      ['naoLiga', 'repetidoNoApp'],
      ['naoLiga', 'repetidoNoApp'],
    ]);
  });

  it('(revisão 14) o mesmo código e nome DUAS vezes na MESMA categoria do app é duplicado de verdade: continua "código repetido no app"', () => {
    const linhas = conferir([
      app({ id: 'i1', pdv: 'MS1', nome: 'Milk-shake', grupos: ['Bebidas'], precos: [18] }),
      app({ id: 'i2', pdv: 'MS1', nome: 'Milk-shake', grupos: ['bebidas'], precos: [18] }),
    ]);
    expect(linhas.map((l) => [l.situacao, l.motivo])).toEqual([
      ['naoLiga', 'repetidoNoApp'],
      ['naoLiga', 'repetidoNoApp'],
    ]);
    // Duas sem categoria também são o duplicado.
    expect(juntarAparicoes([app({ id: 'i1', pdv: 'X', nome: 'X' }), app({ id: 'i2', pdv: 'X', nome: 'X' })])).toHaveLength(2);
  });

  it('(r2-6) o duplicado na MESMA categoria e o mesmo item numa outra: nada se junta, e as duas da mesma categoria são ambíguas (INT-R1-42)', () => {
    // O app com o Milk-shake duas vezes em Bebidas e uma em Açaí. Antes (16a130ea8): a primeira "Bebidas" levava o "Açaí"
    // (chave `…|acai`) e a segunda ficava sozinha (`…|bebidas`) — as duas "Bebidas", que a origem não deixa distinguir, com
    // chaves diferentes e uma delas ignorável, escolhida pela ordem da leitura.
    const aparicoes = (ordem: 'bba' | 'abb' | 'bab') => {
      const b1 = app({ id: 'i1', pdv: 'MS1', nome: 'Milk-shake', grupos: ['Bebidas'], precos: [18] });
      const b2 = app({ id: 'i2', pdv: 'MS1', nome: 'Milk-shake', grupos: ['Bebidas'], precos: [19] });
      const a = app({ id: 'i3', pdv: 'MS1', nome: 'Milk-shake', grupos: ['Açaí'], precos: [18] });
      return ordem === 'bba' ? [b1, b2, a] : ordem === 'abb' ? [a, b1, b2] : [b1, a, b2];
    };
    for (const ordem of ['bba', 'abb', 'bab'] as const) {
      expect(juntarAparicoes(aparicoes(ordem)).map((x) => x.grupos)).toEqual(aparicoes(ordem).map((x) => x.grupos));
      const linhas = conferir(aparicoes(ordem));
      expect(linhas).toHaveLength(3);
      expect(linhas.every((l) => l.situacao === 'naoLiga' && l.motivo === 'repetidoNoApp')).toBe(true);
      const bebidas = linhas.filter((l) => l.grupos.join() === 'Bebidas');
      expect(bebidas.map((l) => l.ambigua)).toEqual([true, true]);
      // O "Ignorar" de nenhuma das duas vale — nem pela chave base, nem pelas `#1`/`#2` de qualquer ordem.
      const todas = new Set(['pdv:MS1|milk-shake|bebidas', 'pdv:MS1|milk-shake|bebidas#1', 'pdv:MS1|milk-shake|bebidas#2', 'pdv:MS1|milk-shake']);
      const comTudo = comparar({ canal: 'ifood', tipo: 'item', doApp: aparicoes(ordem), doRegem: [milkshake], ignorados: todas });
      expect(comTudo.filter((l) => l.grupos.join() === 'Bebidas').map((l) => l.situacao)).toEqual(['naoLiga', 'naoLiga']);
      // A do Açaí (a única ali) tem a sua chave, e só ela se esconde por ela.
      const acai = linhas.find((l) => l.grupos.join() === 'Açaí')!;
      expect(acai).toMatchObject({ chave: 'pdv:MS1|milk-shake|acai' });
      expect(acai.ambigua).toBeUndefined();
      const soAcai = comparar({ canal: 'ifood', tipo: 'item', doApp: aparicoes(ordem), doRegem: [milkshake], ignorados: new Set([acai.chave]) });
      expect(soAcai.filter((l) => l.situacao === 'ignorada').map((l) => l.grupos.join())).toEqual(['Açaí']);
    }
    // O "Ignorar" gravado de uma das "Bebidas" sai na leitura (a escolha se refaz); o do Açaí fica.
    expect(ignoradosAmbiguos('item', aparicoes('bba'), ['pdv:MS1|milk-shake|bebidas', 'pdv:MS1|milk-shake|acai', 'pdv:MS1|milk-shake'])).toEqual([
      'pdv:MS1|milk-shake|bebidas',
      'pdv:MS1|milk-shake',
    ]);
  });

  it('(r2-7) a chave da linha juntada não depende das categorias: reordenar, tirar de uma, criar uma de nome menor — o "Ignorar" segue', () => {
    // O mesmo código com dois nomes no app (o código continua repetido): a linha juntada do Milk-shake.
    const morango = app({ id: 'i9', pdv: 'MS1', nome: 'Milk-shake de morango', grupos: ['Bebidas'], precos: [20] });
    const em = (...categorias: string[]) => [
      ...categorias.map((c, i) => app({ id: `i${i}`, pdv: 'MS1', nome: 'Milk-shake', grupos: [c], precos: [18] })),
      morango,
    ];
    const leituras = {
      original: em('Bebidas', 'Sobremesas'),
      reordenada: em('Sobremesas', 'Bebidas'),
      semBebidas: em('Sobremesas'),
      comAcai: em('Bebidas', 'Sobremesas', 'Açaí'),
    };
    const chaveDoMilkshake = (doApp: DoApp[]) => conferir(doApp).find((l) => l.nome === 'Milk-shake')!.chave;
    const gravada = chaveDoMilkshake(leituras.original);
    // Antes (16a130ea8): `pdv:MS1|milk-shake|bebidas` (a menor categoria) — sem Bebidas, ou com o Açaí, a chave mudava.
    expect(gravada).toBe('pdv:MS1|milk-shake');
    for (const [qual, doApp] of Object.entries(leituras)) {
      expect([qual, chaveDoMilkshake(doApp)]).toEqual([qual, gravada]);
      const linhas = comparar({ canal: 'ifood', tipo: 'item', doApp, doRegem: [milkshake], ignorados: new Set([gravada]) });
      expect([qual, linhas.find((l) => l.nome === 'Milk-shake')!.situacao]).toEqual([qual, 'ignorada']);
      expect([qual, linhas.find((l) => l.nome === 'Milk-shake de morango')!.situacao]).toEqual([qual, 'naoLiga']);
      expect([qual, ignoradosAmbiguos('item', doApp, [gravada])]).toEqual([qual, []]);
    }
    // O "Ignorar" de antes da mig 610, por categoria (`pdv:<código>|<nome>|<categoria>`, de quando cada aparição era uma linha),
    // continua valendo enquanto o item está nela; a linha leva a chave gravada (o "Desfazer" acha o registro).
    const daBebidas = comparar({ canal: 'ifood', tipo: 'item', doApp: leituras.comAcai, doRegem: [milkshake], ignorados: new Set(['pdv:MS1|milk-shake|bebidas']) });
    expect(daBebidas.find((l) => l.nome === 'Milk-shake')).toMatchObject({ situacao: 'ignorada', chave: 'pdv:MS1|milk-shake|bebidas' });
    // Com as duas de antes gravadas, a linha lista a outra para o "Desfazer" tirar as duas.
    const duas = comparar({
      canal: 'ifood',
      tipo: 'item',
      doApp: leituras.original,
      doRegem: [milkshake],
      ignorados: new Set(['pdv:MS1|milk-shake|sobremesas', 'pdv:MS1|milk-shake|bebidas']),
    });
    expect(duas.find((l) => l.nome === 'Milk-shake')).toMatchObject({
      situacao: 'ignorada',
      chave: 'pdv:MS1|milk-shake|bebidas',
      outrasChavesDoIgnorar: ['pdv:MS1|milk-shake|sobremesas'],
    });
    expect(categoriaDaChave(['Sobremesas', 'Bebidas'])).toBe(categoriaDaChave(['Bebidas', 'Sobremesas']));
    expect(categoriaDaChave([])).toBe('');
  });

  it('a leitura não é alterada (juntar devolve cópias, sem mexer nas listas de quem chamou)', () => {
    const lidas = [
      app({ id: 'i1', pdv: 'MS1', nome: 'Milk-shake', grupos: ['Bebidas'], precos: [18] }),
      app({ id: 'i2', pdv: 'MS1', nome: 'Milk-shake', grupos: ['Sobremesas'], precos: [19] }),
    ];
    juntarAparicoes(lidas);
    expect(lidas[0].grupos).toEqual(['Bebidas']);
    expect(lidas[0].precos).toEqual([18]);
  });
});

describe('o atendente do WhatsApp acha o produto em cada categoria (C-2)', () => {
  const menu = {
    categorias: [
      { id: A, nome: 'Bebidas' },
      { id: B, nome: 'Sobremesas' },
    ],
    produtos: [{ id: 'p1', nome: 'Milk-shake', precoVenda: 18, categoriaId: A, categoriasExtras: [B] }],
  };

  it('sem busca: o produto aparece em Bebidas e em Sobremesas', () => {
    const r: any = buscarNoCardapio(menu, '');
    expect(r.total).toBe(1);
    expect(r.categorias.map((c: any) => [c.nome, c.itens.map((i: any) => i.nome)])).toEqual([
      ['Bebidas', ['Milk-shake']],
      ['Sobremesas', ['Milk-shake']],
    ]);
  });

  it('a busca pelo nome da categoria extra acha o produto', () => {
    const r: any = buscarNoCardapio(menu, 'sobremesas');
    expect(JSON.stringify(r)).toContain('Milk-shake');
  });

  it('o menu sem `id` e a extra repetida: cada produto UMA vez em cada categoria, e o 2º da categoria não some', () => {
    const semId = {
      categorias: [
        { id: A, nome: 'Bebidas' },
        { id: B, nome: 'Sobremesas' },
      ],
      produtos: [
        { nome: 'Milk-shake', precoVenda: 18, categoriaId: A, categoriasExtras: [B, B] },
        { nome: 'Suco', precoVenda: 9, categoriaId: A },
        { nome: 'Avulso', precoVenda: 5, categoriaId: null, categoriasExtras: ['outra-que-sumiu'] },
      ],
    };
    const r: any = buscarNoCardapio(semId, '');
    expect(r.categorias.map((c: any) => [c.nome, c.itens.map((i: any) => i.nome)])).toEqual([
      ['Bebidas', ['Milk-shake', 'Suco']],
      ['Sobremesas', ['Milk-shake']],
      ['Outros', ['Avulso']],
    ]);
    // O item do "o que tem aí?" é só nome, preço e esgotado (o que a IA recebe), como antes da mig 610.
    expect(r.categorias[0].itens[1]).toEqual({ nome: 'Suco', preco: 'R$ 9,00', esgotado: false });
  });
});

describe('(revisão 16) o cardápio em imagem do "Enviar cardápio" mostra o produto em cada categoria (C-2)', () => {
  const menu = (produtos: any[]) => ({
    loja: { nome: 'Mister Burguer' },
    categorias: [
      { id: A, nome: 'Bebidas' },
      { id: B, nome: 'Sobremesas' },
    ],
    produtos,
  });

  it('a principal e o "Também aparece em"; o que só tem a extra conhecida não vai para "Outros"', () => {
    const f = folhaDoMenu(
      menu([
        { id: 'p1', nome: 'Milk-shake', precoVenda: 18, categoriaId: A, categoriasExtras: [B] },
        // A principal fechada (o menu já a troca pela extra aberta); aqui, a principal desconhecida e a extra conhecida.
        { id: 'p2', nome: 'Pudim', precoVenda: 9, categoriaId: C, categoriasExtras: [B] },
        { id: 'p3', nome: 'Sem categoria', precoVenda: 5, categoriaId: null },
      ]),
      'https://app.dmsregem.com/c/x',
    );
    expect(f.categorias.map((c) => [c.nome, c.itens.map((i) => i.nome)])).toEqual([
      ['Bebidas', ['Milk-shake']],
      ['Sobremesas', ['Milk-shake', 'Pudim']],
      ['Outros', ['Sem categoria']],
    ]);
  });
});

describe('o sync leva o "Também aparece em" à loja e de volta (V21)', () => {
  it('nos dois sentidos, a mais nova vence, desde o zero na loja nova, e no envio do servidor da loja', () => {
    expect(TABELAS_SYNC.find((x) => x.tabela === 'produto_categoria_extra')).toEqual({
      tabela: 'produto_categoria_extra',
      direcao: 'ambos',
      cursor: 'updated_at',
    });
    expect(modoPush('produto_categoria_extra')).toBe('lww');
    expect(TABELAS_DESDE_ZERO.has('produto_categoria_extra')).toBe(true);
    const daemon = readFileSync(join(__dirname, '../../../edge/sync-daemon.mjs'), 'utf8');
    expect(daemon).toMatch(/\{ tabela: 'produto_categoria_extra', cursor: 'updated_at' \}/);
  });

  it('a migration cria a tabela com o índice único da chave e os gatilhos do sync (carimbo, exclusão, marcador)', () => {
    const mig = readFileSync(join(__dirname, '../../../../database/migrations/610_produto_categoria_extra.sql'), 'utf8');
    expect(mig).toMatch(/create unique index if not exists uq_produto_categoria_extra\s+on produto_categoria_extra \(tenant_id, produto_id, categoria_id\)/);
    expect(mig).toMatch(/trg_bump_updated_at/);
    expect(mig).toMatch(/trg_sync_exclusao/);
    expect(mig).toMatch(/trg_sync_marcador_ins/);
    // V9: a migration vai pelo MCP — nada de `drop`, `truncate` ou `delete`.
    expect(mig).not.toMatch(/\bdrop\b|\btruncate\b|^\s*delete\b/im);
  });
});

descrever('o mesmo produto em várias categorias — cadastro, cardápio, pedido, "Juntar" e sync (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const auditados: any[] = [];
  const auditoria = {
    registrar: async () => undefined,
    registrarNaTransacao: async (_tx: any, e: any) => {
      auditados.push(e);
    },
  } as any;
  const eventos = { emit: () => true } as any;
  const fiscal = new FiscalService(db, auditoria);
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, fiscal, {} as any);
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const codigoNovo = codigoDoDia();
  const delivery = {
    ingest: async (tenantId: string, _u: any, canal: string, n: any, x: any) => {
      const [row] = await q(
        `insert into pedido_externo (tenant_id, canal, client_ref, display_id, cliente_nome, cliente_telefone, tipo, itens, total, forma_pagamento, status, status_pagamento, desconto)
         values ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,'novo',$11,$12) returning *`,
        [tenantId, canal, x.clientRef ?? randomUUID(), codigoNovo(tenantId, n.displayId), n.cliente, n.clienteTelefone, n.tipo, JSON.stringify(n.itens), n.total, n.formaPagamento, x.statusPagamento, x.desconto ?? 0],
      );
      return { ...row, displayId: row.display_id };
    },
    aceitar: async () => undefined,
    aceitarSeAutomatico: async (_t: string, _u: any, ped: any) => ped,
  } as any;
  const cardapio = new CardapioService(db, vendas, delivery, {} as any, new FidelidadeService(db), new CashbackService(db), eventos, {} as any, auditoria);
  const produtos = new (ProdutoService as any)(db, auditoria, { flashProdutos: async () => undefined }, new FichasService(db)) as ProdutoService;
  const sync = new SyncService(db);
  const ator = { id: null, perfil: 'gerente' };
  const empresas: string[] = [];
  const servidores: string[] = [];
  const antes = { edge: process.env.EDGE_MODE, segredo: process.env.CLIENTE_TOKEN_SECRET, pix: process.env.PIX_SIMULADO };

  beforeAll(async () => {
    delete process.env.EDGE_MODE;
    delete process.env.PIX_SIMULADO;
    if (!process.env.JWT_SECRET && !antes.segredo) process.env.CLIENTE_TOKEN_SECRET = `teste-${randomUUID()}`;
    for (const t of ['edge_status', 'edge_heartbeat'])
      await pool
        .query(`create table if not exists ${t} (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`)
        .catch((e: any) => {
          if (!['23505', '42P07'].includes(e?.code)) throw e;
        });
  });
  // O servidor da loja atrasado (o "Juntar" espera a 1.30.23): o padrão do teste é "nenhum atrasado"; o caso que precisa põe um.
  // Simulado porque o `edge_status` deste teste é mínimo e é dividido com outros arquivos no banco do CI (a leitura de verdade
  // é testada no `servidores-da-empresa`).
  let atrasados: servidoresDaEmpresa.ServidorDaEmpresa[] = [];
  beforeEach(() => {
    atrasados = [];
    jest.spyOn(servidoresDaEmpresa, 'servidoresAtrasados').mockImplementation(async () => atrasados);
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    for (const [nome, valor] of [['EDGE_MODE', antes.edge], ['CLIENTE_TOKEN_SECRET', antes.segredo], ['PIX_SIMULADO', antes.pix]] as const) {
      if (valor === undefined) delete process.env[nome];
      else process.env[nome] = valor;
    }
    if (servidores.length) await pool.query('delete from sync_push_lock where equipamento_id = any($1::uuid[])', [servidores]).catch(() => {});
    if (empresas.length) {
      for (const t of [
        'produto_categoria_extra',
        'produto_combo_item',
        'complemento_opcao',
        'complemento_grupo',
        'complemento',
        'produto_variacao',
        'opcao',
        'produto_sugestao',
        'fidelidade_plano',
        'encomenda_recorrencia',
        'banner',
        'comanda_item',
        'comanda',
        'pedido_externo',
        'cliente',
        'cardapio_senha_seq',
        'cardapio_config',
        'sync_exclusao',
        'produto',
        'categoria_produto',
        'equipamento',
        'unidade',
      ])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  });

  async function loja() {
    const t = (await q(`insert into empresa (nome) values ('teste produto em várias categorias') returning id`))[0].id as string;
    empresas.push(t);
    const u = (await q(`insert into unidade (tenant_id, nome) values ($1,'Loja de teste') returning id`, [t]))[0].id as string;
    const categoria = async (nome: string, ordem: number) =>
      (await q(`insert into categoria_produto (tenant_id, nome, ordem) values ($1,$2,$3) returning id`, [t, nome, ordem]))[0].id as string;
    const bebidas = await categoria('Bebidas', 1);
    const sobremesas = await categoria('Sobremesas', 2);
    const lanches = await categoria('Lanches', 3);
    const promocoes = await categoria('Promoções', 4);
    const produtoNovo = async (nome: string, cat: string | null, codigo: string | null = null, venda = 18) =>
      (await q(
        `insert into produto (tenant_id, nome, codigo, categoria_id, preco_venda, vai_para_producao, controla_estoque)
         values ($1,$2,$3,$4,$5,false,false) returning id`,
        [t, nome, codigo, cat, venda],
      ))[0].id as string;
    const token = `tk-${randomUUID()}`;
    await q(`insert into cardapio_config (tenant_id, unidade_id, token, ativo, modo, pagamentos) values ($1,$2,$3,true,'retirada','["pix","cartao","entrega"]'::jsonb)`, [t, u, token]);
    return { t, u, token, bebidas, sobremesas, lanches, promocoes, produtoNovo };
  }
  type Loja = Awaited<ReturnType<typeof loja>>;
  const extrasGravadas = (produtoId: string) =>
    q(`select id::text, categoria_id::text as "categoriaId", ordem, deleted_at is not null as "excluida" from produto_categoria_extra where produto_id = $1 order by ordem, categoria_id`, [produtoId]);
  const erro = async (p: Promise<any>) => {
    try {
      await p;
    } catch (e: any) {
      return { status: e?.getStatus?.() ?? e?.status, ...(e?.getResponse?.() ?? {}) };
    }
    throw new Error('esperava recusa');
  };
  const pedir = (l: Loja, produtoId: string, quantidade = 1) =>
    cardapio.receberPedido(l.token, {
      tipo: 'retirada',
      cliente: 'Cliente de teste',
      telefone: `55219${Math.floor(10000000 + Math.random() * 89999999)}`,
      formaPagamento: 'entrega',
      confirmarRepetido: true,
      itens: [{ produtoId, quantidade }],
    } as any);

  describe('o cadastro (C-1, C-4)', () => {
    it('criar com "Também aparece em": a linha pela chave (id determinístico) e o produto aberto devolve a lista', async () => {
      const l = await loja();
      const p: any = await produtos.criar(l.t, null as any, 'gerente', {
        nome: 'Milk-shake',
        codigo: 'MS1',
        categoriaId: l.bebidas,
        precoVenda: 18,
        categoriasExtras: [l.sobremesas],
      } as any);
      expect(p.categoriasExtras).toEqual([l.sobremesas]);
      expect(await extrasGravadas(p.id)).toEqual([{ id: idCategoriaExtra(p.id, l.sobremesas), categoriaId: l.sobremesas, ordem: 0, excluida: false }]);
      expect((await produtos.getOne(l.t, p.id) as any).categoriasExtras).toEqual([l.sobremesas]);
      const lista: any[] = await produtos.listar(l.t, false, null);
      expect(lista.filter((x) => x.id === p.id).map((x) => x.categoriasExtras)).toEqual([[l.sobremesas]]);
    });

    it('recusas antes de gravar: a principal na lista, sem principal, categoria de outra empresa ou excluída', async () => {
      const l = await loja();
      const outra = await loja();
      const p = await l.produtoNovo('Milk-shake', l.bebidas, 'MS1');
      expect(await erro(produtos.atualizar(l.t, p, { categoriasExtras: [l.bebidas] } as any))).toMatchObject({ status: 400, code: 'PRINCIPAL_NA_LISTA' });
      expect(await erro(produtos.atualizar(l.t, p, { categoriasExtras: [outra.sobremesas] } as any))).toMatchObject({ status: 400, code: 'CATEGORIA_INVALIDA' });
      await q(`update categoria_produto set deleted_at = now() where id = $1`, [l.promocoes]);
      expect(await erro(produtos.atualizar(l.t, p, { categoriasExtras: [l.promocoes] } as any))).toMatchObject({ status: 400, code: 'CATEGORIA_INVALIDA' });
      expect(await erro(produtos.atualizar(l.t, p, { categoriasExtras: [l.sobremesas, l.sobremesas] } as any))).toMatchObject({
        status: 400,
        code: 'CATEGORIA_REPETIDA',
      });
      const semCategoria = await l.produtoNovo('Sem categoria', null, 'SC1');
      expect(await erro(produtos.atualizar(l.t, semCategoria, { categoriasExtras: [l.sobremesas] } as any))).toMatchObject({
        status: 400,
        code: 'SEM_CATEGORIA_PRINCIPAL',
      });
      expect(await extrasGravadas(p)).toEqual([]);
    });

    it('a lista que a tela leu ficou velha: 409 com a de agora, nada gravado (V171)', async () => {
      const l = await loja();
      const p = await l.produtoNovo('Milk-shake', l.bebidas, 'MS1');
      await produtos.atualizar(l.t, p, { categoriasExtras: [l.sobremesas], categoriasExtrasAntes: [] } as any);
      // Outra tela, aberta antes, manda a lista dela com o "antes" vazio.
      const e = await erro(produtos.atualizar(l.t, p, { categoriasExtras: [l.lanches], categoriasExtrasAntes: [] } as any));
      expect(e).toMatchObject({ status: 409, code: 'CATEGORIAS_EXTRAS_ALTERADAS', atual: [l.sobremesas] });
      expect((await extrasGravadas(p)).map((x) => [x.categoriaId, x.excluida])).toEqual([[l.sobremesas, false]]);
    });

    it('trocar a principal por uma da lista, com a lista nova e o "antes": sem 409 falso; a que virou principal sai da lista', async () => {
      const l = await loja();
      const p = await l.produtoNovo('Milk-shake', l.bebidas, 'MS1');
      await produtos.atualizar(l.t, p, { categoriasExtras: [l.sobremesas], categoriasExtrasAntes: [] } as any);
      const r: any = await produtos.atualizar(l.t, p, {
        categoriaId: l.sobremesas,
        categoriasExtras: [l.bebidas],
        categoriasExtrasAntes: [l.sobremesas],
      } as any);
      expect(r).toMatchObject({ categoriaId: l.sobremesas, categoriasExtras: [l.bebidas] });
      expect((await produtos.getOne(l.t, p) as any).categoriasExtras).toEqual([l.bebidas]);
      // Só a principal muda (sem a lista): a nova principal sai do "Também aparece em".
      await produtos.atualizar(l.t, p, { categoriaId: l.bebidas } as any);
      expect((await produtos.getOne(l.t, p) as any).categoriasExtras).toEqual([]);
      expect((await extrasGravadas(p)).filter((x) => !x.excluida)).toEqual([]);
    });

    it('a lista vazia tira tudo sem apagar (a exclusão desce à loja); voltar reaproveita a mesma linha', async () => {
      const l = await loja();
      const p = await l.produtoNovo('Milk-shake', l.bebidas, 'MS1');
      await produtos.atualizar(l.t, p, { categoriasExtras: [l.sobremesas, l.lanches] } as any);
      await produtos.atualizar(l.t, p, { categoriasExtras: [] } as any);
      expect((await extrasGravadas(p)).map((x) => x.excluida)).toEqual([true, true]);
      await produtos.atualizar(l.t, p, { categoriasExtras: [l.lanches] } as any);
      const linhas = await extrasGravadas(p);
      expect(linhas).toHaveLength(2);
      expect(linhas.find((x) => x.categoriaId === l.lanches)).toMatchObject({ id: idCategoriaExtra(p, l.lanches), excluida: false, ordem: 0 });
    });

    it('salvar sem o campo não mexe na lista (V16)', async () => {
      const l = await loja();
      const p = await l.produtoNovo('Milk-shake', l.bebidas, 'MS1');
      await produtos.atualizar(l.t, p, { categoriasExtras: [l.sobremesas] } as any);
      await produtos.atualizar(l.t, p, { nome: 'Milk-shake grande' } as any);
      expect((await produtos.getOne(l.t, p) as any).categoriasExtras).toEqual([l.sobremesas]);
    });

    it('excluir a categoria principal: a primeira do "Também aparece em" vira a principal (continua à venda)', async () => {
      const l = await loja();
      const p = await l.produtoNovo('Milk-shake', l.bebidas, 'MS1');
      await produtos.atualizar(l.t, p, { categoriasExtras: [l.sobremesas, l.lanches] } as any);
      await produtos.excluirCategoria(l.t, l.bebidas);
      const aberto: any = await produtos.getOne(l.t, p);
      expect(aberto.categoriaId).toBe(l.sobremesas);
      expect(aberto.categoriasExtras).toEqual([l.lanches]);
      // Excluir uma extra: sai só dela.
      await produtos.excluirCategoria(l.t, l.lanches);
      expect((await produtos.getOne(l.t, p) as any).categoriasExtras).toEqual([]);
      const semExtra = await l.produtoNovo('Pudim', l.sobremesas, 'PD1');
      await produtos.excluirCategoria(l.t, l.sobremesas);
      expect((await produtos.getOne(l.t, semExtra) as any).categoriaId).toBeNull();
    });

    it('duplicar leva o "Também aparece em" para a cópia, com as linhas dela', async () => {
      const l = await loja();
      const p = await l.produtoNovo('Milk-shake', l.bebidas, 'MS1');
      await produtos.atualizar(l.t, p, { categoriasExtras: [l.sobremesas] } as any);
      const copia: any = await produtos.duplicar(l.t, p);
      expect(copia.categoriasExtras).toEqual([l.sobremesas]);
      expect((await extrasGravadas(copia.id)).map((x) => x.id)).toEqual([idCategoriaExtra(copia.id, l.sobremesas)]);
    });
  });

  describe('o cardápio digital e o pedido (C-2, C-3)', () => {
    it('um produto, duas seções: o menu traz o produto UMA vez, com a principal e a extra', async () => {
      const l = await loja();
      const p = await l.produtoNovo('Milk-shake', l.bebidas, 'MS1');
      await produtos.atualizar(l.t, p, { categoriasExtras: [l.sobremesas] } as any);
      const menu: any = await cardapio.menu(l.token);
      const dele = menu.produtos.filter((x: any) => x.id === p);
      expect(dele).toHaveLength(1);
      expect(dele[0]).toMatchObject({ categoriaId: l.bebidas, categoriasExtras: [l.sobremesas] });
      expect(menu.categorias.map((c: any) => c.id)).toEqual(expect.arrayContaining([l.bebidas, l.sobremesas]));
    });

    it('a venda é do produto: o pedido leva o mesmo id (conta uma vez no relatório), nunca uma cópia', async () => {
      const l = await loja();
      const p = await l.produtoNovo('Milk-shake', l.bebidas, 'MS1');
      await produtos.atualizar(l.t, p, { categoriasExtras: [l.sobremesas] } as any);
      await pedir(l, p, 2);
      const [ped] = await q(`select itens from pedido_externo where tenant_id = $1`, [l.t]);
      expect(ped.itens.map((i: any) => [i.produtoId, Number(i.quantidade)])).toEqual([[p, 2]]);
      // Nenhum produto novo nasceu (antes a loja duplicava e a venda se dividia).
      expect((await q(`select count(*)::int as n from produto where tenant_id = $1`, [l.t]))[0].n).toBe(1);
    });

    it('a principal fechada e a extra aberta: aparece pela extra e o pedido passa', async () => {
      const l = await loja();
      const p = await l.produtoNovo('Milk-shake', l.bebidas, 'MS1');
      await produtos.atualizar(l.t, p, { categoriasExtras: [l.sobremesas] } as any);
      await q(`update categoria_produto set ativo = false where id = $1`, [l.bebidas]);
      const menu: any = await cardapio.menu(l.token);
      expect(menu.produtos.find((x: any) => x.id === p)).toMatchObject({ categoriaId: l.sobremesas, categoriasExtras: [] });
      await expect(pedir(l, p)).resolves.toBeTruthy();
    });

    it('as duas fechadas: sai do menu e o pedido é recusado com o motivo', async () => {
      const l = await loja();
      const p = await l.produtoNovo('Milk-shake', l.bebidas, 'MS1');
      await produtos.atualizar(l.t, p, { categoriasExtras: [l.sobremesas] } as any);
      await q(`update categoria_produto set ativo = false where id = any($1::uuid[])`, [[l.bebidas, l.sobremesas]]);
      const menu: any = await cardapio.menu(l.token);
      expect(menu.produtos.find((x: any) => x.id === p)).toBeUndefined();
      await expect(pedir(l, p)).rejects.toThrow(/não está disponível neste horário/);
      // Controle: sem a extra, só a principal fechada já recusava (como antes).
      const outro = await l.produtoNovo('Suco', l.bebidas, 'SU1');
      await expect(pedir(l, outro)).rejects.toThrow(/não está disponível neste horário/);
    });
  });

  describe('juntar a cópia ao original (C-5)', () => {
    // O que o diálogo mostrou (o efeito que a lista trouxe) — o pedido leva isso (V141).
    const pedidoDe = (par: any) => ({
      originalId: par.original.id,
      esperado: {
        categoriasAcrescentadas: par.efeito.categoriasAcrescentadas.map((c: any) => c.id),
        canaisLigadosNoOriginal: par.efeito.canaisLigadosNoOriginal,
        // Revisão 3: as encomendas recorrentes que o diálogo mostrou (a tela nova sempre manda, mesmo vazia).
        recorrenciasTrocadas: (par.efeito.recorrenciasTrocadas ?? []).map((r: any) => r.id),
      },
    });
    const parDe = async (l: Loja, copia: string) => {
      const r: any = await produtos.copiasParaJuntar(l.t);
      const par = r.pares.find((x: any) => x.copia.id === copia);
      if (!par) throw new Error('a cópia não veio na lista');
      return par;
    };
    const estado = (id: string) =>
      q(`select deleted_at, ativo, disponivel_balcao, disponivel_cardapio from produto where id = $1`, [id]).then((r) => r[0]);

    it('a lista acha o par; juntar põe a categoria da cópia no original, INATIVA a cópia e NÃO a apaga', async () => {
      const l = await loja();
      const original = await l.produtoNovo('X-Burger', l.lanches, 'XB');
      const copia = await l.produtoNovo('X-Burger (cópia)', l.promocoes, null);
      const lista: any = await produtos.copiasParaJuntar(l.t);
      expect(lista.juntarBloqueado).toBeNull();
      expect(lista.pares.map((x: any) => [x.copia.id, x.original.id])).toEqual([[copia, original]]);
      auditados.length = 0;
      const r: any = await produtos.juntarCopia(l.t, copia, pedidoDe(lista.pares[0]), ator);
      expect(r).toMatchObject({
        original: { id: original, codigo: 'XB', categoriasExtras: [l.promocoes] },
        copia: { id: copia, ativo: false, disponivelBalcao: false, disponivelCardapio: false },
        categoriasAcrescentadas: [l.promocoes],
        repetido: false,
      });
      expect((await produtos.getOne(l.t, original) as any).categoriasExtras).toEqual([l.promocoes]);
      expect(await estado(copia)).toEqual({ deleted_at: null, ativo: false, disponivel_balcao: false, disponivel_cardapio: false });
      expect(auditados).toEqual([expect.objectContaining({ acao: 'juntou_copia_ao_original', entidadeId: original })]);
      // Depois de juntar, a cópia sai da lista.
      expect(((await produtos.copiasParaJuntar(l.t)) as any).pares).toEqual([]);
    });

    it('(preços, mig 609) o par traz o preço no cardápio digital dos dois — o diálogo mostra o que muda na categoria da cópia (V74)', async () => {
      const l = await loja();
      const original = await l.produtoNovo('X-Salada', l.lanches, 'XS', 20);
      const copia = await l.produtoNovo('X-Salada (cópia)', l.promocoes, null, 20);
      await q(`update produto set preco_cardapio = 27 where id = $1`, [copia]);
      const par = await parDe(l, copia);
      expect(par.original.id).toBe(original);
      // O texto do banco (`preco_venda` sem escala, `preco_cardapio` com 2 casas — a tela compara em centavos e mostra em R$); o
      // original sem preço no cardápio = null (vale o do balcão).
      expect([par.copia.precoVenda, par.copia.precoCardapio, par.original.precoVenda, par.original.precoCardapio]).toEqual(['20', '27.00', '20', null]);
    });

    it('(revisão 2) a cópia inativa some do cardápio digital e do PDF (nada de "Esgotado" repetido) e continua no cadastro', async () => {
      const l = await loja();
      const original = await l.produtoNovo('X-Burger', l.lanches, 'XB');
      const copia = await l.produtoNovo('X-Burger (cópia)', l.promocoes, null);
      await produtos.juntarCopia(l.t, copia, pedidoDe(await parDe(l, copia)), ator);
      const menu: any = await cardapio.menu(l.token);
      expect(menu.produtos.filter((x: any) => x.id === copia)).toEqual([]);
      // O original aparece UMA vez, com a categoria da cópia no "Também aparece em".
      expect(menu.produtos.filter((x: any) => x.id === original)).toEqual([
        expect.objectContaining({ categoriaId: l.lanches, categoriasExtras: [l.promocoes] }),
      ]);
      const pdf = await secoesDoPdf(db, l.t);
      expect(pdf.map((s) => [s.nome, s.itens.map((i: any) => i.nome)])).toEqual([
        ['Lanches', ['X-Burger']],
        ['Promoções', ['X-Burger']],
      ]);
      // No cadastro ela continua (Cadastros › Cardápio lista todos), marcada inativa.
      const cadastro: any[] = await produtos.listar(l.t, false, null);
      expect(cadastro.find((x) => x.id === copia)).toMatchObject({ ativo: false });
    });

    it('(revisão 2) a venda que a cópia já tinha continua no relatório por produto, com o nome dela', async () => {
      const l = await loja();
      await l.produtoNovo('X-Burger', l.lanches, 'XB', 30);
      const copia = await l.produtoNovo('X-Burger (cópia)', l.promocoes, null, 30);
      const [{ id: comanda }] = await q(
        `insert into comanda (tenant_id, unidade_id, status, total, forma, fechada_em)
         values ($1, $2, 'fechada', 30, 'dinheiro', ('2026-10-12 12:00:00'::timestamp at time zone 'America/Sao_Paulo')) returning id`,
        [l.t, l.u],
      );
      await q(`insert into comanda_item (tenant_id, comanda_id, produto_id, descricao, quantidade, preco_unitario) values ($1,$2,$3,'X-Burger (cópia)',1,30)`, [
        l.t,
        comanda,
        copia,
      ]);
      await produtos.juntarCopia(l.t, copia, pedidoDe(await parDe(l, copia)), ator);
      const relatorios = new RelatoriosService(db, { custoEfetivoMapa: async () => ({}) } as any);
      const r: any = await relatorios.produtos(l.t, '2026-10-12', '2026-10-12', true, null);
      expect(r.itens.map((i: any) => [i.descricao, i.qtd, Number(i.faturamento)])).toEqual([['X-Burger (cópia)', 1, 30]]);
    });

    it('(revisão 3) a cópia vendia no cardápio e o original não: o "Juntar" liga o cardápio no original, junto, e a auditoria guarda o "de"', async () => {
      const l = await loja();
      const original = await l.produtoNovo('X-Burger', l.lanches, 'XB');
      await q(`update produto set disponivel_cardapio = false where id = $1`, [original]);
      const copia = await l.produtoNovo('X-Burger (cópia)', l.promocoes, null);
      await q(`update produto set disponivel_balcao = false where id = $1`, [copia]);
      const par = await parDe(l, copia);
      expect(par.efeito).toEqual({ categoriasAcrescentadas: [{ id: l.promocoes, nome: 'Promoções' }], canaisLigadosNoOriginal: ['cardapio'] });
      auditados.length = 0;
      const r: any = await produtos.juntarCopia(l.t, copia, pedidoDe(par), ator);
      expect(r).toMatchObject({ original: { disponivelBalcao: true, disponivelCardapio: true }, canaisLigadosNoOriginal: ['cardapio'] });
      expect(await estado(original)).toMatchObject({ ativo: true, disponivel_balcao: true, disponivel_cardapio: true });
      // A auditoria (V57): como cada um estava, para desfazer exatamente.
      expect(auditados).toHaveLength(1);
      expect(auditados[0].detalhe).toMatchObject({
        copia: { id: copia, categoriaId: l.promocoes, de: { ativo: true, disponivelBalcao: false, disponivelCardapio: true } },
        original: { id: original, de: { categoriasExtras: [], disponivelBalcao: true, disponivelCardapio: false } },
        categoriasAcrescentadas: [l.promocoes],
        canaisLigadosNoOriginal: ['cardapio'],
      });
      // O cardápio digital mostra o original nas duas categorias.
      const menu: any = await cardapio.menu(l.token);
      expect(menu.produtos.find((x: any) => x.id === original)).toMatchObject({ categoriasExtras: [l.promocoes] });
    });

    it('(revisão 7) as categorias extras da cópia também entram no original — o diálogo cita todas', async () => {
      const l = await loja();
      const original = await l.produtoNovo('X-Burger', l.lanches, 'XB');
      const copia = await l.produtoNovo('X-Burger (cópia)', l.promocoes, null);
      await produtos.atualizar(l.t, copia, { categoriasExtras: [l.sobremesas] } as any);
      const par = await parDe(l, copia);
      expect(par.efeito.categoriasAcrescentadas).toEqual([
        { id: l.promocoes, nome: 'Promoções' },
        { id: l.sobremesas, nome: 'Sobremesas' },
      ]);
      await produtos.juntarCopia(l.t, copia, pedidoDe(par), ator);
      expect((await produtos.getOne(l.t, original) as any).categoriasExtras).toEqual([l.promocoes, l.sobremesas]);
    });

    it('(revisão 6) o mesmo "Juntar" de novo (a resposta se perdeu) devolve o que o primeiro fez, sem gravar de novo (V149)', async () => {
      const l = await loja();
      const original = await l.produtoNovo('X-Burger', l.lanches, 'XB');
      const copia = await l.produtoNovo('X-Burger (cópia)', l.promocoes, null);
      const pedido = pedidoDe(await parDe(l, copia));
      auditados.length = 0;
      await produtos.juntarCopia(l.t, copia, pedido, ator);
      const r: any = await produtos.juntarCopia(l.t, copia, pedido, ator);
      expect(r).toMatchObject({ repetido: true, original: { id: original, categoriasExtras: [l.promocoes] }, copia: { id: copia, ativo: false } });
      expect(auditados).toHaveLength(1);
      expect((await extrasGravadas(original)).filter((x) => !x.excluida)).toHaveLength(1);
      // Outro pedido para a mesma cópia (outro original, ou o que o diálogo mostrou diferente): 409, não é a repetição.
      const outro = await l.produtoNovo('X-Burger', l.sobremesas, 'XB2');
      expect(await erro(produtos.juntarCopia(l.t, copia, { ...pedido, originalId: outro }, ator))).toMatchObject({ status: 409, code: 'COPIA_MUDOU' });
      expect(
        await erro(produtos.juntarCopia(l.t, copia, { ...pedido, esperado: { ...pedido.esperado, categoriasAcrescentadas: [l.promocoes, l.sobremesas] } }, ator)),
      ).toMatchObject({ status: 409, code: 'COPIA_MUDOU' });
    });

    it('(revisão 6) a cópia mudou depois que o diálogo abriu: 409 JUNTAR_MUDOU com o efeito de agora, nada gravado (V141)', async () => {
      const l = await loja();
      const original = await l.produtoNovo('X-Burger', l.lanches, 'XB');
      const copia = await l.produtoNovo('X-Burger (cópia)', l.promocoes, null);
      const pedido = pedidoDe(await parDe(l, copia));
      // Outra tela pôs a cópia também em Sobremesas: o "Juntar" agora acrescentaria duas categorias, não uma.
      await produtos.atualizar(l.t, copia, { categoriasExtras: [l.sobremesas] } as any);
      const e: any = await erro(produtos.juntarCopia(l.t, copia, pedido, ator));
      expect(e).toMatchObject({ status: 409, code: 'JUNTAR_MUDOU' });
      expect(e.details.efeito.categoriasAcrescentadas.map((c: any) => c.id)).toEqual([l.promocoes, l.sobremesas]);
      expect(await extrasGravadas(original)).toEqual([]);
      expect(await estado(copia)).toMatchObject({ ativo: true, disponivel_balcao: true, disponivel_cardapio: true });
    });

    it('(revisão 1 e 5) com o servidor da loja abaixo da 1.30.23: a lista diz por quê e o "Juntar" é recusado, nada gravado', async () => {
      const l = await loja();
      const original = await l.produtoNovo('X-Burger', l.lanches, 'XB');
      const copia = await l.produtoNovo('X-Burger (cópia)', l.promocoes, null);
      const pedido = pedidoDe(await parDe(l, copia));
      atrasados = [{ id: randomUUID(), nome: 'Servidor do balcão', versao: '1.30.22', vistoEm: null, pronto: false }];
      const lista: any = await produtos.copiasParaJuntar(l.t);
      expect(lista.juntarBloqueado).toContain(`"Servidor do balcão" (versão 1.30.22) precisa estar na ${VERSAO_MINIMA_CATEGORIAS_EXTRAS}`);
      expect(lista.juntarBloqueado).toContain('"Também aparece em" do original à mão');
      const e: any = await erro(produtos.juntarCopia(l.t, copia, pedido, ator));
      expect(e).toMatchObject({ status: 409, code: 'SERVIDOR_DA_LOJA_ATRASADO' });
      expect(e.message).toContain('1.30.22');
      expect(await extrasGravadas(original)).toEqual([]);
      expect(await estado(copia)).toMatchObject({ ativo: true });
      expect(servidoresDaEmpresa.servidoresAtrasados).toHaveBeenCalledWith(expect.anything(), l.t, VERSAO_MINIMA_CATEGORIAS_EXTRAS);
      // O "Também aparece em" à mão continua valendo (a loja atrasada só não lê a lista ainda).
      await expect(produtos.atualizar(l.t, original, { categoriasExtras: [l.promocoes] } as any)).resolves.toBeTruthy();
    });

    it('(r2-1) aberto pelo servidor da loja: a lista diz onde fazer e o "Juntar" é recusado com JUNTAR_SO_NA_NUVEM, nada gravado (V37)', async () => {
      const l = await loja();
      const original = await l.produtoNovo('X-Burger', l.lanches, 'XB');
      const copia = await l.produtoNovo('X-Burger (cópia)', l.promocoes, null);
      const pedido = pedidoDe(await parDe(l, copia));
      (servidoresDaEmpresa.servidoresAtrasados as jest.Mock).mockClear();
      process.env.EDGE_MODE = 'true';
      let lista: any;
      let e: any;
      try {
        lista = await produtos.copiasParaJuntar(l.t);
        e = await erro(produtos.juntarCopia(l.t, copia, pedido, ator));
      } finally {
        delete process.env.EDGE_MODE;
      }
      // A lista continua (a loja vê as cópias), mas o "Juntar" vem travado com a frase que diz onde ele é feito.
      expect(lista.pares.map((x: any) => x.copia.id)).toEqual([copia]);
      expect(lista.juntarBloqueado).toBe(FRASE_JUNTAR_SO_NA_NUVEM);
      expect(lista.juntarBloqueado).toContain('app.dmsregem.com');
      expect(e).toMatchObject({ status: 409, code: 'JUNTAR_SO_NA_NUVEM' });
      expect(e.message).toContain('app.dmsregem.com');
      // O servidor da loja não sabe a versão dos outros: nem pergunta (a recusa vem antes).
      expect(servidoresDaEmpresa.servidoresAtrasados).not.toHaveBeenCalled();
      expect(await extrasGravadas(original)).toEqual([]);
      expect(await estado(copia)).toMatchObject({ ativo: true, disponivel_balcao: true, disponivel_cardapio: true });
    });

    it('(r2-2, revisão 3) o banner ativo do cardápio segura o "Juntar" (V171); a encomenda recorrente viva passa ao original', async () => {
      const l = await loja();
      const original = await l.produtoNovo('Milk-shake', l.bebidas, 'MS1');
      const copia = await l.produtoNovo('Milk-shake (cópia)', l.sobremesas, null);
      const recorrencia = async (status: string, fim: string | null) =>
        (
          await q(
            `insert into encomenda_recorrencia (tenant_id, unidade_id, itens, dias, hora, status, fim)
             values ($1,$2,$3::jsonb,'[1,3]'::jsonb,'08:00',$4,$5::date) returning id::text as id`,
            [l.t, l.u, JSON.stringify([{ produtoId: original, qtd: 1 }, { produtoId: copia, qtd: 2 }]), status, fim],
          )
        )[0].id as string;
      const viva = await recorrencia('pausada', null);
      // As que não geram mais pedido não contam: a cancelada e a que já acabou.
      const cancelada = await recorrencia('cancelada', null);
      const acabou = await recorrencia('ativa', '2020-01-31');
      const [{ id: banner }] = await q(
        `insert into banner (tenant_id, unidade_id, imagem_ref, titulo, texto_titulo, link, ordem, ativo, aparece_ate)
         values ($1,$2,'banners/shake.png','shake',' Promo do shake ',$3,0,true,'2020-01-31') returning id::text as id`,
        [l.t, l.u, `item:${copia}`],
      );
      // O banner desligado, o de categoria e o de outro produto não contam.
      await q(`insert into banner (tenant_id, unidade_id, imagem_ref, link, ativo) values ($1,$2,'b.png',$3,false), ($1,$2,'c.png',$4,true), ($1,$2,'d.png',$5,true)`, [
        l.t,
        l.u,
        `item:${copia}`,
        `category:${l.sobremesas}`,
        `item:${original}`,
      ]);
      const itensDe = async (id: string) => (await q(`select itens from encomenda_recorrencia where id = $1`, [id]))[0].itens;
      const par = await parDe(l, copia);
      // A recorrência NÃO segura o "Juntar" (a loja não teria como resolver — só o cliente a muda): ela entra no efeito.
      expect(par.usos).toEqual([{ tipo: 'banner', id: banner, nome: 'Promo do shake' }]);
      expect(par.efeito.recorrenciasTrocadas).toEqual([{ id: viva, nome: 'seg, qua às 08:00' }]);
      const e: any = await erro(produtos.juntarCopia(l.t, copia, pedidoDe(par), ator));
      expect(e).toMatchObject({ status: 409, code: 'COPIA_EM_USO' });
      expect(e.message).toContain('o banner "Promo do shake" (Delivery › Configurações › Banners)');
      expect(e.message).not.toContain('encomenda recorrente');
      expect(await extrasGravadas(original)).toEqual([]);
      expect(await estado(copia)).toMatchObject({ ativo: true });
      expect(await itensDe(viva)).toEqual([{ produtoId: original, qtd: 1 }, { produtoId: copia, qtd: 2 }]);
      // A loja mudou o banner: o "Juntar" passa e a recorrência viva leva o original; a cancelada e a que acabou ficam como estavam.
      await q(`update banner set link = $2 where id = $1`, [banner, `item:${original}`]);
      auditados.length = 0;
      await expect(produtos.juntarCopia(l.t, copia, pedidoDe(await parDe(l, copia)), ator)).resolves.toMatchObject({
        repetido: false,
        recorrenciasTrocadas: [viva],
      });
      expect(await itensDe(viva)).toEqual([{ produtoId: original, qtd: 1 }, { produtoId: original, qtd: 2 }]);
      expect(await itensDe(cancelada)).toEqual([{ produtoId: original, qtd: 1 }, { produtoId: copia, qtd: 2 }]);
      expect(await itensDe(acabou)).toEqual([{ produtoId: original, qtd: 1 }, { produtoId: copia, qtd: 2 }]);
      // A auditoria guarda como o item estava (o "de" — V57).
      expect(auditados.find((a) => a.acao === 'juntou_copia_ao_original')?.detalhe.recorrenciasTrocadas).toEqual([
        { id: viva, de: [{ indice: 1, produtoId: copia, variacaoId: null, complementos: [] }] },
      ]);
    });

    it('(r3-1) a recorrência com variação e escolha passa ao original no "Juntar" (pelo nome) e a rotina das 05:40 gera o pedido com o original', async () => {
      const l = await loja();
      const original = await l.produtoNovo('Açaí', l.sobremesas, 'AC1', 20);
      const copia = await l.produtoNovo('Açaí (cópia)', l.bebidas, null, 20);
      const variacao = async (p: string, nome: string) =>
        (await q(`insert into produto_variacao (tenant_id, produto_id, nome, preco_venda) values ($1,$2,$3,22) returning id::text as id`, [l.t, p, nome]))[0]
          .id as string;
      const grupo = async (p: string) =>
        (await q(`insert into complemento_grupo (tenant_id, produto_id, nome, tipo, min, max) values ($1,$2,'Adicionais','adicional',0,3) returning id::text as id`, [l.t, p]))[0]
          .id as string;
      const opcao = async (g: string, nome: string) =>
        (await q(`insert into complemento_opcao (tenant_id, grupo_id, nome, preco_delta) values ($1,$2,$3,2) returning id::text as id`, [l.t, g, nome]))[0].id as string;
      // O Duplicar copia as variações e os complementos com ids NOVOS: os da cópia não servem no original.
      const vOriginal = await variacao(original, '500 ml');
      const vCopia = await variacao(copia, '500 ml');
      const gOriginal = await grupo(original);
      const gCopia = await grupo(copia);
      const leiteOriginal = await opcao(gOriginal, 'Leite em pó');
      const leiteCopia = await opcao(gCopia, 'Leite em pó');
      const [{ id: cli }] = await q(`insert into cliente (tenant_id, nome, telefone) values ($1,'Cliente da recorrência',$2) returning id::text as id`, [
        l.t,
        `55219${Math.floor(10000000 + Math.random() * 89999999)}`,
      ]);
      const itens = [{ produtoId: copia, variacaoId: vCopia, quantidade: 1, complementos: [leiteCopia], observacao: 'sem granola' }];
      const [{ id: rec }] = await q(
        `insert into encomenda_recorrencia (tenant_id, unidade_id, cliente_id, tipo, forma_pagamento, itens, dias, hora, antecedencia_dias, status)
         values ($1,$2,$3,'retirada','entrega',$4::jsonb,'[0,1,2,3,4,5,6]'::jsonb,'08:00',2,'ativa') returning id::text as id`,
        [l.t, l.u, cli, JSON.stringify(itens)],
      );
      const par = await parDe(l, copia);
      expect(par.usos).toEqual([]);
      expect(par.efeito.recorrenciasTrocadas).toEqual([{ id: rec, nome: 'dom, seg, ter, qua, qui, sex, sáb às 08:00' }]);
      auditados.length = 0;
      const r = await produtos.juntarCopia(l.t, copia, pedidoDe(par), ator);
      expect(r.recorrenciasTrocadas).toEqual([rec]);
      // O item leva o original, a variação e a escolha do original de mesmo nome; a observação do cliente fica.
      expect((await q(`select itens from encomenda_recorrencia where id = $1`, [rec]))[0].itens).toEqual([
        { produtoId: original, variacaoId: vOriginal, quantidade: 1, complementos: [leiteOriginal], observacao: 'sem granola' },
      ]);
      expect(auditados.find((a) => a.acao === 'juntou_copia_ao_original')?.detalhe.recorrenciasTrocadas).toEqual([
        { id: rec, de: [{ indice: 0, produtoId: copia, variacaoId: vCopia, complementos: [leiteCopia] }] },
      ]);
      // A rotina das 05:40 (só desta empresa — V32) gera o pedido com o original — antes, recusava a cópia inativa todo dia.
      const erros: string[] = [];
      jest.spyOn((cardapio as any).logger, 'error').mockImplementation((m: unknown) => {
        erros.push(String(m));
      });
      await cardapio.gerarEncomendasRecorrentes(l.t);
      expect(erros).toEqual([]);
      const pedidos = await q(`select itens from pedido_externo where tenant_id = $1 and recorrencia_id = $2`, [l.t, rec]);
      expect(pedidos).toHaveLength(1);
      const noPedido = JSON.stringify(pedidos[0].itens);
      expect(noPedido).toContain(original);
      expect(noPedido).not.toContain(copia);
    });

    it('(r3-2) a recorrência com a escolha que o original não tem segura o "Juntar" com a saída escrita; cadastrada no original, junta. A que entrou depois do diálogo: 409 JUNTAR_MUDOU', async () => {
      const l = await loja();
      const original = await l.produtoNovo('Crepe', l.lanches, 'CR1');
      const copia = await l.produtoNovo('Crepe (cópia)', l.promocoes, null);
      const grupo = async (p: string) =>
        (await q(`insert into complemento_grupo (tenant_id, produto_id, nome, tipo) values ($1,$2,'Recheio','adicional') returning id::text as id`, [l.t, p]))[0]
          .id as string;
      const opcao = async (g: string, nome: string) =>
        (await q(`insert into complemento_opcao (tenant_id, grupo_id, nome) values ($1,$2,$3) returning id::text as id`, [l.t, g, nome]))[0].id as string;
      const gOriginal = await grupo(original);
      const gCopia = await grupo(copia);
      const nutellaCopia = await opcao(gCopia, 'Nutella');
      const itensAntes = [{ produtoId: copia, quantidade: 1, complementos: [nutellaCopia] }];
      const [{ id: rec }] = await q(
        `insert into encomenda_recorrencia (tenant_id, unidade_id, itens, dias, hora, status) values ($1,$2,$3::jsonb,'[1,3]'::jsonb,'08:00','pausada') returning id::text as id`,
        [l.t, l.u, JSON.stringify(itensAntes)],
      );
      const itensDe = async () => (await q(`select itens from encomenda_recorrencia where id = $1`, [rec]))[0].itens;
      const par = await parDe(l, copia);
      const falta = 'escolheu "Nutella" em "Recheio", que o original não tem';
      expect(par.usos).toEqual([{ tipo: 'encomenda_recorrente', id: rec, nome: 'seg, qua às 08:00', falta }]);
      expect(par.efeito.recorrenciasTrocadas).toBeUndefined();
      const e: any = await erro(produtos.juntarCopia(l.t, copia, pedidoDe(par), ator));
      expect(e).toMatchObject({ status: 409, code: 'COPIA_EM_USO' });
      expect(e.message).toContain(`a encomenda recorrente de um cliente (seg, qua às 08:00), que ${falta} — ajuste o original em Cadastros › Cardápio e junte de novo`);
      expect(await itensDe()).toEqual(itensAntes);
      expect(await estado(copia)).toMatchObject({ ativo: true });

      // A saída: a loja cadastra a escolha no original (o nome casa sem caixa nem espaço a mais) e junta.
      const nutellaOriginal = await opcao(gOriginal, '  nutella ');
      const depois = await parDe(l, copia);
      expect(depois.usos).toEqual([]);
      expect(depois.efeito.recorrenciasTrocadas).toEqual([{ id: rec, nome: 'seg, qua às 08:00' }]);

      // Outra recorrência com a cópia entrou depois do diálogo: o "Juntar" faria outra coisa — 409 com o efeito de agora (V141).
      const [{ id: outra }] = await q(
        `insert into encomenda_recorrencia (tenant_id, unidade_id, itens, dias, hora, status) values ($1,$2,$3::jsonb,'[5]'::jsonb,'12:00','ativa') returning id::text as id`,
        [l.t, l.u, JSON.stringify([{ produtoId: copia, quantidade: 2 }])],
      );
      const mudou: any = await erro(produtos.juntarCopia(l.t, copia, pedidoDe(depois), ator));
      expect(mudou).toMatchObject({ status: 409, code: 'JUNTAR_MUDOU' });
      expect(mudou.details.efeito.recorrenciasTrocadas.map((x: any) => x.id).sort()).toEqual([outra, rec].sort());
      expect(await itensDe()).toEqual(itensAntes);
      // (r4-3) O pedido sem as recorrências que o diálogo mostrou: 400 com o motivo, antes de qualquer gravação (não há "tela de
      // antes": o servidor nunca troca a recorrência que ninguém viu).
      const atual = pedidoDe(await parDe(l, copia));
      const { recorrenciasTrocadas: _, ...semRecs } = atual.esperado;
      const sem: any = await erro(produtos.juntarCopia(l.t, copia, { originalId: original, esperado: semRecs }, ator));
      expect(sem).toMatchObject({ status: 400, code: 'JUNTAR_INVALIDO' });
      expect(sem.message).toContain('"esperado.recorrenciasTrocadas"');
      expect(await itensDe()).toEqual(itensAntes);
      expect(await estado(copia)).toMatchObject({ ativo: true });
      // O diálogo de agora (com as duas): junta e troca as duas.
      const r = await produtos.juntarCopia(l.t, copia, atual, ator);
      expect(r.recorrenciasTrocadas.sort()).toEqual([outra, rec].sort());
      expect(await itensDe()).toEqual([{ produtoId: original, quantidade: 1, complementos: [nutellaOriginal] }]);
      // O mesmo pedido de novo (a resposta se perdeu): repetido, nada refeito.
      await expect(produtos.juntarCopia(l.t, copia, atual, ator)).resolves.toMatchObject({ repetido: true });
    });

    // A etapa com a regra do complemento de origem (`complemento.regra` — o cardápio a lê assim, `etapasDosProdutos`).
    const etapaComRegra = async (l: Loja, produto: string, nome: string, regra: string, min: number, max: number, obrigatorio = false) => {
      const [{ id: comp }] = await q(`insert into complemento (tenant_id, nome, regra) values ($1,$2,$3) returning id::text as id`, [l.t, nome, regra]);
      return (
        await q(
          `insert into complemento_grupo (tenant_id, produto_id, nome, tipo, min, max, obrigatorio, origem_complemento_id)
           values ($1,$2,$3,'adicional',$4,$5,$6,$7) returning id::text as id`,
          [l.t, produto, nome, min, max, obrigatorio, comp],
        )
      )[0].id as string;
    };
    const opcaoNa = async (l: Loja, grupo: string, nome: string) =>
      (await q(`insert into complemento_opcao (tenant_id, grupo_id, nome, preco_delta) values ($1,$2,$3,2) returning id::text as id`, [l.t, grupo, nome]))[0]
        .id as string;
    const recorrenciaDe = async (l: Loja, itens: unknown[]) => {
      const [{ id: cli }] = await q(`insert into cliente (tenant_id, nome, telefone) values ($1,'Cliente da recorrência',$2) returning id::text as id`, [
        l.t,
        `55219${Math.floor(10000000 + Math.random() * 89999999)}`,
      ]);
      return (
        await q(
          `insert into encomenda_recorrencia (tenant_id, unidade_id, cliente_id, tipo, forma_pagamento, itens, dias, hora, antecedencia_dias, status)
           values ($1,$2,$3,'retirada','entrega',$4::jsonb,'[0,1,2,3,4,5,6]'::jsonb,'08:00',2,'ativa') returning id::text as id`,
          [l.t, l.u, cli, JSON.stringify(itens)],
        )
      )[0].id as string;
    };
    const itensDaRecorrencia = async (id: string) => (await q(`select itens from encomenda_recorrencia where id = $1`, [id]))[0].itens;

    it('(r4-1a) "2x Chocolate" na etapa com repetição de mínimo 2: a rotina aceita, o "Juntar" troca, e a rotina das 05:40 gera o pedido com o original', async () => {
      const l = await loja();
      const original = await l.produtoNovo('Brownie', l.sobremesas, 'BR1', 15);
      const copia = await l.produtoNovo('Brownie (cópia)', l.promocoes, null, 15);
      const chocOriginal = await opcaoNa(l, await etapaComRegra(l, original, 'Cobertura', 'varias_com_repeticao', 2, 3), 'Chocolate');
      const chocCopia = await opcaoNa(l, await etapaComRegra(l, copia, 'Cobertura', 'varias_com_repeticao', 2, 3), 'Chocolate');
      const rec = await recorrenciaDe(l, [{ produtoId: copia, quantidade: 1, complementos: [chocCopia, chocCopia] }]);
      const par = await parDe(l, copia);
      expect(par.usos).toEqual([]);
      expect(par.efeito.recorrenciasTrocadas).toEqual([{ id: rec, nome: 'dom, seg, ter, qua, qui, sex, sáb às 08:00' }]);
      await expect(produtos.juntarCopia(l.t, copia, pedidoDe(par), ator)).resolves.toMatchObject({ recorrenciasTrocadas: [rec] });
      expect(await itensDaRecorrencia(rec)).toEqual([{ produtoId: original, quantidade: 1, complementos: [chocOriginal, chocOriginal] }]);
      const erros: string[] = [];
      jest.spyOn((cardapio as any).logger, 'error').mockImplementation((m: unknown) => {
        erros.push(String(m));
      });
      await cardapio.gerarEncomendasRecorrentes(l.t);
      expect(erros).toEqual([]);
      const pedidos = await q(`select itens from pedido_externo where tenant_id = $1 and recorrencia_id = $2`, [l.t, rec]);
      expect(pedidos).toHaveLength(1);
      expect(JSON.stringify(pedidos[0].itens)).toContain(original);
    });

    it('(r4-1b) a regra do original é outra (máximo 1): a rotina recusaria todo dia, calada — o "Juntar" segura com a frase, nada muda', async () => {
      const l = await loja();
      const original = await l.produtoNovo('Brownie', l.sobremesas, 'BR1', 15);
      const copia = await l.produtoNovo('Brownie (cópia)', l.promocoes, null, 15);
      const chocOriginal = await opcaoNa(l, await etapaComRegra(l, original, 'Cobertura', 'varias_com_repeticao', 0, 1), 'Chocolate');
      const chocCopia = await opcaoNa(l, await etapaComRegra(l, copia, 'Cobertura', 'varias_com_repeticao', 0, 3), 'Chocolate');
      const itens = [{ produtoId: copia, quantidade: 1, complementos: [chocCopia, chocCopia] }];
      const rec = await recorrenciaDe(l, itens);
      // A conta da rotina (`resolverOpcoes`, a do cardápio): na cópia passa; no original, não.
      await expect((cardapio as any).resolverOpcoes(l.t, copia, [chocCopia, chocCopia])).resolves.toMatchObject({ labels: ['2x Chocolate'] });
      await expect((cardapio as any).resolverOpcoes(l.t, original, [chocOriginal, chocOriginal])).rejects.toThrow('Escolha no máximo 1 em "Cobertura".');
      const par = await parDe(l, copia);
      const falta = 'passa do máximo de 1 em "Cobertura" do original';
      expect(par.usos).toEqual([{ tipo: 'encomenda_recorrente', id: rec, nome: 'dom, seg, ter, qua, qui, sex, sáb às 08:00', falta }]);
      const e: any = await erro(produtos.juntarCopia(l.t, copia, pedidoDe(par), ator));
      expect(e).toMatchObject({ status: 409, code: 'COPIA_EM_USO' });
      expect(e.message).toContain(falta);
      expect(await itensDaRecorrencia(rec)).toEqual(itens);
      expect(await estado(copia)).toMatchObject({ ativo: true });
    });

    it('(r4-2) a recorrência que nem nas etapas da cópia passa (a rotina já a recusa hoje) não é mexida nem segura — também com outro item em falta antes', async () => {
      const l = await loja();
      const original = await l.produtoNovo('Picanha', l.lanches, 'PI1', 60);
      const copia = await l.produtoNovo('Picanha (cópia)', l.promocoes, null, 60);
      // O "Ponto da carne" obrigatório nos dois; o "Cheddar" só na cópia.
      await opcaoNa(l, await etapaComRegra(l, original, 'Ponto da carne', 'uma', 0, 1, true), 'Ao ponto');
      const aoPontoCopia = await opcaoNa(l, await etapaComRegra(l, copia, 'Ponto da carne', 'uma', 0, 1, true), 'Ao ponto');
      await etapaComRegra(l, original, 'Adicionais', 'varias_sem_repeticao', 0, 3);
      const cheddarCopia = await opcaoNa(l, await etapaComRegra(l, copia, 'Adicionais', 'varias_sem_repeticao', 0, 3), 'Cheddar');
      // A de antes do "Ponto da carne" (sem a escolha obrigatória): a rotina já a recusa.
      const semPonto = [{ produtoId: copia, quantidade: 1 }];
      const recSemPonto = await recorrenciaDe(l, semPonto);
      // Dois itens: o 1º leva o "Cheddar" que o original não tem; o 2º, sem o ponto, já é recusado — a recorrência inteira também.
      const doisItens = [{ produtoId: copia, quantidade: 1, complementos: [aoPontoCopia, cheddarCopia] }, { produtoId: copia, quantidade: 1 }];
      const recDoisItens = await recorrenciaDe(l, doisItens);
      // A rotina das 05:40 já recusa as duas HOJE, na cópia (a mesma conta — `resolverOpcoes`, a do cardápio): o item sem o ponto.
      // O 1º item da de dois passa na cópia (o "Cheddar" existe nela) — é o 2º que a recusa.
      await expect((cardapio as any).resolverOpcoes(l.t, copia, [])).rejects.toThrow('Escolha uma opção em "Ponto da carne".');
      await expect((cardapio as any).resolverOpcoes(l.t, copia, [aoPontoCopia, cheddarCopia])).resolves.toMatchObject({
        labels: expect.arrayContaining(['Ao ponto', 'Cheddar']),
      });
      const par = await parDe(l, copia);
      expect(par.usos).toEqual([]);
      expect(par.efeito.recorrenciasTrocadas).toBeUndefined();
      await expect(produtos.juntarCopia(l.t, copia, pedidoDe(par), ator)).resolves.toMatchObject({ repetido: false, recorrenciasTrocadas: [] });
      expect(await itensDaRecorrencia(recSemPonto)).toEqual(semPonto);
      expect(await itensDaRecorrencia(recDoisItens)).toEqual(doisItens);
      expect(await estado(copia)).toMatchObject({ ativo: false });
    });

    it('a cópia que é parte de um combo: 409 com onde ela é usada, nada muda', async () => {
      const l = await loja();
      const original = await l.produtoNovo('Batata', l.lanches, 'BT');
      const copia = await l.produtoNovo('Batata (cópia)', l.promocoes, null);
      const combo = await l.produtoNovo('Combo Família', l.promocoes, 'CF', 50);
      await q(`insert into produto_combo_item (tenant_id, combo_produto_id, componente_produto_id, quantidade) values ($1,$2,$3,1)`, [l.t, combo, copia]);
      const e = await erro(produtos.juntarCopia(l.t, copia, pedidoDe(await parDe(l, copia)), ator));
      expect(e).toMatchObject({ status: 409, code: 'COPIA_EM_USO', usos: [{ tipo: 'combo', id: combo, nome: 'Combo Família' }] });
      expect(await extrasGravadas(original)).toEqual([]);
      expect(await estado(copia)).toMatchObject({ ativo: true, disponivel_balcao: true, disponivel_cardapio: true });
    });

    it('(revisão 4) a cópia usada numa opção, num complemento, no "Peça também" ou num plano de fidelidade: 409 com a lista (V171)', async () => {
      const l = await loja();
      const original = await l.produtoNovo('Batata', l.lanches, 'BT');
      const copia = await l.produtoNovo('Batata (cópia)', l.promocoes, null);
      const lanche = await l.produtoNovo('X-Tudo', l.lanches, 'XT', 30);
      const [{ id: opcao }] = await q(`insert into opcao (tenant_id, nome, produto_ref_id) values ($1,'Acompanhamento batata',$2) returning id::text as id`, [l.t, copia]);
      const [{ id: grupo }] = await q(`insert into complemento_grupo (tenant_id, produto_id, nome, tipo) values ($1,$2,'Acompanhamentos','adicional') returning id`, [
        l.t,
        lanche,
      ]);
      const [{ id: comp }] = await q(`insert into complemento_opcao (tenant_id, grupo_id, nome, produto_ref_id) values ($1,$2,'Batata',$3) returning id::text as id`, [
        l.t,
        grupo,
        copia,
      ]);
      await q(`insert into produto_sugestao (tenant_id, produto_id, sugerido_id) values ($1,$2,$3)`, [l.t, lanche, copia]);
      const [{ id: plano }] = await q(
        `insert into fidelidade_plano (tenant_id, nome, recompensa_produtos) values ($1,'Clube da batata',$2::jsonb) returning id::text as id`,
        [l.t, JSON.stringify([copia])],
      );
      const par = await parDe(l, copia);
      expect(par.usos.map((u: any) => u.tipo).sort()).toEqual(['fidelidade', 'opcao_do_catalogo', 'opcao_do_produto', 'sugestao']);
      const e: any = await erro(produtos.juntarCopia(l.t, copia, pedidoDe(par), ator));
      expect(e).toMatchObject({ status: 409, code: 'COPIA_EM_USO' });
      expect(e.details.usos).toEqual(
        expect.arrayContaining([
          { tipo: 'opcao_do_catalogo', id: opcao, nome: 'Acompanhamento batata' },
          { tipo: 'opcao_do_produto', id: comp, nome: 'Batata', de: 'X-Tudo' },
          { tipo: 'sugestao', id: lanche, nome: 'X-Tudo' },
          { tipo: 'fidelidade', id: plano, nome: 'Clube da batata' },
        ]),
      );
      expect(e.message).toContain('a opção "Batata" do produto "X-Tudo"');
      expect(await extrasGravadas(original)).toEqual([]);
      expect(await estado(copia)).toMatchObject({ ativo: true });
      // Tirada de todos os lugares, o "Juntar" passa.
      await q(`update opcao set produto_ref_id = $2 where id = $1`, [opcao, original]);
      await q(`update complemento_opcao set produto_ref_id = $2 where id = $1`, [comp, original]);
      await q(`delete from produto_sugestao where sugerido_id = $1`, [copia]);
      await q(`update fidelidade_plano set status = 'encerrado' where id = $1`, [plano]);
      await expect(produtos.juntarCopia(l.t, copia, pedidoDe(await parDe(l, copia)), ator)).resolves.toMatchObject({ repetido: false });
    });

    it('(r2-3) o "Reativar" é a ação própria e auditada (de → para); o "Onde vende" continua como o "Juntar" deixou; o PATCH não mexe no ativo', async () => {
      const l = await loja();
      await l.produtoNovo('X-Burger', l.lanches, 'XB');
      const copia = await l.produtoNovo('X-Burger (cópia)', l.promocoes, null);
      await produtos.juntarCopia(l.t, copia, pedidoDe(await parDe(l, copia)), ator);
      // O PATCH genérico com `ativo` (a porta já o descarta; o serviço também não o aplica): a cópia continua inativa.
      await produtos.atualizar(l.t, copia, { nome: 'X-Burger promocional', ativo: true } as any);
      expect(await estado(copia)).toMatchObject({ ativo: false });
      auditados.length = 0;
      const r: any = await (produtos as any).reativarProduto(l.t, copia, ator);
      expect(r).toEqual({ id: copia, ativo: true, repetido: false });
      expect(await estado(copia)).toEqual({ deleted_at: null, ativo: true, disponivel_balcao: false, disponivel_cardapio: false });
      expect(auditados).toEqual([
        expect.objectContaining({
          acao: 'reativou_produto',
          entidadeTipo: 'produto',
          entidadeId: copia,
          atorPerfil: 'gerente',
          detalhe: { nome: 'X-Burger promocional', codigo: null, de: { ativo: false }, para: { ativo: true } },
        }),
      ]);
      // De novo (a resposta do 1º se perdeu): nada a gravar, sem auditoria nova (V149).
      await expect((produtos as any).reativarProduto(l.t, copia, ator)).resolves.toEqual({ id: copia, ativo: true, repetido: true });
      expect(auditados).toHaveLength(1);
      // O PATCH com `ativo: false` também não inativa calado: inativar é só pelo "Juntar", que confere os usos.
      await produtos.atualizar(l.t, copia, { ativo: false } as any);
      expect(await estado(copia)).toMatchObject({ ativo: true });
      // O produto de outra empresa: 404.
      const outra = await loja();
      expect(await erro((produtos as any).reativarProduto(outra.t, copia, ator))).toMatchObject({ status: 404 });
    });

    it('o original de outra empresa ou errado: recusado', async () => {
      const l = await loja();
      const outra = await loja();
      const copia = await l.produtoNovo('Pudim (cópia)', l.promocoes, null);
      await l.produtoNovo('Pudim', l.sobremesas, 'PD');
      const deFora = await outra.produtoNovo('Pudim', outra.sobremesas, 'PD');
      const esperado = { categoriasAcrescentadas: [l.promocoes], canaisLigadosNoOriginal: [], recorrenciasTrocadas: [] };
      expect(await erro(produtos.juntarCopia(l.t, copia, { originalId: deFora, esperado }, ator))).toMatchObject({ status: 409, code: 'COPIA_MUDOU' });
      expect(await erro(produtos.juntarCopia(l.t, copia, { originalId: 'nao-e-id', esperado }, ator))).toMatchObject({
        status: 400,
        code: 'ORIGINAL_INVALIDO',
      });
    });
  });

  describe('(revisão 16) o PDF do "Enviar cardápio" (a reserva da imagem) mostra o produto em cada categoria (C-2)', () => {
    it('a principal e o "Também aparece em"; o que só aparece por uma extra aberta não vai para "Outros"', async () => {
      const l = await loja();
      const milk = await l.produtoNovo('Milk-shake', l.bebidas, 'MS1');
      await produtos.atualizar(l.t, milk, { categoriasExtras: [l.sobremesas] } as any);
      // A principal desligada e a extra aberta: aparece pela extra.
      const pudim = await l.produtoNovo('Pudim', l.promocoes, 'PD1');
      await produtos.atualizar(l.t, pudim, { categoriasExtras: [l.sobremesas] } as any);
      await q(`update categoria_produto set ativo = false where id = $1`, [l.promocoes]);
      await l.produtoNovo('Avulso', null, 'AV1');
      const apagado = await l.produtoNovo('Apagado', l.bebidas, 'AP1');
      await q(`update produto set deleted_at = now() where id = $1`, [apagado]);
      const pdf = await secoesDoPdf(db, l.t);
      expect(pdf.map((s) => [s.nome, s.itens.map((i: any) => i.nome)])).toEqual([
        ['Bebidas', ['Milk-shake']],
        ['Sobremesas', ['Milk-shake', 'Pudim']],
        ['Outros', ['Avulso']],
      ]);
    });
  });

  describe('o sync com o servidor da loja (V21)', () => {
    async function servidor(l: Loja) {
      const id = randomUUID();
      servidores.push(id);
      await q(`insert into equipamento (id, tenant_id, tipo, nome, token) values ($1,$2,'servidor_local','Servidor',$3)`, [id, l.t, `tok-${id}`]);
      return { tenantId: l.t, unidadeId: null, equipamentoId: id, token: `tok-${id}` } as any;
    }

    it('a linha feita na loja sobe pela mesma chave: a mais nova vence, a velha é ignorada, sem 23505', async () => {
      const l = await loja();
      const ctx = await servidor(l);
      const p = await l.produtoNovo('Milk-shake', l.bebidas, 'MS1');
      // A nuvem já tem a ligação (feita aqui), e a loja fez a mesma ligação, offline — o mesmo id pela chave.
      await produtos.atualizar(l.t, p, { categoriasExtras: [l.sobremesas] } as any);
      const id = idCategoriaExtra(p, l.sobremesas);
      const futuro = new Date(Date.now() + 60_000).toISOString();
      const r1: any = await sync.push(ctx, [
        { tabela: 'produto_categoria_extra', linhas: [{ id, tenant_id: l.t, produto_id: p, categoria_id: l.sobremesas, ordem: 3, updated_at: futuro, deleted_at: futuro }] },
      ] as any);
      expect(r1.resultado.produto_categoria_extra).toMatchObject({ aplicadas: 1 });
      expect(await extrasGravadas(p)).toEqual([{ id, categoriaId: l.sobremesas, ordem: 3, excluida: true }]);
      const velho = new Date(Date.now() - 3600_000).toISOString();
      const r2: any = await sync.push(ctx, [
        { tabela: 'produto_categoria_extra', linhas: [{ id, tenant_id: l.t, produto_id: p, categoria_id: l.sobremesas, ordem: 0, updated_at: velho, deleted_at: null }] },
      ] as any);
      expect(r2.resultado.produto_categoria_extra).toMatchObject({ aplicadas: 0 });
      expect((await extrasGravadas(p))[0]).toMatchObject({ ordem: 3, excluida: true });
    });

    it('a ligação feita na nuvem desce à loja, inclusive a tirada (com o `deleted_at`)', async () => {
      const l = await loja();
      const p = await l.produtoNovo('Milk-shake', l.bebidas, 'MS1');
      await produtos.atualizar(l.t, p, { categoriasExtras: [l.sobremesas, l.lanches] } as any);
      await produtos.atualizar(l.t, p, { categoriasExtras: [l.sobremesas] } as any);
      const r: any = await sync.pull(l.t, '1970-01-01T00:00:00Z', {}, l.u, null);
      const desceu = (r.tabelas.produto_categoria_extra ?? []).filter((x: any) => x.produto_id === p);
      expect(desceu.map((x: any) => [x.id, x.categoria_id, x.deleted_at != null]).sort()).toEqual(
        [
          [idCategoriaExtra(p, l.lanches), l.lanches, true],
          [idCategoriaExtra(p, l.sobremesas), l.sobremesas, false],
        ].sort(),
      );
    });
  });
});
