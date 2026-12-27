import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { SERVICOS, TIPOS_DE_APARELHO } from './prazos-sugeridos';

// O QUE O REGEM NUNCA DIZ SOBRE A MANUTENÇÃO (o "O que ele nunca faz" do protótipo): que contratou, pagou ou aprovou orçamento; que mexeu na
// regulagem ou desligou um aparelho; que o duto está limpo ou que não há vazamento; que é para trocar; nem que se economiza desligando a
// geladeira. A varredura lê o servidor e as telas da área.

const RAIZ = join(__dirname, '../../../..');
const PASTAS = ['backend/src/modules/manutencao', 'frontend/src/components/manutencao', 'frontend/src/app/manutencao', 'frontend/src/app/config/manutencao'];
const SOLTOS = ['frontend/src/lib/api-manutencao.ts', 'frontend/src/lib/manutencao.ts', 'frontend/src/components/tarefa/manutencao-do-turno.tsx'];

function arquivos(pasta: string, serve: (nome: string) => boolean): string[] {
  return readdirSync(pasta).flatMap((n) => {
    if (n === 'node_modules') return [];
    const p = join(pasta, n);
    return statSync(p).isDirectory() ? arquivos(p, serve) : serve(n) ? [p] : [];
  });
}
const ehCodigo = (nome: string): boolean => /\.(ts|tsx)$/.test(nome) && !/spec\.ts$/.test(nome);
const semComentarios = (codigo: string): string => codigo.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');

/** Só o que é texto de gente: entre aspas, entre crases ou solto no JSX. Os comentários ficam de fora. */
function textosDe(codigo: string): string[] {
  const limpo = semComentarios(codigo);
  const entreAspas = [...limpo.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? '');
  const noJsx = [...limpo.matchAll(/>([^<>{}]+)</g)].map((m) => m[1]);
  return [...entreAspas, ...noJsx].map((t) => t.replace(/\s+/g, ' ').trim()).filter((t) => / /.test(t));
}

const APARELHO = String.raw`(geladeira|freezer|refrigerador|c[âa]mara( fria)?|ar-condicionado|aparelho|equipamento)`;
const PROIBIDOS: [RegExp, string][] = [
  [/\b(contratei|contratamos|contratad[oa]|paguei|pagamos|pagamento feito)\b/i, 'contrata ou paga'],
  [/\b(aprovei|aprovamos|fechei|aceitei)\b|\bor[çc]amento (foi )?(aprovado|aceito|fechado)\b/i, 'aprova orçamento'],
  [/\b(desliguei|religuei|liguei|regulei|ajustei|aumentei|baixei)\b/i, 'mexe no aparelho'],
  [new RegExp(String.raw`\bdeslig(ue|uem|ar|ando|a)\s+((a|o|as|os|sua|seu)\s+)?${APARELHO}`, 'i'), 'manda desligar'],
  [/\b(regule|aumente|baixe|abaixe|suba)\s+(a|o)\s+(temperatura|regulagem|termostato|press[ãa]o|g[áa]s)\b/i, 'mexe na regulagem'],
  [/\bdutos?\b[^.]*\b(est[áa]|est[ãa]o|ficou|ficaram|segue|continua)\s+limp[oa]s?\b/i, 'diz que o duto está limpo'],
  [/\b(sem|n[ãa]o h[áa]|n[ãa]o tem|nenhum)\s+(sinal de\s+)?vazamentos?\b/i, 'diz que não há vazamento'],
  [new RegExp(String.raw`\b(troque|compre|substitua)\s+(o|a|os|as|por|este|esta|um|uma)\b|\b(hora de|precisa|tem de|deve|melhor|compensa)\s+(trocar|comprar)\b|\btrocar (o|a|de) ${APARELHO}`, 'i'), 'manda trocar'],
  [/\b(est[áa]|ficou|continua|segue)\s+(segur[oa]|em perfeito estado|funcionando bem|garantid[oa]|em ordem|regular)\b/i, 'atesta o que não viu'],
  [/\beconomi[zs]\w+\s+(luz|energia|deslig\w+)/i, 'economiza desligando'],
  // A data parte do que foi feito: não existe "todo dia 31".
  [/\btodo dia \d/i, 'promete um dia do mês'],
  // De outras fases: nada aparece antes de funcionar.
  [/\bconsertar ou trocar\b|\bqueimou com a luz\b|\bpedir or[çc]amentos?\b/i, 'mostra o que ainda não faz'],
];

