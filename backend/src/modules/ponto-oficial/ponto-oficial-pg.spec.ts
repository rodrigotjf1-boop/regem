import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Reflector } from '@nestjs/core';
import * as schema from '../../db/schema';
import { comTravaDaEmpresa, migrationJaCriada, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { somarDias } from '../../common/data';
import { ROLES_KEY } from '../../auth/roles.decorator';
import { cnpjDeTeste, cpfDeTeste } from '../esocial/esocial-exemplo-spec';
import { reservarChamada, TETO_DO_CALCULO_POR_HORA } from './cota';
import { hojeEOntem } from './dados';
import { PontoOficialLeitorService } from './ponto-oficial-leitor.service';
import { PontoOficialLeituraService } from './ponto-oficial-leitura.service';
import { PontoOficialLigacaoService } from './ponto-oficial-ligacao.service';
import { PontoOficialConsultaService } from './ponto-oficial-consulta.service';
import { PontoOficialConsoleService } from './ponto-oficial-console.service';
import { PontoOficialController } from './ponto-oficial.controller';
import { SecullumCliente } from './secullum-cliente';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PONTO OFICIAL PELA SECULLUM (fase P1, mig 588) contra Postgres de verdade e uma Secullum FALSA local (um servidor HTTP neste
// teste, apontado por SECULLUM_AUTENTICADOR_URL e SECULLUM_API_URL — nenhuma chamada sai da máquina): a ligação só do
// presidente (a senha errada não grava nada; a loja casa pelo CNPJ no servidor; o "ciente"), a leitura (as batidas em duas
// páginas e relidas SEM dobrar, os cartões, a noite e o cálculo), o teto de 100 chamadas por hora (na corrida e na fila), "não
// li" ≠ "não bateu" (o cartão `nao_lido`, a pessoa "sem leitura"), o contrato da contratação, as consultas (o CPF sempre
// mascarado; o gerente só a loja dele), outra empresa (dois bancos, os dados separados), a senha que muda (precisa religar na
// 1ª recusa, suspensa na 3ª, religar volta), desligar e o console (só contagens). As tabelas são @cloud-only: a spec aplica a
// cadeia com a trava da empresa (ERR-329, ERR-377). Nenhum dado real: CPFs e CNPJs gerados com os dígitos certos.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('ponto-oficial-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);
const MIG = (arq: string) => join(__dirname, '../../../../database/migrations', arq);

// O fuso das lojas do teste: onde agora é meio-dia (o turno das 09:00 já começou e o das 18:00 ainda não, em qualquer hora do CI).
const DESLOC = 12 - new Date().getUTCHours();
const FUSO = DESLOC === 0 ? 'Etc/GMT' : DESLOC > 0 ? `Etc/GMT-${DESLOC}` : `Etc/GMT+${-DESLOC}`;
const dois = (n: number) => String(n).padStart(2, '0');
const hhmm = (m: number) => `${dois(Math.floor(m / 60))}:${dois(m % 60)}`;
const formatado = (c: string) => `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}`;
const base8 = () => String(10_000_000 + Math.floor(Math.random() * 89_999_999));

interface Conta {
  senha: string;
  bancos: number[];
}

// Força o cruzamento (V98): segura o COMMIT de cada transação que sai do `pool.connect` até `n` chegarem (ou o prazo). Sem a
// trava do banco na reserva, as `n` já contaram as mesmas vagas quando a primeira confirma — o defeito aparece sempre; com a
// trava, a 2ª espera a 1ª no banco, e o prazo solta a 1ª.
function segurarOsCommits(p: Pool, n: number, prazoMs = 1500): () => void {
  let chegaram = 0;
  let soltar!: () => void;
  const solta = new Promise<void>((resolver) => (soltar = resolver));
  const prazo = setTimeout(soltar, prazoMs);
  const conectar = p.connect;
  (p as any).connect = function (...args: any[]) {
    if (typeof args[0] === 'function') return (conectar as any).apply(p, args);
    return (conectar as any).apply(p, args).then((cliente: any) => {
      if (!cliente.__segurado) {
        cliente.__segurado = true;
        const consultar = cliente.query;
        cliente.query = async function (...qa: any[]) {
          const texto = typeof qa[0] === 'string' ? qa[0] : String(qa[0]?.text ?? '');
          if (/^\s*commit/i.test(texto)) {
            if (++chegaram >= n) soltar();
            await solta;
          }
          return consultar.apply(cliente, qa);
        };
      }
      return cliente;
    });
  };
  return () => {
    clearTimeout(prazo);
    soltar();
    (p as any).connect = conectar;
  };
}

descrever('ponto oficial pela Secullum · ligação, leitura, teto, consultas e contrato (Postgres + Secullum falsa)', () => {
  let pool: Pool;
  let db: any;
  let servidor: Server;
  let leitor: PontoOficialLeitorService;
  let ligacao: PontoOficialLigacaoService;
  let consulta: PontoOficialConsultaService;
  let leitura: PontoOficialLeituraService;
  let consoleSvc: PontoOficialConsoleService;
  const auditoria: any[] = [];
  const respostas: any[] = [];
  const T = randomUUID(); // a "Burger da Praça": duas lojas, a Centro com a Secullum
  const T2 = randomUUID(); // a "Outra Lanchonete": uma loja, o usuário vê dois bancos
  const B1 = 70_000 + Math.floor(Math.random() * 20_000); // os bancos desta rodada (o teto por hora é por banco)
  const B2 = B1 + 1;
  const B3 = B1 + 2;
  const CNPJ_A = cnpjDeTeste(`${base8()}0001`);
  const CNPJ_B = cnpjDeTeste(`${base8()}0001`);
  const CNPJ_FORA = cnpjDeTeste(`${base8()}0001`);
  const CNPJ_T2 = cnpjDeTeste(`${base8()}0001`);
  const SENHA = 'Senha-Certa-1';
  const SENHA_T2 = 'Outra-Certa-2';
  const SENHA_NOVA = 'Trocada-3';
  const cpf: Record<string, string> = {};
  ['ana', 'bruno', 'carla', 'davi', 'eva', 'fabio', 'gil', 'kiko', 'pagina', 'ze', 'ivo', 'lia'].forEach((n, i) => {
    cpf[n] = cpfDeTeste(`${3 + (i % 6)}${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}${i % 10}`);
  });
  const id: Record<string, string> = {};
  let lojaA = '';
  let lojaB = '';
  let lojaT2 = '';
  let hoje = '';
  let ontem = '';

  const fake = {
    contas: new Map<string, Conta>(),
    tokens: new Map<string, string>(),
    nomes: new Map<number, string>(),
    empresas: new Map<number, any[]>(),
    funcionarios: new Map<number, any[]>(),
    fonte: new Map<number, any[]>(),
    cartoes: new Map<number, any[]>(),
    calculos: [] as Array<{ banco: number; cpf: string; de: string; ate: string }>,
    paginasDaFonte: [] as Array<{ banco: number; de: number }>,
  };

  const q = async (texto: string, params: unknown[] = []) => (await pool.query(texto, params)).rows as any[];
  const aplicar = (arq: string) =>
    repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        const r: any = (await migrationJaCriada(c, arq)) ? { pulada: true } : await c.query(comTravaDaEmpresa(readFileSync(MIG(arq), 'utf8')));
        await c.query('commit');
        return r;
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    });
  const usuario = (categoria: string, colaboradorId: string, tenantId = T) => ({ tenantId, colaboradorId, categoria, nome: 'Teste' }) as any;
  const pres = () => usuario('presidente', id.rafael);
  const presT2 = () => usuario('presidente', id.marta, T2);
  const ger = () => usuario('gerente', id.joana);
  const guardar = <X>(x: X): X => {
    respostas.push(x);
    return x;
  };
  const erroDe = async (p: Promise<unknown>) => {
    try {
      guardar(await p);
      return 'passou';
    } catch (e: any) {
      const r = e?.getResponse?.();
      return { status: e?.getStatus?.() ?? 'sem status', message: String(r?.message ?? e?.message) };
    }
  };
  const vencerLeitura = (t: string) =>
    q(`update secullum_ligacao set proxima_leitura_em = clock_timestamp() - interval '1 second', cartoes_lidos_em = null where tenant_id = $1`, [t]);
  const vencerTentativa = (t: string) =>
    q(`update secullum_ligacao set proxima_tentativa_em = clock_timestamp() - interval '1 second', proxima_leitura_em = clock_timestamp() - interval '1 second' where tenant_id = $1`, [t]);
  const lig = async (t: string) => (await q(`select * from secullum_ligacao where tenant_id = $1`, [t]))[0];

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM (V44)
    process.env.SEGREDOS_CHAVE = Buffer.alloc(32, 9).toString('base64'); // a chave de segredos do teste (nunca a real)
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
    for (const arq of [
      '123_distribuicao_auth.sql',
      '389_vagas_e_candidatos.sql',
      '397_candidato_distancia.sql',
      '427_candidato_confirmacao.sql',
      '430_vaga_abertura.sql',
      '576_colaborador_dados_pessoais.sql',
      '580_pre_entrevista.sql',
      '581_vaga_clt.sql',
      '583_admissao.sql',
      '584_contrato.sql',
      '585_esocial.sql',
      '588_ponto_secullum.sql',
    ])
      await aplicar(arq);

    ({ hoje, ontem } = hojeEOntem(FUSO));

    // ── A Secullum falsa ──
    fake.nomes.set(B1, 'Burger da Praça').set(B2, 'Outra Lanchonete').set(B3, 'Outra Lanchonete (teste)');
    fake.contas.set('rh@burger.test', { senha: SENHA, bancos: [B1] });
    fake.contas.set('rh@outra.test', { senha: SENHA_T2, bancos: [B2, B3] });
    fake.contas.set('sem@banco.test', { senha: 'Sem-Banco-4', bancos: [] });
    fake.contas.set('outro@outra.test', { senha: 'Outro-5', bancos: [B3] });
    fake.empresas.set(B1, [
      { Documento: CNPJ_A, Nome: 'BURGER DA PRACA CENTRO', UtilizaRepC: true, Desativada: false },
      { Documento: CNPJ_FORA, Nome: 'OUTRA EMPRESA DA CONTA', UtilizaRepC: true, Desativada: false },
    ]);
    fake.empresas.set(B2, [{ Documento: CNPJ_T2, Nome: 'OUTRA LANCHONETE', UtilizaRepP: true }]);
    fake.empresas.set(B3, []);
    const f = (Id: number, Nome: string, Cpf: string, doc: string, extra: any = {}) => ({
      Id,
      Nome,
      Cpf,
      NumeroPis: '12345678901',
      EmpresaCnpjCpf: doc,
      Admissao: '2025-01-10T00:00:00',
      Demissao: null,
      ...extra,
    });
    fake.funcionarios.set(B1, [
      f(1, 'ANA LIMA', formatado(cpf.ana), CNPJ_A),
      f(2, 'BRUNO COSTA', cpf.bruno, CNPJ_A, { NumeroPis: '' }),
      f(3, 'CARLA DIAS', cpf.carla, CNPJ_A),
      f(4, 'DAVI ROCHA', cpf.davi, CNPJ_A),
      f(5, 'EVA MELO', cpf.eva, CNPJ_A),
      f(6, 'FABIO REIS', cpf.fabio, CNPJ_A),
      f(7, 'PAGINA TESTE', cpf.pagina, CNPJ_A),
      f(8, 'ZE DE FORA', cpf.ze, CNPJ_FORA),
      f(9, 'KIKO SAIU', cpf.kiko, CNPJ_A, { Demissao: `${somarDias(hoje, -10)}T00:00:00` }),
    ]);
    fake.funcionarios.set(B2, [f(1, 'LIA SOUZA', cpf.lia, CNPJ_T2)]);
    const b = (Id: number, FuncionarioId: number, c: string, Data: string, Hora: string) => ({
      Id,
      FuncionarioId,
      FuncionarioCpf: c,
      EquipamentoId: 1,
      Data: `${Data}T00:00:00`,
      Hora,
      Tipo: 0,
      Origem: 1,
    });
    const fonte1: any[] = [];
    for (let i = 1; i <= 5050; i++) fonte1.push(b(i, 7, cpf.pagina, somarDias(hoje, -3), hhmm(i % 1440)));
    fonte1.push(
      b(6001, 1, cpf.ana, hoje, '09:02'),
      b(6002, 2, cpf.bruno, hoje, '09:20'),
      b(6003, 5, cpf.eva, hoje, '10:00'),
      b(6004, 8, cpf.ze, hoje, '09:00'), // de outra empresa da conta: nunca guardada
      b(6005, 1, cpf.ana, somarDias(hoje, -80), '09:00'), // passou dos 70 dias
    );
    fake.fonte.set(B1, fonte1);
    fake.fonte.set(B2, [b(10, 1, cpf.lia, hoje, '09:00')]);
    fake.cartoes.set(B1, [
      { FuncionarioId: 1, Data: `${ontem}T00:00:00`, Entrada1: '09:00', Saida1: '13:00', Entrada2: '14:00', Saida2: '17:00' },
      { FuncionarioId: 1, Data: `${hoje}T00:00:00`, Entrada1: '09:02', Saida1: '11:00', Entrada2: '11:30' },
      { FuncionarioId: 2, Data: `${hoje}T00:00:00`, Entrada1: '09:20' },
    ]);
    fake.cartoes.set(B2, [{ FuncionarioId: 1, Data: `${hoje}T00:00:00`, Entrada1: '09:00' }]);

    servidor = createServer(async (req, res) => {
      const u = new URL(req.url ?? '/', 'http://secullum.falsa');
      let corpo = '';
      for await (const parte of req) corpo += parte;
      const responder = (status: number, j: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(j));
      };
      if (u.pathname === '/auth/Token' && req.method === 'POST') {
        const form = new URLSearchParams(corpo);
        const conta = fake.contas.get(form.get('username') ?? '');
        if (!conta || conta.senha !== form.get('password') || form.get('client_id') !== '3') return responder(400, { error: 'invalid_grant' });
        const token = `tok-${randomUUID()}`;
        fake.tokens.set(token, form.get('username') as string);
        return responder(200, { access_token: token, token_type: 'bearer', expires_in: 3600 });
      }
      const email = fake.tokens.get(String(req.headers.authorization ?? '').replace(/^Bearer\s+/, ''));
      const conta = email ? fake.contas.get(email) : undefined;
      if (!conta) return responder(401, { message: 'Authorization has been denied for this request.' });
      if (u.pathname === '/auth/ContasSecullumExterno/ListarBancos/')
        return responder(200, conta.bancos.map((x) => ({ id: x, nome: fake.nomes.get(x), clienteId: 3, dataExclusao: null })));
      const banco = Number(req.headers['secullumidbancoselecionado']);
      if (!conta.bancos.includes(banco)) return responder(401, { message: 'banco não liberado' });
      const caminho = u.pathname.replace(/^\/IntegracaoExterna\//, '');
      if (caminho === 'Empresas') return responder(200, fake.empresas.get(banco) ?? []);
      if (caminho === 'Funcionarios') return responder(200, fake.funcionarios.get(banco) ?? []);
      if (caminho === 'FonteDados/APartirDoId') {
        const de = Number(u.searchParams.get('fonteDadosId'));
        fake.paginasDaFonte.push({ banco, de });
        return responder(200, (fake.fonte.get(banco) ?? []).filter((r) => r.Id >= de).sort((x, y) => x.Id - y.Id).slice(0, 5000));
      }
      if (caminho === 'Batidas') {
        const de = u.searchParams.get('DataInicio') as string;
        const ate = u.searchParams.get('DataFim') as string;
        const docDe = new Map((fake.funcionarios.get(banco) ?? []).map((x) => [x.Id, x.EmpresaCnpjCpf]));
        return responder(
          200,
          (fake.cartoes.get(banco) ?? []).filter((c) => c.Data.slice(0, 10) >= de && c.Data.slice(0, 10) <= ate && docDe.get(c.FuncionarioId) === u.searchParams.get('EmpresaDocumento')),
        );
      }
      if (caminho === 'Calcular' && req.method === 'POST') {
        const p = JSON.parse(corpo);
        fake.calculos.push({ banco, cpf: p.FuncionarioCpf, de: p.DataInicial, ate: p.DataFinal });
        const linhas: any[] = [];
        for (let d = p.DataInicial; d <= p.DataFinal; d = somarDias(d, 1)) linhas.push({ Key: `${d}T00:00:00`, Value: ['08:00', '01:00', '00:30'] });
        const n = linhas.length;
        return responder(200, { Colunas: ['Normais', 'Not.', 'Ex50%'], Linhas: linhas, Totais: [hhmm(n * 480), hhmm(n * 60), hhmm(n * 30)] });
      }
      return responder(404, { message: 'rota desconhecida' });
    });
    await new Promise<void>((ok) => servidor.listen(0, '127.0.0.1', () => ok()));
    const porta = (servidor.address() as AddressInfo).port;
    process.env.SECULLUM_AUTENTICADOR_URL = `http://127.0.0.1:${porta}/auth`;
    process.env.SECULLUM_API_URL = `http://127.0.0.1:${porta}`;

    const registrar = {
      registrar: async (e: any) => void auditoria.push(e),
      registrarNaTransacao: async (_tx: any, e: any) => void auditoria.push(e),
    } as any;
    const cliente = new SecullumCliente();
    leitor = new PontoOficialLeitorService(db, cliente);
    ligacao = new PontoOficialLigacaoService(db, cliente, registrar);
    consulta = new PontoOficialConsultaService(db);
    leitura = new PontoOficialLeituraService(db);
    consoleSvc = new PontoOficialConsoleService(db);

    // ── O Regem ──
    await q(`insert into empresa (id, nome) values ($1, 'Burger da Praça'), ($2, 'Outra Lanchonete')`, [T, T2]);
    await q(`update empresa set cnpj = $2 where id = $1`, [T2, CNPJ_T2]);
    [{ id: lojaA }] = await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Centro', $2) returning id`, [T, FUSO]);
    [{ id: lojaB }] = await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Bairro', $2) returning id`, [T, FUSO]);
    [{ id: lojaT2 }] = await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Única', $2) returning id`, [T2, FUSO]);
    await q(`insert into esocial_estabelecimento (tenant_id, unidade_id, cnpj) values ($1, $2, $3), ($1, $4, $5)`, [T, lojaA, CNPJ_A, lojaB, CNPJ_B]);
    const colab = async (t: string, chave: string, nome: string, loja: string, c?: string) => {
      const [{ id: novo }] = await q(`insert into colaborador (tenant_id, nome, unidade_id) values ($1, $2, $3) returning id`, [t, nome, loja]);
      id[chave] = String(novo);
      if (c) await q(`insert into colaborador_dados_pessoais (colaborador_id, tenant_id, cpf) values ($1, $2, $3)`, [novo, t, c]);
    };
    await colab(T, 'rafael', 'Rafael Mota', lojaA);
    await colab(T, 'ana', 'Ana Lima', lojaA, cpf.ana);
    await colab(T, 'bruno', 'Bruno Costa', lojaA, cpf.bruno);
    await colab(T, 'carla', 'Carla Dias', lojaA, cpf.carla);
    await colab(T, 'davi', 'Davi Rocha', lojaA, cpf.davi);
    await colab(T, 'eva', 'Eva Melo', lojaA, cpf.eva);
    await colab(T, 'fabio', 'Fabio Reis', lojaA, cpf.fabio);
    await colab(T, 'gil', 'Gil Nunes', lojaA, cpf.gil);
    await colab(T, 'hugo', 'Hugo Sem CPF', lojaA);
    await colab(T, 'joana', 'Joana Prado', lojaB);
    await colab(T, 'ivo', 'Ivo do Bairro', lojaB, cpf.ivo);
    await colab(T2, 'marta', 'Marta Reis', lojaT2);
    await colab(T2, 'lia', 'Lia Souza', lojaT2, cpf.lia);

    // A escala de hoje da loja Centro (no fuso de meio-dia): o turno das 09:00 e o das 18:00; e a Carla ontem.
    const [{ id: setor }] = await q(`insert into setor (tenant_id, unidade_id, nome) values ($1, $2, 'Cozinha') returning id`, [T, lojaA]);
    const [{ id: funcao }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Auxiliar PO', 'execucao') returning id`, [T]);
    const [{ id: manha }] = await q(
      `insert into turno (tenant_id, unidade_id, nome, hora_inicio, hora_fim) values ($1, $2, 'Manhã PO', '09:00', '17:00') returning id`,
      [T, lojaA],
    );
    const [{ id: noite }] = await q(
      `insert into turno (tenant_id, unidade_id, nome, hora_inicio, hora_fim) values ($1, $2, 'Noite PO', '18:00', '22:00') returning id`,
      [T, lojaA],
    );
    let n = 0;
    const escalar = async (quem: string, turno: string, data: string) => {
      const [{ id: et }] = await q(
        `insert into etiqueta (tenant_id, unidade_id, setor_id, funcao_id, sigla, contador) values ($1, $2, $3, $4, 'PO', $5) returning id`,
        [T, lojaA, setor, funcao, ++n],
      );
      await q(`insert into escala_alocacao (tenant_id, unidade_id, data, turno_id, etiqueta_id, colaborador_id) values ($1, $2, $3, $4, $5, $6)`, [
        T,
        lojaA,
        data,
        turno,
        et,
        id[quem],
      ]);
    };
    await escalar('ana', manha, hoje);
    await escalar('bruno', manha, hoje);
    await escalar('carla', manha, hoje);
    await escalar('carla', manha, ontem);
    await escalar('davi', noite, hoje);
  });

  afterAll(async () => {
    await new Promise<void>((ok) => (servidor ? servidor.close(() => ok()) : ok()));
    if (pool) {
      await q(`delete from secullum_chamada where tenant_id = any($1::uuid[])`, [[T, T2]]).catch(() => {});
      await pool.end();
    }
  });

  it('só o presidente liga, religa, desliga, escolhe o banco e as lojas (403); as rotas pedem o presidente', async () => {
    const corpo = { email: 'rh@burger.test', senha: SENHA };
    for (const p of [
      ligacao.ligar(ger(), corpo),
      ligacao.religar(ger(), corpo),
      ligacao.desligar(ger(), {}),
      ligacao.escolherBanco(ger(), { bancoId: B1 }),
      ligacao.gravarLojas(ger(), { lojas: [{ unidadeId: lojaA, usar: true, tipoRelogio: 'rep_c_1510' }], ciente: true }),
      ligacao.lojasDaLigacao(ger()),
    ])
      expect(await erroDe(p)).toEqual({ status: 403, message: 'Só o presidente liga, religa ou desliga a Secullum.' });
    const r = new Reflector();
    for (const m of ['ligar', 'banco', 'lojas', 'religar', 'desligar', 'lojasDaLigacao'] as const)
      expect(r.get(ROLES_KEY, (PontoOficialController.prototype as any)[m])).toEqual(['presidente']);
    expect(r.get(ROLES_KEY, PontoOficialController)).toEqual(['presidente', 'gerente']);
    expect(await lig(T)).toBeUndefined();
  });

  it('a senha errada é recusada sem gravar nada; campo a mais e usuário sem banco também', async () => {
    expect(await erroDe(ligacao.ligar(pres(), { email: 'rh@burger.test', senha: 'errada' }))).toEqual({
      status: 400,
      message: 'A Secullum recusou o e-mail ou a senha. Nada foi gravado.',
    });
    expect(await erroDe(ligacao.ligar(pres(), { email: 'rh@burger.test', senha: SENHA, bancoId: 1 }))).toEqual({ status: 400, message: 'Campo não aceito: bancoId.' });
    expect(await erroDe(ligacao.ligar(pres(), { email: 'sem-arroba', senha: SENHA }))).toMatchObject({ status: 400 });
    expect(await erroDe(ligacao.ligar(pres(), { email: 'sem@banco.test', senha: 'Sem-Banco-4' }))).toEqual({
      status: 400,
      message: 'Este usuário da Secullum não vê nenhum banco do Ponto Web. Nada foi gravado.',
    });
    expect(await lig(T)).toBeUndefined();
  });

  it('ligar com um banco só já mostra as lojas: a empresa da Secullum pelo CNPJ e o relógio sugerido', async () => {
    const r: any = guardar(await ligacao.ligar(pres(), { email: ' rh@burger.test ', senha: SENHA }));
    expect(r).toMatchObject({ estado: 'configurando', passo: 'lojas', banco: { id: B1, nome: 'Burger da Praça' } });
    const a = r.lojas.find((l: any) => l.unidadeId === lojaA);
    const b = r.lojas.find((l: any) => l.unidadeId === lojaB);
    expect(a).toMatchObject({ cnpj: CNPJ_A, cnpjOrigem: 'esocial', empresa: { documento: CNPJ_A, nome: 'BURGER DA PRACA CENTRO' }, usa: false, tipoRelogio: 'rep_c_1510' });
    expect(b).toMatchObject({ cnpj: CNPJ_B, empresa: null, usa: false, tipoRelogio: null });
    const g = await lig(T);
    expect(g).toMatchObject({ estado: 'configurando', usuario: 'rh@burger.test', banco_id: String(B1), cursor_fonte: '0' });
    expect(auditoria.map((x) => x.acao)).toContain('ponto_oficial.ligar');
  });

  it('as lojas: a que não casa pelo CNPJ é 400, a nova sem o "ciente" é 400; com o ciente, ligado; ligar de novo é 409', async () => {
    expect(
      await erroDe(ligacao.gravarLojas(pres(), { lojas: [{ unidadeId: lojaB, usar: true, tipoRelogio: 'rep_c_1510' }], ciente: true })),
    ).toEqual({ status: 400, message: 'A loja Bairro não casa com nenhuma empresa da Secullum pelo CNPJ. Nada foi gravado.' });
    expect(await erroDe(ligacao.gravarLojas(pres(), { lojas: [{ unidadeId: lojaA, usar: true, tipoRelogio: 'rep_c_1510' }] }))).toEqual({
      status: 400,
      message: 'Confirme que o terminal do Regem para de marcar nas lojas marcadas. Nada foi gravado.',
    });
    expect(await erroDe(ligacao.gravarLojas(pres(), { lojas: [{ unidadeId: lojaA, usar: true }], ciente: true }))).toMatchObject({ status: 400 });
    expect(await erroDe(ligacao.gravarLojas(pres(), { lojas: [{ unidadeId: lojaA, usar: false }], ciente: true }))).toEqual({
      status: 400,
      message: 'Marque pelo menos uma loja. Nada foi gravado.',
    });
    const r: any = guardar(await ligacao.gravarLojas(pres(), { lojas: [{ unidadeId: lojaA, usar: true, tipoRelogio: 'rep_c_1510' }], ciente: true }));
    expect(r.estado).toBe('ligado');
    const g = await lig(T);
    expect(g).toMatchObject({ estado: 'ligado', funcionarios_reler: true });
    expect(g.ciente_por).toBe(id.rafael);
    expect(await erroDe(ligacao.ligar(pres(), { email: 'rh@burger.test', senha: SENHA }))).toMatchObject({ status: 409 });
  });

  it('a primeira leitura: as pessoas das empresas ligadas, as batidas em duas páginas, os cartões, a noite e o cálculo', async () => {
    const r = await leitor.lerEmpresa(T);
    expect(r).toMatchObject({ recusas: 0 });
    const g = await lig(T);
    expect(g).toMatchObject({ estado: 'ligado', cursor_fonte: '6005', funcionarios_reler: false, ultima_noite: expect.anything() });
    expect(g.erro_tipo).toBeNull();
    // As pessoas: as 8 das empresas ligadas; o "Zé" (outra empresa da conta) não é guardado.
    const pessoas = await q(`select funcionario_id::int as id from secullum_pessoa where tenant_id = $1 order by 1`, [T]);
    expect(pessoas.map((p) => p.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 9]);
    // As batidas: 5.050 do teste de página + 3 de hoje; nem a de outra empresa, nem a de 80 dias atrás.
    const [{ n }] = await q(`select count(*)::int as n from secullum_marcacao where tenant_id = $1`, [T]);
    expect(n).toBe(5053);
    expect(fake.paginasDaFonte.filter((p) => p.banco === B1).map((p) => p.de)).toEqual([0, 5001]);
    expect(await q(`select 1 from secullum_marcacao where tenant_id = $1 and fonte_id in (6004, 6005)`, [T])).toHaveLength(0);
    const cartoes = await q(`select funcionario_id::int as id, data::text as data from secullum_cartao where tenant_id = $1 order by 1, 2`, [T]);
    expect(cartoes).toEqual([
      { id: 1, data: ontem },
      { id: 1, data: hoje },
      { id: 2, data: hoje },
    ]);
    // O cálculo: dentro do teto da hora, gravado, com a fila vazia.
    expect(fake.calculos.filter((c) => c.banco === B1).length).toBeGreaterThan(0);
    expect(fake.calculos.filter((c) => c.banco === B1).length).toBeLessThanOrEqual(TETO_DO_CALCULO_POR_HORA);
    expect(await q(`select 1 from secullum_calculo_fila where tenant_id = $1 and situacao = 'pendente'`, [T])).toHaveLength(0);
    expect((await q(`select count(*)::int as n from secullum_calculo where tenant_id = $1`, [T]))[0].n).toBeGreaterThan(0);
    // O cálculo vai pelo CPF com a máscara do exemplo do manual ("677.742.070-31").
    expect(fake.calculos.some((c) => c.cpf === formatado(cpf.ana))).toBe(true);
  });

  it('ler de novo não dobra nenhuma batida (relê os últimos 200 Ids) nem cartão, e não pede cálculo à toa', async () => {
    const antes = fake.calculos.length;
    await vencerLeitura(T);
    await leitor.lerEmpresa(T);
    const [{ n }] = await q(`select count(*)::int as n from secullum_marcacao where tenant_id = $1`, [T]);
    expect(n).toBe(5053);
    expect(fake.paginasDaFonte.filter((p) => p.banco === B1).map((p) => p.de)).toEqual([0, 5001, 5805]);
    expect((await q(`select count(*)::int as n from secullum_cartao where tenant_id = $1`, [T]))[0].n).toBe(3);
    expect((await lig(T)).cursor_fonte).toBe('6005');
    expect(fake.calculos.length).toBe(antes);
  });

  it('o contrato da contratação: o tipo do relógio da loja e o funcionário na Secullum (quem saiu não conta)', async () => {
    expect(await leitura.tipoDoRelogioDaLoja(T, lojaA)).toBe('rep_c_1510');
    expect(await leitura.tipoDoRelogioDaLoja(T, lojaB)).toBeNull();
    expect(await leitura.tipoDoRelogioDaLoja(T2, lojaA)).toBeNull(); // a loja de outra empresa
    expect(await erroDe(leitura.tipoDoRelogioDaLoja(T, 'loja-que-nao-e-uuid'))).toMatchObject({ status: 400 });
    const ana = await leitura.funcionarioNaSecullum(T, lojaA, formatado(cpf.ana));
    expect(ana.existe).toBe(true);
    expect(ana.lidoEm).toBeInstanceOf(Date);
    expect((await leitura.funcionarioNaSecullum(T, lojaA, cpf.gil)).existe).toBe(false);
    expect((await leitura.funcionarioNaSecullum(T, lojaA, cpf.kiko)).existe).toBe(false); // saiu há 10 dias
    expect((await leitura.funcionarioNaSecullum(T, lojaA, cpf.ze)).existe).toBe(false); // outra empresa da conta
    expect(await leitura.funcionarioNaSecullum(T, lojaB, cpf.ana)).toEqual({ existe: false, lidoEm: null }); // loja sem o ponto oficial
    expect(await erroDe(leitura.funcionarioNaSecullum(T, lojaA, '123'))).toEqual({ status: 400, message: 'CPF inválido.' });
  });

  it('o cartão do dia: lido, incompleto, sem batida e NÃO LIDO; as horas pelo cálculo; colaborador de outra empresa é 404', async () => {
    const lido = await leitura.cartaoDoDia(T, id.ana, ontem);
    expect(lido.situacao).toBe('lido');
    expect(lido.batidas.map((b) => b.tipo)).toEqual(['entrada', 'saida_intervalo', 'volta', 'saida']);
    expect(lido.batidas[0].instante.startsWith(`${ontem}T09:00:00`)).toBe(true);
    expect(lido.horas).toEqual({ normais: 480, noturnas: 60, extras: 30 });
    expect(lido.lidoEm).toBeInstanceOf(Date);
    const incompleto = await leitura.cartaoDoDia(T, id.ana, hoje);
    expect(incompleto.situacao).toBe('incompleto');
    expect(incompleto.batidas.map((b) => b.tipo)).toEqual(['entrada', 'saida_intervalo', 'volta']);
    const semBatida = await leitura.cartaoDoDia(T, id.carla, hoje);
    expect(semBatida).toMatchObject({ situacao: 'sem_batida', batidas: [] });
    expect(semBatida.lidoEm).toBeInstanceOf(Date);
    // 40 dias atrás a Secullum não foi lida: "não li" — nunca "sem batida" (nem falta).
    expect(await leitura.cartaoDoDia(T, id.carla, somarDias(hoje, -40))).toEqual({ situacao: 'nao_lido', lidoEm: null, batidas: [], horas: null });
    expect(await leitura.cartaoDoDia(T, id.hugo, hoje)).toEqual({ situacao: 'nao_lido', lidoEm: null, batidas: [], horas: null }); // sem CPF
    expect(await leitura.cartaoDoDia(T, id.ivo, hoje)).toEqual({ situacao: 'nao_lido', lidoEm: null, batidas: [], horas: null }); // loja sem o ponto
    expect(await erroDe(leitura.cartaoDoDia(T2, id.ana, hoje))).toMatchObject({ status: 404 });
    expect(await erroDe(leitura.cartaoDoDia(T, id.ana, '2026-02-30'))).toMatchObject({ status: 400 });
  });

  it('hoje: bateu, atraso, não bateu, entra mais tarde, sem escala, folga e sem ligação — e sem leitura nunca vira "não bateu"', async () => {
    const r: any = guardar(await consulta.hoje(pres(), null));
    const sit = (quem: string) => r.pessoas.find((p: any) => p.colaboradorId === id[quem]);
    expect(sit('ana')).toMatchObject({ situacao: 'bateu', batidas: ['09:02'], escala: { inicio: '09:00', fim: '17:00' } });
    expect(sit('bruno')).toMatchObject({ situacao: 'atraso', atrasoMin: 20 });
    expect(sit('carla').situacao).toBe('nao_bateu');
    expect(sit('davi').situacao).toBe('entra_mais_tarde');
    expect(sit('eva')).toMatchObject({ situacao: 'sem_escala', batidas: ['10:00'] });
    expect(sit('fabio').situacao).toBe('folga');
    expect(sit('gil').situacao).toBe('sem_ligacao');
    expect(sit('hugo').situacao).toBe('sem_ligacao');
    expect(sit('ivo')).toBeUndefined(); // a loja Bairro não usa o ponto oficial
    expect(r.ultimaLeitura.emDia).toBe(true);
    // A última leitura das batidas antes do horário da Carla: "sem leitura", não "não bateu".
    await q(`update secullum_leitura set em = em - interval '6 hours' where tenant_id = $1 and tipo = 'fonte'`, [T]);
    const velho: any = await consulta.hoje(pres(), null);
    expect(velho.pessoas.find((p: any) => p.colaboradorId === id.carla).situacao).toBe('sem_leitura');
    expect(velho.ultimaLeitura.emDia).toBe(false);
    expect((await consulta.situacao(pres(), null)).ultimaLeitura.emDia).toBe(false);
    await q(`update secullum_leitura set em = em + interval '6 hours' where tenant_id = $1 and tipo = 'fonte'`, [T]);
  });

  it('o mês: as horas pelo cálculo da Secullum, os atrasos e as faltas (só no dia lido) e a consulta estrita', async () => {
    const comp = hoje.slice(0, 7);
    const r: any = guardar(await consulta.mes(pres(), null, { competencia: comp }));
    const p = (quem: string) => r.pessoas.find((x: any) => x.colaboradorId === id[quem]);
    const dias = Number(hoje.slice(8, 10));
    expect(p('ana').horas).toEqual({ normais: dias * 480, noturnas: dias * 60, extras: dias * 30 });
    expect(p('bruno').atrasos).toBeGreaterThanOrEqual(1);
    if (ontem.slice(0, 7) === comp) expect(p('carla').faltas).toBe(1); // ontem, escalada, lido e sem batida
    expect(p('gil')).toMatchObject({ situacao: 'sem_ligacao', horas: null });
    const um: any = guardar(await consulta.mes(pres(), null, { competencia: comp, colaboradorId: id.ana }));
    expect(um.pessoas).toHaveLength(1);
    const dHoje = um.pessoas[0].dias.find((d: any) => d.data === hoje);
    expect(dHoje).toMatchObject({ situacao: 'incompleto', escala: { inicio: '09:00', fim: '17:00' } });
    expect(await erroDe(consulta.mes(pres(), null, { competencia: '2026-13' }))).toEqual({ status: 400, message: 'Informe o mês (AAAA-MM).' });
    expect(await erroDe(consulta.mes(pres(), null, { competencia: comp, loja: 'x' }))).toEqual({ status: 400, message: 'Campo não aceito: loja.' });
    expect(await erroDe(consulta.mes(pres(), null, { competencia: comp, colaboradorId: id.lia }))).toMatchObject({ status: 404 });
  });

  it('pessoas: o CPF sempre mascarado; quem não está na Secullum, quem está só lá; o PIS só no relógio da Portaria 1510', async () => {
    const r: any = guardar(await consulta.pessoas(pres(), null));
    const p = (quem: string) => r.noRegem.find((x: any) => x.colaboradorId === id[quem]);
    expect(p('ana')).toMatchObject({ situacao: 'casado', cpf: `***.${cpf.ana.slice(3, 6)}.${cpf.ana.slice(6, 9)}-**`, semPis: false });
    expect(p('bruno')).toMatchObject({ situacao: 'casado', semPis: true });
    expect(p('gil').situacao).toBe('nao_esta_na_secullum');
    expect(p('hugo')).toMatchObject({ situacao: 'sem_cpf', cpf: null });
    expect(r.soNaSecullum.map((x: any) => x.nome).sort()).toEqual(['KIKO SAIU', 'PAGINA TESTE']);
    const texto = JSON.stringify(r);
    for (const c of Object.values(cpf)) {
      expect(texto).not.toContain(c);
      expect(texto).not.toContain(formatado(c));
    }
  });

  it('o gerente só vê a loja dele (a Bairro, sem o ponto oficial)', async () => {
    const s: any = guardar(await consulta.situacao(ger(), lojaB));
    expect(s).toMatchObject({ estado: 'ligado', frase: 'O ponto oficial não está ligado nesta loja.', usuario: null, lojas: [] });
    expect((await consulta.hoje(ger(), lojaB)).pessoas).toEqual([]);
    expect((await consulta.pessoas(ger(), lojaB)).noRegem).toEqual([]);
    expect(await erroDe(consulta.mes(ger(), lojaB, { competencia: hoje.slice(0, 7), colaboradorId: id.ana }))).toMatchObject({ status: 404 });
    // O presidente vê o e-mail do usuário da Secullum; o gerente não.
    expect((await consulta.situacao(pres(), null)).usuario).toBe('rh@burger.test');
  });

  it('o teto de 100 por hora: na corrida só as vagas que sobram passam; com o teto cheio a fila espera sem chamar', async () => {
    // A corrida: 95 já gastas na hora (e 30 de mais de uma hora, que não contam), 20 pedidos ao mesmo tempo → só 5.
    const banco = B1 + 50;
    await q(
      `insert into secullum_chamada (banco_id, rota, tenant_id, em)
       select $1::bigint, 'Calcular', $2::uuid, now() - interval '10 minutes' from generate_series(1, 95)
       union all select $1::bigint, 'Calcular', $2::uuid, now() - interval '2 hours' from generate_series(1, 30)`,
      [banco, T],
    );
    const pool2 = new Pool({ connectionString: URL_PG, max: 10 });
    const desfazer = segurarOsCommits(pool2, 10);
    try {
      const db2 = drizzle(pool2, { schema });
      const r = await Promise.all(Array.from({ length: 20 }, () => reservarChamada(db2, { bancoId: banco, rota: 'Calcular', tenantId: T })));
      expect(r.filter(Boolean)).toHaveLength(5);
    } finally {
      desfazer();
      await pool2.end();
    }
    expect((await q(`select count(*)::int as n from secullum_chamada where banco_id = $1 and em > now() - interval '1 hour'`, [banco]))[0].n).toBe(100);

    // A fila: o teto do banco cheio → a pendência espera inteira (nem tentativa marcada) e nada é chamado.
    const [{ n: usadas }] = await q(`select count(*)::int as n from secullum_chamada where banco_id = $1 and em > now() - interval '1 hour'`, [B1]);
    await q(`insert into secullum_chamada (banco_id, rota, tenant_id) select $1::bigint, 'Calcular', $2::uuid from generate_series(1, $3::int)`, [
      B1,
      T,
      Math.max(0, TETO_DO_CALCULO_POR_HORA - usadas),
    ]);
    const [{ id: pend }] = await q(
      `insert into secullum_calculo_fila (tenant_id, banco_id, funcionario_id, competencia, motivo) values ($1, $2, 1, $3, 'cartao') returning id`,
      [T, B1, `${hoje.slice(0, 7)}-01`],
    );
    const antes = fake.calculos.length;
    await vencerLeitura(T);
    await leitor.lerEmpresa(T);
    expect(fake.calculos.length).toBe(antes);
    expect((await q(`select situacao, tentativas from secullum_calculo_fila where id = $1`, [pend]))[0]).toEqual({ situacao: 'pendente', tentativas: 0 });
    // A hora libera: a pendência é feita.
    await q(`delete from secullum_chamada where banco_id = $1`, [B1]);
    await vencerLeitura(T);
    await leitor.lerEmpresa(T);
    expect(fake.calculos.length).toBe(antes + 1);
    expect((await q(`select situacao from secullum_calculo_fila where id = $1`, [pend]))[0].situacao).toBe('feito');
  });

  it('outra empresa: o usuário que vê dois bancos escolhe o banco; os dados das duas nunca se misturam', async () => {
    const r: any = guardar(await ligacao.ligar(presT2(), { email: 'rh@outra.test', senha: SENHA_T2 }));
    expect(r).toMatchObject({ estado: 'configurando', passo: 'banco' });
    expect(r.bancos.map((x: any) => x.id)).toEqual([B2, B3]);
    expect(await erroDe(ligacao.gravarLojas(presT2(), { lojas: [{ unidadeId: lojaT2, usar: true, tipoRelogio: 'rep_p' }], ciente: true }))).toMatchObject({
      status: 409,
    });
    expect(await erroDe(ligacao.escolherBanco(presT2(), { bancoId: B1 }))).toEqual({
      status: 400,
      message: 'Escolha um dos bancos que o usuário da Secullum vê. Nada foi gravado.',
    });
    const b: any = guardar(await ligacao.escolherBanco(presT2(), { bancoId: B2 }));
    expect(b).toMatchObject({ passo: 'lojas', banco: { id: B2 } });
    expect(b.lojas).toEqual([expect.objectContaining({ unidadeId: lojaT2, cnpj: CNPJ_T2, cnpjOrigem: 'empresa', tipoRelogio: 'rep_p' })]);
    // A loja de OUTRA empresa no corpo: 400, nada gravado.
    expect(await erroDe(ligacao.gravarLojas(presT2(), { lojas: [{ unidadeId: lojaA, usar: true, tipoRelogio: 'rep_p' }], ciente: true }))).toEqual({
      status: 400,
      message: 'Loja não encontrada nesta empresa. Nada foi gravado.',
    });
    guardar(await ligacao.gravarLojas(presT2(), { lojas: [{ unidadeId: lojaT2, usar: true, tipoRelogio: 'rep_p' }], ciente: true }));
    await leitor.lerEmpresa(T2);
    expect((await q(`select count(*)::int as n from secullum_marcacao where tenant_id = $1`, [T2]))[0].n).toBe(1);
    expect((await q(`select count(*)::int as n from secullum_marcacao where tenant_id = $1`, [T]))[0].n).toBe(5053);
    // O mesmo Id de funcionário (1) nas duas empresas: cada uma vê só a sua pessoa.
    expect(await leitura.funcionarioNaSecullum(T2, lojaT2, cpf.ana)).toMatchObject({ existe: false });
    expect(await leitura.funcionarioNaSecullum(T, lojaA, cpf.lia)).toMatchObject({ existe: false });
    expect((await leitura.funcionarioNaSecullum(T2, lojaT2, cpf.lia)).existe).toBe(true);
    expect(await leitura.tipoDoRelogioDaLoja(T2, lojaT2)).toBe('rep_p');
    const h: any = await consulta.hoje(presT2(), null);
    expect(h.pessoas.map((x: any) => x.nome).sort()).toEqual(['Lia Souza', 'Marta Reis']);
    expect((await leitura.cartaoDoDia(T2, id.lia, hoje)).situacao).toBe('incompleto');
  });

  it('a senha que muda: "Precisa religar" na 1ª recusa, a leitura SUSPENSA na 3ª; religar volta a ler', async () => {
    (fake.contas.get('rh@outra.test') as Conta).senha = SENHA_NOVA;
    for (const [tok, email] of [...fake.tokens]) if (email === 'rh@outra.test') fake.tokens.delete(tok);
    await vencerLeitura(T2);
    await leitor.lerEmpresa(T2);
    expect(await lig(T2)).toMatchObject({ estado: 'precisa_religar', recusas: 1, token_cifrado: null });
    const s1: any = await consulta.situacao(presT2(), null);
    expect(s1).toMatchObject({
      estado: 'precisa_religar',
      frase: 'O ponto parou de chegar porque a senha da Secullum mudou. Peça a quem cuida da Secullum para religar.',
    });
    // Antes dos 30 minutos, nada de nova tentativa.
    expect(await leitor.lerEmpresa(T2)).toBeNull();
    await vencerTentativa(T2);
    await leitor.lerEmpresa(T2);
    await vencerTentativa(T2);
    await leitor.lerEmpresa(T2);
    expect(await lig(T2)).toMatchObject({ estado: 'precisa_religar', recusas: 3 });
    await vencerTentativa(T2);
    expect(await leitor.umaVolta(T2)).toMatchObject({ empresas: 0 });
    expect((await consulta.situacao(presT2(), null)).estado).toBe('suspensa');
    // O console conta; a loja de T segue lendo.
    expect((await lig(T)).estado).toBe('ligado');
    // Religar com um usuário que não vê o banco ligado: 409, nada gravado.
    expect(await erroDe(ligacao.religar(presT2(), { email: 'outro@outra.test', senha: 'Outro-5' }))).toMatchObject({ status: 409 });
    expect((await lig(T2)).recusas).toBe(3);
    expect(guardar(await ligacao.religar(presT2(), { email: 'rh@outra.test', senha: SENHA_NOVA }))).toEqual({ estado: 'ligado' });
    expect(await lig(T2)).toMatchObject({ estado: 'ligado', recusas: 0, erro_tipo: null });
    expect(await leitor.lerEmpresa(T2)).toMatchObject({ recusas: 0 });
  });

  it('desligar: a credencial sai na hora, o contrato responde "sem relógio" e desligar de novo é 409', async () => {
    expect(guardar(await ligacao.desligar(presT2(), {}))).toEqual({ estado: 'desligado' });
    expect(await lig(T2)).toMatchObject({ estado: 'desligado', credencial_cifrada: null, token_cifrado: null, vez_por: null });
    expect(await leitura.tipoDoRelogioDaLoja(T2, lojaT2)).toBeNull();
    expect(await leitura.funcionarioNaSecullum(T2, lojaT2, cpf.lia)).toEqual({ existe: false, lidoEm: null });
    expect(await leitura.cartaoDoDia(T2, id.lia, hoje)).toMatchObject({ situacao: 'nao_lido' });
    expect((await consulta.situacao(presT2(), null)).estado).toBe('desligado');
    expect(await erroDe(ligacao.desligar(presT2(), {}))).toEqual({ status: 409, message: 'A Secullum já está desligada nesta empresa.' });
    expect(await erroDe(ligacao.desligar(pres(), { motivo: 'x' }))).toEqual({ status: 400, message: 'Campo não aceito: motivo.' });
  });

  it('o console da DMS: por empresa, só contagens — nem e-mail, nem nome, nem CPF', async () => {
    const r: any = await consoleSvc.visao();
    const t = r.empresas.find((x: any) => x.tenantId === T);
    expect(t).toMatchObject({ estado: 'ligado', lojas: 1, pessoas: 8, suspensa: false, tetoPorHora: 100 });
    expect(r.empresas.find((x: any) => x.tenantId === T2)).toMatchObject({ estado: 'desligado', lojas: 1 });
    const texto = JSON.stringify(r);
    expect(texto).not.toContain('@');
    expect(texto).not.toMatch(/ANA LIMA|Ana Lima/);
    for (const c of Object.values(cpf)) expect(texto).not.toContain(c);
  });

  it('a senha nunca sai: nem nas respostas, nem na auditoria, nem em claro no banco', async () => {
    const tudo = JSON.stringify(respostas) + JSON.stringify(auditoria);
    for (const s of [SENHA, SENHA_T2, SENHA_NOVA]) expect(tudo).not.toContain(s);
    const linhas = await q(`select coalesce(credencial_cifrada, '') || coalesce(token_cifrado, '') as c from secullum_ligacao where tenant_id = any($1::uuid[])`, [[T, T2]]);
    for (const l of linhas) for (const s of [SENHA, SENHA_T2, SENHA_NOVA, 'tok-']) expect(l.c).not.toContain(s);
    expect(auditoria.map((x) => x.acao)).toEqual(
      expect.arrayContaining(['ponto_oficial.ligar', 'ponto_oficial.lojas', 'ponto_oficial.banco', 'ponto_oficial.religar', 'ponto_oficial.desligar']),
    );
  });
});
