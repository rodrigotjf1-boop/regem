// O AVISO DA MANUTENÇÃO de ponta a ponta (fase M1), contra Postgres: a agenda, a leitura, a volta dos avisos, a escolha de quem recebe e a
// caixa "Para você" são as de verdade; de mentira, só o WhatsApp, que guarda o que sairia. Cada regra por si está em
// `mister-avisos-manutencao.spec.ts`, e o que a agenda diz, em `manutencao-para-avisar-pg.spec.ts`. As tabelas do Mister são só da nuvem:
// sobem num esquema desta spec. Pessoas, lojas e telefones são inventados.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { apagarEsquemaDeTeste, comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { ManutencaoParaAvisarService } from '../manutencao/manutencao-para-avisar.service';
import { abrirAManutencao, type ManutencaoDeTeste, type PessoaDaManutencao } from '../manutencao/manutencao.teste-spec';
import { MisterAvisosConfigService } from './mister-avisos-config.service';
import { TEXTOS_DO_AVISO_DA_MANUTENCAO } from './mister-avisos-manutencao';
import { situacoesDaManutencaoNaVolta } from './mister-avisos-manutencao.leitura';
import { MisterAvisosService } from './mister-avisos.service';
import { MisterFerramentasService } from './mister-ferramentas.service';
import { MisterParaVoceService } from './mister-para-voce.service';
import { MisterPreferenciaService } from './mister-preferencia.service';
import { MisterPropostasService } from './mister-propostas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('mister-avisos-manutencao-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const ESQUEMA = `teste_mister_manutencao_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
const DO_MISTER = [
  '415_ia_por_empresa.sql', '417_mister_numero_e_entrada.sql', '418_mister_perguntas.sql', '419_mister_avisos.sql', '424_mister_avaliacao.sql', '428_mister_proposta.sql',
  '433_mister_proposta_link.sql', '440_mister_conversa_config.sql', '446_mister_aviso_valores.sql', '447_mister_jeito.sql', '452_mister_vigia.sql', '468_mister_desligamento.sql', '472_mister_regra.sql', '476_mister_sessao_pin.sql', '478_mister_padrao.sql',
  '484_mister_aparelho.sql', '507_mister_pin_falado.sql', '592_mister_diario.sql', '595_mister_para_voce.sql',
];
const lerMigration = (arq: string): string => readFileSync(join(__dirname, '../../../../database/migrations', arq), 'utf8');

/** A limpeza da caixa de gordura: feita em 24/10, vence na sexta 22/01, e a hora chega 10 dias antes. */
const GORDURA = { chave: 'gordura', empresa: true, origem: 'referencia', prazoN: 90, prazoUnidade: 'dia', ultimaEm: '2026-10-24' };
const HORA = '🔧 Loja Centro · chegou a hora da manutenção: Caixa de gordura (limpeza).';
const LEMBRETE = '🔔 Lembrete: Loja Centro · manutenção atrasada: Caixa de gordura (limpeza).';
const ONDE = 'Quando for feito, abra em Tarefas › Manutenção › Agenda e toque em "Já foi feito".';

descrever('o aviso da manutenção pelo Mister (Postgres)', () => {
  const admin = new Pool({ connectionString: URL_PG });
  let m: ManutencaoDeTeste;
  let config: MisterAvisosConfigService;
  let avisos: MisterAvisosService;
  /** As mesmas peças, com todas as fontes de aviso: prova que a manutenção está ligada na volta de verdade. */
  let inteiro: MisterAvisosService;
  let paraVoce: MisterParaVoceService;
  const ditas: { para: string; texto: string; modelo: boolean }[] = [];
  /** O telefone e a pessoa dele. */
  const donoDo = new Map<string, string>();
  const empresas: string[] = [];
  const numero: any = {
    semJanela: async () => false,
    ler: async () => ({ ligado: true, provedor: 'oficial' }),
    enviar: async (para: string, r: { texto: string }) => void ditas.push({ para, texto: r.texto, modelo: false }),
    enviarModelo: async (para: string, _modelo: unknown, partes: string[]) => void ditas.push({ para, texto: partes.join(' | '), modelo: true }),
  };
  const entrada: any = { registrarBotao: () => undefined, registrarToque: () => undefined, misterParado: async () => false };
  const modulos: any = { ativo: async () => true };

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // quem avisa é só a nuvem
    await admin.query(`create schema ${ESQUEMA}`);
    // O `PGOPTIONS` entra junto: vale também rodar com PGOPTIONS="-c timezone=UTC", o fuso do banco do CI (V46).
    const opcoes = `${process.env.PGOPTIONS ?? ''} -c search_path=${ESQUEMA},public`.trim();
    m = await abrirAManutencao(`${URL_PG}${URL_PG!.includes('?') ? '&' : '?'}options=${encodeURIComponent(opcoes)}`);
    await repetirNaCorridaDeCatalogo(async () => {
      const c = await m.pool.connect();
      try {
        await c.query('begin');
        for (const [i, arq] of DO_MISTER.entries()) await c.query(i ? lerMigration(arq) : comTravaDaEmpresa(lerMigration(arq)));
        await c.query('commit');
      } catch (e) {
        await c.query('rollback').catch(() => undefined);
        throw e;
      } finally {
        c.release();
      }
    });
    await m.comOsPapeis();

    const paraAvisar = new ManutencaoParaAvisarService(m.db);
    config = new MisterAvisosConfigService(m.db, m.auditoria);
    /** Só a manutenção: as outras fontes têm as specs delas. */
    class SoDaManutencao extends MisterAvisosService {
      override situacoes(soEmpresas?: string[], agora: Date = new Date()): ReturnType<MisterAvisosService['situacoes']> {
        return situacoesDaManutencaoNaVolta(m.db, paraAvisar, soEmpresas, agora);
      }
    }
    // O construtor dos avisos tem 20 peças; a manutenção é a última.
    const pecas = [m.db, config, numero, modulos, ...Array(15).fill(undefined), paraAvisar];
    avisos = new (SoDaManutencao as any)(...pecas);
    inteiro = new (MisterAvisosService as any)(...pecas);
    const ferramentas: MisterFerramentasService = new (MisterFerramentasService as any)(m.db, modulos, ...Array(9).fill({}));
    paraVoce = new (MisterParaVoceService as any)(
      m.db, ferramentas, new MisterPreferenciaService(m.db), avisos, config, {}, new MisterPropostasService(m.db, numero, entrada, undefined, m.auditoria, modulos), entrada, numero, m.auditoria, {},
    );
  });
  afterAll(async () => {
    // As tabelas do Mister apontam para as pessoas, e as pessoas, para a função e o perfil: nesta ordem não sobra linha no banco dividido.
    await admin.query(apagarEsquemaDeTeste(ESQUEMA)).catch(() => undefined);
    await m?.q(`update colaborador set funcao_id = null, perfil_acesso_id = null where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    await m?.q(`delete from perfil_acesso where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    await m?.fechar();
    await admin.end();
  });
  beforeEach(() => {
    m.noServidorDa(null);
    m.agora('2027-01-12 08:00');
  });

  let telefones = 0;
  const telefoneDe = (p: PessoaDaManutencao): string => [...donoDo].find(([, id]) => id === p.u.colaboradorId)![0];
  const nomeDo = async (telefone: string): Promise<string> => (await m.q(`select nome from colaborador where id = $1`, [donoDo.get(telefone)]))[0].nome.split(' ')[0];
  /** O nível da pessoa, pela função dela, e o WhatsApp ligado. A última mensagem fica no futuro: o caso anda dias, e a janela de 24 horas é provada à parte. */
  const ligarAoMister = async (t: string, p: PessoaDaManutencao): Promise<void> => {
    const { colaboradorId, categoria, nome } = p.u as any;
    const funcao = await m.id(`insert into funcao (tenant_id, nome, categoria) values ($1, $2, $3) returning id`, [t, `Função de ${nome}`, categoria]);
    await m.q(`update colaborador set funcao_id = $2 where id = $1`, [colaboradorId, funcao]);
    const telefone = `55000${String(++telefones).padStart(8, '0')}`;
    donoDo.set(telefone, colaboradorId);
    await m.q(`insert into mister_vinculo (tenant_id, colaborador_id, telefone, ligado_em, ultima_entrada_em) values ($1, $2, $3, now() - interval '1 minute', '2027-12-31')`, [t, colaboradorId, telefone]);
  };
  /** O presidente tirou a permissão no perfil desta pessoa. */
  const semManutencao = async (t: string, p: PessoaDaManutencao): Promise<void> => {
    const perfil = await m.id(`insert into perfil_acesso (tenant_id, nome, nivel, login_web, permissoes) values ($1, 'Gerente sem manutenção', $2, true, '{"checklist": true}'::jsonb) returning id`, [t, p.u.categoria]);
    await m.q(`update colaborador set perfil_acesso_id = $2 where id = $1`, [p.u.colaboradorId, perfil]);
  };

  /** Uma rede de duas lojas, com todos ligados ao Mister, até quem é da equipe, e o lembrete ligado no Centro. A caixa de gordura do Centro vence em 22/01. */
  async function casa() {
    const r = await m.rede();
    empresas.push(r.t);
    for (const p of [r.ana, r.marina, r.paulo, r.rafael]) await ligarAoMister(r.t, p);
    const gordura = await m.novoServico(r.marina, GORDURA);
    await m.mudarOsAjustes(r.ana, { lojaId: r.centro, lembrar: true });
    return { ...r, gordura };
  }

  const avisosDe = (t: string): Promise<any[]> =>
    m.q(`select id::text as id, unidade_id::text as loja, chave, titulo, detalhe, situacao, dados, entregas from mister_aviso where tenant_id = $1 and tipo = 'manutencao_na_hora' order by aberto_em, titulo`, [t]);
  const abertos = async (t: string): Promise<string[]> => (await avisosDe(t)).filter((a) => a.situacao === 'aberto').map((a) => a.titulo);

  /** Uma volta dos avisos naquele instante, só nestas empresas. O aviso que abriu fica com a hora do caso: a que o banco põe é a de verdade. */
  const rodar = async (empresas: string[], quando: string, quem = avisos): Promise<typeof ditas> => {
    const agora = new Date(m.agora(quando));
    const antes = (await Promise.all(empresas.map(avisosDe))).flat().map((a) => a.id);
    const de0 = ditas.length;
    await quem.volta(empresas, agora);
    await m.q(`update mister_aviso set aberto_em = $2 where tenant_id = any($1::uuid[]) and tipo = 'manutencao_na_hora' and not (id = any($3::uuid[]))`, [empresas, agora, antes]);
    return ditas.slice(de0);
  };
  /** O que o Mister disse nela: "Ana: a primeira linha da mensagem". */
  const volta = async (t: string, quando: string): Promise<string[]> => {
    const fora: string[] = [];
    for (const d of await rodar([t], quando)) fora.push(`${await nomeDo(d.para)}: ${d.texto.split('\n')[0]}`);
    return fora.sort();
  };

  it('avisa o presidente e o gerente da loja quando chega a hora, lembra quando atrasa e cala quando é feita; desfeita, volta calado', async () => {
    const { t, centro, gordura, marina, rafael } = await casa();
    expect(await volta(t, '2027-01-12 08:59')).toEqual([]);
    const saiu = await rodar([t], '2027-01-12 09:00');
    expect((await Promise.all(saiu.map((d) => nomeDo(d.para)))).sort()).toEqual(['Ana', 'Marina']); // nem o gerente da outra loja, nem quem é da equipe
    for (const d of saiu) expect(d).toMatchObject({ modelo: false, texto: `${HORA}\n\nA data é sexta, 22/01. A empresa leva dias para marcar.\n\nPrazo: a cada 90 dias. Referência dos bombeiros do Rio.\n\n${ONDE}` });
    for (const quando of ['2027-01-12 09:01', '2027-01-13 09:00', '2027-01-22 20:59', '2027-01-23 00:01']) expect([quando, await volta(t, quando)]).toEqual([quando, []]);
    expect(await volta(t, '2027-01-23 09:00')).toEqual([`Ana: ${LEMBRETE}`, `Marina: ${LEMBRETE}`]);
    expect([await volta(t, '2027-01-23 09:01'), await volta(t, '2027-01-24 09:00')]).toEqual([[], []]);
    const [aviso] = await avisosDe(t);
    expect(aviso).toMatchObject({ loja: centro, situacao: 'aberto', chave: `manutencao:${gordura}:2027-01-22`, dados: { marco: 'atrasada', servicoId: gordura, ciclo: '2026-10-24', data: '2027-01-22' } });

    // A equipe anota, e na volta seguinte o aviso fecha sem dizer nada. O valor pago não vai a lugar nenhum daqui.
    const { id: registroId } = await m.anotar(rafael, 'feito', gordura, { dia: '2027-01-24' });
    expect([await volta(t, '2027-01-24 10:00'), await abertos(t)]).toEqual([[], []]);
    // Mais de 4 dias depois de abrir, o aviso não reabre: desfeito o "feito", ninguém recebe a mesma notícia de novo.
    await m.anotar(marina, 'desfazer', gordura, { registroId, motivo: 'Não vieram' });
    expect([await volta(t, '2027-01-24 10:30'), await abertos(t)]).toEqual([[], []]);

    await m.anotar(marina, 'feito', gordura, { dia: '2027-01-24', valorCentavos: 98_765_432 });
    expect(await volta(t, '2027-01-24 11:00')).toEqual([]);
    // O ciclo seguinte: 24/04, com 10 dias de folga.
    expect([await volta(t, '2027-04-13 10:00'), await volta(t, '2027-04-14 10:00')]).toEqual([[], [`Ana: ${HORA}`, `Marina: ${HORA}`]]);
    const todos = await avisosDe(t);
    expect(todos.map((a) => a.situacao)).toEqual(['resolvido', 'aberto']);
    expect(semSorteio(JSON.stringify([todos, ditas]))).not.toMatch(/987|654|R\$/);
  });

  it('feita por engano e desfeita em até 4 dias, é o mesmo aviso, sem outra mensagem', async () => {
    const { t, gordura, marina } = await casa();
    expect(await volta(t, '2027-01-12 09:00')).toHaveLength(2);
    const { id: registroId } = await m.anotar(marina, 'feito', gordura, { dia: '2027-01-12' });
    expect([await volta(t, '2027-01-12 11:00'), await abertos(t)]).toEqual([[], []]);
    await m.anotar(marina, 'desfazer', gordura, { registroId, motivo: 'Engano' });
    expect(await volta(t, '2027-01-14 09:00')).toEqual([]);
    expect((await avisosDe(t)).map((a) => [a.situacao, a.dados.marco])).toEqual([['aberto', 'hora']]);
    expect(await volta(t, '2027-01-23 09:00')).toHaveLength(2);
  });

  it('cada loja com a escolha dela, e cada empresa com as pessoas dela; desligar o lembrete fecha calado', async () => {
    const [a, b] = [await casa(), await casa()];
    await m.novoServico(a.paulo, GORDURA);
    const linhas = async (empresas: string[], quando: string) => {
      const fora: string[] = [];
      for (const d of await rodar(empresas, quando)) fora.push(`${donoDo.get(d.para)}: ${d.texto.split('\n')[0]}`);
      return fora.sort();
    };
    const de = (p: PessoaDaManutencao, texto: string) => `${p.u.colaboradorId}: ${texto}`;
    expect(await linhas([a.t, b.t], '2027-01-12 09:00')).toEqual([de(a.ana, HORA), de(a.marina, HORA), de(b.ana, HORA), de(b.marina, HORA)].sort());
    await m.mudarOsAjustes(a.ana, { lojaId: a.norte, lembrar: true });
    const doNorte = HORA.replace('Centro', 'Norte');
    expect(await linhas([a.t, b.t], '2027-01-12 09:05')).toEqual([de(a.ana, doNorte), de(a.paulo, doNorte)].sort());

    await m.mudarOsAjustes(a.ana, { lojaId: a.centro, lembrar: false });
    expect(await linhas([a.t, b.t], '2027-01-12 09:10')).toEqual([]);
    expect([await abertos(a.t), await abertos(b.t)]).toEqual([['Loja Norte · chegou a hora da manutenção: Caixa de gordura (limpeza)'], ['Loja Centro · chegou a hora da manutenção: Caixa de gordura (limpeza)']]);
    // Ligou de novo no dia seguinte: o mesmo aviso, sem outra mensagem.
    await m.mudarOsAjustes(a.ana, { lojaId: a.centro, lembrar: true });
    expect([await linhas([a.t, b.t], '2027-01-13 09:00'), (await avisosDe(a.t)).map((x) => x.situacao)]).toEqual([[], ['aberto', 'aberto']]);
  });

  it('o gerente sem Manutenção no perfil não recebe, e o presidente recebe uma vez só', async () => {
    const { t, marina, ana } = await casa();
    await semManutencao(t, marina);
    expect(await volta(t, '2027-01-12 09:00')).toEqual([`Ana: ${HORA}`]);
    const [{ entregas }] = await avisosDe(t);
    expect(entregas).toEqual([expect.objectContaining({ destino: 'presidente', fase: 'abriu', ok: true, colaboradorId: ana.u.colaboradorId })]);
  });

  it('em Mister › Avisos e relatórios, o presidente tira o gerente ou desliga; outro destino, ou "se ninguém resolver", o servidor recusa', async () => {
    const { t, ana } = await casa();
    const regra = (mais: any) => config.salvar(ana.u, { regras: [{ tipo: 'manutencao_na_hora', ligado: true, destinos: ['presidente', 'gerente'], escalaMin: null, escalaPara: [], parametro: null, ...mais }] });
    for (const x of [{ destinos: ['kds'] }, { escalaMin: 15, escalaPara: ['presidente'] }])
      await expect(regra(x)).rejects.toMatchObject({ status: 400, message: expect.stringContaining('vai só pelo WhatsApp do presidente ou do gerente da loja, sem "se ninguém resolver"') });
    await regra({ destinos: ['presidente'] });
    expect(await volta(t, '2027-01-12 09:00')).toEqual([`Ana: ${HORA}`]);
    await regra({ ligado: false });
    expect([await volta(t, '2027-01-23 09:00'), await abertos(t)]).toEqual([[], []]);
  });

  it('fora das 24 horas do WhatsApp vai o modelo, e o toque traz o texto inteiro a quem ainda pode ver', async () => {
    const { t, marina, ana, gordura } = await casa();
    const outra = await casa();
    await m.q(`update mister_vinculo set ultima_entrada_em = '2026-12-01' where tenant_id = $1`, [t]);
    const saiu = await rodar([t], '2027-01-12 09:00');
    expect(saiu.map((d) => [d.modelo, d.texto])).toEqual(Array(2).fill([true, 'Loja Centro | chegou a hora da manutenção: Caixa de gordura (limpeza)']));
    const [{ id }] = await avisosDe(t);
    const toca = async (p: PessoaDaManutencao, empresa = t) => {
      const de0 = ditas.length;
      const vinculo = { tenantId: empresa, colaboradorId: p.u.colaboradorId, unidadeId: p.u.unidadeId ?? null, nivel: p.u.categoria as any, empresa: 'Rede de teste' };
      const achou = await avisos.mostrarPeloToque(id, { telefone: telefoneDe(p), vinculos: [vinculo], wamid: null } as any);
      return [achou, ...ditas.slice(de0).map((d) => d.texto)];
    };
    const inteira = `${HORA}\n\nA data é sexta, 22/01. A empresa leva dias para marcar.\n\nPrazo: a cada 90 dias. Referência dos bombeiros do Rio.\n\n${ONDE}`;
    expect([await toca(ana), await toca(marina)]).toEqual([[true, inteira], [true, inteira]]);
    expect(await toca(outra.ana, outra.t)).toEqual([false]);
    // Depois de feita, quem toca lê que saiu, e não que foi "resolvido".
    await m.anotar(marina, 'feito', gordura, { dia: '2027-01-12' });
    await rodar([t], '2027-01-12 12:00');
    expect(await toca(ana)).toEqual([true, TEXTOS_DO_AVISO_DA_MANUTENCAO.saiu]);
    // Perdeu a permissão depois da mensagem: o toque já não mostra nada a ela.
    await semManutencao(t, marina);
    expect(await toca(marina)).toEqual([false]);
  });

  it('com o servidor da loja parado, nada sai nem fecha, porque o que a equipe anotou nele ainda não chegou; quando ele volta, sai', async () => {
    const { t, centro, norte, ana, marina, paulo } = await casa();
    const servidor = await m.id(`insert into equipamento (tenant_id, unidade_id, tipo, nome, token) values ($1, $2, 'servidor_local', 'Servidor da loja', $3) returning id`, [t, centro, `srv-${randomUUID()}`]);
    await m.q(`insert into edge_status (equipamento_id, tenant_id, unidade_id, recebido_em) values ($1, $2, $3, now())`, [servidor, t, centro]);
    const sinal = (minutosAtras: number) => m.q(`update edge_status set recebido_em = now() - make_interval(mins => $2) where equipamento_id = $1`, [servidor, minutosAtras]);
    expect(await volta(t, '2027-01-12 09:00')).toHaveLength(2);

    await m.novoServico(marina, { chave: 'outro', nome: 'Forno', que: 'Revisar', empresa: true, origem: 'manual', prazoN: 6, prazoUnidade: 'mes', ultimaEm: '2026-07-20' });
    await m.novoServico(paulo, GORDURA);
    await m.mudarOsAjustes(ana, { lojaId: norte, lembrar: true });
    await sinal(40);
    // A loja que não espera por ele recebe a dela.
    expect(await volta(t, '2027-01-23 09:00')).toEqual(['Ana', 'Paulo'].map((nome) => `${nome}: 🔧 Loja Norte · manutenção atrasada: Caixa de gordura (limpeza).`));
    expect((await abertos(t)).sort()).toEqual(['Loja Centro · manutenção atrasada: Caixa de gordura (limpeza)', 'Loja Norte · manutenção atrasada: Caixa de gordura (limpeza)']);
    await sinal(0);
    const forno = '🔧 Loja Centro · manutenção atrasada: Forno (revisar).';
    expect(await volta(t, '2027-01-23 09:30')).toEqual([`Ana: ${LEMBRETE}`, `Ana: ${forno}`, `Marina: ${LEMBRETE}`, `Marina: ${forno}`]);
    expect(await volta(t, '2027-01-23 09:31')).toEqual([]);
  });

  it('sem conseguir ler a agenda, ou os avisos de antes, a volta deixa tudo como está e não repete mensagem', async () => {
    const { t } = await casa();
    expect(await volta(t, '2027-01-12 09:00')).toHaveLength(2);
    const antes = await avisosDe(t);
    // Já atrasada, mas a agenda não foi lida: o aviso segue aberto, com o texto que tinha.
    expect(await m.semLer('manutencao_servico', () => volta(t, '2027-01-23 09:00'))).toEqual([]);
    const depois = await avisosDe(t);
    expect(depois.map((a) => [a.situacao, a.titulo, a.detalhe, a.dados.marco, a.entregas])).toEqual(antes.map((a) => ['aberto', a.titulo, a.detalhe, 'hora', a.entregas]));
    // Com o banco de volta, o lembrete sai.
    expect(await volta(t, '2027-01-23 09:01')).toEqual([`Ana: ${LEMBRETE}`, `Marina: ${LEMBRETE}`]);
  });

  it('quem liga com a agenda inteira vencida recebe três por dia, a data mais antiga primeiro', async () => {
    const { t, marina } = await casa();
    for (const [nome, ultimaEm] of [['Forno', '2026-06-10'], ['Coifa', '2026-06-05'], ['Exaustor', '2026-06-20'], ['Fogão', '2026-06-15']])
      await m.novoServico(marina, { chave: 'outro', nome, que: 'Revisar', empresa: true, origem: 'loja', prazoN: 6, prazoUnidade: 'mes', ultimaEm });
    const aMarina = async (quando: string) => (await rodar([t], quando)).filter((d) => d.para === telefoneDe(marina)).map((d) => /: (\S+)/.exec(d.texto)![1]);
    expect(await aMarina('2027-01-12 09:00')).toEqual(['Coifa', 'Forno', 'Fogão']);
    expect(await aMarina('2027-01-12 20:00')).toEqual([]);
    expect(await aMarina('2027-01-13 09:00')).toEqual(['Exaustor', 'Caixa']);
    expect(await abertos(t)).toHaveLength(5);
  });

  it('está ligado na volta de verdade, com as outras fontes', async () => {
    const { t, centro, gordura } = await casa();
    const agora = new Date(m.agora('2027-01-12 09:00'));
    const daqui = (await inteiro.situacoes([t], agora)).filter((s) => s.tipo === 'manutencao_na_hora');
    expect(daqui).toEqual([expect.objectContaining({ tenantId: t, unidadeId: centro, chave: `manutencao:${gordura}:2027-01-22` })]);
    const saiu = (await rodar([t], '2027-01-12 09:00', inteiro)).filter((d) => d.texto.startsWith(HORA));
    expect((await Promise.all(saiu.map((d) => nomeDo(d.para)))).sort()).toEqual(['Ana', 'Marina']);
  });

  it('em "Para você", o cartão diz a data, de onde veio o prazo e o que acontece sem resposta; a outra loja não o vê', async () => {
    const { t, ana, marina, paulo } = await casa();
    await volta(t, '2027-01-12 09:00');
    const cartoes = async (p: PessoaDaManutencao) => (await paraVoce.daTela(p.u, {})).itens;
    const [cartao] = await cartoes(ana);
    expect(cartao).toMatchObject({
      situacao: 'espera',
      area: 'Manutenção',
      loja: 'Loja Centro',
      obrigatorio: false,
      titulo: 'Loja Centro · chegou a hora da manutenção: Caixa de gordura (limpeza)',
      porque: `A data é sexta, 22/01. A empresa leva dias para marcar.\n\nPrazo: a cada 90 dias. Referência dos bombeiros do Rio.\n\n${ONDE}`,
      ate: '2027-01-22',
      semResposta: 'continua aberto até alguém anotar que foi feito',
      botoes: [],
    });
    expect((await cartoes(marina)).map((c) => c.id)).toEqual([cartao.id]);
    expect(await cartoes(paulo)).toEqual([]);
    await semManutencao(t, marina);
    expect(await cartoes(marina)).toEqual([]);
  });
});
