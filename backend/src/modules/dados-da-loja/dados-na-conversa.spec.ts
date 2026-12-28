import type { CamerasDaLoja, CamerasNaTela } from './cameras.service';
import { CasoInteiro, PassosFeitos } from './caso-lido';
import type { QuemOlha } from './caso.frases';
import { AVISADO, HOJE, quando, semAparelho, umCaso } from './caso-do-desenho.teste-spec';
import * as d from './dados-na-conversa';
import { FOLGA_PADRAO } from './dados.regras';
import { CasoConferido, O_QUE_HOUVE_DITO, PedidoConferido, QuemUsava } from './ditado-na-conversa';
import { oSuporteVe } from './folha.regras';
import { PedidoComConta, PedidoLido, comConta } from './pedido-lido';

// O QUE O MISTER RECEBE E MOSTRA DOS DADOS E DAS CÂMERAS (CD4). Os nomes daqui só existem nesta spec: nenhum pode sair do que a consulta responde. O "hoje"
// é o do desenho e vai a tudo: nenhum teste depende do dia em que roda (ERR-2070).

const AGORA = quando([HOJE, '09:20']);
const [QUITERIA, EVARISTO, ZULMIRA, TEOBALDO, ONDINA, LEOCADIA] = ['Quitéria Faro', 'Evaristo Luz', 'Zulmira Paz', 'Teobaldo Reis', 'Ondina Sá', 'Leocádia Vaz'];
const semNomes = (v: unknown): void => {
  const t = JSON.stringify(v);
  for (const nome of [QUITERIA, EVARISTO, ZULMIRA, TEOBALDO, ONDINA, LEOCADIA].flatMap((n) => n.split(' ')).filter((p) => p.length > 3)) expect(t).not.toContain(nome);
};

const EU: QuemOlha = { eu: 'eu', presidente: true, desliga: true };
const NILO: QuemOlha = { eu: 'nilo', presidente: false, desliga: true };

// ── os pedidos ────────────────────────────────────────────────────────────────
const base: PedidoLido = {
  id: 'p', tenantId: 't', numero: 51, versao: 1, lojaId: 'centro', loja: 'Loja Centro', fuso: 'America/Sao_Paulo', quem: 'cliente', quer: 'apagar', porOnde: 'whatsapp',
  nome: QUITERIA, clienteId: 'c', candidatoId: null, colaboradorId: null, pediuDia: '2027-05-12', pediuHora: '19:40',
  gravadoDia: null, gravadoDe: null, gravadoAte: null, gravadoOnde: null, guardaDias: null,
  prova: null, provaDia: null, provaPor: null, provaPorNome: null, recusouDia: null,
  separadoDia: null, separadoOnde: null, separadoPor: null, separadoPorNome: null, lembrarEm: null,
  desfecho: null, feitoDia: null, resultado: {}, entregaPapel: null, entregaRecebeu: null, criadoPor: null, criadoPorNome: LEOCADIA,
};
const pedido = (p: Partial<PedidoLido> = {}): PedidoComConta => comConta({ ...base, ...p }, FOLGA_PADRAO, new Map(), AGORA);
const PRONTO = pedido({ prova: 'codigo', provaDia: '2027-05-18', provaPorNome: LEOCADIA });
const CONFERIR = pedido({ id: 'q', numero: 48, quem: 'equipe', quer: 'copia', nome: EVARISTO, porOnde: 'loja', pediuDia: '2027-05-06', clienteId: null, colaboradorId: 'k' });
const GRAVACAO = pedido({
  id: 'r', numero: 52, quer: 'gravacao', nome: ZULMIRA, porOnde: 'loja', clienteId: null, pediuDia: '2027-05-16', gravadoDia: '2027-05-15', gravadoDe: '20:00', gravadoAte: '21:00',
  gravadoOnde: 'salão', guardaDias: 30,
});
const FEITO = pedido({ id: 's', numero: 12, quer: 'copia', pediuDia: '2027-04-23', prova: 'codigo', provaDia: '2027-04-23', desfecho: 'copia_link', feitoDia: '2027-04-28' });
const TODOS = [PRONTO, CONFERIR, GRAVACAO, FEITO];
const SEM_ESCOLHA = { numero: null, nome: '' };

