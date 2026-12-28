import { asPlacas, camerasNaParteDaGerencia, faixaDasCameras, oCombinado, ondeEQuando, ondeTemCamera, quemVeAsImagens } from './cameras.frases';
import {
  AsCameras, CameraDaLoja, GUARDA_COMBINADA, LADO_DA_PLACA_CM, LUGARES, Lugar, PlacaDaLoja, QuemVe, TEXTO_DA_PLACA, acertoSemNome, guardaCombinada, guardaDoGravador, leiDaPlaca,
  lugarIntimo, mesesDeNovo, nomeDaCamera, oQueElaPega, paraAcertar, perguntoDeNovo, placasDaLoja, porQueNaoPode, portaQuePega, recusaDaCamera, situacaoDasCameras, temEnderecoOuSenha,
} from './cameras.regras';
import { faixaDoDesenho, listaDoDesenho, noDesenho, pecasDoDesenho, quadroDoDesenho } from './prototipo.teste-spec';

// AS CÂMERAS DA LOJA (CD2) — a prova é o PRÓPRIO script do protótipo: as duas lojas dele, com os mesmos lugares, dias e placas, têm de dar a mesma
// faixa, os mesmos acertos, as mesmas listas e as mesmas datas. Depois, os casos que o desenho não tem.

const HOJE = noDesenho<string>('HOJE');
const EU = 'eu';

type CamDoDesenho = { cams: [string, string, string, string][]; acerta: string[]; veem: string[]; dias: number; som: boolean; placas: [string, string][]; sem: string[]; equipe: string; conf: string };
const CAM = noDesenho<Record<'norte' | 'centro', CamDoDesenho>>('CAM');
const LUGAR: Record<string, Lugar> = { Salão: 'salao', Caixa: 'caixa', Corredor: 'corredor', Estoque: 'estoque', Cozinha: 'cozinha', 'Porta dos fundos': 'fundos' };
const PLACA: Record<string, PlacaDaLoja['lugar']> = { 'Na entrada': 'entrada', 'Na porta dos fundos': 'fundos' };

/** A loja do desenho, no formato do servidor. A placa que falta não é gravada: ela é cobrada pelo lugar em que há câmera. */
function daLoja(k: 'norte' | 'centro'): AsCameras {
  const d = CAM[k];
  return {
    tem: true,
    cameras: d.cams.map(([nome, mostra], i): CameraDaLoja => ({ id: `${k}-${i}`, lugar: LUGAR[nome], nome: null, mostra, pegaPorta: !!lugarIntimo(mostra) })),
    quem: d.veem.map((v, i): QuemVe =>
      v === 'você' ? { id: `q${i}`, papel: 'equipe', nome: 'Dona Lia', colaboradorId: EU }
        : v.startsWith('o técnico') ? { id: `q${i}`, papel: 'instalou', nome: null, colaboradorId: null } : { id: `q${i}`, papel: 'equipe', nome: `${v} Alves`, colaboradorId: `c-${v}` }),
    placas: d.placas.map(([onde, postaEm]) => ({ lugar: PLACA[onde], postaEm })),
    guardaDias: d.dias,
    som: d.som,
    conferidaEm: d.conf,
  };
}
const equipeDe = (k: 'norte' | 'centro') => {
  const [confirmaram, de] = CAM[k].equipe.match(/\d+/g)!.map(Number);
  return { titulo: 'Aviso das câmeras', confirmaram, de };
};

