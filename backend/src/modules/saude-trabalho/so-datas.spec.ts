import 'reflect-metadata';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getMetadataStorage } from 'class-validator';
import * as ts from 'typescript';
import * as portas from './dto/saude-trabalho.dto';
import { DIZ_QUEM_ESTA_APTO, falaDeSaude } from './so-datas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ DATAS. Nenhum lugar daqui guarda, pergunta ou escreve o motivo de um afastamento, o que um exame mostrou, remédio, gravidez ou
// deficiência, e nenhum texto diz que alguém está apto: ele repete o que o papel do médico disse. A varredura lê os textos e os nomes do
// código (nunca os comentários), a migration e as portas. Os corpos que voltam e a trilha da Auditoria passam por ela na spec com banco.

const RAIZ = join(__dirname, '..', '..', '..', '..');
/** Cada pasta, com quantos textos ela tem no mínimo: se a varredura deixar de ler, ela não passa em branco. */
const PASTAS: [string, number][] = [['backend/src/modules/saude-trabalho', 400], ['frontend/src/components/saude-trabalho', 400], ['frontend/src/app/saude-trabalho', 10], ['frontend/src/app/config/saude', 4]];
const SOLTOS = [
  'frontend/src/lib/saude-trabalho.ts', 'frontend/src/lib/api-saude-trabalho.ts', 'frontend/src/lib/auditoria-saude.ts', 'frontend/src/components/tarefa/saude-para-confirmar.tsx',
  'backend/src/modules/mister/mister-avisos-saude.ts', 'backend/src/modules/mister/mister-avisos-saude.leitura.ts',
];
const MIGRATION = 'database/migrations/632_saude_e_seguranca.sql';

interface Achado {
  onde: string;
  o: 'texto' | 'consulta' | 'nome';
  frase: string;
}
/** `treinosQueVencem` → "treinos que vencem". */
const emPalavras = (nome: string): string => nome.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/_/g, ' ');