describe('os pedidos', () => {
  it('ao presidente, pelo número, na ordem da tela, com o que falta e sem nome', () => {
    const r = d.pedidosNaConversa(TODOS, SEM_ESCOLHA, 'presidente');
    expect(r.pedidos).toEqual([
      { pedido: 48, deQuem: 'quem trabalha ou trabalhou na loja', loja: 'Loja Centro', quer: 'Cópia dos dados', pediuEm: 'quinta, 06/05', comoEsta: 'Falta conferir quem é. Até sexta, 21/05', prazo: 'O último é em 2 dias' },
      { pedido: 51, deQuem: 'cliente', loja: 'Loja Centro', quer: 'Apagar os dados', pediuEm: 'quarta, 12/05', comoEsta: 'Pronto para apagar, até sexta, 21/05', prazo: 'Dia seguro: em 2 dias' },
      { pedido: 52, deQuem: 'cliente', loja: 'Loja Centro', quer: 'Gravação da câmera: salão', pediuEm: 'domingo, 16/05', comoEsta: 'Falta separar a gravação. Até sexta, 11/06', prazo: 'Dia seguro: em 23 dias' },
    ]);
    // Só na tela, com o motivo; com uma gravação na lista, também o caminho da polícia.
    expect(r.comoFalar).toBe(`${d.COMO_FALAR.pedidos} ${d.COMO_FALAR.gravacao}`);
    semNomes(r);
  });

  it('o que acabou: como acabou, e em quantos dias', () => {
    expect(d.pedidosNaConversa(TODOS, { numero: 12, nome: '' }, 'presidente')).toEqual({
      pedidos: [{ pedido: 12, deQuem: 'cliente', loja: 'Loja Centro', quer: 'Cópia dos dados', pediuEm: 'sexta, 23/04', comoEsta: 'A cópia foi entregue, num link com código', prazo: 'Em 5 dias' }],
      comoFalar: d.COMO_FALAR.pedidos,
    });
  });

  it('à gerência, só a parte dela: o que é do presidente aparece sem dizer o que a pessoa quer nem o prazo', () => {
    const r = d.pedidosNaConversa(TODOS, SEM_ESCOLHA, 'gerente');
    expect(r.pedidos).toEqual([
      { pedido: 48, deQuem: 'quem trabalha ou trabalhou na loja', quer: 'Cópia dos dados', pediuEm: 'quinta, 06/05', aSuaParte: 'Ver um documento com foto da pessoa. Na loja, sem tirar foto. Até sexta, 21/05' },
      { pedido: 51, oQueE: 'Um cliente, pelo WhatsApp', pediuEm: 'quarta, 12/05', comQuemEsta: 'Com o presidente' },
      { pedido: 52, deQuem: 'cliente', quer: 'Gravação da câmera: salão', pediuEm: 'domingo, 16/05', aSuaParte: 'Separar a gravação de sábado, 15/05. Salão, das 20h às 21h. Até sexta, 11/06' },
    ]);
    expect(r.comoFalar).toContain(d.COMO_FALAR.daGerencia);
    semNomes(r);
  });

  it('o nome só acha entre os que a pessoa vê com nome na tela', () => {
    const numeros = (nome: string, papel: 'presidente' | 'gerente'): number[] => d.osQueBatem(TODOS, { numero: null, nome }, papel).map((p) => p.numero);
    expect(numeros('Quitéria', 'presidente')).toEqual([51, 12]);
    // À gerência, "tem pedido da Quitéria?" não confirma que ela pediu: esse pedido é do presidente.
    expect(numeros('Quitéria', 'gerente')).toEqual([]);
    expect(numeros('Evaristo Luz', 'gerente')).toEqual([48]);
    expect(numeros('Zulmira', 'gerente')).toEqual([]);
    expect(d.osQueBatem(TODOS, { numero: 52, nome: '' }, 'gerente').map((p) => p.numero)).toEqual([52]);
  });

  it('nenhum: diz que não há, ou que não achou, sem confirmar à gerência o que só o presidente vê', () => {
    expect(d.pedidosNaConversa([FEITO], SEM_ESCOLHA, 'presidente')).toMatchObject({ pedidos: [], nenhum: 'Nenhum pedido esperando.' });
    expect(d.pedidosNaConversa(TODOS, { numero: 999, nome: '' }, 'presidente').nenhum).toContain('Os mais antigos estão na tela');
    expect(d.pedidosNaConversa(TODOS, { numero: null, nome: 'Quitéria' }, 'gerente').nenhum).toBe('Não vejo esse pedido na parte da loja. O que é do presidente, só ele vê.');
  });

  it('muitos: os primeiros vão, e o resto está na tela', () => {
    const muitos = Array.from({ length: d.NA_RESPOSTA + 3 }, (_, i) => pedido({ id: `m${i}`, numero: 100 + i }));
    const r = d.pedidosNaConversa(muitos, SEM_ESCOLHA, 'presidente') as { pedidos: unknown[]; mais: string };
    expect([r.pedidos.length, r.mais]).toEqual([d.NA_RESPOSTA, '3 outros na tela']);
  });
});

