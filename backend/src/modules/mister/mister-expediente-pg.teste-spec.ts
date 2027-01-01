// O DIA DE QUEM FECHA DE MADRUGADA, COM POSTGRES (pedido do dono, 01/01/2027; ERR-2177). Quem roda é a `ia-empresa-pg.spec.ts`, pelo
// `testesDoMisterComPostgres()` (a cadeia de migrations já montada — ERR-451): o nome termina em `spec.ts` (fora do build) sem ser `.spec.ts`,
// e o jest não o roda sozinho. As ferramentas, os relatórios, o Painel e a rotina são os de verdade; só a IA e o WhatsApp são de mentira.
// Empresas próprias deste arquivo; as noites ficam três dias atrás, longe do relógio de quem roda.
import { randomUUID } from 'node:crypto';
import { hojeISO, somarDias } from '../../common/data';
import { DashboardService } from '../dashboard/dashboard.service';
import { MisterRegrasService } from './mister-regras.service';
import { MisterRelatoriosConfigService } from './mister-relatorios-config.service';
import { MisterRelatoriosService } from './mister-relatorios.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** O que o `mister-pg.teste-spec.ts` empresta. */
export interface ArreioDoExpediente {
  db: any;
  q: (s: string, p?: any[]) => Promise<any[]>;
  numero: any;
  entrada: any;
  ferramentas: any;
  auditoria: any;
  pessoa: Record<string, string>;
  usuario: (nome: string, tenant?: string, categoria?: string) => any;
  telefone: () => string;
  ligar: (nome: string, tel: string, tenant?: string, categoria?: string) => Promise<string>;
  modulo: (tenant: string, ativo: boolean) => Promise<void>;
  numeroConectado: (ligado: boolean) => Promise<unknown>;
  resumoDaSenha: string;
}

