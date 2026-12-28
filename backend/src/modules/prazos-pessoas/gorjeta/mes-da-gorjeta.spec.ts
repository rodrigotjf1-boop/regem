import { contaDaGorjeta } from './conta-da-gorjeta';
import { dividirOMes, oQueMudou, type FuncaoNaGorjeta, type NoPonto, type PessoaDoMes, type RegraDaLoja } from './mes-da-gorjeta';
import { opcoesDeReter, porcentoEscrito, recadoDoImposto, RETER_NO_SIMPLES, tetoDaLoja, type Teto } from './regras-da-gorjeta';

// As pessoas são as do protótipo (`mockups/regem-prazos-das-pessoas.html`, aba "Gorjeta"), com os pontos e as horas dele.

const TOTAL = 842_640;
const SEM_TETO: Teto = { ate: 20, porque: null, onde: null };
const HORAS: RegraDaLoja = { forma: 'horas', origem: 'convencao', retem: 0 };
const IGUAL: RegraDaLoja = { ...HORAS, forma: 'igual' };

const bateu = (horas: number, mais: Partial<NoPonto> = {}): NoPonto => ({
  minutos: horas * 60, trabalhou: true, semBatida: false, incompleto: null, naSecullum: null, faltas: 0, abonados: 0, ...mais,
});
const NADA: NoPonto = { ...bateu(0), trabalhou: false };
const gente = (id: string, nome: string, funcao: string, ponto: NoPonto, mais: Partial<PessoaDoMes> = {}): PessoaDoMes => ({
  id, nome, funcaoId: `f-${funcao}`, funcao, gerencia: funcao === 'Gerente', nivel: funcao === 'Gerente' ? 'gerente' : 'execucao', vinculo: 'clt', jaEntrouEm: null, ponto, ...mais,
});
const EQUIPE: PessoaDoMes[] = [
  gente('ana', 'Ana Souza', 'Cozinheira', bateu(84)), gente('bruno', 'Bruno Nunes', 'Auxiliar', bateu(182)), gente('carla', 'Carla Dias', 'Auxiliar', bateu(176)),
  gente('elisa', 'Elisa Prado', 'Garçom', bateu(171)), gente('helena', 'Helena Costa', 'Cozinheira', bateu(160)), gente('igor', 'Igor Matos', 'Auxiliar', bateu(182)),
  gente('otavio', 'Otávio Lima', 'Garçom', bateu(176)), gente('rita', 'Rita Alves', 'Gerente', bateu(180)),
];
const FUNCOES = new Map<string, FuncaoNaGorjeta>([
  ['f-Cozinheira', { entra: true, pontos: 8 }], ['f-Auxiliar', { entra: true, pontos: 6 }], ['f-Garçom', { entra: true, pontos: 10 }],
]);
const mes = (o: Partial<Parameters<typeof dividirOMes>[0]> = {}) =>
  dividirOMes({ mes: '2026-11', regra: HORAS, teto: SEM_TETO, funcoes: FUNCOES, pessoas: EQUIPE, total: TOTAL, deFora: new Set(), semPonto: null, ...o });
const com = (id: string, ponto: NoPonto): PessoaDoMes[] => EQUIPE.map((p) => (p.id === id ? { ...p, ponto } : p));