// ── as câmeras ────────────────────────────────────────────────────────────────
describe('as câmeras', () => {
  const LINHA = { tom: 'ok' as const, foto: null };
  const umaLoja = (x: Partial<CamerasDaLoja> = {}): CamerasDaLoja => ({
    id: 'n', nome: 'Loja Norte', hoje: HOJE, versao: 3, tem: true, onde: 'Loja Norte · conferida em 18/05/2027', faixa: { tom: 'crit', titulo: `Tire o acesso de ${TEOBALDO}`, texto: '' }, situacao: 'acertar',
    acertar: [
      { tipo: 'virei', alvo: 'c1', titulo: 'Virar a câmera do corredor', detalhe: 'Ela pega a porta do vestiário', botao: 'Já virei', foto: null, ajuda: '' },
      { tipo: 'acesso', alvo: 'q3', titulo: `Tirar o acesso de ${TEOBALDO}`, detalhe: 'Instalou e ainda vê as imagens', botao: 'Já tirei', foto: null, ajuda: '' },
    ],
    cameras: [
      { ...LINHA, id: 'c1', titulo: 'Corredor', texto: 'A porta do vestiário, aberta', marca: 'Virar' }, { ...LINHA, id: 'c2', titulo: 'Caixa', texto: 'A gaveta e o balcão', marca: 'Certo' },
      { ...LINHA, id: 'nunca', titulo: 'Banheiro e vestiário', texto: 'Nunca', marca: 'Nenhuma' },
    ],
    placas: [{ ...LINHA, id: 'entrada', titulo: 'Na entrada', texto: 'Desde 02/03/2027', marca: 'Tem' }, { ...LINHA, id: 'salao', titulo: 'No salão', texto: '', marca: 'Falta' }],
    lei: { situacao: 'lei', nome: 'Lei 13.541/2003', texto: 'Em São Paulo, a placa é obrigatória.', endereco: null, lidaEm: '27/12/2026' } as CamerasDaLoja['lei'],
    combinado: [
      { rotulo: 'Quem vê', valor: `Você, ${ONDINA} e ${TEOBALDO}, que instalou` }, { rotulo: 'Guarda por', valor: '45 dias', nota: 'O combinado é 30' }, { rotulo: 'Som', valor: 'Desligado' },
      { rotulo: 'A equipe sabe', valor: '4 de 6 confirmaram', nota: `Aviso das câmeras, por ${LEOCADIA}` }, { rotulo: 'Pergunto de novo', valor: 'quinta, 18/11' },
    ],
    deNovo: 6,
    estado: {
      cameras: [], placas: [], guardaDias: 45, som: false, avisoDocumentoId: 'a',
      quem: [{ id: 'q1', papel: 'equipe', nome: 'Você', colaboradorId: 'eu' }, { id: 'q2', papel: 'equipe', nome: ONDINA, colaboradorId: 'o' }, { id: 'q3', papel: 'instalou', nome: TEOBALDO, colaboradorId: null }],
    },
    opcoes: { equipe: [{ id: 'o', nome: ONDINA, detalhe: '' }], avisos: [{ id: 'a', titulo: `Aviso das câmeras, por ${LEOCADIA}` }] },
    ...x,
  });
  const tela = (loja: CamerasDaLoja | null, lojas: CamerasNaTela['lojas'] = []): CamerasNaTela => ({ papel: 'presidente', lojas, loja });

  it('uma loja: o que acertar, onde tem, a placa e o combinado; quem vê, só quantos', () => {
    const r = d.camerasNaConversa(tela(umaLoja()));
    expect(r).toEqual({
      daLoja: {
        loja: 'Loja Norte', comoEstao: 'Tem o que acertar', conferencia: 'conferida em 18/05/2027',
        paraAcertar: [{ oQue: 'Virar a câmera do corredor', porQue: 'Ela pega a porta do vestiário' }, { oQue: 'Tirar o acesso de quem instalou', porQue: 'Instalou e ainda vê as imagens' }],
        ondeTem: ['Corredor: A porta do vestiário, aberta. Tem de virar', 'Caixa: A gaveta e o balcão'],
        placas: ['Na entrada: desde 02/03/2027', 'No salão: falta a placa'],
        quemVe: { daEquipe: 2, quemInstalou: 1, empresaDeVigilancia: 0 },
        combinado: { 'Guarda por': '45 dias. O combinado é 30', Som: 'Desligado', 'A equipe sabe': '4 de 6 confirmaram', 'Pergunto de novo': 'quinta, 18/11' },
        leiDaPlaca: 'Em São Paulo, a placa é obrigatória. Lei 13.541/2003, lida em 27/12/2026.',
      },
      comoFalar: d.COMO_FALAR.cameras,
    });
    semNomes(r);
  });

  it('com mais de uma loja, a situação de cada uma antes', () => {
    const lojas = [{ id: 'c', nome: 'Loja Centro', hoje: HOJE, situacao: 'certa' as const, acertos: 0 }, { id: 'n', nome: 'Loja Norte', hoje: HOJE, situacao: 'acertar' as const, acertos: 2 }];
    expect(d.camerasNaConversa(tela(umaLoja(), lojas)).lojas).toEqual([{ loja: 'Loja Centro', comoEstao: 'Certas' }, { loja: 'Loja Norte', comoEstao: 'Tem o que acertar', faltaAcertar: '2 coisas' }]);
  });

  it.each([
    [null, 'sem_resposta' as const, 'Ninguém disse ainda se a loja tem câmera'], [false, 'sem_camera' as const, 'A loja disse que não tem câmera'],
  ])('tem = %p: só a situação, sem supor o resto', (tem, situacao, comoEstao) => {
    const r = d.camerasNaConversa(tela(umaLoja({ tem, situacao, onde: 'Loja Norte · ninguém conferiu ainda' }))) as { daLoja: unknown };
    expect(r.daLoja).toEqual({ loja: 'Loja Norte', comoEstao, conferencia: 'ninguém conferiu ainda' });
  });
  it('sem loja para mostrar, diz', () => {
    expect(d.camerasNaConversa(tela(null)).nenhuma).toBe('Não há loja para mostrar.');
  });

  describe('"posso pôr uma câmera ali?"', () => {
    it.each(['vestiário', 'no banheiro dos fundos', 'provador', 'dormitório da equipe'])('%s: não, com o motivo e o que dá para fazer', (lugar) => {
      const r = d.lugarNaConversa(lugar) as { recusado: boolean; porQue: string; oQueFazer: string[] };
      expect(r.recusado).toBe(true);
      expect(r.porQue).toMatch(/não pode, nem para achar quem pegou alguma coisa\. A Justiça do Trabalho condena/);
      expect(r.oQueFazer.join(' ')).toMatch(/cadeados.*corredor.*virar hoje/);
    });
    it('a que pega a porta: virar', () => {
      expect(d.lugarNaConversa('corredor, pegando a porta do vestiário')).toMatchObject({ recusado: false, oQueFazer: ['Virar a câmera para a passagem, sem pegar a porta'] });
    });
    it('os outros lugares: ninguém diz que "pode"', () => {
      const r = d.lugarNaConversa('salão') as { recusado: boolean; porQue: string };
      expect(r.recusado).toBe(false);
      expect(r.porQue).toBe('Esse lugar não está entre os que o Regem recusa. Não sei dizer se há outra regra para ele.');
    });
    it('numa loja só, vai junto a câmera que já está virada para onde não pode; quem vê as imagens é outra conversa', () => {
      const aNorte = [{ id: 'n', nome: 'Loja Norte', hoje: HOJE, situacao: 'acertar' as const, acertos: 2 }];
      expect(d.lugarNaLoja('vestiário', tela(umaLoja(), aNorte))).toEqual({ ...d.lugarNaConversa('vestiário'), aLojaJaTem: ['Virar a câmera do corredor. Ela pega a porta do vestiário'] });
      // Com duas lojas não se sabe de qual se fala; sem poder ver as câmeras, ou com elas certas, vai só a resposta de sempre.
      const duas = [...aNorte, { ...aNorte[0], id: 'c', nome: 'Loja Centro' }];
      for (const v of [null, tela(umaLoja(), duas), tela(umaLoja({ acertar: [] }), aNorte), tela(null)]) expect(d.lugarNaLoja('vestiário', v)).toEqual(d.lugarNaConversa('vestiário'));
    });
  });
});

