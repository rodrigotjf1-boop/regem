import { MONTAGEM, OsTreinos } from '../treino-equipe/os-treinos.teste-spec';
import { onde, type BancoDoSalao, type Conta, type QuemMexe } from './banco-do-salao.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PORTÃO DA FASE ST5: um mês de contas da Loja Centro, de 21/12/2026 a 18/01/2027, escrito num caderno. Ao lado de cada conta está o que a pessoa que conferiu à mão
// anotou: a cobrança errada e quanto saiu a mais, em centavos, ou nada. O Regem tem de achar as mesmas, nas mesmas contas e com a mesma soma, sem uma a mais nem a menos.
// O veredito é escrito à mão de propósito: calculá-lo aqui seria conferir a conta com ela mesma.

type Item = 'costela' | 'agua' | 'chope' | 'couvert' | 'multa' | 'minima';
type Tipo = 'balcao' | 'couvert' | 'multa' | 'minima' | 'precos';
type Linha = [item: Item, quantos: number, preco: number];
type Veredito = Partial<Record<Tipo, number>>;
/** O dia e a hora da loja, como está no papel, as linhas, o que há de especial, e o que quem conferiu anotou. */
type Anotada = [quando: string, linhas: Linha[], conta: Conta, veredito: Veredito];

const mesa = (n: string, o: Conta = {}): Conta => ({ mesa: n, minutos: 80, ...o });
const balcao = (o: Conta = {}): Conta => ({ ...o });

/** As duas noites com show do mês. Nas outras, o couvert não se cobra. */
export const NOITES_COM_SHOW = ['2027-01-09', '2027-01-16'] as const;

