import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import * as http from 'node:http';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Headers,
  HttpCode,
  INestApplication,
  Logger,
  Module,
  NotFoundException,
  Param,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { INTERCEPTORS_METADATA } from '@nestjs/common/constants';
import { NestFactory, Reflector } from '@nestjs/core';
import * as schema from '../../db/schema';
import { comTravaDaEmpresa, migrationJaCriada, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { hojeISO, somarDias } from '../../common/data';
import { decifrarBytes } from '../../common/cifra-segredo';
import { cnpjValido } from '../../common/cnpj';
import { cpfValido } from '../../common/validadores-br';
import { RolesGuard } from '../../auth/roles.guard';
import { ROLES_KEY } from '../../auth/roles.decorator';
import { REQUIRE_PERM } from '../../auth/require-perm.decorator';
import { MODULO_KEY } from '../../auth/require-modulo.decorator';
import { CLOUD_ONLY } from '../../common/cloud-only.decorator';
import { ContratacaoService } from '../contratacao/contratacao.service';
import { AdmissaoService } from '../admissao/admissao.service';
import { ContratoService, esperaDepoisDaFalha, horaDoLembrete } from './contrato.service';
import { ContratoController } from './contrato.controller';
import { ENVIO_DO_ARQUIVO_ASSINADO, LIMITE_DO_ARQUIVO_ASSINADO, sha256DosBytes } from './arquivo-assinado';
import { sha256DoConteudo } from './montar-envelope';
import { ZapsignCliente } from './zapsign';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CONTRATO E A ASSINATURA DA ADMISSÃO (frente 2 da contratação, mig 584) contra Postgres de verdade e uma ZapSign FALSA (um
// servidor HTTP em 127.0.0.1 no lugar de `ZAPSIGN_API_URL`): montar (o que falta → 400; os dados no conteúdo; o sha256 do JSON
// canônico; a repetição devolve o vivo), o papel (impresso; anexar pelo MESMO envio da rota — o arquivo falso recusado pelos
// bytes, 5 MB + 1 recusado pelo limite —, o item feito e a admissão pronta), a internet (criar, consultar pendente, assinado
// e vencido, a falha que espera, o PDF baixado e cifrado, o lembrete na metade, o fechamento lá do vencido), o termo recusado
// que não trava, outra empresa e outra loja (404), a supervisão (403), os ajustes da assinatura e a chave da ZapSign fora de
// todo log, erro e auditoria. As tabelas são @cloud-only: a spec aplica a cadeia com a trava da empresa (ERR-329, ERR-377).
// Nenhum dado real: a loja é a "Burger da Praça", o CPF e o CNPJ são gerados com os dígitos certos.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('contrato-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);
const MIG = (arq: string) => join(__dirname, '../../../../database/migrations', arq);

/** O CPF com os dois dígitos de conferência (gerado; não é de ninguém). */
function cpfComDigitos(base9: string): string {
  const dig = (arr: number[]) => {
    const soma = arr.reduce((a, n, i) => a + n * (arr.length + 1 - i), 0);
    const r = (soma * 10) % 11;
    return r === 10 ? 0 : r;
  };
  const d = base9.split('').map(Number);
  const d1 = dig(d);
  return `${base9}${d1}${dig([...d, d1])}`;
}
/** O CNPJ com os dois dígitos de conferência (gerado). */
function cnpjComDigitos(base12: string): string {
  const calc = (s: string) => {
    const pesos = s.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const r = s.split('').reduce((a, c, i) => a + Number(c) * pesos[i], 0) % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const d1 = calc(base12);
  return `${base12}${d1}${calc(`${base12}${d1}`)}`;
}

const TOKEN = `zs-teste-${randomUUID()}`;
/** O uniforme da loja A (mig 607), que entra nos Ajustes e vai no termo do envelope. */
const UNIFORME = {
  pecas: [
    { nome: 'Blusa personalizada', quantidade: 2, valorCentavos: 4500 },
    { nome: 'Touca personalizada', quantidade: 1, valorCentavos: 2000 },
  ],
  prazoMeses: 6,
  descartaveis: 'touca descartável',
  roupaPropria: 'calça comprida, de preferência preta, e tênis fechado',
};
const PDF_ASSINADO = Buffer.from('%PDF-1.4\n% o PDF assinado de teste\n%%EOF\n');

/** A ZapSign falsa: guarda os documentos criados e responde como a documentação oficial. */
const zap = {
  docs: new Map<string, any>(),
  chamadas: [] as { metodo: string; caminho: string; corpo: any; auth: string; agente: string }[],
  /** O próximo pedido responde com este código (e um corpo que repete a chave, para provar que ela não vaza). */
  falhar: 0,
};

/** Quem chama, no app de teste: a empresa, a loja e o nível vêm de cabeçalhos (os guardas da rota de verdade ficam de fora). */
const quem = (h: Record<string, string>) =>
  ({
    tenantId: h['x-teste-empresa'],
    colaboradorId: h['x-teste-colaborador'] || randomUUID(),
    categoria: h['x-teste-nivel'] || 'gerente',
    nome: 'Paula Nunes',
  }) as any;

let svcGlobal: ContratoService;
@Controller('admissoes')
class ContratoDoTeste {
  @Post(':id/contrato/:envId/anexar')
  @HttpCode(200)
  @UseInterceptors(...ENVIO_DO_ARQUIVO_ASSINADO)
  anexar(@Headers() h: any, @Param('id') id: string, @Param('envId') envId: string, @UploadedFile() file?: any) {
    return svcGlobal.anexar(quem(h), h['x-teste-loja'] || null, id, envId, file);
  }
}

descrever('contrato da admissão · envelope, papel, ZapSign e ajustes (Postgres)', () => {
  let pool: Pool;
  let db: any;
  let svc: ContratoService;
  let ajustesSvc: ContratacaoService;
  let zapsign: ZapsignCliente;
  let app: INestApplication;
  let servidor: http.Server;
  let base = '';
  const auditoria: any[] = [];
  const logs: string[] = [];
  const enviados: { tipo: string; para: string; texto: string; arquivo?: string; bytes?: number }[] = [];
  const T = randomUUID();
  const T2 = randomUUID();
  let lojaA = '';
  let lojaB = '';
  let lojaC = '';
  let presidente = '';
  let gerenteA = '';
  let gerenteB = '';
  let carla = '';
  let bruno = '';
  let diego = '';
  let admCarla = '';
  let admBruno = '';
  let admDiego = '';
  const CPF_CARLA = cpfComDigitos('390533447');
  const CPF_BRUNO = cpfComDigitos('471288532');
  const CPF_DIEGO = cpfComDigitos('628401375');
  const CPF_DO_ENTREGADOR: Record<string, string> = {
    moto: cpfComDigitos('512340981'),
    nulo: cpfComDigitos('512340982'),
    bicicleta: cpfComDigitos('512340983'),
  };
  const CNPJ = cnpjComDigitos('112223330001');
  const TEL_CARLA = '11987654321';
  const TEL_BRUNO = '11976543210';

  const usuario = (categoria = 'gerente', colaboradorId: string = randomUUID(), tenantId: string = T) =>
    ({ tenantId, colaboradorId, categoria, nome: categoria === 'presidente' ? 'Rafael Mota' : 'Paula Nunes' }) as any;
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
  const envelope = async (id: string) => (await q(`select * from contrato_envelope where id = $1`, [id]))[0];
  const admissao = async (id: string) => (await q(`select situacao, pronta_em from admissao where id = $1`, [id]))[0];
  const eventos = async (id: string) => (await q(`select tipo, texto from admissao_evento where admissao_id = $1 order by criado_em, id`, [id])) as any[];
  const vencerConsulta = (id: string) => q(`update contrato_envelope set proxima_consulta_em = now() - interval '1 second', consultado_em = null where id = $1`, [id]);
  const docDaZap = (env: any) => zap.docs.get(env.provedor_doc_token);

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM (V44)
    process.env.SEGREDOS_CHAVE = Buffer.alloc(32, 7).toString('base64'); // a chave de segredos do teste (nunca a real)
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
    for (const arq of [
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
      // O veículo do cadastro do entregador (mig 594: os 30% de quem entrega de moto, no contrato) e o que ela altera.
      '589_turno_oferecido.sql',
      '590_convocacao.sql',
      '591_conta_do_dia.sql',
    ])
      await aplicar(arq);
    if (!(await q(`select to_regclass('entregador_perfil_pagamento') is not null as tem`))[0].tem)
      for (const arq of ['202_entregador_pagamento.sql', '205_entregador_perfil_pagamento.sql', '207_entregador_fechamento_periodo.sql']) await aplicar(arq);
    await aplicar('594_entregador_motofrete.sql');
    await aplicar('600_vale_transporte_calculo.sql'); // o vale do turno e o % da loja na leitura da conta (mig 600)
    await aplicar('607_uniforme_da_loja.sql'); // o uniforme dos ajustes, que o envelope lê

    // A ZapSign falsa.
    servidor = http.createServer((req, res) => {
      let corpo = '';
      req.on('data', (c) => (corpo += c));
      req.on('end', () => {
        const auth = String(req.headers.authorization ?? '');
        const caminho = String(req.url ?? '');
        zap.chamadas.push({ metodo: String(req.method), caminho, corpo: corpo ? JSON.parse(corpo) : null, auth, agente: String(req.headers['user-agent'] ?? '') });
        const responder = (st: number, j: unknown) => {
          res.writeHead(st, { 'content-type': 'application/json' });
          res.end(typeof j === 'string' ? j : JSON.stringify(j));
        };
        if (auth !== `Bearer ${TOKEN}`) return responder(401, { detail: 'invalid token' });
        if (zap.falhar) {
          const st = zap.falhar;
          zap.falhar = 0;
          return responder(st, `{"detail":"falhou com Bearer ${TOKEN} (${TOKEN})"}`);
        }
        if (req.method === 'POST' && caminho === '/api/v1/docs/') {
          const b = JSON.parse(corpo);
          const token = randomUUID();
          const doc = {
            token,
            status: 'pending',
            external_id: b.external_id,
            deleted: false,
            signed_file: null,
            signers: b.signers.map((s: any, i: number) => ({
              token: randomUUID(),
              external_id: s.external_id,
              name: s.name,
              status: 'new',
              sign_url: `https://app.zapsign.com.br/verificar/${token}-${i}`,
              signed_at: null,
              times_viewed: 0,
              last_view_at: null,
            })),
          };
          zap.docs.set(token, doc);
          return responder(200, doc);
        }
        let m = /^\/api\/v1\/docs\/([^/]+)\/$/.exec(caminho);
        if (req.method === 'GET' && m) {
          const d = zap.docs.get(m[1]);
          return d ? responder(200, d) : responder(404, { detail: 'not found' });
        }
        m = /^\/api\/v1\/signers\/([^/]+)\/$/.exec(caminho);
        if (req.method === 'GET' && m) {
          return responder(200, {
            token: m[1],
            status: 'signed',
            signed_at: '2027-01-20T18:04:00.000Z',
            ip: '203.0.113.25',
            auth_mode: 'assinaturaTela-tokenWhatsapp',
            geo_latitude: '-22.90',
            geo_longitude: '-47.06',
            times_viewed: 2,
          });
        }
        if (req.method === 'POST' && caminho === '/api/v1/refuse/') {
          const d = zap.docs.get(JSON.parse(corpo).doc_token);
          if (!d) return responder(404, { detail: 'not found' });
          d.status = 'refused';
          return responder(200, { message: 'Document refused' });
        }
        return responder(404, {});
      });
    });
    await new Promise<void>((ok) => servidor.listen(0, '127.0.0.1', () => ok()));
    process.env.ZAPSIGN_API_URL = `http://127.0.0.1:${(servidor.address() as any).port}`;
    process.env.ZAPSIGN_API_TOKEN = TOKEN;

    // Tudo o que vai ao log (o Logger do Nest e o console): a chave da ZapSign nunca aparece (conferido no fim).
    for (const nivel of ['log', 'warn', 'error', 'debug', 'verbose']) {
      jest.spyOn(Logger.prototype as any, nivel).mockImplementation((...a: any[]) => void logs.push(a.map(String).join(' ')));
    }
    for (const nivel of ['log', 'warn', 'error']) {
      jest.spyOn(console as any, nivel).mockImplementation((...a: any[]) => void logs.push(a.map(String).join(' ')));
    }

    const registrar = { registrar: async (e: any) => void auditoria.push(e) } as any;
    const cloud = {
      enviarTexto: async () => {
        throw new Error('a API oficial não está ligada neste teste');
      },
      enviarLink: async () => {
        throw new Error('a API oficial não está ligada neste teste');
      },
      enviarDocumentoPdf: async () => {
        throw new Error('a API oficial não está ligada neste teste');
      },
    } as any;
    const whatsapp = {
      enviar: async (_t: string, para: string, texto: string) => void enviados.push({ tipo: 'texto', para, texto }),
      enviarDocumento: async (_t: string, para: string, b64: string, arquivo: string, legenda: string) =>
        void enviados.push({ tipo: 'documento', para, texto: legenda, arquivo, bytes: Buffer.from(b64, 'base64').length }),
    } as any;
    zapsign = new ZapsignCliente();
    svc = new ContratoService(db, registrar, cloud, whatsapp, zapsign);
    svcGlobal = svc;
    ajustesSvc = new ContratacaoService(db, registrar);

    // A empresa "Burger da Praça" com duas lojas; a outra empresa com uma.
    await q(`insert into empresa (id, nome) values ($1, 'Burger da Praça'), ($2, 'Outra empresa do contrato')`, [T, T2]);
    [{ id: lojaA }] = await q(`insert into unidade (tenant_id, nome, endereco) values ($1, 'Centro', 'Rua da Praça, 10') returning id`, [T]);
    [{ id: lojaB }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Bairro') returning id`, [T]);
    [{ id: lojaC }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Centro') returning id`, [T2]);
    const [{ id: fPres }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Sócio', 'presidente') returning id`, [T]);
    const [{ id: fGer }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Gerente', 'gerente') returning id`, [T]);
    const [{ id: fAux }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Auxiliar de cozinha', 'execucao') returning id`, [T]);
    const pessoa = async (nome: string, funcaoId: string, loja: string, tel: string | null) =>
      (await q(`insert into colaborador (tenant_id, nome, funcao_id, unidade_id, telefone) values ($1, $2, $3, $4, $5) returning id`, [T, nome, funcaoId, loja, tel]))[0].id;
    presidente = await pessoa('Rafael Mota', fPres, lojaA, '11955554444');
    gerenteA = await pessoa('Paula Nunes', fGer, lojaA, '11944443333');
    gerenteB = await pessoa('Joana Prado', fGer, lojaB, null);
    carla = await pessoa('Carla Souza', fAux, lojaA, TEL_CARLA);
    bruno = await pessoa('Bruno Lima', fAux, lojaA, TEL_BRUNO);
    diego = await pessoa('Diego Alves', fAux, lojaA, '11933332222');
    // O CNPJ e a razão social pelo cadastro fiscal da empresa.
    await q(
      `insert into fiscal_config (tenant_id, unidade_id, cnpj, razao_social, endereco, numero, bairro, municipio, uf, cep)
       values ($1, null, $2, 'Burger da Praça Alimentos Ltda', 'Rua da Praça', '10', 'Centro', 'Campinas', 'SP', '13010000')`,
      [T, CNPJ],
    );
    const dados = (colab: string, cpf: string, nome: string, sexo: string) =>
      q(
        `insert into colaborador_dados_pessoais (colaborador_id, tenant_id, cpf, sexo, nome_civil, end_logradouro, end_numero, end_bairro,
                                                 end_cidade, end_uf, end_cep)
         values ($1, $2, $3, $4, $5, 'Rua das Flores', '120', 'Jardim', 'Campinas', 'SP', '13020000')`,
        [colab, T, cpf, sexo, nome],
      );
    await dados(carla, CPF_CARLA, 'Carla Souza', 'F');
    await dados(bruno, CPF_BRUNO, 'Bruno Lima', 'M');
    await dados(diego, CPF_DIEGO, 'Diego Alves', 'M');
    const adm = async (colab: string, extra: string) =>
      (
        await q(
          `insert into admissao (tenant_id, unidade_id, colaborador_id, vinculo, funcao_nome, hora_dia_centavos, hora_noite_centavos,
                                 vt_quer, vt_meios, termo_imagem_pedido ${extra ? ', dados_recebidos_em' : ''})
           values ($1, $2, $3, 'intermitente', 'Auxiliar de cozinha', 1250, 1500, true, '["ônibus"]'::jsonb, true ${extra ? ', now()' : ''})
           returning id`,
          [T, lojaA, colab],
        )
      )[0].id;
    admCarla = await adm(carla, ''); // sem os dados ainda
    admBruno = await adm(bruno, 'dados');
    admDiego = await adm(diego, 'dados');
    // O WhatsApp da loja pela conexão por QR Code, e as duas pessoas dentro da janela (falaram na pré-entrevista).
    await q(`insert into cardapio_config (tenant_id, unidade_id, token, provedor) values ($1, null, $2, 'evolution')`, [T, `tk-${randomUUID()}`]);
    for (const tel of [TEL_CARLA, TEL_BRUNO]) {
      await q(
        `insert into pre_entrevista (tenant_id, unidade_id, telefone, passo, canal, situacao, expurgo_em)
         values ($1, $2, $3, 'banco', 'evolution', 'concluida', current_date + 90)`,
        [T, lojaA, tel],
      );
    }

    @Module({ controllers: [ContratoDoTeste] })
    class ModuloDoTeste {}
    app = await NestFactory.create(ModuloDoTeste, { logger: false });
    app.setGlobalPrefix('api/v1');
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as any).port}`;
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await app?.close();
    await new Promise<void>((ok) => (servidor ? servidor.close(() => ok()) : ok()));
    delete process.env.ZAPSIGN_API_TOKEN;
    delete process.env.ZAPSIGN_API_URL;
    if (!pool) return;
    for (const t of [T, T2]) {
      for (const tab of [
        'contrato_envelope',
        'admissao_evento',
        'admissao_documento',
        'esocial_envio',
        'admissao',
        'colaborador_dados_pessoais',
        'colaborador_regra_trabalho',
        'pre_entrevista',
        'cardapio_config',
        'contratacao_ajuste',
        'entregador_cadastro',
        'fiscal_config',
        'colaborador',
        'funcao',
        'unidade',
      ])
        await q(`delete from ${tab} where tenant_id = $1`, [t]).catch(() => {});
      await q(`delete from empresa where id = $1`, [t]).catch(() => {});
    }
    await pool.end();
  });

  beforeEach(() => {
    auditoria.length = 0;
    enviados.length = 0;
  });

  it('as guardas da rota: só nuvem, a permissão "admissoes", o módulo "contratacao", e a supervisão recebe 403', () => {
    expect(Reflect.getMetadata(CLOUD_ONLY, ContratoController)).toBe(true);
    expect(Reflect.getMetadata(ROLES_KEY, ContratoController)).toEqual(['presidente', 'gerente']);
    expect(Reflect.getMetadata(REQUIRE_PERM, ContratoController)).toEqual(expect.objectContaining({ modulo: 'admissoes' }));
    expect(Reflect.getMetadata(MODULO_KEY, ContratoController)).toBe('contratacao');
    const guarda = new RolesGuard(new Reflector());
    const contexto = (categoria: string) =>
      ({
        getHandler: () => ContratoController.prototype.montar,
        getClass: () => ContratoController,
        switchToHttp: () => ({ getRequest: () => ({ user: { categoria, permissoes: {} } }) }),
      }) as any;
    expect(() => guarda.canActivate(contexto('supervisao'))).toThrow(ForbiddenException);
    expect(() => guarda.canActivate(contexto('execucao'))).toThrow(ForbiddenException);
    expect(guarda.canActivate(contexto('gerente'))).toBe(true);
    // O anexar da rota de verdade usa o MESMO envio da spec (o limite de 5 MB e a tradução do 413).
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, ContratoController.prototype.anexar)).toEqual([...ENVIO_DO_ARQUIVO_ASSINADO]);
    expect(cpfValido(CPF_CARLA) && cpfValido(CPF_BRUNO) && cpfValido(CPF_DIEGO) && cnpjValido(CNPJ)).toBe(true);
  });

  it('as contas puras: a espera depois da falha e a hora do lembrete (a metade do prazo)', () => {
    expect([1, 3, 4, 10, 11].map(esperaDepoisDaFalha)).toEqual([5, 5, 15, 15, 60]);
    expect(horaDoLembrete(new Date('2027-01-20T12:00:00Z'), new Date('2027-01-27T12:00:00Z')).toISOString()).toBe('2027-01-24T00:00:00.000Z');
  });

  it('montar sem os dados da pessoa → 400 com a lista do que falta; outra empresa e outra loja → 404', async () => {
    const g = await svc.daAdmissao(usuario(), lojaA, admCarla);
    expect(g.faltaParaMontar).toContain('Os dados da pessoa, pelo link da admissão');
    expect(g.envelopes).toEqual([]);
    expect(g.assinaturaEletronica).toBe(false);
    expect(g.assinante).toEqual(expect.objectContaining({ id: presidente, papel: 'presidente' }));
    const erro: any = await svc.montar(usuario(), lojaA, admCarla, { tipo: 'admissao' }).catch((e) => e);
    expect(erro).toBeInstanceOf(BadRequestException);
    expect(erro.getResponse()).toEqual(expect.objectContaining({ code: 'CONTRATO_FALTA', itens: ['Os dados da pessoa, pelo link da admissão'] }));
    expect(await q(`select 1 from contrato_envelope where admissao_id = $1`, [admCarla])).toHaveLength(0);
    // Campo que a tela não usa e tipo errado: 400 antes de qualquer gravação (V158).
    await expect(svc.montar(usuario(), lojaA, admCarla, { tipo: 'admissao', cpf: '1' })).rejects.toThrow(BadRequestException);
    await expect(svc.montar(usuario(), lojaA, admCarla, { tipo: 'aditivo' })).rejects.toThrow(BadRequestException);
    // Outra empresa, outra loja e id que não é id: 404 (nunca diz que existe).
    await expect(svc.daAdmissao(usuario('presidente', randomUUID(), T2), null, admCarla)).rejects.toThrow(NotFoundException);
    await expect(svc.daAdmissao(usuario(), lojaB, admCarla)).rejects.toThrow(NotFoundException);
    await expect(svc.daAdmissao(usuario(), lojaC, admCarla)).rejects.toThrow(NotFoundException);
    await expect(svc.daAdmissao(usuario(), null, 'nao-e-um-id')).rejects.toThrow(NotFoundException);
    await expect(svc.montar(usuario('presidente', randomUUID(), T2), null, admCarla, { tipo: 'admissao' })).rejects.toThrow(NotFoundException);
  });

  let envCarla = '';
  it('montar no papel: os dados no conteúdo, o sha256 do JSON canônico, a resposta sem CPF, e a repetição devolve o vivo', async () => {
    await q(`update admissao set dados_recebidos_em = now() where id = $1`, [admCarla]);
    const r = await svc.montar(usuario('gerente', gerenteA), lojaA, admCarla, { tipo: 'admissao' });
    expect(r.repetido).toBe(false);
    expect(r.envelope).toEqual(expect.objectContaining({ tipo: 'admissao', modelo: 'intermitente', modo: 'papel', situacao: 'pronto' }));
    expect(r.envelope.resumo.map((x: any) => x.titulo)).toEqual(['Contrato de trabalho intermitente', 'Declaração do vale-transporte']);
    envCarla = r.envelope.id;
    const e = await envelope(envCarla);
    expect(e.conteudo.pessoa.cpf.replace(/\D/g, '')).toBe(CPF_CARLA);
    expect(e.conteudo.empregadora).toEqual(expect.objectContaining({ razaoSocial: 'Burger da Praça Alimentos Ltda', loja: 'Centro' }));
    expect(e.conteudo.empregadora.cnpj.replace(/\D/g, '')).toBe(CNPJ);
    expect(e.conteudo.assinaturas.loja).toBe('Rafael Mota, pela Burger da Praça Alimentos Ltda');
    expect(e.conteudo_sha256).toBe(sha256DoConteudo(e.conteudo));
    expect(e.versao_texto).toBe('intermitente-v3+vt-v3');
    expect(e.conteudo.experiencia).toBeNull(); // o intermitente nunca começa com experiência
    expect(e.conteudo.documentos.every((x: any) => /li est[ea] .* concordo com todos os termos/.test(x.aceite))).toBe(true);
    expect(e.assinante_loja_id).toBe(presidente);
    // Dado sensível nunca na resposta, no histórico nem na auditoria (V-LGPD).
    const fora = JSON.stringify([r, await svc.daAdmissao(usuario(), lojaA, admCarla), await eventos(admCarla), auditoria]);
    expect(fora).not.toContain(CPF_CARLA);
    expect(fora).not.toContain(`${CPF_CARLA.slice(0, 3)}.${CPF_CARLA.slice(3, 6)}`); // nem com a máscara
    expect(fora).not.toContain('Rua das Flores');
    // O duplo toque: devolve o vivo, sem outra linha (V149); outro jeito de assinar com um vivo → 409.
    const de2 = await svc.montar(usuario(), lojaA, admCarla, { tipo: 'admissao' });
    expect(de2).toEqual(expect.objectContaining({ repetido: true }));
    expect(de2.envelope.id).toBe(envCarla);
    await expect(svc.montar(usuario(), lojaA, admCarla, { tipo: 'admissao', modo: 'eletronico' })).rejects.toThrow(/pela internet|cancele/i);
    expect(await q(`select 1 from contrato_envelope where admissao_id = $1`, [admCarla])).toHaveLength(1);
    // O PDF sai do conteúdo gravado.
    const pdf = await svc.pdf(usuario(), lojaA, admCarla, envCarla);
    expect(pdf.bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(pdf.nome).toBe('contrato-carla-souza.pdf');
    // A gaveta: o item "contrato" continua travado até anexar.
    const item = (await q(`select situacao from admissao where id = $1`, [admCarla]))[0];
    expect(item.situacao).toBe('em_andamento');
  });

  it('o papel: impresso; o arquivo falso e o de 5 MB + 1 recusados; o anexado vira o documento cifrado e a admissão fica pronta', async () => {
    const imp = await svc.impresso(usuario('gerente', gerenteA), lojaA, admCarla, envCarla);
    expect(imp.envelope).toEqual(expect.objectContaining({ situacao: 'impresso', impressoPorNome: 'Paula Nunes' }));
    expect((await eventos(admCarla)).map((x) => x.tipo)).toContain('contrato.impresso');
    const cab = { 'x-teste-empresa': T, 'x-teste-loja': lojaA, 'x-teste-colaborador': gerenteA };
    const mandar = async (bytes: Buffer, nome = 'contrato.pdf') => {
      const fd = new FormData();
      fd.append('arquivo', new Blob([new Uint8Array(bytes)]), nome);
      const res = await fetch(`${base}/api/v1/admissoes/${admCarla}/contrato/${envCarla}/anexar`, { method: 'POST', headers: cab, body: fd });
      return { status: res.status, corpo: (await res.json().catch(() => ({}))) as any };
    };
    // 5 MB + 1: o limite do envio para antes de ler tudo (413 em português).
    const grande = Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(LIMITE_DO_ARQUIVO_ASSINADO + 1 - 5, 0x20)]);
    const r413 = await mandar(grande);
    expect(r413.status).toBe(413);
    expect(r413.corpo).toEqual(expect.objectContaining({ code: 'CONTRATO_ARQUIVO_GRANDE' }));
    // O arquivo que diz ser PDF e não é (o tipo pelos bytes — V127).
    const falso = await mandar(Buffer.from('isto não é um PDF nem uma foto'), 'contrato.pdf');
    expect(falso.status).toBe(400);
    expect(falso.corpo).toEqual(expect.objectContaining({ code: 'CONTRATO_ARQUIVO_INVALIDO' }));
    expect((await envelope(envCarla)).situacao).toBe('impresso');
    // Os outros itens feitos (como a loja faria), para conferir que o anexo deixa a admissão pronta.
    await q(
      `update admissao set documento_conferencia = 'ok', documento_conferido_em = now(), pix_conferencia = 'ok', pix_conferido_em = now(),
              aso_resultado = 'apto', aso_data = current_date where id = $1`,
      [admCarla],
    );
    await q(
      `insert into esocial_envio (tenant_id, unidade_id, admissao_id, colaborador_id, evento, origem, ambiente, situacao, recibo, conferido_em)
       values ($1, $2, $3, $4, 'S-2200', 'contabilidade', 'producao', 'aceito', '1.2.0000000000000000001', now())`,
      [T, lojaA, admCarla, carla],
    );
    // 5 MB exatos passam (o limite é "até 5 MB").
    const cincoMb = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(LIMITE_DO_ARQUIVO_ASSINADO - 9, 0x20)]);
    const ok = await mandar(cincoMb);
    expect(ok.status).toBe(200);
    expect(ok.corpo.envelope).toEqual(expect.objectContaining({ situacao: 'anexado', temArquivo: true, anexadoPorNome: 'Paula Nunes' }));
    const e = await envelope(envCarla);
    const [doc] = await q(`select * from admissao_documento where id = $1`, [e.documento_id]);
    expect(doc).toEqual(expect.objectContaining({ tipo: 'contrato_assinado', mime: 'application/pdf', enviado_por: 'loja', bytes: cincoMb.length }));
    expect(doc.conteudo_cifrado.startsWith('v1:')).toBe(true);
    expect(decifrarBytes(doc.conteudo_cifrado).equals(cincoMb)).toBe(true);
    expect(doc.sha256).toBe(sha256DosBytes(cincoMb));
    expect(await admissao(admCarla)).toEqual(expect.objectContaining({ situacao: 'pronta' }));
    expect((await eventos(admCarla)).map((x) => x.tipo)).toEqual(expect.arrayContaining(['contrato.anexado', 'pronta']));
    // A auditoria diz O QUE (o tipo, o formato, o tamanho), nunca o conteúdo.
    expect(auditoria.map((a) => a.acao)).toContain('contrato.anexar');
    expect(JSON.stringify(auditoria)).not.toContain(CPF_CARLA);
    // O anexado vale: cancelar é 409 (o que muda é por termo aditivo); a cópia abre decifrada, auditada.
    await expect(svc.cancelar(usuario(), lojaA, admCarla, envCarla)).rejects.toThrow(/termo aditivo/);
    const arq = await svc.arquivo(usuario(), lojaA, admCarla, envCarla);
    expect(arq.bytes.equals(cincoMb)).toBe(true);
    expect(arq.nome).toBe('contrato-carla-souza-assinado.pdf');
    expect(auditoria.map((a) => a.acao)).toContain('contrato.baixar');
  });

  it('os ajustes da assinatura: sem a conta da DMS, travado; só o presidente liga; ausente mantém; quem assina só da lista; a versão das regras', async () => {
    const pres = usuario('presidente', presidente);
    const ger = usuario('gerente', gerenteA);
    const a0 = await ajustesSvc.ajustes(T, lojaA, 'presidente');
    expect(a0.assinatura).toEqual(
      expect.objectContaining({ eletronica: false, contaDaDms: true, podeLigar: true, assinanteLojaId: null, prazoDias: 7, regrasTexto: null }),
    );
    expect(a0.assinatura.assinantePadrao).toEqual({ id: presidente, nome: 'Rafael Mota' });
    expect(a0.assinatura.opcoesAssinante.map((p: any) => p.id)).toEqual([presidente, gerenteA]); // o gerente da OUTRA loja não entra
    expect((await ajustesSvc.ajustes(T, lojaA, 'gerente')).assinatura.podeLigar).toBe(false);
    // Sem a env, o presidente não liga.
    delete process.env.ZAPSIGN_API_TOKEN;
    const semConta: any = await ajustesSvc.salvarAjustes(pres, lojaA, { assinaturaEletronica: true }).catch((e) => e);
    expect(semConta.getResponse()).toEqual(expect.objectContaining({ code: 'CONTRATACAO_SEM_CONTA', message: 'A DMS ainda não ligou a conta da assinatura.' }));
    expect((await ajustesSvc.ajustes(T, lojaA)).assinatura.contaDaDms).toBe(false);
    process.env.ZAPSIGN_API_TOKEN = TOKEN;
    // O gerente não liga; texto fora de true/false é 400 (V15).
    await expect(ajustesSvc.salvarAjustes(ger, lojaA, { assinaturaEletronica: true })).rejects.toThrow(ForbiddenException);
    await expect(ajustesSvc.salvarAjustes(pres, lojaA, { assinaturaEletronica: 'sim' })).rejects.toThrow(BadRequestException);
    const ligada = await ajustesSvc.salvarAjustes(pres, lojaA, { assinaturaEletronica: true });
    expect(ligada.assinatura.eletronica).toBe(true);
    expect(auditoria.at(-1).detalhe).toEqual(
      expect.objectContaining({ assinaturaAntes: expect.objectContaining({ eletronica: false }), assinaturaDepois: expect.objectContaining({ eletronica: true }) }),
    );
    // Ausente mantém (V16): mexer na IA não desliga a assinatura; o gerente manda o mesmo valor sem erro.
    expect((await ajustesSvc.salvarAjustes(ger, lojaA, { resumoIa: false })).assinatura.eletronica).toBe(true);
    expect((await ajustesSvc.salvarAjustes(ger, lojaA, { assinaturaEletronica: true })).assinatura.eletronica).toBe(true);
    // O prazo: só 3, 7 ou 15 (número).
    await expect(ajustesSvc.salvarAjustes(ger, lojaA, { assinaturaPrazoDias: 5 })).rejects.toThrow(BadRequestException);
    await expect(ajustesSvc.salvarAjustes(ger, lojaA, { assinaturaPrazoDias: '7' })).rejects.toThrow(BadRequestException);
    expect((await ajustesSvc.salvarAjustes(ger, lojaA, { assinaturaPrazoDias: 15 })).assinatura.prazoDias).toBe(15);
    expect((await ajustesSvc.salvarAjustes(ger, lojaA, { assinaturaPrazoDias: 7 })).assinatura.prazoDias).toBe(7);
    // Quem assina: o gerente da outra loja e quem não é da empresa ficam de fora; nulo volta ao padrão.
    await expect(ajustesSvc.salvarAjustes(ger, lojaA, { assinanteLojaId: gerenteB })).rejects.toThrow(BadRequestException);
    await expect(ajustesSvc.salvarAjustes(ger, lojaA, { assinanteLojaId: randomUUID() })).rejects.toThrow(BadRequestException);
    expect((await ajustesSvc.salvarAjustes(ger, lojaA, { assinanteLojaId: gerenteA })).assinatura.assinanteLojaId).toBe(gerenteA);
    expect((await ajustesSvc.salvarAjustes(ger, lojaA, { assinanteLojaId: null })).assinatura.assinanteLojaId).toBe(null);
    // As regras: a versão é o dia da mudança, gravada pelo servidor; o texto não vai à auditoria; vazio tira as duas.
    const regras = 'Chegar 10 minutos antes do turno.\n\nUsar a touca e o avental na cozinha.';
    const comRegras = await ajustesSvc.salvarAjustes(ger, lojaA, { regrasLojaTexto: `  ${regras.replace(/\n/g, '\r\n')}  ` });
    expect(comRegras.assinatura).toEqual(expect.objectContaining({ regrasTexto: regras, regrasVersao: hojeISO() }));
    expect(JSON.stringify(auditoria.at(-1))).not.toContain('touca');
    expect(auditoria.at(-1).detalhe.assinaturaDepois).toEqual(expect.objectContaining({ regrasVersao: hojeISO(), regrasLetras: regras.length }));
    await expect(ajustesSvc.salvarAjustes(ger, lojaA, { regrasLojaTexto: 'x'.repeat(20_001) })).rejects.toThrow(BadRequestException);
    expect((await ajustesSvc.salvarAjustes(ger, lojaA, { regrasLojaTexto: '' })).assinatura).toEqual(
      expect.objectContaining({ regrasTexto: null, regrasVersao: null }),
    );
    await ajustesSvc.salvarAjustes(ger, lojaA, { regrasLojaTexto: regras });
    // O uniforme (mig 607), que o envelope da internet leva logo abaixo.
    expect((await svc.daAdmissao(ger, lojaA, admBruno)).uniformeDaLoja).toBe(false);
    await ajustesSvc.salvarAjustes(ger, lojaA, { uniforme: UNIFORME });
    expect((await svc.daAdmissao(ger, lojaA, admBruno)).uniformeDaLoja).toBe(true);
    // A outra loja não herda (o ajuste é por loja).
    expect((await ajustesSvc.ajustes(T, lojaB)).assinatura.eletronica).toBe(false);
    expect((await ajustesSvc.ajustes(T, lojaB)).uniforme).toBeNull();
  });

  let envBruno = '';
  it('pela internet: montar em rascunho, criar na ZapSign falsa, o link à pessoa pelo WhatsApp da loja, e o link da loja só para quem assina', async () => {
    const r = await svc.montar(usuario(), lojaA, admBruno, { tipo: 'admissao' });
    expect(r.envelope).toEqual(expect.objectContaining({ modo: 'eletronico', situacao: 'rascunho' }));
    envBruno = r.envelope.id;
    expect((await envelope(envBruno)).conteudo.documentos.map((d: any) => d.codigo)).toEqual(['contrato', 'vt', 'regras', 'uniforme']);
    const antes = zap.chamadas.length;
    const env = await svc.enviar(usuario('gerente', gerenteA), lojaA, admBruno, envBruno);
    expect(env.envio).toBe('enviado');
    const criar = zap.chamadas[antes];
    expect(criar).toEqual(expect.objectContaining({ metodo: 'POST', caminho: '/api/v1/docs/', auth: `Bearer ${TOKEN}` }));
    expect(criar.agente).toMatch(/^Regem\//);
    expect(criar.corpo).toEqual(
      expect.objectContaining({ external_id: envBruno, lang: 'pt-br', disable_signer_emails: true, signature_order_active: true, allow_refuse_signature: false }),
    );
    expect(Buffer.from(criar.corpo.base64_pdf, 'base64').subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(criar.corpo.signers.map((s: any) => [s.external_id, s.name, s.phone_number, s.order_group, s.send_automatic_whatsapp])).toEqual([
      ['pessoa', 'Bruno Lima', TEL_BRUNO, 1, false],
      ['loja', 'Rafael Mota', '11955554444', 2, false],
    ]);
    expect(criar.corpo.signers[0].auth_mode).toBe('assinaturaTela-tokenWhatsapp');
    const e = await envelope(envBruno);
    expect(e).toEqual(expect.objectContaining({ situacao: 'enviado', provedor: 'zapsign', consultas: 0 }));
    expect(e.link_pessoa).toMatch(/^https:\/\/app\.zapsign\.com\.br\//);
    expect(new Date(e.vence_em).getTime() - new Date(e.enviado_em).getTime()).toBeGreaterThan(6.9 * 86_400_000);
    // A mensagem do protótipo (aba "Contrato e assinatura", cena do celular), com o link; nada de CPF.
    expect(enviados).toHaveLength(1);
    expect(enviados[0].para).toBe(`55${TEL_BRUNO}`);
    expect(enviados[0].texto).toMatch(
      /^Bruno, seu contrato com a Burger da Praça está pronto para assinar: o contrato, a declaração do vale-transporte, o regulamento interno da loja e o termo do uniforme\. Assine até \d{2}\/\d{2}\.\nLeia tudo antes: assinar é declarar que leu, entendeu e concorda com todos os termos\. Se tiver dúvida, fale com a loja antes de assinar\.\nhttps:\/\/app\.zapsign\.com\.br\//,
    );
    expect(enviados[0].texto).not.toContain(CPF_BRUNO);
    expect(e.provas.envioAoTrabalhador).toBe('enviado');
    // O link da loja abre a assinatura: só o presidente que assina recebe; o link da pessoa nunca sai na resposta.
    const doGerente = await svc.daAdmissao(usuario('gerente', gerenteA), lojaA, admBruno);
    const doPresidente = await svc.daAdmissao(usuario('presidente', presidente), lojaA, admBruno);
    expect(doGerente.envelopes[0].linkLoja).toBe(null);
    expect(doPresidente.envelopes[0]).toEqual(expect.objectContaining({ souQuemAssina: true, linkLoja: e.link_loja }));
    expect(JSON.stringify([doGerente, doPresidente, env])).not.toContain(e.link_pessoa);
    expect(JSON.stringify([doGerente, doPresidente, env])).not.toContain(CPF_BRUNO);
    // De novo: devolve o enviado, sem criar outro documento.
    const n = zap.chamadas.length;
    expect((await svc.enviar(usuario(), lojaA, admBruno, envBruno)).repetido).toBe(true);
    expect(zap.chamadas.length).toBe(n);
  });

  it('a ficha do uniforme: sai do envelope que tem o termo; no que não tem, em outra loja ou em outra empresa é 404; e nada muda no envelope', async () => {
    const antes = await envelope(envBruno);
    const f = await svc.fichaDoUniforme(usuario('gerente', gerenteA), lojaA, admBruno, envBruno);
    expect(f.bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(f.nome).toBe('ficha-do-uniforme-bruno-lima.pdf');
    expect(await envelope(envBruno)).toEqual(antes);
    // O envelope da Carla foi montado antes de a loja escrever o uniforme: segue sem o termo.
    await expect(svc.fichaDoUniforme(usuario(), lojaA, admCarla, envCarla)).rejects.toThrow('Este envelope não tem o termo do uniforme.');
    // O envelope de outra admissão, a outra loja, a outra empresa e o id que não é id: 404.
    await expect(svc.fichaDoUniforme(usuario(), lojaA, admCarla, envBruno)).rejects.toThrow(NotFoundException);
    await expect(svc.fichaDoUniforme(usuario(), lojaB, admBruno, envBruno)).rejects.toThrow(NotFoundException);
    await expect(svc.fichaDoUniforme(usuario('presidente', randomUUID(), T2), null, admBruno, envBruno)).rejects.toThrow(NotFoundException);
    await expect(svc.fichaDoUniforme(usuario(), lojaA, admBruno, 'nao-e-um-id')).rejects.toThrow(NotFoundException);
  });

  it('a rotina: pendente segue; a falha grava o motivo e espera; a pessoa assinou; o lembrete na metade, uma vez', async () => {
    // Pendente, ninguém assinou: continua enviado, a próxima consulta em 10 minutos.
    await vencerConsulta(envBruno);
    expect(await svc.rodarConsultas(T)).toEqual(expect.objectContaining({ consultados: 1 }));
    let e = await envelope(envBruno);
    expect(e.situacao).toBe('enviado');
    expect(e.consultas).toBe(0);
    expect(new Date(e.proxima_consulta_em).getTime()).toBeGreaterThan(Date.now() + 9 * 60_000);
    // A ZapSign falha: o motivo fica, sem a chave; a próxima consulta espera (V84/V147) e a rotina não pega antes.
    await vencerConsulta(envBruno);
    zap.falhar = 500;
    await svc.rodarConsultas(T);
    e = await envelope(envBruno);
    expect(e.erro).toBe('A ZapSign recusou o pedido (500).');
    expect(e.consultas).toBe(1);
    const espera = new Date(e.proxima_consulta_em).getTime() - Date.now();
    expect(espera).toBeGreaterThan(4 * 60_000);
    expect(espera).toBeLessThan(6 * 60_000);
    const n = zap.chamadas.length;
    await svc.rodarConsultas(T);
    expect(zap.chamadas.length).toBe(n);
    // A pessoa assinou e passou da metade do prazo: grava a assinatura dela, o lembrete NÃO sai (já assinou).
    const doc = docDaZap(e);
    doc.signers[0].status = 'signed';
    doc.signers[0].signed_at = '2027-01-20T15:40:00.000Z';
    doc.signers[0].times_viewed = 1;
    await q(`update contrato_envelope set enviado_em = now() - interval '5 days', vence_em = now() + interval '2 days' where id = $1`, [envBruno]);
    await vencerConsulta(envBruno);
    await svc.rodarConsultas(T);
    e = await envelope(envBruno);
    expect(e).toEqual(expect.objectContaining({ situacao: 'enviado', erro: null, lembrete_em: null }));
    expect(new Date(e.assinado_pessoa_em).toISOString()).toBe('2027-01-20T15:40:00.000Z');
    expect(enviados).toHaveLength(0);
    expect((await eventos(admBruno)).map((x) => x.tipo)).toContain('contrato.pessoa_assinou');
    // A gaveta: a trilha mostra quem assinou e quem falta.
    const g = await svc.daAdmissao(usuario(), lojaA, admBruno);
    expect(g.envelopes[0].trilha.map((t: any) => t.texto)).toEqual(
      expect.arrayContaining(['Mandado pelo WhatsApp a Bruno', 'Bruno abriu o link', 'Bruno assinou, com o código de uso único']),
    );
  });

  let envDiego = '';
  it('o lembrete automático: na metade do prazo, a pessoa sem assinar recebe o link de novo, uma vez só', async () => {
    const r = await svc.montar(usuario(), lojaA, admDiego, { tipo: 'admissao' });
    envDiego = r.envelope.id;
    // O Diego não falou com a loja nas últimas 24 h: o link fica com o `wa.me` para quem está na tela.
    const env = await svc.enviar(usuario(), lojaA, admDiego, envDiego);
    expect(env.envio).toBe('fora_da_janela');
    expect(env.waMe).toMatch(/^https:\/\/wa\.me\/5511933332222\?text=Diego/);
    expect((await envelope(envDiego)).provas.envioAoTrabalhador).toBe('fora_da_janela');
    await q(
      `insert into pre_entrevista (tenant_id, unidade_id, telefone, passo, canal, situacao, expurgo_em)
       values ($1, $2, '11933332222', 'banco', 'evolution', 'concluida', current_date + 90)`,
      [T, lojaA],
    );
    await q(`update contrato_envelope set enviado_em = now() - interval '4 days', vence_em = now() + interval '3 days' where id = $1`, [envDiego]);
    await vencerConsulta(envDiego);
    await svc.rodarConsultas(T);
    expect(enviados.map((x) => x.texto)).toEqual([
      expect.stringMatching(/^Diego, falta assinar o seu contrato com a Burger da Praça\. O link vale até \d{2}\/\d{2}\.\nLeia tudo antes: .*concorda com todos os termos\..*\nhttps:\/\/app\.zapsign\.com\.br\//),
    ]);
    expect((await envelope(envDiego)).lembrete_em).not.toBe(null);
    await vencerConsulta(envDiego);
    await svc.rodarConsultas(T);
    expect(enviados).toHaveLength(1); // uma vez só
    // O botão "Mandar um lembrete": um a cada 10 minutos.
    await expect(svc.lembrete(usuario(), lojaA, admDiego, envDiego)).rejects.toThrow(/lembrete acabou de sair/);
  });

  it('o vencido: o prazo passa sem assinar → vencido, fechado na ZapSign, e o envelope novo pode ser montado', async () => {
    await q(`update contrato_envelope set vence_em = now() - interval '1 minute' where id = $1`, [envDiego]);
    await vencerConsulta(envDiego);
    const n = zap.chamadas.length;
    // A mesma volta: consulta (venceu → vencido, a próxima "agora") e, no lote do fechamento, recusa o documento lá.
    expect(await svc.rodarConsultas(T)).toEqual({ consultados: 1, fechados: 1 });
    const e = await envelope(envDiego);
    expect(e.situacao).toBe('vencido');
    expect((await eventos(admDiego)).map((x) => x.texto)).toContain('O prazo para assinar o contrato venceu sem a assinatura de Diego');
    expect(zap.chamadas.slice(n).map((c) => [c.metodo, c.caminho, c.corpo?.doc_token ?? null])).toEqual([
      ['GET', `/api/v1/docs/${e.provedor_doc_token}/`, null],
      ['POST', '/api/v1/refuse/', e.provedor_doc_token],
    ]);
    expect(e.proxima_consulta_em).toBe(null);
    expect(e.provas.fechadoNoProvedor).toBe(true);
    expect(e.provas.lembreteAoTrabalhador).toBe('enviado'); // as provas de antes ficam
    // Fechado lá: a volta seguinte não chama de novo.
    expect(await svc.rodarConsultas(T)).toEqual({ consultados: 0, fechados: 0 });
    expect(zap.chamadas.length).toBe(n + 2);
    // O vencido não segura o índice do vivo: monta de novo.
    const novo = await svc.montar(usuario(), lojaA, admDiego, { tipo: 'admissao' });
    expect(novo.repetido).toBe(false);
    expect(novo.envelope.id).not.toBe(envDiego);
  });

  it('assinado pelas duas partes: o PDF baixado (só endereço público), conferido, cifrado, com as provas; a admissão anda; o PDF à pessoa', async () => {
    const e0 = await envelope(envBruno);
    const doc = docDaZap(e0);
    doc.status = 'signed';
    doc.signers[1].status = 'signed';
    doc.signers[1].signed_at = '2027-01-20T18:04:00.000Z';
    doc.signed_file = 'https://127.0.0.1/assinado.pdf';
    // O endereço do PDF que não é público: o Regem não baixa (V68), o motivo fica e a consulta espera.
    zapsign.buscarDeFora = undefined;
    await vencerConsulta(envBruno);
    await svc.rodarConsultas(T);
    let e = await envelope(envBruno);
    expect(e.situacao).toBe('enviado');
    expect(e.erro).toBe('O endereço do PDF assinado não é público: o Regem não baixa.');
    // Agora pelo endereço da ZapSign (a rede simulada no lugar do envio preso ao IP).
    doc.signed_file = 'https://files.zapsign.com.br/assinado.pdf?X-Amz-Signature=abc';
    const pedidos: string[] = [];
    zapsign.buscarDeFora = async (url: string) => {
      pedidos.push(url);
      return new Response(new Uint8Array(PDF_ASSINADO), { status: 200, headers: { 'content-length': String(PDF_ASSINADO.length) } });
    };
    await vencerConsulta(envBruno);
    await svc.rodarConsultas(T);
    e = await envelope(envBruno);
    expect(pedidos).toEqual([doc.signed_file]);
    expect(e).toEqual(expect.objectContaining({ situacao: 'assinado', erro: null, proxima_consulta_em: null, pdf_sha256: sha256DosBytes(PDF_ASSINADO) }));
    expect(new Date(e.assinado_loja_em).toISOString()).toBe('2027-01-20T18:04:00.000Z');
    expect(e.provas.pessoa).toEqual(expect.objectContaining({ ip: '203.0.113.25', autenticacao: 'assinaturaTela-tokenWhatsapp' }));
    const [d] = await q(`select * from admissao_documento where id = $1`, [e.documento_id]);
    expect(d).toEqual(expect.objectContaining({ tipo: 'contrato_assinado', enviado_por: 'provedor', mime: 'application/pdf' }));
    expect(decifrarBytes(d.conteudo_cifrado).equals(PDF_ASSINADO)).toBe(true);
    // O item "contrato" e o "vt" ficam feitos (a admissão não fica pronta: faltam o documento, o ASO e o eSocial).
    const g = await svc.daAdmissao(usuario(), lojaA, admBruno);
    expect(g.envelopes[0].provas).toEqual({ codigoPorWhatsapp: true, ipEHorarios: true, resumoDoPdf: true });
    expect((await eventos(admBruno)).map((x) => x.tipo)).toEqual(expect.arrayContaining(['contrato.loja_assinou', 'contrato.assinado']));
    // O PDF assinado à pessoa, pela conexão por QR Code (dentro da janela), uma vez.
    expect(enviados).toEqual([
      expect.objectContaining({
        tipo: 'documento',
        para: `55${TEL_BRUNO}`,
        arquivo: 'contrato-bruno-lima-assinado.pdf',
        bytes: PDF_ASSINADO.length,
        texto: 'Pronto! O contrato foi assinado por você e pela loja. Guarde o PDF assinado:',
      }),
    ]);
    expect((await envelope(envBruno)).provas.pdfAoTrabalhador).toBe('enviado');
    await svc.rodarConsultas(T);
    expect(enviados).toHaveLength(1);
    // O endereço do PDF (abre o arquivo por 60 min) não vai a log nenhum.
    expect(logs.join('\n')).not.toContain('X-Amz-Signature');
  });

  it('o termo de imagem: pode ser recusado e nada trava; cancelar o recusado deixa pedir de novo', async () => {
    const r = await svc.montar(usuario(), lojaA, admBruno, { tipo: 'termo_imagem' });
    expect(r.envelope).toEqual(expect.objectContaining({ tipo: 'termo_imagem', modelo: 'termo_imagem', modo: 'eletronico' }));
    const n = zap.chamadas.length;
    const env = await svc.enviar(usuario(), lojaA, admBruno, r.envelope.id);
    expect(zap.chamadas[n].corpo.allow_refuse_signature).toBe(true);
    expect(enviados.at(-1)!.texto).toMatch(/^À parte, o termo de uso de imagem e voz que você pediu\. É opcional: dizer não muda nada\./);
    const e0 = await envelope(env.envelope.id);
    docDaZap(e0).status = 'refused';
    const situacaoAntes = (await admissao(admBruno)).situacao;
    await vencerConsulta(e0.id);
    await svc.rodarConsultas(T);
    const e = await envelope(e0.id);
    expect(e.situacao).toBe('recusado');
    expect(e.recusado_em).not.toBe(null);
    expect((await admissao(admBruno)).situacao).toBe(situacaoAntes); // o termo não entra na lista do que falta
    expect((await eventos(admBruno)).map((x) => x.texto)).toContain('Bruno não quis assinar o termo de imagem e voz. Nada travou: o contrato vale.');
    // O contrato assinado continua valendo.
    expect((await envelope(envBruno)).situacao).toBe('assinado');
    const c = await svc.cancelar(usuario(), lojaA, admBruno, e0.id);
    expect(c.envelope.situacao).toBe('cancelado');
    expect((await svc.montar(usuario(), lojaA, admBruno, { tipo: 'termo_imagem' })).repetido).toBe(false);
  });

  it('o entregador: de moto (ou sem o veículo informado) o contrato traz os 30%; de bicicleta, não', async () => {
    const entregador = async (veiculo: string | null) => {
      const [{ id: colab }] = await q(
        `insert into colaborador (tenant_id, nome, unidade_id, telefone) values ($1, 'Igor Reis', $2, '11922221111') returning id`,
        [T, lojaA],
      );
      await q(
        `insert into colaborador_dados_pessoais (colaborador_id, tenant_id, cpf, sexo, nome_civil, end_logradouro, end_numero, end_bairro,
                                                 end_cidade, end_uf, end_cep)
         values ($1, $2, $3, 'M', 'Igor Reis', 'Rua das Flores', '121', 'Jardim', 'Campinas', 'SP', '13020000')`,
        [colab, T, CPF_DO_ENTREGADOR[veiculo ?? 'nulo']],
      );
      if (veiculo) await q(`insert into entregador_cadastro (tenant_id, colaborador_id, veiculo) values ($1, $2, $3)`, [T, colab, veiculo]);
      const [{ id: adm }] = await q(
        `insert into admissao (tenant_id, unidade_id, colaborador_id, vinculo, funcao_nome, hora_dia_centavos, hora_noite_centavos,
                               vt_quer, termo_imagem_pedido, dados_recebidos_em)
         values ($1, $2, $3, 'intermitente', 'Entregador', 1250, 1500, false, false, now()) returning id`,
        [T, lojaA, colab],
      );
      const r = await svc.montar(usuario(), lojaA, adm, { tipo: 'admissao' });
      return JSON.stringify((await envelope(r.envelope.id)).conteudo.documentos[0]);
    };
    expect(await entregador('moto')).toContain('mais 30% sobre o valor das horas');
    expect(await entregador(null)).toContain('mais 30% sobre o valor das horas');
    expect(await entregador('bicicleta')).not.toContain('Periculosidade');
  });

  it('versão 3: o CLT pede o 1º dia, grava a experiência no envelope; quem já foi admitido entra sem ela; o menor fica no papel com o responsável', async () => {
    // A marca "menor de 18" sai da data de nascimento: o recálculo da admissão (a cada passo, também no montar) a refaz por ela.
    const pessoaClt = async (nome: string, cpf: string, nascimento: string | null = null) => {
      const [{ id: colab }] = await q(`insert into colaborador (tenant_id, nome, unidade_id, telefone) values ($1, $2, $3, '11911110000') returning id`, [T, nome, lojaA]);
      await q(
        `insert into colaborador_dados_pessoais (colaborador_id, tenant_id, cpf, sexo, nome_civil, end_logradouro, end_numero, end_bairro,
                                                 end_cidade, end_uf, end_cep, data_nascimento)
         values ($1, $2, $3, 'F', $4, 'Rua das Flores', '130', 'Jardim', 'Campinas', 'SP', '13020000', $5::date)`,
        [colab, T, cpf, nome, nascimento],
      );
      return colab;
    };
    const admClt = async (colab: string, extra: { menor?: boolean; inicio?: string | null } = {}) =>
      (
        await q(
          `insert into admissao (tenant_id, unidade_id, colaborador_id, vinculo, funcao_nome, salario_mes_centavos, vt_quer, termo_imagem_pedido,
                                 dados_recebidos_em, menor_18, data_inicio)
           values ($1, $2, $3, 'clt_5x2', 'Auxiliar de cozinha', 180000, false, true, now(), $4, $5::date) returning id`,
          [T, lojaA, colab, extra.menor === true, extra.inicio ?? null],
        )
      )[0].id;
    const daqui = (dias: number) => somarDias(hojeISO(), dias);

    // 1. Sem o 1º dia de trabalho: 400 com o caminho do botão.
    const elisa = await pessoaClt('Elisa Ramos', cpfComDigitos('734019265'));
    const admElisa = await admClt(elisa);
    const semData: any = await svc.montar(usuario(), lojaA, admElisa, { tipo: 'admissao' }).catch((e) => e);
    expect(semData.getResponse()).toEqual(
      expect.objectContaining({
        code: 'CONTRATO_FALTA',
        itens: ['O 1º dia de trabalho, de onde conta a experiência: em "Registro no eSocial, com o recibo", toque "Informar a data de início"'],
      }),
    );
    // Já passado: recusa também.
    await q(`update admissao set data_inicio = $2::date where id = $1`, [admElisa, daqui(-1)]);
    const passou: any = await svc.montar(usuario(), lojaA, admElisa, { tipo: 'admissao' }).catch((e) => e);
    expect(passou.getResponse().itens[0]).toContain('já passou');
    // 2. Com o dia: o envelope guarda a experiência, e o texto tem as datas.
    await q(`update admissao set data_inicio = $2::date where id = $1`, [admElisa, daqui(10)]);
    const r = await svc.montar(usuario(), lojaA, admElisa, { tipo: 'admissao' });
    const e = await envelope(r.envelope.id);
    expect(e.versao_texto).toBe('clt-5x2-v3+vt-v3+regras-v3+unif-v1');
    expect(e.conteudo.experiencia).toEqual({ inicio: daqui(10), fimPrimeiro: daqui(54), fimProrrogado: daqui(99) });
    const [d1, m1, a1] = [daqui(54).slice(8, 10), daqui(54).slice(5, 7), daqui(54).slice(0, 4)];
    expect(JSON.stringify(e.conteudo.documentos[0])).toContain(`a ${d1}/${m1}/${a1} (CLT, arts. 443`);
    expect(e.conteudo_sha256).toBe(sha256DoConteudo(e.conteudo));

    // 3. Já admitida antes (outra admissão do mesmo cadastro que chegou a "pronta" e foi encerrada): sem experiência e sem pedir
    //    o dia.
    const fabia = await pessoaClt('Fábia Nogueira', cpfComDigitos('845120376'));
    await q(
      `insert into admissao (tenant_id, unidade_id, colaborador_id, vinculo, funcao_nome, hora_dia_centavos, hora_noite_centavos, situacao,
                             pronta_em, encerrada_em, encerramento_motivo, encerramento_detalhe)
       values ($1, $2, $3, 'intermitente', 'Auxiliar de cozinha', 1250, 1500, 'encerrada', now() - interval '200 days', now() - interval '100 days',
               'outro', 'saiu da empresa')`,
      [T, lojaA, fabia],
    );
    const admFabia = await admClt(fabia);
    expect((await svc.daAdmissao(usuario(), lojaA, admFabia)).faltaParaMontar).toEqual([]);
    const rf = await svc.montar(usuario(), lojaA, admFabia, { tipo: 'admissao' });
    const ef = await envelope(rf.envelope.id);
    expect(ef.conteudo.experiencia).toBeNull();
    expect(JSON.stringify(ef.conteudo.documentos[0])).toContain('sem data para acabar e sem período de experiência');
    // Uma admissão encerrada SEM ter chegado a "pronta" não conta.
    const gil = await pessoaClt('Gil Matos', cpfComDigitos('956231487'));
    await q(
      `insert into admissao (tenant_id, unidade_id, colaborador_id, vinculo, funcao_nome, hora_dia_centavos, hora_noite_centavos, situacao,
                             encerrada_em, encerramento_motivo)
       values ($1, $2, $3, 'intermitente', 'Auxiliar de cozinha', 1250, 1500, 'encerrada', now(), 'desistiu')`,
      [T, lojaA, gil],
    );
    const admGil = await admClt(gil, { inicio: daqui(3) });
    expect((await envelope((await svc.montar(usuario(), lojaA, admGil, { tipo: 'admissao' })).envelope.id)).conteudo.experiencia).toEqual(
      expect.objectContaining({ inicio: daqui(3) }),
    );

    // 4. Menos de 18 anos: com a internet ligada, a gaveta diz papel; "eletronico" é recusado; o papel leva a linha do
    //    responsável; o termo de imagem não monta.
    const julia = await pessoaClt('Júlia Castro', cpfComDigitos('167382940'), somarDias(hojeISO(), -16 * 365));
    const admJulia = await admClt(julia, { menor: true, inicio: daqui(5) });
    const g = await svc.daAdmissao(usuario(), lojaA, admJulia);
    expect(g.assinaturaEletronica).toBe(false);
    expect(g.menor18).toBe(true);
    expect(g.ajusteLigado).toBe(true); // a internet está ligada na loja (o teste dos ajustes) — o menor fica fora só por ser menor
    expect(g.faltaParaOTermo).toEqual([
      'Quem tem menos de 18 anos não assina o termo de imagem e voz pelo Regem: a autorização é do responsável legal (Código Civil, art. 1.634, VII), e o Regem ainda não colhe essa assinatura',
    ]);
    const eletr: any = await svc.montar(usuario(), lojaA, admJulia, { tipo: 'admissao', modo: 'eletronico' }).catch((x) => x);
    expect(eletr.getResponse()).toEqual(expect.objectContaining({ code: 'CONTRATO_MENOR_NO_PAPEL' }));
    const rj = await svc.montar(usuario(), lojaA, admJulia, { tipo: 'admissao' });
    expect(rj.envelope).toEqual(expect.objectContaining({ modo: 'papel', situacao: 'pronto' }));
    const ej = await envelope(rj.envelope.id);
    expect(ej.conteudo.assinaturas.responsavel).toBe('Responsável legal de Júlia Castro (nome e CPF)');
    expect(ej.conteudo.documentos.every((x: any) => x.aceite.includes('Eu, responsável legal de Júlia Castro'))).toBe(true);
    await expect(svc.montar(usuario(), lojaA, admJulia, { tipo: 'termo_imagem' })).rejects.toThrow(BadRequestException);
  });

  it('encerrar a admissão: o documento na ZapSign fecha depois do commit; a falha fica gravada e a rotina fecha depois; o rascunho não chama', async () => {
    const registrarAdm = {
      registrar: async (e: any) => void auditoria.push(e),
      registrarNaTransacao: async (_tx: any, e: any) => void auditoria.push(e),
    } as any;
    // O serviço da admissão com o do contrato desta spec (o mesmo par que o `AdmissaoModule` injeta).
    const admSvc = new AdmissaoService(db, registrarAdm, {} as any, undefined, undefined, svc);
    const [{ id: fAux }] = await q(`select id from funcao where tenant_id = $1 and nome = 'Auxiliar de cozinha'`, [T]);
    const nova = async (nome: string, base9: string, tel: string) => {
      const [{ id: colab }] = await q(
        `insert into colaborador (tenant_id, nome, funcao_id, unidade_id, telefone) values ($1, $2, $3, $4, $5) returning id`,
        [T, nome, fAux, lojaA, tel],
      );
      await q(
        `insert into colaborador_dados_pessoais (colaborador_id, tenant_id, cpf, sexo, nome_civil, end_logradouro, end_numero, end_bairro,
                                                 end_cidade, end_uf, end_cep)
         values ($1, $2, $3, 'F', $4, 'Rua das Flores', '120', 'Jardim', 'Campinas', 'SP', '13020000')`,
        [colab, T, cpfComDigitos(base9), nome],
      );
      const [{ id }] = await q(
        `insert into admissao (tenant_id, unidade_id, colaborador_id, vinculo, funcao_nome, hora_dia_centavos, hora_noite_centavos,
                               vt_quer, vt_meios, termo_imagem_pedido, dados_recebidos_em)
         values ($1, $2, $3, 'intermitente', 'Auxiliar de cozinha', 1250, 1500, true, '["ônibus"]'::jsonb, false, now())
         returning id`,
        [T, lojaA, colab],
      );
      return { colab: String(colab), id: String(id) };
    };
    const pres = usuario('presidente', presidente);
    const chamadasDesde = (n: number) => zap.chamadas.slice(n).map((c) => [c.metodo, c.caminho, c.corpo?.doc_token ?? null]);

    // 1) A ZapSign responde: o documento fecha lá logo depois do commit do encerramento.
    const elisa = await nova('Elisa Ramos', '512844093', '11922221111');
    const m1 = await svc.montar(pres, lojaA, elisa.id, { tipo: 'admissao' });
    await svc.enviar(pres, lojaA, elisa.id, m1.envelope.id);
    const tokenElisa = (await envelope(m1.envelope.id)).provedor_doc_token;
    expect(tokenElisa).toBeTruthy();
    let n = zap.chamadas.length;
    expect(await admSvc.encerrar(pres, lojaA, elisa.id, { motivo: 'desistiu' })).toEqual(expect.objectContaining({ ok: true }));
    expect(chamadasDesde(n)).toEqual([['POST', '/api/v1/refuse/', tokenElisa]]);
    expect(zap.docs.get(tokenElisa).status).toBe('refused');
    let e = await envelope(m1.envelope.id);
    expect(e).toEqual(expect.objectContaining({ situacao: 'cancelado', proxima_consulta_em: null, erro: null }));
    expect(e.provas.fechadoNoProvedor).toBe(true);
    expect((await q(`select status from colaborador where id = $1`, [elisa.colab]))[0].status).toBe('bloqueado');
    // Fechado lá: a rotina não chama de novo.
    n = zap.chamadas.length;
    await svc.rodarConsultas(T);
    expect(chamadasDesde(n).filter((c) => c[2] === tokenElisa)).toEqual([]);

    // 2) A ZapSign falha na hora: o encerramento vale; a pendência ficou gravada na transação e a rotina fecha lá depois.
    const fabio = await nova('Fábio Costa', '603917284', '11911110000');
    const m2 = await svc.montar(pres, lojaA, fabio.id, { tipo: 'admissao' });
    await svc.enviar(pres, lojaA, fabio.id, m2.envelope.id);
    const tokenFabio = (await envelope(m2.envelope.id)).provedor_doc_token;
    zap.falhar = 503;
    expect(await admSvc.encerrar(pres, lojaA, fabio.id, { motivo: 'sem_dados' })).toEqual(expect.objectContaining({ ok: true }));
    e = await envelope(m2.envelope.id);
    expect(e).toEqual(expect.objectContaining({ situacao: 'cancelado', consultas: 1, erro: null }));
    expect(e.proxima_consulta_em).not.toBe(null);
    expect(e.provas?.fechadoNoProvedor).toBeUndefined();
    expect(zap.docs.get(tokenFabio).status).toBe('pending');
    expect((await q(`select situacao from admissao where id = $1`, [fabio.id]))[0].situacao).toBe('encerrada');
    await vencerConsulta(m2.envelope.id);
    n = zap.chamadas.length;
    expect(await svc.rodarConsultas(T)).toEqual(expect.objectContaining({ fechados: 1 }));
    expect(chamadasDesde(n)).toContainEqual(['POST', '/api/v1/refuse/', tokenFabio]);
    e = await envelope(m2.envelope.id);
    expect(e.proxima_consulta_em).toBe(null);
    expect(e.provas.fechadoNoProvedor).toBe(true);
    expect(zap.docs.get(tokenFabio).status).toBe('refused');

    // 3) O envelope sem documento lá (o rascunho): cancelado, fora da fila, nenhuma chamada.
    const gil = await nova('Gil Moraes', '734026518', '11900009999');
    const m3 = await svc.montar(pres, lojaA, gil.id, { tipo: 'admissao' });
    n = zap.chamadas.length;
    await admSvc.encerrar(pres, lojaA, gil.id, { motivo: 'desistiu' });
    expect(zap.chamadas.length).toBe(n);
    expect(await envelope(m3.envelope.id)).toEqual(expect.objectContaining({ situacao: 'cancelado', proxima_consulta_em: null, enviado_em: null }));
  });

  it('a chave da ZapSign não aparece em log, erro gravado nem auditoria', async () => {
    expect(logs.length).toBeGreaterThan(0); // a falha de 500 foi ao log (sem a chave)
    expect(logs.join('\n')).not.toContain(TOKEN);
    const erros = await q(`select erro, provas::text as provas from contrato_envelope where tenant_id = $1`, [T]);
    expect(JSON.stringify(erros)).not.toContain(TOKEN);
    expect(JSON.stringify(auditoria)).not.toContain(TOKEN);
    expect(zap.chamadas.every((c) => c.auth === `Bearer ${TOKEN}`)).toBe(true);
  });
});