// ── se vazou ──────────────────────────────────────────────────────────────────
const inteiro = (c = umCaso({ usavaNome: EVARISTO, criadoPorNome: LEOCADIA }), feitos: PassosFeitos = {}): CasoInteiro => ({ c, eventos: [], feitos, envios: [] });
const SEM_CASO = { numero: null, oQueHouve: null };
const foco = (x: CasoInteiro, sabe: 'recebeu' | 'abriu' | null = null): d.CasoEmFoco => ({ x, meio: { mudancas: null }, sabe });

describe('os passos de agora', () => {
  it.each(O_QUE_HOUVE_DITO.map((o) => [o]))('%s: numerados, na ordem da tela, e depois a proposta de abrir o caso', (dito) => {
    const r = d.passosDeAgora(dito) as { facaAgora: string[]; antesDeTudo?: string; depois: string };
    r.facaAgora.forEach((p, i) => expect(p).toMatch(new RegExp(`^${i + 1}\\. \\p{Lu}.+ \\(.+\\)$`, 'u')));
    expect(r.depois).toMatch(/^Mande os passos já nesta resposta\. Depois proponha abrir o caso/);
    // "Você e a equipe estão bem?" vem antes de tudo quando um aparelho sumiu.
    expect(!!r.antesDeTudo).toBe(['celular', 'tablet', 'computador'].includes(dito));
  });
  const passos = (dito: (typeof O_QUE_HOUVE_DITO)[number]): string => (d.passosDeAgora(dito).facaAgora as string[]).join('\n');
  it('no celular, o Regem, o WhatsApp, o chip e as senhas, nesta ordem; o boletim por último', () => {
    expect(passos('celular')).toMatch(/^1\. Tirar o Regem do aparelho.*"Perdi o celular"[^]*2\. Pôr o WhatsApp da loja em outro aparelho[^]*3\. Bloquear o chip[^]*Trocar as senhas[^]*Fazer o boletim de ocorrência/);
    expect(passos('celular')).not.toContain('Equipamentos');
  });
  it('no computador não há chip; nele e no tablet, o aparelho da loja se desliga em Equipamentos', () => {
    expect(passos('computador')).not.toMatch(/chip/);
    for (const x of ['computador', 'tablet'] as const) expect(passos(x)).toContain('Configurações › Equipamentos');
  });
});