describe('quem entra na divisão', () => {
  it('por horas × pontos: as 7 do protótipo, com a gerente de fora e a soma no centavo', () => {
    const d = mes();
    expect(d.faltas).toEqual([]);
    expect(d.dentro.map((p) => [p.nome, p.pontos, p.minutos])).toEqual([
      ['Ana Souza', 8, 5040], ['Bruno Nunes', 6, 10920], ['Carla Dias', 6, 10560], ['Elisa Prado', 10, 10260], ['Helena Costa', 8, 9600], ['Igor Matos', 6, 10920],
      ['Otávio Lima', 10, 10560],
    ]);
    expect(d.fora).toEqual([{ id: 'rita', nome: 'Rita Alves', funcao: 'Gerente', porque: 'A função Gerente não entra', porEscolha: false, soPresidente: false }]);
    expect(d.conta).toMatchObject({ total: TOTAL, fica: 0, dividido: TOTAL });
    expect(d.dentro.reduce((s, p) => s + p.centavos!, 0)).toBe(TOTAL);
    const daConta = contaDaGorjeta({ total: TOTAL, porcentoDaLoja: 0, forma: 'horas', pessoas: d.dentro });
    expect(d.dentro.map((p) => p.centavos)).toEqual(daConta.partes.map((p) => p.centavos));
  });

  it('por igual: a mesma parte, sem mostrar hora nem ponto que a conta não usou', () => {
    const d = mes({ regra: IGUAL, funcoes: new Map() });
    expect(d.faltas).toEqual([]);
    expect(new Set(d.dentro.map((p) => p.centavos))).toEqual(new Set([120_377, 120_378]));
    expect(d.dentro.every((p) => p.pontos === null && p.minutos === null)).toBe(true);
    expect(d.dentro.reduce((s, p) => s + p.centavos!, 0)).toBe(TOTAL);
  });

  it('a loja muda quem entra: a gerente com pontos, e uma função fora', () => {
    const funcoes = new Map(FUNCOES).set('f-Gerente', { entra: true, pontos: 5 }).set('f-Auxiliar', { entra: false, pontos: 6 });
    const d = mes({ funcoes });
    expect(d.dentro.map((p) => p.nome)).toEqual(['Ana Souza', 'Elisa Prado', 'Helena Costa', 'Otávio Lima', 'Rita Alves']);
    expect(d.fora.map((p) => [p.nome, p.porque])).toEqual([
      ['Bruno Nunes', 'A função Auxiliar não entra'], ['Carla Dias', 'A função Auxiliar não entra'], ['Igor Matos', 'A função Auxiliar não entra'],
    ]);
  });

  it('o sócio nunca entra, e só o presidente sabe dele; quem não é empregado fica de fora com o motivo', () => {
    const socio = gente('socio', 'Dono da Loja', 'Garçom', bateu(100), { nivel: 'presidente' });
    const freela = gente('freela', 'Zeca Prestador', 'Garçom', bateu(40), { vinculo: 'pj' });
    const d = mes({ pessoas: [...EQUIPE, socio, freela] });
    expect(d.fora.filter((p) => ['socio', 'freela'].includes(p.id)).map((p) => [p.porque, p.soPresidente])).toEqual([
      ['Quem tem o acesso de presidente não entra', true], ['No cadastro é prestador de serviço, e não empregado', false],
    ]);
    expect(d.dentro).toHaveLength(7);
  });

  it('quem mudou de loja e já teve a parte dela na outra não recebe duas vezes pelas mesmas horas', () => {
    const d = mes({ pessoas: EQUIPE.map((p) => (p.id === 'igor' ? { ...p, jaEntrouEm: 'Loja Norte' } : p)) });
    expect(d.fora.find((p) => p.id === 'igor')).toMatchObject({ porque: 'Já entrou neste mês pela outra loja, Loja Norte', porEscolha: false, soPresidente: false });
    expect(d.dentro).toHaveLength(6);
    expect(d.dentro.reduce((s, p) => s + p.centavos!, 0)).toBe(TOTAL);
  });

  it('quem não trabalhou no mês fica de fora com o motivo, sem dizer de onde vem o abono', () => {
    const d = mes({ pessoas: com('ana', { ...NADA, abonados: 20 }).map((p) => (p.id === 'bruno' ? { ...p, ponto: { ...NADA, faltas: 3 } } : p)) });
    expect(d.fora.map((p) => [p.nome, p.porque])).toEqual([
      ['Ana Souza', 'Só dias abonados no mês'], ['Bruno Nunes', 'Nenhum dia trabalhado no mês'], ['Rita Alves', 'A função Gerente não entra'],
    ]);
    expect(d.dentro.reduce((s, p) => s + p.centavos!, 0)).toBe(TOTAL);
  });

  it('a falta no meio do mês é uma nota, e não trava', () => {
    const d = mes({ pessoas: com('igor', bateu(174, { faltas: 1 })) });
    expect(d.dentro.find((p) => p.id === 'igor')).toMatchObject({ nota: '1 falta no mês', pendente: false });
    expect(d.conta).not.toBeNull();
  });
});

