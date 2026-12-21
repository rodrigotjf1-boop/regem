import { FERRAMENTAS, INSTRUCOES_DO_MISTER } from './mister-agente.regras';
import { AREAS, areaDoAviso } from './mister-areas';
import { TIPOS_DE_AVISO } from './mister-avisos.regras';
import {
  ACOES_DOS_MEUS_AVISOS,
  BOTAO_DE_CALAR_VALE_HORAS,
  MandadaParaExplicar,
  TEXTOS_DE_CALAR,
  areaDita,
  botaoDeCalar,
  botoesDaArea,
  botoesDoQueCalar,
  daParaMudar,
  ehAcaoDosMeusAvisos,
  ehOQueCalar,
  falaDisso,
  lerBotaoDeCalar,
  regraQuePesou,
  soLeOsMeusAvisos,
} from './mister-meus-avisos';

// AG2, passo 5: "por que você me mandou isso?" e "não me mande isso" pela conversa — as regras puras.

const EMPRESA = '7c1f1b0e-1111-4222-8333-444455556666';
const AVISO = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const AGORA = new Date('2026-12-20T15:00:00Z');
const aviso = (p: Partial<MandadaParaExplicar> = {}): MandadaParaExplicar => ({ origem: 'aviso', assunto: 'impressora', fase: 'abriu', obrigatorio: false, vaiPara: ['WhatsApp do presidente'], ...p });

describe('de que aviso a pessoa fala', () => {
  it('todas as palavras dela aparecem, sem acento, sem caixa e no singular', () => {
    const textos = ['Loja Centro · impressora Cozinha parada', null, 'Impressora parada', 'Tecnologia e dados'];
    for (const t of ['a impressora da cozinha', 'IMPRESSORA', 'impressoras', 'cozinhá parada', 'o aviso da impressora']) expect([t, falaDisso(t, textos)]).toEqual([t, true]);
    for (const t of ['impressora do bar', 'boleto', 'isso', 'esse aviso', '', '   ', null, 3]) expect([t, falaDisso(t, textos)]).toEqual([t, false]);
  });
  it('o assunto como ela disse: o nome de uma das 17 áreas, inteiro ou pela primeira palavra', () => {
    expect([areaDita('estoque'), areaDita('Tudo de Estoque'), areaDita('tecnologia'), areaDita('Delivery e aplicativos'), areaDita('jurídico')]).toEqual(['Estoque', 'Estoque', 'Tecnologia e dados', 'Delivery e aplicativos', 'Jurídico']);
    expect([areaDita('tudo'), areaDita(''), areaDita(null), areaDita('e'), areaDita('avisos')]).toEqual([null, null, null, null, null]);
  });
});

describe('as três partes do "por que"', () => {
  it('a regra que pesou: o "Vai para", a que subiu, o obrigatório e o "Resolvido"', () => {
    expect(regraQuePesou(aviso(), true)).toBe('Em Mister › Avisos e relatórios, este aviso vai para: WhatsApp do presidente.');
    expect(regraQuePesou(aviso({ vaiPara: ['WhatsApp do gerente da loja'], subiu: true, escalaMin: 5 }), true)).toBe(
      'Em Mister › Avisos e relatórios, este aviso vai para: WhatsApp do gerente da loja. Ninguém resolveu em 5 minutos, e por isso ele subiu.',
    );
    expect(regraQuePesou(aviso({ obrigatorio: true, assunto: 'servidor_sem_sinal' }), true)).toContain('obrigatório');
    expect(regraQuePesou(aviso({ fase: 'resolveu' }), true)).toContain('soube também que se resolveu');
    expect(regraQuePesou(aviso({ assunto: 'fim_do_silencio' }), false)).toContain('horário de ficar quieto');
  });
  it('cada origem tem a sua frase, e nenhuma diz ao gerente para abrir uma tela que é do presidente', () => {
    const frases = ['regra', 'lembrete', 'relatorio', 'sugestao', 'pedido', 'aviso'].map((origem) => [regraQuePesou(aviso({ origem }), false), daParaMudar(aviso({ origem }), false, 'Estoque')]);
    expect(new Set(frases.map((f) => f[0])).size).toBe(6);
    expect(daParaMudar(aviso({ origem: 'relatorio' }), false, null)).toContain('são com o presidente');
    expect(daParaMudar(aviso(), false, 'Estoque')).toBe('Parar de receber: só hoje, só este caso ou tudo de Estoque. Continua na tela.');
    expect(daParaMudar(aviso(), true, 'Estoque')).toContain('Desligar para todos é em Mister › Avisos e relatórios.');
    expect(daParaMudar(aviso({ obrigatorio: true }), true, 'Estoque')).toContain('Não dá para calar só este');
  });
});