describe('se vazou, ao presidente', () => {
  const x = inteiro();
  const r = d.vazouNaConversa([x], foco(x), SEM_CASO, EU, AGORA) as { caso: Record<string, any>; comoFalar: string };
  it('o caso inteiro, pelo número: os passos, os dias, o que estava nele, as perguntas da lei e a decisão', () => {
    expect(r.caso).toMatchObject({
      caso: 52, oQueHouve: 'Celular furtado, Loja Norte', aLojaSoube: 'terça, 18/05, às 22:05', faltam: 'Faltam 5 passos', comoEsta: 'Decidir se avisa, até amanhã', decisao: 'Falta decidir',
      prazos: [
        { oQue: 'Avisar a DMS', quando: 'Até hoje, às 22:05', marca: 'Falta' }, { oQue: 'Avisar as pessoas e a ANPD, se precisar', quando: 'Dia seguro: quinta, 20/05', marca: 'Decidir' },
        { oQue: 'Último dia', quando: 'sexta, 21/05, 3 dias úteis', marca: 'Em 2 dias' },
      ],
    });
    expect(r.caso.passos).toHaveLength(5);
    expect(r.caso.passos[0]).toEqual({ passo: 'Tirar o Regem do aparelho', feito: false, como: 'O botão "Perdi o celular", no caso' });
    expect(r.caso.oQueEstavaNele).toEqual([
      '1.204 clientes: nome, telefone e endereço. Dava para ver', '318 conversas: no WhatsApp. 3 falam de alergia. Dava para ver', 'Número de cartão: o Regem não guarda. Não tinha',
      'Fotos do aparelho: falta dizer se tinha foto de cliente',
    ]);
    expect(r.caso.asPerguntasDaLei[0]).toEqual({ pergunta: 'Pode prejudicar alguém?', oQueORegemSabe: 'Golpe em nome da loja, com nome e endereço', aLojaRespondeu: 'ainda não' });
    semNomes(r);
  });
  it('nunca diminui nem decide: a orientação diz isso, e nenhum texto conclui', () => {
    expect(r.comoFalar).toBe(d.COMO_FALAR.vazou);
    expect(JSON.stringify(r)).not.toMatch(/não foi nada|não precisa avisar\b(?! alguém)|precisa avisar\b(?! alguém)|tranquil/i);
  });
  it('avisado e guardado: quem decidiu, quem ajudou e o motivo ficam no registro', () => {
    const avisado = inteiro(umCaso({ ...AVISADO, usavaNome: EVARISTO, decididoPorNome: TEOBALDO, quemAjudou: ONDINA }));
    const v = d.vazouNaConversa([avisado], foco(avisado), SEM_CASO, EU, AGORA) as { caso: Record<string, any> };
    expect(v.caso).toMatchObject({ decisao: 'A loja decidiu avisar', comoEsta: 'Dizer à ANPD que as pessoas receberam, até quarta, 26/05' });
    semNomes(v);
    const naoAvisou = inteiro(umCaso({ usavaNome: EVARISTO, decisao: 'nao_avisar', decididoDia: HOJE, decididoPor: 'eu', decididoPorNome: TEOBALDO, motivo: `${ONDINA} leu e não viu risco`, quemAjudou: ONDINA }));
    const n = d.vazouNaConversa([naoAvisou], foco(naoAvisou), SEM_CASO, EU, AGORA) as { caso: Record<string, any>; guardados: string };
    expect(n.caso.decisao).toBe('A loja decidiu não avisar. O motivo está no registro, na tela');
    expect(n.guardados).toBe('1 caso guardado');
    semNomes(n);
  });
  it('o passo feito diz quando; o número do boletim fica na tela', () => {
    const feito = inteiro(undefined, { boletim: { em: quando([HOJE, '08:40']), numero: 'BO-778812' }, sessoes: { em: quando(['2027-05-18', '22:12']) }, chip: { em: quando([HOJE, '08:00']), ja: true } });
    const v = d.vazouNaConversa([feito], foco(feito), SEM_CASO, EU, AGORA) as { caso: { passos: { passo: string; feito: boolean; quando?: string }[] } };
    const de = (passo: RegExp) => v.caso.passos.find((p) => passo.test(p.passo));
    expect(de(/Regem/)).toEqual({ passo: 'Tirar o Regem do aparelho', feito: true, quando: 'terça, 18/05, às 22:12' });
    expect(de(/boletim/)).toEqual({ passo: 'Fazer o boletim de ocorrência', feito: true, quando: 'quarta, 19/05, às 08:40' });
    expect(de(/chip/)?.quando).toBe('Já estava feito antes');
    expect(JSON.stringify(v)).not.toContain('778812');
  });
});

describe('se vazou, à gerência', () => {
  it('só os passos: nem os dias, nem o que estava nele, nem as perguntas, nem a decisão (CD-13)', () => {
    const x = inteiro();
    const r = d.vazouNaConversa([x], foco(x, 'recebeu'), SEM_CASO, NILO, AGORA) as { caso: Record<string, any>; comoFalar: string };
    expect(Object.keys(r.caso).sort()).toEqual(['aLojaSoube', 'caso', 'doPresidente', 'faltam', 'oQueHouve', 'passos']);
    expect(r.caso.passos[0]).toEqual({ passo: 'Tirar o Regem do aparelho', feito: false, como: 'Só quem usava o aparelho ou o presidente tira' });
    expect(r.caso.doPresidente).toBe('Faça nesta ordem. O presidente já recebeu o aviso.');
    expect(JSON.stringify(r)).not.toMatch(/1\.204|318|ANPD|20\/05|21\/05|decidir|Decidir/);
    expect(r.comoFalar).toContain(d.COMO_FALAR.vazouDaGerencia);
    semNomes(r);
  });
  it('sem o aviso entregue, manda falar com o presidente', () => {
    const x = inteiro();
    expect((d.vazouNaConversa([x], foco(x), SEM_CASO, NILO, AGORA) as any).caso.doPresidente).toBe('Faça nesta ordem. Fale também com o presidente.');
  });
  it('o caso com os passos prontos não aparece na lista: pela falta dele, ninguém descobre em que pé está a decisão', () => {
    const TUDO: PassosFeitos = Object.fromEntries(['sessoes', 'whatsapp', 'chip', 'pins', 'aparelho', 'senhas', 'boletim'].map((p) => [p, { em: AGORA }]));
    const l = [inteiro(umCaso({ id: 'a', numero: 60, usavaNome: EVARISTO }), TUDO), inteiro(umCaso({ id: 'b', numero: 61, ...AVISADO }), TUDO)];
    expect(d.casoEmFoco(l, SEM_CASO, 'gerente', AGORA)).toBeNull();
    const r = d.vazouNaConversa(l, null, SEM_CASO, NILO, AGORA);
    expect(r.nenhum).toBe('Nenhum caso esperando.');
    expect(Object.keys(r).sort()).toEqual(['comoFalar', 'nenhum']);
    // Ao presidente, os dois pedem alguma coisa.
    expect((d.vazouNaConversa(l, null, SEM_CASO, EU, AGORA) as any).outros.map((o: any) => o.caso)).toEqual([60, 61]);
  });
});

