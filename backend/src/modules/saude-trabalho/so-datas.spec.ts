import 'reflect-metadata';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getMetadataStorage } from 'class-validator';
import * as ts from 'typescript';
import * as portasDoAcidente from './dto/acidente.dto';
import * as portasDaLoja from './dto/loja.dto';
import * as portasDaPessoa from './dto/saude-trabalho.dto';
import { DIZ_QUEM_ESTA_APTO, falaDeSaude, naoCabeNaFicha } from './so-datas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ DATAS. Nenhum lugar daqui guarda, pergunta ou escreve o motivo de um afastamento, o que um exame mostrou, remédio, gravidez ou
// deficiência, e nenhum texto diz que alguém está apto: ele repete o que o papel do médico disse. A varredura lê os textos e os nomes do
// código (nunca os comentários), a migration e as portas. Os corpos que voltam e a trilha da Auditoria passam por ela na spec com banco.

const RAIZ = join(__dirname, '..', '..', '..', '..');
/** Cada pasta, com quantos textos ela tem no mínimo: se a varredura deixar de ler, ela não passa em branco. */
const PASTAS: [string, number][] = [['backend/src/modules/saude-trabalho', 400], ['frontend/src/components/saude-trabalho', 400], ['frontend/src/app/saude-trabalho', 10], ['frontend/src/app/config/saude', 4]];
const SOLTOS = [
  'frontend/src/lib/saude-trabalho.ts', 'frontend/src/lib/api-saude-trabalho.ts', 'frontend/src/lib/auditoria-saude.ts', 'frontend/src/components/tarefa/saude-para-confirmar.tsx',
  'frontend/src/lib/saude-loja.ts', 'frontend/src/lib/api-saude-loja.ts', 'frontend/src/lib/saude-acidentes.ts', 'frontend/src/lib/api-saude-acidentes.ts',
  'backend/src/modules/mister/mister-avisos-saude.ts', 'backend/src/modules/mister/mister-avisos-saude.leitura.ts',
];
/** A única frase que diz o nome do que não se guarda: a do quadro "O que não fica aqui", no caso de um acidente. */
const O_QUE_NAO_FICA = 'O diagnóstico, o remédio e o código da doença.';
/** Cada migration com quantas tabelas ela cria, e as colunas de motivo que ela pode ter: o da troca de uma peça, e mais nenhuma. */
const MIGRATIONS: [string, number, string[]][] = [
  ['database/migrations/632_saude_e_seguranca.sql', 10, ['troca_motivo', 'trocar_motivo']],
  ['database/migrations/642_saude_loja_e_acidente.sql', 9, []],
];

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
    expect(achados.filter((x) => x.frase === O_QUE_NAO_FICA)).toHaveLength(1);
    expect(achados.filter((x) => x.frase !== O_QUE_NAO_FICA).flatMap(oQueNaoPode)).toEqual([]);
    expect(new Set(achados.map((x) => x.onde.split(':')[0]))).toEqual(new Set(SOLTOS));
  });

  it.each(MIGRATIONS)('%s não tem coluna de motivo, a não ser o da troca de uma peça, nem palavra de saúde ou de culpa', (arquivo, tabelas, motivos) => {
    const sql = readFileSync(join(RAIZ, arquivo), 'utf8').replace(/--.*$/gm, '');
    expect(falaDeSaude(sql)).toBeNull();
    expect(new Set(sql.match(/\w*motivo\w*/g) ?? [])).toEqual(new Set(motivos));
    expect(sql).not.toMatch(/culp|laudo|receita|medic|\bcid\b/i);
    expect(sql.match(/create table if not exists sst_\w+/g)).toHaveLength(tabelas);
  });

  it('a ficha do acidente tem estas colunas, e nenhuma para o que o médico escreveu, o motivo dos dias parados ou de quem foi a culpa', () => {
    const sql = readFileSync(join(RAIZ, MIGRATIONS[1][0]), 'utf8').replace(/--.*$/gm, '');
    const corpo = sql.match(/create table if not exists sst_acidente \(([\s\S]*?)\n\);/)![1];
    const colunas = [...corpo.matchAll(/^ {2}(?!constraint)([a-z_]+) /gm)].map((m) => m[1]);
    expect(colunas).toEqual([
      'id', 'ordem', 'tenant_id', 'unidade_id', 'colaborador_id', 'dia', 'hora', 'onde', 'fazia', 'viu', 'parte', 'atendida', 'atendida_onde', 'atendida_hora', 'equipamento',
      // Aponta para o do ponto, que também não guarda o motivo.
      'afastamento_id',
      'numero', 'comunicado_em', 'numero_em', 'numero_por', 'numero_por_nome', 'o_que_falhou', 'entendido_em', 'entendido_por', 'entendido_por_nome',
      'pedido', 'anotado_por', 'anotado_por_nome', 'anotado_em', 'atualizado_em', 'desfeito_em', 'desfeito_por', 'desfeito_por_nome',
    ]);
  });

  it('os campos das portas são estes: o novo entra aqui com o que guarda, e nenhum é lugar de escrever sobre a pessoa', () => {
    const campos = Object.fromEntries(
      Object.entries({ ...portasDaPessoa, ...portasDaLoja, ...portasDoAcidente }).flatMap(([nome, Classe]) => {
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
      DoToque: 'pedido versao',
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
      // `canalDenuncia`: por onde a pessoa reclama. O que ela diz lá nunca passa pelo Regem.
      AjustesDto: 'avisar canalDenuncia confirma exames gerenteVeAcidentes guardarAnos lembrar lembrarPausa maquinaSoTreinado maquinas segurarPressa versao',
      // Os da parte "Loja". `oQue`: o que falta fazer nela, sem nada sobre a saúde de ninguém.
      QualLojaDto: 'loja',
      ProgramaDto: 'feitoEm pedido saudeMental versao',
      AcaoDto: 'ate oQue pedido quem',
      AcaoFeitaDto: 'dia',
      NomearDto: 'de pedido pessoa pin versao',
      TreinoDaPrevencaoDto: 'dia',
      TodoDiaDto: 'ligado',
      PublicarNoMuralDto: 'pedido versao',
      EntraramDto: 'hora pedido quem',
      DecidirTextoDto: 'decisao',
      // Os do acidente. Onde se escreve (`onde`, `fazia`, `viu`, `atendidaOnde`, `oQueFalhou`, `texto` e o `oQue` de cada ação), o serviço recusa o que
      // o médico disse e de quem foi a culpa. `afastamento`: qual dos que estão no ponto, que também não guarda o motivo.
      QualLojaDoAcidenteDto: 'loja',
      ListaDosAcidentesDto: 'busca loja situacao',
      AbrirAcidenteDto: 'dia hora loja pedido pessoa',
      FichaDto: 'atendida atendidaHora atendidaOnde dia equipamento fazia hora onde parte versao viu',
      AfastamentoDoAcidenteDto: 'afastamento versao',
      MandarAoContadorDto: 'pedido pessoas pin texto versao',
      NumeroDaComunicacaoDto: 'dia numero versao',
      AcaoDaCausaDto: 'ate oQue quem',
      CausaDto: 'acoes oQueFalhou pedido versao',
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

  it.each([
    ['o que houve', [
      'Tirava o cesto do óleo', 'Queimou a mão na fritadeira nova', 'Queimou a mão no óleo, sem gravidade', 'Cortou o dedo no fatiador, com a máquina ligada', 'Caiu da moto na volta da entrega', 'Levou choque ao ligar o freezer',
      'Escorregou no óleo e bateu o braço no fogão', 'O piso estava molhado e sem placa', 'Bateu a cabeça na coifa e desmaiou', 'Torceu o pé no degrau', 'Primeiro dia dela na chapa', 'Segundo andar, na escada', 'na UPA', 'Santa Casa',
    ]],
    ['quem viu, com o nome que parece outra coisa', ['Téo', 'Cida', 'Cid, a 10 metros', 'O Cid e 20 clientes viram']],
    ['a faca cega, o nó cego e o barulho surdo', [
      'A faca estava cega e escorregou.', 'A faca, que estava cega, escorregou', 'A faca da cozinheira está cega', 'A faca de cortar pão que ela pegou na gaveta do balcão estava muito cega', 'Trocar as facas cegas e afiar uma vez por semana.',
      'Afiar facas e tesouras cegas', 'O cutelo estava cego', 'O avental ficou preso num nó cego', 'Ficava no ponto cego da câmera', 'Procurou o disjuntor às cegas', 'Ouviu um barulho surdo na coifa',
    ]],
    ['a luz deficiente e o lugar de quem precisa dele', [
      'A iluminação da câmara fria estava deficiente.', 'A luz do corredor era deficiente', 'Faltava manutenção: deficiência na ventilação da coifa.', 'Deficiências na limpeza do piso', 'O piso tem deficiência na drenagem',
      'Escorregou na rampa para deficientes', 'Fazer a rampa para cadeirante', 'Trocar o piso tátil para deficientes visuais', 'A vaga de gestante estava ocupada', 'Banheiro PCD sem barra',
    ]],
    ['a luva cirúrgica e o ar comprimido', [
      'Usava luva cirúrgica, e não a de malha de aço.', 'Luva nitrílica azul cirúrgica', 'Tirou a máscara cirúrgica', 'Faca de aço cirúrgico', 'Luva antialérgica', 'Luva anti-alérgica', 'Limpava a chapa com ar comprimido',
    ]],
    ['o laudo e o atestado de uma coisa', [
      'O laudo da instalação elétrica estava vencido.', 'Refazer o laudo elétrico da cozinha.', 'Pedir o laudo técnico da coifa', 'Renovar o laudo do gás', 'O laudo do prédio venceu', 'Fazer o laudo de ruído da cozinha', 'Laudo ergonômico do caixa',
      'O gerente tem o laudo da coifa', 'A coifa estava sem laudo', 'Laudo do engenheiro sobre a marquise', 'Atestado dos bombeiros', 'Atestado de brigada de incêndio vencido', 'O extintor atestado pelo Inmetro',
      'Fazer o laudo da moto', 'Guardar o laudo do entregador de moto em Vencimentos', 'Pedir o laudo novo ao engenheiro', 'Combinar o laudo com o engenheiro',
    ]],
    ['o nome do lugar onde a pessoa foi atendida', [
      'Clínica de Fraturas São José', 'Clínica de Ortopedia e Fraturas', 'Clínica Médica e Cirúrgica Boa Vista', 'Hospital do Câncer, no pronto atendimento', 'Hospital Psiquiátrico', 'Instituto Nacional de Câncer', 'Centro de Diabetes', 'Setor de fraturas do hospital',
    ]],
    ['a depressão do piso, e quem anda depressa', [
      'Tropeçou numa depressão do piso, perto do freezer.', 'O piso da cozinha tem uma depressão', 'Pisou numa depressão da calçada', 'A moto caiu numa depressão da rua', 'Saiu depressa para atender o telefone',
    ]],
    ['o remédio de barata, o transtorno do salão e a vacina de todos', [
      'Passava remédio de barata atrás da geladeira.', 'Passar remédio para rato no depósito', 'Remédio contra insetos', 'Remediar o vazamento da pia', 'Para não dar transtorno no salão, foi pela escada de serviço.', 'Evitar transtornos ao cliente',
      'O cliente teve transtorno com a entrega', 'Levar a equipe para tomar a vacina da hepatite A', 'O agente da dengue estava na loja', 'Vacina da febre amarela para a equipe', 'Em fevereiro o piso já estava solto',
    ]],
    ['o diagnóstico do freezer, a receita da casa e a entrega abortada', [
      'Pedir o diagnóstico do freezer', 'O técnico diagnosticou o defeito no freezer', 'Seguia a receita da maionese', 'A receita pede óleo a 180 graus.', 'Seguia o receituário da maionese', 'Receituário padrão da casa', 'Abortou a entrega e voltou para a loja',
      'O depósito é um labirinto', 'Fez um exame na UPA', 'Tinha feito o exame em outubro',
      'O exame é feito no horário normal', 'Faz o exame no expediente normal', 'O exame foi num dia normal de trabalho', 'Marcaram os exames em dias normais', 'O exame ficou num horário ruim',
    ]],
    ['a pressão do gás, da água e da panela', [
      'A mangueira estava com pressão alta e soltou.', 'A água saiu com a pressão muito alta', 'A pressão alta do gás soltou a mangueira', 'Lavava o piso com a lavadora de alta pressão', 'A panela de pressão abriu', 'Fazer tudo sem pressão',
    ]],
  ] as [string, string[]][])('na ficha do acidente cabe %s', (_, textos) => {
    expect(textos.map((t) => [t, naoCabeNaFicha(t)])).toEqual(textos.map((t) => [t, null]));
  });

  it.each([
    ['o que a pessoa tem', [
      ['A moça é cega de um olho', 'cega'], ['O colega cego não viu o piso molhado', 'cego'], ['A faca do colega cego', 'cego'], ['A faca caiu perto da cliente, que é cega', 'cega'], ['Machucou o olho com a faca e ficou cega', 'cega'],
      ['Esbarrou no cego', 'cego'], ['O colega é surdo e não ouviu o aviso.', 'surdo'], ['Ela é deficiente visual.', 'deficiente'], ['Caiu da escada e é deficiente', 'deficiente'], ['Pessoa com deficiência na rampa', 'deficiência'],
      ['Caiu no piso por deficiência de ferro', 'deficiência'], ['Ele tem depressão.', 'depressão'], ['Afastada por depressão', 'depressão'], ['Ela tem transtorno de ansiedade', 'transtorno', 'ansiedade'], ['O colega tem transtorno', 'transtorno'],
      ['Ela está grávida de cinco meses.', 'grávida'], ['Tem câncer', 'câncer'], ['Tem alergia a luva de látex', 'alergia'], ['Agente com a dengue', 'dengue'], ['Voltou da licença por infarto', 'infarto'],
      ['Teve um enfarte', 'enfarte'], ['Ela está com pressão alta', 'pressão alta'], ['Mediram, e a pressão dela estava baixa', 'pressão dela estava baixa'], ['Limpava a máquina, e ele tem pressão alta', 'pressão alta'],
    ]],
    ['o que ela tomou, ou fez', [
      ['Tomou remédio para dor antes do turno.', 'remédio'], ['Remédio de piolho', 'Remédio'], ['Tomou um comprimido', 'comprimido'], ['Ele é diabético e toma insulina.', 'diabético', 'insulina'], ['Fez uma cirurgia no joelho', 'cirurgia'],
      ['Está no centro cirúrgico', 'cirúrgico'], ['Foi à clínica para cirurgia no dedo', 'cirurgia'], ['Usava a luva por causa da ferida cirúrgica', 'cirúrgica'], ['Ela abortou', 'abortou'],
      ['Tomou dipirona e voltou', 'dipirona'], ['Estava com febre', 'febre'], ['Passou um analgésico', 'analgésico'], ['Tomou anti-inflamatório', 'anti-inflamatório'],
    ]],
    ['o que o médico disse', [
      ['O médico deu atestado de 15 dias.', 'atestado'], ['O atestado venceu ontem', 'atestado'], ['Caiu da moto e apresentou atestado', 'atestado'], ['Está no laudo', 'laudo'], ['O laudo dela diz que quebrou', 'laudo'], ['Pedir o laudo do entregador', 'laudo'], ['Mandar o laudo novo dela', 'laudo'],
      ['Cortou o dedo na máquina e o laudo saiu', 'laudo'], ['Fraturou o punho, CID S62.5.', 'Fraturou', 'CID S62.5'], ['cid s61', 'cid s61'], ['Queimadura de segundo grau.', 'segundo grau'], ['queimadura de 2º grau', '2º grau'],
      ['Foi ao hospital com fratura no punho', 'fratura'], ['Entorse no pé', 'Entorse'], ['Traumatismo craniano', 'Traumatismo'], ['Receitou pomada', 'Receitou'], ['O receituário do médico', 'receituário'], ['Prescreveu repouso', 'Prescreveu'],
      ['CRM 12345', 'CRM'], ['A mão está com infecção', 'infecção'], ['O diagnóstico do médico foi outro', 'diagnóstico'],
      ['O exame dela deu alterado', 'exame dela deu alterado'], ['Foi reprovado no exame', 'reprovado no exame'],
      ['O exame deu normal', 'exame deu normal'], ['Exame veio normal', 'Exame veio normal'], ['Trouxe os exames normais', 'exames normais'], ['O exame, feito no horário normal, deu ruim. O outro exame deu ruim', 'exame deu ruim'],
    ]],
  ] as [string, string[][]][])('e não cabe %s: a recusa traz cada palavra, como a pessoa escreveu', (_, casos) => {
    expect(casos.map(([t]) => [t, naoCabeNaFicha(t)])).toEqual(casos.map(([t, ...palavras]) => [t, { porque: ['saude'], palavras }]));
  });

  it('nem de quem foi a culpa; no texto de muitas linhas vêm todas as palavras de uma vez, na ordem dele e sem repetir', () => {
    const culpa: [string, string][] = [
      ['Foi culpa do João, que deixou o óleo no chão.', 'culpa'], ['Ninguém teve culpa', 'culpa'], ['Ela foi a culpada', 'culpada'], ['Culpou o colega', 'Culpou'], ['por culpa da pressa', 'culpa'],
    ];
    expect(culpa.map(([t]) => [t, naoCabeNaFicha(t)])).toEqual(culpa.map(([t, palavra]) => [t, { porque: ['culpa'], palavras: [palavra] }]));
    const texto = 'Quem: Bia\nO que fazia: tirava o cesto do óleo, com a faca cega\nO médico deu ATESTADO e viu fratura.\nA culpa foi do Téo\nOutro atestado\nLaudo da coifa em dia';
    expect(naoCabeNaFicha(texto)).toEqual({ porque: ['saude', 'culpa'], palavras: ['ATESTADO', 'fratura', 'culpa'] });
    // O acento que vem solto da letra, como alguns celulares mandam, volta junto dela.
    expect(naoCabeNaFicha('Estava grávida'.normalize('NFD'))).toEqual({ porque: ['saude'], palavras: ['grávida'] });
  });

  it('o que se digita não aceita uma palavra de saúde, e o nome de gente passa', () => {
    const { TreinoDto, GrupoDto } = portasDaPessoa;
    const recusados = (Classe: any, corpo: object): string[] => {
      const { validateSync } = jest.requireActual('class-validator');
      return validateSync(Object.assign(new Classe(), corpo)).map((e: any) => e.property);
    };
    const treino = (ensinou: unknown) => recusados(TreinoDto, { treino: 'moedor', dia: '2027-02-23', ensinou, versao: 'a'.repeat(24), pedido: '00000000-0000-4000-8000-000000000001' });
    for (const nome of ['Rafael', "Ana D'Ávila", 'Zé', 'João da Silva Jr.', 'Cida', 'Diego Ansiães']) expect([nome, treino(nome)]).toEqual([nome, []]);
    for (const nome of ['X', 'Rafael, que está de atestado por hérnia', 'grávida', 'Rafael <b>', 'Rafael\nMoura', ' Rafael', 5, null]) expect([nome, treino(nome)]).toEqual([nome, ['ensinou']]);
    const grupo = (...equipamento: unknown[]) => recusados(GrupoDto, { meses: 12, origem: 'programa', maquinas: [], equipamento, versao: 'a'.repeat(24) });
    expect(grupo('Luva de aço', "Bota 40/41, n.º 2", 'Óculos (incolor)', 'Luva cirúrgica', 'Máscara cirúrgica', 'Luva anti-alérgica')).toEqual([]);
    for (const peca of ['Colete para gestante', 'Cinta para hérnia', 'x', 'Luva; drop', 'Luva\tnova']) expect([peca, grupo(peca)]).toEqual([peca, ['equipamento']]);
  });
});
