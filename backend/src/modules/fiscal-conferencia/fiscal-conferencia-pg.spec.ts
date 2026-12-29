import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { BadRequestException, Logger } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as forge from 'node-forge';
import { Pool, type PoolClient } from 'pg';
import type { AuthUser } from '../../auth/auth-user';
import { codigosDoCadastro, type Codigos } from '../../common/codigos-fiscais';
import { comTravaDaEmpresa, migrationJaCriada, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { dataNoFuso, somarDias } from '../../common/data';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import * as schema from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerXlsx } from '../cliente/ler-xlsx';
import { salvarCertificado } from '../fiscal/credencial';
import { FiscalService } from '../fiscal/fiscal.service';
import { gravarDescricoesDoNcm, gravarTabelaIbpt } from '../fiscal/ibpt/ibpt-tabela';
import { competenciaNaUf } from '../fiscal/ibscbs-simples';
import { chamarSefaz, SefazInalcancavel } from '../fiscal/sefaz/soap';
import { ProdutoService } from '../produto/produto.service';
import { RelatoriosService } from '../relatorios/relatorios.service';
import { DE_FABRICA, FiscalConferenciaAjustesService, lerAjustes } from './fiscal-conferencia-ajustes.service';
import { FiscalConferenciaContadorService } from './fiscal-conferencia-contador.service';
import { FiscalConferenciaCorrecaoService } from './fiscal-conferencia-correcao.service';
import { FiscalConferenciaDentroForaService } from './fiscal-conferencia-dentro-fora.service';
import { FiscalConferenciaNotaTesteService } from './fiscal-conferencia-nota-teste.service';
import { FiscalConferenciaPinService } from './fiscal-conferencia-pin.service';
import { periodoDaVenda } from './fiscal-conferencia.bebida';
import { CHEIA, DE_RESTAURANTE, impostoPorFora, naMediaDoMes, periodoDaConta } from './fiscal-conferencia.dentro-fora';
import { EM_CURSO } from './fiscal-conferencia.nota-teste';
import { doRoteiro } from './fiscal-conferencia.respostas.teste-spec';
import { FiscalConferenciaService } from './fiscal-conferencia.service';
import { filtrarLista, linhaDaLista } from './fiscal-conferencia.telas';
import { CADASTRO_DO_CONTADOR, CONFIGURACAO } from './fiscal-conferencia.textos';
import { CASOS, CONTADOR, daLojaDoPrototipo, POR_QUE_FICA, vendasDoPrototipo, type Caso } from './fiscal-conferencia.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Nenhuma chamada sai daqui: na nota de teste, quem responde pela SEFAZ é o teste.
jest.mock('../fiscal/sefaz/soap', () => ({ ...jest.requireActual('../fiscal/sefaz/soap'), chamarSefaz: jest.fn() }));

// A CONFERÊNCIA FISCAL contra Postgres de verdade (mig 614, só nuvem). A loja do protótipo entra no banco pelos mesmos passos da tela —
// corrigir, mandar, marcar a resposta, deixar como está — e a lista sai igual à desenhada. Depois: uma empresa não alcança a outra, o
// gerente não recebe valor nem age, o `enviar N`, o PIN, as corridas forçadas (V72), a resposta do contador, a planilha, a bebida igual
// ao relatório de produtos (V74) e a emissão: o que a lista diz que trava é o que a nota recusa. No fim, a nota de teste (a série só dela,
// uma por vez, sem tocar na emissão de verdade) e a conta por dentro × por fora, com a venda do relatório. Tudo inventado.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('fiscal-conferencia-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

const MIG = (arq: string) => join(__dirname, '../../../../database/migrations', arq);
const PIN = '730951';
const ERRADO = '111222';
const CNPJ = '12345678000195';
const hoje = () => dataNoFuso(new Date());
const ontemAoMeioDia = () => `${somarDias(hoje(), -1)}T12:00:00-03:00`;

const recusa = (p: Promise<unknown>, code: string, details?: unknown) =>
  expect(p).rejects.toMatchObject({ response: { code, ...(details === undefined ? {} : { details }) } });
const codigoDaRecusa = (r: PromiseSettledResult<unknown>) => (r.status === 'rejected' ? r.reason?.response?.code ?? String(r.reason) : 'fez');

/** Os dois que o protótipo mostra já corrigidos nascem com o código de antes. */
const ANTES: Record<string, Partial<Codigos>> = { chope: { cfop: '5102' }, pudim: { cClassTrib: '000001' } };
const noBanco = (c: Caso) => {
  const { ncm, cfop, csosn, cClassTrib } = { ...c, ...ANTES[c.chave] };
  return { ncm: ncm || null, cfop, csosn, ibscbs_cclass_trib: cClassTrib || null };
};
const comDecisao = (d: Caso['decisao']) => CASOS.filter((c) => c.decisao === d).map((c) => c.chave);
/** O pedido do gerente mora no Mister, e este banco não tem as tabelas dele: quem o prova é a `mister-fiscal-pg.teste-spec.ts`. */
const SEM_O_MISTER = { presidenteRecebe: async () => false } as any;

