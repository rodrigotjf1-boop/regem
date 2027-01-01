import { dataNoFuso, FUSO_OPERACAO, hojeISO, somarDias } from '../../common/data';
import { diaCurto } from '../../common/horario-da-data';
import { instanteDoRelogio } from '../../common/relogio-no-fuso';
import { MisterAvisosConfigService } from '../mister/mister-avisos-config.service';
import { MisterAvisosService } from '../mister/mister-avisos.service';
import { MisterPecasAvisosService } from '../mister/pecas/mister-pecas-avisos.service';
import { pecaPodeIrA } from '../mister/pecas/pecas';
import { prazoDaPeca, semRespostaDaPeca } from '../mister/pecas/pecas-avisos';
import type { Bancada, CasaDeTeste } from '../mister/quadro/bancada.teste-spec';
import { abrirAChave, casaComPin, clienteDaIa, PIN, type ClienteDaIa, type PortaDeTeste } from './a-porta.teste-spec';
import { AVISOS_DA_IA_LIGADA } from './ia.nomes';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS DOIS AVISOS DO MISTER: a IA que parou sozinha e a que vence em 7 dias. Só ao presidente, uma vez, de dia, e calados quando ele resolve. Nenhuma destas
// empresas tem alguém no WhatsApp do Mister: os dois nascem assim mesmo, e a pessoa os vê em Mister › Para você. A conversa está em
// `mister/pecas/ia-no-mister-pg.teste-spec.ts`.

