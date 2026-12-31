import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { BadRequestException } from '@nestjs/common';
import { comTravaDaEmpresa, migrationJaCriada, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { lerAjusteDaPonte } from '../ponte-chat/ajustes-da-ponte.service';
import { AJUSTE_DA_FILA_PADRAO, FilaEAvisosService, lerAjusteDaFila, tempoEstimadoDaFila } from './fila-e-avisos.service';
import { AtendimentoService } from './atendimento.service';
import { AtendimentoController } from './atendimento.controller';
import { guardarDescricaoDaFoto, reservarLeituraDaFoto, ultimaFotoParaOCaso } from '../cardapio/foto-lida';
import { hojeISO, somarDias } from '../../common/data';
import { equipeDoAtendente, fotosLidas, listaDoAtendente } from './desempenho-do-atendente';
import { AtendenteMemoriaService } from '../atendente/atendente-memoria.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// FILA E AVISOS (Onda 2 da central, mig 353), contra o Postgres real: o aviso ao gerente (quem entra, uma vez só, duas
// réplicas ao mesmo tempo), os ajustes (padrão, V15/V16, só as próprias colunas — V82) e o robô sem a posição quando o
// ajuste está desligado. A `robo_config` é só da nuvem: o teste aplica as migrations (o banco do CI é o de uma loja).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('fila-e-avisos-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

const MIG = (arq: string) => join(__dirname, '../../../../database/migrations', arq);

describe('o que a tela manda em "Fila e avisos"', () => {
  it('minutos da lista (número), liga/desliga só com booleano, ausente fica de fora', () => {
    expect(lerAjusteDaFila({ avisarGerenteMin: 5 })).toEqual({ avisarGerenteMin: 5 });
    expect(lerAjusteDaFila({ avisarGerenteMin: 0, dizerPosicao: false })).toEqual({ avisarGerenteMin: 0, dizerPosicao: false });
    expect(lerAjusteDaFila({})).toEqual({});
    expect(lerAjusteDaFila(null)).toEqual({});
    for (const ruim of [7, '5', true, null, 2.5, -3])
      expect(() => lerAjusteDaFila({ avisarGerenteMin: ruim })).toThrow('Avisar o gerente: escolha 2, 3, 5 ou 10 minutos, ou "Não avisar".');
    expect(() => lerAjusteDaFila({ dizerPosicao: 'sim' })).toThrow('dizerPosicao');
  });

  it('o tempo médio (mig 469): inteiro de 1 a 240, ou vazio/null para apagar; o resto recusa', () => {
    expect(lerAjusteDaFila({ tempoMedioMin: 15 })).toEqual({ tempoMedioMin: 15 });
    expect(lerAjusteDaFila({ tempoMedioMin: 1 })).toEqual({ tempoMedioMin: 1 });
    expect(lerAjusteDaFila({ tempoMedioMin: 240 })).toEqual({ tempoMedioMin: 240 });
    expect(lerAjusteDaFila({ tempoMedioMin: null })).toEqual({ tempoMedioMin: null });
    expect(lerAjusteDaFila({ tempoMedioMin: '' })).toEqual({ tempoMedioMin: null });
    for (const ruim of [0, 241, -5, 12.5, '15', true, NaN])
      expect(() => lerAjusteDaFila({ tempoMedioMin: ruim })).toThrow('Tempo médio para resolver um caso: de 1 a 240 minutos, ou vazio.');
  });
});

describe('o tempo que o robô diz (posição × tempo médio, em faixas)', () => {
  it('as faixas: até 10, cerca de 15/20/30/40, mais de 40', () => {
    expect(tempoEstimadoDaFila(1, 5)).toBe('até 10 minutos');
    expect(tempoEstimadoDaFila(2, 5)).toBe('até 10 minutos');
    expect(tempoEstimadoDaFila(1, 11)).toBe('cerca de 15 minutos');
    expect(tempoEstimadoDaFila(1, 15)).toBe('cerca de 15 minutos');
    expect(tempoEstimadoDaFila(1, 16)).toBe('cerca de 20 minutos');
    expect(tempoEstimadoDaFila(2, 15)).toBe('cerca de 30 minutos'); // o exemplo do protótipo
    expect(tempoEstimadoDaFila(4, 10)).toBe('cerca de 40 minutos');
    expect(tempoEstimadoDaFila(3, 15)).toBe('mais de 40 minutos');
    expect(tempoEstimadoDaFila(1, 240)).toBe('mais de 40 minutos');
  });
  it('sem posição (já tem alguém, fora do horário) ou sem o tempo definido: nada — o robô não fala de tempo', () => {
    for (const [p, t] of [[null, 15], [undefined, 15], [0, 15], [1.5, 15], [1, null], [1, undefined], [1, 0]] as const)
      expect(tempoEstimadoDaFila(p as any, t as any)).toBeNull();
  });
});

descrever('fila e avisos (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const avisos: any[] = [];
  const auditados: any[] = [];
  const eventos = { emit: (ev: string, p: any) => void avisos.push({ ev, p }) } as any;
  const svc = new FilaEAvisosService(db, eventos, { registrar: async (e: any) => void auditados.push(e) } as any);
  const empresas: string[] = [];
  let A: string; // empresa sem ajuste (padrão: 3 min)
  let B: string; // empresa com 10 min
  let Z: string; // empresa com o aviso desligado (0)
  let gerente: string;

  const aplicar = (arq: string) =>
    repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        // A 344 com a `robo_carrinho` pronta não roda: o índice e o `alter` travariam a tabela duas vezes (ERR-539).
        if (!(await migrationJaCriada(c, arq))) await c.query(comTravaDaEmpresa(readFileSync(MIG(arq), 'utf8')));
        await c.query('commit');
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    });
  const empresa = async (nome: string) => {
    const [{ id }] = await q(`insert into empresa (nome) values ($1) returning id`, [nome]);
    empresas.push(id);
    return id as string;
  };
  // `nivel` (a triagem, mig 534): o nível de base do caso; sem ele, o do tipo humano (Pouco urgente).
  const caso = async (t: string, minutosAtras: number, extra: Record<string, unknown> = {}) => {
    const c = { responsavel_id: null, aguardando_desde: null, prazo_em: null, status: 'aberto', detalhe: null, nivel: null, ...extra } as any;
    const [{ id }] = await q(
      `insert into atendimento_chamado (tenant_id, tipo, canal, prioridade, criado_em, responsavel_id, aguardando_desde, prazo_em, status, detalhe, nivel)
       values ($1, 'humano', 'whatsapp', 'normal', now() - make_interval(secs => $2 * 60), $3, $4, $5, $6, $7, $8) returning id`,
      [t, minutosAtras, c.responsavel_id, c.aguardando_desde, c.prazo_em, c.status, c.detalhe, c.nivel],
    );
    return id as string;
  };
  const marca = async (id: string) => (await q(`select detalhe -> 'escalado' as e, detalhe from atendimento_chamado where id = $1`, [id]))[0];
  // A rotina varre a nuvem inteira (no CI, as specs dividem o banco): o teste olha só os casos DELE.
  const meus = () => avisos.filter((a) => a.ev === 'atendimento.mudou' && a.p.motivo === 'escalou' && empresas.includes(a.p.tenantId));

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM
    // A 363 ("O robô faz mudanças simples", no grupo "Pedido alterado") altera o carrinho da 344 (ERR-273).
    // A 373: "O robô cobra no Pix o item posto em pedido já pago" (`robo_config.cobra_adicional_pix`) — ERR-273.
    // A 379: "Horário da equipe" (`robo_config.equipe_*`) — o aviso ao gerente não marca o recado (ERR-273).
    // A 380: "Perfil do atendente virtual" (`robo_config.atendente_perfis`) — o GET dos ajustes lê (ERR-273).
    // A 381: "Assuntos que não são pedido" (`robo_config.atendente_assuntos`) — o GET dos ajustes lê (ERR-273).
    for (const m of [
      '342_robo_pausa_e_config.sql',
      '353_app_atendimento.sql',
      '344_robo_carrinho.sql',
      '363_robo_mudanca_do_pedido.sql',
      '431_robo_carrinho_confirmacao.sql', // a confirmação do cliente (`confirmado_versao`), que o `select()` do carrinho lê
      '373_pedido_adicional_pix.sql',
      '524_estorno_protocolo_e_diferenca.sql', // as colunas do protocolo e da diferença no Pix do item (rodada 4 do Financeiro)
      '379_horario_da_equipe.sql',
      '380_perfis_do_atendente.sql',
      '381_assuntos_do_atendente.sql',
      '442_fotos_do_cliente.sql', // "Fotos do cliente" (`robo_config.fotos_ler`, `robo_foto_lida`) — o GET dos ajustes lê
      '529_cliente_cancela_pelo_atendente.sql', // "O cliente cancela pelo atendente" (`robo_config.cliente_cancela`, C12)
      '539_atendente_forma_e_cpf.sql', // "O cliente muda a forma de pagamento pelo atendente" e o CPF (`robo_config.muda_forma`, C14/E4)
      '469_tempo_medio_da_fila.sql', // "Tempo médio para resolver um caso" (`robo_config.tempo_medio_min`) — ERR-273
      '575_atendente_fora_do_assunto.sql', // "Papo fora do assunto" (`robo_config.fora_do_assunto`) — o GET dos ajustes lê (ERR-273)
      '651_mister_autorizacoes.sql', // "Cancelamentos por dia" (`robo_config.cancela_por_dia`, SQ-12)
    ])
      await aplicar(m);
    A = await empresa('teste aviso ao gerente A');
    B = await empresa('teste aviso ao gerente B');
    Z = await empresa('teste aviso ao gerente Z');
    await q(`insert into robo_config (tenant_id, avisar_gerente_min) values ($1, 10), ($2, 0)`, [B, Z]);
    [{ id: gerente }] = await q(`insert into colaborador (tenant_id, nome) values ($1, 'Gerente A') returning id`, [A]);
  });
  beforeEach(() => {
    avisos.length = 0;
    auditados.length = 0;
    delete process.env.EDGE_MODE;
  });
  afterAll(async () => {
    delete process.env.EDGE_MODE;
    for (const t of ['atendimento_chamado', 'robo_foto_lida', 'robo_config', 'delivery_config', 'colaborador'])
      await q(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
    await q(`delete from empresa where id = any($1::uuid[])`, [empresas]).catch(() => {});
    await pool.end();
  });

  // A TRIAGEM (T1b-2, mig 538 — decisão tomada pela recomendada em 01/12/2026): o aviso é pelo NÍVEL de agora e os ajustes da
  // triagem da loja; substitui o "Avisar o gerente se ninguém pegar em N min" (que só vale como "0 = desligado" até a loja
  // salvar os ajustes da triagem).
  it('triagem: Imediato na hora; Muito urgente ao passar do alvo; Pouco urgente não avisa até subir pela espera (os padrões)', async () => {
    const imediato = await caso(A, 1, { nivel: 1 });
    const muitoNovo = await caso(A, 2, { nivel: 2 }); // o alvo do Muito urgente é 5 min
    const muitoVelho = await caso(A, 6, { nivel: 2 });
    const pouco = await caso(A, 20); // humano = Pouco urgente: "não avisar"
    const subiu = await caso(A, 55); // 30 min → Urgente; 45 → Muito urgente; o alvo dele venceu aos 50
    const comAlguem = await caso(A, 30, { responsavel_id: gerente, nivel: 1 });
    const aguardando = await caso(A, 30, { aguardando_desde: new Date(), nivel: 1 });
    const comPrazo = await caso(A, 30, { prazo_em: new Date(Date.now() + 600_000), nivel: 1 });
    const resolvido = await caso(A, 30, { status: 'resolvido', nivel: 1 });
    const daB = await caso(B, 1, { nivel: 1 }); // os "10 min" de antes não valem mais: o Imediato avisa na hora
    const desligado = await caso(Z, 60, { nivel: 1 }); // a loja desligou ("0") e não salvou a triagem: continua sem aviso
    const velhoDeOntem = await caso(A, 13 * 60, { nivel: 1 }); // mais de 12 h na fila: não toca hoje
    const comOutraMarca = await caso(A, 2, { nivel: 1, detalhe: JSON.stringify({ robo: { motivo: 'alergia' } }) });
    await svc.escalar(empresas);
    expect((await marca(imediato)).e).toMatchObject({ nivel: 1, minutos: 1 });
    expect((await marca(muitoVelho)).e).toMatchObject({ nivel: 2, minutos: 6 });
    expect((await marca(subiu)).e).toMatchObject({ nivel: 2, minutos: 55 });
    expect((await marca(daB)).e).toMatchObject({ nivel: 1 });
    for (const id of [muitoNovo, pouco, comAlguem, aguardando, comPrazo, resolvido, desligado, velhoDeOntem]) expect((await marca(id)).e).toBeNull();
    // mescla no banco: o resto do detalhe fica (V82)
    expect((await marca(comOutraMarca)).detalhe).toMatchObject({ robo: { motivo: 'alergia' }, escalado: { nivel: 1 } });
    expect(meus().map((a) => a.p.id).sort()).toEqual([imediato, muitoVelho, subiu, daB, comOutraMarca].sort());
  });

  it('triagem: UMA vez por nível — a volta seguinte não marca de novo; o caso que SOBE avisa no nível novo; duas réplicas, uma marca', async () => {
    const id = await caso(A, 6, { nivel: 2 });
    await svc.escalar(empresas);
    const primeira = (await marca(id)).e;
    expect(primeira).toMatchObject({ nivel: 2 });
    await svc.escalar(empresas);
    expect((await marca(id)).e).toEqual(primeira); // o "em" não anda
    // um sinal novo pôs o caso em Imediato: avisa de novo, agora no nível 1
    await q(`update atendimento_chamado set nivel = 1, nivel_desde = now() where id = $1`, [id]);
    await svc.escalar(empresas);
    expect((await marca(id)).e).toMatchObject({ nivel: 1 });
    expect(meus().filter((a) => a.p.id === id)).toHaveLength(2);
    const ids = await Promise.all([1, 2, 3, 4, 5].map(() => caso(A, 1, { nivel: 1 })));
    avisos.length = 0;
    const outra = new FilaEAvisosService(db, eventos);
    await Promise.all([svc.escalar(empresas), outra.escalar(empresas), svc.escalar(empresas)]);
    const deles = meus().filter((a) => ids.includes(a.p.id));
    expect(deles.map((a) => a.p.id).sort()).toEqual([...ids].sort());
  });

  it('triagem: os ajustes da loja mandam — "não avisar" no Imediato cala; "na hora" no Pouco urgente avisa; quem desligou e salvou a triagem segue a triagem', async () => {
    const G = await empresa('teste aviso pelos ajustes da triagem');
    await q(`insert into delivery_config (id, tenant_id, unidade_id, triagem) values (gen_random_uuid(), $1, null, $2)`, [
      G,
      JSON.stringify({ avisar: { 1: 'nao', 2: 'nao', 3: 'nao', 4: 'hora', 5: 'nao' } }),
    ]);
    const imediato = await caso(G, 1, { nivel: 1 });
    const pouco = await caso(G, 1);
    await svc.escalar([G]);
    expect((await marca(imediato)).e).toBeNull();
    expect((await marca(pouco)).e).toMatchObject({ nivel: 4 });
    // a empresa Z ("0 = não avisa" de antes) que salvou a triagem: vale a triagem (Imediato na hora, o padrão)
    await q(`insert into delivery_config (id, tenant_id, unidade_id, triagem) values (gen_random_uuid(), $1, null, $2)`, [Z, JSON.stringify({ subir: true })]);
    const deZ = await caso(Z, 1, { nivel: 1 });
    await svc.escalar([Z]);
    expect((await marca(deZ)).e).toMatchObject({ nivel: 1 });
    await q(`delete from delivery_config where tenant_id = any($1::uuid[])`, [[G, Z]]);
  });

  it('a volta não emperra: o que não vale (já avisado no Imediato, com alguém, resolvido) não ocupa o limite', async () => {
    const F = await empresa('teste aviso não emperra');
    const [{ id: alguem }] = await q(`insert into colaborador (tenant_id, nome) values ($1, 'Alguém F') returning id`, [F]);
    // Os que NÃO valem são os mais antigos (a volta segue a ordem de chegada) — com o limite de 1, só a seleção certa
    // chega ao que vale.
    await caso(F, 90, { nivel: 1, detalhe: JSON.stringify({ escalado: { em: new Date().toISOString(), minutos: 3, nivel: 1 } }) });
    await caso(F, 80, { nivel: 1, responsavel_id: alguem });
    await caso(F, 70, { nivel: 1, status: 'resolvido' });
    const vale = await caso(F, 60, { nivel: 1 });
    expect(await svc.escalar([F], 1)).toBe(1);
    expect((await marca(vale)).e).toMatchObject({ nivel: 1 });
  });

  it('a rotina só roda na nuvem (no servidor da loja não há robô nem app)', async () => {
    const id = await caso(A, 9, { nivel: 1 });
    process.env.EDGE_MODE = 'true';
    try {
      await svc.tick();
    } finally {
      delete process.env.EDGE_MODE;
    }
    expect((await marca(id)).e).toBeNull();
    // (a volta da nuvem sem filtro marcaria casos de outras specs no banco dividido do CI: aqui, só as empresas do teste)
    await svc.escalar(empresas);
    expect((await marca(id)).e).not.toBeNull();
  });

  it('os ajustes: padrão sem linha; salva só o que veio (V16); não mexe nas colunas do robô (V82); fica na auditoria', async () => {
    const C = await empresa('teste ajustes da fila');
    const user = { tenantId: C, colaboradorId: null, categoria: 'gerente' } as any;
    expect(await svc.ajustes(C)).toEqual(AJUSTE_DA_FILA_PADRAO);
    expect(await svc.salvar(user, { avisarGerenteMin: 5 })).toEqual({ avisarGerenteMin: 5, dizerPosicao: true, tempoMedioMin: null });
    await q(`update robo_config set pausa_minutos = 120 where tenant_id = $1`, [C]); // o outro escritor da linha
    expect(await svc.salvar(user, { dizerPosicao: false })).toEqual({ avisarGerenteMin: 5, dizerPosicao: false, tempoMedioMin: null });
    expect((await q(`select pausa_minutos from robo_config where tenant_id = $1`, [C]))[0].pausa_minutos).toBe(120);
    expect(await svc.salvar(user, {})).toEqual({ avisarGerenteMin: 5, dizerPosicao: false, tempoMedioMin: null });
    await expect(svc.salvar(user, { avisarGerenteMin: 4 })).rejects.toThrow('Avisar o gerente');
    await expect(svc.salvar(user, { dizerPosicao: 'nao' })).rejects.toThrow('dizerPosicao');
    expect(await svc.ajustes(C)).toEqual({ avisarGerenteMin: 5, dizerPosicao: false, tempoMedioMin: null });
    expect(auditados.map((a) => a.acao)).toEqual(['aviso_ao_gerente_alterado', 'dizer_posicao_desligado']);
    expect(auditados[0]).toMatchObject({ entidadeTipo: 'robo_config', detalhe: { de: 3, para: 5 } });
  });

  it('a rota: confere a fila ANTES de gravar a 99 (um salvar com os dois grupos não grava pela metade)', async () => {
    const D = await empresa('teste rota de ajustes');
    const user = { tenantId: D, colaboradorId: null, categoria: 'gerente' } as any;
    const gravados99: any[] = [];
    const pedido99 = {
      ajustes: async () => ({ conectado99: true, ajuste99: { decidirCancelamento: true }, horasPermitidas: [4] }),
      salvarAjustes: async (_u: any, dto: any) => void gravados99.push(dto),
    } as any;
    const gravadosIfood: any[] = [];
    const chatIfood = {
      ajustes: async () => ({ conectadoIfood: true, ajusteIfood: { chat: true, avisarDisputa: true, avisarDeNovoMin: 2 }, minutosDeNovo: [1, 2, 3] }),
      salvarAjustes: async (_u: any, dto: any) => void gravadosIfood.push(dto),
    } as any;
    // "Cheguei" (mig 354): o grupo da retirada, gravado na loja em uso.
    const gravadosCheguei: any[] = [];
    const chegada = {
      ajustes: async (_t: string, loja: string | null) => ({ ativo: false, perguntarOnde: true, todasTelas: true, deNovoMin: 5, temCardapio: true, loja }),
      salvarAjustes: async (_u: any, loja: string | null, parcial: any) => void gravadosCheguei.push({ loja, parcial }),
    } as any;
    // "Pedido repetido" (mig 360): o grupo do pedido igual, gravado na loja em uso.
    const gravadosRepetido: any[] = [];
    const repetido = {
      ajustes: async (_t: string, loja: string | null) => ({ ativo: true, minutos: 30, temCardapio: true, janelas: [10, 15, 20, 30, 45, 60], loja }),
      salvarAjustes: async (_u: any, loja: string | null, parcial: any) => void gravadosRepetido.push({ loja, parcial }),
    } as any;
    // "Pedido alterado" (mig 362): o som do KDS, gravado no ajuste do KDS da loja em uso.
    const gravadosSom: any[] = [];
    const producao = {
      somDoAlterado: async () => '1min',
      salvarSomDoAlterado: async (_t: string, loja: string | null, som: string) => void gravadosSom.push({ loja, som }),
    } as any;
    // A ponte do chat (mig 366, parte A2): o grupo "iFood e 99 · chat pela ponte".
    const gravadosPonte: any[] = [];
    const ponte = {
      ajustes: async () => ({ ligada: false }),
      // a conferência de verdade do texto; o papel dos PCs, como o serviço recusa sem a principal
      conferir: async (_u: any, _loja: string | null, dto: any) => {
        lerAjusteDaPonte(dto);
        if (dto?.onde === 'escolher' && !dto.principalId) throw new BadRequestException('Escolha o PC principal da ponte.');
      },
      salvar: async (_u: any, loja: string | null, dto: any) => void gravadosPonte.push({ loja, dto }),
      situacao: async () => null,
    } as any;
    // O último é o chat do caso (ponte do chat, Etapa 2): os ajustes não passam por ele.
    const rota = new AtendimentoController({} as any, {} as any, pedido99, chatIfood, svc, chegada, repetido, producao, ponte, {} as any);
    // o texto do aviso da ponte com WhatsApp: nada é gravado (nem a fila, nem a 99, nem a ponte)
    await expect(
      rota.salvarAjustes(user, null, { fila: { avisarGerenteMin: 10 }, ajuste99: { decidirCancelamento: false }, ponte: { avisos: { saiu: { texto: 'Chama no whats' } } } }),
    ).rejects.toThrow('proíbem telefone, WhatsApp, Instagram ou link');
    expect([gravados99, gravadosPonte]).toEqual([[], []]);
    // o papel dos PCs recusado (precisa ler as pontes): também nada é gravado — a 99 viria antes da ponte
    await expect(rota.salvarAjustes(user, null, { ajuste99: { decidirCancelamento: false }, ponte: { onde: 'escolher' } })).rejects.toThrow(
      'Escolha o PC principal da ponte.',
    );
    expect([gravados99, gravadosPonte]).toEqual([[], []]);
    // o grupo do iFood torto: nada é gravado (nem a fila, nem a 99)
    await expect(rota.salvarAjustes(user, null, { fila: { avisarGerenteMin: 10 }, ifood: { avisarDeNovoMin: 5 }, ajuste99: { decidirCancelamento: false } })).rejects.toThrow('Avisar de novo');
    expect([gravados99, gravadosIfood]).toEqual([[], []]);
    expect((await svc.ajustes(D)).avisarGerenteMin).toBe(3);
    await expect(rota.salvarAjustes(user, null, { fila: { avisarGerenteMin: 4 }, ajuste99: { decidirCancelamento: false } })).rejects.toThrow('Avisar o gerente');
    expect(gravados99).toEqual([]);
    // o grupo do "Cheguei" torto: nada é gravado de nenhum grupo
    await expect(rota.salvarAjustes(user, null, { fila: { avisarGerenteMin: 10 }, cheguei: { deNovoMin: 7 } })).rejects.toThrow('Avisar de novo: escolha 3, 5 ou 10');
    await expect(rota.salvarAjustes(user, null, { ajuste99: { decidirCancelamento: false }, cheguei: { ativo: 'sim' } })).rejects.toThrow();
    expect([gravados99, gravadosCheguei, (await svc.ajustes(D)).avisarGerenteMin]).toEqual([[], [], 3]);
    const r: any = await rota.salvarAjustes(user, null, { fila: { avisarGerenteMin: 10 } });
    expect(gravados99).toEqual([]); // só a fila veio: a 99 nem é chamada (funciona sem a 99 conectada)
    expect(r).toMatchObject({ conectado99: true, fila: { avisarGerenteMin: 10, dizerPosicao: true }, minutosDoAviso: [0, 2, 3, 5, 10], conectadoIfood: true, minutosDeNovo: [1, 2, 3], cheguei: { ativo: false, temCardapio: true }, minutosDeNovoCheguei: [3, 5, 10] });
    await rota.salvarAjustes(user, null, { ifood: { chat: false } });
    expect(gravadosIfood).toEqual([{ chat: false }]);
    await rota.salvarAjustes(user, null, { ajuste99: { decidirCancelamento: false } });
    expect(gravados99).toHaveLength(1);
    const comLoja: any = await rota.salvarAjustes(user, 'loja-x', { cheguei: { ativo: true, deNovoMin: 10 } });
    expect(gravadosCheguei).toEqual([{ loja: 'loja-x', parcial: { ativo: true, deNovoMin: 10 } }]);
    expect(comLoja.cheguei.loja).toBe('loja-x'); // a resposta relê a mesma loja
    // o grupo do "Pedido repetido" torto (janela fora da lista, liga/desliga em texto): nada é gravado de nenhum grupo
    await expect(rota.salvarAjustes(user, null, { cheguei: { ativo: false }, repetido: { minutos: 25 } })).rejects.toThrow('Pedido igual: escolha 10, 15, 20, 30, 45 ou 60');
    await expect(rota.salvarAjustes(user, null, { cheguei: { ativo: false }, repetido: { ativo: 'não' } })).rejects.toThrow();
    expect([gravadosCheguei.length, gravadosRepetido]).toEqual([1, []]);
    const comRepetido: any = await rota.salvarAjustes(user, 'loja-x', { repetido: { ativo: false, minutos: 45 } });
    expect(gravadosRepetido).toEqual([{ loja: 'loja-x', parcial: { ativo: false, minutos: 45 } }]);
    expect(comRepetido.repetido).toMatchObject({ temCardapio: true, janelas: [10, 15, 20, 30, 45, 60], loja: 'loja-x' });
    // o grupo do "Pedido alterado" torto (som fora da lista): nada é gravado de nenhum grupo
    await expect(rota.salvarAjustes(user, null, { cheguei: { ativo: false }, alterado: { som: '5min' } })).rejects.toThrow('Som do pedido alterado');
    expect([gravadosCheguei.length, gravadosSom]).toEqual([1, []]);
    const comSom: any = await rota.salvarAjustes(user, 'loja-x', { alterado: { som: 'uma' } });
    expect(gravadosSom).toEqual([{ loja: 'loja-x', som: 'uma' }]);
    expect(comSom.alterado).toEqual({ som: '1min', sons: ['uma', '1min', '2min'], roboMuda: true, roboCobraPix: false, clienteCancela: true, roboMudaForma: true, roboTrocaNotaCpf: true, roboDevolvePix: false });
    // "O robô faz mudanças simples" (mig 363), no mesmo grupo: nasce ligado; só verdadeiro/falso; o som não muda junto.
    auditados.length = 0;
    await expect(rota.salvarAjustes(user, null, { alterado: { roboMuda: 'sim' } })).rejects.toThrow('O robô faz mudanças simples');
    expect(gravadosSom).toHaveLength(1);
    const desligado: any = await rota.salvarAjustes(user, null, { alterado: { roboMuda: false } });
    expect(desligado.alterado.roboMuda).toBe(false);
    expect(gravadosSom).toHaveLength(1);
    expect((await q(`select muda_pedido from robo_config where tenant_id = $1`, [D]))[0].muda_pedido).toBe(false);
    // Grava SÓ a coluna dela (V82): a fila que esta empresa salvou antes continua.
    expect((await svc.ajustes(D)).avisarGerenteMin).toBe(10);
    await rota.salvarAjustes(user, null, { alterado: { roboMuda: false } }); // de novo: nada muda, nada na auditoria
    expect(auditados.map((a) => a.acao)).toEqual(['robo_muda_pedido_desligado']);
    expect((await rota.salvarAjustes(user, null, { alterado: { roboMuda: true } })).alterado.roboMuda).toBe(true);
    // "O robô cobra no Pix o item posto em pedido já pago" (mig 373): nasce DESLIGADO; só verdadeiro/falso; grava só a dela.
    auditados.length = 0;
    await expect(rota.salvarAjustes(user, null, { alterado: { roboCobraPix: 'sim' } })).rejects.toThrow('O robô cobra no Pix');
    const comPix: any = await rota.salvarAjustes(user, null, { alterado: { roboCobraPix: true } });
    expect(comPix.alterado).toMatchObject({ roboCobraPix: true, roboMuda: true });
    expect((await q(`select muda_pedido, cobra_adicional_pix from robo_config where tenant_id = $1`, [D]))[0]).toEqual({ muda_pedido: true, cobra_adicional_pix: true });
    expect(auditados.map((a) => a.acao)).toEqual(['robo_cobra_adicional_pix_ligado']);
    expect((await rota.salvarAjustes(user, null, { alterado: { roboCobraPix: false } })).alterado.roboCobraPix).toBe(false);
    // "O cliente cancela pelo atendente" (mig 529, C12): nasce LIGADO (pedido do dono); só verdadeiro/falso; grava só a dela.
    auditados.length = 0;
    await expect(rota.salvarAjustes(user, null, { alterado: { clienteCancela: 'não' } })).rejects.toThrow('O cliente cancela pelo atendente');
    const semCancelar: any = await rota.salvarAjustes(user, null, { alterado: { clienteCancela: false } });
    expect(semCancelar.alterado).toMatchObject({ clienteCancela: false, roboMuda: true, roboCobraPix: false });
    expect((await q(`select cliente_cancela, muda_pedido from robo_config where tenant_id = $1`, [D]))[0]).toEqual({ cliente_cancela: false, muda_pedido: true });
    expect(auditados.map((a) => a.acao)).toEqual(['robo_cliente_cancela_desligado']);
    expect((await rota.salvarAjustes(user, null, { alterado: { clienteCancela: true } })).alterado.clienteCancela).toBe(true);
    // C14/E4 (mig 539): "O cliente muda a forma de pagamento pelo atendente" e "O atendente troca a nota para pôr o CPF" —
    // nascem LIGADOS; só verdadeiro/falso; cada um grava só a sua coluna (V82) e vai à auditoria.
    auditados.length = 0;
    await expect(rota.salvarAjustes(user, null, { alterado: { roboMudaForma: 'não' } })).rejects.toThrow('O cliente muda a forma de pagamento pelo atendente');
    const semForma: any = await rota.salvarAjustes(user, null, { alterado: { roboMudaForma: false } });
    expect(semForma.alterado).toMatchObject({ roboMudaForma: false, roboTrocaNotaCpf: true, clienteCancela: true, roboMuda: true });
    expect((await q(`select muda_forma, troca_nota_cpf, cliente_cancela from robo_config where tenant_id = $1`, [D]))[0]).toEqual({
      muda_forma: false,
      troca_nota_cpf: true,
      cliente_cancela: true,
    });
    expect(auditados.map((a) => a.acao)).toEqual(['robo_muda_forma_desligado']);
    await rota.salvarAjustes(user, null, { alterado: { roboMudaForma: false } }); // de novo: nada muda, nada na auditoria
    expect(auditados).toHaveLength(1);
    await rota.salvarAjustes(user, null, { alterado: { roboTrocaNotaCpf: false, roboMudaForma: true } });
    expect(auditados.map((a) => a.acao)).toEqual(['robo_muda_forma_desligado', 'robo_muda_forma_ligado', 'robo_troca_nota_cpf_desligado']);
    expect((await q(`select muda_forma, troca_nota_cpf from robo_config where tenant_id = $1`, [D]))[0]).toEqual({ muda_forma: true, troca_nota_cpf: false });
    await expect(rota.salvarAjustes(user, null, { alterado: {} })).rejects.toThrow('nada para salvar');
  });

  // O LIMITE DE CANCELAMENTOS POR DIA (mig 651, SQ-12 — `cardapio/limite-de-cancelamentos.ts`): no grupo "Pedido alterado".
  it('"Cancelamentos por dia": nasce sem limite; só 3, 5, 10 ou sem limite; grava só a dele, com a auditoria; com a parte desligada, não aparece nem grava', async () => {
    const L = await empresa('teste limite de cancelamentos');
    const user = { tenantId: L, colaboradorId: null, categoria: 'gerente' } as any;
    const nada = { ajustes: async () => ({}) } as any;
    const nenhum = { ajustes: async () => null } as any;
    const rota = new AtendimentoController({} as any, {} as any, nada, nada, svc, nenhum, nenhum, { somDoAlterado: async () => '1min' } as any, nenhum, {} as any);
    const antes = process.env.MISTER_AUTORIZACOES;
    try {
      delete process.env.MISTER_AUTORIZACOES;
      await expect(rota.salvarAjustes(user, null, { alterado: { cancelaPorDia: 3 } })).rejects.toThrow('nada para salvar');
      const semAParte: any = await rota.salvarAjustes(user, null, { alterado: { roboMuda: false } });
      expect(Object.keys(semAParte.alterado)).not.toContain('cancelaPorDia');

      process.env.MISTER_AUTORIZACOES = '1';
      for (const ruim of [0, 4, '3', true, 3.5])
        await expect(rota.salvarAjustes(user, null, { alterado: { roboMuda: true, cancelaPorDia: ruim } })).rejects.toThrow('Limite de cancelamentos por dia');
      const [cru] = await q(`select muda_pedido, cancela_por_dia from robo_config where tenant_id = $1`, [L]);
      expect(cru).toEqual({ muda_pedido: false, cancela_por_dia: null });
      auditados.length = 0;
      const cinco: any = await rota.salvarAjustes(user, null, { alterado: { cancelaPorDia: 5 } });
      expect(cinco.alterado).toMatchObject({ cancelaPorDia: 5, cancelaPorDiaOpcoes: [3, 5, 10], roboMuda: false });
      await rota.salvarAjustes(user, null, { alterado: { cancelaPorDia: 5 } }); // de novo: nada muda, nada na auditoria
      expect(auditados.map((a) => [a.acao, a.detalhe])).toEqual([['robo_cancela_por_dia', { de: null, para: 5 }]]);
      const sem: any = await rota.salvarAjustes(user, null, { alterado: { cancelaPorDia: null } });
      expect(sem.alterado.cancelaPorDia).toBeNull();
    } finally {
      if (antes === undefined) delete process.env.MISTER_AUTORIZACOES;
      else process.env.MISTER_AUTORIZACOES = antes;
    }
  });

  // O PAPO FORA DO ASSUNTO (mig 575 — o dono, 12/12/2026; `atendente/fora-do-assunto.ts`): no grupo "Assuntos que não são pedido".
  it('"Papo fora do assunto": nasce na 3ª; só um número da lista, conferido ANTES de gravar qualquer grupo (V86/V158); grava só a dele (V82); auditoria; o atendente lê o salvo', async () => {
    const P = await empresa('teste papo fora do assunto');
    const user = { tenantId: P, colaboradorId: null, categoria: 'gerente' } as any;
    const memoria = new AtendenteMemoriaService(db);
    const nada = { ajustes: async () => ({}) } as any;
    const rota = new AtendimentoController(
      {} as any,
      {} as any,
      nada,
      nada,
      svc,
      { ajustes: async () => null } as any,
      { ajustes: async () => null } as any,
      { somDoAlterado: async () => '1min' } as any,
      { ajustes: async () => null } as any,
      {} as any,
    );
    // Sem linha: o padrão (a 3ª), na tela e no atendente.
    expect(await svc.foraDoAssunto(P)).toBe(3);
    expect(await memoria.limiteDoPapo(P)).toBe(3);
    // Fora da lista, texto ou sem valor: 400 com o motivo — e a fila que veio junto não é gravada.
    for (const ruim of [7, 2, '5', null, 3.5]) {
      await expect(rota.salvarAjustes(user, null, { fila: { avisarGerenteMin: 5 }, foraDoAssunto: { limite: ruim } })).rejects.toThrow('Papo fora do assunto');
    }
    await expect(rota.salvarAjustes(user, null, { foraDoAssunto: {} })).rejects.toThrow('Papo fora do assunto');
    expect((await svc.ajustes(P)).avisarGerenteMin).toBe(3);
    expect(await q(`select 1 from robo_config where tenant_id = $1`, [P])).toEqual([]);
    // Grava só a dele; volta na resposta da rota; vai à auditoria com o antes e o depois.
    auditados.length = 0;
    const r: any = await rota.salvarAjustes(user, null, { foraDoAssunto: { limite: 5 } });
    expect(r.foraDoAssunto).toEqual({ limite: 5, opcoes: [0, 3, 4, 5, 6, 8, 10], padrao: 3 });
    expect((await q(`select fora_do_assunto, muda_pedido, cliente_cancela from robo_config where tenant_id = $1`, [P]))[0]).toEqual({
      fora_do_assunto: 5,
      muda_pedido: true,
      cliente_cancela: true,
    });
    expect(auditados).toEqual([expect.objectContaining({ acao: 'robo_fora_do_assunto', entidadeTipo: 'robo_config', detalhe: { de: 3, para: 5 } })]);
    expect(await memoria.limiteDoPapo(P)).toBe(5);
    await rota.salvarAjustes(user, null, { foraDoAssunto: { limite: 5 } }); // de novo: nada muda, nada na auditoria
    expect(auditados).toHaveLength(1);
    // O que não veio fica (V16): salvar outro grupo não mexe nele.
    await rota.salvarAjustes(user, null, { alterado: { roboMuda: false } });
    expect(await svc.foraDoAssunto(P)).toBe(5);
    // 0 desliga (o atendente responde sempre).
    await rota.salvarAjustes(user, null, { foraDoAssunto: { limite: 0 } });
    expect(await memoria.limiteDoPapo(P)).toBe(0);
    expect(auditados.filter((a) => a.acao === 'robo_fora_do_assunto').map((a) => a.detalhe)).toEqual([{ de: 3, para: 5 }, { de: 5, para: 0 }]);
  });

  // FOTOS DO CLIENTE (mig 442 — protótipo `regem-atendente-alergenos-agendado.html`, parte 3, decisões F1, F5 e F7).
  describe('fotos do cliente (mig 442)', () => {
    const user = (t: string) => ({ tenantId: t, colaboradorId: null, categoria: 'gerente' }) as any;

    it('"Ler as fotos que o cliente manda": nasce desligado; só verdadeiro ou falso; grava só a dela (V82); auditoria', async () => {
      const F = await empresa('teste fotos ajuste');
      const antes = process.env.ROBO_FOTOS_IA;
      try {
        delete process.env.ROBO_FOTOS_IA;
        expect(await svc.fotosDoCliente(F)).toEqual({ ler: false, printAjuda: false, liberadaNaDistribuicao: false, limitePorDia: 5 });
        await svc.salvar(user(F), { avisarGerenteMin: 10 });
        await expect(svc.salvarFotosDoCliente(user(F), 'sim')).rejects.toThrow('Ler as fotos que o cliente manda');
        auditados.length = 0;
        process.env.ROBO_FOTOS_IA = '1';
        expect(await svc.salvarFotosDoCliente(user(F), true)).toEqual({ ler: true, printAjuda: false, liberadaNaDistribuicao: true, limitePorDia: 5 });
        expect((await svc.ajustes(F)).avisarGerenteMin).toBe(10); // a fila salva antes continua
        await svc.salvarFotosDoCliente(user(F), true); // de novo: nada muda, nada na auditoria
        expect(auditados.map((a) => a.acao)).toEqual(['robo_fotos_ler_ligado']);
        // a rota: confere ANTES de gravar qualquer grupo (V86) e devolve o grupo
        const nada = { ajustes: async () => ({}) } as any;
        const rota = new AtendimentoController(
          {} as any,
          {} as any,
          nada,
          nada,
          svc,
          { ajustes: async () => null } as any,
          { ajustes: async () => null } as any,
          { somDoAlterado: async () => '1min' } as any,
          { ajustes: async () => null } as any,
          {} as any,
        );
        await expect(rota.salvarAjustes(user(F), null, { fila: { avisarGerenteMin: 2 }, fotos: { ler: 'não' } })).rejects.toThrow('Ler as fotos');
        expect((await svc.ajustes(F)).avisarGerenteMin).toBe(10);
        const r: any = await rota.salvarAjustes(user(F), null, { fotos: { ler: false } });
        expect(r.fotos).toEqual({ ler: false, printAjuda: false, liberadaNaDistribuicao: true, limitePorDia: 5 });
        // D3: "Mandar print de ajuda" — próprio (F4), só booleano, grava só a dele; a leitura fica como estava.
        await expect(rota.salvarAjustes(user(F), null, { fotos: { printAjuda: 'sim' } })).rejects.toThrow('Mandar print de ajuda');
        auditados.length = 0;
        const p: any = await rota.salvarAjustes(user(F), null, { fotos: { printAjuda: true } });
        expect(p.fotos).toEqual({ ler: false, printAjuda: true, liberadaNaDistribuicao: true, limitePorDia: 5 });
        expect(auditados.map((a) => a.acao)).toEqual(['robo_print_ajuda_ligado']);
      } finally {
        if (antes === undefined) delete process.env.ROBO_FOTOS_IA;
        else process.env.ROBO_FOTOS_IA = antes;
      }
    });

    it('até 5 fotos lidas por cliente por dia, mesmo chegando juntas (a vaga é reservada na própria gravação — V98)', async () => {
      const F = await empresa('teste fotos limite');
      // Força o cruzamento: segura as reservas até as 8 chegarem e solta todas juntas (V98 — paralelo passa por sorte).
      const original = pool.query;
      let chegaram = 0;
      let soltar!: () => void;
      const solta = new Promise<void>((r) => (soltar = r));
      const prazo = setTimeout(() => soltar(), 2000);
      (pool as any).query = async function (this: any, ...args: any[]) {
        const t = typeof args[0] === 'string' ? args[0] : String(args[0]?.text ?? '');
        if (/insert into robo_foto_lida/.test(t)) {
          if (++chegaram >= 8) soltar();
          await solta;
        }
        return (original as any).apply(pool, args);
      };
      let r: (number | null)[] = [];
      try {
        r = await Promise.all(Array.from({ length: 8 }, () => reservarLeituraDaFoto(db, F, '(21) 99999-0001', '2026-11-17')));
      } finally {
        clearTimeout(prazo);
        (pool as any).query = original;
      }
      expect(chegaram).toBe(8);
      expect(r.filter((x) => x != null).sort()).toEqual([1, 2, 3, 4, 5]);
      expect(r.filter((x) => x == null)).toHaveLength(3);
      // o mesmo cliente por outra forma do número conta junto; outro dia e outro cliente têm a sua vaga
      expect(await reservarLeituraDaFoto(db, F, '5521999990001', '2026-11-17')).toBeNull();
      expect(await reservarLeituraDaFoto(db, F, '5521999990001', '2026-11-18')).toBe(1);
      expect(await reservarLeituraDaFoto(db, F, '5521999990002', '2026-11-17')).toBe(1);
      // as linhas de mais de 3 dias desta empresa saem na reserva
      expect(await reservarLeituraDaFoto(db, F, '5521999990003', '2026-11-22')).toBe(1);
      expect((await q(`select dia::text as dia from robo_foto_lida where tenant_id = $1 order by dia`, [F])).map((l) => l.dia)).toEqual(['2026-11-22']);
    });

    it('"O que a foto mostra": a última foto lida vai ao caso que o robô abre; comprovante e foto velha não', async () => {
      const F = await empresa('teste fotos caso');
      const atendimento = new AtendimentoService(db, eventos, {} as any, undefined, svc);
      const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
      const dados = (tel: string) => ({ tipo: 'erro', telefone: tel, mensagem: 'Motivo: faltou a batata\nQuer: não disse\nJá fiz: chamei a equipe' }) as any;
      const ler = async (tel: string, tipo: string, descricao: string) => {
        expect(await reservarLeituraDaFoto(db, F, tel, hoje)).not.toBeNull();
        await guardarDescricaoDaFoto(db, F, tel, { tipo: tipo as any, descricao }, hoje);
      };
      const detalhe = async (id: string) => (await q(`select detalhe from atendimento_chamado where id = $1`, [id]))[0].detalhe;
      await ler('21988880001', 'pedido_recebido', 'Caixa aberta com um hambúrguer e uma lata. Não aparece batata.');
      const caso1 = await atendimento.abrirPeloRobo(F, null, dados('5521988880001'));
      const d1 = await detalhe(caso1.id);
      expect(d1.foto).toMatchObject({ tipo: 'pedido_recebido', descricao: 'Caixa aberta com um hambúrguer e uma lata. Não aparece batata.' });
      expect(new Date(d1.foto.em).getTime()).toBeGreaterThan(Date.now() - 120_000);
      // soma ao caso aberto: a foto nova mesclada no banco, o resto do detalhe fica (V82)
      await q(`update atendimento_chamado set detalhe = detalhe || '{"escalado":{"minutos":3}}'::jsonb where id = $1`, [caso1.id]);
      await ler('21988880001', 'tela_do_cardapio', 'Carrinho com aviso: Pedido mínimo R$ 20,00.');
      const somado = await atendimento.abrirPeloRobo(F, null, dados('21988880001'));
      expect(somado.id).toBe(caso1.id);
      const d2 = await detalhe(caso1.id);
      expect(d2.foto.descricao).toBe('Carrinho com aviso: Pedido mínimo R$ 20,00.');
      expect(d2.escalado).toEqual({ minutos: 3 });
      // comprovante não vai; foto de mais de 60 min não vai; quem nunca mandou foto, nada
      await ler('21988880002', 'comprovante', 'comprovante de pagamento');
      await ler('21988880003', 'pedido_recebido', 'Pizza amassada.');
      await q(`update robo_foto_lida set ultima_em = now() - interval '61 minutes' where tenant_id = $1 and telefone_chave like '%88880003'`, [F]);
      for (const tel of ['21988880002', '21988880003', '21988880004']) {
        const c = await atendimento.abrirPeloRobo(F, null, dados(tel));
        expect((await detalhe(c.id))?.foto).toBeUndefined();
      }
      // o que o robô manda nunca vira a foto do caso: quem põe é o Regem
      const c5 = await atendimento.abrirPeloRobo(F, null, { ...dados('21988880005'), foto: { tipo: 'outro', descricao: 'inventada', em: new Date().toISOString() } });
      expect((await detalhe(c5.id))?.foto).toBeUndefined();
      // o caso que não é do WhatsApp não procura foto
      await ler('21988880006', 'pedido_recebido', 'Lanche frio.');
      expect(await ultimaFotoParaOCaso(db, F, '21988880006')).not.toBeNull();
      const direct = await atendimento.abrirPeloRobo(F, null, { ...dados('21988880006'), canal: 'instagram' });
      expect((await detalhe(direct.id))?.foto).toBeUndefined();
    });
  });

  // O DESEMPENHO DO ATENDENTE (D1, `regem-desempenho-atendente.html`): o que passou à equipe são os casos que o ATENDENTE
  // abriu (com o resumo do robô — a D2 grava a marca própria), por loja (V4: a loja em uso + os sem loja; todas = a empresa).
  it('desempenho do atendente: o que passou à equipe por tipo, nível, tempo até pegar, gerente avisado e por dia — por loja', async () => {
    const E = await empresa('teste desempenho equipe');
    const [{ id: U1 }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja 1') returning id`, [E]);
    const [{ id: U2 }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja 2') returning id`, [E]);
    try {
      const atendimento = new AtendimentoService(db, eventos, {} as any, undefined, svc);
      const resumo = { motivo: 'quer falar com alguém', quer: null, jaFez: null, humor: null };
      const pelo = (u: string | null, tel: string, tipo = 'humano') =>
        atendimento.abrirPeloRobo(E, u, { tipo, telefone: tel, mensagem: 'quero falar com alguém', resumo } as any) as Promise<any>;
      const a = await pelo(U1, '21911110001');
      const b = await pelo(U1, '21911110002', 'mudanca');
      const c = await pelo(null, '21911110003'); // sem loja: conta na loja em uso (V4)
      const d = await pelo(U2, '21911110004'); // de outra loja
      // o caso aberto pela EQUIPE (sem o resumo do robô) não é do atendente
      await q(`insert into atendimento_chamado (tenant_id, unidade_id, tipo, telefone) values ($1, $2, 'humano', '21911110005')`, [E, U1]);
      await q(
        `update atendimento_chamado set nivel = 2, pego_em = criado_em + interval '60 seconds', detalhe = detalhe || '{"escalado": {"nivel": 2}}'::jsonb where id = $1`,
        [a.id],
      );
      await q(`update atendimento_chamado set nivel = 3, pego_em = criado_em + interval '180 seconds' where id = $1`, [b.id]);
      await q(`update atendimento_chamado set nivel = null where id = $1`, [c.id]);
      await q(`update atendimento_chamado set nivel = 1 where id = $1`, [d.id]);
      const j = { de: new Date(Date.now() - 3600_000).toISOString(), ate: new Date(Date.now() + 60_000).toISOString() };
      const r = await equipeDoAtendente(db, E, U1, j);
      expect(r).toMatchObject({ total: 3, pegouEmSegMediana: 120, gerenteAvisado: 1 });
      expect(r.porTipo).toEqual([{ tipo: 'humano', casos: 2 }, { tipo: 'mudanca', casos: 1 }]);
      expect(r.porNivel).toEqual([
        { nivel: 1, casos: 0 },
        { nivel: 2, casos: 1 },
        { nivel: 3, casos: 1 },
        { nivel: 4, casos: 0 },
        { nivel: 5, casos: 0 },
        { nivel: null, casos: 1 },
      ]);
      expect(r.porDia).toHaveLength(1);
      expect(r.porDia[0].casos).toBe(3);
      expect((await equipeDoAtendente(db, E, U2, j)).total).toBe(2);
      expect((await equipeDoAtendente(db, E, null, j)).total).toBe(4);
      // fora do período: nada, e o tempo até pegar fica "sem medida"
      const antes = { de: new Date(Date.now() - 7200_000).toISOString(), ate: new Date(Date.now() - 3600_000).toISOString() };
      expect(await equipeDoAtendente(db, E, U1, antes)).toMatchObject({ total: 0, pegouEmSegMediana: null, porTipo: [], porDia: [] });
      // a lista da gaveta: o MESMO conjunto do número, a mais nova primeiro, com quem pegou e o nível
      const lista: any = await listaDoAtendente(db, E, U1, j, 'equipe');
      expect(lista.total).toBe(3);
      expect(lista.itens.map((i: any) => i.id).sort()).toEqual([a.id, b.id, c.id].sort());
      expect(lista.itens.find((i: any) => i.id === a.id)).toMatchObject({ tipo: 'caso', tipoDoCaso: 'humano', nivel: 2, pegoEm: expect.any(String) });
      // mais de 50: a gaveta mostra as 50 mais novas e o total conta TODOS (V39 — a contagem não sai da lista cortada)
      await q(
        `insert into atendimento_chamado (tenant_id, unidade_id, tipo, telefone, detalhe, criado_em)
         select $1, $2, 'humano', '2192222' || lpad(g::text, 4, '0'), '{"robo": {"motivo": "teste"}}'::jsonb, now() - make_interval(secs => g)
           from generate_series(1, 52) g`,
        [E, U2],
      );
      const muitos: any = await listaDoAtendente(db, E, U2, j, 'equipe');
      expect(muitos.total).toBe(54);
      expect(muitos.itens).toHaveLength(50);
      expect(muitos.itens[0].criadoEm >= muitos.itens[49].criadoEm).toBe(true);
    } finally {
      await q(`delete from atendimento_chamado where tenant_id = $1`, [E]);
      await q(`delete from unidade where tenant_id = $1`, [E]);
    }
  });

  it('desempenho do atendente: as fotos que a IA leu no período — da empresa, pelo dia da operação', async () => {
    const F = await empresa('teste desempenho fotos');
    const G = await empresa('teste desempenho fotos (outra)');
    const hoje = hojeISO();
    await q(
      `insert into robo_foto_lida (tenant_id, telefone_chave, dia, lidas) values ($1, '21988880001', $3, 2), ($1, '21988880002', $3, 1),
         ($1, '21988880001', $4, 4), ($2, '21988880001', $3, 5)`,
      [F, G, hoje, somarDias(hoje, -5)],
    );
    const j = { de: new Date(Date.now() - 3600_000).toISOString(), ate: new Date(Date.now() + 60_000).toISOString() };
    expect(await fotosLidas(db, F, j)).toBe(3);
    expect(await fotosLidas(db, F, { de: new Date(Date.now() - 6 * 86400_000).toISOString(), ate: j.ate })).toBe(7);
  });

  it('"Dizer ao cliente a posição na fila" desligado: o robô não recebe a posição (o "já tem alguém" segue)', async () => {
    const E = await empresa('teste posição na fila');
    const atendimento = new AtendimentoService(db, eventos, {} as any, undefined, svc);
    const dados = (tel: string) => ({ tipo: 'humano', telefone: tel, mensagem: 'quero falar com alguém' }) as any;
    const ligado = await atendimento.abrirPeloRobo(E, null, dados('21900000001'));
    expect(ligado.posicao).toBe(1);
    await svc.salvar({ tenantId: E, colaboradorId: null, categoria: 'gerente' } as any, { dizerPosicao: false });
    const desligado = await atendimento.abrirPeloRobo(E, null, dados('21900000002'));
    expect(desligado).toMatchObject({ ok: true, posicao: null, comAlguem: false });
    await q(`update atendimento_chamado set responsavel_id = $2 where id = $1`, [desligado.id, gerente]);
    const somado = await atendimento.abrirPeloRobo(E, null, dados('21900000002'));
    expect(somado).toMatchObject({ jaAberto: true, comAlguem: true, posicao: null });
    // no servidor da loja não há robô nem a tabela: a resposta segue como sempre
    process.env.EDGE_MODE = 'true';
    try {
      expect(await svc.dizPosicao(E)).toBe(true);
    } finally {
      delete process.env.EDGE_MODE;
    }
  });

  describe('tempo médio para resolver um caso (mig 469)', () => {
    it('salva só a coluna dele, quando muda; os outros ajustes não regravam; vazio apaga; fica na auditoria', async () => {
      const T = await empresa('teste tempo médio da fila');
      const user = { tenantId: T, colaboradorId: null, categoria: 'gerente' } as any;
      expect((await svc.ajustes(T)).tempoMedioMin).toBeNull();
      expect(await svc.salvar(user, { tempoMedioMin: 15 })).toEqual({ avisarGerenteMin: 3, dizerPosicao: true, tempoMedioMin: 15 });
      // salvar outro ajuste do grupo não mexe no tempo (o `insert ... on conflict` não leva a coluna)
      expect(await svc.salvar(user, { avisarGerenteMin: 5 })).toEqual({ avisarGerenteMin: 5, dizerPosicao: true, tempoMedioMin: 15 });
      // o mesmo valor de novo não grava nem audita
      await svc.salvar(user, { tempoMedioMin: 15 });
      expect(await svc.salvar(user, { tempoMedioMin: null })).toMatchObject({ tempoMedioMin: null });
      expect(auditados.filter((a) => a.acao === 'tempo_medio_da_fila_alterado').map((a) => a.detalhe)).toEqual([
        { de: null, para: 15 },
        { de: 15, para: null },
      ]);
      // o banco também recusa fora da faixa (o `check` da 469), mesmo sem passar pela conferência
      await expect(q(`update robo_config set tempo_medio_min = 0 where tenant_id = $1`, [T])).rejects.toThrow(/robo_config_tempo_medio_min_faixa/);
      await expect(svc.salvar(user, { tempoMedioMin: 300 })).rejects.toThrow('Tempo médio para resolver um caso');
    });

    it('o robô recebe o tempoEstimado com a posição (2º da fila × 15 min = "cerca de 30 minutos"); sem tempo ou sem posição, nada', async () => {
      const T = await empresa('teste tempo estimado no robô');
      const user = { tenantId: T, colaboradorId: null, categoria: 'gerente' } as any;
      const atendimento = new AtendimentoService(db, eventos, {} as any, undefined, svc);
      const dados = (tel: string) => ({ tipo: 'humano', telefone: tel, mensagem: 'quero falar com alguém' }) as any;
      // sem o tempo definido: como sempre foi, sem a chave
      const semTempo = await atendimento.abrirPeloRobo(T, null, dados('21911110001'));
      expect(semTempo.posicao).toBe(1);
      expect(semTempo).not.toHaveProperty('tempoEstimado');
      await svc.salvar(user, { tempoMedioMin: 15 });
      const segundo = await atendimento.abrirPeloRobo(T, null, dados('21911110002'));
      expect(segundo).toMatchObject({ ok: true, posicao: 2, tempoEstimado: 'cerca de 30 minutos' });
      // já tem alguém com o caso: posição nula, nada de tempo
      await q(`update atendimento_chamado set responsavel_id = $2 where id = $1`, [segundo.id, gerente]);
      const comAlguem = await atendimento.abrirPeloRobo(T, null, dados('21911110002'));
      expect(comAlguem).toMatchObject({ comAlguem: true, posicao: null });
      expect(comAlguem).not.toHaveProperty('tempoEstimado');
      // "Dizer a posição" desligado: nem posição nem tempo
      await svc.salvar(user, { dizerPosicao: false });
      const desligado = await atendimento.abrirPeloRobo(T, null, dados('21911110003'));
      expect(desligado).toMatchObject({ posicao: null });
      expect(desligado).not.toHaveProperty('tempoEstimado');
    });

    it('o tempo medido: casos resolvidos dos últimos 30 dias, mediana e 80%; sem casos, nulos', async () => {
      const T = await empresa('teste tempo medido da fila');
      expect(await svc.tempoMedido(T)).toEqual({ dias: 30, casos: 0, medianaMin: null, p80Min: null });
      const resolvido = (criadoHaMin: number, levouMin: number) =>
        q(
          `insert into atendimento_chamado (tenant_id, tipo, canal, prioridade, status, criado_em, resolvido_em)
           values ($1, 'humano', 'whatsapp', 'normal', 'resolvido', now() - make_interval(mins => $2),
                   now() - make_interval(mins => $2) + make_interval(mins => $3))`,
          [T, criadoHaMin, levouMin],
        );
      for (const levou of [10, 20, 30, 40, 100]) await resolvido(600, levou);
      await resolvido(60 * 24 * 31, 5); // de mais de 30 dias: fora
      await caso(T, 120); // aberto, sem resolver: fora
      expect(await svc.tempoMedido(T)).toEqual({ dias: 30, casos: 5, medianaMin: 30, p80Min: 52 });
    });
  });
});