descrever('a conferência fiscal dos produtos (Postgres)', () => {
  /** A loja do protótipo: Rio de Janeiro, duas lojas com a mesma configuração. */
  const T = randomUUID();
  /** A vizinha: uma loja do Simples em Sergipe e uma fora dele em Alagoas, 55 doces sem NCM. */
  const V = randomUUID();
  const loja: Record<string, string> = {};
  /** Os produtos da T pela chave do caso, e mais três; os da V pelo nome. */
  const id: Record<string, string> = {};
  const daVizinha: Record<string, string> = {};
  let paulo: AuthUser;
  let pedro: AuthUser;
  let pablo: AuthUser;
  let pia: AuthUser;
  let gerson: AuthUser;
  let tadeu: AuthUser;
  let gabi: AuthUser;

  let pool: Pool;
  let db: any;
  let relatorios: RelatoriosService;
  let conferencia: FiscalConferenciaService;
  let contador: FiscalConferenciaContadorService;
  let correcao: FiscalConferenciaCorrecaoService;
  let ajustes: FiscalConferenciaAjustesService;
  /** O que cada correção mandou descer às lojas. */
  const flash: string[][] = [];
  const envDeAntes = Object.fromEntries(['EDGE_MODE', 'FISCAL_CONFERENCIA', 'FISCAL_SIMULADO', 'SEGREDOS_CHAVE'].map((k) => [k, process.env[k]]));

  const q = async (texto: string, valores: unknown[] = []) => (await pool.query(texto, valores)).rows as any[];

  // ─── A semente ─────────────────────────────────────────────────────────────────────────────────────────────────────────

  const aplicar = (arq: string, forcar = false) =>
    repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        if (forcar || !(await migrationJaCriada(c, arq))) await c.query(comTravaDaEmpresa(readFileSync(MIG(arq), 'utf8')));
        await c.query('commit');
      } catch (e) {
        await c.query('rollback').catch(() => undefined);
        throw e;
      } finally {
        c.release();
      }
    });

  const inserir = async (tabela: string, linha: Record<string, unknown>): Promise<string> => {
    const colunas = Object.keys(linha);
    const [nova] = await q(
      `insert into ${tabela} (${colunas.join(', ')}) values (${colunas.map((_, i) => `$${i + 1}`).join(', ')}) returning id::text as id`,
      Object.values(linha),
    );
    return nova.id;
  };

  const pessoa = async (tenantId: string, nome: string, categoria: string, unidade: string | null, comPin = true): Promise<AuthUser> => {
    const funcao = await inserir('funcao', { tenant_id: tenantId, nome: `${categoria} · ${nome}`, categoria });
    const colaboradorId = await inserir('colaborador', {
      tenant_id: tenantId, nome, unidade_id: unidade, vinculo: 'clt', status: 'ativo', funcao_id: funcao,
    });
    if (comPin)
      await q(`insert into mister_aprovacao (tenant_id, colaborador_id, pin_hash, frase) values ($1, $2, $3, 'v1:teste')`, [
        tenantId, colaboradorId, await bcrypt.hash(PIN, 4),
      ]);
    return { tenantId, colaboradorId, categoria, nome };
  };

  /** O nome, os códigos e os canais de cada produto como nasceram: cada teste recomeça daqui. */
  const originais: Record<string, unknown>[] = [];
  const produto = async (tenantId: string, p: Record<string, unknown> & { nome: string }): Promise<string> => {
    const volta = { ncm: null, cfop: '5101', csosn: '102', ibscbs_cclass_trib: null, disponivel_cardapio: true, disponivel_balcao: true };
    const linha: Record<string, unknown> = { tenant_id: tenantId, preco_venda: 10, ...volta, ...p };
    const novo = await inserir('produto', linha);
    originais.push({ id: novo, ...Object.fromEntries(['nome', ...Object.keys(volta)].map((campo) => [campo, linha[campo]])) });
    return novo;
  };

  /** Uma comanda fechada, com um item de cada produto. */
  const vender = async (tenantId: string, unidade: string, itens: [produtoId: string, nome: string, reais: number][], em: string) => {
    const comanda = await inserir('comanda', {
      tenant_id: tenantId, unidade_id: unidade, status: 'fechada', forma: 'dinheiro', total: itens.reduce((s, [, , v]) => s + v, 0),
      aberta_em: em, fechada_em: em,
    });
    for (const [produtoId, descricao, reais] of itens)
      await inserir('comanda_item', { tenant_id: tenantId, comanda_id: comanda, produto_id: produtoId, descricao, quantidade: 1, preco_unitario: reais });
    return comanda;
  };

  const CONFIG = {
    ativo: true, ambiente: '2', serie: 50, serie_nuvem: 51, cnpj: CNPJ, razao_social: 'Lanchonete de Teste LTDA', ie: '76543216',
    endereco: 'Rua A', bairro: 'Centro', numero: '100',
    url_qrcode_homolog: 'https://consultadfe.fazenda.rj.gov.br/consultaNFCe/QRCode', url_chave_homolog: 'www.fazenda.rj.gov.br/nfce/consulta',
    url_qrcode_prod: 'https://consultadfe.fazenda.rj.gov.br/consultaNFCe/QRCode', url_chave_prod: 'www.fazenda.rj.gov.br/nfce/consulta',
  };
  const RIO = { uf: 'RJ', codigo_uf: 33, codigo_municipio: 3304557, municipio: 'Rio de Janeiro', cep: '21221240' };
  const ARACAJU = { uf: 'SE', codigo_uf: 28, codigo_municipio: 2800308, municipio: 'Aracaju', cep: '49010000' };
  const MACEIO = { uf: 'AL', codigo_uf: 27, codigo_municipio: 2704302, municipio: 'Maceió', cep: '57020000' };
  /** A alíquota do Simples deste mês, informada do PGDAS-D. */
  const aliquota = (uf: string, efetiva: string) => ({
    competencia: competenciaNaUf(new Date(), uf), origem: 'pgdas', rbt12: '1440000.00', faixa: 4, efetiva, pIBSSN: '0.0155', pCBSSN: '1.4008', motivo: null,
  });

  const semearALojaDoPrototipo = async () => {
    loja.centro = await inserir('unidade', { tenant_id: T, nome: 'Centro' });
    loja.barra = await inserir('unidade', { tenant_id: T, nome: 'Barra' });
    paulo = await pessoa(T, 'Paulo', 'presidente', null);
    pedro = await pessoa(T, 'Pedro', 'presidente', null);
    pablo = await pessoa(T, 'Pablo', 'presidente', null);
    pia = await pessoa(T, 'Pia', 'presidente', null, false);
    gerson = await pessoa(T, 'Gérson', 'gerente', loja.centro);
    await inserir('contador', { tenant_id: T, nome: CONTADOR, whatsapp: '(21) 99999-0001' });
    await inserir('fiscal_config', { tenant_id: T, unidade_id: null, crt: 1, ...CONFIG, ...RIO, ibscbs_aliquota: aliquota('RJ', '9.1375') });

    const categoria: Record<string, string> = {};
    for (const nome of new Set(CASOS.map((c) => c.categoria))) categoria[nome] = await inserir('categoria_produto', { tenant_id: T, nome });
    const casa = { ficha_id: await inserir('ficha_tecnica', { tenant_id: T, nome: 'Ficha de teste' }) };
    const revenda = { item_id: await inserir('item_estoque', { tenant_id: T, nome: 'Item de teste', unidade_medida: 'un' }) };
    for (const c of CASOS)
      id[c.chave] = await produto(T, {
        nome: c.nome, codigo: c.chave.toUpperCase(), categoria_id: categoria[c.categoria], ...(c.origem === 'casa' ? casa : revenda), ...noBanco(c),
      });
    id.certo = await produto(T, { nome: 'Pão de queijo da casa', codigo: 'CERTO', ncm: '2106.90.90', ...casa });
    // Ativo e em nenhum canal; inativo; excluído. Só o primeiro é contado, à parte.
    id.foraDeVenda = await produto(T, { nome: 'Lanche de teste', codigo: 'FORA', ...casa, disponivel_cardapio: false, disponivel_balcao: false });
    await produto(T, { nome: 'Lanche antigo', codigo: 'INATIVO', ...casa, ativo: false });
    await produto(T, { nome: 'Lanche apagado', codigo: 'APAGADO', ...casa, deleted_at: new Date() });

    // A venda do mês é a do protótipo, em partes: o Centro, a Barra e um pedido do iFood com R$ 10 de desconto da loja.
    const em = ontemAoMeioDia();
    const nome = (k: string) => CASOS.find((c) => c.chave === k)!.nome;
    const noCentro: Record<string, number> = { lata: 500000, dois: 224400, xburger: 2142600 };
    await vender(T, loja.centro, CASOS.map((c): [string, string, number] => [id[c.chave], c.nome, (noCentro[c.chave] ?? c.vendeu) / 100]), em);
    await vender(T, loja.barra, [[id.lata, nome('lata'), 670]], em);
    const doCanal = { tenant_id: T, unidade_id: loja.centro, canal: 'ifood', tipo: 'entrega', criado_em: em };
    await inserir('pedido_externo', {
      ...doCanal, status: 'concluido', total: 90, valor_bruto: 100, desconto_loja: 10,
      comanda_id: await vender(T, loja.centro, [[id.dois, nome('dois'), 40], [id.xburger, nome('xburger'), 60]], em),
    });
    await inserir('pedido_externo', { ...doCanal, status: 'cancelado', total: 99, valor_bruto: 99, comanda_id: await vender(T, loja.centro, [[id.lata, nome('lata'), 99]], em) });
  };

  const NCM_DA_TABELA = { pequi: '99990001', fuba: '99990002', semDescricao: '99990003', foraDaTabela: '99990009' };
  const DESCRICOES = new Map([
    [NCM_DA_TABELA.pequi, 'Quitute ZÊNITE de pequi, em pó'],
    [NCM_DA_TABELA.fuba, 'Quitute zênite de fubá'],
    [NCM_DA_TABELA.foraDaTabela, 'Quitute zênite que saiu da tabela'],
  ]);
  // A tabela do NCM é de todas as empresas: a de Sergipe só esta spec usa, e os códigos 9999 não existem de verdade.
  const TABELA_DE_TESTE = { uf: 'SE', chave: 'CONF-PG', fonte: 'fiscal-conferencia-pg.spec' };
  const apagarATabelaDeTeste = async () => {
    await q('delete from ibpt_versao where uf = $1 and fonte = $2', [TABELA_DE_TESTE.uf, TABELA_DE_TESTE.fonte]);
    await q(`delete from fiscal_ncm where ncm like '9999%'`);
  };

  const semearAVizinha = async () => {
    loja.aracaju = await inserir('unidade', { tenant_id: V, nome: 'Aracaju' });
    loja.maceio = await inserir('unidade', { tenant_id: V, nome: 'Maceió' });
    tadeu = await pessoa(V, 'Tadeu', 'presidente', null);
    gabi = await pessoa(V, 'Gabi', 'gerente', loja.maceio);
    await inserir('fiscal_config', { tenant_id: V, unidade_id: loja.aracaju, crt: 1, ...CONFIG, ...ARACAJU, ibscbs_aliquota: aliquota('SE', '8.0000') });
    await inserir('fiscal_config', { tenant_id: V, unidade_id: loja.maceio, crt: 3, ...CONFIG, ...MACEIO });
    await inserir('fiscal_credencial', {
      tenant_id: V, unidade_id: null, cert_cnpj: CNPJ, cert_pfx_cifrado: 'v1:cifrado-do-certificado',
      cert_valido_de: new Date(Date.now() - 86_400_000), cert_valido_ate: new Date(Date.now() + 400 * 86_400_000),
      csc_prod_cifrado: 'v1:cifrado-do-csc', csc_homolog_cifrado: 'v1:cifrado-do-csc',
    });
    for (const [canal, unidade, ativo] of [['ifood', loja.aracaju, true], ['99food', null, true], ['keeta', loja.maceio, false]])
      await inserir('integracao', { tenant_id: V, unidade_id: unidade, canal, ativo });
    await q(`insert into fiscal_conferencia_loja (unidade_id, tenant_id, nota_teste_situacao, nota_teste_em) values ($1, $2, 'passou', $3)`, [
      loja.aracaju, V, ontemAoMeioDia(),
    ]);

    const doces = await inserir('categoria_produto', { tenant_id: V, nome: 'Doces' });
    const bebidas = await inserir('categoria_produto', { tenant_id: V, nome: 'Bebidas' });
    const casa = { ficha_id: await inserir('ficha_tecnica', { tenant_id: V, nome: 'Ficha da vizinha' }) };
    const revenda = { item_id: await inserir('item_estoque', { tenant_id: V, nome: 'Item da vizinha', unidade_medida: 'un' }) };
    for (let i = 1; i <= 55; i++) {
      const nome = `Doce ${String(i).padStart(2, '0')} da vizinha`;
      daVizinha[nome] = await produto(V, { nome, categoria_id: doces, ...casa });
    }
    daVizinha.cafe = await produto(V, { nome: 'Café da vizinha', categoria_id: bebidas, ncm: '2101.12.00', csosn: '101', ...casa });
    daVizinha.bolo = await produto(V, { nome: 'Bolo da vizinha', categoria_id: doces, ncm: NCM_DA_TABELA.fuba, ...casa });
    daVizinha.guarana = await produto(V, { nome: 'Guaraná da vizinha', categoria_id: bebidas, ncm: '2202.10.00', cfop: '5405', csosn: '500', ...revenda });
    await vender(V, loja.aracaju, [[daVizinha.guarana, 'Guaraná da vizinha', 1000]], ontemAoMeioDia());
    await vender(V, loja.maceio, [[daVizinha.guarana, 'Guaraná da vizinha', 500]], ontemAoMeioDia());

    await apagarATabelaDeTeste(); // a que uma rodada interrompida deixou
    await gravarTabelaIbpt(db, {
      ...TABELA_DE_TESTE, versao: 'T1', vigenciaInicio: somarDias(hoje(), -5), vigenciaFim: somarDias(hoje(), 20),
      linhas: [NCM_DA_TABELA.pequi, NCM_DA_TABELA.fuba, NCM_DA_TABELA.semDescricao].map((ncm) => ({
        ncm, ex: '', nacionalFederal: 1, importadosFederal: 1, estadual: 1, municipal: 0,
      })),
    }, 'teste');
    await gravarDescricoesDoNcm(db, DESCRICOES, { versao: 'T1', fonte: TABELA_DE_TESTE.fonte });
  };

  beforeAll(async () => {
    delete process.env.EDGE_MODE;
    process.env.FISCAL_CONFERENCIA = '1';
    pool = new Pool({ connectionString: URL_PG, application_name: 'fiscal-conferencia-pg', max: 12 });
    db = drizzle(pool, { schema });
    await aplicar('598_mister_pin_de_aprovacao.sql');
    // Duas vezes: a segunda passa por cima do que já existe.
    await aplicar('614_fiscal_conferencia.sql');
    await aplicar('614_fiscal_conferencia.sql', true);

    const auditoria = new AuditoriaService(db);
    const produtos = new ProdutoService(db, auditoria, { flashProdutos: (ids: string[]) => void flash.push(ids) } as any, {} as any);
    relatorios = new RelatoriosService(db, { custoEfetivoMapa: async () => ({}) } as any);
    conferencia = new FiscalConferenciaService(db, relatorios, SEM_O_MISTER);
    contador = new FiscalConferenciaContadorService(db, auditoria);
    correcao = new FiscalConferenciaCorrecaoService(db, auditoria, produtos, new FiscalConferenciaPinService(db, auditoria));
    ajustes = new FiscalConferenciaAjustesService(db, auditoria);

    await q(`insert into empresa (id, nome) values ($1, 'Lanchonete de Teste'), ($2, 'Vizinha de Teste')`, [T, V]);
    await semearALojaDoPrototipo();
    await semearAVizinha();
  });

  afterAll(async () => {
    for (const [k, v] of Object.entries(envDeAntes))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    if (!pool) return;
    await apagarATabelaDeTeste().catch(() => undefined);
    // A trilha da auditoria não se apaga: a empresa de teste fica, sem nada dentro.
    for (const tabela of [
      'fiscal_conferencia_evento', 'fiscal_conferencia_lote', 'fiscal_conferencia_pin', 'fiscal_conferencia_ajuste', 'fiscal_conferencia_loja',
      'nota_fiscal', 'fiscal_serie', 'fiscal_credencial', 'fiscal_config', 'lancamento_caixa', 'mister_dado_informado', 'integracao', 'pedido_externo', 'comanda_item', 'comanda', 'produto', 'item_estoque', 'ficha_tecnica',
      'categoria_produto', 'contador', 'mister_aprovacao', 'colaborador', 'funcao', 'unidade',
    ])
      await q(`delete from ${tabela} where tenant_id = any($1::uuid[])`, [[T, V]]).catch(() => undefined);
    await q('delete from empresa where id = any($1::uuid[])', [[T, V]]).catch(() => undefined);
    await pool.end();
  });

  // ─── Os passos da tela ─────────────────────────────────────────────────────────────────────────────────────────────────

  let marca = 0;
  /** O cadastro de volta ao começo, sem nenhuma decisão guardada. A trilha fica: `trilha()` lê só a do teste. */
  const recomecar = async () => {
    for (const tabela of ['fiscal_conferencia_evento', 'fiscal_conferencia_lote', 'fiscal_conferencia_pin', 'fiscal_conferencia_ajuste'])
      await q(`delete from ${tabela} where tenant_id = any($1::uuid[])`, [[T, V]]);
    await q(
      `update produto p set nome = v.nome, ncm = v.ncm, cfop = v.cfop, csosn = v.csosn, ibscbs_cclass_trib = v.ibscbs_cclass_trib,
                            disponivel_cardapio = v.disponivel_cardapio, disponivel_balcao = v.disponivel_balcao
         from jsonb_to_recordset($1::jsonb) as v(id uuid, nome text, ncm text, cfop text, csosn text, ibscbs_cclass_trib text,
                                                 disponivel_cardapio boolean, disponivel_balcao boolean)
        where p.id = v.id`,
      [JSON.stringify(originais)],
    );
    flash.length = 0;
    marca = Number((await q('select coalesce(max(seq), 0) as seq from audit_log where tenant_id = $1', [T]))[0].seq);
  };
  const trilha = () =>
    q(`select acao, actor_id, actor_perfil, entidade_tipo, entidade_id, detalhe from audit_log where tenant_id = $1 and tipo = 'fiscal' and seq > $2 order by seq`, [T, marca]);

  /** Os produtos como a tela os mostrou: o id e a versão que a pessoa viu. */
  const naTela = async (chaves: string[]) => {
    const { itens } = await conferencia.lista(paulo, null, {});
    return chaves.map((k) => {
      const i = itens.find((x) => x.id === id[k]);
      if (!i) throw new Error(`${k} não está na lista`);
      return { id: i.id, versao: i.versao };
    });
  };
  const naLista = async (chave: string) => (await conferencia.lista(paulo, null, {})).itens.find((i) => i.id === id[chave]);
  const aberto = (chave: string, u = paulo) => conferencia.produto(u, null, id[chave]);
  const codigosDe = async (chave: string): Promise<Codigos> =>
    codigosDoCadastro((await q('select ncm, cfop, csosn, ibscbs_cclass_trib as "cClassTrib" from produto where id = $1', [id[chave]]))[0]);

  const mandar = async (chaves: string[], chave = randomUUID()) => contador.mandar(paulo, { chave, por: 'whatsapp', itens: await naTela(chaves) });
  const responder = async (chaves: string[], r: Record<string, unknown> = { resposta: 'certo' }, dia = hoje()) =>
    contador.responder(paulo, { respondidoEm: dia, respostas: (await naTela(chaves)).map((v) => ({ ...v, ...r })) });

  type Correcao = { u?: AuthUser; pin?: string; tentativa?: string; de?: Codigos; para?: Partial<Codigos> };
  /** "Corrigir com o PIN": sem `de` e `para`, os que a tela já traz preenchidos. */
  const corrigir = async (chave: string, o: Correcao = {}) => {
    const u = o.u ?? paulo;
    const daTela = (await aberto(chave, u)).correcao;
    return correcao.corrigir(u, id[chave], {
      chave: o.tentativa ?? randomUUID(), de: o.de ?? daTela?.de ?? (await codigosDe(chave)), para: o.para ?? daTela?.para, pin: o.pin ?? PIN,
    });
  };

  /** Tudo o que alguém já fez na loja desenhada, na ordem em que a tela permite. */
  const montarALojaDoPrototipo = async () => {
    await corrigir('chope');
    await corrigir('pudim');
    await mandar([...comDecisao('contador_confirmou'), ...comDecisao('foi_ao_contador')]);
    await responder(comDecisao('contador_confirmou'));
    const [combo] = await naTela(['combo']);
    await contador.naoSeAplica(paulo, combo.id, { versao: combo.versao, motivo: POR_QUE_FICA });
  };

  /** Tudo o que uma recusa não pode mexer, numa empresa. */
  const guardadoEm = async (t: string) =>
    (await q(`select (select count(*)::int from fiscal_conferencia_lote where tenant_id = $1) as lotes,
                     (select count(*)::int from fiscal_conferencia_evento where tenant_id = $1) as eventos,
                     (select coalesce(sum(erros), 0)::int from fiscal_conferencia_pin where tenant_id = $1) as erros,
                     (select md5(string_agg(p::text, ',' order by p.id)) from produto p where p.tenant_id = $1) as produtos`, [t]))[0];
  const linhasDosProdutos = async (): Promise<Record<string, any>> =>
    Object.fromEntries((await q('select id::text as id, to_jsonb(p) as linha from produto p where tenant_id = $1', [T])).map((l) => [l.id, l.linha]));
  /** O que a emissão usa e a conferência não pode tocar: a configuração, a numeração e as notas. */
  const fiscalDeVerdade = async () =>
    (await q(`select (select md5(string_agg(c::text, ',' order by c.id)) from fiscal_config c where c.tenant_id = any($1::uuid[])) as config,
                     (select md5(string_agg(s::text, ',' order by s::text)) from fiscal_serie s where s.tenant_id = any($1::uuid[])) as serie,
                     (select count(*)::int from nota_fiscal n where n.tenant_id = any($1::uuid[])) as notas`, [[T, V]]))[0];

  // ─── A corrida forçada (V72) ───────────────────────────────────────────────────────────────────────────────────────────

  /** Espera `n` conexões presas atrás desta, direta ou indiretamente. */
  const presasAtras = async (pid: number, n: number) => {
    for (let i = 0; i < 600; i++) {
      const [{ presas }] = await q(
        `with recursive presas(pid) as (
           select a.pid from pg_stat_activity a where $1::int = any(pg_blocking_pids(a.pid))
           union
           select a.pid from pg_stat_activity a join presas p on p.pid = any(pg_blocking_pids(a.pid))
         ) select count(*)::int as presas from presas`, [pid]);
      if (presas >= n) return;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`esperei ${n} pedidos presos, e eles não vieram`);
  };

  /** Outra conexão segura a trava; os pedidos chegam um atrás do outro e ficam todos presos nela; só então ela solta. */
  const cruzar = async <R>(segurar: string, valores: unknown[], pedidos: (() => Promise<R>)[]): Promise<PromiseSettledResult<R>[]> => {
    const c: PoolClient = await pool.connect();
    try {
      const [{ pid }] = (await c.query('select pg_backend_pid() as pid')).rows;
      await c.query('begin');
      await c.query(segurar, valores);
      const feitos: Promise<PromiseSettledResult<R>[]>[] = [];
      for (const pedido of pedidos) {
        feitos.push(Promise.allSettled([pedido()]));
        await presasAtras(pid, feitos.length);
      }
      await c.query('commit');
      return (await Promise.all(feitos)).flat();
    } catch (e) {
      await c.query('rollback').catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  };
  const A_VEZ = 'select pg_advisory_xact_lock(hashtext($1), 0)';
  const daT = [`fiscal-conferencia:${T}`];

  describe('a conferência', () => {
    let fiscalNoComeco: any;
    beforeAll(async () => {
      fiscalNoComeco = await fiscalDeVerdade();
    });
    beforeEach(recomecar);

    // ─── A migration e a lista ───────────────────────────────────────────────────────────────────────────────────────────

    it('as seis tabelas com a RLS ligada, e o histórico que não muda depois de gravado', async () => {
      const comRls = await q(
        `select relname::text as nome from pg_class
          where relnamespace = current_schema()::regnamespace and relkind = 'r' and relrowsecurity
            and (relname like 'fiscal\\_conferencia\\_%' or relname = 'fiscal_ncm') order by relname::text collate "C"`);
      expect(comRls.map((t) => t.nome)).toEqual([
        'fiscal_conferencia_ajuste', 'fiscal_conferencia_evento', 'fiscal_conferencia_loja', 'fiscal_conferencia_lote', 'fiscal_conferencia_pin', 'fiscal_ncm',
      ]);
      await mandar(['caipi']);
      await expect(q(`update fiscal_conferencia_evento set motivo = 'outro' where tenant_id = $1`, [T])).rejects.toThrow(/não muda depois de gravado/);
    });

    it('a loja do protótipo sai do banco como a tela desenhada: as linhas, as contagens e o que pede o presidente', async () => {
      await montarALojaDoPrototipo();
      const l = await conferencia.lista(paulo, null, {});

      const vendas = vendasDoPrototipo();
      const desenhada = filtrarLista(daLojaDoPrototipo(), { situacao: 'todos', campo: null, busca: '' }, vendas).itens;
      expect(l.itens).toEqual(desenhada.map(({ p, mudancas }) => ({ ...linhaDaLista(p, mudancas, vendas), id: id[p.codigo!.toLowerCase()] })));
      expect(l.itens[0].nome).toBe('Cerveja puro malte 600 ml');
      expect(l.situacoes.map((s) => s.total)).toEqual([20, 4, 4, 6, 3, 1, 2]);
      expect(l).toMatchObject({
        conferidoEm: hoje(), produtosAVenda: 21, foraDeVenda: { total: 1, travam: 1 }, venda: periodoDaVenda(hoje()), podeCorrigir: true,
        total: 20, pagina: 1, paginas: 1,
      });
      expect(l.resumo.itens.map((i) => [i.tipo, i.total])).toEqual([['trava', 4], ['confirmou', 6], ['combina', 4], ['contador', 3]]);
      expect(l.corrigirJunto).toMatchObject({ total: 6, travam: 0 });
      expect(l.mandarAgora).toMatchObject({ total: 8 });
      expect(l.contador).toMatchObject({
        nome: CONTADOR, temWhatsapp: true, onde: null, esperando: 3,
        ultimaLista: { dia: hoje(), quantos: 9, por: 'whatsapp', contador: CONTADOR, quem: 'Paulo' },
      });
    });

    it('cada passo fica no histórico do produto e na auditoria, e o PIN não fica em lugar nenhum', async () => {
      await montarALojaDoPrototipo();
      const titulos = async (chave: string) => (await aberto(chave)).aconteceu.map((a) => a.titulo);
      expect(await titulos('long')).toEqual(['Foi ao contador na lista de 9 produtos', 'O contador confirmou']);
      expect(await titulos('combo')).toEqual(['Marcado como "não se aplica"']);
      expect(await titulos('chope')).toEqual(['Corrigido com o PIN']);

      const linhas = await trilha();
      expect(linhas.map((l) => l.acao)).toEqual([
        'conferencia_corrigiu', 'conferencia_corrigiu', 'conferencia_mandou_ao_contador', 'conferencia_contador_respondeu', 'conferencia_nao_se_aplica',
      ]);
      expect(linhas.every((l) => l.actor_id === paulo.colaboradorId && l.actor_perfil === 'presidente')).toBe(true);
      expect(linhas[0]).toMatchObject({
        entidade_tipo: 'produto', entidade_id: id.chope,
        detalhe: { quantos: 1, produtos: [{ nome: 'Chope 300 ml', de: { cfop: '5102' }, para: { cfop: '5405' }, contadorConfirmou: false }] },
      });
      const lotes = await q('select pedido, resultado from fiscal_conferencia_lote where tenant_id = $1', [T]);
      const eventos = await q('select to_jsonb(e) as e from fiscal_conferencia_evento e where tenant_id = $1', [T]);
      expect([lotes.length, eventos.length]).toEqual([3, 2 + 9 + 6 + 1]);
      // Sem os ids e as versões: seis números seguidos num deles não são o PIN.
      expect(JSON.stringify([lotes, eventos, linhas]).replace(/[0-9a-f-]{16,}/g, '')).not.toContain(PIN);
    });

    // ─── Quem vê e quem age ──────────────────────────────────────────────────────────────────────────────────────────────

    it('uma empresa não vê nem muda o produto da outra', async () => {
      await montarALojaDoPrototipo();
      const { lista: enviada } = await mandar(['caipi']);
      const itens = await naTela(['caipi', 'combo', 'puro']);
      const [caipi, combo, puro] = itens;
      const antes = [await guardadoEm(T), await guardadoEm(V)];
      const [chave, corpo] = [randomUUID(), { de: await codigosDe('puro'), para: { cfop: '5405' }, pin: PIN }];
      for (const tentativa of [
        () => conferencia.produto(tadeu, null, puro.id),
        () => contador.planilha(tadeu, { itens }),
        () => contador.mandar(tadeu, { chave, por: 'whatsapp', itens }),
        () => contador.responder(tadeu, { respondidoEm: hoje(), contador: 'Outra pessoa', respostas: [{ ...caipi, resposta: 'certo' }] }),
        () => contador.naoSeAplica(tadeu, caipi.id, { versao: caipi.versao, motivo: 'Fica assim.' }),
        () => contador.voltar(tadeu, combo.id, { versao: combo.versao }),
        () => correcao.corrigir(tadeu, puro.id, { chave, ...corpo }),
      ])
        await recusa(tentativa(), 'PRODUTO_NAO_ENCONTRADO');
      const confirmados = await naTela(comDecisao('contador_confirmou'));
      await recusa(correcao.corrigirVarios(tadeu, { chave, confirmacao: 'enviar 6', itens: confirmados, pin: PIN }), 'SEM_CONFIRMADOS');
      await recusa(contador.planilhaDaLista(tadeu, enviada.id), 'LISTA_NAO_ENCONTRADA');
      await recusa(conferencia.lista(tadeu, loja.centro, {}), 'LOJA_NAO_ENCONTRADA');
      await recusa(conferencia.lojas(tadeu, loja.centro), 'LOJA_NAO_ENCONTRADA');
      const dele = await Promise.all(['1', '2'].map((pagina) => conferencia.lista(tadeu, null, { pagina })));
      const osDaT = new Set(Object.values(id));
      expect(dele.flatMap((l) => l.itens).filter((i) => osDaT.has(i.id))).toEqual([]);
      expect(dele[0].contador).toMatchObject({ nome: null, esperando: 0, ultimaLista: null });
      expect([await guardadoEm(T), await guardadoEm(V)]).toEqual(antes);
    });

    it('a mesma chave noutra empresa é outra tentativa', async () => {
      const chave = randomUUID();
      const primeira = await mandar(['caipi'], chave);
      const [cafe] = (await conferencia.lista(tadeu, null, { busca: 'cafe' })).itens;
      const segunda = await contador.mandar(tadeu, { chave, por: 'planilha', itens: [{ id: cafe.id, versao: cafe.versao }] });
      expect([primeira.repetido, segunda.repetido, primeira.lista.id === segunda.lista.id]).toEqual([false, false, false]);
    });

    it('o gerente vê a loja dele sem nenhum valor, e não faz nada — nem com o PIN dele', async () => {
      await montarALojaDoPrototipo();
      const lista = await conferencia.lista(gerson, loja.centro, {});
      expect(lista).toMatchObject({
        produtosAVenda: 21, total: 20, venda: null, podeCorrigir: false, corrigirJunto: null, mandarAgora: null, contador: null,
      });
      expect(lista.itens.filter((i) => 'vendeuNoMes' in i)).toEqual([]);
      const porId = (l: { id: string }[]) => [...l].sort((a, b) => (a.id < b.id ? -1 : 1));
      const doPresidente = (await conferencia.lista(paulo, null, {})).itens.map((i) => ({ ...i, vendeuNoMes: undefined }));
      expect(porId(lista.itens)).toEqual(porId(doPresidente));

      const produtoDele = await conferencia.produto(gerson, loja.centro, id.lata);
      expect(produtoDele).toMatchObject({ situacao: 'confirmou', acoes: [], correcao: null });
      expect(produtoDele).not.toHaveProperty('venda');
      const lojas = await conferencia.lojas(gerson, loja.centro);
      expect(lojas.lojas.map((l) => [l.nome, l.aliquota])).toEqual([['Centro', null]]);
      const recebido = semSorteio([lista, produtoDele, lojas]);
      for (const valor of ['5670', '5.670', '1440000', '1.440.000', '9.1375', '9,1375']) expect([valor, recebido.includes(valor)]).toEqual([valor, false]);

      const [visto] = await naTela(['caipi']);
      const { versao } = visto;
      const [chave, de, antes] = [randomUUID(), await codigosDe('caipi'), await guardadoEm(T)];
      for (const tentativa of [
        () => contador.planilha(gerson, { itens: [visto] }),
        () => contador.mandar(gerson, { chave, por: 'whatsapp', itens: [visto] }),
        () => contador.responder(gerson, { respondidoEm: hoje(), respostas: [{ ...visto, resposta: 'certo' }] }),
        () => contador.naoSeAplica(gerson, visto.id, { versao, motivo: 'Fica assim.' }),
        () => contador.voltar(gerson, visto.id, { versao }),
        () => contador.planilhaDaLista(gerson, randomUUID()),
        () => correcao.corrigir(gerson, visto.id, { chave, de, para: { cClassTrib: '000001' }, pin: PIN }),
        () => correcao.corrigirVarios(gerson, { chave, confirmacao: 'enviar 6', itens: [visto], pin: PIN }),
        () => conferencia.bebidas(gerson, loja.centro),
        () => conferencia.planilhaDasBebidas(gerson, loja.centro),
      ])
        await recusa(tentativa(), 'SO_PRESIDENTE');
      expect(await guardadoEm(T)).toEqual(antes);
      await recusa(conferencia.lista(gerson, null, {}), 'SEM_LOJA');
    });

    // ─── Corrigir vários ─────────────────────────────────────────────────────────────────────────────────────────────────

    it('vários de uma vez: só os que o contador confirmou, com o número certo e o PIN', async () => {
      const QUATRO = ['lata', 'dois', 'agua', 'picole'];
      const tentar = async (confirmacao: string, chaves = QUATRO, pin = PIN) =>
        correcao.corrigirVarios(paulo, { chave: randomUUID(), confirmacao, itens: await naTela(chaves), pin });

      await mandar([...QUATRO, 'long']);
      await recusa(tentar('enviar 4'), 'SEM_CONFIRMADOS'); // com o contador, sem resposta
      await responder(QUATRO);
      const antes = await guardadoEm(T);
      await recusa(tentar('enviar 3', QUATRO.slice(1)), 'NUMERO_DIFERENTE', { total: 4 });
      await recusa(tentar('enviar 3'), 'NUMERO_DIFERENTE', { total: 4 });
      for (const texto of ['enviar', 'enviar quatro', '4', 'sim']) await recusa(tentar(texto), 'CONFIRMACAO_INVALIDA');
      await recusa(tentar('enviar 4', ['lata', 'dois', 'agua', 'long']), 'LISTA_MUDOU', { total: 4 }); // um que ele não confirmou
      expect(await guardadoEm(T)).toEqual(antes); // nem o PIN foi olhado
      await recusa(tentar('enviar 4', QUATRO, ERRADO), 'PIN_ERRADO', { restam: 4 });
      expect(await guardadoEm(T)).toEqual({ ...antes, erros: 1 });

      const fotos = await linhasDosProdutos();
      const corpo = { chave: randomUUID(), confirmacao: ' Enviar 4 ', itens: await naTela(QUATRO), pin: PIN };
      const feito = await correcao.corrigirVarios(paulo, corpo);
      const quatro = QUATRO.map((k) => id[k]).sort();
      expect(feito).toMatchObject({ ok: true, repetido: false, mensagem: '4 produtos corrigidos com o PIN. Vale para as próximas notas.' });
      expect(feito.corrigidos.map((c) => [c.id, c.mudancas.map((m) => [m.campo, m.de, m.para]), c.aindaNaoConfere])).toEqual(
        quatro.map((p) => [p, [['cClassTrib', '200047', '000001']], false]),
      );
      const agora = await linhasDosProdutos();
      expect(Object.keys(fotos).filter((p) => !isDeepStrictEqual(fotos[p], agora[p])).sort()).toEqual(quatro);
      expect(await guardadoEm(T)).toMatchObject({ lotes: antes.lotes + 1, eventos: antes.eventos + 4, erros: 1 });
      expect(flash.map((l) => [...l].sort())).toEqual([quatro]);
      expect((await trilha()).at(-1)).toMatchObject({ acao: 'conferencia_corrigiu', entidade_id: null, detalhe: { quantos: 4 } });

      // A resposta que se perdeu no caminho: a mesma tentativa volta com o que a primeira fez, sem corrigir nem pedir o PIN de novo.
      const depois = await guardadoEm(T);
      expect(await correcao.corrigirVarios(paulo, { ...corpo, itens: [...corpo.itens].reverse(), pin: ERRADO })).toEqual({ ...feito, repetido: true });
      await recusa(correcao.corrigirVarios(paulo, { ...corpo, confirmacao: 'enviar 3' }), 'CHAVE_USADA');
      await recusa(correcao.corrigirVarios(paulo, { ...corpo, itens: corpo.itens.slice(1) }), 'CHAVE_USADA');
      await recusa(mandar(['caipi'], corpo.chave), 'CHAVE_USADA');
      expect([await guardadoEm(T), flash.length]).toEqual([depois, 1]);
    });

    // ─── Corrigir um ─────────────────────────────────────────────────────────────────────────────────────────────────────

    it('um produto: só os códigos pedidos mudam, e a tela diz o que foi feito', async () => {
      const antes = (await linhasDosProdutos())[id.energ];
      const feito = await corrigir('energ');
      expect(feito).toMatchObject({ repetido: false, mensagem: 'Corrigido com o PIN. Vale para as próximas notas.' });
      const { csosn, ibscbs_cclass_trib: classe, updated_at: mudouEm, ...resto } = (await linhasDosProdutos())[id.energ];
      expect([csosn, classe]).toEqual(['500', '000001']);
      expect(antes).toMatchObject(resto);
      // Por onde a correção desce ao servidor da loja: a data da mudança e o aviso rápido.
      expect(Date.parse(mudouEm)).toBeGreaterThan(Date.parse(antes.updated_at));
      expect(flash).toEqual([[id.energ]]);
      expect(await naLista('energ')).toMatchObject({ situacao: 'corrigido', mudancas: [{ campo: 'csosn', de: '102', para: '500' }, { campo: 'cClassTrib' }] });
    });

    it('o que não dá para corrigir diz por quê, antes de olhar o PIN', async () => {
      const antes = await guardadoEm(T);
      await recusa(corrigir('puro', { para: { cfop: '5101' }, pin: ERRADO }), 'AINDA_TRAVA');
      await recusa(corrigir('puro', { para: { cfop: '5102' }, pin: ERRADO }), 'NADA_MUDA');
      await recusa(corrigir('certo', { para: { cfop: '5102' }, pin: ERRADO }), 'NADA_A_CORRIGIR');
      expect(await guardadoEm(T)).toEqual(antes);

      const [combo] = await naTela(['combo']);
      await contador.naoSeAplica(paulo, combo.id, { versao: combo.versao, motivo: POR_QUE_FICA });
      await recusa(corrigir('combo', { para: { cfop: '5101' }, pin: ERRADO }), 'NAO_SE_APLICA');

      // Alguém mudou o cadastro com a tela aberta: a recusa leva os códigos de agora.
      const de = await codigosDe('puro');
      await q(`update produto set csosn = '102' where id = $1`, [id.puro]);
      await recusa(corrigir('puro', { de, para: { cfop: '5405' }, pin: ERRADO }), 'PRODUTO_MUDOU', { produtos: [{ id: id.puro, codigos: { ...de, csosn: '102' } }] });
      expect((await guardadoEm(T)).erros).toBe(0);
    });

    // ─── O PIN ───────────────────────────────────────────────────────────────────────────────────────────────────────────

    it('o PIN errado conta e não corrige; o formato errado e quem não criou o PIN não contam', async () => {
      const antes = await guardadoEm(T);
      await recusa(corrigir('puro', { pin: '1234' }), 'PIN_FORMATO');
      await recusa(corrigir('puro', { u: pia }), 'SEM_PIN');
      expect(await guardadoEm(T)).toEqual(antes);
      await recusa(corrigir('puro', { pin: ERRADO }), 'PIN_ERRADO', { restam: 4 });
      expect(await guardadoEm(T)).toEqual({ ...antes, erros: 1 });
      expect((await trilha()).map((l) => [l.acao, l.detalhe])).toEqual([['fiscal_conferencia_pin_errado', { em: 'produto', restam: 4 }]]);
      await corrigir('puro'); // o certo não gasta tentativa
      expect(await guardadoEm(T)).toMatchObject({ lotes: 1, eventos: 1, erros: 1 });
    });

    it('seis errados ao mesmo tempo não passam do teto de cinco, e depois nem o certo entra naquele produto', async () => {
      const feitos = await cruzar(
        'insert into fiscal_conferencia_pin (tenant_id, colaborador_id, alvo, erros) values ($1, $2, $3, 0)', [T, pedro.colaboradorId, `produto:${id.puro}`],
        Array.from({ length: 6 }, () => () => corrigir('puro', { u: pedro, pin: ERRADO })),
      );
      expect(feitos.map(codigoDaRecusa).sort()).toEqual(['PIN_BLOQUEADO', 'PIN_BLOQUEADO', 'PIN_ERRADO', 'PIN_ERRADO', 'PIN_ERRADO', 'PIN_ERRADO']);
      expect((await guardadoEm(T)).erros).toBe(5);
      expect((await trilha()).map((l) => l.acao)).toEqual(Array(5).fill('fiscal_conferencia_pin_errado'));
      await recusa(corrigir('puro', { u: pedro }), 'PIN_BLOQUEADO');
      await corrigir('cafe', { u: pedro }); // o teto é daquele produto
      await corrigir('puro'); // e daquela pessoa
    });

    it('o teto do dia soma o PIN errado em todo lugar', async () => {
      await q(
        `insert into audit_log (tenant_id, actor_id, tipo, acao)
         select $1, $2, 'fiscal', case when n <= 5 then 'fiscal_conferencia_pin_errado' else 'mister_proposta_pin_errado' end from generate_series(1, 10) n`,
        [T, pablo.colaboradorId],
      );
      const antes = await guardadoEm(T);
      await recusa(corrigir('puro', { u: pablo }), 'PIN_TRAVADO');
      expect(await guardadoEm(T)).toEqual(antes);
    });

    // ─── As corridas ─────────────────────────────────────────────────────────────────────────────────────────────────────

    it('o cadastro muda no meio da correção: nada é gravado, e o PIN certo não gasta tentativa', async () => {
      const [feito] = await cruzar(`update produto set cfop = '5101' where id = $1`, [id.puro], [() => corrigir('puro')]);
      expect(codigoDaRecusa(feito)).toBe('PRODUTO_MUDOU');
      expect(await guardadoEm(T)).toMatchObject({ lotes: 0, eventos: 0, erros: 0 });
      expect([(await codigosDe('puro')).cfop, flash, await trilha()]).toEqual(['5101', [], []]);
    });

    it('o mesmo toque duas vezes ao mesmo tempo faz uma vez só', async () => {
      const tentativa = randomUUID();
      const correcoes = await cruzar(A_VEZ, daT, [() => corrigir('puro', { tentativa }), () => corrigir('puro', { tentativa })]);
      expect(correcoes.map((f) => (f.status === 'fulfilled' ? f.value.repetido : codigoDaRecusa(f)))).toEqual([false, true]);
      expect(await guardadoEm(T)).toMatchObject({ lotes: 1, eventos: 1, erros: 0 });
      expect([flash.length, (await trilha()).length]).toEqual([1, 1]);

      const chave = randomUUID();
      const listas = await cruzar(A_VEZ, daT, [() => mandar(['caipi', 'vinho'], chave), () => mandar(['caipi', 'vinho'], chave)]);
      expect(listas.map((f) => (f.status === 'fulfilled' ? f.value.repetido : codigoDaRecusa(f)))).toEqual([false, true]);
      expect(new Set(listas.map((f) => (f.status === 'fulfilled' ? f.value.lista.id : null))).size).toBe(1);
      expect(await guardadoEm(T)).toMatchObject({ lotes: 2, eventos: 3 });
    });

    it('dois presidentes no mesmo produto: um corrige, o outro fica sabendo', async () => {
      const feitos = await cruzar(A_VEZ, daT, [() => corrigir('puro'), () => corrigir('puro', { u: pedro })]);
      expect(feitos.map(codigoDaRecusa)).toEqual(['fez', 'PRODUTO_MUDOU']);
      expect(await guardadoEm(T)).toMatchObject({ lotes: 1, eventos: 1, erros: 0 });
      expect((await codigosDe('puro')).cfop).toBe('5405');
    });

    it('um decide que o produto fica como está enquanto o outro corrige: vale quem chegou antes', async () => {
      const deixar = async (chave: string) => {
        const [{ versao }] = await naTela([chave]);
        return contador.naoSeAplica(pedro, id[chave], { versao, motivo: 'Fica assim.' });
      };
      const foto = (await linhasDosProdutos())[id.vinho];
      const feitos = await cruzar<unknown>(A_VEZ, daT, [() => deixar('vinho'), () => corrigir('vinho')]);
      expect(feitos.map(codigoDaRecusa)).toEqual(['fez', 'PRODUTO_MUDOU']); // os códigos são os mesmos: o que mudou foi a decisão
      expect([(await linhasDosProdutos())[id.vinho], (await naLista('vinho'))?.situacao]).toEqual([foto, 'naplica']);

      const aoContrario = await cruzar<unknown>(A_VEZ, daT, [() => corrigir('suco'), () => deixar('suco')]);
      expect(aoContrario.map(codigoDaRecusa)).toEqual(['fez', 'PRODUTO_MUDOU']);
      expect(await naLista('suco')).toMatchObject({ situacao: 'corrigido' });
    });

    // ─── O contador ──────────────────────────────────────────────────────────────────────────────────────────────────────

    it('a confirmação do contador é do produto que ele viu: mudou o código ou o nome, ela cai', async () => {
      await mandar(['long', 'lata']);
      await responder(['long', 'lata']);
      const mudar = (campo: string, valor: string) => q(`update produto set ${campo} = $2 where id = $1`, [id.long, valor]);
      const original = (await linhasDosProdutos())[id.long].nome;

      await mudar('nome', 'CERVEJA  long-neck (330 ml)'); // só a pontuação
      expect(await naLista('long')).toMatchObject({ situacao: 'confirmou' });
      await mudar('nome', 'Cerveja long neck 355 ml');
      expect(await naLista('long')).toMatchObject({ situacao: 'combina', andamento: 'nenhum' });
      expect((await aberto('long')).aconteceu.at(-1)).toMatchObject({ titulo: 'O produto ou a proposta mudou depois' });
      await mudar('nome', original);
      expect(await naLista('long')).toMatchObject({ situacao: 'confirmou' });
      await mudar('cfop', '5102');
      expect(await naLista('long')).toMatchObject({ situacao: 'trava', andamento: 'nenhum' });

      // E ela não entra mais no "corrigir os N" — nem a que saiu de venda.
      const juntos = async () => (await conferencia.lista(paulo, null, {})).corrigirJunto;
      const daTela = (await juntos())!;
      expect(daTela).toMatchObject({ total: 1, itens: [{ id: id.lata }] });
      await q('update produto set disponivel_cardapio = false, disponivel_balcao = false where id = $1', [id.lata]);
      expect(await juntos()).toBeNull();
      const itens = daTela.itens.map(({ id: produtoId, versao }) => ({ id: produtoId, versao }));
      await recusa(correcao.corrigirVarios(paulo, { chave: randomUUID(), confirmacao: 'enviar 1', itens, pin: PIN }), 'SEM_CONFIRMADOS');
    });

    it('um produto da lista mudou com a tela aberta: nada é feito, e a recusa diz como ele está agora', async () => {
      await mandar(['caipi', 'vinho']);
      const itens = await naTela(['caipi', 'vinho']);
      const vinho = itens[1];
      await q(`update produto set cfop = '5101' where id = $1`, [id.vinho]);
      const [agora, antes] = [(await naLista('vinho'))!, await guardadoEm(T)];
      const motivo = 'O contador conhece este caso.';
      for (const tentativa of [
        () => contador.planilha(paulo, { itens }),
        () => contador.mandar(paulo, { chave: randomUUID(), por: 'whatsapp', itens }),
        () => contador.responder(paulo, { respondidoEm: hoje(), respostas: itens.map((v) => ({ ...v, resposta: 'certo' })) }),
        () => contador.naoSeAplica(paulo, vinho.id, { versao: vinho.versao, motivo }),
        () => contador.voltar(paulo, vinho.id, { versao: vinho.versao }),
      ])
        await recusa(tentativa(), 'PRODUTO_MUDOU', { produtos: [{ id: id.vinho, versao: agora.versao, codigos: { cfop: '5101' } }] });
      expect(await guardadoEm(T)).toEqual(antes);
    });

    it('a resposta: só do que foi perguntado, com o código que faltava, e uma recusa não guarda nenhuma', async () => {
      await recusa(responder(['smash']), 'NAO_FOI_AO_CONTADOR');
      await mandar(['smash', 'puro', 'caipi', 'energ']);
      const antes = await guardadoEm(T);
      await recusa(responder(['caipi', 'smash']), 'FALTA_O_CODIGO'); // "certo" onde alguém precisa escolher
      await recusa(responder(['puro'], { resposta: 'fica' }), 'AINDA_TRAVA');
      await recusa(responder(['puro'], { resposta: 'outro', codigos: { cfop: '5101' } }), 'AINDA_TRAVA');
      await recusa(responder(['caipi'], { resposta: 'outro', codigos: { cClassTrib: '200047' } }), 'CODIGO_IGUAL');
      await recusa(responder(['caipi'], undefined, somarDias(hoje(), -1)), 'DIA_ANTES_DA_LISTA', { enviadaEm: hoje() });
      await recusa(responder(['caipi'], undefined, somarDias(hoje(), 1)), 'DIA_DEPOIS_DE_HOJE');
      expect(await guardadoEm(T)).toEqual(antes);

      expect(await responder(['caipi'])).toMatchObject({ repetido: false, respondidos: 1, prontos: 1, ficam: 0 });
      expect(await responder(['caipi'])).toMatchObject({ repetido: true });
      expect((await guardadoEm(T)).eventos).toBe(antes.eventos + 1);

      const [cafe] = (await conferencia.lista(tadeu, null, { busca: 'cafe' })).itens;
      await recusa(contador.responder(tadeu, { respondidoEm: hoje(), respostas: [{ id: cafe.id, versao: cafe.versao, resposta: 'certo' }] }), 'FALTA_O_NOME');
    });

    it('o contador deu outro código: vale o dele, e o que ele não citou fica como está', async () => {
      await mandar(['energ']);
      await responder(['energ'], { resposta: 'outro', codigos: { cfop: '5102' }, observacao: 'Compra sem o ICMS pago' });
      expect(await naLista('energ')).toMatchObject({ situacao: 'confirmou', mudancas: [{ campo: 'cfop', de: '5405', para: '5102' }] });
      const { corrigidos } = await correcao.corrigirVarios(paulo, { chave: randomUUID(), confirmacao: 'enviar 1', itens: await naTela(['energ']), pin: PIN });
      expect(corrigidos).toMatchObject([{ id: id.energ, aindaNaoConfere: false }]);
      expect(await codigosDe('energ')).toMatchObject({ cfop: '5102', csosn: '102', cClassTrib: '200047' });
      expect(await naLista('energ')).toMatchObject({ situacao: 'corrigido' });
      expect((await aberto('energ')).aconteceu.map((a) => a.titulo)).toEqual(['Foi ao contador', 'O contador deu outro código', 'Corrigido com o PIN']);
    });

    it('a planilha da lista mandada continua a daquele dia, sem nenhum valor de venda', async () => {
      const linhasDe = (a: { bytes: Buffer }) => lerXlsx(a.bytes);
      const antesDeMandar = linhasDe(await contador.planilha(paulo, { itens: await naTela(['energ', 'long', 'smash']) }));
      const { lista } = await mandar(['energ', 'long', 'smash']);
      const mandada = await contador.planilhaDaLista(paulo, lista.id);
      expect(mandada.arquivo).toBe(`conferencia-fiscal-${hoje()}.xlsx`);
      expect(linhasDe(mandada)).toEqual(antesDeMandar);
      // O energético tem dois códigos a conferir: duas linhas.
      expect(linhasDe(mandada).slice(1).map((l) => [l[1], l[3], l[4], l[5], l[6] ?? ''])).toEqual([
        ['LONG', 'Classificação do IBS e da CBS', '200047 (feito na casa)', '000001 (tributação integral)', ''],
        ['ENERG', 'CSOSN', '102', '500', ''],
        ['ENERG', 'Classificação do IBS e da CBS', '200047 (feito na casa)', '000001 (tributação integral)', ''],
        ['SMASH', 'NCM', 'em branco', 'escolher', ''],
      ]);
      expect(linhasDe(mandada).flat().filter((c) => /R\$|312000|3120|3\.120/.test(String(c)))).toEqual([]);

      await q(`update produto set nome = 'Outro nome', cfop = '5102' where id = $1`, [id.long]);
      expect(linhasDe(await contador.planilhaDaLista(paulo, lista.id))).toEqual(antesDeMandar);
    });

    it('"não se aplica" tira da lista do contador e volta com "voltar a conferir"; o que trava a nota não pode ficar', async () => {
      const [vinho, puro] = await naTela(['vinho', 'puro']);
      const motivo = 'O contador conhece este caso.';
      await recusa(contador.naoSeAplica(paulo, puro.id, { versao: puro.versao, motivo }), 'AINDA_TRAVA');
      await recusa(contador.voltar(paulo, vinho.id, { versao: vinho.versao }), 'JA_NA_LISTA');
      const { versao: versaoDoCerto } = await aberto('certo');
      await recusa(contador.naoSeAplica(paulo, id.certo, { versao: versaoDoCerto, motivo }), 'NADA_A_CONFERIR');

      const aMandar = async () => (await conferencia.lista(paulo, null, {})).mandarAgora!.itens.map((i) => i.id);
      expect(await aMandar()).toContain(id.vinho);
      expect(await contador.naoSeAplica(paulo, vinho.id, { versao: vinho.versao, motivo })).toMatchObject({ repetido: false });
      expect(await contador.naoSeAplica(paulo, vinho.id, { versao: vinho.versao, motivo })).toMatchObject({ repetido: true });
      expect(await naLista('vinho')).toMatchObject({ situacao: 'naplica', motivo });
      expect(await aMandar()).not.toContain(id.vinho);

      expect(await contador.voltar(paulo, vinho.id, { versao: vinho.versao })).toMatchObject({ repetido: false });
      expect(await contador.voltar(paulo, vinho.id, { versao: vinho.versao })).toMatchObject({ repetido: true });
      expect(await naLista('vinho')).toMatchObject({ situacao: 'combina', motivo: null });
      expect((await trilha()).map((l) => l.acao)).toEqual(['conferencia_nao_se_aplica', 'conferencia_voltou']);
    });

    // ─── As lojas, a bebida e o NCM ──────────────────────────────────────────────────────────────────────────────────────

    it('o que cada loja precisa ter sai da configuração, do certificado e dos aplicativos dela, e nada cifrado é devolvido', async () => {
      const r = await conferencia.lojas(tadeu, null);
      expect(r.lojas.map((l) => [l.nome, l.emiteEm, l.regime.crt, l.aliquota?.efetiva ?? null, l.produtosQueTravam])).toEqual([
        ['Aracaju', 'teste', 1, '8.0000', 56], // os doces e o café com o CSOSN que a nota não aceita
        ['Maceió', 'teste', 3, null, 55], // fora do Simples, o CSOSN não entra na nota
      ]);
      const [aracaju, maceio] = r.lojas.map((l) => Object.fromEntries(l.itens.map((i) => [i.chave, i])));
      expect(aracaju).not.toHaveProperty('emitente'); // o cadastro da empresa está inteiro
      expect(aracaju).toMatchObject({
        ncm: { situacao: 'falta', detalhe: '55 produtos sem NCM.' },
        codigos: { situacao: 'falta', detalhe: '1 produto com código recusado.' },
        classificacao: { situacao: 'pronto' },
        certificado: { situacao: 'pronto' },
        taxa_servico: { situacao: 'falta' },
        cnpj_aplicativos: { situacao: 'falta', detalhe: expect.stringContaining('Os da 99 e do iFood.') },
        nota_teste: { situacao: 'pronto', rotulo: 'Passou' },
      });
      expect(maceio).toMatchObject({
        codigos: { situacao: 'nao_vale' }, rbt12: { situacao: 'nao_vale' }, nota_teste: { situacao: 'nao_vale' },
        cnpj_aplicativos: { detalhe: expect.stringContaining('O da 99.') }, // o iFood é da outra loja; o Keeta está desligado
      });
      expect(JSON.stringify(r)).not.toMatch(/cifrado|csc_?token|cert_?ref/i);

      const daGabi = (await conferencia.lojas(gabi, loja.maceio)).lojas;
      expect(daGabi.map((l) => [l.nome, l.itens.filter((i) => i.onde).length])).toEqual([['Maceió', 0]]); // sem acesso à Configuração, sem o caminho
    });

    it('a bebida em janeiro bate com o relatório de produtos, produto por produto', async () => {
      const { inicio, fim } = periodoDaVenda(hoje());
      const relatorio = (await relatorios.rankingProdutos(T, inicio, fim, true, null)).itens;
      const noRelatorio = new Map(relatorio.map((i) => [i.produtoId, Math.round(Number(i.faturamento) * 100)]));
      const conta: any = await conferencia.bebidas(paulo, null);
      expect(conta).toMatchObject({ aplica: true, periodo: { inicio, fim }, semAliquota: [], contador: CONTADOR });
      expect(conta.itens.length).toBe(9);
      for (const i of conta.itens) expect([i.nome, i.vendaCentavos]).toEqual([i.nome, noRelatorio.get(i.id)]);
      const perdem = CASOS.filter((c) => /^220[23]/.test(c.ncm));
      expect(conta.perdem).toEqual({
        produtos: 6, vendaCentavos: perdem.reduce((s, c) => s + c.vendeu, 0),
        impostoCentavos: 24_332, // R$ 17.180,00 × 9,1375% × 15,50%
      });
      // Só a Barra: a parte dela.
      expect((await conferencia.bebidas(paulo, loja.barra) as any).perdem).toMatchObject({ produtos: 1, vendaCentavos: 67_000 });
      const planilha = lerXlsx((await conferencia.planilhaDasBebidas(paulo, null)).bytes);
      expect(planilha).toHaveLength(1 + 9);
    });

    it('a bebida é uma conta do Simples: a loja fora dele não entra', async () => {
      expect((await conferencia.bebidas(tadeu, null) as any).perdem).toEqual({ produtos: 1, vendaCentavos: 100_000, impostoCentavos: 1_240 }); // só Aracaju
      expect(await conferencia.bebidas(tadeu, loja.maceio)).toMatchObject({ aplica: false });
      await recusa(conferencia.planilhaDasBebidas(tadeu, loja.maceio), 'SEM_BEBIDA_VENDIDA');
    });

    it('o NCM: a busca mostra os da casa na frente e só o que está na tabela em vigor', async () => {
      const buscar = async (consulta: Record<string, string>) => (await conferencia.ncm(tadeu, consulta)).itens.map((i) => i.ncm);
      expect(await buscar({ busca: 'zenite' })).toEqual([NCM_DA_TABELA.fuba, NCM_DA_TABELA.pequi]); // sem acento; o fora da tabela não vem
      expect(await buscar({ busca: 'Pequi em pó' })).toEqual([NCM_DA_TABELA.pequi]);
      expect(await buscar({ busca: '9999.00' })).toEqual([NCM_DA_TABELA.fuba, NCM_DA_TABELA.pequi]);
      expect(await buscar({})).toEqual(['21011200', '22021000', NCM_DA_TABELA.fuba]);
      expect(await buscar({ produtoId: daVizinha['Doce 01 da vizinha'] })).toEqual([NCM_DA_TABELA.fuba, '21011200', '22021000']); // o da mesma categoria primeiro
      const { itens: [fuba], tabela } = await conferencia.ncm(tadeu, { busca: 'fuba' });
      expect([fuba, tabela]).toEqual([
        { ncm: NCM_DA_TABELA.fuba, escrito: '9999.00.02', descricao: 'Quitute zênite de fubá', exemplo: 'Bolo da vizinha', quantos: 1 },
        { versao: 'T1', ate: somarDias(hoje(), 20) },
      ]);
      expect(await gravarDescricoesDoNcm(db, DESCRICOES, { versao: 'T1', fonte: TABELA_DE_TESTE.fonte })).toBe(0); // o arquivo de novo não regrava nada
    });

    it('o NCM novo tem de existir na tabela em vigor, e é gravado só com os números', async () => {
      const doce = daVizinha['Doce 01 da vizinha'];
      const { correcao: daTela } = await conferencia.produto(tadeu, null, doce);
      expect(daTela).toMatchObject({ para: {}, escolher: ['ncm'] });
      const tentar = (ncm: string) => correcao.corrigir(tadeu, doce, { chave: randomUUID(), de: daTela!.de, para: { ncm }, pin: PIN });
      await recusa(tentar('9999.00.09'), 'NCM_FORA_DA_TABELA', { ncm: NCM_DA_TABELA.foraDaTabela });
      await tentar('9999.00.01');
      expect(await q('select ncm from produto where id = $1', [doce])).toEqual([{ ncm: NCM_DA_TABELA.pequi }]);
    });

    it('a lista em páginas, com a contagem do conjunto inteiro, e o mesmo número de consultas com qualquer quantidade de produtos', async () => {
      const paginas = await Promise.all(['1', '2', '99'].map((pagina) => conferencia.lista(tadeu, null, { pagina })));
      expect(paginas.map((l) => [l.pagina, l.paginas, l.total, l.itens.length, l.situacoes[0].total])).toEqual([[1, 2, 56, 50, 56], [2, 2, 56, 6, 56], [2, 2, 56, 6, 56]]);
      expect(new Set([...paginas[0].itens, ...paginas[1].itens].map((i) => i.id)).size).toBe(56);
      const daGabi = await conferencia.lista(gabi, loja.maceio, {});
      expect([daGabi.total, daGabi.itens.some((i) => i.id === daVizinha.cafe)]).toEqual([55, false]); // o código do café só trava na outra loja

      let consultas = 0;
      const contado: any = drizzle(pool, { schema, logger: { logQuery: () => void consultas++ } });
      const mesma = new FiscalConferenciaService(contado, new RelatoriosService(contado, { custoEfetivoMapa: async () => ({}) } as any), SEM_O_MISTER);
      const quantas = async (u: AuthUser) => {
        consultas = 0;
        await mesma.lista(u, null, {});
        return consultas;
      };
      expect(await quantas(paulo)).toBe(await quantas(tadeu));
    });

    // ─── Os ajustes ──────────────────────────────────────────────────────────────────────────────────────────────────────

    it('os ajustes nascem com o que a migration diz, e o contador é o do cadastro da empresa', async () => {
      expect(await ajustes.ler(paulo)).toEqual({
        valores: DE_FABRICA, contador: { nome: CONTADOR, onde: CADASTRO_DO_CONTADOR }, marco: { texto: '01/03/2027', jaVale: hoje() >= '2027-03-01' },
      });
      expect((await ajustes.ler(tadeu)).contador).toEqual({ nome: null, onde: CADASTRO_DO_CONTADOR });
      await q('insert into fiscal_conferencia_ajuste (tenant_id) values ($1)', [T]);
      expect(await lerAjustes(db, T)).toEqual(DE_FABRICA);
    });

    it('salvar muda só o que veio, diz quem mudou e o quê, e não toca na outra empresa', async () => {
      const guardados = (t: string) => q('select quem_nome, updated_at from fiscal_conferencia_ajuste where tenant_id = $1', [t]);
      expect((await ajustes.salvar(paulo, { avisarTrava: true, lembrarContadorDias: 5 })).valores).toEqual(DE_FABRICA);
      expect([await guardados(T), await trilha()]).toEqual([[], []]); // igual ao que já valia: nada gravado

      await ajustes.salvar(paulo, { avisarNaoCombina: false, avisarTrava: true });
      const { valores } = await ajustes.salvar(pedro, { lembrarContadorDias: null, lembrarMarco: 'mes' });
      expect(valores).toEqual({ ...DE_FABRICA, avisarNaoCombina: false, lembrarContadorDias: null, lembrarMarco: 'mes' });
      expect((await ajustes.ler(paulo)).valores).toEqual(valores);
      expect((await trilha()).map((l) => [l.acao, l.actor_id, l.detalhe])).toEqual([
        ['conferencia_ajustes', paulo.colaboradorId, { de: { avisarNaoCombina: true }, para: { avisarNaoCombina: false } }],
        ['conferencia_ajustes', pedro.colaboradorId, { de: { lembrarContadorDias: 5, lembrarMarco: 'semana' }, para: { lembrarContadorDias: null, lembrarMarco: 'mes' } }],
      ]);
      expect([(await guardados(T)).map((g) => g.quem_nome), await guardados(V)]).toEqual([['Pedro'], []]);
      expect((await ajustes.ler(tadeu)).valores).toEqual(DE_FABRICA);
    });

    it('dois presidentes salvando ao mesmo tempo: fica o que cada um mudou', async () => {
      const feitos = await cruzar(A_VEZ, daT, [
        () => ajustes.salvar(paulo, { contaDentroFora: false }),
        () => ajustes.salvar(pedro, { lembrarMarco: 'nao' }),
      ]);
      expect(feitos.map(codigoDaRecusa)).toEqual(['fez', 'fez']);
      expect((await ajustes.ler(paulo)).valores).toEqual({ ...DE_FABRICA, contaDentroFora: false, lembrarMarco: 'nao' });
    });

    it('o ajuste errado e o gerente não gravam nada', async () => {
      for (const corpo of [{}, null, { avisarTrava: null }, { avisarTrava: 'nao' }, { lembrarContadorDias: 4 }, { lembrarMarco: null }, { lembrarMarco: 'dia' }, { avisarNorma: true }, { avisarTrava: false, tenantId: V }])
        await recusa(ajustes.salvar(paulo, corpo), 'CORPO_INVALIDO');
      await recusa(ajustes.ler(gerson), 'SO_PRESIDENTE');
      await recusa(ajustes.salvar(gerson, { avisarTrava: false }), 'SO_PRESIDENTE');
      expect([await q('select 1 from fiscal_conferencia_ajuste where tenant_id = any($1::uuid[])', [[T, V]]), await trilha()]).toEqual([[], []]);
    });

    // ─── O roteiro de tela ───────────────────────────────────────────────────────────────────────────────────────────────

    it('o roteiro de tela responde com o que estes serviços devolvem', async () => {
      const recusado = (p: Promise<unknown>) =>
        p.then(() => Promise.reject(new Error('não recusou')), (e) => ({ status: e.getStatus(), ...e.getResponse() }));
      await montarALojaDoPrototipo();
      doRoteiro('hoje', hoje());
      doRoteiro('lista', await conferencia.lista(paulo, null, {}));
      for (const chave of ['puro', 'smash', 'caipi', 'long', 'xburger', 'combo', 'chope']) doRoteiro(`produto · ${chave}`, await aberto(chave));
      doRoteiro('lojas', await conferencia.lojas(paulo, null));
      doRoteiro('bebidas', await conferencia.bebidas(paulo, null));
      doRoteiro('bebidas · fora do Simples', await conferencia.bebidas(tadeu, loja.maceio));
      doRoteiro('ncm', await conferencia.ncm(tadeu, {}));
      doRoteiro('ncm · busca', await conferencia.ncm(tadeu, { busca: 'zenite' }));
      doRoteiro('regras', await conferencia.regras(paulo));
      doRoteiro('ajustes', await ajustes.ler(paulo));
      // O gerente, com o pedido ao presidente chegando pelo Mister.
      const comOMister = new FiscalConferenciaService(db, relatorios, { presidenteRecebe: async () => true } as any);
      doRoteiro('lista · gerente', await comOMister.lista(gerson, loja.centro, { busca: 'cerveja' }));
      doRoteiro('produto · gerente', await comOMister.produto(gerson, loja.centro, id.puro));
      doRoteiro('lojas · gerente', await comOMister.lojas(gerson, loja.centro));

      // O que cada toque devolve, e as recusas que a tela trata de um jeito só delas.
      const [combo, vinho] = await naTela(['combo', 'vinho']);
      const deixar = (versao: string) => contador.naoSeAplica(paulo, vinho.id, { versao, motivo: 'O contador conhece este caso.' });
      doRoteiro('recusa · PIN errado', await recusado(corrigir('puro', { pin: ERRADO })));
      await q(`update produto set cfop = '5101' where id = $1`, [vinho.id]);
      doRoteiro('recusa · o produto mudou', await recusado(deixar(vinho.versao)));
      doRoteiro('não se aplica', await deixar((await naTela(['vinho']))[0].versao));
      doRoteiro('voltar a conferir', await contador.voltar(paulo, combo.id, { versao: combo.versao }));
      doRoteiro('mandar ao contador', await mandar(['caipi']));
      doRoteiro('a resposta do contador', await responder(['caipi']));
      doRoteiro('corrigir', await corrigir('puro'));
      const { total, itens } = (await conferencia.lista(paulo, null, {})).corrigirJunto!;
      const juntos = { chave: randomUUID(), itens: itens.map(({ id: produtoId, versao }) => ({ id: produtoId, versao })), pin: PIN };
      doRoteiro('recusa · o número mudou', await recusado(correcao.corrigirVarios(paulo, { ...juntos, confirmacao: `enviar ${total - 1}` })));
      doRoteiro('corrigir vários', await correcao.corrigirVarios(paulo, { ...juntos, confirmacao: `enviar ${total}` }));
      await q('update produto set disponivel_cardapio = false, disponivel_balcao = false where tenant_id = $1 and id <> $2', [T, id.certo]);
      doRoteiro('lista · tudo certo', await conferencia.lista(paulo, null, {}));
    });

    it('nada do que a conferência fez emitiu nota, gastou número ou mudou a configuração fiscal', async () => {
      await montarALojaDoPrototipo();
      expect(await fiscalDeVerdade()).toEqual(fiscalNoComeco);
      expect(fiscalNoComeco).toMatchObject({ serie: null, notas: 0 });
    });
  });

  describe('a emissão', () => {
    const emitir = (comanda: string) =>
      new FiscalService(db, { registrar: async () => undefined } as any).emitir(T, paulo.colaboradorId, comanda, { imprimirNaLoja: false });
    const venderAgora = (k: string) => vender(T, loja.centro, [[id[k], CASOS.find((c) => c.chave === k)!.nome, 10]], new Date().toISOString());
    beforeEach(async () => {
      await recomecar();
      process.env.FISCAL_SIMULADO = 'true'; // ambiente de teste e sem certificado: não há SEFAZ nenhuma do outro lado
    });

    it('o NCM pela metade para na loja, sem gastar número, como a lista diz', async () => {
      await q(`update produto set ncm = '2202' where id = $1`, [id.lata]);
      expect(await naLista('lata')).toMatchObject({ situacao: 'trava', trava: true });
      const antes = await fiscalDeVerdade();
      await expect(emitir(await venderAgora('lata'))).rejects.toThrow('Produto(s) com o NCM incompleto (são 8 números): Refrigerante lata 350 ml');
      expect(await fiscalDeVerdade()).toEqual(antes);
    });

    it('recusa o que a lista diz que trava, sem gastar número; corrigido, sai; e a nota que já saiu não muda', async () => {
      const notas = () => q('select numero, serie, status, comanda_id::text as comanda, xml from nota_fiscal where tenant_id = $1 order by numero', [T]);
      const ate = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

      const { itens } = await conferencia.lista(paulo, null, {});
      const comandas: Record<string, string> = {};
      const recusados: string[] = [];
      for (const { chave } of CASOS) {
        comandas[chave] = await venderAgora(chave);
        const motivo = await emitir(comandas[chave]).then(() => null, (e: unknown) => e);
        if (!motivo) continue;
        expect([chave, motivo]).toEqual([chave, expect.any(BadRequestException)]);
        recusados.push(chave);
      }
      expect(recusados.map((k) => id[k]).sort()).toEqual(itens.filter((i) => i.trava).map((i) => i.id).sort());
      expect(recusados).toEqual(['smash', 'molho', 'puro', 'cafe', 'chope']);
      const saiu = await notas();
      expect(saiu.map((n) => n.numero)).toEqual(ate(15));
      expect(new Set(saiu.map((n) => `${n.serie} ${n.status}`))).toEqual(new Set(['51 autorizada']));

      for (const k of ['puro', 'cafe', 'chope', 'caipi']) await corrigir(k);
      expect(await notas()).toEqual(saiu); // FR-13: a nota da caipirinha já saiu
      for (const k of ['puro', 'cafe', 'chope']) await emitir(comandas[k]);
      comandas.outraCaipi = await venderAgora('caipi');
      await emitir(comandas.outraCaipi);
      const depois = await notas();
      expect(depois.map((n) => n.numero)).toEqual(ate(19));
      expect(depois.slice(0, 15)).toEqual(saiu);
      const classe = (k: string) => /<cClassTrib>(\d+)</.exec(depois.find((n) => n.comanda === comandas[k]).xml)?.[1];
      expect([classe('caipi'), classe('outraCaipi')]).toEqual(['200047', '000001']);
    });
  });

  // ─── A nota de teste ───────────────────────────────────────────────────────────────────────────────────────────────────

  describe('a nota de teste (FR-8)', () => {
    const SENHA = 'Senha-Do-Certificado-9!';
    /** A REDE é a única coisa trocada por um dublê: o certificado, a assinatura, o XML e o banco são de verdade. */
    const sefaz = chamarSefaz as unknown as jest.Mock;
    const respondeu = (cStat: string, motivo: string, corpoXml: string) =>
      '<retEnviNFe versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe"><tpAmb>2</tpAmb><verAplic>TESTE</verAplic><cStat>104</cStat>' +
      '<xMotivo>Lote processado</xMotivo><cUF>33</cUF><protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><verAplic>TESTE</verAplic>' +
      `<chNFe>${/Id="NFe(\d{44})"/.exec(corpoXml)?.[1]}</chNFe><dhRecbto>2026-12-22T12:00:01-03:00</dhRecbto>` +
      `${cStat === '100' ? '<nProt>333260000000777</nProt>' : ''}<digVal>abc=</digVal><cStat>${cStat}</cStat><xMotivo>${motivo}</xMotivo>` +
      '</infProt></protNFe></retEnviNFe>';
    const autoriza = async ({ corpoXml }: any) => respondeu('100', 'Autorizado o uso da NF-e', corpoXml);
    /** A SEFAZ que só responde quando o teste manda. */
    const segurar = () => {
      let chegou!: () => void;
      let soltar!: () => void;
      const chegada = new Promise<void>((r) => (chegou = r));
      const espera = new Promise<void>((r) => (soltar = r));
      sefaz.mockImplementationOnce(async (p: any) => {
        chegou();
        await espera;
        return autoriza(p);
      });
      return { chegada, soltar };
    };
    const enviado = (n = 0): string => String(sefaz.mock.calls[n][0].corpoXml);
    const campo = (xml: string, nome: string) => new RegExp(`<${nome}>([^<]*)<`).exec(xml)?.[1];

    const certificado = () => {
      const k = forge.pki.rsa.generateKeyPair(1024);
      const c = forge.pki.createCertificate();
      c.publicKey = k.publicKey;
      c.serialNumber = '12fa9c';
      c.validity.notBefore = new Date(Date.now() - 86_400_000);
      c.validity.notAfter = new Date(Date.now() + 60 * 86_400_000);
      c.setSubject([{ name: 'commonName', value: `LANCHONETE DE TESTE LTDA:${CNPJ}` }]);
      c.setIssuer([{ name: 'commonName', value: 'AC DE TESTE' }]);
      c.sign(k.privateKey, forge.md.sha256.create());
      const pfx = forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(k.privateKey, [c], SENHA, { algorithm: '3des' })).getBytes();
      return Buffer.from(pfx, 'binary').toString('base64');
    };

    let teste: FiscalConferenciaNotaTesteService;
    const fazer = (u = paulo, onde = loja.centro, chave: string = randomUUID()) => teste.fazer(u, onde, { chave });
    const noCentro = () => teste.ler(paulo, loja.centro);
    const configurar = (campos: Record<string, unknown>) =>
      q(`update fiscal_config set ${Object.keys(campos).map((c, i) => `${c} = $${i + 2}`).join(', ')} where tenant_id = $1`, [T, ...Object.values(campos)]);
    /** O que ficou guardado de cada loja da T: a situação, a série e o número de teste, e quem está fazendo agora. */
    const guardado = async () =>
      Object.fromEntries((await q(
        `select u.nome, l.nota_teste_situacao as situacao, l.teste_serie as serie, l.teste_numero as numero, l.nota_teste ? 'emCurso' as em_curso
           from fiscal_conferencia_loja l join unidade u on u.id = l.unidade_id where l.tenant_id = $1`, [T],
      )).map((l) => [l.nome, [l.situacao, l.serie, l.numero, l.em_curso]]));
    /** A etiqueta da nota de teste em "A nota de 01/03/2027". */
    const etiquetas = async () =>
      Object.fromEntries((await conferencia.lojas(paulo, null)).lojas.map((l) => [l.nome, l.itens.find((i) => i.chave === 'nota_teste')?.rotulo]));

    beforeAll(async () => {
      process.env.SEGREDOS_CHAVE = randomBytes(32).toString('base64');
      const auditoria = new AuditoriaService(db);
      teste = new FiscalConferenciaNotaTesteService(db, new FiscalService(db, auditoria), relatorios, auditoria);
      await salvarCertificado(db, T, null, { pfxBase64: certificado(), senha: SENHA });
    });
    beforeEach(async () => {
      delete process.env.FISCAL_SIMULADO;
      await recomecar();
      await q('delete from fiscal_conferencia_loja where tenant_id = $1', [T]);
      await configurar({ ambiente: '2', info_fisco: null, ibscbs_aliquota: aliquota('RJ', '9.1375') });
      sefaz.mockReset();
      sefaz.mockImplementation(autoriza);
    });
    afterEach(() => jest.restoreAllMocks());

    it('antes da primeira, a tela mostra o que iria nela, sem gravar nem mandar nada', async () => {
      const t = await noCentro();
      expect(t).toMatchObject({
        loja: { id: loja.centro, nome: 'Centro' }, impede: null, ultima: { estado: 'nunca', vencida: false },
        total: { valorCentavos: 4_000, cbsCentavos: null, ibsCentavos: null, igual: null },
      });
      // Um de cada tipo, o mais vendido: feito na casa, revenda, revenda com o ICMS já pago e bebida alcoólica.
      expect(t.linhas.map((l) => [l.nome, l.quantidade, l.classificacao?.codigo, l.igual])).toEqual([
        ['X-burger da casa', 1, '200047', null], ['Energético 250 ml', 1, '200047', null], ['Refrigerante lata 350 ml', 1, '200047', null],
        ['Cerveja long neck 330 ml', 1, '200047', null],
      ]);
      expect(t.aliquota.map((a) => a.valor)).toEqual(['R$ 1.440.000,00', '4ª, no Anexo I', '9,1375%', '1,4008%', '0,0155%']);
      expect([await guardado(), sefaz.mock.calls.length, await trilha()]).toEqual([{}, 0, []]);
      expect(await etiquetas()).toEqual({ Barra: 'Falta', Centro: 'Falta' });
      doRoteiro('teste · nunca', t);
    });

    it('autorizada e com a conta conferida: passou, e nada da emissão de verdade mudou', async () => {
      const antes = await fiscalDeVerdade();
      const t = await fazer();
      expect(t.ultima).toMatchObject({ estado: 'passou', vencida: false, titulo: 'Passou na SEFAZ, e a conta bate nas 4 linhas', produto: null, onde: null });
      expect(t.linhas.map((l) => [l.valorCentavos, l.cbsCentavos, l.ibsCentavos, l.igual])).toEqual(Array(4).fill([1_000, 14, 0, true]));
      expect(t.total).toMatchObject({ valorCentavos: 4_000, cbsCentavos: 56, igual: true });

      // O que saiu: no ambiente de teste, na série só de teste, com os impostos novos em cada linha.
      const xml = enviado();
      expect([campo(xml, 'tpAmb'), campo(xml, 'serie'), campo(xml, 'nNF'), xml.match(/<IBSCBS>/g)?.length]).toEqual(['2', '889', '1', 4]);
      expect(sefaz.mock.calls.map(([p]) => [p.servico, /homologacao/.test(p.url)])).toEqual([['NFeAutorizacao4', true]]);

      expect(await fiscalDeVerdade()).toEqual(antes);
      expect(await guardado()).toEqual({ Centro: ['passou', 889, 1, false] });
      expect((await trilha()).map((l) => [l.acao, l.actor_id, l.detalhe])).toEqual([[
        'conferencia_nota_de_teste', paulo.colaboradorId,
        { loja: 'Centro', unidadeId: loja.centro, situacao: 'passou', cstat: '100', serie: 889, numero: 1 },
      ]]);
      expect(await etiquetas()).toEqual({ Barra: 'Falta', Centro: 'Passou' });
      expect(await noCentro()).toEqual(t);
      doRoteiro('teste · passou', t);
    });

    it('cada loja tem a série de teste dela, e larga a que uma nota de verdade passou a usar', async () => {
      await fazer();
      await fazer();
      await fazer(paulo, loja.barra);
      expect(await guardado()).toEqual({ Centro: ['passou', 889, 2, false], Barra: ['passou', 888, 1, false] });
      const usou = await inserir('fiscal_serie', { id: randomUUID(), tenant_id: T, unidade_id: loja.centro, origem: 'loja', serie: 889 });
      try {
        await fazer();
      } finally {
        await q('delete from fiscal_serie where id = $1', [usou]);
      }
      expect(await guardado()).toMatchObject({ Centro: ['passou', 887, 1, false], Barra: ['passou', 888, 1, false] });
      expect([campo(enviado(3), 'serie'), campo(enviado(3), 'nNF')]).toEqual(['887', '1']);
    });

    it('a mesma tentativa repetida devolve o que a primeira fez, sem mandar outra nota', async () => {
      const chave = randomUUID();
      const feito = await fazer(paulo, loja.centro, chave);
      expect(await fazer(pedro, loja.centro, chave.toUpperCase())).toEqual(feito);
      expect([sefaz.mock.calls.length, (await trilha()).length, await guardado()]).toEqual([1, 1, { Centro: ['passou', 889, 1, false] }]);
    });

    it('duas ao mesmo tempo na mesma loja: a segunda não sai, e a tela diz que está sendo feita', async () => {
      const { chegada, soltar } = segurar();
      const primeira = fazer();
      await chegada;
      await recusa(fazer(pedro), 'TESTE_EM_CURSO');
      expect((await teste.ler(pedro, loja.centro)).impede).toEqual({ texto: EM_CURSO, onde: null });
      expect((await teste.ler(pedro, loja.barra)).impede).toBeNull();
      soltar();
      expect((await primeira).ultima.estado).toBe('passou');
      expect([(await noCentro()).impede, sefaz.mock.calls.length]).toEqual([null, 1]);
    });

    it('a que passou da validade não escreve por cima da seguinte', async () => {
      const { chegada, soltar } = segurar();
      const lenta = fazer();
      await chegada;
      await q(`update fiscal_conferencia_loja set nota_teste = jsonb_set(nota_teste, '{emCurso,desde}', to_jsonb(now() - interval '3 minutes')) where unidade_id = $1`, [
        loja.centro,
      ]);
      const seguinte = await fazer(pedro);
      soltar();
      expect(await lenta).toEqual(seguinte);
      expect(await guardado()).toEqual({ Centro: ['passou', 889, 2, false] });
      expect((await trilha()).map((l) => [l.actor_id, l.detalhe.numero])).toEqual([[pedro.colaboradorId, 2]]);
    });

    it('o produto que a SEFAZ recusaria para a nota no Regem, sem gastar número; corrigido, ela sai', async () => {
      await q(`update produto set ncm = '2106' where id = $1`, [id.xburger]);
      const parou = await fazer();
      doRoteiro('teste · parou', parou);
      expect(parou.ultima).toMatchObject({
        estado: 'parou', titulo: 'O Regem parou antes de mandar', produto: { id: id.xburger, nome: 'X-burger da casa' }, onde: null,
        texto: 'X-burger da casa está com o NCM incompleto: a SEFAZ recusaria. Corrija o produto e teste de novo.',
      });
      expect([await guardado(), sefaz.mock.calls.length]).toEqual([{ Centro: ['parou', null, null, false] }, 0]);
      expect(await etiquetas()).toMatchObject({ Centro: 'Parou antes' });
      await q(`update produto set ncm = '2106.90.90' where id = $1`, [id.xburger]);
      expect((await fazer()).ultima.estado).toBe('passou');
      expect(await guardado()).toEqual({ Centro: ['passou', 889, 1, false] });
    });

    it('a recusa da SEFAZ aponta o produto, o silêncio nunca vira "passou", e o número usado não volta', async () => {
      sefaz.mockImplementationOnce(async ({ corpoXml }: any) => respondeu('999', 'Rejeicao: codigo invalido [nItem:2]', corpoXml));
      const recusada = await fazer();
      doRoteiro('teste · recusada', recusada);
      expect(recusada.ultima).toMatchObject({ estado: 'recusada', produto: { id: id.energ, nome: 'Energético 250 ml' }, texto: expect.stringContaining('codigo invalido') });
      expect(await guardado()).toEqual({ Centro: ['recusada', 889, 1, false] });
      sefaz.mockImplementationOnce(async () => {
        throw new SefazInalcancavel('tempo esgotado');
      });
      const calada = await fazer();
      doRoteiro('teste · sem resposta', calada);
      expect(calada.ultima).toMatchObject({ estado: 'sem_resposta', titulo: 'A SEFAZ não respondeu', produto: null });
      expect(calada.linhas.every((l) => l.cbsCentavos === null && l.igual === null)).toBe(true);
      expect(await etiquetas()).toMatchObject({ Centro: 'Sem resposta' });
      await fazer();
      expect(await guardado()).toEqual({ Centro: ['passou', 889, 3, false] });
    });

    it('a SEFAZ aceita e a conta não é a da regra oficial: não passou, e o suporte da DMS fica sabendo', async () => {
      const avisos = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      await configurar({ ibscbs_aliquota: { ...aliquota('RJ', '9.1375'), pCBSSN: '1.5000' } });
      const t = await fazer();
      doRoteiro('teste · a conta não bate', t);
      expect(t.ultima).toMatchObject({ estado: 'conta_nao_bate', titulo: 'A SEFAZ aceitou, mas a conta não bate' });
      expect(t.linhas.map((l) => l.igual)).toEqual([false, false, false, false]);
      expect(avisos.mock.calls.map(([m]) => /^NOTA DE TESTE: a SEFAZ aceitou e a conta não é/.test(String(m)))).toEqual([true]);
      expect(await etiquetas()).toMatchObject({ Centro: 'A conta não bate' });
    });

    it('na loja que já emite notas de verdade, o teste sai no ambiente de teste e ela continua em produção', async () => {
      await configurar({ ambiente: '1', info_fisco: 'FECP: nao incidente.' });
      const antes = await fiscalDeVerdade();
      expect((await fazer()).ultima.estado).toBe('passou');
      expect([campo(enviado(), 'tpAmb'), /homologacao/.test(sefaz.mock.calls[0][0].url)]).toEqual(['2', true]);
      expect(await fiscalDeVerdade()).toEqual(antes);
      expect(await q('select distinct ambiente from fiscal_config where tenant_id = $1', [T])).toEqual([{ ambiente: '1' }]);
    });

    it('mudou a receita dos 12 meses: a nota de teste pede para ser refeita', async () => {
      await fazer();
      await configurar({ ibscbs_aliquota: { ...aliquota('RJ', '9.1375'), rbt12: '1500000.00' } });
      const vencida = await noCentro();
      doRoteiro('teste · vencida', vencida);
      expect(vencida.ultima).toMatchObject({ estado: 'passou', vencida: true, titulo: 'Refaça a nota de teste', texto: expect.stringMatching(/mudou a receita dos 12 meses\.$/) });
      expect(await etiquetas()).toMatchObject({ Centro: 'Refaça' });
    });

    it('o que impede aparece antes do toque, e a porta recusa com a mesma frase', async () => {
      await configurar({ ibscbs_aliquota: null });
      const impedida = await noCentro();
      doRoteiro('teste · impedida', impedida);
      const { impede } = impedida;
      expect(impede).toEqual({ texto: expect.stringMatching(/^Falta a receita dos 12 meses/), onde: CONFIGURACAO });
      await expect(fazer()).rejects.toMatchObject({ response: { code: 'TESTE_IMPEDIDO', message: impede!.texto } });
      await expect(fazer(tadeu, loja.maceio)).rejects.toMatchObject({ response: { code: 'TESTE_IMPEDIDO', message: 'O teste é da nota do Simples Nacional.' } });
      expect([await guardado(), sefaz.mock.calls.length, await trilha()]).toEqual([{}, 0, []]);
    });

    it('só o presidente, só na empresa dele, e só com a chave ligada', async () => {
      for (const tentar of [() => teste.ler(gerson, loja.centro), () => fazer(gerson)]) await recusa(tentar(), 'SO_PRESIDENTE');
      for (const tentar of [() => teste.ler(tadeu, loja.centro), () => fazer(tadeu), () => teste.ler(paulo, 'centro')]) await recusa(tentar(), 'LOJA_NAO_ENCONTRADA');
      for (const corpo of [{}, null, { chave: 'abc' }, { chave: randomUUID(), ambiente: '1' }]) await recusa(teste.fazer(paulo, loja.centro, corpo), 'CORPO_INVALIDO');
      delete process.env.FISCAL_CONFERENCIA;
      try {
        for (const tentar of [noCentro, () => fazer()]) await recusa(tentar(), 'CONFERENCIA_INDISPONIVEL');
      } finally {
        process.env.FISCAL_CONFERENCIA = '1';
      }
      expect([await guardado(), sefaz.mock.calls.length, await trilha()]).toEqual([{}, 0, []]);
    });

    it('um erro que ninguém previu não deixa a loja esperando a vez', async () => {
      const caiu = { emitirNotaDeTeste: async () => Promise.reject(new Error('caiu no meio')) } as any;
      const quebrado = new FiscalConferenciaNotaTesteService(db, caiu, relatorios, new AuditoriaService(db));
      await expect(quebrado.fazer(paulo, loja.centro, { chave: randomUUID() })).rejects.toThrow('caiu no meio');
      expect((await noCentro()).impede).toBeNull();
      expect((await fazer()).ultima.estado).toBe('passou');
    });
  });

  // ─── Por dentro × por fora ─────────────────────────────────────────────────────────────────────────────────────────────

  describe('por dentro × por fora (FR-7)', () => {
    let conta: FiscalConferenciaDentroForaService;
    /** A loja de teste vende desde ontem: a média de um mês sai de um dia. */
    const noMes = (centavos: number) => naMediaDoMes(centavos, 1);
    const ontem = () => somarDias(hoje(), -1);
    const pronta = async (u = paulo, unidade: string | null = null): Promise<any> => {
      const d = await conta.ler(u, unidade);
      expect(d).toMatchObject({ situacao: 'pronta' });
      return d;
    };
    const numero = (d: any, chave: string) => d.numeros.find((n: any) => n.chave === chave);
    /** As tabelas de outras frentes que a conta lê: o banco do CI é o da loja, sem as que são só da nuvem. */
    const criarSeFaltar = async (arq: string, tabela: string) => {
      const [{ existe }] = await q(`select to_regclass(current_schema() || '.' || $1) is not null as existe`, [tabela]);
      if (!existe) await aplicar(arq);
    };

    beforeAll(async () => {
      await criarSeFaltar('492_mister_dado_informado.sql', 'mister_dado_informado');
      await criarSeFaltar('499_banco_e_repasses.sql', 'banco_lancamento');
      await criarSeFaltar('549_99_repasses_pela_api.sql', 'repasse_99_pedido');
      conta = new FiscalConferenciaDentroForaService(db, relatorios);
    });
    beforeEach(recomecar);

    it('a conta é da empresa inteira, aberta por qualquer loja, e a venda é a do relatório', async () => {
      const antes = [await guardadoEm(T), await fiscalDeVerdade()];
      const d = await pronta(paulo, loja.centro);
      const { inicio, fim } = periodoDaConta(hoje());
      const oficial = (await relatorios.linhasDaVendaOficial(T, inicio, fim, null)).reduce((s, l) => s + Math.round(Number(l.fat) * 100), 0);
      const [casa, alcool, revenda] = ['casa', 'alcool', 'revenda'].map((k) => numero(d, k).centavos);
      expect([casa + alcool + revenda, d.dentro.linhas[0].centavos]).toEqual([noMes(oficial), noMes(oficial)]);
      expect([casa, alcool, revenda].every((v) => v > 0)).toBe(true);
      expect(d).toMatchObject({
        quem: 'As duas lojas', periodo: `média de um mês, com as vendas de ${ontem().split('-').reverse().join('/')}`,
        contador: { nome: CONTADOR, temWhatsapp: true, onde: null }, whatsapp: expect.stringMatching(/^https:\/\/wa\.me\/5521999990001\?text=/),
      });
      expect([await pronta(paulo, loja.barra), await pronta()]).toEqual([d, d]);
      expect([await guardadoEm(T), await fiscalDeVerdade()]).toEqual(antes); // só lê
    });

    it('uma empresa não entra na conta da outra, e cada CNPJ faz a sua', async () => {
      const d = await pronta(tadeu, loja.aracaju);
      expect([d.quem, d.dentro.linhas[0].centavos, d.dentro.linhas[1].detalhe]).toEqual(['Aracaju', noMes(100_000), '8,0000% da venda']);
      expect(await conta.ler(tadeu, loja.maceio)).toMatchObject({ situacao: 'nao_se_aplica', titulo: 'Esta conta é do Simples Nacional' });
      await recusa(conta.planilha(tadeu, loja.maceio), 'SEM_CONTA');
      await recusa(conta.ler(tadeu, loja.centro), 'LOJA_NAO_ENCONTRADA');
      for (const tentar of [() => conta.ler(gerson, loja.centro), () => conta.planilha(gerson, loja.centro)]) await recusa(tentar(), 'SO_PRESIDENTE');
    });

    it('sem a receita dos 12 meses a conta não sai, e a tela diz onde informar', async () => {
      const comAReceita = (await q('select id, ibscbs_aliquota as aliquota from fiscal_config where tenant_id = $1', [T]))[0];
      const gravar = (valor: unknown) => q('update fiscal_config set ibscbs_aliquota = $2 where id = $1', [comAReceita.id, valor]);
      await gravar(null);
      try {
        const d = await conta.ler(paulo, null);
        doRoteiro('conta · falta a receita', d);
        expect(d).toMatchObject({ situacao: 'falta_receita', onde: CONFIGURACAO });
      } finally {
        await gravar(comAReceita.aliquota);
      }
      await pronta();
    });

    it('as compras: o que foi recebido, com a correção da nota, e só até ontem', async () => {
      const item_id = await inserir('item_estoque', { tenant_id: T, nome: 'Farinha de teste', unidade_medida: 'kg', custo_medio: 7 });
      await inserir('item_estoque_unidade', { id: randomUUID(), tenant_id: T, item_id, unidade_id: loja.centro, custo_medio: 2 });
      const entrou = (m: Record<string, unknown>) =>
        inserir('movimento_estoque', { tenant_id: T, item_id, unidade_id: loja.centro, tipo: 'entrada', motivo: 'recebimento', data: ontem(), ...m });
      try {
        const nota = await entrou({ quantidade: 10, custo_unitario: 4 });
        await entrou({ quantidade: -10, custo_unitario: 4, motivo: 'Embalagem errada', ref_tipo: 'correcao_estorno', ref_id: nota, corrige_id: nota });
        await entrou({ quantidade: 2, custo_unitario: 15, motivo: 'Embalagem errada', ref_tipo: 'correcao', ref_id: nota, corrige_id: nota }); // R$ 30,00
        await entrou({ quantidade: 5, motivo: 'compra' }); // sem custo na linha: o da loja, R$ 2,00 → R$ 10,00
        await entrou({ quantidade: 3, custo_unitario: 100, motivo: 'ajuste' });
        await entrou({ quantidade: 3, custo_unitario: 100, tipo: 'saida', motivo: 'venda' });
        await entrou({ quantidade: 3, custo_unitario: 100, data: hoje() });
        const d = await pronta();
        expect(numero(d, 'compras').centavos).toBe(noMes(4_000));
        expect(d.fora.todas.linhas.at(-1).centavos).toBe(-impostoPorFora(noMes(4_000), CHEIA));
        await entrou({ quantidade: 7_000, custo_unitario: 4 }); // uma compra do tamanho da venda: na tela, cada crédito dá um total
        doRoteiro('conta', await pronta());
      } finally {
        for (const tabela of ['movimento_estoque', 'item_estoque_unidade']) await q(`delete from ${tabela} where item_id = $1`, [item_id]);
        await q('delete from item_estoque where id = $1', [item_id]);
      }
      expect(numero(await pronta(), 'compras').centavos).toBe(0);
    });

    it('a comissão da 99: a que ela cobrou, menos a que devolveu; sem repasse no período, a conta diz que não sabe', async () => {
      const ligacao = await inserir('integracao', { tenant_id: T, unidade_id: loja.centro, canal: '99food', ativo: true });
      const repasse = (m: Record<string, unknown>) =>
        inserir('repasse_99_pedido', { tenant_id: T, unidade_id: loja.centro, chave: randomUUID(), tipo: 1, ocorrido_em: ontemAoMeioDia(), repasse_centavos: 0, ...m });
      try {
        const semRepasse = await pronta();
        expect(numero(semRepasse, 'aplicativos')).toMatchObject({ centavos: null, deOnde: 'A da 99 ainda não chegou neste período.' });
        expect(semRepasse.naoSabe.some((x: string) => x.startsWith('A comissão da 99, que também sai da base.'))).toBe(true);
        await repasse({ comissao_centavos: -3_000, comissao_subsidio_centavos: 500, logistica_centavos: -800, taxa_pagamento_centavos: -200 });
        await repasse({ tipo: 2, comissao_centavos: 1_000 }); // o pedido estornado: a comissão volta
        await repasse({ comissao_centavos: -9_999, ocorrido_em: new Date() }); // de hoje
        const d = await pronta();
        expect(numero(d, 'aplicativos')).toMatchObject({ centavos: noMes(2_300), deOnde: 'A comissão e a entrega que a 99 cobrou.' });
        expect(d.fora.todas.linhas[1]).toMatchObject({
          detalhe: '6,30%, sem a comissão do aplicativo', centavos: impostoPorFora(numero(d, 'casa').centavos - noMes(2_300), DE_RESTAURANTE),
        });
      } finally {
        await q('delete from repasse_99_pedido where tenant_id = $1', [T]);
        await q('delete from integracao where id = $1', [ligacao]);
      }
      expect(numero(await pronta(), 'aplicativos')).toBeUndefined();
    });

    it('a folha: a que saiu do caixa ou, se houver, a informada ao Mister; e ela não muda a conta', async () => {
      const semFolha = await pronta();
      expect(numero(semFolha, 'folha')).toMatchObject({ centavos: null, deOnde: 'Ainda sem lançamento de folha no Regem.' });
      const saida = (categoria: string, valor: number) =>
        inserir('lancamento_caixa', { tenant_id: T, unidade_id: loja.centro, tipo: 'saida', valor, data: ontem(), categoria });
      await saida('Folha de pagamento', 50);
      await saida('Fornecedor', 80);
      const lancada = await pronta();
      expect(numero(lancada, 'folha')).toMatchObject({ centavos: noMes(5_000), deOnde: 'As saídas do caixa lançadas como folha ou salário.' });
      await inserir('mister_dado_informado', {
        tenant_id: T, tipo: 'folha_mensal', valor_centavos: 1_234_500, data_referencia: ontem(), informado_por: paulo.colaboradorId, chave: randomUUID(),
      });
      const informada = await pronta();
      expect(numero(informada, 'folha')).toMatchObject({ centavos: 1_234_500, deOnde: expect.stringMatching(/^A folha informada ao Mister em \d\d\/\d\d\/\d{4}\.$/) });
      expect([lancada.fora, informada.fora]).toEqual([semFolha.fora, semFolha.fora]);
    });

    it('a planilha leva a mesma conta', async () => {
      const d = await pronta();
      const { arquivo, bytes } = await conta.planilha(paulo, null);
      expect(arquivo).toBe(`por-dentro-e-por-fora-${hoje()}.xlsx`);
      const total = lerXlsx(bytes).find((l) => l[0] === 'Por dentro, no DAS' && l[1] === 'Total');
      expect(Math.round(Number(total?.[3]) * 100)).toBe(d.dentro.totalCentavos);
    });
  });
});