/** A lista da porta: a costela a R$ 79,00 até a foto nova, de 11/01, que traz R$ 89,00. */
export const O_CADERNO: readonly Anotada[] = [
  // ── a semana do Natal: o cardápio ainda com o preço da porta
  ['2026-12-21 12:40', [['costela', 1, 79], ['agua', 2, 6]], mesa('3', { taxa: 10 }), {}],
  ['2026-12-21 20:15', [['costela', 1, 79]], balcao(), {}],
  ['2026-12-22 21:05', [['costela', 1, 79], ['agua', 1, 6]], balcao({ taxa: 10 }), { balcao: 850 }],
  ['2026-12-23 22:30', [['chope', 4, 12]], mesa('8', { taxa: 10 }), {}],
  ['2026-12-26 23:50', [['costela', 2, 79], ['couvert', 2, 12]], mesa('5', { taxa: 10 }), { couvert: 2400 }],
  ['2026-12-27 00:40', [['couvert', 3, 12], ['chope', 3, 12]], mesa('9'), { couvert: 3600 }], // a madrugada ainda é a noite do dia 26
  ['2026-12-27 13:20', [['agua', 1, 6]], balcao(), {}],
  ['2026-12-28 19:30', [['chope', 2, 12]], balcao({ taxa: 10, consumo: 'local' }), {}], // comeu no salão
  ['2026-12-29 20:00', [['costela', 1, 79]], mesa('2', { status: 'cancelada', taxa: 10 }), {}],
  ['2026-12-30 21:45', [['multa', 1, 100], ['chope', 2, 12]], mesa('7'), { multa: 10000 }],
  // ── o ano-novo: sem show, e a casa cobrou consumação mínima na porta
  ['2026-12-31 23:10', [['minima', 4, 50]], mesa('1'), { minima: 20000 }],
  ['2027-01-01 01:30', [['minima', 2, 50], ['couvert', 2, 12]], mesa('4'), { minima: 10000, couvert: 2400 }], // uma conta, duas cobranças
  ['2027-01-02 21:00', [['costela', 1, 69]], mesa('3'), {}], // promoção: cobra menos que a porta
  // ── o cardápio subiu no dia 4, e a foto da porta ficou com o de antes
  ['2027-01-04 20:10', [['costela', 1, 89]], mesa('6', { taxa: 10 }), { precos: 1000 }],
  ['2027-01-05 21:20', [['costela', 3, 89], ['agua', 3, 6]], mesa('2'), { precos: 3000 }],
  ['2027-01-06 19:40', [['costela', 1, 89]], balcao({ taxa: 10 }), { balcao: 890, precos: 1000 }],
  ['2027-01-07 20:30', [['costela', 1, 89]], balcao({ taxa: 10, totem: true }), { precos: 1000 }], // o totem não é o caixa; o preço da porta vale para ele também
  ['2027-01-08 22:10', [['chope', 1, 12]], balcao({ taxa: 10, minutos: 45 }), {}], // aberta 45 minutos antes: comanda, não venda de balcão
  // ── a primeira noite de show
  ['2027-01-09 22:00', [['couvert', 2, 12], ['costela', 1, 89]], mesa('4', { taxa: 10 }), { precos: 1000 }],
  ['2027-01-10 00:20', [['couvert', 5, 12]], mesa('8'), {}],
  ['2027-01-10 20:20', [['couvert', 1, 12]], mesa('5'), { couvert: 1200 }], // no domingo já não havia show
  // ── a foto nova da porta, no dia 11, às 12:00
  ['2027-01-11 11:30', [['costela', 1, 89]], mesa('1'), { precos: 1000 }],
  ['2027-01-11 13:00', [['costela', 2, 89]], mesa('1'), {}],
  ['2027-01-12 21:10', [['chope', 6, 12]], balcao({ taxa: 12 }), { balcao: 864 }],
  ['2027-01-13 20:50', [['multa', 1, 100]], mesa('9', { taxa: 10 }), { multa: 10000 }],
  ['2027-01-14 19:15', [['costela', 1, 89], ['agua', 1, 6]], mesa('6', { taxa: 10 }), {}],
  // ── a segunda
  ['2027-01-16 23:30', [['couvert', 4, 12], ['chope', 4, 12]], mesa('7', { taxa: 10 }), {}],
  ['2027-01-17 02:15', [['couvert', 2, 12]], mesa('3'), {}],
  ['2027-01-18 21:00', [['agua', 1, 6]], balcao({ taxa: 10 }), { balcao: 60 }],
];
/** O que quem conferiu somou no fim da página, tipo por tipo: quantas contas e quanto. */
export const NO_FIM_DA_PAGINA: Record<Tipo, [contas: number, centavos: number]> = {
  balcao: [4, 2664], couvert: [4, 9600], multa: [2, 20000], minima: [2, 30000], precos: [6, 8000],
};

/** Põe o mês do caderno no banco. Devolve o id de cada conta, na ordem dele. */
export async function oMesDoCaderno(banco: BancoDoSalao, quem: QuemMexe): Promise<string[]> {
  const { T, centro } = banco;
  const produto = (nome: string, preco: number) => banco.novo('produto', { tenant_id: T, nome, tipo: 'produzido', preco_venda: preco });
  const item: Record<Item, string> = {
    costela: await produto('Costela no bafo', 89), agua: await produto('Água', 6), chope: await produto('Chope', 12), couvert: await produto('Couvert artístico', 12),
    multa: await produto('Multa comanda perdida', 100), minima: await produto('Consumação mínima', 50),
  };
  await banco.contar(quem.gerente, centro);
  const g = quem.gerente;
  const { lojas } = (await banco.porta.asCobrancas(g, onde(g), {})) as any;
  await banco.porta.marcarItens(g, onde(g), { lojaId: centro.id, versao: lojas[0].versao, itens: [[item.couvert, 'couvert'], [item.multa, 'multa'], [item.minima, 'minima']].map(([id, tipo]) => ({ id, tipo })) });
  for (const dia of NOITES_COM_SHOW) await banco.show(g, centro, dia);
  for (const [preco, dia, hora] of [[7900, '2026-12-10', '12:00'], [8900, '2027-01-11', '12:00']] as const) {
    const em = new Date(`${dia}T${hora}:00-03:00`).toISOString();
    await banco.novo('cardapio_papel', { tenant_id: T, tipo: 'porta', chave: 'porta', opcoes: '{}', precos: JSON.stringify([{ c: `p:${item.costela}`, n: 'Costela no bafo', p: [preco] }]), criado_em: em });
    const foto = await banco.foto(g, centro, 'preco', dia);
    await banco.q('update salao_placa_foto set criado_em = $2 where id = $1', [foto, em]);
  }
  const ids: string[] = [];
  for (const [quando, linhas, o] of O_CADERNO)
    ids.push(await banco.conta({ ...o, em: new Date(`${quando.replace(' ', 'T')}:00-03:00`).toISOString(), linhas: linhas.map(([i, n, p]) => [item[i], n, p]) as Conta['linhas'] }));
  return ids;
}

