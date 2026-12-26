import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { relogioDaLoja, TIPOS_DE_EQUIPAMENTO } from './cozinha-contas';
import {
  comPonto,
  DESTINOS_DA_COMIDA,
  detalheDoPedido,
  O_QUE_CONFERIR,
  quandoDito,
  QUEM_DECIDE,
  textoDaComida,
  textoDaNormaQueVem,
  textoDaRegra,
  textoDaRegraQueVem,
  textoDoServico,
  vezDita,
  vezesPorDia,
} from './cozinha-textos';
import { normaDeFora } from './regras-da-cozinha';

// O QUE O REGEM NUNCA DIZ SOBRE A COMIDA (SA-6 e o "O que ele nunca faz" do protótipo): que é segura, que pode usar ou comer, que é
// para jogar fora, que a validade foi estendida, nem que preencheu uma medida que ninguém fez. A varredura lê os textos do servidor e
// das telas da área; a citação da regra ("a regra … manda descartar") é a única forma de a palavra "descartar" mandar em alguém.

const RAIZ = join(__dirname, '../../../..');
const PASTAS = ['backend/src/modules/cozinha', 'frontend/src/components/cozinha'];
const SOLTOS = [
  'frontend/src/lib/api-cozinha.ts',
  'frontend/src/lib/cozinha.ts',
  'frontend/src/lib/fila-do-aparelho.ts',
  'frontend/src/lib/kds-medidas.ts',
  'frontend/src/components/kds/medidas-guardadas.tsx',
  'frontend/src/components/kds/pedido-de-medida.tsx',
  'frontend/src/components/kds/use-medidas-do-kds.ts',
  'frontend/src/components/tarefa/medidas-do-turno.tsx',
  'frontend/src/app/config/cozinha/page.tsx',
];

function arquivos(pasta: string): string[] {
  if (!existsSync(pasta)) return [];
  return readdirSync(pasta).flatMap((n) => {
    const p = join(pasta, n);
    return statSync(p).isDirectory() ? arquivos(p) : /\.(ts|tsx)$/.test(n) && !/spec\.ts$/.test(n) ? [p] : [];
  });
}

/** Só o que é texto de gente: entre aspas, entre crases ou solto no JSX. Os comentários ficam de fora. */
function textosDe(codigo: string): string[] {
  const semComentario = codigo.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
  const entreAspas = [...semComentario.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? '');
  const noJsx = [...semComentario.matchAll(/>([^<>{}]+)</g)].map((m) => m[1]);
  return [...entreAspas, ...noJsx].map((t) => t.replace(/\s+/g, ' ').trim()).filter((t) => / /.test(t));
}

const PROIBIDOS: [RegExp, string][] = [
  [/\b(é|está|esta|são|estão|fica|continua)\s+(seguro|segura|seguros|seguras|própri[oa]s?|liberad[oa]s?)\b/i, 'diz que a comida é segura'],
  [/\b(sem risco|livre de risco|não faz mal|garantid[oa])\b/i, 'garante o que não se sabe'],
  [/\bpode[m]?\s+(usar|servir|comer|consumir|vender|continuar em uso)\b/i, 'manda usar'],
  [/\b(jogue|jogar|joga)\s+(fora|no lixo)\b/i, 'manda jogar fora'],
  [/\b(descarte|descartem|use|sirva|consuma)\s+(a|o|as|os|tudo|agora|já|esta|este)\b/i, 'manda descartar ou usar'],
  [/\b(estend\w+|prorrog\w+|revalid\w+|renov\w+)\s+(a |o )?(validade|prazo)\b/i, 'estende validade'],
  [/\b(complet|preench)(ei|amos|ado|ada|ido|ida|i)\s+(a|as|os)?\s*(medida|branco)/i, 'preenche o que ninguém mediu'],
  // Todo estado pode ter a regra dele. O que se diz é por qual o Regem confere, e qual falta aqui.
  [/\b(só )?vale (só )?a (regra |norma )?nacional\b/i, 'diz que ali vale a nacional'],
];