describe('os textos da manutenção', () => {
  const lidos = [...PASTAS.flatMap((p) => arquivos(join(RAIZ, p), ehCodigo)), ...SOLTOS.map((s) => join(RAIZ, s))];
  const curto = (f: string): string => f.slice(RAIZ.length + 1).replace(/\\/g, '/');

  it('nenhum contrata, paga, aprova, regula, desliga, atesta nem manda trocar', () => {
    // A pasta que sumiu ou ficou vazia não passa calada: a varredura lê cada uma.
    expect(PASTAS.filter((p) => !arquivos(join(RAIZ, p), ehCodigo).length)).toEqual([]);
    expect(lidos.length).toBeGreaterThan(25);
    const achados: string[] = [];
    for (const f of lidos) for (const t of textosDe(readFileSync(f, 'utf8'))) for (const [re, porque] of PROIBIDOS) if (re.test(t)) achados.push(`${curto(f)}: ${porque}: "${t.slice(0, 120)}"`);
    expect(achados).toEqual([]);
  });

  it('a varredura pega o que tem de pegar (com frases que não estão em lugar nenhum)', () => {
    const ruins = [
      'Contratei a empresa do duto.',
      'Orçamento aprovado.',
      'Desliguei o freezer.',
      'Desligue a geladeira à noite.',
      'Economizar desligando a geladeira',
      'Baixe a temperatura do freezer.',
      'O duto da coifa está limpo.',
      'Não há vazamento de gás.',
      'Está na hora de trocar o freezer.',
      'Troque por um novo.',
      'O aparelho está seguro.',
      'Todo dia 31',
      'Pedir orçamento',
    ];
    for (const r of ruins) expect([r, PROIBIDOS.some(([re]) => re.test(r))]).toEqual([r, true]);
    const boas = ['Todo dia', 'Está em Vencimentos', 'O aparelho está fora de uso', 'Limpeza do duto, com laudo', 'Procurar vazamento'];
    for (const b of boas) expect([b, PROIBIDOS.filter(([re]) => re.test(b)).map(([, porque]) => porque)]).toEqual([b, []]);
    expect(textosDe("const a = 'Desliguei o freezer.'; // Troque o ar\n<p>Pedir orçamento</p>")).toEqual(['Desliguei o freezer.', 'Pedir orçamento']);
  });

  it('nenhum travessão para dizer "vazio"', () => {
    expect(lidos.filter((f) => /['"`>]\s*[—–]\s*['"`<]/.test(readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' '))).map(curto)).toEqual([]);
  });

  it('a referência diz que é referência, com o nome e o endereço, e não se chama de lei nem de regra', () => {
    const referencias = SERVICOS.flatMap((s) => (s.referencia ? [s.referencia] : []));
    expect(referencias.length).toBeGreaterThan(0);
    for (const r of referencias) {
      expect(r.nome).toMatch(/^Referência d/);
      expect(r.nome).not.toMatch(/\b(lei|regra|obrigat)/i);
      expect(r.url).toMatch(/^https:\/\//);
    }
    // Moto e carro ficam de fora (MT-14).
    expect(JSON.stringify([TIPOS_DE_APARELHO, SERVICOS.map((s) => [s.nome, s.que, s.dica ?? ''])])).not.toMatch(/\b(moto|motos|carro|carros|ve[íi]culo)\b/i);
  });
});

describe('a anotação gravada nunca muda', () => {
  const TABELAS = '(manutencao_registro|aparelho_parada)';
  const PELO_DRIZZLE = '(manutencaoRegistro|aparelhoParada)';
  const MUDA = [new RegExp(String.raw`\b(update|delete\s+from|truncate(\s+table)?)\s+("?public"?\.)?"?${TABELAS}\b`, 'i'), new RegExp(String.raw`\.(update|delete)\(\s*(\w+\.)?${PELO_DRIZZLE}\b`)];

  it('nenhum código escreve por cima dela nem a apaga; só o endereço da foto muda, quando ela chega à nuvem', () => {
    expect(["update manutencao_registro set dia = '2027-01-01'", 'delete from aparelho_parada where id = 1', 'tx.update(schema.manutencaoRegistro)', 'db.delete(aparelhoParada)'].map((c) => MUDA.some((re) => re.test(c)))).toEqual([true, true, true, true]);
    const daApi = arquivos(join(RAIZ, 'backend/src'), ehCodigo);
    const daLoja = arquivos(join(RAIZ, 'backend/edge'), (n) => /\.(mjs|cjs|js|ts)$/.test(n));
    expect([daApi.length > 500, daLoja.length > 3]).toEqual([true, true]);
    const mudam = [...daApi, ...daLoja].filter((f) => {
      const codigo = semComentarios(readFileSync(f, 'utf8'));
      return MUDA.some((re) => re.test(codigo));
    });
    expect(mudam).toEqual([]);
    // A réplica das fotos escreve pelo nome da tabela e da coluna, numa lista: nela, só o endereço da foto.
    const replica = readFileSync(join(RAIZ, 'backend/src/modules/midia/midia-reconcile.processor.ts'), 'utf8');
    expect([...replica.matchAll(/tabela: '(manutencao_registro|aparelho_parada)', col: '(\w+)'/g)].map((x) => [x[1], x[2]])).toEqual([['manutencao_registro', 'foto_ref']]);
  });
});
