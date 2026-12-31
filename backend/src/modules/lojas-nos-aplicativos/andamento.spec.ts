import type { Aplicativo, Assunto } from './achado';
import type { AchadoLido } from './achados-guardados';
import { andamentoDaLinha, andamentoDoAchado, resultadoDe, type DoResultado } from './andamento';
import type { EnvioLido } from './fatos-da-loja';
import { chaveDoEnvio, type AppDeEntrega } from './perceber';

// "FEITO" SÓ COM A RESPOSTA DO APLICATIVO: o que a tela diz enquanto espera, quando ele confirma e quando recusa.

const iso = (hhmm: string): string => new Date(`2027-01-11T${hhmm}:00-03:00`).toISOString();
const MIN = 60_000;
let n = 0;
const achado = (assunto: Assunto, aplicativo: Aplicativo, a: Partial<AchadoLido> = {}): AchadoLido => ({
  id: `a${++n}`, lojaId: 'l1', aplicativo, assunto, alvo: 'p1', produtoId: assunto === 'loja_fechada' ? null : 'p1', situacao: 'aberto', visto: {}, leituraEm: iso('11:08'), abertoEm: iso('11:05'),
  quietoAte: null, quietoEm: null, mudeiEm: null, acao: null, acaoEm: null, acaoHaMs: null, resolvidoEm: null, quemDisse: { id: null, nome: null }, pedidoEm: null, quemPediu: { id: null, nome: null }, ...a,
});
const envio = (app: AppDeEntrega, oQue: 'pausa' | 'preco' | 'foto', e: Partial<EnvioLido>): [string, EnvioLido] => [chaveDoEnvio(app, 'p1', oQue), { indo: false, foi: false, em: iso('11:10'), haMs: 5_000, frase: null, ...e }];
const envios = (...e: [string, EnvioLido][]) => new Map(e);
const RESOLVIDO = { situacao: 'resolvido' as const, resolvidoEm: iso('11:10') };
const resultado = (lidos: AchadoLido[], d: Partial<DoResultado> = {}) => {
  const { como, frase, acompanhar } = resultadoDe(lidos, { envios: envios(), ...d });
  return [como, frase, acompanhar.length] as const;
};

describe('o pedido que ainda não teve resposta', () => {
  it('abrir a loja: espera dois minutos, depois diz que não abriu, e em meia hora o pedido não diz mais nada', () => {
    const abrir = (acaoHaMs: number, app: Aplicativo = 'ifood') => andamentoDoAchado(achado('loja_fechada', app, { acao: 'abrir', acaoEm: iso('11:09'), acaoHaMs }), envios());
    expect(abrir(5_000)).toEqual({ como: 'indo', frase: 'Pedi para abrir. Esperando a resposta do iFood.' });
    expect(abrir(2 * MIN)).toEqual({ como: 'nao_deu', frase: 'O iFood ainda mostra a loja fechada. Confira se o programa do iFood está aberto no computador da loja.' });
    expect(abrir(2 * MIN, '99food')!.frase).toBe('A 99 ainda mostra a loja fechada. Confira no aplicativo da 99.');
    expect(abrir(30 * MIN)).toBeNull();
  });
  it('a TV: espera cinco minutos', () => {
    const tv = (acaoHaMs: number | null) => andamentoDoAchado(achado('tv', 'regemboard', { acao: acaoHaMs === null ? null : 'tirar_da_tv', acaoHaMs }), envios());
    expect([tv(null), tv(4 * MIN)?.como, tv(5 * MIN)?.como, tv(31 * MIN)]).toEqual([null, 'indo', 'nao_deu', null]);
  });
  it('o produto: vale o que a fila do aplicativo diz, e a recusa de ontem não vale mais', () => {
    const no99 = (e: Partial<EnvioLido>) => andamentoDoAchado(achado('sem_estoque', '99food'), envios(envio('99food', 'pausa', e)));
    expect(no99({ indo: true })).toEqual({ como: 'indo', frase: 'Mandado. Esperando a resposta da 99.' });
    expect(no99({ frase: 'A 99 não tem um item com o código deste produto.' })).toEqual({ como: 'nao_deu', frase: 'A 99 não tem um item com o código deste produto.' });
    expect(no99({ haMs: 25 * 60 * MIN })).toBeNull();
    expect(no99({ foi: true })).toBeNull();
    // O envio de outra coisa do mesmo produto não conta.
    expect(andamentoDoAchado(achado('sem_estoque', '99food'), envios(envio('99food', 'preco', { indo: true })))).toBeNull();
    expect(andamentoDoAchado(achado('sem_estoque', '99food', { situacao: 'proposito' }), envios(envio('99food', 'pausa', { indo: true })))).toBeNull();
  });
  it('a frase da recusa de um preço, que pode trazer o valor, não vai a quem não vê valor', () => {
    const [a, m] = [achado('preco', '99food'), envios(envio('99food', 'preco', { frase: 'A 99 recusou R$ 46,90.' }))];
    expect(andamentoDoAchado(a, m)!.frase).toContain('R$');
    expect(andamentoDoAchado(a, m, true)).toEqual({ como: 'nao_deu', frase: 'A 99 não aceitou a mudança.' });
  });
  it('numa linha com vários lugares, a recusa aparece antes da espera', () => {
    const g = [achado('sem_estoque', 'ifood'), achado('sem_estoque', '99food')];
    expect(andamentoDaLinha(g, envios(envio('ifood', 'pausa', { indo: true }), envio('99food', 'pausa', { frase: 'Recusou.' })))).toEqual({ como: 'nao_deu', frase: 'Recusou.' });
    expect(andamentoDaLinha(g, envios())).toBeNull();
  });
});