describe('as duas lojas do protótipo', () => {
  it.each(['norte', 'centro'] as const)('%s: a faixa, os acertos, as câmeras, as placas e o combinado saem iguais aos do desenho', (k) => {
    const pecas = pecasDoDesenho('renderCam', { 'k-loja': k });
    const c = daLoja(k);
    expect(situacaoDasCameras(c, GUARDA_COMBINADA, 6, HOJE)).toBe('acertar');
    expect(faixaDasCameras(c, GUARDA_COMBINADA, 6, HOJE)).toEqual(faixaDoDesenho(pecas['k-faixa']));
    expect(paraAcertar(c, GUARDA_COMBINADA).map((a) => ({ titulo: a.titulo, texto: a.detalhe, tom: null, marca: a.botao }))).toEqual(listaDoDesenho(pecas['k-pede']));
    expect(ondeTemCamera(c).map(({ id: _, ...l }) => l)).toEqual(listaDoDesenho(pecas['k-cams']));
    expect(asPlacas(c).map(({ id: _, ...l }) => l)).toEqual(listaDoDesenho(pecas['k-placa']));
    const combinado = oCombinado(c, { combinado: GUARDA_COMBINADA, meses: 6, hoje: HOJE, eu: EU, equipe: equipeDe(k) });
    expect(combinado.map((l) => (l.rotulo === 'A equipe sabe' ? { rotulo: l.rotulo, valor: l.valor } : l))).toEqual(quadroDoDesenho(pecas['k-comb']));
    expect(pecas['k-onde']).toBe(ondeEQuando(noDesenho<string>(`LOJAS.${k}.nome`), c.conferidaEm));
  });

  it('cada acerto tem a frase, a foto e o botão do diálogo do desenho', () => {
    const ACERTO = noDesenho<Record<string, string[]>>('ACERTO');
    const nossos = [...paraAcertar(daLoja('norte'), GUARDA_COMBINADA), ...paraAcertar(daLoja('centro'), GUARDA_COMBINADA)];
    expect(Object.fromEntries(nossos.map((a) => [a.tipo, [a.titulo, a.detalhe, a.botao, a.foto ?? '', a.ajuda]]))).toEqual(ACERTO);
    // O alvo diz em que câmera, em que pessoa e em que placa mexer.
    expect(nossos.map((a) => [a.tipo, a.alvo])).toEqual([['virei', 'norte-2'], ['acesso', 'q2'], ['gravador', null], ['som', null], ['placa', 'fundos']]);
    // Só o do gravador leva os dias que a pessoa viu no botão.
    expect(nossos.filter((a) => a.dias !== undefined).map((a) => [a.tipo, a.dias])).toEqual([['gravador', 30]]);
  });

  it('a gerente da Loja Centro recebe a placa na parte dela, como no desenho', () => {
    const [titulo, texto, botao] = noDesenho<string[]>('ACERTO.placa');
    expect(camerasNaParteDaGerencia(daLoja('centro'), GUARDA_COMBINADA, 6, HOJE)).toEqual([{ titulo, texto, botao, acerto: paraAcertar(daLoja('centro'), GUARDA_COMBINADA)[0] }]);
  });

  it('a pergunta volta em 6 meses, no dia que o desenho dá', () => {
    const { cameras } = noDesenho<{ cameras: string[] }>('{ cameras: [maisMeses(CAM.norte.conf, 6), maisMeses(CAM.centro.conf, 6)] }');
    expect([perguntoDeNovo(CAM.norte.conf, 6), perguntoDeNovo(CAM.centro.conf, 6)]).toEqual(cameras);
    expect(perguntoDeNovo('2027-08-31', 6)).toBe('2028-02-29');
    expect(perguntoDeNovo('2027-08-31', 7)).toBe(perguntoDeNovo('2027-08-31', 6)); // valor que ninguém escolhe cai no de fábrica
  });

  it('a placa leva o texto da cidade de São Paulo, igual ao do protótipo', () => {
    expect(TEXTO_DA_PLACA).toBe('O ambiente está sendo filmado. As imagens gravadas são confidenciais e protegidas, nos termos da lei.');
    expect(LADO_DA_PLACA_CM).toBe(30);
  });
});

