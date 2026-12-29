import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tipoDoAviso } from '../mister/mister-avisos.regras';
import { avisoDaManutencao, type ManutencaoNoAviso } from './manutencao-textos';
import { SERVICOS, TIPOS_DE_APARELHO } from './prazos-sugeridos';

// O QUE O REGEM NUNCA DIZ SOBRE A MANUTENÇÃO (o "O que ele nunca faz" do protótipo): que contratou, pagou ou aprovou orçamento; que mexeu na
// regulagem ou desligou um aparelho; que o duto está limpo ou que não há vazamento; que é para trocar; que se economiza desligando a
// geladeira; nem que a distribuidora tem de pagar, ou que ele falou com ela. A varredura lê o servidor e as telas da área, e as duas partes
// (`manutencao`, que roda também na loja, e `manutencao-nuvem`).

const RAIZ = join(__dirname, '../../../..');
const PASTAS = [
  'backend/src/modules/manutencao',
  'backend/src/modules/manutencao-nuvem',
  'frontend/src/components/manutencao',
  'frontend/src/components/manutencao-nuvem',
  'frontend/src/app/manutencao',
  'frontend/src/app/config/manutencao',
];
const SOLTOS = [
  'frontend/src/lib/api-manutencao.ts',
  'frontend/src/lib/api-manutencao-nuvem.ts',
  'frontend/src/lib/manutencao.ts',
  'frontend/src/lib/manutencao-nuvem.ts',
  'frontend/src/components/tarefa/manutencao-do-turno.tsx',
  // O que o Mister diz e propõe. `mister-manutencao-ferramentas.ts` fica de fora: é a instrução à IA, que cita o que a pessoa pergunta ("está seguro?") e
  // o que ela não pode responder. A loja de teste da avaliação também: lá está, de propósito, o que uma empresa escreveu.
  'backend/src/modules/mister/mister-acoes-manutencao.ts',
  'backend/src/modules/mister/mister-manutencao.service.ts',
  'backend/src/modules/mister/mister-manutencao-fotos.service.ts',
  'backend/src/modules/mister/mister-orcamentos.ts',
  'backend/src/modules/mister/mister-orcamentos.service.ts',
  'backend/src/modules/mister/mister-avisos-manutencao.ts',
  'backend/src/modules/mister/mister-avisos-manutencao.leitura.ts',
  'backend/src/modules/mister/mister-avisos-manutencao-nuvem.ts',
  'backend/src/modules/mister/mister-avisos-manutencao-nuvem.leitura.ts',
  'backend/src/modules/mister/mister-toques-da-manutencao.ts',
  'backend/src/modules/mister/mister-manutencao-avisos.service.ts',
];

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
  // A queda de luz (M3): quem decide é a distribuidora, e quem fala com ela é uma pessoa da loja.
  [/\b(distribuidora|eles|ela)\s+(tem|t[êe]m|deve|devem|vai|v[ãa]o|[ée] obrigad[ao]|s[ãa]o obrigad[ao]s)\s+(de\s+|que\s+|a\s+)?(te\s+|lhe\s+)?(pagar|ressarcir|indenizar)\b/i, 'promete que vão pagar'],
  [/\b(pedido|caso)\s+(vai|deve)\s+ser\s+(aceito|aprovado)\b|\bvoc[êe] tem direito\b/i, 'promete o resultado'],
  [/\b(falei|reclamei|liguei)\s+(com|para|na|à)\s+(a\s+)?(distribuidora|ouvidoria|aneel)\b|\b(abri|registrei)\s+(o|um)\s+protocolo\b/i, 'fala com a distribuidora'],
];

const porqueNao = (t: string): string[] => PROIBIDOS.filter(([re]) => re.test(t)).map(([, porque]) => porque);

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
      'A distribuidora tem de pagar o conserto.',
      'Eles vão pagar em 20 dias.',
      'O pedido vai ser aceito.',
      'Falei com a distribuidora.',
      'Abri o protocolo.',
    ];
    for (const r of ruins) expect([r, PROIBIDOS.some(([re]) => re.test(r))]).toEqual([r, true]);
    const boas = [
      'Todo dia',
      'Está em Vencimentos',
      'O aparelho está fora de uso',
      'Limpeza do duto, com laudo',
      'Procurar vazamento',
      'Consertar ou trocar?',
      'Eles têm até quinta, 28/01 para consertar, trocar ou pagar',
      'A distribuidora é obrigada a dar o número e os prazos.',
      'Pedir orçamento',
    ];
    for (const b of boas) expect([b, porqueNao(b)]).toEqual([b, []]);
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