export function testesDoExpedienteNoMister(h: ArreioDoExpediente): void {
  describe('o dia de quem fecha de madrugada (o expediente)', () => {
    const { db, q, numero, entrada, ferramentas, pessoa } = h;
    /** A rede: o bar que fecha às 2h e o café que fecha às 18h. */
    const C = randomUUID();
    let bar = '';
    let cafe = '';
    let telDona = '';
    let telGerenteDoCafe = '';
    const D = somarDias(hojeISO(), -3);
    const D1 = somarDias(D, 1);
    const semana = (abre: string, fecha: string) => JSON.stringify([0, 1, 2, 3, 4, 5, 6].map((dia) => ({ dia, abre, fecha, ativo: true })));
    const emSP = (dia: string, hhmm: string) => new Date(`${dia}T${hhmm}:00-03:00`);
    const venda = (loja: string, dia: string, hhmm: string, total: number) =>
      q(
        `insert into comanda (tenant_id, unidade_id, status, total, forma, aberta_em, fechada_em) values ($1, $2, 'fechada', $3, 'dinheiro', $4::timestamptz - interval '10 minutes', $4::timestamptz)`,
        [C, loja, total, emSP(dia, hhmm).toISOString()],
      );
    const caixa = async (loja: string, origem: string, abriu: Date, fechou: Date | null): Promise<string> =>
      (
        await q(
          `insert into caixa_sessao (tenant_id, unidade_id, origem, status, aberta_em, fechada_em, valor_abertura) values ($1, $2, $3, $4, $5, $6, 0) returning id::text as id`,
          [C, loja, origem, fechou ? 'fechada' : 'aberta', abriu.toISOString(), fechou?.toISOString() ?? null],
        )
      )[0].id;
    const escopo = async (nome: string, tel: string) => (await ferramentas.escopo(C, pessoa[nome], tel))!;

    const pedidos: { quem: string; pergunta: string }[] = [];
    const agente = {
      responder: async (e: any, _memoria: unknown, pergunta: string) => {
        pedidos.push({ quem: e.colaboradorId, pergunta });
        return { texto: 'Resumo pronto', motivo: null, trilha: { ferramentas: [] }, resultados: [] };
      },
    } as any;
    const config = new MisterRelatoriosConfigService(db, h.auditoria);
    const relatorios = new MisterRelatoriosService(db, config, agente, ferramentas, numero, entrada);
    const marcar = (hora: string) => config.salvar(h.usuario('expDona', C), { relatorios: [{ tipo: 'resumo_dia', ligado: true, hora }] });
    const as = (dia: string, hhmm: string) => relatorios.volta(emSP(dia, hhmm), [C]);
    const nada = { devidos: 0, feitos: 0, enviados: 0, naoEnviados: 0, convites: 0 };
    const feitos = () => q(`select to_char(referencia, 'YYYY-MM-DD') as dia, colaborador_id::text as quem, situacao from mister_relatorio where tenant_id = $1 order by referencia, quem`, [C]);

    beforeAll(async () => {
      await q(`insert into empresa (id, nome) values ($1, 'teste expediente no Mister')`, [C]);
      const loja = async (nome: string, abre: string, fecha: string) => {
        const [{ id }] = await q(`insert into unidade (tenant_id, nome, timezone) values ($1, $2, 'America/Sao_Paulo') returning id::text as id`, [C, nome]);
        await q(`insert into cardapio_config (tenant_id, unidade_id, token, horarios) values ($1, $2, $3, $4::jsonb)`, [C, id, `exp-${randomUUID()}`, semana(abre, fecha)]);
        return id as string;
      };
      bar = await loja('Bar', '19:00', '02:00');
      cafe = await loja('Cafe', '08:00', '18:00');
      const funcao = async (cat: string) => (await q(`insert into funcao (tenant_id, nome, categoria) values ($1, $2, $3) returning id::text as id`, [C, `F ${cat}`, cat]))[0].id as string;
      const presidente = await funcao('presidente');
      const gerente = await funcao('gerente');
      for (const [chave, nome, loja, f] of [
        ['expDona', 'Dora Lima', null, presidente],
        ['expGerente', 'Gil Souza', cafe, gerente],
      ] as const)
        [{ id: pessoa[chave] }] = await q(`insert into colaborador (tenant_id, nome, unidade_id, funcao_id, senha_hash) values ($1, $2, $3, $4, $5) returning id::text as id`, [C, nome, loja, f, h.resumoDaSenha]);
      await h.modulo(C, true);
      await h.numeroConectado(true);
      telDona = h.telefone();
      telGerenteDoCafe = h.telefone();
      await h.ligar('expDona', telDona, C);
      await h.ligar('expGerente', telGerenteDoCafe, C, 'gerente');

      // A noite de D no bar: quatro vendas, duas depois da meia-noite, e três caixas, com a troca de turno às 23h17. No dia seguinte, não abriu.
      for (const [dia, hora, total] of [
        [D, '20:00', 100],
        [D, '23:50', 50],
        [D1, '00:30', 30],
        [D1, '02:10', 20],
      ] as const)
        await venda(bar, dia, hora, total);
      await caixa(bar, 'pdv', emSP(D, '18:54'), emSP(D, '23:17'));
      await caixa(bar, 'delivery', emSP(D, '19:05'), emSP(D1, '02:24'));
      // O café, de dia, nos dois dias.
      await venda(cafe, D, '09:00', 7);
      await venda(cafe, D1, '10:00', 11);
      await caixa(cafe, 'pdv', emSP(D, '07:50'), emSP(D, '18:10'));
    });
    beforeEach(async () => {
      await q(`delete from mister_relatorio where tenant_id = $1`, [C]);
      await q(`delete from mister_preferencia where tenant_id = $1`, [C]);
      await q(`delete from caixa_sessao where tenant_id = $1 and obs = 'ultimo'`, [C]);
      pedidos.length = 0;
      numero.pedidos.length = 0;
    });
    afterAll(async () => {
      for (const t of ['mister_relatorio', 'mister_relatorio_regra', 'mister_preferencia', 'mister_vinculo', 'caixa_sessao', 'comanda', 'cardapio_config']) await q(`delete from ${t} where tenant_id = $1`, [C]);
    });
    /** O terceiro caixa do bar: o que fecha a noite. */
    const ultimoCaixa = async (fechou: Date | null) => {
      const id = await caixa(bar, 'pdv', emSP(D, '23:40'), fechou);
      await q(`update caixa_sessao set obs = 'ultimo' where id = $1`, [id]);
      return id;
    };

    it('o resumo, as vendas e o gráfico do dia trazem a noite inteira; o dia seguinte, sem expediente, traz zero', async () => {
      await ultimoCaixa(emSP(D1, '03:31'));
      const e = await escopo('expDona', telDona);
      const noBar = { loja: 'Bar' };
      const dia: any = (await ferramentas.executar(e, 'resumo_do_dia', { ...noBar, dia: D })).dados;
      expect(dia).toMatchObject({ numeroDeVendas: 4, faturamento: 200, ticketMedio: 50 });
      expect(dia.comoContaODia).toContain('das 6h às 6h do dia seguinte');
      // Os caixas um a um, na ordem em que abriram, sem nome de ninguém.
      expect(dia.caixasDoDia).toMatchObject({ turnos: 3, primeiroAbriu: expect.stringContaining('18:54'), ultimoFechou: expect.stringContaining('03:31') });
      expect(dia.caixasDoDia.cadaUm.map((c: any) => [c.caixa, c.abriu.slice(-5), c.fechou.slice(-5)])).toEqual([
        ['balcão', '18:54', '23:17'],
        ['delivery', '19:05', '02:24'],
        ['balcão', '23:40', '03:31'],
      ]);
      const seguinte: any = (await ferramentas.executar(e, 'resumo_do_dia', { ...noBar, dia: D1 })).dados;
      expect(seguinte).toMatchObject({ numeroDeVendas: 0, faturamento: 0, caixasDoDia: { turnos: 0 } });

      const vendas: any = (await ferramentas.executar(e, 'vendas_do_periodo', { ...noBar, de: D, ate: D1 })).dados;
      expect(vendas).toMatchObject({ numeroDeVendas: 4, faturamento: 200 });
      expect(vendas.porDia.map((x: any) => x.vendas)).toEqual([4]);
      expect(vendas.porHora.map((x: any) => x.hora)).toEqual(['20h', '23h', '00h', '02h']);
      const caixas: any = (await ferramentas.executar(e, 'caixas_e_sangrias', { ...noBar, de: D, ate: D })).dados;
      expect(caixas.turnosAbertosNoPeriodo.total).toBe(3);
    });

    it('a loja que fecha no mesmo dia segue no calendário, com o número do Painel e sem aviso nenhum', async () => {
      const e = await escopo('expGerente', telGerenteDoCafe);
      const dia: any = (await ferramentas.executar({ ...e, permissoes: { ...e.permissoes, dashboard: true, relatorios_vendas: true }, verValores: true }, 'resumo_do_dia', { dia: D })).dados;
      expect(dia).toMatchObject({ numeroDeVendas: 1, faturamento: 7 });
      expect(dia).not.toHaveProperty('comoContaODia');
      const bloco = ferramentas.conversa(e, await ferramentas.diasDaLoja(e));
      expect(bloco.expediente).toBeNull();
      const daDona = await escopo('expDona', telDona);
      expect(ferramentas.conversa(daDona, await ferramentas.diasDaLoja(daDona)).expediente).toEqual({ hoje: expect.stringMatching(/^\d\d\/\d\d$/), ontem: expect.stringMatching(/^\d\d\/\d\d$/) });
    });

    it('a regra da pessoa sobre a venda do dia não zera à meia-noite: a mesma linha até as 6h', async () => {
      const e = await escopo('expDona', telDona);
      const regras = Object.assign(Object.create(MisterRegrasService.prototype), { db, dashboard: new DashboardService(db) });
      const as22 = (await regras.vendas(C, { ...e, presa: bar }, { dia: D, hora: '22:00' }))[0];
      const a1h = (await regras.vendas(C, { ...e, presa: bar }, { dia: D1, hora: '01:00' }))[0];
      expect(a1h).toMatchObject({ id: as22.id, campos: { vendas: 4, faturamento: 200 } });
      expect(a1h.rotulo).toContain(`Vendas da noite de ${D.slice(8, 10)}/${D.slice(5, 7)} até 01:00`);
      const doCafe = (await regras.vendas(C, { ...e, presa: cafe }, { dia: D1, hora: '01:00' }))[0];
      expect(doCafe).toMatchObject({ id: expect.stringContaining(D1), campos: { vendas: 1, faturamento: 11 } });
    });

    it('o resumo marcado para a meia-noite espera o último caixa fechar, conta a noite que passou e sai uma vez', async () => {
      await marcar('00:00');
      const ultimo = await ultimoCaixa(null);
      // No meio do movimento do bar: só o gerente do café, que fechou às 18h, recebe o dele.
      expect(await as(D1, '00:05')).toMatchObject({ feitos: 1, enviados: 1 });
      expect(pedidos.map((p) => p.quem)).toEqual([pessoa.expGerente]);
      expect(await as(D1, '03:30')).toEqual(nada);
      await q(`update caixa_sessao set status = 'fechada', fechada_em = $2 where id = $1`, [ultimo, emSP(D1, '03:31').toISOString()]);
      expect(await as(D1, '03:40')).toEqual(nada); // pode ser só a troca de turno
      expect(await as(D1, '03:55')).toMatchObject({ enviados: 1 });
      expect(await as(D1, '04:00')).toMatchObject({ feitos: 0 });
      const daDona = (await feitos()).filter((f) => f.quem === pessoa.expDona);
      expect(daDona).toEqual([{ dia: D, quem: pessoa.expDona, situacao: 'enviado' }]);
      const [pergunta] = pedidos.filter((p) => p.quem === pessoa.expDona);
      expect(pergunta.pergunta).toContain(`o meu resumo do expediente de ${D.slice(8, 10)}/${D.slice(5, 7)} (${D})`);
      expect(pergunta.pergunta).toContain('não some o dia seguinte');
    });

    it('o dia em que a loja não abriu não tem resumo, e a IA não é chamada', async () => {
      // Dois dias depois da noite de D, nem o bar nem o café abriram: nada para a dona (o expediente) nem para o gerente (o calendário).
      await marcar('00:00');
      await ultimoCaixa(emSP(D1, '03:31'));
      const depoisDoFechado = somarDias(D, 3);
      for (const hora of ['00:05', '02:55', '06:05', '09:10']) await as(depoisDoFechado, hora);
      expect(await feitos()).toEqual([]);
      expect(pedidos).toEqual([]);
      // A mesma volta, com um caixa aberto naquele dia: sai.
      await q(`update caixa_sessao set obs = 'ultimo' where id = $1`, [await caixa(cafe, 'pdv', emSP(somarDias(D, 2), '08:00'), emSP(somarDias(D, 2), '18:00'))]);
      await as(depoisDoFechado, '00:10');
      expect((await feitos()).map((f) => f.quem).sort()).toEqual([pessoa.expDona, pessoa.expGerente].sort());
    });

    it('o caixa esquecido aberto segura só até as 9h; o horário de ficar quieto empurra a entrega, não o período', async () => {
      await marcar('00:00');
      const ultimo = await ultimoCaixa(null);
      await as(D1, '08:55');
      expect(pedidos.filter((p) => p.quem === pessoa.expDona)).toEqual([]);
      await as(D1, '09:05');
      expect(pedidos.filter((p) => p.quem === pessoa.expDona)).toHaveLength(1);

      await q(`delete from mister_relatorio where tenant_id = $1`, [C]);
      pedidos.length = 0;
      await q(`update caixa_sessao set status = 'fechada', fechada_em = $2 where id = $1`, [ultimo, emSP(D1, '03:31').toISOString()]);
      await q(`insert into mister_preferencia (tenant_id, colaborador_id, quieto_das, quieto_as) values ($1, $2, '22:00', '07:00')`, [C, pessoa.expDona]);
      await as(D1, '03:55');
      await as(D1, '06:55');
      expect(pedidos.filter((p) => p.quem === pessoa.expDona)).toEqual([]);
      await as(D1, '07:05');
      expect((await feitos()).filter((f) => f.quem === pessoa.expDona)).toEqual([{ dia: D, quem: pessoa.expDona, situacao: 'enviado' }]);
    });

    it('na mesma empresa, o gerente da loja que fecha às 18h recebe o dele na hora marcada, pelo dia do calendário', async () => {
      await marcar('23:30');
      await ultimoCaixa(emSP(D1, '03:31'));
      expect(await as(D, '23:35')).toMatchObject({ enviados: 1 });
      expect(await feitos()).toEqual([{ dia: D, quem: pessoa.expGerente, situacao: 'enviado' }]);
      expect(pedidos[0].pergunta).toContain(`o meu resumo do dia ${D.slice(8, 10)}/${D.slice(5, 7)}`);
      await as(D1, '03:55');
      expect((await feitos()).map((f) => f.quem).sort()).toEqual([pessoa.expGerente, pessoa.expDona].sort());
    });
  });
}