describe('câmera em lugar íntimo', () => {
  it.each([
    ['Banheiro', 'banheiro'], ['BANHEIRO feminino', 'banheiro'], ['banheiros', 'banheiro'], ['lavabo', 'banheiro'], ['Toalete', 'banheiro'], ['W.C.', 'banheiro'], ['w. c. dos clientes', 'banheiro'],
    ['wc', 'banheiro'], ['Sanitário', 'banheiro'], ['fraldário', 'banheiro'], ['chuveiro da equipe', 'banheiro'], ['Vestiário', 'vestiario'], ['vestiarios', 'vestiario'], ['vestuário da equipe', 'vestiario'],
    ['trocador', 'vestiario'], ['troca de roupa', 'vestiario'], ['Provador', 'provador'], ['provadores', 'provador'], ['alojamento', 'dormitorio'], ['Dormitório', 'dormitorio'],
  ])('"%s" é %s', (texto, onde) => {
    expect(lugarIntimo(texto)).toBe(onde);
  });
  it.each(['Salão', 'Porta dos fundos', 'corredor', 'Balcão e gaveta', 'Prateleiras', 'cozinha', 'Entrada de serviço', 'depósito de bebidas', 'WhatsApp', 'aprovador de notas', '', null, undefined])('"%s" não é', (texto) => {
    expect(lugarIntimo(texto)).toBeNull();
  });
  it('a recusa diz o motivo e o que fazer, e nenhum lugar da lista é íntimo', () => {
    expect(recusaDaCamera('vestiario')).toMatch(/^Câmera em vestiário não pode, nem para achar quem pegou alguma coisa\. A Justiça do Trabalho condena/);
    expect(recusaDaCamera('banheiro')).toContain('escolha esse lugar e marque que ela pega a porta');
    for (const l of LUGARES) expect(lugarIntimo(nomeDaCamera({ lugar: l, nome: null }))).toBeNull();
  });
  it('a lei de Minas entra só onde ela fala: banheiro, vestiário e provador', () => {
    for (const onde of ['banheiro', 'vestiario', 'provador'] as const) expect(porQueNaoPode(onde)).toMatch(/A Justiça do Trabalho condena .+, e em Minas Gerais a lei proíbe\.$/);
    expect(porQueNaoPode('dormitorio')).toMatch(/A Justiça do Trabalho condena quem filma a equipe ali\.$/);
    // Na conversa vai só o motivo: "escolha esse lugar e marque" é da tela.
    for (const onde of ['banheiro', 'vestiario', 'provador', 'dormitorio'] as const) expect(recusaDaCamera(onde)).toMatch(new RegExp(`^${porQueNaoPode(onde).replace(/\./g, '\\.')} Se ela fica em outro lugar`));
  });
  it.each([
    ['Pega a porta do vestiário', true], ['porta do banheiro', true], ['A entrada do provador', true], ['Corredor, em frente ao banheiro', true], ['acesso ao vestiario', true],
    ['Mesas e entrada', false], ['Balcão e gaveta', false], ['Não pega a porta do banheiro', false], ['corredor sem pegar o vestiário', false], ['', false], [null, false],
  ])('o que ela pega: "%s" entra, e só a que pega a porta fica marcada para virar', (texto, pegaPorta) => {
    expect(oQueElaPega(texto)).toEqual({ pegaPorta, recusa: null });
  });
  it.each([
    ['Dentro do banheiro', 'banheiro'], ['O vestiário da equipe', 'vestiario'], ['A porta do vestiário por dentro', 'vestiario'], ['provadores', 'provador'], ['pias do banheiro', 'banheiro'],
  ])('o que ela pega: "%s" é câmera lá dentro, e não entra', (texto, onde) => {
    expect(oQueElaPega(texto)).toEqual({ pegaPorta: false, recusa: onde });
  });
  it.each(['rtsp://192.0.2.7/canal1', 'http://192.0.2.7', '192.0.2.7 porta 554', 'www.nuvem-da-camera.exemplo', 'loja.camera.com.br', 'Salão, senha 1234', 'Beto (SENHA do gravador: abc)', 'pwd 9'])(
    '"%s" tem endereço ou senha, e não entra em texto nenhum',
    (texto) => expect(temEnderecoOuSenha(texto)).toBe(true),
  );
  it.each([
    'senha: 1234', 'senha=abc', 'a senha 1234abc', 'senha é admin', 'A senha é 1234', 'senha e 1234', 'Senha admin', 'senhas: 1234 e 5678', 'a senha da câmera', 'senhas das câmeras', 'senha do DVR', 'senha do app',
    'senha do wi-fi', 'senha do Wi Fi', 'senha de acesso', 'Painel de senhas, senha: 1234', 'password', 'PWD=1',
  ])('"%s" é a senha de entrar, e não entra', (texto) => expect(temEnderecoOuSenha(texto)).toBe(true));
  it.each([
    'TV de senhas', 'painel de senhas', 'Painel de senhas 2', 'Painel de senhas: canto do balcão', 'pega o balcão e a TV de senhas', 'Tela da senha', 'chama a senha do pedido', 'chama a senha e entrega', 'onde a senha é chamada',
    'senhas do balcão', 'painel de senhas do app',
  ])('"%s" fala da senha de chamar o pedido, e entra', (texto) => expect(temEnderecoOuSenha(texto)).toBe(false));
  it.each(['Mesas e entrada', 'Câmera 2.1', 'Salão 1, fundo', 'Balcão das 10.30', 'Vigia Boa Ltda.', null, undefined, ''])('"%s" não tem', (texto) => expect(temEnderecoOuSenha(texto)).toBe(false));
  it('a que pega a porta diz qual porta, quando a loja escreveu', () => {
    expect(portaQuePega({ mostra: 'Pega a porta do provador' })).toBe('Ela pega a porta do provador');
    expect(portaQuePega({ mostra: 'Passagem' })).toBe('Ela pega a porta do banheiro ou do vestiário');
    expect(portaQuePega({ mostra: null })).toBe('Ela pega a porta do banheiro ou do vestiário');
  });
});