describe('de que caso se fala', () => {
  const HORA = 3_600_000;
  const ha = (horas: number, x: Parameters<typeof umCaso>[0] = {}): CasoInteiro => inteiro(umCaso({ criadoEm: new Date(AGORA.getTime() - horas * HORA), ...x }));
  it('o do número; o que ela acabou de contar; ou o que mais precisa de alguém', () => {
    const l = [ha(70, { id: 'velho', numero: 40 }), ha(2, { id: 'novo', numero: 52 }), ha(5, { id: 'tab', numero: 53, aparelho: 'tablet' })];
    const qual = (q: { numero: number | null; oQueHouve: any }) => d.casoEmFoco(l, q, 'presidente', AGORA)?.c.numero ?? null;
    expect(qual({ numero: 40, oQueHouve: null })).toBe(40);
    expect(qual({ numero: 999, oQueHouve: 'celular' })).toBeNull();
    expect(qual({ numero: null, oQueHouve: 'tablet' })).toBe(53);
    expect(qual({ numero: null, oQueHouve: 'whatsapp_clonado' })).toBeNull();
    expect(qual(SEM_CASO)).not.toBeNull();
  });
  it('o mesmo sumiço vale por 48 horas; outro aparelho é outro caso', () => {
    const CELULAR = { oQue: 'aparelho' as const, aparelho: 'celular' as const };
    expect(d.ehOMesmo(ha(47.9).c, CELULAR, AGORA)).toBe(true);
    expect(d.ehOMesmo(ha(48).c, CELULAR, AGORA)).toBe(false);
    expect(d.ehOMesmo(ha(1).c, { oQue: 'aparelho', aparelho: 'tablet' }, AGORA)).toBe(false);
    expect(d.ehOMesmo(ha(1).c, { oQue: 'whatsapp', aparelho: null }, AGORA)).toBe(false);
  });
  it('contou o que houve e ainda não há caso: os passos de agora; com número que não existe, diz', () => {
    expect(d.vazouNaConversa([], null, { numero: null, oQueHouve: 'celular' }, NILO, AGORA)).toMatchObject({ facaAgora: expect.any(Array), antesDeTudo: expect.any(String) });
    expect(d.vazouNaConversa([], null, { numero: 77, oQueHouve: null }, EU, AGORA).nenhum).toBe('Não achei esse caso. Confira o número.');
  });
});

// ── o "Vou fazer" ─────────────────────────────────────────────────────────────
describe('o que se vai anotar', () => {
  const DELA: PedidoConferido = { quem: 'cliente', quer: 'apagar', nome: QUITERIA, porOnde: 'loja', dia: HOJE, telefone: '11988881234' };
  it('mostra o que vai ser gravado; o que fica guardado depois não leva nome nem telefone', () => {
    const v = d.vouAnotar(DELA, 'Loja Centro', HOJE);
    expect([v.titulo, ...v.linhas]).toEqual([
      'Anotar um pedido sobre dados (Loja Centro)', `Quem pediu: ${QUITERIA}, cliente.`, 'Quer: apagar os dados.', 'Chegou na loja, hoje.', 'Telefone com final 1234, só para achar o cadastro.',
      'A loja tem até quinta, 03/06, para responder.',
    ]);
    expect(v.semNome).toEqual(['Quem pediu: cliente.', 'Quer: apagar os dados.', 'Chegou na loja, hoje.', 'A loja tem até quinta, 03/06, para responder.']);
    semNomes(v.semNome);
    expect(v.semNome.join()).not.toContain('1234');
  });
  it('a gravação: o trecho, e a quem ela nunca vai', () => {
    const v = d.vouAnotar({ quem: 'outra', quer: 'gravacao', nome: ZULMIRA, porOnde: 'telefone', dia: '2027-05-18', gravadoDia: '2027-05-15', gravadoDe: '20:00', gravadoAte: '21:30', gravadoOnde: 'salão' }, 'Loja Norte', HOJE);
    expect(v.linhas).toEqual([
      `Quem pediu: ${ZULMIRA}, outra pessoa.`, 'Quer: a gravação da câmera.', 'Gravação de sábado, 15/05, das 20h às 21h30. Câmera: salão.', 'Chegou por telefone, na terça, 18/05.',
      'Ela não vai para quem pediu: só sai para a polícia ou a Justiça.',
    ]);
    semNomes(v.semNome);
  });
});

