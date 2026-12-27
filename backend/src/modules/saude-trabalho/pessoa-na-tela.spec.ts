import { contaDaPessoa, mesmaPeca, type OQueVale } from './contas-da-saude';
import { doDesenho, EQUIPE_DO_DESENHO, exame, HOJE_DO_DESENHO as HOJE, peca, treino, V_DO_DESENHO, type PessoaDoDesenho } from './equipe-do-desenho.teste-spec';
import {
  diasDaMudanca, diasQueValem, esperaPorEla, gavetaDaPessoa, gavetaDeQuemSaiu, linhaDaPessoa, pecasParaEntregar, tiposDeExame, type Botao, type GavetaDaPessoa, type OQueAGavetaUsa,
} from './pessoa-na-tela';
import { AJUSTE_DE_FABRICA, DE_FABRICA, PECAS_DE_ALGUNS } from './regras-da-saude';
import type { EntregaLida, ExameLido, FuncaoLida, PessoaLida, QuemSaiu, TreinoLido } from './saude-trabalho.leitura';

/* eslint-disable @typescript-eslint/no-explicit-any */

// UMA PESSOA NA TELA, sem banco: a linha da lista e a gaveta das pessoas do desenho, o que cada diálogo já abre escolhido e o que só a
// própria pessoa confirma.

const EM = new Date('2027-01-22T15:00:00Z');
const loja = (l: PessoaDoDesenho['loja'], hoje = HOJE): any => ({ id: l, nome: l === 'centro' ? 'Loja Centro' : 'Loja Norte', hoje, feriados: new Map(), feriadosDaCidade: false });

type Resto = Partial<Omit<PessoaLida, 'p' | 'conta' | 'loja'>>;
/** A pessoa como a leitura do banco a entrega, a partir da do desenho. */
function lida(p: PessoaDoDesenho, resto: Resto = {}, v: OQueVale = V_DO_DESENHO): PessoaLida {
  const exames = resto.exames ?? p.exames.map((e, i): ExameLido => ({ ...e, id: `${p.id}-e${i}`, deOnde: 'aqui', por: 'Presidente', em: EM }));
  const treinos =
    resto.treinos ??
    p.treinos.map((t, i): TreinoLido => ({
      id: `${p.id}-t${i}`, treino: t.treino, como: t.treino === 'extintor' ? 'leitura' : 'pratica', dia: t.dia, ensinou: t.treino === 'extintor' ? null : 'Rafael',
      licao: t.treino === 'extintor' ? 1 : null, ordem: t.ordem, por: 'Marina', em: EM, confirmadoEm: t.confirmado ? new Date(`${t.dia}T15:00:00Z`) : null,
      confirmadoComo: t.confirmado ? 'celular' : null, papel: null,
    }));
  const entregas =
    resto.entregas ??
    p.pecas.map((x, i): EntregaLida => ({
      id: `${p.id}-p${i}`, peca: x.peca, chave: mesmaPeca(x.peca), protecao: true, ca: '12345', dia: x.dia, quantidade: 1, trocaMotivo: null, trocar: x.trocar, por: 'Marina', em: EM,
      confirmadoEm: x.confirmada ? EM : null, confirmadoComo: x.confirmada ? 'celular' : null, papel: null,
    }));
  return {
    p, conta: contaDaPessoa(p, v), loja: loja(p.loja, v.hoje), fuso: 'America/Sao_Paulo', nivel: 'execucao', funcaoId: `f-${p.funcao}`, temTelefone: true, voltouDe: null, sai: null,
    mudanca: p.mudanca ? { id: `${p.id}-m`, dia: p.mudanca.dia, funcaoId: 'f-nova', por: 'Presidente', em: EM } : null, marcacao: null, versao: 'v', ...resto, exames, treinos, entregas,
  };
}
const FUNCOES = new Map<string, FuncaoLida>(
  [['f-nova', 'Chapeiro', 'cozinha'], ['f-Atendente', 'Atendente', 'salao'], ['f-sem', 'Barman', null]].map(([id, nome, grupo]) => [id!, { id: id!, nome: nome!, grupo: grupo as any, excluida: false }]),
);
const usa = (resto: Partial<OQueAGavetaUsa> = {}): OQueAGavetaUsa => ({
  v: V_DO_DESENHO, ajustes: { confirma: 'celular' }, funcoes: FUNCOES, uniforme: null, soLe: null, saidaNaRescisao: true, ...resto,
});
const gaveta = (id: string, resto: Resto = {}, u: Partial<OQueAGavetaUsa> = {}): GavetaDaPessoa => gavetaDaPessoa(lida(doDesenho(id), resto, u.v), usa(u));
const rotulos = (b: readonly Botao[]): string[] => b.map((x) => `${x.destaque ? '*' : ''}${x.rotulo}${x.alvo ? ` [${x.alvo}]` : ''}`);
const linhaDe = (g: GavetaDaPessoa, titulo: string): GavetaDaPessoa['treinos'][number] => [...g.treinos, ...g.equipamento].find((l) => l.titulo === titulo)!;
const dado = (g: GavetaDaPessoa, rotulo: string): [string, string | null] | undefined => {
  const d = g.exame.dados.find((x) => x.rotulo === rotulo);
  return d && [d.valor, d.sub];
};

