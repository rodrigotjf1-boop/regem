import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { perfilPadrao } from '../../../auth/permissoes';
import type { AvisoPeloMister } from '../../../common/pelo-mister';
import type { VistoDaEmpresa } from '../mister-fiscal-avisos.service';
import { CHAVES_DE_CADA_PECA, mexerNasChaves } from './chaves.teste-spec';
import {
  ACOES_DAS_PECAS, acaoDaPeca, acoesNaConversa, apresentacaoDaPeca, avisoDaPeca, cabeNaMensagem, camposDasPecas, definicoesDasPecas, FERRAMENTAS_DAS_PECAS, ferramentasForaDaConversa, IDS_DAS_PECAS, motivoDaPeca,
  motivoDaRecusaDaPeca, pecaDaAcao, pecaDoAviso, pecaPodeIrA, PECAS, perguntaDaPeca, preparadaNaPeca, REGRA_DAS_PECAS, semAcessoNaPeca, TIPOS_DAS_PECAS,
} from './pecas';
import { ferramentasDaConversa, instrucoesDaConversa } from '../mister-agente.regras';
import { conferirAcao } from '../mister-acoes';
import { ASSUNTOS_DAS_CAMERAS, ASSUNTOS_DO_CAIXA } from '../../camera-e-foto/camera.nomes';
import { ASSUNTOS_DA_VITRINE, ASSUNTOS_DAS_LIGACOES } from '../../ia-do-dono/ia.nomes';
import { FERRAMENTA_DA_CAMERA, PECA_DA_CAMERA } from './camera';
import { PECA_DO_DE_FORA } from './entregador';
import { AVISOS_DA_IA, FERRAMENTA_DA_IA, PECA_DA_IA } from './ia';
import { botaoGravado, botoesDaPecaNoAviso, lerBotaoDaPeca, pecaPelaConexao, semRespostaDaPeca, situacoesDasPecas, soDaConversaNasPecas, temAvisoNovo } from './pecas-avisos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O REGISTRO DAS PEÇAS — o que vale para todas: cada lista fechada com a linha dela, as frases que cabem no WhatsApp, e a ordem em que os arquivos se
// carregam. Peça nova entra aqui sozinha.

const T = '00000000-0000-4000-8000-00000000000a';
const LOJA = '00000000-0000-4000-8000-00000000000b';
const AVISO = '00000000-0000-4000-8000-00000000000c';
const TUDO = { tudo: true, presidente: true };
const LIGADO = { tudo: false, presidente: true };