function lerCodigo(arquivo: string, conteudo: string): Achado[] {
  const fonte = ts.createSourceFile(arquivo, conteudo, ts.ScriptTarget.ES2021, true, arquivo.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const achados: Achado[] = [];
  const andar = (no: ts.Node, naConsulta = false): void => {
    if (ts.isImportDeclaration(no) || ts.isExportDeclaration(no)) return;
    const guardar = (o: Achado['o'], frase: string): void => {
      if (/\p{L}{2}|[—–]/u.test(frase)) achados.push({ onde: `${arquivo}:${fonte.getLineAndCharacterOfPosition(no.getStart(fonte)).line + 1}`, o, frase: frase.replace(/\s+/g, ' ').trim() });
    };
    const consulta = naConsulta || (ts.isTaggedTemplateExpression(no) && no.tag.getText(fonte) === 'sql');
    if (ts.isStringLiteral(no) || ts.isNoSubstitutionTemplateLiteral(no) || ts.isJsxText(no)) guardar(consulta ? 'consulta' : 'texto', no.text);
    if (ts.isTemplateExpression(no)) guardar(consulta ? 'consulta' : 'texto', [no.head.text, ...no.templateSpans.map((s) => s.literal.text)].join('X'));
    if (ts.isIdentifier(no)) guardar('nome', emPalavras(no.text));
    ts.forEachChild(no, (filho) => andar(filho, consulta));
  };
  andar(fonte);
  return achados;
}

function oQueNaoPode({ onde, o, frase }: Achado): string[] {
  const palavra = falaDeSaude(frase);
  return [
    ...(palavra ? [`${onde} · fala de saúde ("${palavra}"): ${frase}`] : []), ...(o === 'texto' && DIZ_QUEM_ESTA_APTO.test(frase) ? [`${onde} · diz quem está apto: ${frase}`] : []),
    ...(o === 'texto' && /[—–]/.test(frase) ? [`${onde} · tem travessão: ${frase}`] : []),
  ];
}

/** `so-datas.ts` é a lista das palavras: só ele as escreve. */
const daPasta = (pasta: string): string[] =>
  readdirSync(join(RAIZ, pasta), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? daPasta(`${pasta}/${e.name}`) : /\.tsx?$/.test(e.name) && !/spec\.tsx?$/.test(e.name) && e.name !== 'so-datas.ts' ? [`${pasta}/${e.name}`] : [],
  );

describe('só datas', () => {
  it.each(PASTAS)('nenhum texto, consulta ou nome de %s fala da saúde de alguém', (pasta, minimo) => {
    const achados = daPasta(pasta).flatMap((a) => lerCodigo(a, readFileSync(join(RAIZ, a), 'utf8')));
    expect(achados.flatMap(oQueNaoPode)).toEqual([]);
    expect(achados.filter((x) => x.o === 'texto').length).toBeGreaterThan(minimo);
  });

  it('nem os arquivos soltos, da tela e do aviso do Mister', () => {
    const achados = SOLTOS.flatMap((a) => lerCodigo(a, readFileSync(join(RAIZ, a), 'utf8')));
    expect(achados.flatMap(oQueNaoPode)).toEqual([]);
    expect(new Set(achados.map((x) => x.onde.split(':')[0]))).toEqual(new Set(SOLTOS));
  });

  it('a migration não tem coluna de motivo, a não ser o da troca de uma peça, e nenhuma palavra de saúde', () => {
    const sql = readFileSync(join(RAIZ, MIGRATION), 'utf8').replace(/--.*$/gm, '');
    expect(falaDeSaude(sql)).toBeNull();
    expect(new Set(sql.match(/\w*motivo\w*/g))).toEqual(new Set(['troca_motivo', 'trocar_motivo']));
    expect(sql.match(/create table if not exists sst_\w+/g)).toHaveLength(10);
  });

  it('os campos das portas são estes: o novo entra aqui com o que guarda, e nenhum é lugar de escrever sobre a pessoa', () => {
    const campos = Object.fromEntries(
      Object.entries(portas).flatMap(([nome, Classe]) => {
        if (typeof Classe !== 'function') return [];
        const dela = getMetadataStorage().getTargetValidationMetadatas(Classe, '', true, false).map((m) => m.propertyName);
        return dela.length ? [[nome, [...new Set(dela)].sort().join(' ')]] : [];
      }),
    );
    expect(campos).toEqual({
      FiltroDaEquipeDto: 'busca loja situacao',
      ExameDto: 'dia pedido pode tipo versao',
      MudancaDto: 'dia funcao pedido versao',
      // `ensinou`: o nome de quem ensinou, só letras.
      TreinoDto: 'dia ensinou pedido treino versao',
      // `peca`: uma das que a gaveta ofereceu.
      EntregaDto: 'ca dia peca pedido quantidade trocaMotivo versao',
      TrocarDto: 'entrega motivo versao',
      SoOToqueDto: 'pedido',
      DesfazerDto: 'anotacao que',
      DataDeUmaPessoaDto: 'dia id',
      DatasDto: 'pedido pessoas',
      MarcarDto: 'dia pessoas',
      // `confirmacao`: "enviar" e o número.
      MandarDto: 'confirmacao dia pedido pessoas versao',
      GrupoDeUmaFuncaoDto: 'grupo id',
      FuncoesDto: 'funcoes',
      // `equipamento`: o nome das peças que o grupo pede.
      GrupoDto: 'equipamento maquinas meses origem versao',
      ClinicaDto: 'email nome telefone versao',
      AjustesDto: 'avisar confirma exames guardarAnos lembrar maquinas versao',
    });
  });

  it('a guarda reprova cada palavra, em qualquer lugar, e deixa passar o que não é dela', () => {
    const pega = (codigo: string, arquivo = 'x.ts'): string[] => lerCodigo(arquivo, codigo).flatMap(oQueNaoPode).map((x) => x.split(' · ')[1].split(/[:(]/)[0].trim());
    expect(pega(`const a = 'Está de atestado por hérnia de disco';`)).toEqual(['fala de saúde']);
    expect(pega('const a = `Voltou da licença: CID M54.5, ${dia}`;')).toEqual(['fala de saúde']);
    expect(pega('const q = sql`select diagnostico from sst_exame`;')).toEqual(['fala de saúde']);
    expect(pega('interface X { estaGravida: boolean }')).toEqual(['fala de saúde']);
    expect(pega('const T = () => <p>Remédio controlado</p>;', 'x.tsx')).toEqual(['fala de saúde']);
    expect(pega(`const a = 'O Rui está apto para a chapa';`)).toEqual(['diz quem está apto']);
    expect(pega(`const a = 'Exame — em dia';`)).toEqual(['tem travessão']);
    expect(
      pega(`
        // Comentário sobre gravidez e doença — a regra.
        import x from './doenca';
        const q = sql\`select (a.aso_resultado = 'apto') from admissao a\`;
        const b = ['O papel diz que pode trabalhar na função.', 'Luva antialérgica', 'Cida e Cid', 'Protetor de ouvido', 'NR-7, item 7.5.9'];
      `),
    ).toEqual([]);
  });

  it('o que se digita não aceita uma palavra de saúde, e o nome de gente passa', () => {
    const { TreinoDto, GrupoDto } = portas;
    const recusados = (Classe: any, corpo: object): string[] => {
      const { validateSync } = jest.requireActual('class-validator');
      return validateSync(Object.assign(new Classe(), corpo)).map((e: any) => e.property);
    };
    const treino = (ensinou: unknown) => recusados(TreinoDto, { treino: 'moedor', dia: '2027-02-23', ensinou, versao: 'a'.repeat(24), pedido: '00000000-0000-4000-8000-000000000001' });
    for (const nome of ['Rafael', "Ana D'Ávila", 'Zé', 'João da Silva Jr.', 'Cida', 'Diego Ansiães']) expect([nome, treino(nome)]).toEqual([nome, []]);
    for (const nome of ['X', 'Rafael, que está de atestado por hérnia', 'grávida', 'Rafael <b>', 'Rafael\nMoura', ' Rafael', 5, null]) expect([nome, treino(nome)]).toEqual([nome, ['ensinou']]);
    const grupo = (...equipamento: unknown[]) => recusados(GrupoDto, { meses: 12, origem: 'programa', maquinas: [], equipamento, versao: 'a'.repeat(24) });
    expect(grupo('Luva de aço', "Bota 40/41, n.º 2", 'Óculos (incolor)')).toEqual([]);
    for (const peca of ['Colete para gestante', 'x', 'Luva; drop', 'Luva\tnova']) expect([peca, grupo(peca)]).toEqual([peca, ['equipamento']]);
  });
});