describe('a linha da lista', () => {
  const linha = (id: string): unknown[] => {
    const l = linhaDaPessoa(lida(doDesenho(id)), V_DO_DESENHO);
    return [l.selo.texto, l.frase, l.exame.vale, l.exame.ultimo, l.treinos, l.equipamento];
  };

  it('diz o exame, os treinos, o equipamento e o que pede, como no desenho', () => {
    expect(linha('caique')).toEqual(['Exame antes', 'Antes de voltar, quinta, 25/02', '02/10/2027', 'Último: 02/10/2026', 'Extintor', 'Confirmou os 3']);
    expect(linha('nilo')).toEqual(['Vence logo', 'Exame: faltam 15 dias', '10/03/2027', 'Último: 10/03/2026', 'Extintor', 'Confirmou os 3']);
    expect(linha('ana')).toEqual(['Falta algo', 'Trocar: luva de aço', '19/08/2027', 'Último: 19/08/2026', 'Extintor e moedor', 'Trocar 1 de 4']);
    expect(linha('luana')).toEqual(['Falta algo', 'Falta o treino do extintor e mais 1', '21/01/2028', 'Último: 21/01/2027', 'Falta o extintor', 'Confirmou 2 de 3']);
    expect(linha('bia')).toEqual(['Em dia', '', '03/11/2027', 'Último: 03/11/2026', 'Extintor', 'Confirmou os 3']);
  });

  it('sem a data ou sem o grupo, diz o que falta e não inventa uma validade', () => {
    const semData = linhaDaPessoa(lida({ ...doDesenho('bia'), exames: [] }), V_DO_DESENHO);
    expect(semData.exame).toEqual({ vale: 'Falta a data', data: false, ultimo: '' });
    const semGrupo = linhaDaPessoa(lida({ ...doDesenho('bia'), grupo: null, funcao: '' }), V_DO_DESENHO);
    expect(semGrupo).toMatchObject({ funcao: 'Sem função no cadastro', exame: { vale: 'Falta o grupo da função', data: false, ultimo: 'Último: 03/11/2026' } });
  });
});

