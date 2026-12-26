import { randomUUID } from 'node:crypto';
import { medidasQueValem, type LinhaDaMedida, relogioDaLoja, type TipoDeEquipamento } from './cozinha-contas';
import { AJUSTES_DE_FABRICA, type DecisaoGravada, type EquipamentoDaLoja, type Esfriamento, type RetratoDaCozinha, type RotinaGravada } from './cozinha-dados';
import { avisosDaCozinha, lerRefDoAviso, proximaMudanca, quemRespondeu } from './cozinha-pedidos';

// O que as telas do KDS mostram das medidas, só com contas: do retrato da loja sai a lista do que espera alguém agora.

const SP = relogioDaLoja('America/Sao_Paulo');
/** "2027-01-19 10:40" no relógio da loja. */
const ms = (quando: string): number => SP.instante(quando.slice(0, 10), quando.slice(11));
const MOLHOS = '11111111-1111-4111-8111-111111111111';
const BALCAO = '22222222-2222-4222-8222-222222222222';
const ESTROGONOFE = '33333333-3333-4333-8333-333333333333';
const RAFAEL = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', nome: 'Rafael Souza' };
const MARINA = { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', nome: 'Marina Lopes' };

type Quem = { id: string; nome: string };
const medida = (quando: string, valor: number, p: Partial<LinhaDaMedida> = {}, quem: Quem = RAFAEL): LinhaDaMedida => ({
  id: randomUUID(),
  em: ms(quando),
  gravadaEm: ms(quando),
  valor,
  limite: { valor: 5, exclui: true },
  fora: valor >= 5,
  quemId: quem.id,
  quem: quem.nome,
  corrigeId: null,
  motivo: null,
  ...p,
});

interface NaLoja {
  id?: string;
  nome?: string;
  tipo?: TipoDeEquipamento;
  horas?: string[];
  emUso?: boolean;
  medidas?: LinhaDaMedida[];
}
const equipamento = (e: NaLoja): EquipamentoDaLoja => {
  const id = e.id ?? MOLHOS;
  const rotina: RotinaGravada = {
    id: `rotina-${id}`,
    aparelhoId: id,
    desde: ms('2027-01-01 00:00'),
    horas: e.horas ?? ['10:00', '17:00'],
    limite: null,
    folgas: [],
    horasProprias: null,
    limiteProprio: null,
    servicoDe: null,
    servicoAte: null,
  };
  return { id, nome: e.nome ?? 'Geladeira dos molhos', tipo: e.tipo ?? 'frio', emUso: e.emUso ?? true, versao: '1', versoes: [rotina], rotina, medidas: medidasQueValem(e.medidas ?? []) };
};
const retrato = (quando: string, equipamentos: NaLoja[], ajustes: Partial<RetratoDaCozinha['ajustes']> = {}): RetratoDaCozinha => {
  const agora = ms(quando);
  return {
    loja: { id: 'loja', nome: 'Loja Centro', fuso: 'America/Sao_Paulo' },
    uf: 'RJ',
    relogio: SP,
    agora,
    hoje: SP.dia(agora),
    ajustes: { ...AJUSTES_DE_FABRICA, ligada: true, ...ajustes },
    semana: { entrega: null, retirada: null } as unknown as RetratoDaCozinha['semana'],
    dias: new Map(),
    de: agora - 8 * 86_400_000,
    ate: agora + 1,
    equipamentos: equipamentos.map(equipamento),
  };
};
const decisao = (quando: string, p: Partial<DecisaoGravada>, quem: Quem = MARINA): DecisaoGravada => ({
  id: randomUUID(),
  aparelhoId: MOLHOS,
  esfriamentoId: null,
  medidaId: null,
  destino: null,
  nota: null,
  quemId: quem.id,
  quem: quem.nome,
  em: ms(quando),
  ...p,
});
const titulos = (r: RetratoDaCozinha, esfriando: Esfriamento[] = [], decisoes: DecisaoGravada[] = []) =>
  avisosDaCozinha(r, esfriando, decisoes).map((a) => `${a.titulo} [${a.prioridade}]`);

describe('a hora de medir chegou', () => {
  it('pede às 10:00, e não antes; o mesmo pedido continua até alguém medir ou a hora seguinte chegar', () => {
    expect(avisosDaCozinha(retrato('2027-01-19 09:59', [{}]), [], [])).toEqual([]);
    const [pedido, ...mais] = avisosDaCozinha(retrato('2027-01-19 10:00', [{}]), [], []);
    expect(mais).toEqual([]);
    expect(pedido).toMatchObject({ titulo: 'Medir: Geladeira dos molhos', detalhe: 'Medida das 10:00. Tem de ficar: abaixo de 5 °C.', prioridade: 'info' });
    expect(avisosDaCozinha(retrato('2027-01-19 16:59', [{}]), [], [])).toEqual([pedido]);
    const [seguinte] = avisosDaCozinha(retrato('2027-01-19 17:00', [{}]), [], []);
    expect(seguinte.detalhe).toContain('Medida das 17:00');
    expect(seguinte.id).not.toBe(pedido.id);
  });

  it('quem mediu até 30 minutos antes já respondeu; depois da medida, nada mais é pedido', () => {
    expect(titulos(retrato('2027-01-19 10:00', [{ medidas: [medida('2027-01-19 09:40', 3.8)] }]))).toEqual([]);
    expect(titulos(retrato('2027-01-19 10:06', [{ medidas: [medida('2027-01-19 10:05', 3.8)] }]))).toEqual([]);
    // Quem mediu às 11:20 não fecha o branco das 10:00, mas ninguém precisa medir de novo por isso.
    expect(titulos(retrato('2027-01-19 11:21', [{ medidas: [medida('2027-01-19 11:20', 3.8)] }]))).toEqual([]);
  });

  it('a rotina desligada e o equipamento fora de uso não pedem nada', () => {
    expect(titulos(retrato('2027-01-19 10:00', [{}], { ligada: false }))).toEqual([]);
    expect(titulos(retrato('2027-01-19 10:00', [{ emUso: false }]))).toEqual([]);
  });

  it('os dois lados falam do mesmo pedido: o id sai do equipamento, do dia e da hora', () => {
    const daqui = avisosDaCozinha(retrato('2027-01-19 10:00', [{}]), [], [])[0].id;
    const deLa = avisosDaCozinha(retrato('2027-01-19 10:31', [{}]), [], [])[0].id;
    expect(deLa).toBe(daqui);
    expect(avisosDaCozinha(retrato('2027-01-20 10:00', [{}]), [], [])[0].id).not.toBe(daqui);
    expect(avisosDaCozinha(retrato('2027-01-19 10:00', [{ id: BALCAO }]), [], [])[0].id).not.toBe(daqui);
  });
});

describe('saiu da faixa', () => {
  const fora = medida('2027-01-19 10:05', 8.4);

  it('avisa as outras telas na hora, e pede outra medida 30 minutos depois', () => {
    const [aviso, ...mais] = avisosDaCozinha(retrato('2027-01-19 10:06', [{ medidas: [fora] }]), [], []);
    expect(mais).toEqual([]);
    expect(aviso).toMatchObject({ titulo: 'Fora da faixa: Geladeira dos molhos', detalhe: '8,4 °C, às 10:05. Tem de ficar: abaixo de 5 °C.', prioridade: 'alta' });
    expect(titulos(retrato('2027-01-19 10:34', [{ medidas: [fora] }]))).toEqual(['Fora da faixa: Geladeira dos molhos [alta]']);
    const depois = avisosDaCozinha(retrato('2027-01-19 10:35', [{ medidas: [fora] }]), [], []);
    expect(depois.map((a) => a.titulo)).toEqual(['Fora da faixa: Geladeira dos molhos', 'Medir de novo: Geladeira dos molhos']);
    expect(depois[1].detalhe).toBe('Às 10:05, estava em 8,4 °C. Tem de ficar: abaixo de 5 °C.');
  });

  it('separei e descartei valem para a vez inteira; "segue em uso", até a medida seguinte', () => {
    const outra = medida('2027-01-19 10:36', 9.1);
    const doMeio = (destino: DecisaoGravada['destino']) => decisao('2027-01-19 10:20', { medidaId: fora.id, destino });
    const as1040 = (medidas: LinhaDaMedida[], d: DecisaoGravada[]) => titulos(retrato('2027-01-19 10:40', [{ medidas }]), [], d);
    expect(as1040([fora], [doMeio('separei')])).toEqual(['Medir de novo: Geladeira dos molhos [info]']);
    expect(as1040([fora, outra], [doMeio('descartei')])).toEqual([]);
    expect(as1040([fora, outra], [doMeio('segue')])).toEqual(['Fora da faixa: Geladeira dos molhos [alta]']);
    // Escrever o que fez no equipamento não diz nada da comida.
    expect(as1040([fora], [decisao('2027-01-19 10:20', { medidaId: fora.id, nota: 'Porta mal fechada' })])).toContain('Fora da faixa: Geladeira dos molhos [alta]');
  });

  it('um pedido só por equipamento: a hora marcada que chega troca o "de novo" que ninguém fez', () => {
    const as1659 = avisosDaCozinha(retrato('2027-01-19 16:59', [{ medidas: [fora] }]), [], []);
    const as1700 = avisosDaCozinha(retrato('2027-01-19 17:00', [{ medidas: [fora] }]), [], []);
    for (const lista of [as1659, as1700]) expect(lista.map((a) => a.titulo)).toEqual(['Fora da faixa: Geladeira dos molhos', 'Medir de novo: Geladeira dos molhos']);
    expect(as1700[0]).toEqual(as1659[0]);
    expect(as1700[1].id).not.toBe(as1659[1].id);
  });

  it('o que atravessou a noite volta a tocar para quem abre a loja', () => {
    const [ontem, deNovo] = avisosDaCozinha(retrato('2027-01-19 23:00', [{ medidas: [medida('2027-01-19 17:05', 8.4, { id: fora.id })] }]), [], []);
    const [hoje, deNovoHoje] = avisosDaCozinha(retrato('2027-01-20 08:00', [{ medidas: [medida('2027-01-19 17:05', 8.4, { id: fora.id })] }]), [], []);
    expect(hoje.detalhe).toBe('8,4 °C, ontem, às 17:05. Tem de ficar: abaixo de 5 °C.');
    expect([hoje.id === ontem.id, deNovoHoje.id === deNovo.id]).toEqual([false, false]);
  });
});

describe('quem respondeu', () => {
  const refDe = (r: RetratoDaCozinha, i = 0, esfriando: Esfriamento[] = []) => lerRefDoAviso(avisosDaCozinha(r, esfriando, [])[i].ref)!;

  it('a medida responde ao pedido da hora, também a feita um pouco antes; a de outro equipamento, não', () => {
    const ref = refDe(retrato('2027-01-19 10:00', [{}]));
    const depois = (medidas: LinhaDaMedida[]) => quemRespondeu(ref, retrato('2027-01-19 10:12', [{ medidas }]), [], []);
    expect(depois([medida('2027-01-19 10:11', 3.8)])).toEqual({ em: ms('2027-01-19 10:11'), por: RAFAEL });
    expect(depois([medida('2027-01-19 09:45', 3.8)])).toEqual({ em: ms('2027-01-19 09:45'), por: RAFAEL });
    expect(depois([medida('2027-01-19 08:00', 3.8)])).toBeNull();
    expect(quemRespondeu(ref, retrato('2027-01-19 10:12', [{ id: BALCAO, medidas: [medida('2027-01-19 10:11', 3.8)] }]), [], [])).toBeNull();
  });

  it('o "fora da faixa" sai com a medida seguinte, com a correção dela ou com o que se fez da comida', () => {
    const fora = medida('2027-01-19 10:05', 8.4);
    const ref = refDe(retrato('2027-01-19 10:06', [{ medidas: [fora] }]));
    const as = (quando: string, medidas: LinhaDaMedida[], d: DecisaoGravada[] = []) => quemRespondeu(ref, retrato(quando, [{ medidas }]), [], d);
    expect(as('2027-01-19 10:20', [fora])).toBeNull();
    expect(as('2027-01-19 10:40', [fora, medida('2027-01-19 10:36', 4.1, {}, MARINA)])).toEqual({ em: ms('2027-01-19 10:36'), por: MARINA });
    // Anotaram 8,4 e eram 3,8: a correção entra na hora da medida, mas respondeu ao aviso às 10:09.
    const correcao = medida('2027-01-19 10:05', 3.8, { corrigeId: fora.id, gravadaEm: ms('2027-01-19 10:09'), motivo: 'Li errado' }, MARINA);
    expect(as('2027-01-19 10:10', [fora, correcao])).toEqual({ em: ms('2027-01-19 10:09'), por: MARINA });
    const separei = decisao('2027-01-19 10:12', { medidaId: fora.id, destino: 'separei' });
    expect(as('2027-01-19 10:13', [fora], [separei])).toEqual({ em: ms('2027-01-19 10:12'), por: MARINA });
    expect(as('2027-01-19 10:13', [fora], [decisao('2027-01-19 10:12', { medidaId: fora.id, nota: 'Fechei a porta' })])).toBeNull();
    // A decisão feita do outro lado, com o relógio dele um minuto atrás, é da medida que abriu o aviso: responde a ele.
    const doOutroLado = decisao('2027-01-19 10:04', { medidaId: fora.id, destino: 'separei' });
    expect(as('2027-01-19 10:13', [fora], [doOutroLado])).toEqual({ em: ms('2027-01-19 10:05') + 1, por: MARINA });
    // A decisão de antes, de outra medida, não.
    expect(as('2027-01-19 10:13', [medida('2027-01-18 17:00', 7), fora], [decisao('2027-01-18 17:05', { medidaId: randomUUID(), destino: 'separei' })])).toBeNull();
  });

  it('a correção de uma medida antiga não responde ao pedido de agora', () => {
    const deManha = medida('2027-01-19 10:05', 3.8);
    const ref = refDe(retrato('2027-01-19 17:00', [{ medidas: [deManha] }]));
    const correcao = medida('2027-01-19 10:05', 4.1, { corrigeId: deManha.id, gravadaEm: ms('2027-01-19 17:02'), motivo: 'Li errado' });
    expect(quemRespondeu(ref, retrato('2027-01-19 17:03', [{ medidas: [deManha, correcao] }]), [], [])).toBeNull();
  });

  it('o que não é um aviso daqui não se lê', () => {
    for (const ref of [null, '', 'farol:123', 'medir:aparelho:nada:1', `medir:aparelho:${MOLHOS}`, `medir:cadastro:${MOLHOS}:1`]) expect(lerRefDoAviso(ref)).toBeNull();
    expect(lerRefDoAviso(`passou:esfriamento:${ESTROGONOFE}:1800000000000`)).toEqual({ espera: 'passou', alvo: 'esfriamento', id: ESTROGONOFE, desde: 1_800_000_000_000 });
  });
});

describe('a comida que está esfriando', () => {
  /** Saiu do fogo às 09:20: tem de chegar a 10 °C até as 11:20. */
  const estrogonofe = (medidas: LinhaDaMedida[] = [], decisoes: DecisaoGravada[] = []): Esfriamento => ({
    id: ESTROGONOFE,
    nome: 'Estrogonofe',
    saiuEm: ms('2027-01-19 09:20'),
    alvo: 10,
    minutos: 120,
    porId: RAFAEL.id,
    por: RAFAEL.nome,
    medidas: medidasQueValem(medidas),
    decisoes,
  });
  const as = (quando: string, x = estrogonofe()) => avisosDaCozinha(retrato(quando, []), [x], []);

  it('pede a medida quando faltam 30 e quando faltam 10 minutos', () => {
    expect(as('2027-01-19 10:49')).toEqual([]);
    const [a30] = as('2027-01-19 10:50');
    expect(a30).toMatchObject({ titulo: 'Medir: Estrogonofe', detalhe: 'Tem de chegar a 10 °C até as 11:20.', prioridade: 'alta' });
    expect(as('2027-01-19 11:09')).toEqual([a30]);
    expect(as('2027-01-19 11:10')[0].id).not.toBe(a30.id);
  });

  it('quem mediu há pouco não é chamado; quem mediu cedo demais, é', () => {
    expect(as('2027-01-19 10:50', estrogonofe([medida('2027-01-19 10:41', 24)]))).toEqual([]);
    expect(as('2027-01-19 10:50', estrogonofe([medida('2027-01-19 10:20', 27)]))).toHaveLength(1);
    expect(as('2027-01-19 11:10', estrogonofe([medida('2027-01-19 10:52', 16)]))).toHaveLength(1);
    expect(as('2027-01-19 11:10', estrogonofe([medida('2027-01-19 10:52', 9.5)]))).toEqual([]);
  });

  it('passou do tempo: um aviso por dia de trabalho, até alguém dizer o que fez', () => {
    const [passou] = as('2027-01-19 11:21');
    expect(passou).toMatchObject({
      titulo: 'Passou do tempo de esfriar: Estrogonofe',
      detalhe: 'Não chegou a 10 °C até as 11:20. Falta dizer o que foi feito com a comida.',
      prioridade: 'alta',
    });
    expect(as('2027-01-20 02:00')[0].id).toBe(passou.id);
    expect(as('2027-01-20 08:00')[0].id).not.toBe(passou.id);
    const ref = lerRefDoAviso(passou.ref)!;
    const quem = (x: Esfriamento) => quemRespondeu(ref, retrato('2027-01-19 11:40', []), [x], []);
    const semHora = { aparelhoId: null, esfriamentoId: ESTROGONOFE };
    expect(quem(estrogonofe([medida('2027-01-19 11:30', 14)]))).toBeNull();
    expect(quem(estrogonofe([], [decisao('2027-01-19 11:35', { ...semHora, destino: 'descartei' })]))).toEqual({ em: ms('2027-01-19 11:35'), por: MARINA });
    // A medida das 11:18 ficou guardada no aparelho sem rede e só subiu às 11:33: esfriou a tempo.
    const atrasada = medida('2027-01-19 11:18', 9.6, { gravadaEm: ms('2027-01-19 11:33') });
    expect(quem(estrogonofe([atrasada]))).toEqual({ em: ms('2027-01-19 11:33'), por: RAFAEL });
  });

  it('o que mais aperta vem primeiro', () => {
    const fora = medida('2027-01-19 10:05', 8.4);
    const r = retrato('2027-01-19 11:12', [{ medidas: [fora] }, { id: BALCAO, nome: 'Freezer da batata', tipo: 'gelo' }]);
    expect(titulos(r, [estrogonofe()])).toEqual([
      'Fora da faixa: Geladeira dos molhos [alta]',
      'Medir: Estrogonofe [alta]',
      'Medir de novo: Geladeira dos molhos [info]',
      'Medir: Freezer da batata [info]',
    ]);
  });
});

describe('quando olhar de novo', () => {
  const quando = (r: RetratoDaCozinha, esfriando: Esfriamento[] = []) => {
    const em = proximaMudanca(r, esfriando);
    return `${SP.dia(em)} ${SP.hora(em)}`;
  };

  it('a próxima hora de medir, a de medir de novo, o que esfria e a virada do turno', () => {
    expect(quando(retrato('2027-01-19 09:00', [{}]))).toBe('2027-01-19 10:00');
    expect(quando(retrato('2027-01-19 10:06', [{ medidas: [medida('2027-01-19 10:05', 8.4)] }]))).toBe('2027-01-19 10:35');
    expect(quando(retrato('2027-01-19 18:00', [{ medidas: [medida('2027-01-19 17:05', 3.8)] }]))).toBe('2027-01-20 05:00');
    expect(quando(retrato('2027-01-19 23:59', []))).toBe('2027-01-20 05:00');
    expect(quando(retrato('2027-01-20 02:00', []))).toBe('2027-01-20 05:00');
    const x: Esfriamento = { id: ESTROGONOFE, nome: 'Estrogonofe', saiuEm: ms('2027-01-19 11:00'), alvo: 10, minutos: 120, porId: null, por: null, medidas: [], decisoes: [] };
    expect(quando(retrato('2027-01-19 11:05', [{ medidas: [medida('2027-01-19 10:05', 3.8)] }]), [x])).toBe('2027-01-19 12:30');
    expect(quando(retrato('2027-01-19 12:51', []), [x])).toBe('2027-01-19 13:00');
  });
});