describe('o que falta para fechar', () => {
  it('a hora que falta de uma pessoa segura a conta de todas: nunca vale zero', () => {
    const d = mes({ pessoas: com('helena', bateu(160, { incompleto: 'sem a saída em 14 e 21/11' })) });
    expect(d.faltas).toEqual([
      {
        chave: 'ponto', titulo: 'As horas de Helena', texto: 'Sem a saída em 14 e 21/11. Corrija antes de fechar, ou deixe Helena de fora neste mês.',
        onde: { texto: 'Pessoas › Gerenciamento de ponto', rota: '/pessoas' }, pessoaId: 'helena', podeFicarFora: true,
      },
    ]);
    expect(d.conta).toBeNull();
    expect(d.dentro.every((p) => p.centavos === null)).toBe(true);
    expect(d.dentro.find((p) => p.id === 'helena')).toMatchObject({ minutos: 9600, pendente: true, nota: 'Sem a saída em 14 e 21/11' });
  });

  it('o presidente pode deixar de fora só quem está sem o ponto: quem tem as horas não sai', () => {
    const semSaida = com('helena', bateu(160, { incompleto: 'sem a saída em 14/11' }));
    const d = mes({ pessoas: semSaida, deFora: new Set(['helena', 'igor']) });
    expect(d.faltas).toEqual([]);
    expect(d.fora.find((p) => p.id === 'helena')).toMatchObject({ porque: 'Ficou de fora neste mês: sem a saída em 14/11', porEscolha: true });
    expect(d.dentro.map((p) => p.id)).toContain('igor');
    expect(d.dentro.reduce((s, p) => s + p.centavos!, 0)).toBe(TOTAL);
  });

  it('os pontos que a loja ainda não disse, uma vez por função', () => {
    const d = mes({ funcoes: new Map([['f-Garçom', { entra: true, pontos: 10 }]]) });
    expect(d.faltas.map((f) => [f.chave, f.texto, f.podeFicarFora])).toEqual([['pontos', 'Falta dizer os de Auxiliar e Cozinheira.', false]]);
    expect(d.conta).toBeNull();
  });

  it('a pessoa sem função no cadastro trava só na divisão por horas', () => {
    const pessoas = [...EQUIPE, gente('nova', 'Nina Reis', '', bateu(20), { funcaoId: null })];
    expect(mes({ pessoas }).faltas.map((f) => [f.chave, f.titulo, f.onde?.texto])).toEqual([['funcao', 'A função de Nina', 'Cadastros › Colaboradores']]);
    expect(mes({ pessoas, regra: IGUAL }).faltas).toEqual([]);
  });

  it('a loja em que ninguém bateu o ponto é dita uma vez só; por igual, entra quem estava na escala', () => {
    const pessoas = EQUIPE.map((p) => ({ ...p, ponto: { ...NADA, semBatida: true } }));
    const semPonto = 'Ninguém bateu o ponto em novembro nesta loja';
    const d = mes({ pessoas, semPonto });
    expect(d.faltas.map((f) => [f.chave, f.texto])).toEqual([['sem_ponto', 'Ninguém bateu o ponto em novembro nesta loja. Sem as horas, não dá para dividir por elas.']]);
    expect(d.conta).toBeNull();
    const igual = mes({ pessoas, semPonto, regra: IGUAL });
    expect(igual.faltas).toEqual([]);
    expect(igual.dentro.map((p) => p.nota)).toEqual(Array(7).fill('Na escala, sem batida no mês'));
    expect(igual.dentro.reduce((s, p) => s + p.centavos!, 0)).toBe(TOTAL);
  });

  it('a leitura da Secullum que não chegou segura as duas formas', () => {
    const pessoas = com('ana', { ...NADA, naSecullum: 'o ponto de 14/11 ainda não chegou da Secullum' });
    for (const regra of [HORAS, IGUAL]) expect(mes({ pessoas, regra }).faltas.map((f) => f.texto)).toEqual(['O ponto de 14/11 ainda não chegou da Secullum. Corrija antes de fechar, ou deixe Ana de fora neste mês.']);
  });

  it('a regra que retém mais do que a convenção deixa agora trava, com o motivo', () => {
    const regra: RegraDaLoja = { ...HORAS, retem: 20 };
    expect(mes({ regra }).conta).toMatchObject({ fica: 168_528, dividido: 674_112 });
    const semConferir = tetoDaLoja({ simples: true, clausula: 20, conferida: false });
    const d = mes({ regra, teto: semConferir });
    expect(d.faltas).toMatchObject([{ chave: 'reter', texto: 'A sua regra diz 20%. A ficha da convenção ainda não foi conferida como está agora.' }]);
    expect(mes({ regra, teto: { ...SEM_TETO, ate: 10 } }).faltas).toMatchObject([{ texto: 'A sua regra diz 20%. A convenção deixa até 10%.' }]);
  });

  it('ninguém na divisão: diz o que conferir, sem dividir por zero', () => {
    const d = mes({ pessoas: EQUIPE.filter((p) => p.id === 'rita') });
    expect(d.faltas.map((f) => f.chave)).toEqual(['ninguem']);
    expect(d.conta).toBeNull();
  });

  it('o mês sem taxa não tem conta, e nada falta', () => {
    const d = mes({ total: 0 });
    expect(d.faltas).toEqual([]);
    expect(d.conta).toBeNull();
  });
});