describe('o registro das peças', () => {
  let devolver: () => void;
  beforeEach(() => (devolver = mexerNasChaves('1')));
  afterEach(() => devolver());

  // As listas do Mister leem estes arquivos ao nascer. Uma volta de `import` deixa uma das pontas vazia, conforme quem vem primeiro.
  it.each(['./pecas', '../mister-agente.regras', '../mister-avisos.regras', '../../quanto-preparar/dto/preparo.dto', '../../quanto-preparar/preparo-na-conversa', '../../camera-e-foto/dto/fotos.dto', '../../camera-e-foto/caixa-na-conversa', '../../camera-e-foto/cameras-na-conversa', '../../camera-e-foto/fotos-na-conversa', '../../ia-do-dono/ligacoes-na-conversa', '../../assistentes-de-ia/vitrine-na-conversa', '../../entregador-de-fora/entregador-na-conversa', '../../entregador-de-fora/entregador-proposto', '../../entregador-de-fora/entregador-a-avisar', '../../entregador-de-fora/entregador-a-propor', '../../lixo/lixo-na-conversa', '../../lixo/lixo-ditado', '../../lixo/dto/lixo.dto', '../autorizacoes/catalogo', '../autorizacoes/uso.service', '../mister-acoes'])('carrega inteiro começando por %s', (porta) => {
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      expect(Object.values(require(porta)).filter((v) => v === undefined)).toEqual([]);
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const r = require('./pecas');
      expect(Object.keys(r.PECAS)).toEqual(IDS_DAS_PECAS);
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { areaDoAviso } = require('../mister-areas');
      for (const t of TIPOS_DAS_PECAS) expect(areaDoAviso(t)).toBe(avisoDaPeca(t).area);
    });
  });

  it('cada ação, cada aviso e cada ferramenta são de uma peça só, e estão nas listas', () => {
    const daPeca = (f: (id: (typeof IDS_DAS_PECAS)[number]) => string[]) => IDS_DAS_PECAS.flatMap(f).sort();
    expect([...ACOES_DAS_PECAS].sort()).toEqual(daPeca((id) => Object.keys(PECAS[id].acoes)));
    expect([...TIPOS_DAS_PECAS].sort()).toEqual(daPeca((id) => Object.keys(PECAS[id].avisos)));
    expect(definicoesDasPecas({}, TUDO).map((d) => d.name)).toEqual([...FERRAMENTAS_DAS_PECAS]);
    for (const l of [ACOES_DAS_PECAS, TIPOS_DAS_PECAS, FERRAMENTAS_DAS_PECAS]) expect(new Set(l).size).toBe(l.length);
  });

  it('no máximo uma ferramenta por peça, e cada campo de ação é de uma peça só', () => {
    expect(FERRAMENTAS_DAS_PECAS.length).toBe(IDS_DAS_PECAS.length);
    const campos = IDS_DAS_PECAS.flatMap((id) => Object.keys(PECAS[id].campos(TUDO)));
    expect(new Set(campos).size).toBe(campos.length);
  });

  it.each(ACOES_DAS_PECAS.map((a) => [a]))('%s: os botões cabem no WhatsApp, e as frases estão inteiras', (a) => {
    const d = acaoDaPeca(a);
    for (const b of [d.autorizar, d.naoAgora]) expect(b.length).toBeLessThanOrEqual(20);
    expect(d.pergunta).toMatch(/\?$/);
    expect(d.prazoMin).toBeGreaterThan(0);
    for (const f of [d.siga, d.recusada, d.nome, d.quemPode]) expect(f).not.toMatch(/—|undefined|\.\.$/);
    expect(d.pode({ nivel: 'supervisao', permissoes: perfilPadrao('supervisao').permissoes })).toBe(false);
    expect(d.pode({ nivel: 'execucao', permissoes: null })).toBe(false);
  });

  it.each(TIPOS_DAS_PECAS.map((t) => [t]))('%s: vai de fábrica só a quem ele aceita, e nunca a quem não abre a tela', (t) => {
    const d = avisoDaPeca(t);
    expect(d.deFabrica.length).toBeGreaterThan(0);
    for (const x of d.deFabrica) expect(d.aceita).toContain(x);
    for (const nivel of ['supervisao', 'execucao']) expect(pecaPodeIrA({ tipo: t }, { nivel, permissoes: null })).toBe(false);
    expect(pecaPodeIrA({ tipo: t }, { nivel: 'presidente' })).toBe(d.aceita.includes('presidente'));
    for (const f of [d.titulo, d.descricao]) expect(f).not.toMatch(/—|undefined/);
  });

  it('sem a chave de uma peça, somem a ferramenta, as ações e os campos dela, e só os dela e os de quem entra com a mesma chave', () => {
    for (const id of IDS_DAS_PECAS) {
      const voltar = mexerNasChaves('', CHAVES_DE_CADA_PECA[id]);
      try {
        expect(PECAS[id].ligada()).toBe(false);
        expect(ferramentasForaDaConversa(LIGADO).every((f) => !definicoesDasPecas({}, LIGADO).some((d) => d.name === f))).toBe(true);
        expect(acoesNaConversa(LIGADO).filter((a) => pecaDaAcao(a) === id)).toEqual([]);
        for (const c of Object.keys(PECAS[id].campos(TUDO))) expect(camposDasPecas(LIGADO)).not.toHaveProperty(c);
        const ficam = IDS_DAS_PECAS.filter((x) => !CHAVES_DE_CADA_PECA[x].every((k) => CHAVES_DE_CADA_PECA[id].includes(k)));
        expect(IDS_DAS_PECAS.filter((x) => PECAS[x].ligada())).toEqual(ficam);
        expect(definicoesDasPecas({}, LIGADO)).toHaveLength(ficam.length);
      } finally {
        voltar();
      }
    }
  });

  // OL-1: o gerente também fica no caixa. Para ele, nem a pergunta, nem a ação, nem o campo, nem a regra contam que a conferência existe.
  it('o que é só do presidente não aparece para mais ninguém: nem na consulta, nem nas ações, nem na regra, nem na recusa', () => {
    const doCaixa = PECA_DA_CAMERA.regras.find((r) => r.soDoPresidente)!;
    const noPedido = (presidente: boolean) => JSON.stringify(ferramentasDaConversa(presidente)) + instrucoesDaConversa(undefined, presidente);
    const assuntos = (presidente: boolean): string[] => (ferramentasDaConversa(presidente).find((f) => f.name === FERRAMENTA_DA_CAMERA)?.input_schema.properties as any)?.assuntoDaConferencia.enum ?? [];
    for (const marca of ['caixa_explicar', doCaixa.texto]) expect([noPedido(true).includes(marca), noPedido(false).includes(marca)]).toEqual([true, false]);
    expect(assuntos(true)).toEqual(expect.arrayContaining([...ASSUNTOS_DO_CAIXA]));
    expect(assuntos(false).filter((a) => (ASSUNTOS_DO_CAIXA as readonly string[]).includes(a))).toEqual([]);
    expect(JSON.stringify(definicoesDasPecas({}, { tudo: true, presidente: false }).concat(camposDasPecas({ tudo: true, presidente: false }) as never))).not.toMatch(/caixa|cancelamento|rosto|vídeo/i);
    // A das câmeras é dos dois, e o que o gerente lê dela também não fala do caixa.
    const avisoDela = avisoDaPeca('camera_sem_imagem');
    for (const t of [...PECA_DA_CAMERA.regras.filter((r) => !r.soDoPresidente).map((r) => r.texto), avisoDela.titulo, avisoDela.descricao, ...Object.values(acaoDaPeca('camera_manutencao')).filter((x) => typeof x === 'string')])
      expect(t).not.toMatch(/caixa|cancelamento|rosto|vídeo/i);
    const semFotos = mexerNasChaves('', ['PADRAO_POR_FOTO']);
    try {
      // Sem as fotos, o gerente só tem as câmeras; o presidente, as duas partes.
      expect([assuntos(true), assuntos(false)]).toEqual([[...ASSUNTOS_DO_CAIXA, ...ASSUNTOS_DAS_CAMERAS], [...ASSUNTOS_DAS_CAMERAS]]);
    } finally {
      semFotos();
    }
    expect(semAcessoNaPeca('caixa_explicar')).toEqual({ erro: 'Essa ação não existe. As ações são as da lista de propor_acao.' });
    expect(JSON.stringify(conferirAcao('inventada', {}))).not.toContain('caixa_explicar');
    for (const nivel of ['gerente', 'supervisao', 'execucao']) expect(pecaPodeIrA({ tipo: 'caixa_fora_do_comum' }, { nivel, permissoes: perfilPadrao('gerente').permissoes })).toBe(false);
  });

  it('as câmeras entram com a chave do caixa; pedir a manutenção pede essa tela no perfil, e a empresa pode deixá-las só com o presidente', () => {
    const semCaixa = mexerNasChaves('', ['CAIXA_CONFERIDO']);
    try {
      expect(JSON.stringify(ferramentasDaConversa(true).find((f) => f.name === FERRAMENTA_DA_CAMERA))).not.toMatch(/câmera|cameras/i);
      expect(JSON.stringify(ferramentasDaConversa(true)) + instrucoesDaConversa(undefined, true)).not.toContain('camera_manutencao');
      expect(PECA_DA_CAMERA.ve({ nivel: 'gerente', permissoes: { ...perfilPadrao('gerente').permissoes, checklist: false } as any })).toBe(false);
    } finally {
      semCaixa();
    }
    const gerente = (o: Record<string, boolean>) => ({ nivel: 'gerente', permissoes: { ...perfilPadrao('gerente').permissoes, ...o } as any });
    const [semChecklist, semManutencao] = [{ checklist: false }, { manutencao: false }];
    expect([gerente({}), gerente(semManutencao), gerente(semChecklist)].map((g) => acaoDaPeca('camera_manutencao').pode(g))).toEqual([true, false, true]);
    expect([gerente(semChecklist), gerente({ ...semChecklist, ...semManutencao })].map((g) => PECA_DA_CAMERA.ve(g))).toEqual([true, true]);
    for (const nivel of ['supervisao', 'execucao']) expect(PECA_DA_CAMERA.ve({ nivel, permissoes: null })).toBe(false);
    const so = { tipo: 'camera_sem_imagem', dados: { soPresidente: true } };
    expect([pecaPodeIrA(so, gerente({})), pecaPodeIrA({ tipo: 'camera_sem_imagem', dados: {} }, gerente({})), pecaPodeIrA(so, { nivel: 'presidente' })]).toEqual([false, true, true]);
  });

  // VI-9: o gerente pede ao presidente, e não sabe quais IAs estão ligadas nem o que elas leram.
  it('as IAs ligadas ao Regem são só do presidente: o assunto, as ações, o campo, a regra e os avisos', () => {
    const dasLigacoes = PECA_DA_IA.regras.find((r) => r.soDoPresidente)!;
    const noPedido = (presidente: boolean) => JSON.stringify(ferramentasDaConversa(presidente)) + instrucoesDaConversa(undefined, presidente);
    const campos = (presidente: boolean): any => (ferramentasDaConversa(presidente).find((f) => f.name === FERRAMENTA_DA_IA)?.input_schema.properties as any) ?? {};
    for (const marca of ['ia_desligar', 'ia_renovar', dasLigacoes.texto]) expect([noPedido(true).includes(marca), noPedido(false).includes(marca)]).toEqual([true, false]);
    expect([campos(true).assuntoDosAssistentes.enum, campos(false).assuntoDosAssistentes.enum]).toEqual([[...ASSUNTOS_DA_VITRINE, ...ASSUNTOS_DAS_LIGACOES], [...ASSUNTOS_DA_VITRINE]]);
    expect(Object.keys(campos(false)).sort()).toEqual(['assuntoDosAssistentes', 'loja']);
    expect(noPedido(false)).toContain('vitrine_pedir');
    for (const a of ['ia_desligar', 'ia_renovar'] as const) expect(semAcessoNaPeca(a)).toEqual({ erro: 'Essa ação não existe. As ações são as da lista de propor_acao.' });
    for (const tipo of AVISOS_DA_IA) for (const nivel of ['gerente', 'supervisao', 'execucao']) expect(pecaPodeIrA({ tipo }, { nivel, permissoes: perfilPadrao('gerente').permissoes })).toBe(false);
  });

  // EF-2: chamar gasta. O gerente pede, e nem a ação de chamar, nem a de responder a ele, nem o campo falam delas na conversa do gerente.
  it('chamar o entregador de fora é só do presidente, com o PIN; o gerente pede', () => {
    const doPresidente = PECA_DO_DE_FORA.regras.find((r) => r.soDoPresidente)!;
    const acoes = (presidente: boolean): string[] => (ferramentasDaConversa(presidente).find((f) => f.name === 'propor_acao')?.input_schema.properties as any).acao.enum;
    const campo = (presidente: boolean): string => JSON.stringify(PECA_DO_DE_FORA.campos({ tudo: false, presidente }));
    expect(['fora_chamar', 'fora_pedir', 'fora_esperar', 'fora_recusar'].map((a) => [acoes(true).includes(a), acoes(false).includes(a)])).toEqual([[true, false], [true, true], [true, true], [true, false]]);
    expect([campo(true), campo(false)].map((c) => /fora_chamar|fora_recusar/.test(c))).toEqual([true, false]);
    expect([true, false].map((p) => instrucoesDaConversa(undefined, p).includes(doPresidente.texto))).toEqual([true, false]);
    expect(Object.entries(PECA_DO_DE_FORA.acoes).filter(([, a]) => a.nivel === 'pin').map(([a]) => a)).toEqual(['fora_chamar']);
    for (const a of ['fora_chamar', 'fora_recusar'] as const) expect(semAcessoNaPeca(a)).toEqual({ erro: 'Essa ação não existe. As ações são as da lista de propor_acao.' });
    for (const tipo of ['pedido_sem_quem_leve', 'pediram_de_fora'] as const) expect(pecaPodeIrA({ tipo }, { nivel: 'gerente', permissoes: perfilPadrao('gerente').permissoes })).toBe(false);
  });

  it('a regra de cada peça termina em linha, e não manda a IA seguir uma lista de perguntas', () => {
    for (const id of IDS_DAS_PECAS) for (const r of PECAS[id].regras) expect(r.texto).toMatch(/^- [^]*\n$/);
    expect(REGRA_DAS_PECAS).not.toMatch(/—|primeiro pergunte|na seguinte ordem|passo 1/i);
  });

  it('nenhum arquivo daqui consulta o banco de uma área', () => {
    const doMister = /\b(?:from|join|into|update)\s+(?!mister_|empresa\b|unnest|jsonb)([a-z_]+)\b/g;
    for (const f of readdirSync(__dirname).filter((n) => n.endsWith('.ts') && !n.includes('spec'))) {
      const sqls = [...readFileSync(join(__dirname, f), 'utf8').matchAll(/sql`([^`]*)`/g)].map((m) => m[1]).join(' ');
      expect([f, [...sqls.matchAll(doMister)].map((m) => m[1])]).toEqual([f, []]);
    }
  });
});

describe('o que a pessoa autoriza', () => {
  const [acao] = ACOES_DAS_PECAS;
  const pronto = { lojaId: LOJA, alvo: 'preparo', titulo: 'Abrir 1 ordem', linhas: ['Molho: 7 kg'], ditado: { dia: '2027-01-15' } };

  it('a mensagem, a proposta e o cartão de Para você dizem a mesma coisa', () => {
    const p = preparadaNaPeca(acao, pronto);
    expect(p).toMatchObject({ resumo: 'Abrir 1 ordem.\nMolho: 7 kg', alvo: `preparo:${LOJA}`, unidadeId: LOJA, parametros: { acao, linhas: pronto.linhas, ditado: pronto.ditado } });
    expect(perguntaDaPeca(acao, p.resumo)).toBe('Abrir 1 ordem.\nMolho: 7 kg\n\nAbro? A pergunta vale por 1 hora.');
    expect(apresentacaoDaPeca({ procedimento: acao, parametros: p.parametros })).toMatchObject({ titulo: 'Abrir 1 ordem?', itens: ['Molho: 7 kg'] });
    expect(apresentacaoDaPeca({ procedimento: 'outra_coisa', parametros: p.parametros })).toBeNull();
  });
  it('o que não cabe numa mensagem com botões não vai cortado', () => {
    expect(cabeNaMensagem(acao, 'x'.repeat(900))).toBe(true);
    expect(cabeNaMensagem(acao, 'x'.repeat(1000))).toBe(false);
  });
  it('a recusa leva o motivo, sem nada que a IA leia como ordem', () => {
    const p = PECAS[pecaDaAcao(acao)];
    expect(motivoDaPeca({ erro: 'Falta a loja.' }, p)).toBeUndefined();
    expect(motivoDaPeca({ erro: 'x', porque: 'perfil' }, p)).toMatchObject({ motivo: 'perfil' });
    expect(motivoDaPeca({ erro: 'x', porque: 'falta_dado' }, p)).toEqual({ motivo: 'falta_dado', caminhos: [`fazer pela tela, em ${p.onde}`] });
    expect(motivoDaRecusaDaPeca('A lista mudou')).toBe('a lista mudou.');
    expect(motivoDaRecusaDaPeca(null)).toBe('o Regem recusou. Nada foi feito.');
  });
});

describe('os avisos das peças', () => {
  const tipo = TIPOS_DAS_PECAS[0];
  const aviso = (o: Partial<AvisoPeloMister> = {}): AvisoPeloMister => ({
    tipo, marco: 'lista:1', lojaId: LOJA, titulo: 'Preparo', detalhe: 'Molho: 7 kg', semResposta: 'nenhuma ordem é aberta', podeAbrir: true, aQualquerHora: false, fuso: 'America/Sao_Paulo',
    botoes: [{ titulo: 'Abrir as ordens', faz: { acao: ACOES_DAS_PECAS[0], pronto: { lojaId: LOJA, alvo: 'x', titulo: 'Abrir', linhas: [], ditado: {} } } }, { titulo: 'Ver', rota: '/x', diz: 'Está lá.' }, { titulo: 'Agora não', responde: 'Certo.' }], ...o,
  });
  const as = (hora: string, dia = '2027-01-15') => new Date(`${dia}T${hora}:00-03:00`);
  const sair = (a: AvisoPeloMister, hora = '10:00', vistos: VistoDaEmpresa[] = [], ligados = [tipo as string]) => situacoesDasPecas({ tenantId: T, lidaEm: 0, avisos: [a] }, new Set(ligados), vistos, as(hora), 7);
  const visto = (o: Partial<VistoDaEmpresa> = {}): VistoDaEmpresa => ({ id: AVISO, tenantId: T, unidadeId: LOJA, tipo, chave: 'lista:1', aberto: true, abertoEm: as('09:30').toISOString(), titulo: 'Como foi mandado', detalhe: 'Molho: 5 kg', dados: { botoes: [] }, ...o }) as any;

  it('abre no horário da loja, ou a qualquer hora quando a hora é a do que se avisa', () => {
    expect([sair(aviso(), '08:30'), sair(aviso(), '20:30')]).toEqual([[], []]);
    expect(sair(aviso(), '10:00')).toMatchObject([{ tenantId: T, unidadeId: LOJA, tipo, chave: 'lista:1', titulo: 'Preparo' }]);
    expect(sair(aviso({ aQualquerHora: true }), '20:30')).toHaveLength(1);
    expect(sair(aviso({ podeAbrir: false }))).toEqual([]);
    expect(sair(aviso(), '10:00', [], [])).toEqual([]);
    // O que a área reservou ao presidente vai escrito no aviso: a régua de quem recebe o lê a cada envio.
    expect([sair(aviso({ soPresidente: true }))[0].dados, sair(aviso())[0].dados]).toEqual([expect.objectContaining({ soPresidente: true }), expect.not.objectContaining({ soPresidente: true })]);
  });

  it('o aberto fica como foi mandado; o que fechou há pouco não fala de novo', () => {
    const mudou = aviso({ detalhe: 'Molho: 9 kg' });
    expect(sair(mudou, '10:00', [visto()])[0]).toMatchObject({ titulo: 'Como foi mandado', detalhe: 'Molho: 5 kg' });
    expect(sair(mudou, '10:00', [visto({ aberto: false })])).toHaveLength(1);
    expect(temAvisoNovo(sair(mudou, '10:00', [visto({ aberto: false })]), [visto({ aberto: false })])).toBe(false);
    expect(sair(mudou, '10:00', [visto({ aberto: false, abertoEm: as('09:30', '2027-01-01').toISOString() })])).toEqual([]);
    expect(temAvisoNovo(sair(aviso()), [])).toBe(true);
  });

  it('cada botão diz o que é, e o que só responde não vai para a tela', () => {
    const [s] = sair(aviso());
    const b = botoesDaPecaNoAviso({ id: AVISO, tipo, dados: s.dados });
    expect(b).toEqual([{ id: `peca:f:0:${AVISO}`, titulo: 'Abrir as ordens' }, { id: `peca:t:1:${AVISO}`, titulo: 'Ver' }, { id: `peca:r:2:${AVISO}`, titulo: 'Agora não' }]);
    expect(b.map((x) => soDaConversaNasPecas(x.id))).toEqual([false, false, true]);
    expect(lerBotaoDaPeca(b[1].id)).toEqual({ aviso: AVISO, qual: 1 });
    expect([lerBotaoDaPeca(`peca:f:3:${AVISO}`), lerBotaoDaPeca('peca:f:0:outro'), lerBotaoDaPeca(`prop:f:0:${AVISO}`)]).toEqual([null, null, null]);
    expect(botaoGravado({ tipo, dados: s.dados }, 2)).toMatchObject({ responde: 'Certo.' });
    expect(botoesDaPecaNoAviso({ id: AVISO, tipo: 'outro_aviso', dados: s.dados })).toEqual([]);
    expect(semRespostaDaPeca({ tipo, dados: s.dados })).toBe('nenhuma ordem é aberta');
  });

  it('pela conexão por QR Code, que não tem botão, a mensagem diz onde se faz', () => {
    const m = { texto: 'Preparo', botoes: [{ id: 'a' }] };
    expect(pecaPelaConexao({ tipo }, m, true)).toEqual({ texto: `Preparo\n\nEstá em ${PECAS[pecaDoAviso(tipo)].onde}, e em Mister › Para você.`, botoes: [] });
    expect(pecaPelaConexao({ tipo }, m, false)).toBe(m);
  });
});