describe('o que falta acertar, nos casos que o desenho não tem', () => {
  const certa: AsCameras = {
    tem: true, cameras: [{ id: 'a', lugar: 'salao', nome: null, mostra: 'Mesas', pegaPorta: false }], quem: [{ id: 'q', papel: 'equipe', nome: 'Lia', colaboradorId: EU }],
    placas: [{ lugar: 'entrada', postaEm: '2027-01-10' }], guardaDias: 30, som: false, conferidaEm: '2027-05-01',
  };
  const acertos = (c: Partial<AsCameras>, combinado = 30) => paraAcertar({ ...certa, ...c }, combinado).map((a) => a.titulo);
  const situacao = (c: Partial<AsCameras>, meses = 6) => situacaoDasCameras({ ...certa, ...c }, 30, meses, HOJE);

  it('loja certa: nada a acertar, e a tela diz quando pergunta de novo', () => {
    expect(acertos({})).toEqual([]);
    expect(situacao({})).toBe('certa');
    expect(faixaDasCameras(certa, 30, 6, HOJE)).toEqual({ tom: 'ok', titulo: 'As câmeras estão como combinado', texto: 'Pergunto de novo em segunda, 01/11.' });
  });

  it('ninguém respondeu não é "sem câmera", e nada se supõe', () => {
    const vazia: AsCameras = { tem: null, cameras: [], quem: [], placas: [], guardaDias: null, som: null, conferidaEm: null };
    expect(paraAcertar(vazia, 30)).toEqual([]);
    expect(situacaoDasCameras(vazia, 30, 6, HOJE)).toBe('sem_resposta');
    expect(faixaDasCameras(vazia, 30, 6, HOJE).titulo).toBe('Esta loja tem câmera?');
    const sem = { ...vazia, tem: false, conferidaEm: '2027-05-01' };
    expect(situacaoDasCameras(sem, 30, 6, HOJE)).toBe('sem_camera');
    expect(faixaDasCameras(sem, 30, 6, HOJE)).toMatchObject({ tom: 'ok', titulo: 'Esta loja não tem câmera' });
    // A loja sem câmera também é perguntada de novo: ela pode ter posto uma.
    expect(situacaoDasCameras({ ...sem, conferidaEm: '2026-10-01' }, 30, 6, HOJE)).toBe('perguntar');
  });

  it('disse que tem câmera e mais nada: cada coisa que falta dizer vira um pedido', () => {
    const l = paraAcertar({ tem: true, cameras: [], quem: [], placas: [], guardaDias: null, som: null, conferidaEm: '2027-05-19' }, 30);
    expect(l.map((a) => [a.tipo, a.botao])).toEqual([['dizer_onde', 'Dizer'], ['dizer_quem', 'Dizer'], ['dizer_guarda', 'Dizer'], ['dizer_som', 'Dizer']]);
    expect(faixaDasCameras({ tem: true, cameras: [], quem: [], placas: [], guardaDias: null, som: null, conferidaEm: '2027-05-19' }, 30, 6, HOJE)).toEqual({
      tom: 'info', titulo: 'Falta dizer onde tem câmera', texto: 'Um lugar por câmera, com o que ela pega. Depois, faltam mais 3 acertos.',
    });
  });

  it('a placa é cobrada na entrada, sempre; e onde há câmera na porta dos fundos e no estacionamento', () => {
    expect(acertos({ placas: [] })).toEqual(['Pôr a placa na entrada']);
    const c = { placas: [], cameras: [...certa.cameras, { id: 'b', lugar: 'fundos' as const, nome: null, mostra: null, pegaPorta: false }, { id: 'c', lugar: 'estacionamento' as const, nome: null, mostra: null, pegaPorta: false }] };
    expect(acertos(c)).toEqual(['Pôr a placa na entrada', 'Pôr a placa na porta dos fundos', 'Pôr a placa no estacionamento']);
    expect(faixaDasCameras({ ...certa, ...c }, 30, 6, HOJE)).toEqual({ tom: 'warn', titulo: 'Faltam 3 placas', texto: 'Na entrada, na porta dos fundos e no estacionamento.' });
    // A placa que a loja pôs num lugar a mais aparece, sem ser cobrada nas outras lojas.
    expect(placasDaLoja({ cameras: certa.cameras, placas: [{ lugar: 'corredor', postaEm: '2027-02-02' }, { lugar: 'entrada', postaEm: '2027-01-10' }] }).map((p) => p.lugar)).toEqual(['entrada', 'corredor']);
  });

  it('a câmera com nome próprio aparece com ele, e duas que pegam a porta viram dois acertos', () => {
    const l = acertos({
      cameras: [
        { id: 'a', lugar: 'outro', nome: 'Varanda', mostra: 'A porta do banheiro', pegaPorta: true },
        { id: 'b', lugar: 'corredor', nome: null, mostra: null, pegaPorta: true },
      ],
    });
    expect(l).toEqual(['Virar a câmera "Varanda"', 'Virar a câmera do corredor']);
    expect(nomeDaCamera({ lugar: 'salao', nome: 'Salão de cima' })).toBe('Salão de cima');
    expect(nomeDaCamera({ lugar: 'outro', nome: null })).toBe('Outro lugar');
  });

  it('guardar menos do que o combinado não é erro; guardar mais é', () => {
    expect(acertos({ guardaDias: 7 })).toEqual([]);
    expect(acertos({ guardaDias: 31 })).toEqual(['Guardar 30 dias, e não 31']);
    expect(acertos({ guardaDias: 31 }, 60)).toEqual([]);
  });

  it('a empresa que vigia vê as imagens sem ser um erro; quem instalou é', () => {
    expect(acertos({ quem: [{ id: 'e', papel: 'empresa', nome: 'Vigia Boa', colaboradorId: null }] })).toEqual([]);
    expect(acertos({ quem: [{ id: 'i', papel: 'instalou', nome: 'Beto', colaboradorId: null }] })).toEqual(['Tirar o acesso de Beto']);
  });

  it('quem saiu da loja e segue na lista de quem vê é um acerto, com o motivo certo', () => {
    const quem: QuemVe[] = [{ id: 's', papel: 'equipe', nome: 'Caio Nunes', colaboradorId: 'c', saiu: true }, { id: 't', papel: 'equipe', nome: null, colaboradorId: null, saiu: true }];
    expect(paraAcertar({ ...certa, quem }, 30).map((a) => [a.titulo, a.detalhe])).toEqual([
      ['Tirar o acesso de Caio Nunes', 'Saiu da loja e ainda está na lista'], ['Tirar o acesso de quem saiu', 'Saiu da loja e ainda está na lista'],
    ]);
  });

  it('numa conversa, o acerto vai sem o nome de quem perde o acesso; os outros, como estão na tela', () => {
    const quem: QuemVe[] = [
      { id: 's', papel: 'equipe', nome: 'Caio Nunes', colaboradorId: 'c', saiu: true }, { id: 't', papel: 'equipe', nome: null, colaboradorId: null, saiu: true },
      { id: 'i', papel: 'instalou', nome: 'Beto', colaboradorId: null },
    ];
    const todos = paraAcertar({ ...certa, quem, guardaDias: 90 }, 30);
    expect(todos.map((a) => acertoSemNome(a, quem))).toEqual(todos.map((a) =>
      a.tipo !== 'acesso' ? a.titulo : a.alvo === 'i' ? 'Tirar o acesso de quem instalou' : 'Tirar o acesso de quem saiu da loja'));
    expect(todos.map((a) => a.titulo).join()).toMatch(/Caio Nunes.*Beto|Beto.*Caio Nunes/);
    expect(todos.map((a) => acertoSemNome(a, quem)).join()).not.toMatch(/Caio|Nunes|Beto/);
  });

  it('a parte da gerência: a pergunta de quem não respondeu, a de novo, o que falta dizer e nada', () => {
    const vazia: AsCameras = { tem: null, cameras: [], quem: [], placas: [], guardaDias: null, som: null, conferidaEm: null };
    const dela = (c: Partial<AsCameras>) => camerasNaParteDaGerencia({ ...certa, ...c }, 30, 6, HOJE);
    expect(camerasNaParteDaGerencia(vazia, 30, 6, HOJE)).toEqual([{ titulo: 'Dizer se a loja tem câmera', texto: 'Ninguém respondeu ainda. Se não tem, é só dizer.', botao: 'Dizer', acerto: null }]);
    expect(dela({ conferidaEm: '2026-11-19' })).toEqual([{ titulo: 'Conferir as câmeras', texto: 'A última vez que alguém conferiu foi em 19/11/2026.', botao: 'Conferir', acerto: null }]);
    // O que falta dizer se diz na parte Câmeras; só o acerto tem o diálogo.
    expect(dela({ som: null, guardaDias: 31 }).map((x) => [x.titulo, x.botao, x.acerto?.tipo ?? null])).toEqual([
      ['Guardar 30 dias, e não 31', 'Já mudei', 'gravador'], ['Dizer se o gravador grava o som', 'Dizer', null],
    ]);
    expect(dela({})).toEqual([]);
    expect(camerasNaParteDaGerencia({ ...vazia, tem: false, conferidaEm: '2027-05-01' }, 30, 6, HOJE)).toEqual([]);
  });

  it('conferida há mais tempo que o combinado: a tela pergunta de novo, no dia certo', () => {
    expect(situacao({ conferidaEm: '2026-11-20' })).toBe('certa');
    expect(situacao({ conferidaEm: '2026-11-19' })).toBe('perguntar');
    expect(situacao({ conferidaEm: '2027-02-19' }, 3)).toBe('perguntar');
    expect(situacao({ conferidaEm: null })).toBe('perguntar');
    expect(faixaDasCameras({ ...certa, conferidaEm: '2026-11-19' }, 30, 6, HOJE)).toEqual({ tom: 'info', titulo: 'Ainda é assim?', texto: 'A última vez que alguém conferiu foi em 19/11/2026.' });
  });

  it('quem vê: quem olha vem primeiro, e o técnico no fim, em qualquer ordem que tenham sido cadastrados', () => {
    const quem: QuemVe[] = [
      { id: '1', papel: 'instalou', nome: 'Beto', colaboradorId: null }, { id: '2', papel: 'empresa', nome: null, colaboradorId: null },
      { id: '3', papel: 'equipe', nome: 'Paulo Dias', colaboradorId: 'p' }, { id: '4', papel: 'equipe', nome: 'Lia Reis', colaboradorId: EU },
    ];
    expect(quemVeAsImagens(quem, EU)).toBe('Você, Paulo, a empresa que vigia e Beto, que instalou');
    expect(quemVeAsImagens(quem, 'outra-pessoa')).toBe('Paulo, Lia, a empresa que vigia e Beto, que instalou');
  });

  it('o que ninguém disse aparece como falta, e não como "desligado" nem "0 dias"', () => {
    const l = oCombinado({ ...certa, quem: [], guardaDias: null, som: null, conferidaEm: null }, { combinado: 30, meses: 6, hoje: HOJE, eu: EU, equipe: { titulo: null, confirmaram: 0, de: 0 } });
    expect(l.map((x) => x.valor)).toEqual(['Falta dizer', 'Falta dizer', 'Falta dizer', 'Falta escolher o aviso', 'Depois que alguém conferir']);
  });

  it('os ajustes só aceitam o que a tela oferece; o gravador, um número inteiro de 1 a 365', () => {
    expect([15, 30, 60, 90, '15', null].map(guardaCombinada)).toEqual([15, 30, 60, 30, 15, 30]);
    expect([3, 6, 12, 5, undefined].map(mesesDeNovo)).toEqual([3, 6, 12, 6, 6]);
    expect([1, 365, 0, 366, 7.5, 'a', null].map(guardaDoGravador)).toEqual([1, 365, null, null, null, null, null]);
  });
});