describe('os textos da cozinha', () => {
  const lidos = [...PASTAS.flatMap((p) => arquivos(join(RAIZ, p))), ...SOLTOS.map((s) => join(RAIZ, s)).filter(existsSync)];

  it('nenhum diz que é seguro, manda usar ou descartar, estende validade ou preenche medida', () => {
    expect(lidos.length).toBeGreaterThan(2);
    const achados: string[] = [];
    for (const f of lidos)
      for (const t of textosDe(readFileSync(f, 'utf8')))
        for (const [re, porque] of PROIBIDOS) if (re.test(t)) achados.push(`${f.slice(RAIZ.length + 1)}: ${porque}: "${t.slice(0, 120)}"`);
    expect(achados).toEqual([]);
  });

  it('a palavra "descartar" só aparece citando a regra', () => {
    const soltos: string[] = [];
    for (const f of lidos)
      for (const t of textosDe(readFileSync(f, 'utf8')))
        if (/\bdescart(ar|e|em|ada|adas)\b/i.test(t) && !/\bregra\b|manda descartar|Descartadas?\b.*às|amostra/i.test(t)) soltos.push(`${f.slice(RAIZ.length + 1)}: "${t.slice(0, 120)}"`);
    expect(soltos).toEqual([]);
  });

  it('a varredura pega o que tem de pegar (com frases que não estão em lugar nenhum)', () => {
    const ruins = ['A comida está segura.', 'Pode usar até amanhã.', 'Jogue fora o que sobrou.', 'Descarte o molho agora.', 'Estendi a validade.', 'Preenchi as medidas que faltaram.', 'Até lá, vale a regra nacional.'];
    for (const r of ruins) expect([r, PROIBIDOS.some(([re]) => re.test(r))]).toEqual([r, true]);
    expect(textosDe("const a = 'Pode usar até amanhã.'; // Pode comer\n<p>É seguro sim</p>")).toEqual(['Pode usar até amanhã.', 'É seguro sim']);
  });

  it('nenhum travessão para dizer "vazio"', () => {
    const achados: string[] = [];
    for (const f of lidos) if (/['"`>]\s*[—–]\s*['"`<]/.test(readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' '))) achados.push(f.slice(RAIZ.length + 1));
    expect(achados).toEqual([]);
  });
});

describe('a regra em palavras, com a fonte', () => {
  it('no Brasil inteiro e em São Paulo, antes e depois de 01/02/2027', () => {
    expect(textoDaRegra('frio', 'RJ', '2027-02-01')).toEqual({ texto: 'Refrigerado abaixo de 5 °C.', fontes: ['RDC 216/2004, da Anvisa, item 4.8.16'] });
    expect(textoDaRegra('frio', 'SP', '2027-01-31').texto).toBe('Refrigerado abaixo de 5 °C.');
    expect(textoDaRegra('frio', 'SP', '2027-02-01')).toEqual({
      texto: 'Comida pronta, até 4 °C. A geladeira segue o item mais exigente que estiver nela.',
      fontes: ['Portaria CVS 3/2026, de São Paulo, art. 44, II, página 13'],
    });
    expect(textoDaRegra('gelo', null, '2027-02-01').texto).toBe('Congelado a −18 °C ou menos.');
    expect(textoDaRegra('gelo', 'SP', '2027-02-01').texto).toBe(
      'Congelado a −18 °C ou menos. Abaixo de −18 °C, vale 90 dias; entre −11 e −18 °C, só 30. Se o fabricante der outro prazo, vale o dele.',
    );
    expect(textoDaRegra('quente', 'RJ', '2027-02-01').texto).toBe('Quente, acima de 60 °C, por até 6 horas.');
    expect(textoDaRegra('quente', 'SP', '2027-02-01').texto).toBe('Quente, a 60 °C ou mais, por até 6 horas. Abaixo disso, até 1 hora.');
    expect(textoDaRegra('balcao_frio', 'SP', '2027-02-01').texto).toBe('Frio, até 10 °C, por até 4 horas. Entre 10 e 21 °C, 2 horas.');
    expect(textoDaRegra('balcao_frio', 'RJ', '2027-02-01').texto).toMatch(/^A regra nacional manda medir, mas não dá o número\. Uso o de São Paulo\. Frio, até 10 °C/);
    expect(textoDaRegraQueVem('frio', 'SP', '2027-01-19')).toBe('A partir de 01/02/2027, a regra de São Paulo pede até 4 °C.');
    expect([textoDaRegraQueVem('gelo', 'SP', '2027-01-19'), textoDaRegraQueVem('frio', 'RJ', '2027-01-19'), textoDaRegraQueVem('frio', 'SP', '2027-02-01')]).toEqual([null, null, null]);
  });

  it('a comida que ficou fora: a regra é citada, e quem decide é a pessoa', () => {
    expect(textoDaComida('SP', '2027-02-01').texto).toBe('A regra de São Paulo manda descartar o que ficou fora da faixa.');
    expect(textoDaComida('SP', '2027-01-19').texto).toBe(
      'A regra nacional não diz o que fazer. A de São Paulo, que começa em 01/02/2027, manda descartar o que ficou fora da faixa.',
    );
    expect(textoDaComida('RJ', '2027-02-01')).toEqual({ texto: 'A regra nacional não diz o que fazer.', fontes: [] });
    expect(QUEM_DECIDE).toBe('Quem decide é quem responde pela cozinha. Eu anoto.');
    expect(Object.values(DESTINOS_DA_COMIDA)).toEqual(['Segue em uso', 'Separei', 'Descartei']);
  });

  it('o aviso da regra que vem conta os dias', () => {
    expect(textoDaNormaQueVem('SP', '2027-01-19')).toMatchObject({
      faltam: 13,
      desde: '2027-02-01',
      texto:
        'A regra nova de São Paulo começa em 01/02/2027 (faltam 13 dias): medir pelo menos 2 vezes por dia e guardar por 180 dias. ' +
        'Até lá, o Regem confere pela regra nacional: a de São Paulo que vale até 31/01/2027 (Portaria CVS 5/2013) não está aqui.',
    });
    expect(['2026-12-25', '2027-01-31', '2027-02-01'].map((d) => normaDeFora('SP', d)?.nome ?? null)).toEqual(['Portaria CVS 5/2013', 'Portaria CVS 5/2013', null]);
    expect([normaDeFora('RJ', '2027-01-19'), normaDeFora(null, '2027-01-19')]).toEqual([null, null]);
    expect(textoDaNormaQueVem('SP', '2027-01-31')?.texto).toMatch(/falta 1 dia/);
    expect([textoDaNormaQueVem('SP', '2027-02-01'), textoDaNormaQueVem(null, '2027-01-19')]).toEqual([null, null]);
  });

  it('todo tipo tem o que conferir, e as frases pequenas', () => {
    for (const t of TIPOS_DE_EQUIPAMENTO) expect(O_QUE_CONFERIR[t]).toHaveLength(3);
    expect([vezesPorDia([]), vezesPorDia(['10:00']), vezesPorDia(['10:00', '17:00'])]).toEqual(['Sem hora marcada', '1 vez por dia', '2 vezes por dia']);
    expect([vezDita(3), vezDita(12)]).toEqual(['terceira', '12ª']);
    expect(['Rafael S.', 'Téo', 'A porta ficou aberta', 'Fechei!'].map(comPonto)).toEqual(['Rafael S.', 'Téo.', 'A porta ficou aberta.', 'Fechei!']);
    expect([textoDoServico(120), textoDoServico(60)]).toEqual(['Do começo ao fim do serviço, a cada 2 horas.', 'Do começo ao fim do serviço, a cada hora.']);
    expect(detalheDoPedido('17:00', 'Abaixo de 5 °C')).toBe('Medida das 17:00. Tem de ficar: abaixo de 5 °C.');
    const r = relogioDaLoja('America/Sao_Paulo');
    const agora = r.instante('2027-01-19', '10:40');
    expect(
      ['2027-01-19', '2027-01-20', '2027-01-18', '2027-01-22', '2026-12-30'].map((d) => quandoDito(r.instante(d, '10:00'), agora, r)),
    ).toEqual(['às 10:00', 'amanhã, às 10:00', 'ontem, às 10:00', 'sexta, 22/01, às 10:00', 'quarta, 30/12/2026, às 10:00']);
  });
});