describe('os botões de parar', () => {
  it('ida e volta: o que cada botão carrega, dentro do limite da Meta', () => {
    const area = botoesDaArea(EMPRESA, 'Estoque', AGORA);
    const tres = botoesDoQueCalar({ tenantId: EMPRESA, tipo: 'marketing_publicacao_falhou', caso: AVISO, area: 'Marketing' }, AGORA);
    expect(tres.map((b) => b.titulo)).toEqual(['Só hoje', 'Só este caso', 'O assunto inteiro']);
    for (const b of [...area, ...tres]) expect([b.titulo, b.titulo.length <= 20, b.id.length <= 120]).toEqual([b.titulo, true, true]);
    expect(lerBotaoDeCalar(tres[0].id, AGORA)).toEqual({ qual: 'h', tenantId: EMPRESA, alvo: 'marketing_publicacao_falhou', venceu: false });
    expect(lerBotaoDeCalar(tres[1].id, AGORA)).toMatchObject({ qual: 'c', alvo: AVISO });
    expect(lerBotaoDeCalar(tres[2].id, AGORA)).toMatchObject({ qual: 'a', alvo: String(AREAS.indexOf('Marketing')) });
    expect(area.map((b) => lerBotaoDeCalar(b.id, AGORA)!.qual)).toEqual(['s', 'n']);
    // O que já se resolveu não tem "só este caso"; sem área, não tem "o assunto inteiro".
    expect(botoesDoQueCalar({ tenantId: EMPRESA, tipo: 'impressora', caso: null, area: null }, AGORA).map((b) => b.titulo)).toEqual(['Só hoje']);
  });
  it('vence em 24 horas, e o que está fora do formato não é botão', () => {
    const id = botaoDeCalar('s', EMPRESA, '0', AGORA);
    const em = (h: number) => lerBotaoDeCalar(id, new Date(AGORA.getTime() + h * 3_600_000))!.venceu;
    expect([em(0), em(BOTAO_DE_CALAR_VALE_HORAS - 0.1), em(BOTAO_DE_CALAR_VALE_HORAS)]).toEqual([false, false, true]);
    const fim = id.split(':').pop()!;
    for (const ruim of [
      'calar:',
      `calar:x:${EMPRESA}:0:${fim}`,
      `calar:s:${EMPRESA}:17:${fim}`, // só existem 17 áreas, de 0 a 16
      `calar:s:${EMPRESA}:impressora:${fim}`,
      `calar:c:${EMPRESA}:impressora:${fim}`,
      `calar:h:${EMPRESA}:${AVISO}:${fim}`,
      `calar:h:nada:impressora:${fim}`,
      `calar:h:${EMPRESA}:impressora`,
      null,
    ])
      expect([ruim, lerBotaoDeCalar(ruim, AGORA)]).toEqual([ruim, null]);
  });
  it('todo tipo de aviso cabe no botão e tem assunto', () => {
    for (const t of TIPOS_DE_AVISO) {
      expect([t.tipo, areaDoAviso(t.tipo) !== null]).toEqual([t.tipo, true]);
      expect(lerBotaoDeCalar(botaoDeCalar('h', EMPRESA, t.tipo, AGORA), AGORA)?.alvo).toBe(t.tipo);
    }
  });
});

describe('a ferramenta e as instruções', () => {
  it('a lista de ações é uma só, e só três leem: as outras não nascem de texto encaminhado', () => {
    const f = FERRAMENTAS.find((x) => x.name === 'meus_avisos')!;
    expect((f.input_schema.properties as any).acao.enum).toEqual([...ACOES_DOS_MEUS_AVISOS]);
    expect((f.input_schema.properties as any).assunto.enum).toEqual([...AREAS]);
    expect(ACOES_DOS_MEUS_AVISOS.filter(soLeOsMeusAvisos)).toEqual(['por_que', 'guardados', 'ordens']);
    expect([ehAcaoDosMeusAvisos('calar'), ehAcaoDosMeusAvisos('parar'), ehOQueCalar('assunto'), ehOQueCalar('sempre')]).toEqual([true, false, true, false]);
  });
  it('as instruções: o motivo vem da ferramenta, e parar só se diz depois do "feito"', () => {
    const parte = INSTRUCOES_DO_MISTER.slice(INSTRUCOES_DO_MISTER.indexOf('OS AVISOS QUE VOCÊ MANDA'), INSTRUCOES_DO_MISTER.indexOf('CONVERSA NATURAL'));
    expect(parte).toContain('Nunca explique de cabeça.');
    expect(parte).toContain('Só diga que parou quando a ferramenta devolver "feito".');
    expect(parte).toContain('Aviso obrigatório não se cala');
    expect(TEXTOS_DE_CALAR.confirmarArea('Estoque')).toContain('uma vez por mês eu lembro');
  });
});