describe('onde a placa é lei', () => {
  it('cidade de São Paulo e Minas Gerais: a lei, o endereço do texto e o dia em que foi lida', () => {
    expect(leiDaPlaca({ uf: 'SP', codigoMunicipio: 3550308, municipio: 'São Paulo' })).toMatchObject({ situacao: 'lei', lidaEm: '2026-12-27', texto: expect.stringContaining('30 por 30 centímetros') });
    expect(leiDaPlaca({ uf: 'MG', codigoMunicipio: 3106200, municipio: 'Belo Horizonte' })).toMatchObject({ situacao: 'lei', nome: expect.stringContaining('15.435/2005'), endereco: expect.stringMatching(/^https:\/\/www\.almg\.gov\.br\//) });
  });
  it('Rio, Campinas e as outras: ninguém achou a lei, e a tela diz isso sem número', () => {
    for (const [municipio, codigoMunicipio] of [['Rio de Janeiro', 3304557], ['Campinas', 3509502]] as const) {
      const l = leiDaPlaca({ uf: municipio === 'Campinas' ? 'SP' : 'RJ', codigoMunicipio, municipio });
      expect(l).toMatchObject({ situacao: 'confirmar', nome: null, endereco: null, lidaEm: null });
      expect(l.texto).toBe(`Cidade da loja: ${municipio}. Ainda não confirmei se ela tem lei da placa. A lei de dados pede um aviso claro em qualquer lugar, e a placa resolve.`);
      expect(l.texto).not.toMatch(/\d/);
    }
    expect(leiDaPlaca(null)).toMatchObject({ situacao: 'sem_cidade', nome: null, lidaEm: null, texto: expect.stringMatching(/^Não sei em que cidade esta loja fica: escreva o endereço em Configurações › Loja\./) });
  });
});
