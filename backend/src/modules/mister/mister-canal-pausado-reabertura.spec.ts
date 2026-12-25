/* eslint-disable @typescript-eslint/no-explicit-any */
import { PgDialect } from 'drizzle-orm/pg-core';
import { PAUSA_SAIU_DO_IFOOD } from '../../common/pausa-do-canal';
import { PausaNosCanaisService } from '../delivery/pausa-nos-canais.service';
import { avisosDoCanalPausado, type LidoDoCanalPausado, type PedidoDoAviso } from './mister-canal-pausado.regras';

// A EQUIPE REABRE A LOJA NO GESTOR DO iFOOD, E OS PEDIDOS VOLTAM A ENTRAR (ERR-1939): o Mister não pode mandar "feche a loja agora". Quem
// percebe a reabertura é a conferência da pausa (`PausaNosCanaisService.conferirAplicadas`), que só relê de 5 em 5 minutos; quem avisa são
// as regras do canal pausado. Cada lado tem os seus testes; aqui os dois andam juntos, no mesmo relógio, com a rotina de verdade: se a
// conferência ficar mais lenta, ou o aviso mais apressado, é aqui que aparece.
const em = (hora: string): Date => new Date(`2026-12-24T${hora.length === 5 ? `${hora}:00` : hora}-03:00`);
const maisTarde = (d: Date, segundos: number): Date => new Date(d.getTime() + segundos * 1000);
const VOLTA_S = 15; // a rotina de verdade passa a cada 15 s

const LOJA = { tenantId: 'A', unidadeId: 'centro', loja: 'Centro' };
const PAUSOU = em('17:00');
const ATE = new Date('2026-12-25T00:30:00-03:00');
const SEMANA = { tenantId: 'A', unidadeId: 'centro', horarios: [0, 1, 2, 3, 4, 5, 6].map((dia) => ({ dia, abre: '18:00', fecha: '00:30', ativo: true })), horariosRetirada: null, horarioUnico: true };
const FECHADA = {
  id: 'd1', tenantId: 'A', unidadeId: 'centro', data: '2026-12-24', dataFim: null, nome: 'Véspera de Natal', funcionamento: 'fechada' as const, abre: null, fecha: null,
  conjunto: 'todos' as const, pausarCanais: true, marcadoEm: new Date('2026-12-20T10:00:00-03:00'),
};
const pedido = (nasceuEm: Date): PedidoDoAviso => ({
  ...LOJA, canal: 'ifood', numero: 12, displayId: '4821', status: 'confirmado', tipo: 'entrega', pago: true, recusado: false, cancelamentoPendente: false,
  cancelamentoNaoAceito: false, nasceuEm, agendado: false, agendadoPara: null,
});

/** A loja pausada no iFood das 17:00 às 00:30: a linha, a auditoria e a lista do iFood de mentira; a rotina e as regras, de verdade. */
class Noite {
  agora = PAUSOU;
  readonly linha: any = {
    id: 'p1', tenant_id: 'A', unidade_id: 'centro', canal: 'ifood', ate: ATE, motivo: null, motivo_texto: null, pausado_em: PAUSOU,
    externo_situacao: 'aplicada', externo_id: 'int-1', externo_erro: null, updated_at: PAUSOU,
  };
  readonly registros: any[] = [];
  noIfood: any[] = [{ id: 'int-1', inicio: '2026-12-24T17:00:00-03:00', fim: '2026-12-25T00:30:00-03:00', descricao: 'Fechado (pelo Regem)' }];
  rotina = this.processoNovo();

  constructor(private readonly dia: 'comum' | 'fechado') {}

  /** Um processo da API: a memória nasce vazia; a linha e a auditoria são as do banco. */
  processoNovo(): PausaNosCanaisService {
    const dialeto = new PgDialect();
    const banco: any = {
      execute: async (consulta: any) => {
        const { sql: texto, params } = dialeto.sqlToQuery(consulta);
        if (/from audit_log/.test(texto)) return { rows: this.registros.filter((r) => r.acao === 'pausa_no_canal_conferida' && params.includes(r.detalhe.idNoIfood)) };
        if (/^\s*select/i.test(texto)) return { rows: [{ ...this.linha }] };
        Object.assign(this.linha, { externo_erro: params[0], updated_at: this.agora });
        return { rows: [{ id: this.linha.id }] };
      },
    };
    const orzuni: any = {
      situacaoAgora: async () => ({ painel: { status: { aberta: this.noIfood.length === 0 } }, pausas: this.noIfood }),
      pausasDaLoja: async () => ({ ok: true, pausas: this.noIfood }),
    };
    const s = new PausaNosCanaisService(banco, undefined, orzuni, { registrar: async (e: any) => void this.registros.push(e) } as any);
    for (const nome of ['log', 'warn', 'error']) jest.spyOn((s as any).log, nome).mockImplementation(() => undefined);
    return s;
  }