describe('a gaveta', () => {
  it('quem vai voltar: o exame antes, desde quando está fora e quando volta, sem dizer por quê', () => {
    const g = gaveta('caique');
    expect(g.topo).toEqual({ tom: 'crit', titulo: 'Exame antes de voltar, na quinta, 25/02', texto: 'Foram 35 dias fora. Sem o exame, não ponha na escala.' });
    expect(dado(g, 'Fora desde')).toEqual(['Quinta, 21/01', 'Volta na quinta, 25/02. O motivo não fica aqui']);
    expect(dado(g, 'De quanto em quanto tempo')).toEqual(['Todo ano', 'Pelo caminho mais seguro, sem o programa de riscos, para cozinha e chapa']);
    expect(dado(g, 'O papel diz')).toEqual(['Pode trabalhar na função', null]);
    expect(rotulos(g.pe)).toEqual(['*Marcar o exame', 'Anotar o exame', 'Entregar equipamento', 'Vai mudar de função']);
    expect(g.dialogos!.exame.tipos.map((t) => t.tipo)).toEqual(['volta', 'rotina', 'mudanca', 'entrada']);
  });

  it('quem já voltou e fez o exame não mostra mais a ausência', () => {
    const p = { ...doDesenho('caique'), afastamentos: [{ primeiroDia: '2026-11-02', dias: 40 }], exames: [exame('2026-12-11', { grupo: 'cozinha', tipo: 'volta' })] };
    expect(dado(gavetaDaPessoa(lida(p), usa()), 'Fora desde')).toBeUndefined();
  });

  it('quem vai mudar de função: a mudança marcada, o diálogo que já abre com ela, e os meses do exame pela função nova', () => {
    const g = gaveta('igor');
    expect(g.exame.mudanca).toMatchObject({ titulo: 'Vai para a chapa', texto: 'Na segunda, 01/03. O exame é antes.' });
    expect(rotulos(g.exame.mudanca!.botoes)).toEqual(['Mudar o dia', 'Não vai mais mudar [mudanca/igor-m]']);
    expect(rotulos(g.pe)).not.toContain('Vai mudar de função');
    expect(g.dialogos!.mudanca).toMatchObject({ de: HOJE, ate: '2028-02-23', dia: '2027-03-01', funcaoId: 'f-nova' });
    expect(g.dialogos!.mudanca.funcoes).toEqual([{ id: 'f-nova', nome: 'Chapeiro', grupo: 'Cozinha e chapa' }, { id: 'f-sem', nome: 'Barman', grupo: null }]);
    // O dele é a cada 2 anos; o da função nova, todo ano.
    expect(g.dialogos!.exame.tipos.map((t) => [t.tipo, t.meses])).toEqual([['mudanca', 12], ['rotina', 24], ['volta', 24], ['entrada', 24]]);
  });

  it('quem não leu o extintor: mandar o texto ou anotar que alguém ensinou; mandado, diz quando', () => {
    const g = gaveta('luana');
    expect(linhaDe(g, 'Extintor e saída')).toMatchObject({ texto: 'Ainda não leu.', selo: null });
    expect(rotulos(linhaDe(g, 'Extintor e saída').botoes)).toEqual(['*Mandar', 'Alguém ensinou [extintor]']);
    const mandado: TreinoLido = {
      id: 'l1', treino: 'extintor', como: 'leitura', dia: null, ensinou: null, licao: 1, ordem: 90, por: 'Marina', em: EM, confirmadoEm: null, confirmadoComo: null, papel: null,
    };
    const depois = gaveta('luana', { treinos: [mandado] });
    expect(linhaDe(depois, 'Extintor e saída').texto).toBe('Para ler desde 22/01/2027. Ainda não leu.');
    expect(depois.esperando).toMatchObject({ quantos: 2, texto: '2 coisas esperam Luana confirmar no celular.' });
  });

  it('o que espera a pessoa: quem confirma é ela, e o botão só pede', () => {
    const g = gaveta('luana');
    expect(linhaDe(g, 'Bota antiderrapante')).toMatchObject({ texto: 'Entregue em 22/01/2027. CA 12345. Falta Luana confirmar.', selo: { tom: 'warn', texto: 'Falta confirmar' } });
    expect(rotulos(linhaDe(g, 'Bota antiderrapante').botoes)).toEqual(['*Pedir a confirmação', 'Precisa trocar [luana-p2]', 'Desfazer [entrega/luana-p2]']);
    expect(g.esperando).toMatchObject({ quantos: 1, texto: '1 coisa espera Luana confirmar no celular.', botao: { fazer: 'pedir' } });
    // Nenhum botão da gaveta confirma por ela.
    const todos = [...g.treinos, ...g.equipamento, ...g.exame.anotados].flatMap((l) => l.botoes).concat(g.pe).map((b) => b.fazer);
    expect(todos).not.toContain('confirmar');
    expect(gaveta('bia').esperando).toBeNull();
  });

  it('no ajuste "assina no papel", quem confirma é a foto; a leitura do extintor continua no celular', () => {
    const g = gaveta('luana', {}, { ajustes: { confirma: 'papel' } });
    expect(rotulos(linhaDe(g, 'Bota antiderrapante').botoes)).toEqual(['*Mandar a foto do papel [entrega/luana-p2]', 'Precisa trocar [luana-p2]', 'Desfazer [entrega/luana-p2]']);
    expect(g.esperando).toBeNull();
    const aLer: TreinoLido = { ...lida(doDesenho('bia')).treinos[0], id: 'l1', dia: null, confirmadoEm: null, confirmadoComo: null };
    expect(esperaPorEla({ treinos: [aLer], entregas: lida(doDesenho('luana')).entregas }, 'papel')).toMatchObject({ treinos: [{ id: 'l1' }], entregas: [] });
    expect(esperaPorEla({ treinos: [aLer], entregas: lida(doDesenho('luana')).entregas }, 'celular')).toMatchObject({ treinos: [{ id: 'l1' }], entregas: [{ id: 'luana-p2' }] });
  });

  it('a peça a trocar: o motivo, o dia, e a nova é o que a gaveta pede', () => {
    const g = gaveta('ana');
    expect(linhaDe(g, 'Luva de aço')).toMatchObject({ texto: 'Entregue em 28/10/2026. CA 12345. Furou em 20/02.', selo: { tom: 'warn', texto: 'Trocar' } });
    expect(rotulos(linhaDe(g, 'Luva de aço').botoes)).toEqual(['*Entregar a nova [Luva de aço]', 'Não precisa mais [ana-p3]', 'Desfazer [entrega/ana-p3]']);
    expect(rotulos(g.pe)).toEqual(['Anotar o exame', '*Entregar a nova [Luva de aço]', 'Vai mudar de função']);
    expect(g.dialogos!.entrega.pecas[0]).toEqual({ nome: 'Luva de aço', protecao: true, trocar: 'furou', ultima: '2026-10-28' });
    expect(g.dialogos!.entrega.pecas.find((x) => x.nome === 'Capacete')).toMatchObject({ trocar: null, ultima: null });
  });

  it('o treino da máquina: quem ensinou, até quando refazer, e o que vence é o que a gaveta pede', () => {
    const g = gaveta('rafael');
    expect(linhaDe(g, 'Moedor de carne')).toMatchObject({
      texto: 'Feito em 18/03/2026, com Rafael. Refazer até 18/03/2027. Confirmou em 18/03/2026.', selo: { tom: 'warn', texto: 'Faltam 23 dias' },
    });
    expect(rotulos(linhaDe(g, 'Moedor de carne').botoes)).toEqual(['*Registrar [moedor]', 'Guardar a foto da lista [treino/rafael-t1]', 'Desfazer [treino/rafael-t1]']);
    expect(rotulos(g.pe)[0]).toBe('*Registrar o treino [moedor]');
    const passou = gaveta('rafael', {}, { v: { ...V_DO_DESENHO, hoje: '2027-03-20' } });
    expect(linhaDe(passou, 'Moedor de carne').selo).toEqual({ tom: 'crit', texto: 'Venceu há 2 dias' });
  });

  it('a foto da lista: no celular ela só acompanha o treino; no papel, enquanto ninguém confirmou, ela é o que confirma', () => {
    const treinos = lida(doDesenho('rafael')).treinos.map((t) => ({ ...t, confirmadoEm: null, confirmadoComo: null }));
    const doMoedor = (confirma: 'celular' | 'papel') => rotulos(linhaDe(gaveta('rafael', { treinos }, { ajustes: { confirma } }), 'Moedor de carne').botoes);
    expect(doMoedor('celular')).toEqual(['*Pedir a confirmação', 'Registrar [moedor]', 'Guardar a foto da lista [treino/rafael-t1]', 'Desfazer [treino/rafael-t1]']);
    expect(doMoedor('papel')).toEqual(['*Mandar a foto do papel [treino/rafael-t1]', 'Registrar [moedor]', 'Desfazer [treino/rafael-t1]']);
  });

  it('sem data nenhuma, a gaveta pede a data; e quem nunca fez o exame já pode marcar', () => {
    const g = gavetaDaPessoa(lida({ ...doDesenho('bia'), exames: [] }), usa());
    expect(rotulos(g.pe)).toEqual(['*Anotar o exame', 'Marcar o exame', 'Entregar equipamento', 'Vai mudar de função']);
  });

  it('o treino que o grupo pede e ninguém registrou aparece; a máquina que ninguém pede, não', () => {
    const comMoedor: OQueVale = { ...V_DO_DESENHO, pede: { ...DE_FABRICA, cozinha: { ...DE_FABRICA.cozinha, treinos: ['extintor', 'moedor'] } } };
    const g = gavetaDaPessoa(lida(doDesenho('bia'), {}, comMoedor), usa({ v: comMoedor }));
    expect(g.treinos.map((l) => [l.titulo, l.texto])).toEqual([['Extintor e saída', 'Leu e confirmou em 04/11/2026.'], ['Moedor de carne', 'Falta fazer. É antes de usar.']]);
    expect(g.dialogos!.treino.treinos.map((t) => t.treino)).toEqual(['moedor', 'extintor', 'serra_fita', 'amaciador']);
    expect(gaveta('bia').treinos.map((l) => l.titulo)).toEqual(['Extintor e saída']);
    expect(linhaDe(gaveta('teo'), 'Moedor de carne')).toMatchObject({ texto: 'Usou no domingo, 21/02, sem o treino.', botoes: [{ fazer: 'treino', alvo: 'moedor', destaque: true }] });
  });

  it('os diálogos dizem como a pessoa confirma, pelo ajuste da empresa', () => {
    expect(gaveta('bia').dialogos!.confirma).toBe('celular');
    expect(gaveta('bia', {}, { ajustes: { confirma: 'papel' } }).dialogos!.confirma).toBe('papel');
  });

  it('o que falta entregar vem com o botão, e quem não tem grupo não ganha uma lista inventada', () => {
    const p = { ...doDesenho('bia'), pecas: [peca('Avental', '2026-11-04')] };
    const g = gavetaDaPessoa(lida(p), usa());
    expect(g.equipamento.map((l) => [l.titulo, l.texto])).toEqual([
      ['Avental', 'Entregue em 04/11/2026. CA 12345.'], ['Luva térmica', 'Falta entregar.'], ['Bota antiderrapante', 'Falta entregar.'],
    ]);
    const semGrupo = gavetaDaPessoa(lida({ ...doDesenho('bia'), pecas: [], grupo: null }), usa());
    expect(semGrupo.equipamento).toEqual([]);
    expect(dado(semGrupo, 'Vale até')).toEqual(['Falta dizer o grupo da função', null]);
  });

  it('cada exame anotado diz de onde veio e quem anotou; o da Contratação e o da rescisão não se desfazem aqui', () => {
    const base = lida(doDesenho('bia')).exames[0];
    const g = gaveta('bia', {
      exames: [
        { ...base, id: null, deOnde: 'contratacao', tipo: 'entrada', dia: '2025-11-03', por: null, em: null, ordem: 0 }, { ...base, id: 'novo', dia: '2026-11-03', tipo: null, pode: null },
      ],
    });
    expect(g.exame.anotados.map((l) => [l.titulo, l.texto, l.botoes.length])).toEqual([
      ['Exame', 'Terça, 03/11/2026. Anotado por Presidente em 22/01/2027.', 1],
      ['Exame de entrada', 'Segunda, 03/11/2025. O papel diz que pode trabalhar na função. Veio da Contratação.', 0],
    ]);
    // Quem veio da Contratação não anota outro de entrada aqui.
    expect(g.dialogos!.exame.tipos.map((t) => t.tipo)).toEqual(['rotina', 'volta', 'mudanca']);
  });

  it('o pedido à clínica aparece até alguém anotar o exame', () => {
    const marcacao = { numero: 12, exame: 'rotina' as const, paraODia: '2027-03-02', clinica: 'Clínica Exemplo', em: new Date('2027-02-22T15:00:00Z') };
    expect(dado(gaveta('nilo', { marcacao }), 'Pedido à clínica')).toEqual(['Para terça, 02/03', 'Clínica Exemplo, em 22/02/2027']);
    const feito = { ...doDesenho('nilo'), exames: [exame('2027-02-23', { grupo: 'moto' })] };
    expect(dado(gavetaDaPessoa(lida(feito, { marcacao }), usa()), 'Pedido à clínica')).toBeUndefined();
  });

  it('quem só lê vê a frase com o porquê, a foto já guardada e nenhum botão que grava', () => {
    const treinos = lida(doDesenho('rafael')).treinos.map((t) => ({ ...t, papel: t.treino === 'moedor' ? 'foto-1' : null }));
    const g = gaveta('rafael', { treinos }, { soLe: 'Só o presidente anota de quem é gerente.' });
    expect([g.soLe, g.pe, g.dialogos]).toEqual(['Só o presidente anota de quem é gerente.', [], null]);
    expect([...g.treinos, ...g.equipamento, ...g.exame.anotados].flatMap((l) => l.botoes)).toEqual([{ fazer: 'ver_papel', rotulo: 'Ver a foto da lista', alvo: 'foto-1', destaque: false }]);
  });

  it('nenhuma frase da equipe do desenho sai com um buraco, um travessão ou uma palavra de sistema', () => {
    for (const p of EQUIPE_DO_DESENHO) {
      const textos = JSON.stringify([linhaDaPessoa(lida(p), V_DO_DESENHO), gavetaDaPessoa(lida(p), usa())]);
      expect(textos).not.toMatch(/[—–]|undefined|NaN|\[object|\.\.|\. \.| {2}/);
    }
  });
});

describe('o que cada diálogo oferece', () => {
  it('as peças: a que falta trocar, a que falta entregar, as do grupo, as de alguns, as dos outros e as do uniforme, sem repetir', () => {
    const uniforme = { pecas: [{ nome: 'Camisa', quantidade: 2, valorCentavos: 4500 }, { nome: 'avental', quantidade: 1, valorCentavos: 3000 }] };
    const p = { ...doDesenho('ana'), pecas: doDesenho('ana').pecas.filter((x) => x.peca !== 'Avental') };
    const nomes = pecasParaEntregar(lida(p), { v: V_DO_DESENHO, uniforme });
    expect(nomes.slice(0, 4).map((x) => x.nome)).toEqual(['Luva de aço', 'Avental', 'Luva térmica', 'Bota antiderrapante']);
    expect(nomes.map((x) => x.nome)).toEqual(expect.arrayContaining([...PECAS_DE_ALGUNS, 'Capacete', 'Camisa']));
    expect(nomes.filter((x) => mesmaPeca(x.nome) === 'avental')).toHaveLength(1);
    // A camisa do uniforme não tem CA; o avental, que o grupo pede como proteção, tem.
    expect(nomes.find((x) => x.nome === 'Camisa')!.protecao).toBe(false);
    expect(nomes.find((x) => x.nome === 'Avental')!.protecao).toBe(true);
  });

  it('os dias: até hoje, 10 anos para trás e, para quem saiu e voltou, só depois da saída', () => {
    expect(diasQueValem(lida(doDesenho('bia')))).toEqual({ de: '2017-02-23', ate: HOJE });
    expect(diasQueValem(lida(doDesenho('bia'), { voltouDe: '2026-10-30' }))).toEqual({ de: '2026-10-31', ate: HOJE });
  });

  it('a mudança de função: de hoje a um ano e, para quem vai sair, até o último dia', () => {
    expect(diasDaMudanca(lida(doDesenho('bia')))).toEqual({ de: HOJE, ate: '2028-02-23' });
    expect(diasDaMudanca(lida(doDesenho('bia'), { sai: '2027-03-10' }))).toEqual({ de: HOJE, ate: '2027-03-10' });
  });

  it('o exame mais provável vem primeiro, e o de saída só para quem tem o último dia marcado e sem a rescisão nos prazos', () => {
    const tipos = (id: string, resto: Resto, naRescisao: boolean): string[] => tiposDeExame(lida(doDesenho(id), resto), naRescisao);
    expect(tipos('bia', {}, true)[0]).toBe('rotina');
    expect(tipos('caique', {}, true)[0]).toBe('volta');
    expect(tipos('igor', {}, true)[0]).toBe('mudanca');
    expect(tipos('bia', { sai: '2027-03-10' }, true)).not.toContain('saida');
    expect(tipos('bia', { sai: '2027-03-10' }, false)).toContain('saida');
  });
});

describe('quem saiu há pouco', () => {
  const quem = (exames: ExameLido[], saiuEm = '2027-02-19'): QuemSaiu => ({
    id: 'x', nome: 'Otávio', nivel: 'execucao', loja: loja('centro'), fuso: 'America/Sao_Paulo', saiuEm, exames, versao: 'v',
  });
  const feitoEm = (dia: string, tipo: ExameLido['tipo'] = 'rotina'): ExameLido => ({ ...exame(dia, { tipo }), id: `e-${dia}`, deOnde: 'aqui', por: 'Presidente', em: EM });

  it('falta o exame de saída: até quando, e de quando ele vale', () => {
    const g = gavetaDeQuemSaiu(quem([feitoEm('2026-03-10')]), null, false);
    expect(g.topo).toEqual({ tom: 'warn', titulo: 'Exame de saída até segunda, 01/03', texto: 'Saiu na sexta, 19/02.' });
    expect(rotulos(g.pe)).toEqual(['*Anotar o exame de saída']);
    expect(g.dialogos!.exame).toEqual({ de: '2026-10-08', ate: HOJE, tipos: [{ tipo: 'saida', nome: 'De saída', meses: null }] });
    expect(gavetaDeQuemSaiu(quem([], '2027-02-01'), null, false).topo.tom).toBe('crit');
  });

  it('com os prazos ligados, quem anota é a rescisão, e a gaveta só diz onde', () => {
    const g = gavetaDeQuemSaiu(quem([feitoEm('2026-03-10')]), null, true);
    expect(g.topo.texto).toBe('Saiu na sexta, 19/02. Anote na rescisão, em Pessoas › Prazos e sindicato.');
    expect([g.pe, g.dialogos]).toEqual([[], null]);
  });

  it('feito ou dispensado, diz e não pede nada', () => {
    expect(gavetaDeQuemSaiu(quem([feitoEm('2027-02-22', 'saida')]), null, false).topo.titulo).toBe('O exame de saída está anotado');
    expect(gavetaDeQuemSaiu(quem([feitoEm('2026-12-01')]), null, false).topo.titulo).toBe('Não precisa do exame de saída');
    expect(gavetaDeQuemSaiu(quem([feitoEm('2026-12-01')]), null, false).pe).toEqual([]);
  });

  it('para quem só lê, nenhum botão', () => {
    const g = gavetaDeQuemSaiu(quem([feitoEm('2026-03-10')]), 'Você vê, e quem anota é o gerente da loja ou o presidente.', false);
    expect([g.pe, g.dialogos, g.exame.anotados.flatMap((l) => l.botoes)]).toEqual([[], null, []]);
  });
});

it('o ajuste de fábrica do aviso é o mesmo que o desenho usa', () => expect(V_DO_DESENHO.ajuste).toEqual(AJUSTE_DE_FABRICA));

it('o treino de um dia que ninguém confirmou ainda espera a pessoa', () => {
  const p = { ...doDesenho('bia'), treinos: [treino('extintor', '2026-11-04'), treino('moedor', '2027-02-10', false)] };
  expect(esperaPorEla(lida(p), 'celular').treinos.map((t) => t.treino)).toEqual(['moedor']);
});