describe('o aviso do Mister', () => {
  const aviso = (x: Partial<ManutencaoNoAviso> = {}) =>
    avisoDaManutencao({
      loja: 'Loja Centro',
      nome: 'Caixa de gordura',
      que: 'Limpeza',
      situacao: 'hora',
      proxima: '2027-02-05',
      hoje: '2027-01-21',
      empresa: true,
      quandoEncher: false,
      cada: 'A cada 90 dias',
      origem: 'Referência dos bombeiros do Rio',
      ...x,
    });
  const ONDE = 'Quando for feito, abra em Tarefas › Manutenção › Agenda e toque em "Já foi feito".';

  it('diz a loja, o que é, a data, de onde veio o prazo e onde anotar', () => {
    expect(aviso()).toEqual({
      titulo: 'Loja Centro · chegou a hora da manutenção: Caixa de gordura (limpeza)',
      detalhe: `A data é sexta, 05/02. A empresa leva dias para marcar.\n\nPrazo: a cada 90 dias. Referência dos bombeiros do Rio.\n\n${ONDE}`,
    });
    expect(aviso({ situacao: 'atrasada', proxima: '2027-01-10', nome: 'Freezer', que: 'Tirar o gelo e limpar', empresa: false, cada: 'Todo mês', origem: 'Manual do fabricante' })).toEqual({
      titulo: 'Loja Centro · manutenção atrasada: Freezer (tirar o gelo e limpar)',
      detalhe: `Era em domingo, 10/01. A equipe faz.\n\nPrazo: todo mês. Manual do fabricante.\n\n${ONDE}`,
    });
    // No dia, e o serviço que a loja escreveu sem dizer o que é.
    expect(aviso({ proxima: '2027-01-21', que: '' })).toMatchObject({ titulo: 'Loja Centro · chegou a hora da manutenção: Caixa de gordura', detalhe: expect.stringMatching(/^A data é hoje, quinta, 21\/01\. /) });
  });

  it('no que enche, a data diz de que conta saiu, e não há prazo', () => {
    const oleo = (x: Partial<ManutencaoNoAviso>) => aviso({ nome: 'Óleo usado', que: 'Coleta', quandoEncher: true, cada: 'Quando encher', origem: 'Pela venda de fritura', ...x }).detalhe;
    expect(oleo({ proxima: '2027-02-02' })).toBe(`Pela venda de fritura, enche em terça, 02/02. A empresa leva dias para marcar.\n\n${ONDE}`);
    expect(oleo({ proxima: '2027-01-21' })).toMatch(/^Pela venda de fritura, enche hoje, quinta, 21\/01\. /);
    expect(oleo({ proxima: '2027-01-19', situacao: 'atrasada', origem: 'Pelo que a loja informou' })).toMatch(/^Pelo que a loja informou, encheu em terça, 19\/01\. /);
  });

  it('nenhuma mensagem, nem o que a tela de avisos diz dela, passa do que o Regem pode dizer; valor em reais, nunca', () => {
    const { titulo, descricao } = tipoDoAviso('manutencao_na_hora');
    const ditas = [titulo, descricao];
    for (const s of SERVICOS)
      for (const situacao of ['hora', 'atrasada'] as const)
        for (const empresa of [true, false])
          for (const quandoEncher of [true, false]) {
            const a = aviso({ nome: s.nome ?? 'Freezer', que: s.que, situacao, empresa, quandoEncher, proxima: situacao === 'hora' ? '2027-02-05' : '2027-01-10' });
            ditas.push(a.titulo, a.detalhe);
          }
    expect(ditas.length).toBeGreaterThan(50);
    for (const t of ditas) expect([t, porqueNao(t), /R\$|—|–/.test(t)]).toEqual([t, [], false]);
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