  avisos(pedidos: PedidoDoAviso[]): string[] {
    const { linha: l } = this;
    const lido: LidoDoCanalPausado = {
      pausas: [{ ...LOJA, id: l.id, canal: 'ifood', ate: l.ate, pausadoEm: l.pausado_em, externoSituacao: l.externo_situacao, externoErro: l.externo_erro, atualizadoEm: l.updated_at }],
      dias: this.dia === 'fechado' ? [FECHADA] : [],
      semanas: [SEMANA],
      pedidos: pedidos.filter((p) => p.nasceuEm! <= this.agora),
      reaberturas: this.registros
        .filter((r) => r.detalhe.causa === 'saiu_do_canal')
        .map((r) => ({ tenantId: r.tenantId, unidadeId: r.unidadeId, canal: r.detalhe.canal, em: new Date(r.detalhe.em) })),
    };
    return avisosDoCanalPausado(lido, this.agora).map((s) => `${s.titulo} | ${s.detalhe}`);
  }

  /** Anda até `ate`, de 15 em 15 s: a conferência e, logo depois, a volta dos avisos. Devolve a hora do primeiro aviso, se houve. */
  async andar(ate: Date, o: { pedidos?: PedidoDoAviso[]; antesDaVolta?: () => boolean | void } = {}): Promise<Date | null> {
    let primeiro: Date | null = null;
    for (; this.agora <= ate; this.agora = maisTarde(this.agora, VOLTA_S)) {
      const noAr = o.antesDaVolta?.() !== false;
      if (noAr) await this.rotina.conferirAplicadas({ agora: this.agora });
      if (!primeiro && this.avisos(o.pedidos ?? []).length) primeiro = this.agora;
    }
    return primeiro;
  }
}

describe.each(['comum', 'fechado'] as const)('ERR-1939: a equipe reabre no Gestor do iFood com a pausa do Regem valendo — dia %s', (dia) => {
  it('em qualquer momento do ciclo da conferência, os pedidos que entram logo depois não viram aviso', async () => {
    const avisaram: string[] = [];
    for (let momento = 5; momento < 5 * 60; momento += VOLTA_S)
      for (const depois of [0, 60, 120, 240]) {
        const noite = new Noite(dia);
        await noite.andar(em('18:59:45'));
        const reabriu = maisTarde(em('19:00'), momento);
        const abrir = () => void (noite.agora >= reabriu && (noite.noIfood = []));
        const aviso = await noite.andar(em('19:25'), { pedidos: [pedido(maisTarde(reabriu, depois))], antesDaVolta: abrir });
        if (aviso) avisaram.push(`reabriu ${momento} s depois das 19:00, pedido ${depois} s depois`);
        expect(noite.linha.externo_erro).toBe(PAUSA_SAIU_DO_IFOOD);
      }
    expect(avisaram).toEqual([]);
  });

  it('com a API reiniciando no meio (45 s fora do ar), também não', async () => {
    const avisaram: string[] = [];
    // O pior caso: a equipe reabre logo depois de uma leitura, e a API cai em cada momento dos 7 minutos seguintes.
    for (let queda = 0; queda <= 7 * 60; queda += VOLTA_S) {
      const noite = new Noite(dia);
      await noite.andar(em('18:58'));
      expect(noite.registros.map((r) => r.acao)).toEqual(['pausa_no_canal_conferida']);
      const reabriu = maisTarde(em('18:58'), 5);
      const caiu = maisTarde(reabriu, queda);
      const voltou = maisTarde(caiu, 45);
      let nova = false;
      const antesDaVolta = () => {
        if (noite.agora >= reabriu) noite.noIfood = [];
        if (noite.agora < caiu) return true;
        if (noite.agora < voltou) return false;
        if (!nova) noite.rotina = noite.processoNovo();
        nova = true;
        return true;
      };
      const aviso = await noite.andar(em('19:25'), { pedidos: [pedido(maisTarde(reabriu, 30)), pedido(maisTarde(reabriu, 180))], antesDaVolta });
      if (aviso) avisaram.push(`a API caiu ${queda} s depois da reabertura`);
      expect(noite.linha.externo_erro).toBe(PAUSA_SAIU_DO_IFOOD);
    }
    expect(avisaram).toEqual([]);
  });
});

describe('ERR-1939: ninguém reabriu, e entrou pedido com a pausa certa no iFood', () => {
  it('a pausa continua na lista: o aviso sai 7 minutos depois do pedido, com o que fazer', async () => {
    for (const dia of ['comum', 'fechado'] as const) {
      const noite = new Noite(dia);
      const aviso = await noite.andar(em('20:00'), { pedidos: [pedido(em('19:30'))] });
      expect(aviso).toEqual(em('19:37'));
      expect(noite.avisos([pedido(em('19:30'))])).toEqual([expect.stringMatching(/^Centro · pedidos do iFood com ele pausado \| Entrou 1 pedido do iFood com a pausa valendo .*Feche a loja agora no Gestor de Pedidos do iFood\./)]);
    }
  });
});
