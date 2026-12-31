// SÓ PARA AS SPECS de "Contas de consumo" com Postgres: a bancada do lucro com as contas que o leitor de documentos guarda, o caso do aparelho que
// queimou e a batida do servidor da loja, e as rotas chamadas como o Nest as chama. O leitor de fotos é de mentira. Tudo inventado.
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../../auth/auth-user';
import { pelaRota } from '../../../common/pela-rota.teste-spec';
import { inserir } from '../../compras-prontas/compras-prontas.semente.teste-spec';
import { AGUA_DO_DESENHO, INTERNET_DO_DESENHO, LUZ_DO_DESENHO } from '../desenho-das-taxas.teste-spec';
import { LucroAjustesService } from '../lucro-ajustes.service';
import { abrirABancada, aoMeioDia, soATabela, type Bancada, type Casa } from '../lucro.semente.teste-spec';
import { ConsumoController } from './consumo.controller';
import { ConsumoService } from './consumo.service';
import { QuedasDaInternetRotina } from './quedas.rotina';
import { RelogioFotoService } from './relogio-foto.service';
import { RelogioRotina } from './relogio.rotina';
import { RelogioService } from './relogio.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

export const HOJE = '2027-01-05';
export const AGORA = new Date(aoMeioDia(HOJE));
/** Um instante na hora da loja. */
export const em = (dia: string, hora: string): number => Date.parse(`${dia}T${hora}:00-03:00`);
export const MINUTO = 60_000;
/** Os bytes que dizem "isto é um JPG". */
export const JPG = { buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]), mimetype: 'image/jpeg', originalname: 'relogio.jpg', size: 12 };

const DE_OUTRAS_AREAS: readonly [arquivo: string, tabela: string][] = [
  ['602_vencimentos.sql', 'vencimento_papel'], ['617_leitor_de_documentos.sql', 'vencimento_ficha'], ['617_leitor_de_documentos.sql', 'vencimento_consumo'],
  ['641_manutencao_orcamento_e_luz.sql', 'queda_de_luz'], ['641_manutencao_orcamento_e_luz.sql', 'caso_de_luz'], ['641_manutencao_orcamento_e_luz.sql', 'caso_de_luz_passo'],
];

export interface ContaNova {
  tipo: 'luz' | 'agua' | 'gas';
  /** "2026-12". */
  mes: string;
  dias: number;
  consumo: number;
  centavos: number | null;
  /** Só na de luz: a cor e o valor, como o leitor guarda. */
  bandeira?: { cor: string; centavos: number | null };
  quemAbre?: 'loja' | 'presidente';
  medida?: 'kwh' | 'm3' | 'kg';
  /** Quando a pessoa a guardou. */
  lidaEm?: Date;
}