export function provaDosAvisos(bancada: () => Bancada, porta: () => PortaDeTeste): void {
  describe('os avisos do Mister', () => {
    let b: Bancada, c: ClienteDaIa, fechar: () => void;
    const hoje = hojeISO();
    const as = (hora: string): Date => instanteDoRelogio(`${dataNoFuso(new Date())}T${hora}`, FUSO_OPERACAO)!;
    const ler = async (casa: CasaDeTeste, hora = '11:00') =>
      (await b.peca(MisterPecasAvisosService).situacoes(async (empresas) => new Set(empresas), [casa.tenantId], as(hora))).filter((s) => (AVISOS_DA_IA_LIGADA as readonly string[]).includes(s.tipo));
    const avisos = async (casa: CasaDeTeste): Promise<string[]> =>
      (await b.q(`select tipo, situacao from mister_aviso where tenant_id = $1 and tipo like 'ia_ligada%' order by aberto_em, tipo`, [casa.tenantId])).map((a) => `${a.tipo} ${a.situacao}`);
    const parar = (id: string, em: Date, por: 'limite' | 'codigo' = 'limite') =>
      b.q(`update ia_dono_ligacao set parou_em = $2, parou_por = $3, parou_com = $4, parou_limite = $5, versao = versao + 1 where id = $1`, [id, em, por, por === 'limite' ? 61 : null, por === 'limite' ? 60 : null]);
    const osBotoes = (s: any): string[] => s.dados.botoes.map((x: any) => `${x.titulo}: ${x.faz?.acao ?? x.rota ?? 'só responde'}`);
    beforeAll(() => {
      fechar = abrirAChave();
      b = bancada();
      c = clienteDaIa(b, porta);
    });
    afterAll(() => fechar());

    it('a que parou: de madrugada nada, de dia uma vez, com a hora e os números, e calada quando o presidente religa', async () => {
      const casa = await casaComPin(b), u = casa.presidente, l = await c.ligar(u);
      const primeiro = u.nome!.trim().split(/\s+/)[0];
      expect(await ler(casa)).toEqual([]);
      await parar(l.id, new Date(`${hoje}T03:12:00-03:00`));
      expect(await ler(casa, '04:00')).toEqual([]);
      const [s, ...mais] = await ler(casa);
      expect(mais).toEqual([]);
      expect(s).toMatchObject({ tenantId: casa.tenantId, unidadeId: null, tipo: 'ia_ligada_parou', titulo: `Parei a ligação do Claude de ${primeiro}`, dados: { semResolvido: true, semResposta: 'ela continua parada, sem ler nada' } });
      expect(s.detalhe).toBe(`Parei em ${diaCurto(hoje)}, às 03:12: 61 consultas em uma hora, e o limite é 60. Ela só leu: nada mudou na loja.\n\nFoi você, ou alguém da loja? Ela está em Configurações › Aplicativos conectados.`);
      expect(osBotoes(s)).toEqual(['Reconheço: /integracoes?parte=ia', 'Não reconheço: ia_desligar', 'Ver o que ela leu: /integracoes?parte=lidas']);

      const daVolta = b.peca(MisterAvisosService);
      await daVolta.volta([casa.tenantId], as('11:00'));
      await daVolta.volta([casa.tenantId], as('11:01'));
      expect(await avisos(casa)).toEqual(['ia_ligada_parou aberto']);
      // Aberto, continua aberto de madrugada.
      expect(await ler(casa, '04:00')).toHaveLength(1);
      await c.naTela('religar', u, { params: { id: l.id }, body: { versao: 2, pin: PIN, porque: 'pergunta' } });
      await daVolta.volta([casa.tenantId], as('11:02'));
      expect(await avisos(casa)).toEqual(['ia_ligada_parou resolvido']);
    });

    it('a parada por um código repetido diz isso, a de uma semana atrás sai, e desligar encerra', async () => {
      const casa = await casaComPin(b, 1), u = casa.presidente, l = await c.ligar(u, { ia: 'chatgpt' });
      await parar(l.id, new Date(`${somarDias(hoje, -1)}T22:05:00-03:00`), 'codigo');
      const [s] = await ler(casa);
      expect([s.titulo.startsWith('Parei a ligação do ChatGPT de '), s.detalhe!.split('\n')[0]]).toEqual([true, `Parei em ${diaCurto(somarDias(hoje, -1))}, às 22:05: um código de entrada dela apareceu duas vezes, e isso pode ser outra pessoa. Ela só leu: nada mudou na loja.`]);
      // Nenhum segredo da ligação vai no aviso, nem no que os botões guardam.
      expect(JSON.stringify(s).includes(new URL(l.endereco).pathname.split('/').at(-1) as string)).toBe(false);
      await parar(l.id, new Date(`${somarDias(hoje, -8)}T10:00:00-03:00`), 'codigo');
      expect(await ler(casa)).toEqual([]);
      await parar(l.id, new Date(`${hoje}T00:30:00-03:00`), 'codigo');
      expect(await ler(casa)).toHaveLength(1);
      await c.naTela('desligar', u, { params: { id: l.id } });
      expect(await ler(casa)).toEqual([]);
    });

    it('a que vence: só nos últimos 7 dias, com o que ela vê agora, e some ao renovar, ao vencer e quando a pessoa perde o acesso', async () => {
      const casa = await casaComPin(b), u = casa.presidente, loja = casa.lojas[1];
      const gerente = await b.pessoa(casa, 'gerente', { loja: loja.id, permissoes: { relatorios_vendas: true, estoque: true } as any, nome: 'Marina Teste' });
      const l = await c.ligar(u, { dona: gerente, assuntos: ['pedidos', 'estoque'] });
      await c.noPrazo(l.id, -82, 8);
      expect(await ler(casa)).toEqual([]);
      await c.noPrazo(l.id, -83, 7);
      expect(await ler(casa, '04:00')).toEqual([]);
      const ate = somarDias(hoje, 7), nova = somarDias(ate, 90), [s] = await ler(casa);
      expect(s).toMatchObject({ unidadeId: loja.id, tipo: 'ia_ligada_vencendo', titulo: `A ligação do Claude de Marina vale só até ${diaCurto(ate)}`, dados: { prazo: ate } });
      expect(s.detalhe).toMatch(/^Ela vê os pedidos e o estoque (na|em) .+\. Depois desse dia, não lê mais nada\.\n\nRenovo por mais 90 dias\? Só com o seu PIN, por aqui ou em Configurações › Aplicativos conectados\.$/);
      expect(s.detalhe).toContain(loja.nome);
      expect(osBotoes(s)).toEqual(['Renovar: ia_renovar', 'Deixar vencer: só responde']);
      expect((s.dados as any).botoes[0].faz.pronto).toMatchObject({ titulo: 'Renovar a ligação do Claude de Marina', ditado: { ligacaoId: l.id, versao: 1, ate: nova } });
      const daVolta = b.peca(MisterAvisosService);
      for (const hora of ['11:00', '11:01']) await daVolta.volta([casa.tenantId], as(hora));
      expect(await avisos(casa)).toEqual(['ia_ligada_vencendo aberto']);

      await b.q(`update colaborador set status = 'bloqueado' where id = $1`, [gerente.colaboradorId]);
      expect(await ler(casa)).toEqual([]);
      await b.q(`update colaborador set status = 'ativo' where id = $1`, [gerente.colaboradorId]);
      expect(await ler(casa)).toHaveLength(1);
      await c.noPrazo(l.id, -91, -1);
      expect(await ler(casa)).toEqual([]);
      await c.noPrazo(l.id, -90, 0);
      expect(await ler(casa)).toHaveLength(1);
      await c.naTela('renovar', u, { params: { id: l.id }, body: { versao: 1, pin: PIN } });
      expect(await ler(casa)).toEqual([]);
      await daVolta.volta([casa.tenantId], as('11:02'));
      expect(await avisos(casa)).toEqual(['ia_ligada_vencendo resolvido']);
    });

    it('com a porta fechada nenhum abre, o aberto fecha, e os dois saem de "Avisos e relatórios"', async () => {
      const casa = await casaComPin(b, 1), l = await c.ligar(casa.presidente);
      await parar(l.id, new Date(`${hoje}T03:12:00-03:00`));
      const daVolta = b.peca(MisterAvisosService), config = b.peca(MisterAvisosConfigService);
      await daVolta.volta([casa.tenantId], as('11:00'));
      expect(await avisos(casa)).toEqual(['ia_ligada_parou aberto']);
      const naTela = async () => JSON.stringify(await config.daTela(casa.tenantId)).match(/"ia_ligada_\w+"/g) ?? [];
      expect(await naTela()).toEqual(['"ia_ligada_parou"', '"ia_ligada_vencendo"']);
      process.env.IA_DO_DONO = '';
      try {
        expect([await ler(casa), await naTela()]).toEqual([[], []]);
        await daVolta.volta([casa.tenantId], as('11:01'));
      } finally {
        process.env.IA_DO_DONO = '1';
      }
      expect(await avisos(casa)).toEqual(['ia_ligada_parou resolvido']);
    });

    it('desligado em "Avisos e relatórios", o aviso não nasce, e o aberto fecha; o outro segue', async () => {
      const casa = await casaComPin(b, 1), l = await c.ligar(casa.presidente), daVolta = b.peca(MisterAvisosService);
      await parar(l.id, new Date(`${hoje}T03:12:00-03:00`));
      const ligado = (sim: boolean) =>
        b.q(`insert into mister_aviso_regra (tenant_id, tipo, ligado, destinos) values ($1, 'ia_ligada_parou', $2, '{presidente}') on conflict (tenant_id, tipo) do update set ligado = excluded.ligado`, [casa.tenantId, sim]);
      await ligado(false);
      await daVolta.volta([casa.tenantId], as('11:00'));
      expect(await avisos(casa)).toEqual([]);
      await ligado(true);
      await daVolta.volta([casa.tenantId], as('11:01'));
      expect(await avisos(casa)).toEqual(['ia_ligada_parou aberto']);
      await ligado(false);
      await daVolta.volta([casa.tenantId], as('11:02'));
      expect(await avisos(casa)).toEqual(['ia_ligada_parou resolvido']);
    });

    it('só o presidente recebe, e o "Para você" diz o que acontece sem resposta', () => {
      for (const tipo of AVISOS_DA_IA_LIGADA) expect(['presidente', 'gerente', 'supervisao', 'execucao'].map((nivel) => pecaPodeIrA({ tipo }, { nivel, permissoes: null }))).toEqual([true, false, false, false]);
      const [parou, vence] = [{ tipo: 'ia_ligada_parou', dados: { semResposta: 'ela continua parada, sem ler nada' } }, { tipo: 'ia_ligada_vencendo', dados: { prazo: '2027-08-22', semResposta: 'a ligação vence, e ela não lê mais nada' } }];
      expect([prazoDaPeca(parou), prazoDaPeca(vence)]).toEqual([null, '2027-08-22']);
      expect([semRespostaDaPeca(parou), semRespostaDaPeca(vence)]).toEqual(['ela continua parada, sem ler nada', 'a ligação vence, e ela não lê mais nada']);
    });
  });
}
