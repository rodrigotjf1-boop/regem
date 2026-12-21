import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Pool } from 'pg';
import * as bcrypt from 'bcryptjs';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import * as schema from '../../db/schema';
import { comTravaDaEmpresa, migrationJaCriada, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { dataNoFuso, somarDias } from '../../common/data';
import {
  CODIGO_PONTO_DO_REGEM_DESLIGADO,
  CODIGO_PONTO_NA_SECULLUM,
  FRASE_INCLUIR_NA_SECULLUM,
  FRASE_PONTO_DO_REGEM_DESLIGADO,
  FRASE_PONTO_NA_SECULLUM,
  diaDoRegem,
  diasDaSecullumNoMes,
  periodosDaSecullum,
  pontoNaLoja,
  situacaoDoPontoParaATela,
} from '../../common/ponto-na-secullum';
import type { PontoOficialLeitura } from '../../common/ponto-oficial-leitura';
import { AuthService } from '../../auth/auth.service';
import { ModuloService } from '../modulo/modulo.service';
import { PontoService } from '../ponto/ponto.service';
import { SyncService } from '../sync/sync.service';
import { assinarSync } from '../sync/sync-sig';
import { MisterAvisosService } from '../mister/mister-avisos.service';
import { ONDE_AJUSTAR_NA_SECULLUM } from '../mister/mister-avisos.regras';
import { linhaDaLojaDaSecullum, temArquivoDoRegem } from '../mister/mister-ponto-do-mes';
import { PontoOficialMeuController } from './ponto-oficial-meu.controller';
import { FRASE_O_PONTO_PAROU_SEM_CULPAR_A_SENHA } from './regras';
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
  const SENHA_OUTRA = 'Mudou-De-Novo-6'; // a 2ª troca (o 2º episódio do aviso da senha)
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
  /** Parte 2: o aviso "a senha da Secullum mudou" de uma empresa, como a volta dos avisos do Mister lê (as situações). */
  const senhaNoMister = async (t: string): Promise<any[]> =>
    (new MisterAvisosService(db, {} as any, {} as any, {} as any) as any).senhasDaSecullum((col: string) => sql`and ${sql.raw(col)} = ${t}::uuid`);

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

  it('o MEI prestador não marca ponto: fora da lista de pessoas e do dia, sem virar "CPF não achado"; volta se virar empregado', async () => {
    const [{ id: elias }] = await q(`insert into colaborador (tenant_id, nome, unidade_id, vinculo) values ($1, 'Elias Prestador', $2, 'mei') returning id::text as id`, [T, lojaA]);
    try {
      const naLista = async () => [
        ((await consulta.pessoas(pres(), null)) as any).noRegem.some((x: any) => x.colaboradorId === elias),
        ((await consulta.hoje(pres(), null)) as any).pessoas.some((x: any) => x.colaboradorId === elias),
      ];
      expect(await naLista()).toEqual([false, false]);
      await q(`update colaborador set vinculo = 'clt' where id = $1`, [elias]);
      expect((await naLista())[0]).toBe(true);
    } finally {
      await q(`delete from colaborador where id = $1`, [elias]);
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
    expect(await senhaNoMister(T2)).toEqual([]);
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
    // Parte 2 — o aviso do Mister: o episódio abre na 1ª recusa, com a chave pelo começo dele (a mesma frase da tela).
    const [ep1, ...mais] = await senhaNoMister(T2);
    expect(mais).toEqual([]);
    expect(ep1).toMatchObject({
      tenantId: T2,
      unidadeId: null,
      tipo: 'ponto_oficial_parou',
      titulo: 'O ponto parou de chegar porque a senha da Secullum mudou',
      detalhe: 'Peça a quem cuida da Secullum para religar.',
    });
    expect(ep1.chave).toMatch(/^secullum-senha:\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/);
    // Antes dos 30 minutos, nada de nova tentativa.
    expect(await leitor.lerEmpresa(T2)).toBeNull();
    await vencerTentativa(T2);
    await leitor.lerEmpresa(T2);
    await vencerTentativa(T2);
    await leitor.lerEmpresa(T2);
    expect(await lig(T2)).toMatchObject({ estado: 'precisa_religar', recusas: 3 });
    // A 2ª e a 3ª recusa (e a suspensão): o MESMO episódio — a volta dos avisos não abre outro.
    expect((await senhaNoMister(T2)).map((s) => s.chave)).toEqual([ep1.chave]);
    await vencerTentativa(T2);
    expect(await leitor.umaVolta(T2)).toMatchObject({ empresas: 0 });
    expect((await consulta.situacao(presT2(), null)).estado).toBe('suspensa');
    // O console conta; a loja de T segue lendo.
    expect((await lig(T)).estado).toBe('ligado');
    // Religar com um usuário que não vê o banco ligado: 409, nada gravado.
    expect(await erroDe(ligacao.religar(presT2(), { email: 'outro@outra.test', senha: 'Outro-5' }))).toMatchObject({ status: 409 });
    expect((await lig(T2)).recusas).toBe(3);
    expect((await senhaNoMister(T2)).map((s) => s.chave)).toEqual([ep1.chave]);
    expect(guardar(await ligacao.religar(presT2(), { email: 'rh@outra.test', senha: SENHA_NOVA }))).toEqual({ estado: 'ligado' });
    expect(await lig(T2)).toMatchObject({ estado: 'ligado', recusas: 0, erro_tipo: null, senha_recusada_desde: null });
    // Religou: o episódio fechou (a situação sumiu — a volta fecha o aviso, calado).
    expect(await senhaNoMister(T2)).toEqual([]);
    expect(await leitor.lerEmpresa(T2)).toMatchObject({ recusas: 0 });

    // A recusa seguinte é OUTRO episódio (outra chave, outro aviso). E a Secullum que volta a aceitar a senha guardada (sem o
    // presidente religar) também fecha o episódio.
    (fake.contas.get('rh@outra.test') as Conta).senha = SENHA_OUTRA;
    for (const [tok, email] of [...fake.tokens]) if (email === 'rh@outra.test') fake.tokens.delete(tok);
    await vencerLeitura(T2);
    await leitor.lerEmpresa(T2);
    expect(await lig(T2)).toMatchObject({ estado: 'precisa_religar', recusas: 1 });
    const [ep2] = await senhaNoMister(T2);
    expect(ep2.chave).toMatch(/^secullum-senha:/);
    expect(ep2.chave).not.toBe(ep1.chave);
    // Outra empresa nunca recebe o aviso desta (V130).
    expect(await senhaNoMister(T)).toEqual([]);
    (fake.contas.get('rh@outra.test') as Conta).senha = SENHA_NOVA;
    await vencerTentativa(T2);
    await leitor.lerEmpresa(T2);
    expect(await lig(T2)).toMatchObject({ estado: 'ligado', recusas: 0, senha_recusada_desde: null });
    expect(await senhaNoMister(T2)).toEqual([]);
  });

  it('desligar: a credencial sai na hora, o contrato responde "sem relógio" e desligar de novo é 409', async () => {
    // PS-5 "volta a marcar" (true): a loja sai do ponto oficial, o período fecha com a escolha e a marca da loja sai.
    expect((await q(`select ativo from modulo_ativacao where tenant_id = $1 and unidade_id = $2 and modulo = 'ponto_oficial'`, [T2, lojaT2]))[0]).toEqual({
      ativo: true,
    });
    expect(guardar(await ligacao.desligar(presT2(), { terminalVoltaAMarcar: true }))).toEqual({
      estado: 'desligado',
      terminalVoltaAMarcar: true,
      lojas: [lojaT2],
      terminalDesligadoNa: null,
    });
    expect(await lig(T2)).toMatchObject({ estado: 'desligado', credencial_cifrada: null, token_cifrado: null, vez_por: null });
    expect(await q(`select 1 from modulo_ativacao where tenant_id = $1 and modulo = 'ponto_oficial'`, [T2])).toHaveLength(0);
    expect(await q(`select 1 from modulo_ativacao where tenant_id = $1 and modulo = 'terminal_ponto'`, [T2])).toHaveLength(0); // o módulo como estava
    expect(await q(`select ate is not null as fechado, terminal_volta_a_marcar as volta from secullum_loja_periodo where tenant_id = $1`, [T2])).toEqual([
      { fechado: true, volta: true },
    ]);
    expect((await q(`select usa_ponto_oficial as usa, ligada_em from secullum_loja where tenant_id = $1`, [T2]))[0]).toEqual({ usa: false, ligada_em: null });
    expect(await leitura.tipoDoRelogioDaLoja(T2, lojaT2)).toBeNull();
    expect(await leitura.funcionarioNaSecullum(T2, lojaT2, cpf.lia)).toEqual({ existe: false, lidoEm: null });
    expect(await leitura.cartaoDoDia(T2, id.lia, hoje)).toMatchObject({ situacao: 'nao_lido' });
    expect((await consulta.situacao(presT2(), null)).estado).toBe('desligado');
    expect(await erroDe(ligacao.desligar(presT2(), { terminalVoltaAMarcar: true }))).toEqual({ status: 409, message: 'A Secullum já está desligada nesta empresa.' });
    expect(await erroDe(ligacao.desligar(pres(), { motivo: 'x' }))).toEqual({ status: 400, message: 'Campo não aceito: motivo.' });
  });

  it('o console da DMS: por empresa, só contagens — nem e-mail, nem nome, nem CPF', async () => {
    const r: any = await consoleSvc.visao();
    const t = r.empresas.find((x: any) => x.tenantId === T);
    expect(t).toMatchObject({ estado: 'ligado', lojas: 1, pessoas: 8, suspensa: false, tetoPorHora: 100 });
    // Desligada, a empresa não tem loja no ponto oficial (o desligar tira as lojas — parte 2, PS-5).
    expect(r.empresas.find((x: any) => x.tenantId === T2)).toMatchObject({ estado: 'desligado', lojas: 0 });
    const texto = JSON.stringify(r);
    expect(texto).not.toContain('@');
    expect(texto).not.toMatch(/ANA LIMA|Ana Lima/);
    for (const c of Object.values(cpf)) expect(texto).not.toContain(c);
  });

  it('a senha nunca sai: nem nas respostas, nem na auditoria, nem em claro no banco', async () => {
    const tudo = JSON.stringify(respostas) + JSON.stringify(auditoria);
    for (const s of [SENHA, SENHA_T2, SENHA_NOVA, SENHA_OUTRA]) expect(tudo).not.toContain(s);
    const linhas = await q(`select coalesce(credencial_cifrada, '') || coalesce(token_cifrado, '') as c from secullum_ligacao where tenant_id = any($1::uuid[])`, [[T, T2]]);
    for (const l of linhas) for (const s of [SENHA, SENHA_T2, SENHA_NOVA, SENHA_OUTRA, 'tok-']) expect(l.c).not.toContain(s);
    expect(auditoria.map((x) => x.acao)).toEqual(
      expect.arrayContaining(['ponto_oficial.ligar', 'ponto_oficial.lojas', 'ponto_oficial.banco', 'ponto_oficial.religar', 'ponto_oficial.desligar']),
    );
  });

  // ─────────────── PARTE 2 (PS-4, PS-5 e PS-11; aprovadas pelo dono em 19/12/2026 com o protótipo) ───────────────
  // A loja Centro (T) está ligada desde o teste das lojas. A marca "ponto oficial" mora em `modulo_ativacao` (desce para o
  // servidor da loja); o período em `secullum_loja_periodo`; a marcação recusada no envio em `ponto_marcacao_recusada`.
  const EQUIP = randomUUID(); // o REP-Software da empresa T (a marcação do Regem aponta para um equipamento)
  const EQUIP2 = randomUUID(); // o da empresa T2
  const SERVIDOR = randomUUID(); // o servidor da loja de T (o envio)
  const auditoriaDosModulos: any[] = [];
  let p2: { ponto: PontoService; modulos: ModuloService; sync: SyncService; auth: AuthService; jwt: JwtService } | null = null;
  let desde = new Date(0); // desde quando a loja Centro bate o ponto na Secullum (deslocado 3 h para trás no 1º teste)
  const B_ANA = randomUUID(); // a marcação da Ana feita sem internet depois da ligação (recusada no envio)
  let lojaC = '';
  const erroCom = async (p: Promise<unknown>) => {
    try {
      guardar(await p);
      return 'passou';
    } catch (e: any) {
      const r = e?.getResponse?.();
      return { status: e?.getStatus?.() ?? 'sem status', ...(r && typeof r === 'object' ? r : { message: String(r ?? e?.message) }) };
    }
  };
  async function parte2() {
    if (p2) return p2;
    const registrar = { registrar: async (e: any) => void auditoriaDosModulos.push(e), registrarNaTransacao: async (_t: any, e: any) => void auditoriaDosModulos.push(e) } as any;
    const modulos = new ModuloService(db, registrar);
    const equipamentos = { resolverPadrao: async (t: string) => ({ id: t === T2 ? EQUIP2 : EQUIP }) } as any;
    const ponto = new PontoService(db, registrar, equipamentos, { emit: () => true } as any, modulos, {} as any);
    const jwt = new JwtService({ secret: 'segredo-de-teste-ponto', signOptions: { expiresIn: '12h' } });
    const auth = new (AuthService as any)(db, jwt, registrar) as AuthService;
    await q(
      `insert into equipamento (id, tenant_id, tipo, nome, token) values ($1, $2, 'terminal_ponto', 'REP-Software teste', $3), ($4, $5, 'terminal_ponto', 'REP-Software teste', $6),
              ($7, $2, 'servidor_local', 'Servidor da loja teste', $8)`,
      [EQUIP, T, `tok-${EQUIP}`, EQUIP2, T2, `tok-${EQUIP2}`, SERVIDOR, `tok-${SERVIDOR}`],
    );
    p2 = { ponto, modulos, sync: new SyncService(db), auth, jwt };
    return p2;
  }
  const marcaDaLoja = async (t: string, loja: string) =>
    (await q(`select ativo, updated_at from modulo_ativacao where tenant_id = $1 and unidade_id = $2 and modulo = 'ponto_oficial'`, [t, loja]))[0];
  const marcar = async (t: string, quem: string, loja: string | null, origem = 'terminal', extra: any = {}) =>
    (await parte2()).ponto.marcar(t, quem, 'execucao', { tipo: 'entrada', ...extra } as any, origem, undefined, loja);
  const comoLoja = async <X>(f: () => Promise<X>): Promise<X> => {
    process.env.EDGE_MODE = 'true';
    try {
      return await f();
    } finally {
      delete process.env.EDGE_MODE;
    }
  };

  it('PS-4: a loja da Secullum recusa a marcação (409 PONTO_NA_SECULLUM) na nuvem e no servidor da loja; a outra marca; a gestão não inclui depois', async () => {
    const { ponto, modulos } = await parte2();
    // A ligação gravou, na MESMA transação, a marca (que desce), o período e o `ligada_em` — o mesmo instante.
    const m0 = await marcaDaLoja(T, lojaA);
    expect(m0.ativo).toBe(true);
    const [l0] = await q(`select ligada_em from secullum_loja where tenant_id = $1 and unidade_id = $2`, [T, lojaA]);
    const [p0] = await q(`select de, ate from secullum_loja_periodo where tenant_id = $1 and unidade_id = $2`, [T, lojaA]);
    expect(new Date(m0.updated_at).getTime()).toBe(new Date(l0.ligada_em).getTime());
    expect(new Date(p0.de).getTime()).toBe(new Date(l0.ligada_em).getTime());
    expect(p0.ate).toBeNull();
    // Para os testes da parte 2: a ligação 3 horas atrás (os três juntos; o carimbo da marca como o sincronismo o mantém).
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query(`select set_config('regem.sync', 'on', true)`);
      await c.query(`update secullum_loja set ligada_em = ligada_em - interval '3 hours' where tenant_id = $1 and unidade_id = $2`, [T, lojaA]);
      await c.query(`update secullum_loja_periodo set de = de - interval '3 hours' where tenant_id = $1 and unidade_id = $2 and ate is null`, [T, lojaA]);
      await c.query(`update modulo_ativacao set updated_at = updated_at - interval '3 hours' where tenant_id = $1 and unidade_id = $2 and modulo = 'ponto_oficial'`, [T, lojaA]);
      await c.query('commit');
    } finally {
      c.release();
    }
    desde = new Date((await marcaDaLoja(T, lojaA)).updated_at);
    // A tela de módulos não mostra a marca, o "POST /modulos" a recusa, e o /modulos/meus diz se a loja tem o ponto oficial.
    expect((await modulos.estado(T) as any).porUnidade[lojaA]?.ponto_oficial).toBeUndefined();
    expect(await erroDe(modulos.setar(pres(), { unidadeId: lojaA, modulo: 'ponto_oficial', ativo: false }))).toEqual({ status: 400, message: 'Módulo inválido.' });
    expect((await modulos.meus({ tenantId: T, unidadeId: lojaA } as any)).ponto_oficial).toBe(true);
    expect((await modulos.meus({ tenantId: T, unidadeId: lojaB } as any)).ponto_oficial).toBe(false);
    expect((await modulos.meus({ tenantId: T, unidadeId: null } as any)).ponto_oficial).toBe(true); // o presidente: alguma loja
    // As portas: o terminal, o "Meu ponto" na web e no app — na nuvem e no servidor da loja (a marca desceu para ele).
    const recusa = { status: 409, code: 'PONTO_NA_SECULLUM', message: 'O ponto desta loja é batido no relógio da Secullum.', desde: desde.toISOString() };
    for (const naLoja of [false, true]) {
      const rodar = <X>(f: () => Promise<X>) => (naLoja ? comoLoja(f) : f());
      for (const origem of ['terminal', 'web', 'app']) expect(await rodar(() => erroCom(marcar(T, id.ana, lojaA, origem)))).toMatchObject(recusa);
      // A loja do terminal no corpo também conta (a pessoa de outra loja batendo no terminal da Centro).
      expect(await rodar(() => erroCom(marcar(T, id.joana, lojaB, 'terminal', { unidadeId: lojaA })))).toMatchObject(recusa);
    }
    expect(await q(`select 1 from ponto_marcacao where tenant_id = $1 and unidade_id = $2`, [T, lojaA])).toHaveLength(0);
    // A loja Bairro (sem o ponto oficial) marca como sempre.
    expect(await marcar(T, id.joana, lojaB, 'web')).toMatchObject({ tipo: 'entrada', unidadeId: lojaB, nsr: expect.any(Number) });
    // A gestão incluindo a marcação esquecida: depois da ligação, 409 com a frase da gestão; antes, entra.
    const incluir = (quando: Date) =>
      ponto.incluirMarcacao(T, id.rafael, 'presidente', { colaboradorId: id.ana, tipo: 'entrada', marcadoEm: quando.toISOString(), justificativa: 'esqueceu de bater' } as any, lojaA);
    expect(await erroCom(incluir(new Date(desde.getTime() + 60 * 60_000)))).toMatchObject({
      status: 409,
      code: CODIGO_PONTO_NA_SECULLUM,
      message: FRASE_INCLUIR_NA_SECULLUM,
    });
    expect(await incluir(new Date(desde.getTime() - 2 * 3_600_000))).toMatchObject({ tipo: 'entrada', unidadeId: lojaA });
  });

  it('PS-4: a fila sem internet — a de antes da ligação entra, a de depois é recusada e guardada (a loja recebe o código), com a hora do aparelho corrigida; nada vaza para outra empresa', async () => {
    const { sync, ponto, auth } = await parte2();
    const linha = (o: { id: string; quem: string; em: Date; nsr: number }) => ({
      id: o.id,
      tenant_id: T,
      unidade_id: lojaA,
      equipamento_id: EQUIP,
      colaborador_id: o.quem,
      nsr: o.nsr,
      tipo: 'entrada',
      marcado_em: o.em.toISOString(),
      origem: 'terminal',
      registrado_por_id: o.quem,
      hash: 'h-teste',
      obs: null,
      created_at: o.em.toISOString(),
    });
    const A = randomUUID();
    const C = randomUUID();
    const X = randomUUID();
    const lotes = [
      {
        tabela: 'ponto_marcacao',
        linhas: [
          linha({ id: A, quem: id.carla, em: new Date(desde.getTime() - 3_600_000), nsr: 9001 }), // antes da ligação: entra
          linha({ id: B_ANA, quem: id.ana, em: new Date(desde.getTime() + 3_600_000), nsr: 9002 }), // depois: recusada
          // O relógio da loja 2 min adiantado: marcou "1 min depois" pela hora dela = 1 min ANTES pela hora daqui → entra.
          linha({ id: C, quem: id.carla, em: new Date(desde.getTime() + 60_000), nsr: 9003 }),
        ],
      },
    ];
    const enviar = (seq: string) => {
      const ts = new Date(Date.now() + 120_000).toISOString();
      return sync.push({ tenantId: T, unidadeId: null, equipamentoId: SERVIDOR, token: `tok-${SERVIDOR}` } as any, lotes as any, {
        seq,
        ts,
        sig: assinarSync(`tok-${SERVIDOR}`, seq, ts, lotes),
      });
    };
    const r: any = await enviar('1');
    expect(r.resultado.ponto_marcacao).toEqual({ aplicadas: 2, ignoradas: 1, recusadas: 1, codigo: 'PONTO_NA_SECULLUM' });
    expect((await q(`select id::text from ponto_marcacao where id = any($1::uuid[]) order by nsr`, [[A, B_ANA, C]])).map((x) => x.id)).toEqual([A, C]);
    const [rec] = await q(`select * from ponto_marcacao_recusada where id = $1`, [B_ANA]);
    expect(rec).toMatchObject({ tenant_id: T, unidade_id: lojaA, colaborador_id: id.ana, motivo: 'ponto_na_secullum', tipo: 'entrada', nsr: '9002' });
    expect(new Date(rec.periodo_de).getTime()).toBe(desde.getTime());
    expect(Math.abs(rec.desvio_ms - 120_000)).toBeLessThan(10_000);
    // O reenvio não duplica; a conferência do envio por id conta a recusada como entregue (só o id inventado falta).
    expect((await enviar('2')).resultado.ponto_marcacao).toMatchObject({ recusadas: 1 });
    expect((await q(`select count(*)::int as n from ponto_marcacao_recusada where id = $1`, [B_ANA]))[0].n).toBe(1);
    expect(await sync.conferirEnvio(T, { tabela: 'ponto_marcacao', ids: [A, B_ANA, C, X] })).toEqual({ faltam: [X] });
    // A gestão vê (Gerenciamento de ponto): a contagem e a lista, com as batidas da Secullum da pessoa no dia; o CPF não sai.
    expect((await consulta.situacao(pres(), lojaA)).naoGravadas).toBe(1);
    expect((await consulta.situacao(ger(), lojaB)).naoGravadas).toBe(0);
    const lista: any = await consulta.marcacoesNaoGravadas(pres(), null);
    const item = lista.itens.find((x: any) => x.id === B_ANA);
    const dia = new Date(desde.getTime() + 3_600_000).toLocaleDateString('en-CA', { timeZone: FUSO });
    expect(item).toMatchObject({ colaboradorId: id.ana, nome: 'Ana Lima', unidadeId: lojaA, loja: 'Centro', tipo: 'entrada', dia });
    expect(item.batidasNaSecullum).toEqual(dia === hoje ? ['09:02'] : []);
    expect(JSON.stringify(lista)).not.toContain(cpf.ana);
    expect((await consulta.marcacoesNaoGravadas(ger(), lojaB)).itens).toEqual([]);
    // A pessoa (o "Meu ponto"): a loja bate na Secullum e a marcação dela que não foi gravada.
    const tela = await ponto.situacao(T, id.ana, lojaA);
    expect(tela).toMatchObject({
      unidadeId: lojaA,
      pontoNaSecullum: true,
      pontoNaSecullumDesde: desde.toISOString(),
      pontoDoRegemDesligado: false,
      codigo: 'PONTO_NA_SECULLUM',
      frase: FRASE_PONTO_NA_SECULLUM,
      marcacoesNaoGravadasLidas: true,
    });
    expect(tela.marcacoesNaoGravadas.map((x) => x.id)).toEqual([B_ANA]);
    // No SERVIDOR DA LOJA, a marcação que ele gravou sem internet antes de a marca descer aparece pela mesma régua (feita depois
    // da ligação na loja com a marca); a de antes, não. A resposta do PIN (a leitura que o terminal já faz) leva tudo.
    // 2 h 45 min depois, e não 2 h: o desvio do relógio (`sync_state.relogio_desvio_s`) é do banco inteiro, e no CI as suítes o
    // dividem — a `descarregar-credencial` grava ali 7.200 s por um instante, e a marcação de 2 h caía no limite (ERR-1854).
    const E = randomUUID();
    await q(
      `insert into ponto_marcacao (id, tenant_id, unidade_id, equipamento_id, colaborador_id, nsr, tipo, marcado_em, origem, registrado_por_id)
       values ($1, $2, $3, $4, $5, 9101, 'saida', $6, 'terminal', $5)`,
      [E, T, lojaA, EQUIP, id.ana, new Date(desde.getTime() + 2.75 * 3_600_000).toISOString()],
    );
    const naLoja = await comoLoja(() => ponto.situacao(T, id.ana, lojaA));
    expect(naLoja).toMatchObject({ pontoNaSecullum: true, marcacoesNaoGravadasLidas: true });
    expect(naLoja.marcacoesNaoGravadas.map((x) => x.id)).toEqual([E]);
    await q(`update colaborador set pin_hash = $2 where id = $1`, [id.ana, await bcrypt.hash('7319', 4)]);
    const pinNuvem: any = await auth.pinLogin({ unidadeId: lojaA, pin: '7319' } as any);
    expect(pinNuvem).toMatchObject({
      access_token: expect.any(String),
      pontoNaSecullum: true,
      pontoNaSecullumDesde: desde.toISOString(),
      pontoDoRegemDesligado: false,
      codigoDoPonto: 'PONTO_NA_SECULLUM',
      fraseDoPonto: FRASE_PONTO_NA_SECULLUM,
      marcacoesNaoGravadasLidas: true,
    });
    expect(pinNuvem.marcacoesNaoGravadas.map((x: any) => x.id)).toEqual([B_ANA]);
    const pinLoja: any = await comoLoja(() => auth.pinLogin({ unidadeId: lojaA, pin: '7319' } as any));
    expect(pinLoja).toMatchObject({ pontoNaSecullum: true, codigoDoPonto: 'PONTO_NA_SECULLUM' });
    expect(pinLoja.marcacoesNaoGravadas.map((x: any) => x.id)).toEqual([E]);
    // V130: a marca, o período e a recusada de T não valem nem aparecem para outra empresa.
    expect(await pontoNaLoja(db, T2, lojaA)).toEqual({ estado: 'normal', desde: null });
    expect(await periodosDaSecullum(db, T2, [lojaA])).toEqual([]);
    expect(await situacaoDoPontoParaATela(db, T2, lojaA, id.ana)).toMatchObject({ pontoNaSecullum: false, marcacoesNaoGravadas: [] });
    expect((await consulta.marcacoesNaoGravadas(presT2(), null)).itens).toEqual([]);
    expect((await consulta.situacao(presT2(), null)).naoGravadas).toBe(0);
  });

  it('PS-11: o aviso do ponto esquecido na loja da Secullum lê a cópia — a falta abre só com a leitura que a cobre; quem não se sabe fica de fora; o ajuste é na Secullum', async () => {
    const { modulos } = await parte2();
    // Uma loja no fuso da operação, ligada (a marca e a loja), com a escala de hoje e de amanhã (pela data da operação).
    [{ id: lojaC }] = await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Praia', 'America/Sao_Paulo') returning id`, [T]);
    await q(
      `insert into secullum_loja (tenant_id, unidade_id, usa_ponto_oficial, empresa_documento, empresa_nome, tipo_relogio, ligada_em)
       values ($1, $2, true, $3, 'BURGER DA PRACA CENTRO', 'rep_c_1510', now())`,
      [T, lojaC, CNPJ_A],
    );
    await q(`insert into modulo_ativacao (tenant_id, unidade_id, modulo, ativo) values ($1, $2, 'ponto_oficial', true)`, [T, lojaC]);
    const D = dataNoFuso(new Date());
    const D1 = somarDias(D, 1);
    const [{ id: setorC }] = await q(`insert into setor (tenant_id, unidade_id, nome) values ($1, $2, 'Cozinha C') returning id`, [T, lojaC]);
    const [{ id: funcaoC }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Auxiliar PC', 'execucao') returning id`, [T]);
    const [{ id: turnoC }] = await q(
      `insert into turno (tenant_id, unidade_id, nome, hora_inicio, hora_fim) values ($1, $2, 'Manhã PC', '09:00', '17:00') returning id`,
      [T, lojaC],
    );
    let n = 100;
    const escalar = async (quem: string, data: string) => {
      const [{ id: et }] = await q(
        `insert into etiqueta (tenant_id, unidade_id, setor_id, funcao_id, sigla, contador) values ($1, $2, $3, $4, 'PC', $5) returning id`,
        [T, lojaC, setorC, funcaoC, ++n],
      );
      await q(`insert into escala_alocacao (tenant_id, unidade_id, data, turno_id, etiqueta_id, colaborador_id) values ($1, $2, $3, $4, $5, $6)`, [
        T,
        lojaC,
        data,
        turnoC,
        et,
        id[quem],
      ]);
    };
    await escalar('davi', D); // bateu a entrada e a saída
    await escalar('fabio', D); // não bateu
    await escalar('hugo', D); // sem CPF: não se sabe
    await escalar('fabio', D1); // amanhã: a leitura ainda não cobre
    const b = (fonte: number, func: number, c: string, data: string, hora: string) =>
      q(
        `insert into secullum_marcacao (tenant_id, banco_id, fonte_id, funcionario_id, cpf, equipamento_id, data, hora, tipo, origem)
         values ($1, $2, $3, $4, $5, 1, $6, $7, 0, 1)`,
        [T, B1, fonte, func, c, data, hora],
      );
    await b(990_001, 4, cpf.davi, D, '09:05');
    await b(990_002, 4, cpf.davi, D, '17:02');
    // A leitura das batidas que deu certo ao meio-dia (BRT) de hoje: cobre as faltas de hoje até as 12h, nunca as de amanhã.
    await q(`insert into secullum_leitura (tenant_id, tipo, ok, registros, em) values ($1, 'fonte', true, 0, $2)`, [T, `${D}T15:00:00Z`]);
    const leituraFalsa = { get: (cls: any) => (cls === PontoOficialLeituraService ? leitura : (() => { throw new Error('sem') })()) };
    const avisos = new MisterAvisosService(db, {} as any, {} as any, modulos, undefined, undefined, undefined, undefined, undefined, undefined, undefined, leituraFalsa as any);
    const daPraia = async (agora: Date) =>
      ((await (avisos as any).pontosEsquecidos((col: string) => sql`and ${sql.raw(col)} = ${T}::uuid`, agora)) as any[]).filter((s) => s.unidadeId === lojaC);
    // Hoje às 13h (BRT): o Fabio sem a entrada (a leitura das 12h cobre as 09h30); o Davi completo; o Hugo de fora.
    const hojeTarde = await daPraia(new Date(`${D}T16:00:00Z`));
    expect(hojeTarde.map((s) => s.chave).sort()).toEqual([`ponto:${(await alocacao('fabio', D))}:entrada`]);
    expect(hojeTarde[0]).toMatchObject({
      tipo: 'ponto_esquecido',
      titulo: 'Praia · Fabio Reis sem a entrada do ponto (turno das 09:00)',
      detalhe: ONDE_AJUSTAR_NA_SECULLUM,
    });
    // Amanhã às 13h: o turno de amanhã do Fabio NÃO abre (a última leitura é de hoje: "não li" ≠ "esqueceu"); o resumo de
    // ontem (hoje) traz o Fabio sem a entrada — e só ele.
    const amanha = await daPraia(new Date(`${D1}T16:00:00Z`));
    expect(amanha.filter((s) => s.dados?.modo === 'turno')).toEqual([]);
    const resumo = amanha.find((s) => s.dados?.modo === 'resumo');
    expect(resumo).toMatchObject({ chave: `ponto:${lojaC}:${D}`, dados: { faltas: 1 } });
    expect(resumo.detalhe).toBe(`• Fabio Reis, sem a entrada (turno das 09:00)\n\n${ONDE_AJUSTAR_NA_SECULLUM}`);
  });

  /** O id da alocação de uma pessoa num dia na loja Praia. */
  async function alocacao(quem: string, data: string): Promise<string> {
    return (await q(`select id::text from escala_alocacao where tenant_id = $1 and unidade_id = $2 and colaborador_id = $3 and data = $4`, [T, lojaC, id[quem], data]))[0].id;
  }

  it('PS-5: desligar pede a escolha do terminal — sem ela (ou fora de true/false), 400 e nada gravado', async () => {
    expect(await erroDe(ligacao.desligar(pres(), {}))).toEqual({
      status: 400,
      message: 'Diga o que acontece com o terminal de ponto do Regem nas lojas que saem da Secullum: "terminalVoltaAMarcar" (true ou false). Nada foi gravado.',
    });
    expect(await erroDe(ligacao.desligar(pres(), { terminalVoltaAMarcar: 'talvez' }))).toEqual({ status: 400, message: 'Informe "terminalVoltaAMarcar" (true ou false).' });
    expect((await lig(T)).estado).toBe('ligado');
    expect((await marcaDaLoja(T, lojaA)).ativo).toBe(true);
  });

  it('PS-5: "continua sem marcar" — o ponto do Regem segue desligado (409 PONTO_DO_REGEM_DESLIGADO) até o presidente religar o Terminal de Ponto em Visão C&O › Módulos do produto', async () => {
    const { modulos } = await parte2();
    const r: any = guardar(await ligacao.desligar(pres(), { terminalVoltaAMarcar: false }));
    expect(r).toMatchObject({ estado: 'desligado', terminalVoltaAMarcar: false, terminalDesligadoNa: 'lojas' });
    expect([...r.lojas].sort()).toEqual([lojaA, lojaC].sort());
    // A marca DESLIGADA (desce para a loja), o período fechado com a escolha, o Terminal de Ponto desligado nas duas lojas.
    expect((await marcaDaLoja(T, lojaA)).ativo).toBe(false);
    expect((await marcaDaLoja(T, lojaC)).ativo).toBe(false);
    expect(await q(`select terminal_volta_a_marcar as volta from secullum_loja_periodo where tenant_id = $1 and unidade_id = $2 and ate is not null`, [T, lojaA])).toEqual([
      { volta: false },
    ]);
    const estado: any = await modulos.estado(T);
    expect(estado.porUnidade[lojaA]).toEqual({ terminal_ponto: false });
    expect(estado.porUnidade[lojaC]).toEqual({ terminal_ponto: false });
    expect(auditoria.concat(auditoriaDosModulos).find((a) => a.acao === 'modulo_desativado' && a.detalhe?.motivo === 'saiu_da_secullum')).toMatchObject({
      tipo: 'modulos',
      detalhe: { modulo: 'terminal_ponto', escopo: 'loja' },
    });
    const desligado = { status: 409, code: CODIGO_PONTO_DO_REGEM_DESLIGADO, message: FRASE_PONTO_DO_REGEM_DESLIGADO };
    for (const origem of ['terminal', 'web']) expect(await erroCom(marcar(T, id.ana, lojaA, origem))).toMatchObject(desligado);
    expect(await comoLoja(() => erroCom(marcar(T, id.ana, lojaA, 'web')))).toMatchObject(desligado);
    expect(await situacaoDoPontoParaATela(db, T, lojaA, id.ana)).toMatchObject({ pontoNaSecullum: false, pontoDoRegemDesligado: true, codigo: CODIGO_PONTO_DO_REGEM_DESLIGADO });
    expect((await modulos.meus({ tenantId: T, unidadeId: lojaA } as any)).ponto_oficial).toBe(false);
    // O presidente religa o Terminal de Ponto da Centro (o caminho que já existe): a marca sai e a loja volta a marcar; a Praia,
    // ainda desligada, continua sem marcar.
    expect(await modulos.setar(pres(), { unidadeId: lojaA, modulo: 'terminal_ponto', ativo: true })).toEqual({ ok: true });
    expect(await marcaDaLoja(T, lojaA)).toBeUndefined();
    expect(auditoriaDosModulos.find((a) => a.acao === 'modulo_ativado')).toMatchObject({ detalhe: { modulo: 'terminal_ponto', pontoDoRegemReligado: [lojaA] } });
    expect(await marcar(T, id.ana, lojaA, 'web')).toMatchObject({ tipo: 'entrada', unidadeId: lojaA });
    expect(await erroCom(marcar(T, id.davi, lojaC, 'web'))).toMatchObject(desligado);
  });

  it('PS-5: com uma loja só, o Terminal de Ponto desligado vai na rede (a tela de módulos só mostra a rede) e religar a rede volta a marcar', async () => {
    const { modulos } = await parte2();
    // A T2 liga de novo (a senha nova do teste da senha): banco e loja com o "ciente" — a loja entra (a marca e o período).
    expect(guardar(await ligacao.ligar(presT2(), { email: 'rh@outra.test', senha: SENHA_NOVA }))).toMatchObject({ passo: 'banco' });
    guardar(await ligacao.escolherBanco(presT2(), { bancoId: B2 }));
    guardar(await ligacao.gravarLojas(presT2(), { lojas: [{ unidadeId: lojaT2, usar: true, tipoRelogio: 'rep_p' }], ciente: true }));
    expect((await marcaDaLoja(T2, lojaT2)).ativo).toBe(true);
    expect(await q(`select 1 from secullum_loja_periodo where tenant_id = $1 and ate is null`, [T2])).toHaveLength(1);
    // Uma exceção antiga da loja (de quando havia outra loja) — sairia vencendo o "ligar" da rede: sai junto.
    await q(`insert into modulo_ativacao (tenant_id, unidade_id, modulo, ativo) values ($1, $2, 'terminal_ponto', true)`, [T2, lojaT2]);
    const r: any = guardar(await ligacao.desligar(presT2(), { terminalVoltaAMarcar: false }));
    expect(r).toMatchObject({ terminalVoltaAMarcar: false, lojas: [lojaT2], terminalDesligadoNa: 'rede' });
    expect(await q(`select unidade_id, ativo from modulo_ativacao where tenant_id = $1 and modulo = 'terminal_ponto'`, [T2])).toEqual([
      { unidade_id: null, ativo: false },
    ]);
    expect(await erroCom(marcar(T2, id.lia, lojaT2, 'web'))).toMatchObject({ status: 409, code: CODIGO_PONTO_DO_REGEM_DESLIGADO });
    expect(await modulos.setar(presT2(), { unidadeId: null, modulo: 'terminal_ponto', ativo: true })).toEqual({ ok: true });
    expect(await marcaDaLoja(T2, lojaT2)).toBeUndefined();
    expect(await marcar(T2, id.lia, lojaT2, 'web')).toMatchObject({ tipo: 'entrada', unidadeId: lojaT2 });
  });

  it('PS-11: o arquivo do ponto do mês — a loja da Secullum leva o resumo da Secullum (as horas, nada em R$; sem cálculo, "ainda não chegou", nunca zero) e sai do arquivo do Regem; a decisão é por loja', async () => {
    const { ponto } = await parte2();
    const T3 = randomUUID(); // "Mês da Secullum": a Serra e o Vale batem na Secullum em janeiro; o Rio, no ponto do Regem
    const T4 = randomUUID(); // "Lista que não chegou": na Secullum, sem a lista de pessoas lida
    const B4 = B1 + 3;
    const B5 = B1 + 4;
    const CNPJ_S = cnpjDeTeste(`${base8()}0001`);
    const COMP = '2026-01-01';
    const NO_DIA_2 = new Date('2026-02-02T15:00:00Z'); // 12:00 de 02/02 em Brasília: na janela do aviso de janeiro
    await q(`insert into empresa (id, nome) values ($1, 'Mês da Secullum'), ($2, 'Lista que não chegou')`, [T3, T4]);
    const loja = async (t: string, nome: string) =>
      (await q(`insert into unidade (tenant_id, nome, timezone) values ($1, $2, 'America/Sao_Paulo') returning id::text as id`, [t, nome]))[0].id as string;
    const serra = await loja(T3, 'Serra');
    const vale = await loja(T3, 'Vale');
    const rio = await loja(T3, 'Rio');
    const lago = await loja(T4, 'Lago');
    const p3: Record<string, string> = {};
    const cpf3: Record<string, string> = {};
    const colab3 = async (t: string, chave: string, nome: string, unidade: string | null, comCpf = true) => {
      const [{ id: novo }] = await q(`insert into colaborador (tenant_id, nome, unidade_id) values ($1, $2, $3) returning id::text as id`, [t, nome, unidade]);
      p3[chave] = novo;
      if (!comCpf) return;
      cpf3[chave] = cpfDeTeste(`${7 + (Object.keys(cpf3).length % 3)}${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}${Object.keys(cpf3).length % 10}`);
      await q(`insert into colaborador_dados_pessoais (colaborador_id, tenant_id, cpf) values ($1, $2, $3)`, [novo, t, cpf3[chave]]);
    };
    await colab3(T3, 'sara', 'Sara Alves', serra); // o cálculo do mês inteiro
    await colab3(T3, 'saulo', 'Saulo Prado', serra); // o cálculo do mês inteiro
    await colab3(T3, 'sonia', 'Sonia Brito', serra); // o cálculo só até 20/01: ainda não chegou o do mês
    await colab3(T3, 'saiu', 'Saiu Antes', serra); // saiu da empresa em dezembro: não conta em janeiro
    await colab3(T3, 'semCpf', 'Sem CPF', serra, false); // sem o CPF: não se sabe quem é na Secullum
    await colab3(T3, 'vera', 'Vera Lima', vale); // na Secullum desde 20/01, sem o cálculo
    await colab3(T3, 'rui', 'Rui Lopes', rio); // ponto do Regem
    await colab3(T3, 'nina', 'Nina Sem Loja', null); // sem loja: fica no arquivo do Regem
    await colab3(T4, 'leo', 'Leo Matos', lago);
    await q(`insert into secullum_ligacao (tenant_id, estado, banco_id, desligado_em) values ($1, 'desligado', $2, now()), ($3, 'desligado', $4, now())`, [T3, B4, T4, B5]);
    await q(`insert into secullum_loja (tenant_id, unidade_id, usa_ponto_oficial, empresa_documento) values ($1, $2, false, $4), ($1, $3, false, $4)`, [T3, serra, vale, CNPJ_S]);
    // Os períodos (a meia-noite de Brasília = 03:00 UTC): a Serra o mês inteiro; o Vale desde 20/01; o Rio só em fevereiro (e
    // um período que acabou EXATAMENTE na virada para janeiro, que não conta); o Lago o mês inteiro.
    await q(
      `insert into secullum_loja_periodo (tenant_id, unidade_id, de, ate) values
         ($1, $2, '2025-12-01T03:00:00Z', '2026-02-15T03:00:00Z'),
         ($1, $3, '2026-01-20T13:00:00Z', '2026-02-15T03:00:00Z'),
         ($1, $4, '2025-11-01T03:00:00Z', '2026-01-01T03:00:00Z'),
         ($1, $4, '2026-02-10T13:00:00Z', null),
         ($5, $6, '2025-12-01T03:00:00Z', null)`,
      [T3, serra, vale, rio, T4, lago],
    );
    for (const [f, nome, chave, demissao] of [
      [11, 'SARA ALVES', 'sara', null],
      [12, 'SAULO PRADO', 'saulo', null],
      [13, 'SONIA BRITO', 'sonia', null],
      [14, 'SAIU ANTES', 'saiu', '2025-12-20'],
      [21, 'VERA LIMA', 'vera', null],
    ] as const)
      await q(
        `insert into secullum_pessoa (tenant_id, banco_id, funcionario_id, nome, cpf, empresa_documento, admissao, demissao) values ($1, $2, $3, $4, $5, $6, '2025-01-10', $7::date)`,
        [T3, B4, f, nome, cpf3[chave], CNPJ_S, demissao],
      );
    const calculo = (f: number, ate: string, totais: string[]) =>
      q(
        `insert into secullum_calculo (tenant_id, banco_id, funcionario_id, competencia, ate, colunas, totais) values ($1, $2, $3, $4::date, $5::date, $6::jsonb, $7::jsonb)
         on conflict (tenant_id, banco_id, funcionario_id, competencia) do update set ate = excluded.ate, totais = excluded.totais`,
        [T3, B4, f, COMP, ate, JSON.stringify(['Normais', 'Not.', 'Ex50%']), JSON.stringify(totais)],
      );
    await calculo(11, '2026-01-31', ['176:00', '10:00', '05:30']);
    await calculo(12, '2026-01-31', ['160:00', '00:00', '02:00']);
    await calculo(13, '2026-01-20', ['100:00', '00:00', '00:00']);
    // A escala de janeiro: a Sara (Serra, na Secullum) e o Rui (Rio) no dia 15; o Rui bateu só a entrada.
    const escalar3 = async (quem: string, unidade: string, n: number) => {
      const [{ id: setor3 }] = await q(`insert into setor (tenant_id, unidade_id, nome) values ($1, $2, $3) returning id`, [T3, unidade, `Setor ${n}`]);
      const [{ id: funcao3 }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, $2, 'execucao') returning id`, [T3, `Função ${n}`]);
      const [{ id: turno3 }] = await q(
        `insert into turno (tenant_id, unidade_id, nome, hora_inicio, hora_fim) values ($1, $2, $3, '09:00', '17:00') returning id`,
        [T3, unidade, `Turno ${n}`],
      );
      const [{ id: et }] = await q(
        `insert into etiqueta (tenant_id, unidade_id, setor_id, funcao_id, sigla, contador) values ($1, $2, $3, $4, 'MS', $5) returning id`,
        [T3, unidade, setor3, funcao3, n],
      );
      await q(`insert into escala_alocacao (tenant_id, unidade_id, data, turno_id, etiqueta_id, colaborador_id) values ($1, $2, '2026-01-15', $3, $4, $5)`, [
        T3,
        unidade,
        turno3,
        et,
        p3[quem],
      ]);
    };
    await escalar3('sara', serra, 1);
    await escalar3('rui', rio, 2);
    await q(`insert into ponto_marcacao (tenant_id, unidade_id, colaborador_id, nsr, tipo, marcado_em) values ($1, $2, $3, $4, 'entrada', '2026-01-15T12:05:00Z')`, [
      T3,
      rio,
      p3.rui,
      Math.floor(Math.random() * 9e9) + 1e9,
    ]);

    const leituraFalsa = { get: (cls: any) => (cls === PontoOficialLeituraService ? leitura : (() => { throw new Error('sem'); })()) };
    const avisos = new MisterAvisosService(db, {} as any, {} as any, {} as any, undefined, undefined, undefined, undefined, undefined, undefined, undefined, leituraFalsa as any);
    const doMes = async (t: string) => (await (avisos as any).pontosDoMes((col: string) => sql`and ${sql.raw(col)} = ${t}::uuid`, NO_DIA_2)) as any[];
    const SERRA_PARCIAL = '• Serra: 2 de 3 pessoas · 336 h normais · 7 h 30 min extras · 10 h noturnas — o cálculo da outra ainda não chegou.';
    // O Vale bate na Secullum só desde 20/01 (item 4 das lacunas: cada dia de uma fonte só) — a linha diz os dias dela.
    const VALE = '• Vale (de 20/01 a 31/01; antes, no arquivo do Regem): o resumo de janeiro ainda não chegou ao Regem.';
    const CABECA = 'Pela Secullum (o arquivo oficial do ponto destas lojas sai da Secullum):';

    // 1) Sem o fechamento do Regem ainda: só o resumo da Secullum — sem arquivo do Regem (nem o PDF, nem "Enviar ao contador").
    const [s1, ...mais1] = await doMes(T3);
    expect(mais1).toEqual([]);
    expect(s1).toEqual({
      tenantId: T3,
      unidadeId: null,
      tipo: 'ponto_do_mes',
      chave: 'ponto-mes:2026-01-01',
      titulo: 'Ponto de janeiro · Mês da Secullum (1 a 31/01)',
      detalhe: `${CABECA}\n${SERRA_PARCIAL}\n${VALE}`,
      dados: { competencia: COMP, empresa: 'Mês da Secullum', contadorId: null, contadorFinal: null, arquivoDoRegem: false, lojasDaSecullum: 2 },
    });
    expect(temArquivoDoRegem(s1.dados)).toBe(false);
    expect(s1.detalhe).not.toMatch(/R\$|\b0 h\b|\b0 min\b/); // nada em R$; o que não chegou nunca vira zero

    // 2) O fechamento do Regem (a rotina do dia 1): só as pessoas das lojas fora da Secullum — o Rui, com a batida que falta; a
    //    Sara (Serra) fica fora do arquivo do Regem. O aviso junta as duas partes, com o envio do arquivo do Regem.
    const f = await ponto.gerarFechamento(T3, COMP);
    expect(f).toMatchObject({ status: 'pendente', totalColaboradores: 1, totalPendencias: 1 });
    const [{ pendencias }] = await q(`select pendencias from ponto_fechamento where tenant_id = $1 and competencia = $2::date`, [T3, COMP]);
    expect(pendencias.map((x: any) => x.nome)).toEqual(['Rui Lopes']);
    const [{ id: contadorId }] = await q(
      `insert into contador (tenant_id, nome, whatsapp, cadastrado_por_id) values ($1, 'Contabilidade Serra', '5521998761234', $2) returning id::text as id`,
      [T3, p3.rui],
    );
    const [s2] = await doMes(T3);
    expect(s2.detalhe).toBe(
      `Lojas do ponto do Regem: 1 colaborador · 1 pendente (Rui Lopes, 15/01).\n\n${CABECA}\n${SERRA_PARCIAL}\n${VALE}\n\n` +
        'O arquivo do Regem vai à contabilidade? Contabilidade Serra (WhatsApp final 1234).',
    );
    expect(s2.dados).toEqual({ competencia: COMP, empresa: 'Mês da Secullum', contadorId, contadorFinal: '1234', arquivoDoRegem: true, lojasDaSecullum: 2 });
    expect(temArquivoDoRegem(s2.dados)).toBe(true);
    expect(s2.detalhe).not.toContain('98761234');

    // 3) Chegou o cálculo do mês inteiro da Sonia: a Serra completa.
    await calculo(13, '2026-01-31', ['100:00', '00:00', '00:00']);
    expect((await doMes(T3))[0].detalhe).toContain('\n• Serra: 3 pessoas · 436 h normais · 7 h 30 min extras · 10 h noturnas.\n');

    // 4) O espelho em PDF do Regem (o mesmo da tela e do "Enviar ao contador"): sem as pessoas da Serra (o mês inteiro na
    //    Secullum); a Vera (Vale, na Secullum só desde 20/01) entra com os dias de antes (item 4 das lacunas).
    const espelho = jest.spyOn(ponto, 'espelho');
    try {
      const { buffer } = await ponto.gerarEspelhoMensalPdf(T3, COMP);
      expect(buffer.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      const noPdf = new Set(espelho.mock.calls.map((c) => String(c[1])));
      expect([...noPdf].sort()).toEqual([p3.nina, p3.rui, p3.vera].sort());
    } finally {
      espelho.mockRestore();
    }

    // 5) Mandado o arquivo do Regem do mês: o aviso do mês terminou (nem a parte da Secullum fica).
    await q(`update ponto_fechamento set status = 'enviado' where tenant_id = $1 and competencia = $2::date`, [T3, COMP]);
    expect(await doMes(T3)).toEqual([]);

    // 6) A lista de pessoas da Secullum que nunca chegou: "ainda não chegou", nunca "ninguém".
    expect(await leitura.resumoDoMes(T4, COMP)).toEqual([
      { unidadeId: lago, nome: 'Lago', pessoas: null, comCalculo: 0, horas: null, de: '2026-01-01', ate: '2026-01-31', mesInteiro: true },
    ]);
    expect((await doMes(T4))[0].detalhe).toBe(`${CABECA}\n• Lago: o resumo de janeiro ainda não chegou ao Regem.`);
    // 7) Outra empresa não vê nada destas (V130): a T não teve loja na Secullum em janeiro.
    expect(await leitura.resumoDoMes(T, COMP)).toEqual([]);
    expect(await doMes(T)).toEqual([]);
  });

  it('a limpeza diária: as marcações recusadas no envio com mais de 70 dias saem (como as cópias); as recentes e as de outra empresa ficam; no servidor da loja não roda', async () => {
    const velha = randomUUID();
    const recente = randomUUID();
    const deOutra = randomUUID();
    await q(
      `insert into ponto_marcacao_recusada (id, tenant_id, unidade_id, colaborador_id, tipo, marcado_em, marcado_em_corrigido) values
         ($1, $4, $5, $6, 'entrada', now() - interval '71 days', now() - interval '71 days'),
         ($2, $4, $5, $6, 'entrada', now() - interval '69 days', now() - interval '69 days'),
         ($3, $7, $8, $9, 'entrada', now() - interval '71 days', now() - interval '71 days')`,
      [velha, recente, deOutra, T, lojaA, id.ana, T2, lojaT2, id.lia],
    );
    const ficaram = async () =>
      (await q(`select id::text as id from ponto_marcacao_recusada where id = any($1::uuid[])`, [[velha, recente, deOutra]])).map((r) => r.id).sort();
    expect(await comoLoja(() => leitor.limparDesligadas(T))).toBe(0);
    expect(await ficaram()).toEqual([velha, recente, deOutra].sort());
    expect(await leitor.limparDesligadas(T)).toBe(1);
    expect(await ficaram()).toEqual([recente, deOutra].sort());
  });

  // ── Parte 4: as lacunas da PR (o protótipo aprovado e as decisões tomadas pela regra das recomendadas, 19/12/2026) ──

  it('lacunas: a escolha do banco com as contagens; quem ligou; o "casou" pelo CPF; "Conferir de novo" (um por minuto, só a gestão)', async () => {
    // A T2 vê dois bancos: cada um com as empresas e os funcionários sem saída (o protótipo: "2 empresas · 17 funcionários").
    const r2: any = guardar(await ligacao.ligar(presT2(), { email: 'rh@outra.test', senha: (fake.contas.get('rh@outra.test') as Conta).senha }));
    expect(r2.passo).toBe('banco');
    expect(r2.bancos.find((b: any) => b.id === B2)).toMatchObject({ empresas: 1, funcionarios: 1 });
    expect(r2.bancos.find((b: any) => b.id === B3)).toMatchObject({ empresas: 0, funcionarios: 0 });
    // A T liga de novo a loja Centro e lê.
    guardar(await ligacao.ligar(pres(), { email: 'rh@burger.test', senha: (fake.contas.get('rh@burger.test') as Conta).senha }));
    guardar(await ligacao.gravarLojas(pres(), { lojas: [{ unidadeId: lojaA, usar: true, tipoRelogio: 'rep_c_1510' }], ciente: true }));
    expect(await consulta.situacao(pres(), null)).toMatchObject({ estado: 'ligado', ligadoPor: 'Rafael Mota' });
    await vencerLeitura(T);
    await leitor.lerEmpresa(T);
    const p: any = await consulta.pessoas(pres(), lojaA);
    const ana = p.noRegem.find((x: any) => x.colaboradorId === id.ana);
    expect(ana).toMatchObject({ situacao: 'casado' });
    expect(Number.isFinite(Date.parse(ana.casadoEm))).toBe(true);
    expect(p.noRegem.find((x: any) => x.colaboradorId === id.hugo).casadoEm).toBeNull(); // sem CPF: não casou
    // "Conferir de novo": logo depois da leitura, espera 1 minuto (429); depois pede — e repetir enquanto espera não muda nada.
    expect(await erroDe(ligacao.conferirPessoas(ger()))).toEqual({
      status: 429,
      message: 'A lista de pessoas foi conferida agora há pouco. Espere um minuto e tente de novo.',
    });
    await q(`update secullum_ligacao set funcionarios_lidos_em = now() - interval '2 minutes' where tenant_id = $1`, [T]);
    expect(await ligacao.conferirPessoas(ger())).toEqual({ pedido: true });
    expect(await ligacao.conferirPessoas(pres())).toEqual({ pedido: true });
    expect(await lig(T)).toMatchObject({ funcionarios_reler: true });
    expect(await erroDe(ligacao.conferirPessoas(usuario('execucao', id.ana)))).toMatchObject({ status: 403 });
    expect(new Reflector().getAllAndOverride(ROLES_KEY, [PontoOficialController.prototype.conferirPessoas, PontoOficialController])).toEqual([
      'presidente',
      'gerente',
    ]);
    // A leitura seguinte relê a lista e o casamento continua.
    await vencerLeitura(T);
    await leitor.lerEmpresa(T);
    expect(await lig(T)).toMatchObject({ funcionarios_reler: false });
  });

  it('lacunas: o "há X min" (a hora esperada e o agora do servidor); o mês com os dias trabalhados, o atraso em minutos e as colunas que a loja não tem como nulas', async () => {
    const h: any = await consulta.hoje(pres(), lojaA);
    expect(new Date(h.agora).toISOString()).toBe(h.agora);
    const comEscala = h.pessoas.filter((x: any) => x.escala);
    expect(comEscala.length).toBeGreaterThan(0);
    for (const x of comEscala) expect(Number.isFinite(Date.parse(x.esperadoEm))).toBe(true);
    for (const x of h.pessoas.filter((y: any) => !y.escala)) expect(x.esperadoEm).toBeNull();
    // A coluna "Trab." e a "Atras." que a loja configurou aparecem; a "Faltas", que ela não tem, fica nula (nunca zero).
    await q(
      `insert into secullum_calculo (tenant_id, banco_id, funcionario_id, competencia, ate, colunas, linhas, totais) values ($1, $2, 1, $3::date, $4::date, $5::jsonb, '[]'::jsonb, $6::jsonb)
       on conflict (tenant_id, banco_id, funcionario_id, competencia) do update set colunas = excluded.colunas, totais = excluded.totais, linhas = excluded.linhas`,
      [T, B1, `${hoje.slice(0, 7)}-01`, hoje, JSON.stringify(['Normais', 'Trab.', 'Atras.']), JSON.stringify(['08:00', '08:30', '00:15'])],
    );
    const m: any = await consulta.mes(pres(), lojaA, { competencia: hoje.slice(0, 7) });
    const anaNoMes = m.pessoas.find((x: any) => x.colaboradorId === id.ana);
    expect(anaNoMes.doCalculo).toEqual({ trabalhadas: 510, atrasos: 15, faltas: null });
    for (const x of m.pessoas.filter((y: any) => y.situacao === 'ligado')) {
      expect(Number.isInteger(x.diasTrabalhados)).toBe(true);
      expect(Number.isInteger(x.atrasoMin)).toBe(true);
    }
    const semLigacao = m.pessoas.find((x: any) => x.colaboradorId === id.hugo);
    expect(semLigacao).toMatchObject({ situacao: 'sem_ligacao', diasTrabalhados: 0, atrasoMin: 0, doCalculo: null });
  });

  it('lacunas: o "Meu ponto" na loja da Secullum — os 7 dias da própria pessoa ("não li" ≠ "sem batida"); quem não está ligado diz o motivo; só o colaborador do token', async () => {
    const seis = somarDias(hoje, -6);
    const cinco = somarDias(hoje, -5);
    // O dia de 6 atrás sem leitura nenhuma; o de 5 atrás lido, sem batida.
    await q(`delete from secullum_cartao where tenant_id = $1 and data = any($2::date[])`, [T, [seis, cinco]]);
    await q(`delete from secullum_cartao_lido where tenant_id = $1 and data = $2::date`, [T, seis]);
    await q(
      `insert into secullum_cartao_lido (tenant_id, banco_id, empresa_documento, data) values ($1, $2, $3, $4::date) on conflict do nothing`,
      [T, B1, CNPJ_A, cinco],
    );
    const r: any = await leitura.minhasBatidas(T, id.ana);
    expect(r).toMatchObject({ ligado: true, motivo: null });
    expect(r.dias.map((d: any) => d.data)).toEqual([0, 1, 2, 3, 4, 5, 6].map((n) => somarDias(hoje, -n)));
    expect(r.dias[6]).toMatchObject({ data: seis, situacao: 'nao_lido', batidas: [], lidoEm: null });
    expect(r.dias[5]).toMatchObject({ data: cinco, situacao: 'sem_batida', batidas: [] });
    for (const d of r.dias) expect(['lido', 'incompleto', 'sem_batida', 'nao_lido']).toContain(d.situacao);
    expect(await leitura.minhasBatidas(T, id.ivo)).toMatchObject({ ligado: false, motivo: 'sem_ponto_oficial', dias: [] }); // a Bairro
    expect(await leitura.minhasBatidas(T, id.hugo)).toMatchObject({ ligado: false, motivo: 'sem_cpf', dias: [] });
    expect(await leitura.minhasBatidas(T2, id.ana)).toMatchObject({ ligado: false, motivo: 'sem_colaborador', dias: [] }); // de outra empresa
    expect(await leitura.minhasBatidas(T, 'nao-e-id')).toMatchObject({ ligado: false, motivo: 'sem_colaborador' });
    // A rota: sempre o colaborador do token (não há parâmetro para pedir outra pessoa).
    expect(await new PontoOficialMeuController(leitura).batidas(usuario('execucao', id.ana))).toEqual(r);
  });

  it('lacunas: o console — a gaveta (sem pessoa) e as ações pela situação que a tela mostrou (409), com a auditoria na transação e sem gravar de novo o que já estava; pausada, a rotina não lê', async () => {
    const dms = { sub: randomUUID(), nome: 'Técnico da DMS', perfil: 'tecnico' };
    const auditDms = async (acao: string) => q(`select detalhe from distribuicao_auditoria where alvo = $1 and acao = $2 order by criado_em`, [T, acao]);
    const d: any = await consoleSvc.detalhe(T);
    expect(d).toMatchObject({ situacao: 'lendo', acoes: ['ler_agora', 'pausar'], credencialGuardada: true });
    expect(d.trilha.some((x: any) => /leitura das batidas/.test(x.texto))).toBe(true);
    const texto = JSON.stringify(d);
    expect(texto).not.toContain('rh@burger.test');
    for (const c of Object.values(cpf)) expect(texto).not.toContain(c);
    expect(await erroDe(consoleSvc.detalhe('nao-e-id'))).toMatchObject({ status: 400 });
    expect(await erroDe(consoleSvc.detalhe(randomUUID()))).toMatchObject({ status: 404 });
    // Ler agora: a próxima volta lê; repetir enquanto espera não grava de novo.
    await q(`update secullum_ligacao set proxima_leitura_em = now() + interval '5 minutes' where tenant_id = $1`, [T]);
    expect(await consoleSvc.agir(T, 'ler_agora', { situacaoVista: 'lendo' }, dms)).toEqual({ ok: true, jaEstava: false, situacao: 'lendo' });
    expect(await consoleSvc.agir(T, 'ler_agora', { situacaoVista: 'lendo' }, dms)).toEqual({ ok: true, jaEstava: true, situacao: 'lendo' });
    expect(await auditDms('ponto_oficial_ler_agora')).toHaveLength(1);
    // Pausar: o motivo é obrigatório; campo a mais é 400; a situação vista tem de valer para a ação.
    expect(await erroDe(consoleSvc.agir(T, 'pausar', { situacaoVista: 'lendo' }, dms))).toMatchObject({ status: 400 });
    expect(await erroDe(consoleSvc.agir(T, 'pausar', { situacaoVista: 'lendo', motivo: 'x', outro: 1 }, dms))).toMatchObject({ status: 400 });
    expect(await erroDe(consoleSvc.agir(T, 'pausar', { situacaoVista: 'suspensa', motivo: 'x' }, dms))).toMatchObject({ status: 409 });
    // A auditoria na MESMA transação: se ela não grava (o id do console inválido), a pausa não acontece.
    expect(await erroDe(consoleSvc.agir(T, 'pausar', { situacaoVista: 'lendo', motivo: 'Teste' }, { sub: 'nao-e-uuid', nome: 'x', perfil: 'tecnico' }))).not.toBe(
      'passou',
    );
    expect(await lig(T)).toMatchObject({ pausada_em: null });
    expect(await consoleSvc.agir(T, 'pausar', { situacaoVista: 'lendo', motivo: 'Suporte investigando a conta' }, dms)).toEqual({
      ok: true,
      jaEstava: false,
      situacao: 'pausada',
    });
    expect((await auditDms('ponto_oficial_pausar')).map((a) => a.detalhe)).toEqual([{ situacaoVista: 'lendo', motivo: 'Suporte investigando a conta' }]);
    expect(await consoleSvc.agir(T, 'pausar', { situacaoVista: 'lendo', motivo: 'De novo' }, dms)).toEqual({ ok: true, jaEstava: true, situacao: 'pausada' });
    expect(await auditDms('ponto_oficial_pausar')).toHaveLength(1);
    // Pausada, a rotina não lê (mesmo vencida) e nada se apaga.
    await vencerLeitura(T);
    const [{ n: antes }] = await q(`select count(*)::int as n from secullum_marcacao where tenant_id = $1`, [T]);
    expect(await leitor.lerEmpresa(T)).toBeNull();
    expect((await leitor.umaVolta(T)).empresas).toBe(0);
    expect((await q(`select count(*)::int as n from secullum_marcacao where tenant_id = $1`, [T]))[0].n).toBe(antes);
    expect(await consoleSvc.detalhe(T)).toMatchObject({ situacao: 'pausada', acoes: ['retomar'], pausaMotivo: 'Suporte investigando a conta' });
    expect((await consoleSvc.visao()).empresas.find((e: any) => e.tenantId === T)).toMatchObject({ situacao: 'pausada', pausada: true, acoes: ['retomar'] });
    expect(await erroDe(consoleSvc.agir(T, 'ler_agora', { situacaoVista: 'lendo' }, dms))).toMatchObject({ status: 409 });
    // Retomar: a leitura volta na próxima volta.
    expect(await consoleSvc.agir(T, 'retomar', { situacaoVista: 'pausada' }, dms)).toEqual({ ok: true, jaEstava: false, situacao: 'lendo' });
    expect(await lig(T)).toMatchObject({ pausada_em: null, pausa_motivo: null });
    // Tentar de novo: só na suspensa — UMA tentativa (recusas 2); a Secullum aceitando, volta a "Ligado".
    expect(await erroDe(consoleSvc.agir(T, 'tentar_de_novo', { situacaoVista: 'lendo' }, dms))).toMatchObject({ status: 409 });
    await q(
      `update secullum_ligacao set estado = 'precisa_religar', recusas = 3, proxima_tentativa_em = null, token_cifrado = null, token_vence_em = null where tenant_id = $1`,
      [T],
    );
    expect(await consoleSvc.detalhe(T)).toMatchObject({ situacao: 'suspensa', acoes: ['tentar_de_novo'] });
    expect(await consoleSvc.agir(T, 'tentar_de_novo', { situacaoVista: 'suspensa' }, dms)).toEqual({ ok: true, jaEstava: false, situacao: 'precisa_religar' });
    expect(await lig(T)).toMatchObject({ recusas: 2 });
    await leitor.lerEmpresa(T);
    expect(await lig(T)).toMatchObject({ estado: 'ligado', recusas: 0 });
    // A trilha com as ações da DMS — sem o nome de quem fez.
    const t2: any = await consoleSvc.detalhe(T);
    expect(t2.trilha.map((x: any) => x.texto)).toEqual(
      expect.arrayContaining([
        'Leitura pedida pela DMS.',
        'Leitura pausada pela DMS: Suporte investigando a conta.',
        'Leitura retomada pela DMS.',
        'Nova tentativa de entrar pedida pela DMS.',
      ]),
    );
    expect(JSON.stringify(t2.trilha)).not.toContain('Técnico da DMS');
  });

  it('lacunas: a credencial guardada que não abre com a chave da DMS — a tela e o aviso do Mister não culpam a senha; o console mostra a causa; religar volta', async () => {
    await q(`update secullum_ligacao set credencial_cifrada = 'nao-abre', token_cifrado = null, token_vence_em = null where tenant_id = $1`, [T]);
    await vencerLeitura(T);
    await leitor.lerEmpresa(T);
    expect(await lig(T)).toMatchObject({ estado: 'precisa_religar', erro_tipo: 'credencial_nao_abre' });
    const s: any = await consulta.situacao(pres(), null);
    expect(s).toMatchObject({ estado: 'precisa_religar', frase: FRASE_O_PONTO_PAROU_SEM_CULPAR_A_SENHA });
    const [aviso, ...mais] = await senhaNoMister(T);
    expect(mais).toEqual([]);
    expect(aviso).toMatchObject({
      tipo: 'ponto_oficial_parou',
      titulo: 'O ponto parou de chegar da Secullum',
      detalhe: 'Para voltar, religue informando de novo a senha do usuário da Secullum.',
    });
    expect(`${aviso.titulo} ${aviso.detalhe} ${s.frase}`).not.toMatch(/senha da Secullum mudou/);
    expect(await consoleSvc.detalhe(T)).toMatchObject({ erroTipo: 'credencial_nao_abre' });
    guardar(await ligacao.religar(pres(), { email: 'rh@burger.test', senha: (fake.contas.get('rh@burger.test') as Conta).senha }));
    expect(await lig(T)).toMatchObject({ estado: 'ligado' });
  });

  it('lacunas, item 4: o mês da troca com a ligação no dia 15 — antes, o arquivo do Regem; do dia 15 em diante, a Secullum (as pendências, o fechamento, o resumo do Mister e a lista dos fechamentos)', async () => {
    const { ponto } = await parte2();
    const T5 = randomUUID();
    const B6 = B1 + 5;
    const CNPJ5 = cnpjDeTeste(`${base8()}0001`);
    const COMP2 = '2026-03-01';
    await q(`insert into empresa (id, nome) values ($1, 'Troca no Meio')`, [T5]);
    const loja = async (nome: string) =>
      (await q(`insert into unidade (tenant_id, nome, timezone) values ($1, $2, 'America/Sao_Paulo') returning id::text as id`, [T5, nome]))[0].id as string;
    const troca = await loja('Troca');
    const fixa = await loja('Fixa');
    const inteira = await loja('Inteira');
    const pessoa = async (nome: string, unidade: string, c: string | null) => {
      const [{ id: novo }] = await q(`insert into colaborador (tenant_id, nome, unidade_id) values ($1, $2, $3) returning id::text as id`, [T5, nome, unidade]);
      if (c) await q(`insert into colaborador_dados_pessoais (colaborador_id, tenant_id, cpf) values ($1, $2, $3)`, [novo, T5, c]);
      return novo as string;
    };
    const cpfTito = cpfDeTeste(`9${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}5`);
    const tito = await pessoa('Tito Troca', troca, cpfTito);
    const fabi = await pessoa('Fabi Fixa', fixa, null);
    const iris = await pessoa('Iris Inteira', inteira, null);
    // A escala: o Tito nos dias 10 (antes da troca) e 20 (depois); a Fabi (loja sem a Secullum) no dia 20; a Iris (na Secullum o
    // mês inteiro) no dia 10. Ninguém bateu no Regem: o dia escalado sem marcação é pendência — mas só no dia que é do Regem.
    let n = 100;
    const escalar = async (quem: string, unidade: string, dia: string) => {
      n++;
      const [{ id: setor5 }] = await q(`insert into setor (tenant_id, unidade_id, nome) values ($1, $2, $3) returning id`, [T5, unidade, `Setor ${n}`]);
      const [{ id: funcao5 }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, $2, 'execucao') returning id`, [T5, `Função ${n}`]);
      const [{ id: turno5 }] = await q(
        `insert into turno (tenant_id, unidade_id, nome, hora_inicio, hora_fim) values ($1, $2, $3, '09:00', '17:00') returning id`,
        [T5, unidade, `Turno ${n}`],
      );
      const [{ id: et }] = await q(
        `insert into etiqueta (tenant_id, unidade_id, setor_id, funcao_id, sigla, contador) values ($1, $2, $3, $4, 'TR', $5) returning id`,
        [T5, unidade, setor5, funcao5, n],
      );
      await q(`insert into escala_alocacao (tenant_id, unidade_id, data, turno_id, etiqueta_id, colaborador_id) values ($1, $2, $3::date, $4, $5, $6)`, [
        T5,
        unidade,
        dia,
        turno5,
        et,
        quem,
      ]);
    };
    await escalar(tito, troca, '2026-03-10');
    await escalar(tito, troca, '2026-03-20');
    await escalar(fabi, fixa, '2026-03-20');
    await escalar(iris, inteira, '2026-03-10');
    // A ligação: a Troca desde 15/03 às 10:00 de Brasília (13:00 UTC); a Inteira desde fevereiro.
    await q(`insert into secullum_ligacao (tenant_id, estado, banco_id, desligado_em) values ($1, 'desligado', $2, now())`, [T5, B6]);
    await q(`insert into secullum_loja (tenant_id, unidade_id, usa_ponto_oficial, empresa_documento) values ($1, $2, false, $3)`, [T5, troca, CNPJ5]);
    await q(
      `insert into secullum_loja_periodo (tenant_id, unidade_id, de, ate) values ($1, $2, '2026-03-15T13:00:00Z', '2026-04-10T03:00:00Z'), ($1, $3, '2026-02-20T13:00:00Z', '2026-04-10T03:00:00Z')`,
      [T5, troca, inteira],
    );
    // As pendências e o fechamento do Regem: o Tito só no dia 10 (o 20 é da Secullum); a Fabi no 20; a Iris fica de fora.
    const pend = await ponto.detectarPendenciasMes(T5, COMP2);
    const dias = (quem: string) => (pend.pendencias.find((x: any) => x.colaboradorId === quem)?.dias ?? []).map((d: any) => d.data);
    expect(dias(tito)).toEqual(['2026-03-10']);
    expect(dias(fabi)).toEqual(['2026-03-20']);
    expect(dias(iris)).toEqual([]);
    expect(pend.totalColaboradores).toBe(2);
    expect(await ponto.gerarFechamento(T5, COMP2)).toMatchObject({ totalColaboradores: 2, totalPendencias: 2 });
    // A lista dos fechamentos diz quais lojas ficaram fora do arquivo do Regem, e se a loja em uso esteve o mês inteiro.
    const [f] = await ponto.listarFechamentos(T5, 6, troca);
    expect(f.lojasDaSecullum).toEqual([
      { unidadeId: inteira, nome: 'Inteira', de: '2026-03-01', ate: '2026-03-31', mesInteiro: true },
      { unidadeId: troca, nome: 'Troca', de: '2026-03-15', ate: '2026-03-31', mesInteiro: false },
    ]);
    expect(f).toMatchObject({ todasNaSecullum: false, lojaAtualNaSecullum: false });
    expect((await ponto.listarFechamentos(T5, 6, inteira))[0]).toMatchObject({ lojaAtualNaSecullum: true });
    // O resumo da Secullum do Mister: só as linhas do dia 15 em diante (o dia 10 já está no arquivo do Regem).
    await q(
      `insert into secullum_pessoa (tenant_id, banco_id, funcionario_id, nome, cpf, empresa_documento, admissao) values ($1, $2, 31, 'TITO TROCA', $3, $4, '2025-01-10')`,
      [T5, B6, cpfTito, CNPJ5],
    );
    await q(
      `insert into secullum_calculo (tenant_id, banco_id, funcionario_id, competencia, ate, colunas, linhas, totais) values ($1, $2, 31, $3::date, '2026-03-31', $4::jsonb, $5::jsonb, $6::jsonb)`,
      [
        T5,
        B6,
        COMP2,
        JSON.stringify(['Normais', 'Ex50%']),
        JSON.stringify([
          { data: '2026-03-10', valores: ['08:00', '01:00'] },
          { data: '2026-03-20', valores: ['06:00', '00:30'] },
        ]),
        JSON.stringify(['14:00', '01:30']),
      ],
    );
    const resumo = await leitura.resumoDoMes(T5, COMP2);
    expect(resumo.find((l) => l.unidadeId === troca)).toEqual({
      unidadeId: troca,
      nome: 'Troca',
      pessoas: 1,
      comCalculo: 1,
      horas: { normais: 360, noturnas: 0, extras: 30 },
      de: '2026-03-15',
      ate: '2026-03-31',
      mesInteiro: false,
    });
    expect(linhaDaLojaDaSecullum(resumo.find((l) => l.unidadeId === troca) as any, COMP2)).toBe(
      '• Troca (de 15/03 a 31/03; antes, no arquivo do Regem): 1 pessoa · 6 h normais · 30 min extras · 0 min noturnas.',
    );
  });

  // Fase 8 da contratação (a conta do dia): `fonteDoDia` pelo CONTRATO — a mesma regra do fechamento (V74), o dia da ligação já
  // é da Secullum, o dia do "Desligar" já é do Regem, ligar de novo abre outro período, o dia no fuso da operação.
  it('fase 8: a fonte do dia pelo contrato — o dia da ligação já é da Secullum, o do "Desligar" já é do Regem, ligar de novo volta; a mesma regra do fechamento; nada vaza', async () => {
    const contrato: PontoOficialLeitura = leitura;
    const T6 = randomUUID();
    const T7 = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'Fonte do Dia'), ($2, 'Outra Empresa')`, [T6, T7]);
    const loja = async (nome: string) =>
      (await q(`insert into unidade (tenant_id, nome, timezone) values ($1, $2, 'America/Sao_Paulo') returning id::text as id`, [T6, nome]))[0].id as string;
    const troca = await loja('Troca e Volta');
    const nunca = await loja('Nunca Ligada');
    const madrugada = await loja('Ligada de Madrugada');
    // A Troca: ligada em 15/03 às 10:00 de Brasília, desligada em 20/03 às 15:00, ligada de novo em 25/03 às 10:00 (aberta).
    // A Madrugada: ligada em 15/03 às 02:30 UTC = 14/03 às 23:30 de Brasília (o dia é o do fuso da operação).
    await q(
      `insert into secullum_loja_periodo (tenant_id, unidade_id, de, ate) values
         ($1, $2, '2026-03-15T13:00:00Z', '2026-03-20T18:00:00Z'),
         ($1, $2, '2026-03-25T13:00:00Z', null),
         ($1, $3, '2026-03-15T02:30:00Z', null)`,
      [T6, troca, madrugada],
    );
    const fonte = (u: string, dia: string, t = T6) => contrato.fonteDoDia(t, u, dia);
    expect(await fonte(nunca, '2026-03-16')).toBe('regem');
    expect(await fonte(troca, '2026-02-28')).toBe('regem');
    expect(await fonte(troca, '2026-03-14')).toBe('regem');
    expect(await fonte(troca, '2026-03-15')).toBe('secullum'); // o dia da ligação
    expect(await fonte(troca, '2026-03-19')).toBe('secullum');
    expect(await fonte(troca, '2026-03-20')).toBe('regem'); // o dia do "Desligar"
    expect(await fonte(troca, '2026-03-24')).toBe('regem');
    expect(await fonte(troca, '2026-03-25')).toBe('secullum'); // ligada de novo
    expect(await fonte(troca, '2026-04-02')).toBe('secullum'); // o período aberto segue no mês seguinte
    expect(await fonte(madrugada, '2026-03-13')).toBe('regem');
    expect(await fonte(madrugada, '2026-03-14')).toBe('secullum'); // 23:30 de Brasília do dia 14
    // A loja de outra empresa não vaza: pela empresa errada, a Troca é do Regem.
    expect(await fonte(troca, '2026-03-16', T7)).toBe('regem');
    // A conferência da entrada (V158): o dia por ida e volta, a loja e a empresa como uuid.
    expect(await erroDe(fonte(troca, '2026-02-30'))).toMatchObject({ status: 400 });
    expect(await erroDe(fonte(troca, '16/03/2026'))).toMatchObject({ status: 400 });
    expect(await erroDe(fonte('loja-que-nao-e-uuid', '2026-03-16'))).toMatchObject({ status: 400 });
    expect(await erroDe(contrato.fonteDoDia('empresa', troca, '2026-03-16'))).toMatchObject({ status: 400 });
    // A MESMA regra do fechamento (V74): cada dia de março, pelo contrato e pelo `diasDaSecullumNoMes` + `diaDoRegem`.
    const dias = await diasDaSecullumNoMes(db, T6, '2026-03-01');
    for (let d = 1; d <= 31; d++) {
      const dia = `2026-03-${String(d).padStart(2, '0')}`;
      for (const u of [troca, nunca, madrugada]) {
        expect({ u, dia, fonte: await fonte(u, dia) }).toEqual({ u, dia, fonte: diaDoRegem(dias, u, dia) ? 'regem' : 'secullum' });
      }
    }
    // O cartão do dia também responde pelo contrato (a fase 8 o lê daqui): a pessoa sem a Secullum é "não lido".
    const [{ id: semCpf }] = await q(`insert into colaborador (tenant_id, nome, unidade_id) values ($1, 'Sem CPF', $2) returning id::text as id`, [T6, troca]);
    expect(await contrato.cartaoDoDia(T6, semCpf, '2026-03-16')).toEqual({ situacao: 'nao_lido', lidoEm: null, batidas: [], horas: null });
  });
});
