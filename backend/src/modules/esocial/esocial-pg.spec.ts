import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import * as schema from '../../db/schema';
import { comTravaDaEmpresa, migrationJaCriada, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { hojeISO, somarDias } from '../../common/data';
import { ROLES_KEY } from '../../auth/roles.decorator';
import { DistribuicaoGuard, PerfilDistGuard } from '../distribuicao/distribuicao.guard';
import { montarConteudo, sha256DoConteudo } from '../contrato/montar-envelope';
import { EsocialService } from './esocial.service';
import { EsocialEnvioService } from './esocial-envio.service';
import { EsocialConsoleService } from './esocial-console.service';
import { EsocialAjustesController, EsocialDaAdmissaoController } from './esocial.controller';
import { EsocialConsoleController } from './esocial-console.controller';
import { PedidoAoEsocial, ResultadoDoTransporte, TransporteDoEsocial } from './esocial-transporte';
import { ACAO_CONSULTA, ACAO_ENVIO, ENDERECO } from './esocial-soap';
import { assinaturaDoEventoConfere } from './esocial-assinatura';
import {
  CNPJ_DA_LOJA,
  CNPJ_DO_SINDICATO,
  CNPJ_NUMERICO,
  RECIBO_DE_TESTE,
  certificadoDeTeste,
  comoAPaginaGrava,
  cpfDeTeste,
  respostaDaConsulta,
  respostaDoEnvio,
} from './esocial-exemplo-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O REGISTRO NO eSOCIAL (frente 2 da contratação, mig 585) contra Postgres de verdade e um eSocial FALSO (o transporte trocado
// por um que devolve as respostas do formato do MOD v1.16 — nenhuma chamada real sai daqui): o envio do S-2190 e do S-2200
// (montado, conferido no XSD, assinado, o lote no envelope, a reserva da vez), a consulta (em processamento, aceito com o
// recibo, recusado com as ocorrências traduzidas), o duplo envio (V151), o envio incerto que vira "sem resposta" em 2 h, o
// recibo lançado à mão (a forma, a repetição, outro número), o S-2200 aceito que deixa a admissão pronta, o envio desligado,
// outra empresa e outra loja (404), os ajustes (só o presidente; ligar sem os 3 itens → 400) e o Console da DMS (o certificado
// guardado CIFRADO e nunca devolvido, a procuração conferida, o teste na produção restrita, os guardas: token de loja → 401,
// perfil técnico → 403). As tabelas são @cloud-only: a spec aplica a cadeia com a trava da empresa (ERR-329, ERR-377).
// Nenhum dado real: a empresa é a "Burger da Praça"; o CPF e o CNPJ são gerados com os dígitos certos; o certificado é de teste.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('esocial-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);
const MIG = (arq: string) => join(__dirname, '../../../../database/migrations', arq);

/** O eSocial falso: cada chamada leva a próxima resposta da fila (ou espera uma trava, para o duplo envio). */
class EsocialFalso extends TransporteDoEsocial {
  pedidos: PedidoAoEsocial[] = [];
  fila: Array<ResultadoDoTransporte | (() => Promise<ResultadoDoTransporte>)> = [];
  async enviar(p: PedidoAoEsocial): Promise<ResultadoDoTransporte> {
    this.pedidos.push(p);
    const r = this.fila.shift();
    if (!r) throw new Error('o eSocial falso não tem resposta preparada');
    return typeof r === 'function' ? r() : r;
  }
}
const ok = (corpo: string): ResultadoDoTransporte => ({ tipo: 'resposta', status: 200, corpo });

descrever('registro no eSocial · envio, consulta, recibo, ajustes e Console (Postgres)', () => {
  let pool: Pool;
  let db: any;
  let svc: EsocialService;
  let envio: EsocialEnvioService;
  let consoleSvc: EsocialConsoleService;
  const falso = new EsocialFalso();
  const auditoria: any[] = [];
  const T = randomUUID(); // a "Burger da Praça", com o envio pelo Regem ligado
  const T2 = randomUUID(); // outra empresa, com o envio desligado (a contabilidade envia)
  const T3 = randomUUID(); // a empresa que faz os ajustes do zero e passa pelo Console
  const cert = certificadoDeTeste();
  const DIRETORIA = { sub: randomUUID(), nome: 'Diretoria de Teste', perfil: 'diretoria' } as any;
  let lojaA = '';
  let lojaB = '';
  let lojaT2 = '';
  let lojaT3 = '';
  let fAux = '';
  let fAuxT2 = '';
  let fAuxT3 = '';
  let presidente = '';
  let presidenteT3 = '';
  let gerenteB = '';
  const adm: Record<string, string> = {};
  const cpfs: Record<string, string> = {};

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
  const usuario = (categoria: string, colaboradorId: string, tenantId = T) =>
    ({ tenantId, colaboradorId, categoria, nome: categoria === 'presidente' ? 'Rafael Mota' : 'Paula Nunes' }) as any;
  const pres = () => usuario('presidente', presidente);
  const envios = async (admissaoId: string) =>
    q(`select * from esocial_envio where admissao_id = $1 order by created_at, id`, [admissaoId]);
  const eventos = async (admissaoId: string) =>
    (await q(`select tipo, texto from admissao_evento where admissao_id = $1 order by criado_em, id`, [admissaoId])) as any[];
  const vencerConsulta = (envioId: string) =>
    q(`update esocial_envio set proxima_consulta_em = clock_timestamp() - interval '1 second' where id = $1`, [envioId]);
  const codigoDe = async (p: Promise<unknown>) => {
    try {
      await p;
      return 'passou';
    } catch (e: any) {
      const r = e?.getResponse?.();
      return { status: e?.getStatus?.() ?? 'sem status', code: r?.code ?? null, message: r?.message ?? e?.message, oQueFalta: r?.oQueFalta };
    }
  };

  async function pessoa(tenant: string, loja: string, funcaoId: string, nome: string, base9: string, extra: { deficiencia?: any; dependentes?: any } = {}) {
    const [{ id }] = await q(`insert into colaborador (tenant_id, nome, funcao_id, unidade_id) values ($1, $2, $3, $4) returning id`, [
      tenant,
      nome,
      funcaoId,
      loja,
    ]);
    const cpf = cpfDeTeste(base9);
    cpfs[nome] = cpf;
    await q(
      `insert into colaborador_dados_pessoais (colaborador_id, tenant_id, cpf, sexo, data_nascimento, nome_civil, raca_cor, grau_instr,
                                               estado_civil, pais_nascimento, pais_nacionalidade, end_cep, end_logradouro, end_numero,
                                               end_bairro, end_cidade, end_cod_municipio, end_uf, deficiencia, dependentes)
       values ($1, $2, $3, 'F', '1998-04-12', $4, 3, '07', 1, '105', '105', '20040002', 'Rua do Teste', '120', 'Centro',
               'Rio de Janeiro', '3304557', 'RJ', $5::jsonb, $6::jsonb)`,
      [id, tenant, cpf, nome, JSON.stringify(extra.deficiencia ?? {}), JSON.stringify(extra.dependentes ?? [])],
    );
    return String(id);
  }
  /** A admissão do intermitente com tudo o que o S-2190 e o S-2200 pedem (os dados chegaram e o documento foi conferido). */
  async function admissao(tenant: string, loja: string, colab: string, funcaoId: string, matricula: string | null) {
    const [{ id }] = await q(
      `insert into admissao (tenant_id, unidade_id, colaborador_id, vinculo, funcao_id, funcao_nome, hora_dia_centavos,
                             hora_noite_centavos, matricula, data_inicio, dados_recebidos_em, documento_conferencia, documento_conferido_em)
       values ($1, $2, $3, 'intermitente', $4, 'Auxiliar de cozinha', 1250, 1500, $5, $6::date, now(), 'ok', now())
       returning id`,
      [tenant, loja, colab, funcaoId, matricula, somarDias(hojeISO(), 10)],
    );
    return String(id);
  }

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
    ])
      await aplicar(arq);
    // O certificado da DMS é um só (id = 1): o teste começa sem ele.
    await q(`delete from esocial_certificado_dms where id = 1`);

    const registrar = {
      registrar: async (e: any) => void auditoria.push(e),
      registrarNaTransacao: async (_tx: any, e: any) => void auditoria.push(e),
    } as any;
    envio = new EsocialEnvioService(db, falso);
    svc = new EsocialService(db, registrar, envio);
    consoleSvc = new EsocialConsoleService(db, envio);

    await q(`insert into empresa (id, nome) values ($1, 'Burger da Praça'), ($2, 'Outra empresa do eSocial'), ($3, 'Burger da Praça Norte')`, [
      T,
      T2,
      T3,
    ]);
    [{ id: lojaA }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Centro') returning id`, [T]);
    [{ id: lojaB }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Bairro') returning id`, [T]);
    [{ id: lojaT2 }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Centro') returning id`, [T2]);
    [{ id: lojaT3 }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Norte') returning id`, [T3]);
    const funcao = async (t: string, nome: string, cat: string) =>
      String((await q(`insert into funcao (tenant_id, nome, categoria) values ($1, $2, $3) returning id`, [t, nome, cat]))[0].id);
    const fPres = await funcao(T, 'Sócio', 'presidente');
    const fGer = await funcao(T, 'Gerente', 'gerente');
    fAux = await funcao(T, 'Auxiliar de cozinha', 'execucao');
    fAuxT2 = await funcao(T2, 'Auxiliar de cozinha', 'execucao');
    const fPresT3 = await funcao(T3, 'Sócio', 'presidente');
    fAuxT3 = await funcao(T3, 'Auxiliar de cozinha', 'execucao');
    const simples = async (t: string, nome: string, f: string, loja: string) =>
      String((await q(`insert into colaborador (tenant_id, nome, funcao_id, unidade_id) values ($1, $2, $3, $4) returning id`, [t, nome, f, loja]))[0].id);
    presidente = await simples(T, 'Rafael Mota', fPres, lojaA);
    gerenteB = await simples(T, 'Joana Prado', fGer, lojaB);
    presidenteT3 = await simples(T3, 'Marta Reis', fPresT3, lojaT3);

    // A empresa T: o envio pelo Regem ligado (a procuração conferida e o teste feito), o CNPJ da loja (com letras), o do
    // sindicato (com letras) e o CBO e o cargo da função.
    await q(
      `insert into esocial_empresa (tenant_id, envio_ligado, ligado_em, procuracao_informada_em, procuracao_conferida_em,
                                    procuracao_conferida_por, teste_restrita_em, cnpj_sindicato)
       values ($1, true, now(), now(), now(), 'Diretoria de Teste', now(), $2)`,
      [T, CNPJ_DO_SINDICATO],
    );
    await q(`insert into esocial_estabelecimento (tenant_id, unidade_id, cnpj) values ($1, $2, $3)`, [T, lojaA, CNPJ_DA_LOJA]);
    await q(`insert into esocial_funcao (tenant_id, funcao_id, cbo, nome_cargo) values ($1, $2, '513205', 'Auxiliar de cozinha')`, [T, fAux]);
    // A empresa T2: a loja e a função informadas, o envio DESLIGADO.
    await q(`insert into esocial_empresa (tenant_id, cnpj_sindicato) values ($1, $2)`, [T2, CNPJ_DO_SINDICATO]);
    await q(`insert into esocial_estabelecimento (tenant_id, unidade_id, cnpj) values ($1, $2, $3)`, [T2, lojaT2, CNPJ_NUMERICO]);
    await q(`insert into esocial_funcao (tenant_id, funcao_id, cbo, nome_cargo) values ($1, $2, '513205', 'Auxiliar de cozinha')`, [T2, fAuxT2]);

    for (const [nome, base, mat] of [
      ['Carla Teste', '111222333', 'INT-0001'],
      ['Bruno Teste', '222333444', 'INT-0002'],
      ['Diego Teste', '333444555', 'INT-0003'],
      ['Eva Teste', '444555666', 'INT-0004'],
      ['Fabio Teste', '555666777', 'INT-0005'],
    ] as const) {
      // A Eva com a deficiência e os dependentes EXATAMENTE como a página do link grava (o arquivo da contabilidade lê).
      const extra =
        nome === 'Eva Teste'
          ? comoAPaginaGrava({
              deficiencia: { auditiva: true },
              dependentes: [
                { tipo: '03', nome: 'Filho Teste', nascimento: '2020-05-01', irrf: true, salarioFamilia: true, incapaz: false },
                { tipo: '99', nome: 'Avó Teste', nascimento: '1950-01-20', irrf: false, salarioFamilia: false, incapaz: true, descricao: 'Avó' },
              ],
            })
          : {};
      const colab = await pessoa(T, lojaA, fAux, nome, base, extra);
      adm[nome.split(' ')[0]] = await admissao(T, lojaA, colab, fAux, mat);
    }
    // A Gabi: o dependente da página com a data impossível (a página recusa; aqui o banco foi mexido à mão) — passa no "o que
    // falta" e o XSD recusa.
    const [depDaGabi] = comoAPaginaGrava({
      dependentes: [{ tipo: '03', nome: 'Filho Teste', nascimento: '2020-05-01', irrf: false, salarioFamilia: true, incapaz: false }],
    }).dependentes as any[];
    const gabi = await pessoa(T, lojaA, fAux, 'Gabi Teste', '666777888', { dependentes: [{ ...depDaGabi, nascimento: '2020-13-45' }] });
    adm.Gabi = await admissao(T, lojaA, gabi, fAux, 'INT-0006');
    // A Helena: na empresa T2 (envio desligado).
    const helena = await pessoa(T2, lojaT2, fAuxT2, 'Helena Teste', '777888999');
    adm.Helena = await admissao(T2, lojaT2, helena, fAuxT2, 'INT-0001');
    // O Igor: na empresa T3, para o teste na produção restrita.
    const igor = await pessoa(T3, lojaT3, fAuxT3, 'Igor Teste', '888999111');
    adm.Igor = await admissao(T3, lojaT3, igor, fAuxT3, 'INT-0001');
  });

  // Cada teste começa com o eSocial falso vazio (o que um teste deixou na fila não responde pelo outro).
  beforeEach(() => {
    falso.pedidos.length = 0;
    falso.fila.length = 0;
  });

  afterAll(async () => {
    if (!pool) return;
    for (const t of [T, T2, T3]) {
      for (const tab of [
        'admissao_evento',
        'contrato_envelope',
        'admissao_documento',
        'esocial_envio',
        'admissao',
        'esocial_estabelecimento',
        'esocial_funcao',
        'esocial_empresa',
        'colaborador_dados_pessoais',
        'colaborador_regra_trabalho',
        'colaborador',
        'funcao',
        'unidade',
      ])
        await q(`delete from ${tab} where tenant_id = $1`, [t]).catch(() => {});
      await q(`delete from empresa where id = $1`, [t]).catch(() => {});
    }
    await q(`delete from esocial_certificado_dms where id = 1 and enviado_por = 'Diretoria de Teste'`).catch(() => {});
    await q(`delete from distribuicao_auditoria where usuario_nome = 'Diretoria de Teste'`).catch(() => {});
    await pool.end();
  });

  // ── O Console: o certificado da DMS ──────────────────────────────────────────────────────────────────────────────────
  describe('o certificado da DMS (Console)', () => {
    it('sem o certificado, o envio da loja não sai: 503 com o que fazer, e nada é gravado', async () => {
      const r: any = await codigoDe(svc.enviar(pres(), adm.Carla, null, { evento: 'S-2190', conferi: true }));
      expect(r).toMatchObject({ status: 503, code: 'ESOCIAL_SEM_CERTIFICADO' });
      expect(r.message).toContain('peça à contabilidade para enviar e lance o recibo aqui');
      expect(await envios(adm.Carla)).toHaveLength(0);
      expect(falso.pedidos).toHaveLength(0);
    });

    it('a senha errada é recusada (400) sem a senha na mensagem; o vencido também; campo a mais → 400', async () => {
      const errada: any = await codigoDe(
        consoleSvc.enviarCertificado(DIRETORIA, { arquivoBase64: cert.pfx.toString('base64'), senha: 'senha-que-nao-e' }, '203.0.113.9'),
      );
      expect(errada.status).toBe(400);
      expect(JSON.stringify(errada)).not.toContain('senha-que-nao-e');
      const velho = certificadoDeTeste({ validoAte: new Date(Date.now() - 3_600_000) });
      const vencido: any = await codigoDe(
        consoleSvc.enviarCertificado(DIRETORIA, { arquivoBase64: velho.pfx.toString('base64'), senha: velho.senha }, null),
      );
      expect(vencido.status).toBe(400);
      expect(await codigoDe(consoleSvc.enviarCertificado(DIRETORIA, { arquivoBase64: 'AAAA', senha: 'x', outro: 1 }, null))).toMatchObject({
        status: 400,
      });
      expect(await q(`select 1 from esocial_certificado_dms where id = 1`)).toHaveLength(0);
    });

    it('o A1 de teste entra CIFRADO, só o público volta (nunca o .pfx nem a senha) e a auditoria da distribuição não leva o segredo', async () => {
      const b64 = cert.pfx.toString('base64');
      const r = await consoleSvc.enviarCertificado(DIRETORIA, { arquivoBase64: b64, senha: cert.senha }, '203.0.113.9');
      expect(r).toMatchObject({ enviado: true, cnpj: expect.stringMatching(/^[0-9A-Z]{12}[0-9]{2}$/), enviadoPor: 'Diretoria de Teste' });
      expect(Object.keys(r).sort()).toEqual(['cnpj', 'enviado', 'enviadoEm', 'enviadoPor', 'titular', 'validoAte', 'validoDe']);
      const texto = JSON.stringify(r) + JSON.stringify(await consoleSvc.visao());
      expect(texto).not.toContain(cert.senha);
      expect(texto).not.toContain(b64.slice(0, 40));
      const [linha] = await q(`select pfx_cifrado, senha_cifrada from esocial_certificado_dms where id = 1`);
      expect(linha.pfx_cifrado).toMatch(/^v1:/);
      expect(linha.senha_cifrada).toMatch(/^v1:/);
      expect(linha.pfx_cifrado).not.toContain(b64.slice(0, 40));
      expect(linha.senha_cifrada).not.toContain(cert.senha);
      const [aud] = await q(`select acao, detalhe::text as detalhe, ip from distribuicao_auditoria where acao = 'esocial_certificado' order by criado_em desc limit 1`);
      expect(aud).toMatchObject({ acao: 'esocial_certificado', ip: '203.0.113.9' });
      expect(aud.detalhe).not.toContain(cert.senha);
    });
  });

  // ── A loja: o registro na gaveta da admissão ─────────────────────────────────────────────────────────────────────────
  describe('a gaveta da admissão', () => {
    it('o GET devolve o que falta, os itens e o resumo com o CPF MASCARADO (o CPF inteiro nunca sai)', async () => {
      const r = await svc.daAdmissao(pres(), adm.Carla, null);
      expect(r).toMatchObject({ envioLigado: true, vinculo: 'intermitente', matricula: 'INT-0001', oQueFalta: [], envios: [] });
      expect(r.oQueFaltaPorEvento['S-2190']).toEqual([]);
      const cpf = cpfs['Carla Teste'];
      const linhaCpf = r.resumo.find((x) => x.rotulo === 'CPF');
      expect(linhaCpf?.valor).toBe(`***.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-**`);
      expect(JSON.stringify(r)).not.toContain(cpf);
      expect(JSON.stringify(r)).not.toContain('1998-04-12');
    });

    it('outra empresa e outra loja não veem a admissão (404)', async () => {
      const outra = usuario('presidente', randomUUID(), T2);
      expect(await codigoDe(svc.daAdmissao(outra, adm.Carla, null))).toMatchObject({ status: 404 });
      expect(await codigoDe(svc.enviar(outra, adm.Carla, null, { evento: 'S-2190', conferi: true }))).toMatchObject({ status: 404 });
      expect(await codigoDe(svc.daAdmissao(usuario('gerente', gerenteB), adm.Carla, lojaB))).toMatchObject({ status: 404 });
    });

    it('a matrícula e a data de início: a forma, o campo a mais, a repetida na empresa (409)', async () => {
      const g = usuario('gerente', randomUUID());
      expect(await codigoDe(svc.gravarDados(g, adm.Bruno, null, { matricula: '' }))).toMatchObject({ status: 400 });
      expect(await codigoDe(svc.gravarDados(g, adm.Bruno, null, { matricula: 'X'.repeat(31) }))).toMatchObject({ status: 400 });
      expect(await codigoDe(svc.gravarDados(g, adm.Bruno, null, { dataInicio: somarDias(hojeISO(), 400) }))).toMatchObject({ status: 400 });
      expect(await codigoDe(svc.gravarDados(g, adm.Bruno, null, { dataInicio: '2027-02-30' }))).toMatchObject({ status: 400 });
      expect(await codigoDe(svc.gravarDados(g, adm.Bruno, null, { matricula: 'INT-9', cpf: '1' }))).toMatchObject({ status: 400 });
      expect(await codigoDe(svc.gravarDados(g, adm.Bruno, null, { matricula: 'INT-0001' }))).toMatchObject({
        status: 409,
        code: 'MATRICULA_REPETIDA',
      });
      const r = await svc.gravarDados(g, adm.Bruno, null, { matricula: 'INT-0102', dataInicio: somarDias(hojeISO(), 5) });
      expect(r).toMatchObject({ matricula: 'INT-0102', dataInicio: somarDias(hojeISO(), 5) });
      expect((await eventos(adm.Bruno)).map((e) => e.texto)).toContain('Informada a matrícula e a data de início para o eSocial');
      const aud = auditoria.filter((a) => a.acao === 'dados_informados').pop();
      expect(aud.detalhe).toEqual({ campos: ['matricula', 'dataInicio'] });
    });

    it('o CLT da versão 3: o prazo pela regra e, montado o contrato, pelo envelope; a data mudada → 409; o envelope antigo = sem data', async () => {
      const g = usuario('gerente', randomUUID());
      const colab = await pessoa(T, lojaA, fAux, 'Lara Teste', '123123124');
      const inicio = somarDias(hojeISO(), 7);
      const [{ id: admLara }] = await q(
        `insert into admissao (tenant_id, unidade_id, colaborador_id, vinculo, funcao_id, funcao_nome, salario_mes_centavos, matricula,
                               data_inicio, dados_recebidos_em, documento_conferencia, documento_conferido_em)
         values ($1, $2, $3, 'clt_5x2', $4, 'Auxiliar de cozinha', 180000, 'CLT-0001', $5::date, now(), 'ok', now()) returning id`,
        [T, lojaA, colab, fAux, inicio],
      );
      const br = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
      const ler = () => svc.daAdmissao(pres(), String(admLara), null);
      const prazo = async () => (await ler()).resumo.find((x) => x.rotulo === 'Prazo do contrato')?.valor;
      const comExperiencia = (de: string) => `Experiência até ${br(somarDias(de, 44))}, prorrogável até ${br(somarDias(de, 89))}`;

      // 1. Sem contrato montado: a regra (a 1ª admissão na empresa começa com a experiência).
      expect(await prazo()).toBe(comExperiencia(inicio));
      // 2. O contrato montado pelo escritor de verdade (ERR-1815): o eSocial lê a experiência DELE.
      const { conteudo, versaoTexto } = montarConteudo({
        tipo: 'admissao',
        vinculo: 'clt_5x2',
        agora: new Date().toISOString(),
        hoje: hojeISO(),
        dataInicio: inicio,
        menor18: false,
        jaAdmitidaAntes: false,
        dadosRecebidos: true,
        empregadora: { razaoSocial: 'Burger da Praça Alimentos Ltda', cnpj: '11222333000181', loja: 'Centro', endereco: null },
        pessoa: {
          nome: 'Lara Teste',
          primeiroNome: 'Lara',
          cpf: cpfs['Lara Teste'],
          sexo: 'F',
          telefone: null,
          endereco: { logradouro: 'Rua do Teste', numero: '120', complemento: null, bairro: 'Centro', cidade: 'Rio de Janeiro', uf: 'RJ', cep: '20040002' },
        },
        funcao: 'Auxiliar de cozinha',
        horaDiaCentavos: null,
        horaNoiteCentavos: null,
        salarioMesCentavos: 180000,
        turno: null,
        base12x36: null,
        vt: { quer: false, meios: [] },
        periculosidadePct: 0,
        regras: null,
        uniforme: null,
        assinante: { nome: 'Rafael Mota', papel: 'presidente' },
        assinanteNaoVale: false,
        termoPedido: false,
      });
      expect(conteudo.experiencia).toEqual(expect.objectContaining({ inicio }));
      const [{ id: env }] = await q(
        `insert into contrato_envelope (tenant_id, admissao_id, colaborador_id, tipo, modelo, versao_texto, conteudo, conteudo_sha256, modo, situacao)
         values ($1, $2, $3, 'admissao', 'clt_5x2', $4, $5::jsonb, $6, 'papel', 'pronto') returning id`,
        [T, admLara, colab, versaoTexto, JSON.stringify(conteudo), sha256DoConteudo(conteudo)],
      );
      expect(await prazo()).toBe(comExperiencia(inicio));
      expect((await ler()).oQueFaltaPorEvento['S-2190']).toEqual([]);
      // 3. Com o contrato montado, a data de início não muda (o contrato diria outra coisa): 409 com o caminho; a mesma data passa.
      expect(await codigoDe(svc.gravarDados(g, String(admLara), null, { dataInicio: somarDias(inicio, 1) }))).toMatchObject({
        status: 409,
        code: 'ESOCIAL_CONTRATO_COM_OUTRA_DATA',
        message: `O contrato montado conta a experiência de ${br(inicio)}. Em "Contrato assinado", toque "Abrir o contrato" e "Cancelar o envelope"; mude a data depois, e o contrato novo sai com ela.`,
      });
      expect(await svc.gravarDados(g, String(admLara), null, { dataInicio: inicio })).toMatchObject({ dataInicio: inicio });
      // Assinado no papel (anexado): só por termo aditivo.
      await q(`update contrato_envelope set situacao = 'impresso' where id = $1`, [env]);
      const [{ id: doc }] = await q(
        `insert into admissao_documento (tenant_id, admissao_id, tipo, mime, bytes, sha256, conteudo_cifrado, enviado_por)
         values ($1, $2, 'contrato_assinado', 'application/pdf', 10, $3, 'v1:teste', 'loja') returning id`,
        [T, admLara, 'c'.repeat(64)],
      );
      await q(`update contrato_envelope set situacao = 'anexado', documento_id = $2, anexado_em = now() where id = $1`, [env, doc]);
      const assinado: any = await codigoDe(svc.gravarDados(g, String(admLara), null, { dataInicio: somarDias(inicio, 2) }));
      expect(assinado).toMatchObject({ status: 409, code: 'ESOCIAL_CONTRATO_COM_OUTRA_DATA' });
      expect(assinado.message).toContain('só muda por termo aditivo');
      // 4. A data mexida por fora (no banco): o eSocial não sai com o contrato dizendo outra coisa (V74).
      await q(`update admissao set data_inicio = $2::date where id = $1`, [admLara, somarDias(inicio, 3)]);
      expect((await ler()).oQueFaltaPorEvento['S-2190']).toEqual([
        `o contrato com a mesma data de início (o montado conta a experiência de ${br(inicio)}: cancele o envelope e monte de novo, ou volte a data)`,
      ]);
      await q(`update admissao set data_inicio = $2::date where id = $1`, [admLara, inicio]);
      // 5. A chave com outra forma: não se lê, e o eSocial pede o contrato de novo (nunca chuta um prazo).
      await q(`update contrato_envelope set conteudo = jsonb_set(conteudo, '{experiencia}', '{"inicio":"amanhã"}'::jsonb) where id = $1`, [env]);
      expect((await ler()).oQueFaltaPorEvento['S-2190']).toEqual([
        'o contrato montado de novo (as datas da experiência dele não se leem: cancele o envelope e monte outro)',
      ]);
      // 6. O envelope da versão 2 (sem a chave): o contrato assinado não tem experiência → "Sem data para acabar" (tpContr 1).
      await q(`update contrato_envelope set conteudo = conteudo - 'experiencia' where id = $1`, [env]);
      expect(await prazo()).toBe('Sem data para acabar');
      expect((await ler()).oQueFaltaPorEvento['S-2190']).toEqual([]);
      // 7. Cancelado: volta à regra.
      await q(`update contrato_envelope set situacao = 'cancelado' where id = $1`, [env]);
      expect(await prazo()).toBe(comExperiencia(inicio));
      // 8. Já admitida antes nesta empresa (outra admissão que chegou a "pronta"): sem experiência.
      await q(
        `insert into admissao (tenant_id, unidade_id, colaborador_id, vinculo, funcao_nome, hora_dia_centavos, hora_noite_centavos, situacao,
                               pronta_em, encerrada_em, encerramento_motivo)
         values ($1, $2, $3, 'intermitente', 'Auxiliar de cozinha', 1250, 1500, 'encerrada', now() - interval '90 days', now() - interval '30 days', 'desistiu')`,
        [T, lojaA, colab],
      );
      expect(await prazo()).toBe('Sem data para acabar');
    });

    it('enviar pede o evento e a caixa "Conferi" (400), sem chamar o eSocial', async () => {
      expect(await codigoDe(svc.enviar(pres(), adm.Carla, null, { evento: 'S-2190' }))).toMatchObject({ status: 400 });
      expect(await codigoDe(svc.enviar(pres(), adm.Carla, null, { evento: 'S-1000', conferi: true }))).toMatchObject({ status: 400 });
      expect(await codigoDe(svc.enviar(pres(), adm.Carla, null, { evento: 'S-2190', conferi: true, ambiente: 'restrita' }))).toMatchObject({
        status: 400,
      });
      expect(falso.pedidos).toHaveLength(0);
    });

    it('o dado que o XSD recusa volta como 400 em linguagem de dono, sem o valor, e nada é gravado', async () => {
      const r: any = await codigoDe(svc.enviar(pres(), adm.Gabi, null, { evento: 'S-2200', conferi: true }));
      expect(r).toMatchObject({ status: 400, code: 'ESOCIAL_FORMATO' });
      expect(r.message).toContain('A data de nascimento não está no formato que o eSocial aceita.');
      expect(JSON.stringify(r)).not.toContain('2020-13-45');
      expect(await envios(adm.Gabi)).toHaveLength(0);
      expect(falso.pedidos).toHaveLength(0);
    });

    it('S-2190: monta, assina, manda o lote pelo SOAP; o protocolo → "a confirmar"; 101 espera; o aceito guarda o recibo', async () => {
      falso.fila.push(ok(respostaDoEnvio('201', '1.2.202701.0000000000000001')));
      const r = await svc.enviar(usuario('gerente', randomUUID()), adm.Carla, null, { evento: 'S-2190', conferi: true });
      expect(r.envios).toHaveLength(1);
      expect(r.envios[0]).toMatchObject({ evento: 'S-2190', origem: 'regem', ambiente: 'producao', situacao: 'a_confirmar', temProtocolo: true });
      // O que saiu para o eSocial: o endereço e a ação da produção, o certificado da DMS e o evento assinado dentro do lote.
      const p = falso.pedidos.pop()!;
      expect(p.url).toBe(ENDERECO.producao.envio);
      expect(p.acao).toBe(ACAO_ENVIO);
      expect(p.certificadoPem.replace(/\r\n/g, '\n')).toBe(cert.certificadoPem.replace(/\r\n/g, '\n'));
      expect(p.envelope).toContain('<tpAmb>1</tpAmb>');
      expect(p.envelope).toContain('grupo="2"');
      expect(p.envelope).toContain('<codCateg>111</codCateg>');
      const evento = /<eSocial xmlns="http:\/\/www\.esocial\.gov\.br\/schema\/evt\/evtAdmPrelim[^]*?<\/Signature><\/eSocial>/.exec(p.envelope)![0];
      expect(assinaturaDoEventoConfere(evento, cert.certificadoPem)).toBe(true);
      // No banco: o evento assinado CIFRADO (sem o CPF em claro), o resumo dele e o Id na forma do eSocial.
      const [linha] = await envios(adm.Carla);
      expect(linha.xml_cifrado).toMatch(/^v1:/);
      expect(linha.xml_cifrado).not.toContain(cpfs['Carla Teste']);
      expect(linha.xml_sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(linha.id_evento).toMatch(/^ID1[0-9A-Z]{14}[0-9]{19}$/);
      expect(linha.conferido_por_nome).toBe('Paula Nunes');
      expect((await eventos(adm.Carla)).map((e) => e.tipo)).toContain('esocial_enviado');

      // 101 (em processamento, 2 min estimados): continua a confirmar, a próxima consulta em ~2 min.
      await vencerConsulta(linha.id);
      falso.fila.push(ok(respostaDaConsulta({ cd: '101', tempo: 120 })));
      expect(await envio.consultarPendentes({ soDaEmpresa: T })).toEqual({ consultados: 1, aceitos: 0, recusados: 0 });
      const consulta = falso.pedidos.pop()!;
      expect(consulta.url).toBe(ENDERECO.producao.consulta);
      expect(consulta.acao).toBe(ACAO_CONSULTA);
      expect(consulta.envelope).toContain('1.2.202701.0000000000000001');
      const [espera] = await q(
        `select situacao, extract(epoch from proxima_consulta_em - clock_timestamp())::int as seg from esocial_envio where id = $1`,
        [linha.id],
      );
      expect(espera.situacao).toBe('a_confirmar');
      expect(espera.seg).toBeGreaterThan(90);
      expect(espera.seg).toBeLessThanOrEqual(120);

      // Aceito: o recibo guardado e o evento no histórico; a gaveta mostra "aceito com o recibo".
      await vencerConsulta(linha.id);
      falso.fila.push(ok(respostaDaConsulta({ cd: '201', eventos: [{ id: linha.id_evento, cd: '201', recibo: RECIBO_DE_TESTE }] })));
      expect(await envio.consultarPendentes({ soDaEmpresa: T })).toEqual({ consultados: 1, aceitos: 1, recusados: 0 });
      const depois = await svc.daAdmissao(pres(), adm.Carla, null);
      expect(depois.envios[0]).toMatchObject({ situacao: 'aceito', recibo: RECIBO_DE_TESTE });
      expect((await eventos(adm.Carla)).map((e) => e.tipo)).toContain('esocial_aceito');
      // Depois de enviado, a matrícula não muda mais pela loja.
      expect(await codigoDe(svc.gravarDados(pres(), adm.Carla, null, { matricula: 'INT-0999' }))).toMatchObject({
        status: 409,
        code: 'ESOCIAL_JA_ENVIADO',
      });
      // E o mesmo evento não sai de novo.
      expect(await codigoDe(svc.enviar(pres(), adm.Carla, null, { evento: 'S-2190', conferi: true }))).toMatchObject({
        status: 409,
        code: 'ESOCIAL_JA_ACEITO',
      });
    });

    it('a recusa: as ocorrências guardadas como vieram (o código e a frase oficial) e traduzidas na gaveta', async () => {
      falso.fila.push(ok(respostaDoEnvio('201', '1.2.202701.0000000000000002')));
      await svc.enviar(pres(), adm.Bruno, null, { evento: 'S-2190', conferi: true });
      const [linha] = await envios(adm.Bruno);
      await vencerConsulta(linha.id);
      falso.fila.push(
        ok(
          respostaDaConsulta({
            cd: '201',
            eventos: [
              {
                id: linha.id_evento,
                cd: '401',
                ocorrencias: [{ codigo: '1234', descricao: 'A data de nascimento informada diverge da existente no CPF.' }],
              },
            ],
          }),
        ),
      );
      expect(await envio.consultarPendentes({ soDaEmpresa: T })).toEqual({ consultados: 1, aceitos: 0, recusados: 1 });
      const r = await svc.daAdmissao(pres(), adm.Bruno, null);
      expect(r.envios[0].situacao).toBe('recusado');
      expect(r.envios[0].ocorrencias).toEqual(
        expect.arrayContaining([expect.objectContaining({ codigo: '1234', descricao: 'A data de nascimento informada diverge da existente no CPF.' })]),
      );
      expect(r.envios[0].traducao).toMatchObject({ motivo: 'dado' });
      expect(r.envios[0].traducao!.texto).toBe('A data informada não confere com a do CPF de Bruno na Receita. Nada foi registrado.');
      expect((await eventos(adm.Bruno)).map((e) => e.tipo)).toContain('esocial_recusado');
      // Recusado, dá para enviar de novo (a pessoa corrigiu).
      falso.fila.push(ok(respostaDoEnvio('201', '1.2.202701.0000000000000003')));
      const de_novo = await svc.enviar(pres(), adm.Bruno, null, { evento: 'S-2190', conferi: true });
      expect(de_novo.envios.map((e) => e.situacao)).toEqual(['a_confirmar', 'recusado']);
    });

    it('o duplo envio: dois "Enviar" juntos → um sai, o outro recebe 409; com a resposta em espera, o 3º também', async () => {
      let soltar: (r: ResultadoDoTransporte) => void = () => {};
      falso.fila.push(() => new Promise<ResultadoDoTransporte>((res) => (soltar = res)));
      const primeiro = svc.enviar(pres(), adm.Diego, null, { evento: 'S-2190', conferi: true });
      for (let i = 0; i < 200 && !falso.pedidos.length; i++) await new Promise((r) => setTimeout(r, 25));
      expect(falso.pedidos).toHaveLength(1);
      // A linha está "enviando" (a chamada em curso): o segundo toque não chama o eSocial.
      expect(await codigoDe(svc.enviar(pres(), adm.Diego, null, { evento: 'S-2190', conferi: true }))).toMatchObject({
        status: 409,
        code: 'ESOCIAL_EM_ANDAMENTO',
      });
      expect(falso.pedidos).toHaveLength(1);
      soltar(ok(respostaDoEnvio('201', '1.2.202701.0000000000000004')));
      await primeiro;
      falso.pedidos.length = 0;
      expect(await codigoDe(svc.enviar(pres(), adm.Diego, null, { evento: 'S-2190', conferi: true }))).toMatchObject({
        status: 409,
        code: 'ESOCIAL_EM_ANDAMENTO',
      });
      // O recibo à mão também espera a resposta do envio do Regem.
      expect(await codigoDe(svc.lancarRecibo(pres(), adm.Diego, null, { evento: 'S-2190', recibo: RECIBO_DE_TESTE }))).toMatchObject({
        status: 409,
        code: 'ESOCIAL_EM_ANDAMENTO',
      });
      expect(falso.pedidos).toHaveLength(0);
      expect((await envios(adm.Diego)).filter((e) => e.situacao !== 'recusado')).toHaveLength(1);
    });

    it('dois "Enviar" no MESMO instante: o índice e a trava deixam um só', async () => {
      // Uma admissão só deste teste: os dois pedidos chegam juntos à reserva (a trava da admissão e o índice decidem).
      const colab = await pessoa(T, lojaA, fAux, 'Joel Teste', '999111222');
      const id = await admissao(T, lojaA, colab, fAux, 'INT-0010');
      falso.fila.push(ok(respostaDoEnvio('201', '1.2.202701.0000000000000005')), ok(respostaDoEnvio('201', '1.2.202701.0000000000000006')));
      const [a, b] = await Promise.all([
        codigoDe(svc.enviar(pres(), id, null, { evento: 'S-2190', conferi: true })),
        codigoDe(svc.enviar(pres(), id, null, { evento: 'S-2190', conferi: true })),
      ]);
      expect([a, b].filter((x) => x === 'passou')).toHaveLength(1);
      expect([a, b].find((x) => x !== 'passou')).toMatchObject({ status: 409, code: 'ESOCIAL_EM_ANDAMENTO' });
      expect(await envios(id)).toHaveLength(1);
      falso.fila.length = 0;
      falso.pedidos.length = 0;
    });

    it('o envio incerto (saiu e a resposta não veio): fica a confirmar, nunca reenvia; sem protocolo em 2 h → recusado "sem resposta"', async () => {
      falso.fila.push({ tipo: 'incerto', motivo: 'a conexão caiu depois do envio' });
      const r = await svc.enviar(pres(), adm.Fabio, null, { evento: 'S-2190', conferi: true });
      expect(r.envios[0]).toMatchObject({ situacao: 'a_confirmar', temProtocolo: false });
      falso.pedidos.length = 0;
      // Sem protocolo não há o que consultar: a rotina não chama o eSocial.
      expect(await envio.consultarPendentes({ soDaEmpresa: T })).toEqual({ consultados: 0, aceitos: 0, recusados: 0 });
      expect(falso.pedidos).toHaveLength(0);
      await q(`update esocial_envio set enviado_em = clock_timestamp() - interval '3 hours' where admissao_id = $1`, [adm.Fabio]);
      await envio.consultarPendentes({ soDaEmpresa: T });
      const depois = await svc.daAdmissao(pres(), adm.Fabio, null);
      expect(depois.envios[0].situacao).toBe('recusado');
      expect(depois.envios[0].traducao).toMatchObject({ motivo: 'sem_resposta' });
      expect((await eventos(adm.Fabio)).map((e) => e.tipo)).toContain('esocial_sem_resposta');
      expect(falso.pedidos).toHaveLength(0);
    });

    it('o recibo à mão: a forma (400), lançado com quem conferiu, a repetição igual devolve o gravado, outro número → 409', async () => {
      const g = usuario('gerente', randomUUID());
      expect(await codigoDe(svc.lancarRecibo(g, adm.Eva, null, { evento: 'S-2190', recibo: '1.2.123' }))).toMatchObject({ status: 400 });
      expect(await codigoDe(svc.lancarRecibo(g, adm.Eva, null, { evento: 'S-2190', recibo: RECIBO_DE_TESTE, extra: 1 }))).toMatchObject({
        status: 400,
      });
      const r = await svc.lancarRecibo(g, adm.Eva, null, { evento: 'S-2190', recibo: ` ${RECIBO_DE_TESTE} ` });
      expect(r.envios[0]).toMatchObject({ origem: 'contabilidade', situacao: 'aceito', recibo: RECIBO_DE_TESTE, conferidoPorNome: 'Paula Nunes' });
      const de_novo = await svc.lancarRecibo(g, adm.Eva, null, { evento: 'S-2190', recibo: RECIBO_DE_TESTE });
      expect(de_novo.envios).toHaveLength(1);
      expect(await codigoDe(svc.lancarRecibo(g, adm.Eva, null, { evento: 'S-2190', recibo: '1.2.0000000000999999999' }))).toMatchObject({
        status: 409,
        code: 'RECIBO_JA_LANCADO',
      });
      // Com o recibo lançado, o Regem não envia o mesmo registro.
      expect(await codigoDe(svc.enviar(pres(), adm.Eva, null, { evento: 'S-2190', conferi: true }))).toMatchObject({
        status: 409,
        code: 'ESOCIAL_JA_ACEITO',
      });
      expect((await eventos(adm.Eva)).map((e) => e.tipo)).toContain('esocial_recibo');
    });

    it('o envio DESLIGADO recusa o "Enviar" (409) e aceita o recibo da contabilidade', async () => {
      const outra = usuario('presidente', randomUUID(), T2);
      const r: any = await codigoDe(svc.enviar(outra, adm.Helena, null, { evento: 'S-2190', conferi: true }));
      expect(r).toMatchObject({ status: 409, code: 'ESOCIAL_DESLIGADO' });
      expect(r.message).toContain('a contabilidade envia a admissão de Helena');
      const ok2 = await svc.lancarRecibo(outra, adm.Helena, null, { evento: 'S-2200', recibo: RECIBO_DE_TESTE });
      expect(ok2.envioLigado).toBe(false);
      expect(ok2.envios[0]).toMatchObject({ evento: 'S-2200', origem: 'contabilidade', situacao: 'aceito' });
    });

    it('o S-2200 aceito com o resto feito deixa a admissão PRONTA (e tira a marca de pendente da loja)', async () => {
      // O resto da Carla: a chave Pix conferida, o ASO apto e o contrato assinado no papel (anexado).
      await q(
        `update admissao set pix_conferencia = 'ok', pix_conferido_em = now(), aso_resultado = 'apto', aso_data = current_date,
                             vt_quer = false
          where id = $1`,
        [adm.Carla],
      );
      const [{ id: doc }] = await q(
        `insert into admissao_documento (tenant_id, admissao_id, tipo, mime, bytes, sha256, conteudo_cifrado, enviado_por)
         values ($1, $2, 'contrato_assinado', 'application/pdf', 10, $3, 'v1:teste', 'loja') returning id`,
        [T, adm.Carla, 'a'.repeat(64)],
      );
      const [{ colaborador_id: colab }] = await q(`select colaborador_id from admissao where id = $1`, [adm.Carla]);
      await q(
        `insert into contrato_envelope (tenant_id, admissao_id, colaborador_id, tipo, modelo, versao_texto, conteudo, conteudo_sha256,
                                        modo, situacao, documento_id, anexado_em)
         values ($1, $2, $3, 'admissao', 'intermitente', 'teste-1', '{}'::jsonb, $4, 'papel', 'anexado', $5, now())`,
        [T, adm.Carla, colab, 'b'.repeat(64), doc],
      );
      expect((await q(`select situacao from admissao where id = $1`, [adm.Carla]))[0].situacao).toBe('em_andamento');

      falso.fila.push(ok(respostaDoEnvio('201', '1.2.202701.0000000000000007')));
      await svc.enviar(pres(), adm.Carla, null, { evento: 'S-2200', conferi: true });
      const p = falso.pedidos.pop()!;
      expect(p.envelope).toContain('evtAdmissao');
      expect(p.envelope).toContain(`<cnpjSindCategProf>${CNPJ_DO_SINDICATO}</cnpjSindCategProf>`);
      const linha = (await envios(adm.Carla)).find((e) => e.evento === 'S-2200');
      await vencerConsulta(linha.id);
      falso.fila.push(ok(respostaDaConsulta({ cd: '201', eventos: [{ id: linha.id_evento, cd: '201', recibo: '1.2.0000000000123456790' }] })));
      expect(await envio.consultarPendentes({ soDaEmpresa: T })).toMatchObject({ aceitos: 1 });
      const [a] = await q(`select situacao, pronta_em from admissao where id = $1`, [adm.Carla]);
      expect(a.situacao).toBe('pronta');
      expect(a.pronta_em).not.toBeNull();
      const [regra] = await q(`select admissao_pendente from colaborador_regra_trabalho where id = $1`, [colab]);
      expect(regra?.admissao_pendente ?? false).toBe(false);
      expect((await eventos(adm.Carla)).map((e) => e.tipo)).toContain('pronta');
    });

    it('"Baixar os dados para a contabilidade": o arquivo leva o CPF inteiro; a auditoria diz só que baixou', async () => {
      const r = await svc.paraAContabilidade(usuario('gerente', randomUUID()), adm.Eva, null);
      expect(r.nome).toMatch(/^esocial-eva-\d{4}-\d{2}-\d{2}\.txt$/);
      const c = cpfs['Eva Teste'];
      expect(r.texto).toContain(`CPF: ${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}`);
      // A deficiência e os dependentes lidos pelas chaves que a página grava (o incapaz e a descrição do tipo 99 também).
      expect(r.texto).toContain('Deficiência: auditiva\r\n');
      expect(r.texto).toContain('Dependentes: 2\r\n');
      expect(r.texto).toContain(
        '  1. Filho Teste · nascimento 01/05/2020 · CPF — · tipo 03 · imposto de renda sim · salário-família sim · incapaz para o trabalho não\r\n',
      );
      expect(r.texto).toContain(
        '  2. Avó Teste · nascimento 20/01/1950 · CPF — · tipo 99 (Avó) · imposto de renda não · salário-família não · incapaz para o trabalho sim\r\n',
      );
      const aud = auditoria.filter((a) => a.acao === 'dados_baixados').pop();
      expect(aud).toMatchObject({ tipo: 'esocial', entidadeId: adm.Eva, detalhe: { arquivo: 'dados para a contabilidade' } });
      expect(JSON.stringify(auditoria)).not.toContain(cpfs['Eva Teste']);
    });
  });

  // ── Os ajustes da empresa e o Console da DMS ─────────────────────────────────────────────────────────────────────────
  describe('os ajustes e o Console', () => {
    const presT3 = () => usuario('presidente', presidenteT3, T3);

    it('só o presidente muda (403 ao gerente); a rota também só deixa o presidente', async () => {
      expect(await codigoDe(svc.gravarAjustes(usuario('gerente', randomUUID(), T3), { envioLigado: false }))).toMatchObject({ status: 403 });
      expect(await codigoDe(svc.informarProcuracao(usuario('gerente', randomUUID(), T3)))).toMatchObject({ status: 403 });
      expect(Reflect.getMetadata(ROLES_KEY, EsocialAjustesController.prototype.gravar)).toEqual(['presidente']);
      expect(Reflect.getMetadata(ROLES_KEY, EsocialAjustesController.prototype.procuracao)).toEqual(['presidente']);
      expect(Reflect.getMetadata(ROLES_KEY, EsocialDaAdmissaoController)).toEqual(['presidente', 'gerente']);
      const vista = await svc.ajustes(usuario('gerente', randomUUID(), T3));
      expect(vista).toMatchObject({ envioLigado: false, podeMudar: false, procuracao: { estado: 'falta' } });
    });

    it('ligar sem a procuração conferida, os dados e o teste → 400 com os 3 itens; nada liga', async () => {
      const r: any = await codigoDe(svc.gravarAjustes(presT3(), { envioLigado: true }));
      expect(r).toMatchObject({ status: 400, code: 'ESOCIAL_NAO_PODE_LIGAR' });
      expect(r.oQueFalta).toEqual(['a procuração no e-CAC', 'os dados da contabilidade', 'o teste na produção restrita']);
      expect((await q(`select envio_ligado from esocial_empresa where tenant_id = $1`, [T3]))[0]?.envio_ligado ?? false).toBe(false);
    });

    it('os dados da contabilidade: o CNPJ com letras, a loja e a função de OUTRA empresa recusadas, o CBO com 6 números', async () => {
      expect(await codigoDe(svc.gravarAjustes(presT3(), { cnpjSindicato: CNPJ_DO_SINDICATO.slice(0, 13) + '0' }))).toMatchObject({
        status: 400,
      });
      expect(await codigoDe(svc.gravarAjustes(presT3(), { lojas: [{ unidadeId: lojaA, cnpj: CNPJ_DA_LOJA }] }))).toMatchObject({
        status: 400,
      });
      expect(await codigoDe(svc.gravarAjustes(presT3(), { funcoes: [{ funcaoId: fAux, cbo: '513205', nomeCargo: 'x' }] }))).toMatchObject({
        status: 400,
      });
      expect(
        await codigoDe(svc.gravarAjustes(presT3(), { funcoes: [{ funcaoId: fAuxT3, cbo: '5132', nomeCargo: 'Auxiliar de cozinha' }] })),
      ).toMatchObject({ status: 400 });
      const r = await svc.gravarAjustes(presT3(), {
        cnpjSindicato: CNPJ_DO_SINDICATO.toLowerCase().replace(/^(..)/, '$1.'),
        lojas: [{ unidadeId: lojaT3, cnpj: CNPJ_DA_LOJA }],
        funcoes: [{ funcaoId: fAuxT3, cbo: '513-205', nomeCargo: '  Auxiliar   de cozinha ' }],
      });
      expect(r.dados).toMatchObject({ pronto: true, cnpjSindicato: CNPJ_DO_SINDICATO, faltam: [] });
      expect(r.dados.lojas).toEqual([{ unidadeId: lojaT3, nome: 'Norte', cnpj: CNPJ_DA_LOJA }]);
      expect(r.dados.funcoes.find((f) => f.funcaoId === fAuxT3)).toMatchObject({ cbo: '513205', nomeCargo: 'Auxiliar de cozinha' });
    });

    it('a procuração: o presidente avisa, a DMS confere no Console (antes do aviso → 409); a repetição não muda nada', async () => {
      expect(await codigoDe(consoleSvc.conferirProcuracao(DIRETORIA, T3, null))).toMatchObject({ status: 409 });
      const r = await svc.informarProcuracao(presT3());
      expect(r.procuracao.estado).toBe('informada');
      expect(r.oQueFaltaParaLigar).toEqual(['a DMS conferir a procuração', 'o teste na produção restrita']);
      const visao = await consoleSvc.conferirProcuracao(DIRETORIA, T3, '203.0.113.9');
      expect(visao.empresas.find((e) => e.tenantId === T3)).toMatchObject({ procuracaoConferidaPor: 'Diretoria de Teste' });
      await consoleSvc.conferirProcuracao(DIRETORIA, T3, null);
      const auds = await q(`select 1 from distribuicao_auditoria where acao = 'esocial_procuracao_conferida' and alvo = $1`, [T3]);
      expect(auds).toHaveLength(1);
      expect((await svc.ajustes(presT3())).procuracao.estado).toBe('conferida');
    });

    it('o teste na produção restrita: um S-2190 com tpAmb=2 pelo endereço da restrita; aceito → o teste da empresa feito; aí liga', async () => {
      const lista = await consoleSvc.admissoesParaTeste(T3);
      expect(lista.find((x) => x.admissaoId === adm.Igor)).toMatchObject({ primeiroNome: 'Igor', faltasS2190: [] });
      expect(JSON.stringify(lista)).not.toContain(cpfs['Igor Teste']);
      falso.pedidos.length = 0;
      falso.fila.push(ok(respostaDoEnvio('201', '1.2.202701.0000000000000008')));
      const r = await consoleSvc.testeNaRestrita(DIRETORIA, T3, { admissaoId: adm.Igor }, '203.0.113.9');
      expect(r.envio).toMatchObject({ ambiente: 'restrita', situacao: 'a_confirmar', conferidoPorNome: 'Diretoria de Teste' });
      const p = falso.pedidos.pop()!;
      expect(p.url).toBe(ENDERECO.restrita.envio);
      expect(p.envelope).toContain('<tpAmb>2</tpAmb>');
      // A restrita não aparece na gaveta da loja (só a produção) nem conta como registro feito.
      expect((await svc.daAdmissao(presT3(), adm.Igor, null)).envios).toEqual([]);
      const linha = (await envios(adm.Igor))[0];
      await vencerConsulta(linha.id);
      falso.fila.push(ok(respostaDaConsulta({ cd: '201', eventos: [{ id: linha.id_evento, cd: '201', recibo: '1.2.0000000000123456791' }] })));
      expect(await envio.consultarPendentes({ soDaEmpresa: T3 })).toMatchObject({ aceitos: 1 });
      const ajustes = await svc.ajustes(presT3());
      expect(ajustes.teste.estado).toBe('pronto');
      expect(ajustes.podeLigar).toBe(true);
      expect((await q(`select situacao from admissao where id = $1`, [adm.Igor]))[0].situacao).toBe('em_andamento');
      const ligado = await svc.gravarAjustes(presT3(), { envioLigado: true });
      expect(ligado).toMatchObject({ envioLigado: true, ligadoPorNome: 'Marta Reis' });
      const desligado = await svc.gravarAjustes(presT3(), { envioLigado: false });
      expect(desligado).toMatchObject({ envioLigado: false, ligadoEm: null });
      const aud = await q(`select detalhe::text as d from distribuicao_auditoria where acao = 'esocial_teste_restrita' and alvo = $1`, [T3]);
      expect(aud).toHaveLength(1);
      expect(aud[0].d).not.toContain(cpfs['Igor Teste']);
    });

    it('o Console sem a procuração conferida não manda o teste (409)', async () => {
      expect(await codigoDe(consoleSvc.testeNaRestrita(DIRETORIA, T2, { admissaoId: adm.Helena }, null))).toMatchObject({ status: 409 });
      expect(await codigoDe(consoleSvc.testeNaRestrita(DIRETORIA, T2, { admissaoId: adm.Helena, ambiente: 'producao' }, null))).toMatchObject({
        status: 400,
      });
    });

    describe('os guardas do Console', () => {
      const antes = { lojas: process.env.JWT_SECRET, propria: process.env.DIST_JWT_SECRET };
      beforeAll(() => {
        // Segredo de teste montado, nunca um texto de muitas letras diferentes: o gitleaks do CI o toma por chave (ERR-1801).
        process.env.JWT_SECRET = 'teste-'.repeat(6);
        delete process.env.DIST_JWT_SECRET;
      });
      afterAll(() => {
        if (antes.lojas === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = antes.lojas;
        if (antes.propria !== undefined) process.env.DIST_JWT_SECRET = antes.propria;
      });
      const jwt = new JwtService({});
      const contaFalsa = { porId: async (id: string) => (id === 'u1' ? { id: 'u1', nome: 'Rita', perfil: 'tecnico' } : null) } as any;
      const pedido = (headers: Record<string, string>, distUser?: any) => {
        const req: any = { headers, distUser };
        return {
          req,
          ctx: {
            switchToHttp: () => ({ getRequest: () => req }),
            getHandler: () => EsocialConsoleController.prototype.certificado,
            getClass: () => EsocialConsoleController,
          } as any,
        };
      };

      it('o controller do Console passa pelos dois guardas da distribuição', () => {
        expect(Reflect.getMetadata(GUARDS_METADATA, EsocialConsoleController)).toEqual([DistribuicaoGuard, PerfilDistGuard]);
      });

      it('o token de uma LOJA (até de presidente) não entra: 401', async () => {
        const guarda = new DistribuicaoGuard(jwt, contaFalsa);
        const token = jwt.sign({ sub: presidente, tenantId: T, categoria: 'presidente' }, { secret: process.env.JWT_SECRET });
        await expect(guarda.canActivate(pedido({ authorization: `Bearer ${token}` }).ctx)).rejects.toBeInstanceOf(UnauthorizedException);
        await expect(guarda.canActivate(pedido({}).ctx)).rejects.toBeInstanceOf(UnauthorizedException);
      });

      it('o perfil técnico da distribuição recebe 403; a Diretoria passa', () => {
        const perfil = new PerfilDistGuard(new Reflector());
        expect(() => perfil.canActivate(pedido({}, { sub: 'u1', nome: 'Rita', perfil: 'tecnico' }).ctx)).toThrow(ForbiddenException);
        expect(perfil.canActivate(pedido({}, { sub: 'u2', nome: 'Ana', perfil: 'diretoria' }).ctx)).toBe(true);
      });
    });
  });

  it('nenhuma auditoria da loja leva o CPF nem a data de nascimento', () => {
    const tudo = JSON.stringify(auditoria);
    for (const cpf of Object.values(cpfs)) expect(tudo).not.toContain(cpf);
    expect(tudo).not.toContain('1998-04-12');
  });
});