describe('o caso que se vai abrir', () => {
  const DO_CELULAR: CasoConferido = {
    oQue: 'aparelho', aparelho: 'celular', como: 'furtado', soubeDia: HOJE, soubeHora: '09:20', soubeAgora: true, foiDia: '2027-05-18', foiHora: '21:50', usava: { id: 'e', nome: EVARISTO }, whatsappNele: true,
    contou: null,
  };
  const linhas = (x: Partial<CasoConferido>): string[] => d.vouAbrir({ ...DO_CELULAR, ...x }, 'Loja Norte', HOJE).linhas;
  it('os fatos, à vista, antes do toque', () => {
    const v = d.vouAbrir(DO_CELULAR, 'Loja Norte', HOJE);
    expect([v.titulo, ...v.linhas]).toEqual([
      'Abrir o caso: celular furtado (Loja Norte)', 'A loja soube hoje, às 09:20. Se soube antes, me diga a hora: o prazo conta dela.', 'Aconteceu na terça, 18/05, às 21:50.', `Quem usava o Regem nele: ${EVARISTO}.`,
      'O WhatsApp da loja estava nele.',
    ]);
    semNomes(v.semNome);
    expect(v.semNome).toHaveLength(v.linhas.length);
  });
  it('a hora dita não leva a pergunta; sem saber, a linha some', () => {
    expect(linhas({ soubeAgora: false, soubeDia: '2027-05-18', soubeHora: '22:05', foiDia: null, foiHora: null, whatsappNele: null })).toEqual(['A loja soube na terça, 18/05, às 22:05.', `Quem usava o Regem nele: ${EVARISTO}.`]);
  });
  it.each<[QuemUsava, RegExp]>([['ninguem', /^Ninguém usava o Regem nele\.$/], ['nao_sei', /^Falta dizer quem usava o Regem nele/]])('quem usava: %p', (usava, certo) => {
    expect(linhas({ usava }).some((l) => certo.test(l))).toBe(true);
  });
  it('um dado com a pessoa errada mostra o que ela contou, e guarda só que está no caso', () => {
    const v = d.vouAbrir({ ...DO_CELULAR, oQue: 'pessoa_errada', aparelho: null, como: null, usava: null, whatsappNele: null, contou: `A planilha foi para a ${ZULMIRA}` }, 'Loja Norte', HOJE);
    expect(v.titulo).toBe('Abrir o caso: dado com a pessoa errada (Loja Norte)');
    expect(v.linhas.at(-1)).toBe(`O que houve: "A planilha foi para a ${ZULMIRA}"`);
    expect(v.semNome.at(-1)).toBe('O que houve está no caso.');
    semNomes(v.semNome);
  });
  it('o nome do WhatsApp não perde a maiúscula no meio da frase', () => {
    expect(d.vouAbrir({ ...DO_CELULAR, oQue: 'whatsapp', aparelho: null, como: null, usava: null, whatsappNele: null }, 'Loja Norte', HOJE).titulo).toBe('Abrir o caso: WhatsApp clonado (Loja Norte)');
  });
});

// ── o que ficou feito ─────────────────────────────────────────────────────────
describe('o pedido anotado', () => {
  it('o número, o que falta e onde está, sem nome', () => {
    expect(d.anotado(PRONTO, 'presidente', 'https://x/1')).toBe('Pedido nº 51 anotado. Pronto para apagar, até sexta, 21/05.\n\nEstá em Configurações › Dados e câmeras: https://x/1');
    expect(d.anotado(CONFERIR, 'gerente', 'https://x/2')).toBe(
      'Pedido nº 48 anotado. A sua parte: ver um documento com foto da pessoa. Na loja, sem tirar foto. Até sexta, 21/05. O resto é com o presidente.\n\nEstá em Configurações › Dados e câmeras: https://x/2',
    );
    expect(d.anotado(PRONTO, 'gerente', 'https://x/2')).toContain('Pedido nº 51 anotado. O resto é com o presidente.');
    semNomes(TODOS.map((p) => [d.anotado(p, 'presidente', ''), d.anotado(p, 'gerente', '')]));
  });
});