export const tabelasDoConsumo = (): string => DE_OUTRAS_AREAS.map(([arquivo, tabela]) => soATabela(arquivo, tabela)).join('\n');
/** `aberta`: a bancada de outra parte da peça, já com as tabelas daqui. */
export async function abrirOConsumo(nome: string, aberta?: Bancada) {
  const b: Bancada = aberta ?? (await abrirABancada(nome, { agora: AGORA.toISOString(), textos: [tabelasDoConsumo()] }));
  Object.assign(process.env, { LEITOR_DE_PAPEIS: '1' });

  /** O que Contas a pagar responde quando perguntam o que não chegou, só das lojas pedidas, como ele; e quantas vezes perguntaram. */
  const contasAPagar = {
    faltam: [] as any[], chamadas: 0,
    faltando: async (_empresa: string, lojas: readonly { id: string }[]) => (contasAPagar.chamadas++, contasAPagar.faltam.filter((f) => lojas.some((l) => l.id === f.lojaId))),
  };
  /** O leitor de fotos: a ligação da empresa, o que ele escreve, e o que chegou a ele. */
  const graph = {
    ligacao: { id: 'ligação de teste' } as unknown, escrito: '1284,60 m³' as string | null, falha: null as string | null, chamadas: [] as any[],
    ligacaoParaFoto: async () => graph.ligacao,
    analisar: async (...a: any[]) => {
      graph.chamadas.push(a);
      if (graph.falha) return a[5].aoFalhar(graph.falha), null;
      return a[4]({ resultados: [{ transcricao: graph.escrito }] });
    },
  };
  const consumo = new ConsumoService(b.db, b.auditoria, contasAPagar as any);
  const relogio = new RelogioService(b.db, b.auditoria);
  const foto = new RelogioFotoService(relogio, graph as any);
  const ajustes = new LucroAjustesService(b.db, b.auditoria);
  const ctl = new ConsumoController(consumo, relogio, foto);

  /** As rotas daqui, por uma pessoa. `olhando`: a loja do seletor do alto. */
  const comoFaz = (u: AuthUser, olhando?: string) => {
    const pedir = (metodo: string, req: Record<string, unknown> = {}): Promise<any> => pelaRota(ctl, metodo, { user: u, headers: olhando ? { 'x-unidade-id': olhando } : {}, ...req } as any);
    const doRelogio = (metodo: string) => (id: string, body: unknown) => pedir(metodo, { params: { id }, body });
    return {
      disponivel: () => pedir('disponivel'),
      ler: (query: Record<string, string> = {}) => pedir('ler', { query }),
      iluminacao: (body: unknown) => pedir('iluminacao', { body }),
      internet: (body: unknown) => pedir('internet', { body }),
      pedir: (body: unknown) => pedir('pedir', { body }),
      foto: (id: string, file: unknown = JPG) => pedir('lerFoto', { params: { id }, file }),
      fechou: doRelogio('fechou'), abriu: doRelogio('abriu'), cancelar: doRelogio('cancelar'), resolver: doRelogio('resolver'),
    };
  };

  /** Uma conta lida e guardada em Vencimentos. */
  const conta = async (casa: Casa, loja: string, x: ContaNova): Promise<string> => {
    const lidaEm = (x.lidaEm ?? new Date(AGORA.getTime() - 3 * 86_400_000)).toISOString();
    const papel = await inserir(b.q, 'vencimento_papel', {
      tenant_id: casa.t, unidade_id: loja, tipo: `conta_${x.tipo}`, categoria: 'outro', nome: `Conta de ${x.tipo} de ${x.mes}`, quem_abre: x.quemAbre ?? 'loja', criado_em: lidaEm, atualizado_em: lidaEm,
    });
    const band = x.bandeira ? [{ chave: 'band', partes: { cor: x.bandeira.cor, valor: x.bandeira.centavos === null ? null : x.bandeira.centavos / 100 } }] : [];
    await b.q(`insert into vencimento_ficha (papel_id, tenant_id, familia, versao, campos) values ($1, $2, 'conta', 1, $3::jsonb)`, [papel, casa.t, JSON.stringify([{ chave: 'cons', valor: x.consumo }, ...band])]);
    await inserir(b.q, 'vencimento_consumo', {
      tenant_id: casa.t, unidade_id: loja, tipo: x.tipo, mes: `${x.mes}-01`, dias: x.dias, consumo: x.consumo, medida: x.medida ?? (x.tipo === 'luz' ? 'kwh' : 'm3'),
      valor: x.centavos === null ? null : (x.centavos / 100).toFixed(2), papel_id: papel, criado_em: lidaEm, atualizado_em: lidaEm,
    });
    return papel;
  };

  /** O computador que dá o sinal da loja. `integrador`: a credencial de outro programa, que não é servidor de loja. */
  const servidorDa = (casa: Casa, loja: string, integrador: string | null = null): Promise<string> =>
    inserir(b.q, 'equipamento', { tenant_id: casa.t, unidade_id: loja, tipo: 'servidor_local', nome: 'Servidor da loja', token: randomUUID(), integrador });
  /**
   * A batida chegou à nuvem neste instante. A do fim do ciclo leva o tempo ligado e a hora do ciclo; a de presença (`saude` ausente) só mexe na hora,
   * e o que estava guardado continua lá, como a nuvem faz.
   */
  const sinal = (servidor: string, quando: number, saude?: { ligadoHaS: number; cicloEm?: number }): Promise<any[]> =>
    b.q(
      `insert into edge_status as x (equipamento_id, tenant_id, unidade_id, recebido_em, saude) select id, tenant_id, unidade_id, $2::timestamptz, $3::jsonb from equipamento where id = $1
       on conflict (equipamento_id) do update set recebido_em = excluded.recebido_em, saude = coalesce(excluded.saude, x.saude)`,
      [servidor, new Date(quando).toISOString(), saude ? JSON.stringify({ uptimeS: saude.ligadoHaS, fimDeCicloEm: new Date(saude.cicloEm ?? quando).toISOString() }) : null],
    );
  const queda = (casa: Casa, loja: string, caiu: number, minutos: number | null, conclusao: string | null = minutos === null ? null : 'internet'): Promise<string> =>
    inserir(b.q, 'lucro_internet_queda', {
      id: randomUUID(), tenant_id: casa.t, unidade_id: loja, caiu_em: new Date(caiu).toISOString(), voltou_em: minutos === null ? null : new Date(caiu + minutos * MINUTO).toISOString(), conclusao,
    });
  /** Um aparelho que parou depois da falta de luz, com o pedido à distribuidora correndo. */
  const queimou = async (casa: Casa, loja: string, aparelho: string): Promise<string> => {
    const id = randomUUID();
    await b.q(`insert into aparelho (id, tenant_id, unidade_id, nome, tipo) values ($1, $2, $3, $4, 'frio')`, [id, casa.t, loja, aparelho]);
    const daLuz = await inserir(b.q, 'queda_de_luz', { id: randomUUID(), tenant_id: casa.t, unidade_id: loja, origem: 'pessoa', caiu_em: new Date(em('2027-01-02', '21:40')).toISOString() });
    return inserir(b.q, 'caso_de_luz', {
      id: randomUUID(), tenant_id: casa.t, unidade_id: loja, queda_id: daLuz, aparelho_id: id, o_que_houve: 'Parou de gelar', guarda_comida: true, criado_em: new Date(em('2027-01-03', '10:00')).toISOString(),
    });
  };
  const passoDoCaso = (casa: Casa, loja: string, caso: string, tipo: string, como: string): Promise<string> =>
    inserir(b.q, 'caso_de_luz_passo', { id: randomUUID(), tenant_id: casa.t, unidade_id: loja, caso_id: caso, tipo, como, dia: HOJE });

  /** Uma rede com duas lojas, o presidente e um gerente em cada uma. */
  const rede = async () => {
    const casa = await b.novaEmpresa(['Loja Centro', 'Loja Norte']);
    const [centro, norte] = casa.lojas;
    const paulo = await casa.pessoa('Paulo', 'presidente');
    const marina: AuthUser = { ...(await casa.pessoa('Marina', 'gerente', { unidade: centro })), unidadeId: centro };
    const gil: AuthUser = { ...(await casa.pessoa('Gil', 'gerente', { unidade: norte })), unidadeId: norte };
    return { casa, t: casa.t, centro, norte, paulo, marina, gil };
  };
  /** As duas contas de luz do desenho, na loja dita, com a bandeira lida; a iluminação da rua é a pessoa quem diz. */
  const luzDoDesenho = async (casa: Casa, loja: string): Promise<void> => {
    const { antes, agora } = LUZ_DO_DESENHO;
    await conta(casa, loja, { tipo: 'luz', mes: antes.mes.slice(0, 7), dias: antes.dias, consumo: antes.consumo, centavos: antes.centavos, bandeira: { cor: 'amarela', centavos: antes.bandeiraCentavos } });
    await conta(casa, loja, { tipo: 'luz', mes: agora.mes.slice(0, 7), dias: agora.dias, consumo: agora.consumo, centavos: agora.centavos, bandeira: { cor: 'vermelha_1', centavos: agora.bandeiraCentavos } });
  };
  const aguaDoDesenho = async (casa: Casa, loja: string): Promise<void> => {
    for (const c of [AGUA_DO_DESENHO.antes, AGUA_DO_DESENHO.agora]) await conta(casa, loja, { tipo: 'agua', mes: c.mes.slice(0, 7), dias: c.dias, consumo: c.consumo, centavos: c.centavos });
  };
  /** O contrato e as três quedas do desenho, na loja dita, com o servidor dando sinal agora. */
  const internetDoDesenho = async (casa: Casa, loja: string): Promise<void> => {
    await sinal(await servidorDa(casa, loja), AGORA.getTime() - MINUTO, { ligadoHaS: 86_400 });
    const { mensalCentavos, fidelidadeAte, quedas } = INTERNET_DO_DESENHO;
    await b.q('insert into lucro_internet (tenant_id, unidade_id, mensal_centavos, fidelidade_ate) values ($1, $2, $3, $4)', [casa.t, loja, mensalCentavos, fidelidadeAte]);
    for (const q of quedas) await queda(casa, loja, q.caiuEm.getTime(), q.minutos);
  };

  return {
    ...b, consumo, relogio, foto, ajustes, graph, contasAPagar, comoFaz, conta, servidorDa, sinal, queda, queimou, passoDoCaso, rede, luzDoDesenho, aguaDoDesenho, internetDoDesenho,
    /** O relógio parado passa a marcar esta hora. */
    agora: (quando: number | Date) => void jest.setSystemTime(quando),
    rotinaDoRelogio: () => new RelogioRotina(b.db),
    rotinaDasQuedas: () => new QuedasDaInternetRotina(b.db),
  };
}
export type OConsumo = Awaited<ReturnType<typeof abrirOConsumo>>;