describe('no que deu', () => {
  it('a loja aberta diz a hora em que o aplicativo confirmou; fechada por outro motivo, não diz que abriu', () => {
    const a = achado('loja_fechada', 'ifood', RESOLVIDO);
    expect(resultado([a], { lidoEm: { ifood: iso('11:12') } })).toEqual(['feito', 'Aberta. O iFood confirmou às 11:12.', 0]);
    expect(resultado([a])).toEqual(['feito', 'Está certo agora.', 0]);
  });
  it('o produto: só o lugar que respondeu entra na frase', () => {
    const m = envios(envio('ifood', 'pausa', { foi: true }), envio('99food', 'pausa', { foi: true }));
    const nos = (assunto: Assunto, ...apps: Aplicativo[]) => apps.map((x) => achado(assunto, x, RESOLVIDO));
    expect(resultado(nos('sem_estoque', 'ifood', '99food'), { envios: m })[1]).toBe('Pausado no iFood e na 99.');
    expect(resultado(nos('fora_de_venda', 'ifood', 'regemboard'), { envios: m })[1]).toBe('Pausado no iFood. A TV já mostra esgotado.');
    expect(resultado(nos('tv', 'regemboard'))[1]).toBe('A TV já mostra esgotado.');
    expect(resultado(nos('voltou', 'ifood', '99food', 'gogem'), { envios: m })[1]).toBe('Religado no iFood, na 99 e no totem.');
    expect(resultado(nos('voltou', 'ifood', 'gogem'), { envios: m, doTotem: 'Guardado no Regem. O totem pega na próxima leitura, em até 5 min.' })[1]).toBe(
      'Religado no iFood. Guardado no Regem. O totem pega na próxima leitura, em até 5 min.',
    );
    // Ficou certo sem nenhum pedido daqui ter sido respondido.
    expect(resultado(nos('sem_estoque', 'ifood'))).toEqual(['feito', 'Está certo agora.', 0]);
  });
  it('enquanto um lugar não responde, a tela continua perguntando por todos', () => {
    const g = [achado('sem_estoque', 'ifood', RESOLVIDO), achado('sem_estoque', '99food')];
    expect(resultado(g, { envios: envios(envio('ifood', 'pausa', { foi: true }), envio('99food', 'pausa', { indo: true })) })).toEqual(['indo', 'Mandado. Esperando a resposta da 99.', 2]);
  });
  it('um lugar foi e o outro recusou: diz os dois', () => {
    const g = [achado('sem_estoque', 'ifood', RESOLVIDO), achado('sem_estoque', '99food')];
    expect(resultado(g, { envios: envios(envio('ifood', 'pausa', { foi: true }), envio('99food', 'pausa', { frase: 'A 99 não aceitou a mudança.' })) })).toEqual(['nao_deu', 'Pausado no iFood. A 99 não aceitou a mudança.', 0]);
    expect(resultado(g, { envios: envios(envio('ifood', 'pausa', { foi: true })), recusas: new Map([[g[1].id, 'Não está ligada.']]) })).toEqual(['nao_deu', 'Pausado no iFood. Não está ligada.', 0]);
  });
  it('a recusa dita na hora não espera o outro lugar responder', () => {
    const g = [achado('foto', 'ifood'), achado('foto', '99food')];
    expect(resultado(g, { envios: envios(envio('99food', 'foto', { indo: true })), recusas: new Map([[g[0].id, 'A foto é pequena.']]) })).toEqual(['nao_deu', 'A foto é pequena. Mandado. Esperando a resposta da 99.', 0]);
  });
  it('o preço: "li de novo" só com a leitura de depois; ainda diferente, não é feito', () => {
    const m = envios(envio('99food', 'preco', { foi: true, em: iso('11:12') }));
    const a = achado('preco', '99food', RESOLVIDO);
    expect(resultado([a], { envios: m, leuDeNovo: true })[1]).toBe('Acertado. Li de novo na 99, e está certo.');
    expect(resultado([a], { envios: m })[1]).toBe('Acertado. A 99 confirmou às 11:12.');
    expect(resultado([achado('preco', '99food')], { envios: m, leuDeNovo: true })).toEqual(['nao_deu', 'A 99 respondeu, e ainda mostra como estava. Confiro de novo na próxima leitura.', 0]);
    expect(resultado([achado('preco', '99food')])).toEqual(['nao_deu', 'Ainda está como antes na 99.', 0]);
  });
  it('a foto que o iFood aceitou ainda leva horas para aparecer', () => {
    const g = [achado('foto', 'ifood', { situacao: 'mudei', mudeiEm: iso('11:10') }), achado('foto', '99food', RESOLVIDO)];
    expect(resultado(g)[1]).toBe('Foto mandada. O iFood e a 99 podem levar algumas horas para mostrar.');
  });
});