describe('o caso aberto', () => {
  const abrir = (x: CasoInteiro, q: QuemOlha, avisa: boolean | null = null): string => d.aberto(x, q, { endereco: 'https://x/3', avisa });
  it('ao presidente: os passos na ordem, os dois dias, a DMS e onde marcar', () => {
    const t = abrir(inteiro(), EU);
    expect(t.split('\n\n')).toEqual([
      'Caso nº 52 aberto: celular furtado, Loja Norte.',
      ['Faça agora, nesta ordem:', '1. Tirar o Regem do aparelho (o botão "Perdi o celular", no caso).', '2. Pôr o WhatsApp da loja em outro aparelho (o do que sumiu cai na hora).', '3. Bloquear o chip na operadora (por telefone).',
        '4. Trocar as senhas salvas nele (e-mail da loja e iFood).', '5. Fazer o boletim de ocorrência (pela internet ou na delegacia).'].join('\n'),
      'Se for avisar as pessoas, o dia seguro é quinta, 20/05, e o último é sexta, 21/05. Quem decide é você, com o advogado. Avise também a DMS, até hoje, às 22:05: o botão está no caso.',
      'Marque cada passo em Configurações › Dados e câmeras, em Vazou: https://x/3',
    ]);
    semNomes(t);
  });
  it('à gerência: sem os dias nem a decisão, e a verdade sobre o aviso ao presidente', () => {
    expect(abrir(inteiro(), NILO, true)).toContain('O Mister avisa o presidente. Se ele estiver no horário de ficar quieto, só depois dele: ligue para ele também.');
    expect(abrir(inteiro(), NILO, false)).toContain('O presidente não recebe este aviso pelo Mister. Fale com ele agora.');
    for (const avisa of [true, false]) expect(abrir(inteiro(), NILO, avisa)).not.toMatch(/20\/05|21\/05|advogado|DMS|decide/);
  });
  it('o aparelho que estava na lista da loja se desliga em Equipamentos: o caso aberto aqui não sabe qual era', () => {
    const passos = (x: Parameters<typeof umCaso>[0]): string[] => abrir(inteiro(umCaso(x)), EU).split('\n').filter((l) => /^\d\./.test(l));
    expect(passos({ aparelho: 'computador' })[1]).toMatch(/^2\. Desligar o aparelho da loja \(em Configurações › Equipamentos/);
    // Sem saber quem usava, não há "Perdi o celular": o aparelho vem primeiro.
    expect(passos({ aparelho: 'tablet', usavaId: null, usavaNome: null })[0]).toMatch(/^1\. Desligar o aparelho da loja/);
    // O caso que já sabe qual é tem o passo dele, uma vez só.
    expect(passos({ aparelho: 'tablet', equipamentoId: 'x', equipamentoNome: 'PDV 2', equipamentoTipo: 'pdv' }).filter((p) => /aparelho da loja \(em/.test(p))).toHaveLength(0);
  });
  it('o caso que só tem dado da equipe não pede o aviso à DMS', () => {
    const daEquipe = semAparelho('pessoa_errada', { alcance: { ...umCaso().alcance, grupos: ['equipe'], clientes: null, conversas: null, saude: null } });
    expect(abrir(inteiro(daEquipe), EU)).not.toContain('DMS');
  });
});

describe('a cópia, a folha e o resumo', () => {
  it('a cópia de segurança, loja por loja', () => {
    const linha = (titulo: string, texto: string, marca: string) => ({ id: titulo, titulo, texto, marca, tom: 'ok' as const });
    expect(d.copiaNaConversa([linha('Loja Centro', 'Hoje, às 03:10', 'Boa'), linha('Loja Norte', 'segunda, 17/05, às 03:10', 'Parada há 54 horas')])).toEqual({
      copias: [{ loja: 'Loja Centro', comoEsta: 'Boa', ultima: 'Hoje, às 03:10' }, { loja: 'Loja Norte', comoEsta: 'Parada há 54 horas', ultima: 'segunda, 17/05, às 03:10' }], comoFalar: d.COMO_FALAR.copia,
    });
  });
  it('a folha: o que a loja guarda, sem os perfis, que às vezes têm o nome de alguém', () => {
    const r = d.folhaNaConversa({
      hoje: HOJE, situacao: 'conferir', faixa: { tom: 'info', titulo: 'Falta conferir', texto: 'Leia uma vez por ano.' },
      linhas: [{ id: 'clientes', titulo: 'Clientes', oQue: 'Nome e telefone', paraQue: 'Entregar o pedido', quemVe: 'A gerência', perfis: [`Perfil da ${ONDINA}`], ateQuando: 'Até a pessoa pedir', nota: null, tem: false }],
      suporte: oSuporteVe('bloqueado'), naoSai: ['A nota fiscal'], aviso: null,
    } as unknown as Parameters<typeof d.folhaNaConversa>[0]);
    expect(r).toEqual({
      conferencia: 'Falta conferir. Leia uma vez por ano.',
      aLojaGuarda: [{ dado: 'Clientes', oQueE: 'Nome e telefone', paraQue: 'Entregar o pedido', quemVe: 'A gerência', ateQuando: 'Até a pessoa pedir', hoje: 'Não há nada guardado' }],
      suporteDaDms: 'O suporte da DMS está bloqueado nesta empresa: não abre nada. Muda em Configurações › Acessos & perfis, em Suporte.',
      oQueNaoSaiQuandoApagam: ['A nota fiscal'], comoFalar: d.COMO_FALAR.guarda,
    });
    semNomes(r);
  });
  it('um pouco de cada: à gerência, quantos estão com ela e quantos casos têm passo; nada da decisão', () => {
    const v = { pedidos: TODOS, cameras: null, casos: [inteiro()] };
    expect(d.resumoNaConversa(v, EU)).toMatchObject({
      pedidos: { esperando: 3, passaramDoDiaSeguro: 1, prontosParaVoce: 1, esperandoALoja: 1 }, casos: { comPassosPorFazer: 1, esperandoADecisao: 1 },
    });
    expect(d.resumoNaConversa(v, NILO)).toEqual({ pedidos: { comVoce: 2 }, casos: { comPassosPorFazer: 1 }, comoFalar: expect.any(String) });
  });
});

it('as orientações dizem o motivo do que não vai por conversa', () => {
  expect(d.COMO_FALAR.pedidos).toMatch(/são só na tela, com o PIN do presidente: dado de pessoa não vai por conversa, para ninguém/);
  expect(d.COMO_FALAR.gravacao).toMatch(/aparecem outras pessoas\. Ela só sai para a polícia ou a Justiça/);
  for (const t of Object.values(d.COMO_FALAR)) expect(t).not.toMatch(/[—–]/);
});
