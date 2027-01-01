import type { ContaDoItem } from './conta-do-preparo';
import type { AoVivo } from './lista-do-preparo';
import { podeAcabar, ritmoDosDias, vaiAcabar, type RitmoLido } from './vai-acabar';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A HORA EM QUE UM ITEM ACABA: só com o ritmo medido nesta loja e com o saldo conhecido. Tudo inventado.

const HOJE = '2027-01-15';
const DIAS = ['2026-12-25', '2027-01-01', '2027-01-08'];
/** Minutos desde a virada, às 6h. */
const pos = (hora: string): number => (Number(hora.slice(0, 2)) * 60 + Number(hora.slice(3)) - 360 + 1440) % 1440;

/** Cem pedidos por dia, um por minuto e meio, das 18:00 às 20:30. */
const porMinuto = (abre: string, minutos: number, dias = DIAS): RitmoLido => (ate) => {
  const chegou = Math.min(1, Math.max(0, (pos(ate) - pos(abre)) / minutos));
  return new Map(dias.map((d) => [d, { ate: Math.round(chegou * 100), total: 100 }]));
};
const item = (o: Partial<ContaDoItem> = {}): ContaDoItem =>
  ({
    id: 'batata', fichaId: 'f', nome: 'Batata', unidade: 'kg', passo: 1, rendeEm: 'kg', conta: 'oferece', folgaDeFabrica: 10, pelaReceita: false, tempo: { base: 15, cada: 2.5, ordens: 3 }, previsao: null, emTesteAte: null,
    parecidos: DIAS.map((dia) => ({ dia, fora: null })), ...o,
  }) as any;
const vivo = (tem: number | undefined, saiu: number, ordens: any[] = []): AoVivo =>
  ({ hoje: HOJE, ajuste: { folga: null }, dito: new Map(), saldos: new Map(tem === undefined ? [] : [['batata', tem]]), saiuHoje: new Map([['batata', saiu]]), ordens: new Map([['f', ordens]]) }) as any;
const ritmo = ritmoDosDias(porMinuto('18:00', 300));

describe('vai acabar às…', () => {
  it('pelo ritmo da loja: 12 kg em 40% da noite, e 6 kg que sobram duram mais 20%', () => {
    // Das 18:00 às 23:00. Às 20:00 chegaram 40% dos pedidos.
    const a = vaiAcabar(item(), vivo(6, 12), ritmo, pos('20:00'))!;
    expect(a).toMatchObject({ acabaAs: '21:00', emMin: 60, tem: 6, porHora: 6, vistas: 0 });
    // No dia inteiro sairiam 30 kg, mais 10% de folga: 33, menos os 12 que saíram e os 6 que há.
    expect([a.fazer, a.prontoAs]).toEqual([15, '20:55']);
  });

  it('a noite que passa da meia-noite é a mesma noite', () => {
    const tarde = ritmoDosDias(porMinuto('22:00', 420));
    const a = vaiAcabar(item(), vivo(5, 20), tarde, pos('01:30'))!;
    expect(a).toMatchObject({ acabaAs: '02:25', emMin: 55 });
  });

  it.each<[string, ContaDoItem, AoVivo, string]>([
    ['sem saber quanto tem', item(), vivo(undefined, 12), '20:00'],
    ['com o saldo negativo, que ninguém conferiu', item(), vivo(-3, 12), '20:00'],
    ['sem nada ter saído hoje', item(), vivo(6, 0), '20:00'],
    ['já acabou', item(), vivo(0, 12), '20:00'],
    ['com uma ordem a caminho', item(), vivo(6, 12, [{ status: 'em_producao', planejada: 10, produzida: 0 }]), '20:00'],
    ['com só dois dias parecidos', item({ parecidos: DIAS.slice(1).map((dia) => ({ dia, fora: null })) as any }), vivo(6, 12), '20:00'],
    ['com um dos três fora da conta', item({ parecidos: DIAS.map((dia, k) => ({ dia, fora: k ? null : { tipo: 'chuva' } })) as any }), vivo(6, 12), '20:00'],
    ['no começo da noite, com menos de um quinto dos pedidos', item(), vivo(6, 5), '18:50'],
    ['quando dura até quase o último pedido', item(), vivo(18, 12), '20:00'],
    ['quando ainda faltam mais de três horas', item(), vivo(38, 12), '19:05'],
  ])('%s, não há hora', (_, i, v, hora) => {
    expect(vaiAcabar(i, v, ritmo, pos(hora))).toBeNull();
  });

  it('o dia que acabou cedo teve os mesmos pedidos, e serve; o que os dias não têm no ritmo, não', () => {
    const acabou = item({ parecidos: DIAS.map((dia, k) => ({ dia, fora: k ? null : { tipo: 'acabou' } })) as any });
    expect(podeAcabar(acabou, vivo(6, 12))).toBe(true);
    expect(vaiAcabar(acabou, vivo(6, 12), ritmo, pos('20:00'))?.acabaAs).toBe('21:00');
    expect(vaiAcabar(item(), vivo(6, 12), ritmoDosDias(porMinuto('18:00', 300, DIAS.slice(1))), pos('20:00'))).toBeNull();
  });

  it('o item que só se mostra tem a hora, sem quantidade nem ordem', () => {
    expect(vaiAcabar(item({ conta: 'vivo' }), vivo(6, 12), ritmo, pos('20:00'))).toMatchObject({ acabaAs: '21:00', fazer: null, prontoAs: null });
    // A receita rende noutra unidade: a ordem se abre à mão.
    expect(vaiAcabar(item({ passo: null }), vivo(6, 12), ritmo, pos('20:00'))).toMatchObject({ acabaAs: '21:00', fazer: null });
  });

  it('sem o tempo medido, não promete a que horas fica pronto', () => {
    expect(vaiAcabar(item({ tempo: null }), vivo(6, 12), ritmo, pos('20:00'))).toMatchObject({ fazer: 15, prontoAs: null });
  });
});