describe('o que mudou depois de fechar', () => {
  const retrato = { total: TOTAL, forma: 'horas' as const, dentro: mes().dentro, fora: mes().fora };

  it('nada mudou: nenhum aviso', () => {
    expect(oQueMudou('2026-11', retrato, { total: TOTAL, divisao: mes() })).toEqual([]);
  });

  it('a venda e o ponto corrigidos depois viram aviso, e o valor só vai a quem vê valores', () => {
    const agora = mes({ total: TOTAL - 1_000, pessoas: [...com('elisa', bateu(172, { minutos: 172 * 60 + 20 })), gente('nova', 'Nina Reis', 'Garçom', bateu(8))] });
    expect(oQueMudou('2026-11', retrato, { total: TOTAL - 1_000, divisao: agora })).toEqual([
      { comValor: true, texto: 'A taxa de serviço de novembro agora soma R$ 8.416,40. No fechamento, eram R$ 8.426,40.' },
      { comValor: false, texto: 'Elisa Prado: 172 h 20 min no ponto de hoje. No fechamento, eram 171 h.' },
      { comValor: false, texto: 'Nina Reis não entrou na divisão, e hoje entraria.' },
    ]);
  });
});

describe('até quanto a loja pode ficar', () => {
  it('nasce em zero, e só passa disso com o Simples, a cláusula e a convenção conferida', () => {
    expect(tetoDaLoja({ simples: true, clausula: 20, conferida: true })).toEqual({ ate: 20, porque: null, onde: null });
    expect(tetoDaLoja({ simples: true, clausula: null, conferida: true })).toMatchObject({ ate: 0, onde: { rota: '/prazos-pessoas?parte=sindicato' } });
    expect(tetoDaLoja({ simples: true, clausula: 20, conferida: false }).ate).toBe(0);
    expect(tetoDaLoja({ simples: null, clausula: 20, conferida: true })).toMatchObject({ ate: 0, porque: 'Falta dizer o regime da loja.', onde: { rota: '/fiscal-config' } });
    expect(tetoDaLoja({ simples: false, clausula: 33, conferida: true }).ate).toBe(0);
  });
  it('nunca passa do que a lei deixa no Simples, nem do que a cláusula diz', () => {
    expect(tetoDaLoja({ simples: true, clausula: 33, conferida: true }).ate).toBe(RETER_NO_SIMPLES);
    expect(tetoDaLoja({ simples: true, clausula: 12.5, conferida: true }).ate).toBe(12);
  });
  it('a tela oferece nada, 10%, 20% e o número da cláusula', () => {
    expect(opcoesDeReter(0)).toEqual([0]);
    expect(opcoesDeReter(15)).toEqual([0, 10, 15]);
    expect(opcoesDeReter(20)).toEqual([0, 10, 20]);
  });
});

describe('a conta de 2027', () => {
  const base = { hoje: '2026-12-28', total: TOTAL, retem: 0, teto: 20, simples: true, aliquota: 8.5 };
  it('diz a regra e o número da loja, sem dizer o que fazer', () => {
    expect(recadoDoImposto(base)).toMatchObject({
      titulo: 'Repassar tudo tira a gorjeta da conta do imposto',
      texto: 'No Simples, a gorjeta repassada inteira sai da conta do imposto a partir de 01/01/2027. Num mês como este, com 8,5% de imposto, são R$ 716,24. '
        + 'Reter 20% guarda R$ 1.685,28 para os encargos. A contabilidade diz qual fica.',
      onde: null,
    });
    expect(recadoDoImposto({ ...base, retem: 20 })!.titulo).toBe('Reter 20% deixa a gorjeta na conta do imposto');
  });
  it('depois da virada, a frase não promete o que já começou; sem a cláusula, não fala em reter', () => {
    const r = recadoDoImposto({ ...base, hoje: '2027-01-02', teto: 0 })!;
    expect(r.texto).toContain('fica fora da conta do imposto desde 01/01/2027.');
    expect(r.texto).not.toContain('Reter');
  });
  it('sem a receita dos 12 meses, diz o que falta e onde; fora do Simples ou sem taxa, não diz nada', () => {
    expect(recadoDoImposto({ ...base, aliquota: null })).toMatchObject({ onde: { rota: '/fiscal-config' } });
    expect(recadoDoImposto({ ...base, aliquota: null })!.texto).toContain('Falta a receita dos 12 meses');
    expect(recadoDoImposto({ ...base, simples: false })).toBeNull();
    expect(recadoDoImposto({ ...base, total: 0 })).toBeNull();
  });
  it('escreve o percentual como a pessoa lê', () => {
    expect([8.5, 7.3, 10, 6.333].map(porcentoEscrito)).toEqual(['8,5%', '7,3%', '10%', '6,33%']);
  });
});