export function provaDoPortao(banco: BancoDoSalao): void {
  describe('o portão: um mês de contas, conferido à mão', () => {
    it('as mesmas cobranças, nas mesmas contas e com a mesma soma, e as contas ficam como estavam', async () => {
      const quem = await banco.quemMexe();
      const ids = await oMesDoCaderno(banco, quem);
      const retrato = () => banco.q(`select md5(string_agg(c::text, '|' order by c.id)) as h from comanda c where c.tenant_id = $1`, [banco.T]);
      const antes = await retrato();

      const doCaderno = O_CADERNO.flatMap(([, , , v], i) => Object.keys(v).map((tipo) => `${tipo} ${ids[i]}`)).sort();
      const aba: any = await banco.porta.asCobrancas(quem.presidente, onde(quem.presidente), {});
      const achadas = aba.cobrancas.filter((c: any) => c.situacao === 'conferir');
      expect(aba.cobrancas).toHaveLength(achadas.length);
      expect(achadas.flatMap((c: any) => c.contas.map((x: any) => `${c.tipo} ${x.id}`)).sort()).toEqual(doCaderno);
      for (const [tipo, [contas, centavos]] of Object.entries(NO_FIM_DA_PAGINA)) {
        const doTipo = achadas.filter((c: any) => c.tipo === tipo);
        expect([tipo, doTipo.reduce((s: number, c: any) => s + c.totalDeContas, 0), doTipo.reduce((s: number, c: any) => s + c.aMais, 0)]).toEqual([tipo, contas, centavos]);
      }
      // O caderno fecha com ele mesmo: a soma do pé da página é a das linhas.
      for (const [tipo, [contas, centavos]] of Object.entries(NO_FIM_DA_PAGINA) as [Tipo, [number, number]][]) {
        const linhas = O_CADERNO.flatMap(([, , , v]) => (v[tipo] === undefined ? [] : [v[tipo]!]));
        expect([tipo, linhas.length, linhas.reduce((s, v) => s + v, 0)]).toEqual([tipo, contas, centavos]);
      }
      // Couvert: um caso por noite, e a madrugada é da noite de antes.
      expect(achadas.filter((c: any) => c.tipo === 'couvert').map((c: any) => [c.dia, c.aMais]).sort()).toEqual([['2026-12-26', 6000], ['2026-12-31', 2400], ['2027-01-10', 1200]]);
      // A conta com duas cobranças entra uma vez na soma das contas.
      expect(aba.lojas.find((l: any) => l.nome === 'Loja Centro').resumo).toEqual({ casos: achadas.length, contas: new Set(doCaderno.map((x) => x.split(' ')[1])).size, aMais: 70264 });
      expect(await retrato()).toEqual(antes);
    });
  });

  describe('o portão: nenhuma aula fora do turno', () => {
    const antes = process.env.TREINO_DA_EQUIPE;
    beforeAll(() => void (process.env.TREINO_DA_EQUIPE = '1'));
    afterAll(() => {
      if (antes === undefined) delete process.env.TREINO_DA_EQUIPE;
      else process.env.TREINO_DA_EQUIPE = antes;
    });

    it('quatro dias, de meia em meia hora e nas viradas de cada turno: a aula só está no celular de quem está trabalhando', async () => {
      const t = new OsTreinos(banco);
      t.ligar();
      const quem = await banco.quemMexe();
      const { T, centro } = banco;
      /** A escala da semana, como está na parede. Com `fora`, a pessoa está na grade e não trabalha. */
      const NA_PAREDE: Record<string, { dia: string; de: string; ate: string; fora?: 'falta' | 'folga' | 'afastada' }[]> = {
        Duda: [{ dia: '2027-01-19', de: '10:00', ate: '18:00' }, { dia: '2027-01-20', de: '10:00', ate: '18:00', fora: 'folga' }, { dia: '2027-01-21', de: '10:00', ate: '18:00' }],
        Nina: [{ dia: '2027-01-19', de: '16:00', ate: '23:00' }, { dia: '2027-01-21', de: '16:00', ate: '23:00', fora: 'falta' }],
        Beto: [{ dia: '2027-01-20', de: '19:00', ate: '02:00' }, { dia: '2027-01-21', de: '19:00', ate: '02:00' }],
        Rita: [{ dia: '2027-01-19', de: '10:00', ate: '18:00', fora: 'afastada' }, { dia: '2027-01-20', de: '10:00', ate: '18:00', fora: 'afastada' }],
        Téo: [], // na equipe, fora da escala
      };
      const instante = (dia: string, hora: string) => new Date(`${dia}T${hora}:00-03:00`).getTime();
      const pessoas: { nome: string; id: string; trabalha: [number, number][] }[] = [];
      const viradas: number[] = [];
      for (const [nome, turnos] of Object.entries(NA_PAREDE)) {
        const id = await banco.pessoa(T, nome, centro);
        const trabalha: [number, number][] = [];
        for (const { dia, de, ate, fora } of turnos) {
          await banco.naEscala(id, centro, dia, de, ate, fora === 'falta' ? 'falta' : undefined);
          if (fora === 'folga') await banco.novo('dia_especial', { tenant_id: T, data: dia, tipo: 'folga', nome: 'Folga', colaborador_id: id });
          const [a, b] = [instante(dia, de), instante(dia, ate) + (ate < de ? 86_400_000 : 0)];
          viradas.push(a, b);
          if (!fora) trabalha.push([a, b]);
        }
        if (nome === 'Rita') await banco.novo('ponto_afastamento', { tenant_id: T, colaborador_id: id, primeiro_dia: '2027-01-19', dias: 2 });
        pessoas.push({ nome, id, trabalha });
      }
      await t.noAr(quem.gerente, 'guia', await t.guia(MONTAGEM), pessoas.map((p) => p.id));

      const MIN = 60_000;
      const quando = new Set(viradas.flatMap((v) => [v - MIN, v, v + 4 * MIN, v + 5 * MIN]));
      for (let x = instante('2027-01-19', '11:00'); x <= instante('2027-01-22', '12:00'); x += 30 * MIN) quando.add(x);
      const fora: string[] = [];
      const faltou: string[] = [];
      let vistas = 0;
      for (const x of [...quando].filter((v) => v >= instante('2027-01-19', '10:41')).sort((a, b) => a - b)) {
        jest.setSystemTime(new Date(x));
        for (const p of pessoas) {
          const chegou = (await t.dela(p.id)).length > 0;
          const noTurno = p.trabalha.some(([a, b]) => x >= a && x < b);
          if (chegou) vistas++;
          if (chegou && !noTurno) fora.push(`${p.nome} ${new Date(x).toISOString()}`);
          // Cinco minutos depois de começar, ela já está lá, até o turno acabar.
          if (!chegou && p.trabalha.some(([a, b]) => x >= a + 5 * MIN && x < b)) faltou.push(`${p.nome} ${new Date(x).toISOString()}`);
        }
      }
      expect([fora, faltou]).toEqual([[], []]);
      expect(vistas).toBeGreaterThan(60);
    });
  });
}
