import { resumoCompleto } from '../integracao-api/marketing-resumo.teste-spec';
import {
  DIAS_DO_RESUMO_VELHO,
  HORAS_DA_ATUALIZACAO_VELHA,
  cartaoDoMarketing,
  situacaoNoCartao,
  type MarketingDaLojaLido,
  NAO_MEDIDO,
  type ResumoGuardado,
  blocosParaAIa,
  estaVelho,
  linksDoResumo,
  montarMarketing,
  situacaoDaLoja,
  somarLojas,
  veODinheiroDoMarketing,
} from './mister-marketing';
import { perguntaDoRelatorio, LINHA_DO_MARKETING_NO_RESUMO } from './mister-relatorios.regras';
import { ferramentasDaConversa, marketingNoMister } from './mister-agente.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// PC11b (`docs/plano-mister-marketing.md`, protótipo P49): as regras puras do marketing no Mister. Cada teste reprova sem a regra
// (provado copiando o arquivo antigo — V137): o corte de C e D, o velho por 36 h e por 8 dias, os três estados sem resumo, a data
// sempre junto, o "não medido" nunca zero, o bloco fora do resumo do dia.

const H = 3_600_000;
const AGORA = new Date('2026-11-30T15:00:00Z');
const blocos = () => resumoCompleto().blocos as Record<string, unknown>;
const resumo = (tipo: 'semana' | 'dia', horasAtras: number, b: Record<string, unknown> = blocos(), periodo: [string, string] = ['2026-11-23', '2026-11-29']): ResumoGuardado => ({
  tipo,
  periodoDe: periodo[0],
  periodoAte: periodo[1],
  geradoEm: new Date(AGORA.getTime() - horasAtras * H),
  blocos: b,
});
const loja = (o: Partial<MarketingDaLojaLido> = {}): MarketingDaLojaLido => ({
  unidadeId: 'u1',
  loja: 'Loja Centro',
  ligado: true,
  liberado: true,
  liberadoEm: new Date('2026-11-01T13:40:00Z'),
  semana: resumo('semana', 5),
  dia: resumo('dia', 8, blocos(), ['2026-11-30', '2026-11-30']),
  ...o,
});
const PRESIDENTE = { nivel: 'presidente' as const, verValores: true };
const GERENTE = { nivel: 'gerente' as const, verValores: false };
const montar = (o: Partial<Parameters<typeof montarMarketing>[0]> = {}) =>
  montarMarketing({ agora: AGORA, escopo: PRESIDENTE, gerenteLiberado: false, lojas: [loja()], lojaNomeada: false, ...o });

describe('o corte de C e D (D-PC-43): no servidor, nunca pela IA', () => {
  it('só o presidente vendo valores leva o dinheiro do marketing; o gerente nunca (nem com "ver valores"); o PIN pendente esconde', () => {
    expect(veODinheiroDoMarketing(PRESIDENTE)).toBe(true);
    expect(veODinheiroDoMarketing({ nivel: 'presidente', verValores: true, pinPendente: true })).toBe(false);
    expect(veODinheiroDoMarketing({ nivel: 'gerente', verValores: true })).toBe(false);
    expect(veODinheiroDoMarketing(GERENTE)).toBe(false);
  });

  it('o presidente recebe C e D em reais (número); o gerente, sem C e D, com o que foi cortado dito', () => {
    const p = blocosParaAIa(blocos(), true);
    expect(p.blocos.vendas).toMatchObject({ pedidos: 14, receita: 672, cuponsUsados: 5 });
    expect(p.blocos.campanhas).toMatchObject({ verbaGasta: 96, verbaPlanejada: 150, pedidos: 11, receita: 528, custoPorPedido: 8.73 });
    expect(p.cortado).toEqual([]);
    const g = blocosParaAIa(blocos(), false);
    expect(g.blocos).not.toHaveProperty('vendas');
    expect(g.blocos).not.toHaveProperty('campanhas');
    expect(g.cortado.join(' ')).toMatch(/venda/);
    expect(g.cortado.join(' ')).toMatch(/campanhas/);
    // O resto continua: o plano, o desempenho, a meta (que não é de dinheiro), o material, a agenda, as sugestões e os avisos.
    expect(Object.keys(g.blocos).sort()).toEqual(['agenda', 'avisos', 'desempenho', 'material', 'objetivo', 'plano', 'sugestoes']);
    // Nenhum número de C e D escapa por outro campo.
    const json = JSON.stringify(g.blocos);
    for (const n of ['672', '528', '96', '8.73', '67200', '52800', '9600']) expect(json).not.toContain(n);
  });

  it('sem o dinheiro, sai também a sugestão e a meta que falam de dinheiro ou de pedido (o mesmo dado por outro caminho)', () => {
    const b: any = blocos();
    b.sugestoes.itens.push({ acao: 'ajustar', texto: 'Impulsionar o carrossel com R$ 30.', porque: 'Foi o melhor em envios.', numeros: [{ chave: 'verba_sugerida_reais', valor: 30 }] });
    b.sugestoes.itens.push({ acao: 'continuar', texto: 'Manter o cupom do plano.', porque: 'Trouxe 14 pedidos pelo link.', numeros: [] });
    b.objetivo = { metrica: 'pedidos_pelo_link', meta: 20, realizado: 14, situacao: 'abaixo' };
    const g = blocosParaAIa(b, false);
    expect((g.blocos.sugestoes as any[]).map((s) => s.texto)).toEqual(['Trocar 2 fotos por 2 Reels.']);
    expect(g.blocos.objetivo).toEqual({ metrica: 'pedidos_pelo_link', situacao: 'abaixo' });
    expect(g.cortado.join(' ')).toMatch(/2 sugestões/);
    const p = blocosParaAIa(b, true);
    expect((p.blocos.sugestoes as any[]).length).toBe(3);
    expect(p.blocos.objetivo).toMatchObject({ meta: 20, realizado: 14 });
  });

  it('pela consulta: o gerente liberado recebe a loja sem C e D e o aviso de que é do presidente; o presidente, tudo', () => {
    const g = montar({ escopo: GERENTE, gerenteLiberado: true });
    const s: any = (g.dados.lojas as any[])[0].semana;
    expect(s).not.toHaveProperty('vendas');
    expect(s).not.toHaveProperty('campanhas');
    expect(String(g.dados.semDinheiro)).toMatch(/presidente/);
    const p = montar();
    expect((p.dados.lojas as any[])[0].semana.vendas.receita).toBe(672);
    expect(p.dados).not.toHaveProperty('semDinheiro');
  });

  it('o gerente sem o ajuste ligado: "não liberado" — nenhuma loja, nenhum número', () => {
    const r = montar({ escopo: GERENTE, gerenteLiberado: false });
    expect(r.dados).toMatchObject({ situacao: 'gerente_nao_liberado' });
    expect(r.dados).not.toHaveProperty('lojas');
    expect(r.abrir).toEqual([]);
    expect(r.temResumo).toBe(false);
  });
});

describe('o velho (D-PC-46): a atualização do dia com mais de 36 h, o resumo da semana com mais de 8 dias', () => {
  it('as duas réguas, no limite', () => {
    const agora = new Date('2026-12-01T12:00:00Z');
    const antes = (ms: number) => new Date(agora.getTime() - ms);
    expect(estaVelho('dia', antes(HORAS_DA_ATUALIZACAO_VELHA * H), agora)).toBe(false);
    expect(estaVelho('dia', antes(HORAS_DA_ATUALIZACAO_VELHA * H + 60_000), agora)).toBe(true);
    expect(estaVelho('semana', antes(HORAS_DA_ATUALIZACAO_VELHA * H + 60_000), agora)).toBe(false);
    expect(estaVelho('semana', antes(DIAS_DO_RESUMO_VELHO * 24 * H), agora)).toBe(false);
    expect(estaVelho('semana', antes(DIAS_DO_RESUMO_VELHO * 24 * H + 60_000), agora)).toBe(true);
  });

  it('na consulta: cada resumo diz se está velho e por quê, com há quanto tempo', () => {
    const r = montar({ lojas: [loja({ semana: resumo('semana', 9 * 24), dia: resumo('dia', 40, blocos(), ['2026-11-28', '2026-11-28']) })] });
    const l: any = (r.dados.lojas as any[])[0];
    expect(l.semana).toMatchObject({ velho: true, ha: 'há 9 dias' });
    expect(l.semana.porQueVelho).toMatch(/8 dias/);
    expect(l.atualizacaoDoDia).toMatchObject({ velho: true, ha: 'há 40 horas' });
    expect(l.atualizacaoDoDia.porQueVelho).toMatch(/36 horas/);
    const novo: any = (montar().dados.lojas as any[])[0];
    expect(novo.semana.velho).toBe(false);
    expect(novo.semana).not.toHaveProperty('porQueVelho');
  });
});

describe('a data sempre junto e o "não medido" nunca zero', () => {
  it('todo resumo devolvido traz o período e a hora em que o Liame gerou, no fuso da operação', () => {
    const l: any = (montar().dados.lojas as any[])[0];
    // 5 horas antes de 30/11 15:00 UTC = 30/11 10:00 UTC = 07:00 em São Paulo.
    expect(l.semana).toMatchObject({ periodo: '23/11 a 29/11', geradoPeloLiameEm: 'segunda, 30/11, 07:00', ha: 'há 5 horas' });
    expect(l.atualizacaoDoDia).toMatchObject({ periodo: '30/11 a 30/11', ha: 'há 8 horas' });
    expect(l.atualizacaoDoDia.geradoPeloLiameEm).toMatch(/^segunda, 30\/11, \d{2}:\d{2}$/);
  });

  it('null ou ausente nos campos que o Liame pode não medir vira "não medido"; o zero medido continua zero', () => {
    const b: any = blocos();
    b.desempenho.seguidores_ganhos = null;
    delete b.desempenho.visitas_perfil;
    b.objetivo.realizado = null;
    b.campanhas.itens[0].pedidos = null;
    b.campanhas.itens[0].receita_centavos = null;
    const r = blocosParaAIa(b, true);
    expect(r.blocos.desempenho).toMatchObject({ seguidoresGanhos: NAO_MEDIDO, visitasPerfil: NAO_MEDIDO });
    expect(r.blocos.objetivo).toMatchObject({ realizado: NAO_MEDIDO });
    expect((r.blocos.campanhas as any).itens[0]).toMatchObject({ pedidos: NAO_MEDIDO, receita: NAO_MEDIDO });
    const zero: any = blocos();
    zero.desempenho.seguidores_ganhos = 0;
    zero.campanhas.itens[0].pedidos = 0;
    const z = blocosParaAIa(zero, true);
    expect((z.blocos.desempenho as any).seguidoresGanhos).toBe(0);
    expect((z.blocos.campanhas as any).itens[0].pedidos).toBe(0);
  });
});

describe('os três estados sem resumo: a consulta diz qual', () => {
  it('sem o Liame, sem a permissão, esperando o primeiro resumo (com a hora da liberação)', () => {
    expect(situacaoDaLoja({ ligado: false, liberado: false, semana: null, dia: null })).toBe('sem_liame');
    expect(situacaoDaLoja({ ligado: true, liberado: false, semana: null, dia: null })).toBe('sem_permissao');
    expect(situacaoDaLoja({ ligado: true, liberado: true, semana: null, dia: null })).toBe('esperando_primeiro');
    expect(situacaoDaLoja({ ligado: true, liberado: true, semana: resumo('semana', 1), dia: null })).toBe('recebendo');
    const r = montar({
      lojas: [
        loja({ unidadeId: 'a', loja: 'A', ligado: false, liberado: false, liberadoEm: null, semana: null, dia: null }),
        loja({ unidadeId: 'b', loja: 'B', liberado: false, liberadoEm: null, semana: null, dia: null }),
        loja({ unidadeId: 'c', loja: 'C', liberadoEm: new Date('2026-11-30T13:40:00Z'), semana: null, dia: null }),
      ],
    });
    const [a, b, c] = r.dados.lojas as any[];
    expect([a.situacao, b.situacao, c.situacao]).toEqual(['sem_liame', 'sem_permissao', 'esperando_primeiro']);
    expect(new Set([a.explica, b.explica, c.explica]).size).toBe(3);
    expect(c.liberadoEm).toBe('segunda, 30/11, 10:40');
    expect(b).not.toHaveProperty('liberadoEm');
    expect(r.temResumo).toBe(false);
    expect(r.abrir).toEqual([]);
  });
});

describe('o presidente vê as lojas somadas (D-PC-42)', () => {
  it('soma as lojas do mesmo período; a de outro período fica fora da soma, com o motivo; parcial diz em quantas', () => {
    const outra: any = blocos();
    outra.desempenho.seguidores_ganhos = null;
    const s: any = somarLojas(
      [
        { loja: 'Centro', r: resumo('semana', 5) },
        { loja: 'Tijuca', r: resumo('semana', 5, outra) },
        { loja: 'Méier', r: resumo('semana', 5, blocos(), ['2026-11-16', '2026-11-22']) },
      ],
      true,
    );
    expect(s.lojas).toEqual(['Centro', 'Tijuca']);
    expect(s.foraDaSoma).toEqual([{ loja: 'Méier', motivo: 'o resumo dela é de 16/11 a 22/11' }]);
    expect(s.posts).toEqual({ planejados: 10, publicados: 8 });
    expect(s.alcance).toBe(4720);
    expect(s.seguidoresGanhos).toEqual({ soma: 21, medidoEm: '1 de 2 lojas' });
    expect(s.vendas).toEqual({ pedidos: 28, receita: 1344 });
    expect(s.campanhas).toMatchObject({ verbaGasta: 192, pedidos: 22 });
    // Sem o dinheiro, a soma também não leva C e D.
    const g: any = somarLojas([{ loja: 'Centro', r: resumo('semana', 5) }, { loja: 'Tijuca', r: resumo('semana', 5) }], false);
    expect(g).not.toHaveProperty('vendas');
    expect(g).not.toHaveProperty('campanhas');
  });

  it('na consulta do presidente com duas lojas recebendo vem o "somado"; com mais de duas sem nomear, o modo curto', () => {
    const duas = montar({ lojas: [loja({ unidadeId: 'a', loja: 'Centro' }), loja({ unidadeId: 'b', loja: 'Tijuca' })] });
    expect((duas.dados.somado as any).semana.lojas).toEqual(['Centro', 'Tijuca']);
    const tres = montar({ lojas: ['a', 'b', 'c'].map((id) => loja({ unidadeId: id, loja: id.toUpperCase() })) });
    expect(tres.dados.detalhe).toMatch(/chame de novo com "loja"/);
    expect((tres.dados.lojas as any[])[0].semana).toHaveProperty('numeros');
    expect((tres.dados.lojas as any[])[0].semana).not.toHaveProperty('plano');
  });
});

describe('os links do Liame (D-PC-47)', () => {
  it('só o endereço do Liame sai, em "abrir", nunca nos dados que vão à IA', () => {
    const r = montar();
    expect(r.abrir).toEqual([{ rotulo: 'Abrir o plano no Liame', url: 'https://app.agencialiame.com/agenda?semana=2026-11-30' }]);
    expect(JSON.stringify(r.dados)).not.toMatch(/https?:\/\//);
    const fora: any = blocos();
    fora.plano.link = 'https://golpe.teste/agenda';
    fora.material.link = 'https://golpe.teste/material';
    expect(linksDoResumo(fora, null)).toEqual([]);
  });
});

describe('o bloco no resumo da semana (D-PC-45): o resumo do dia nunca leva', () => {
  it('só o resumo da semana com o marketing ligado pede a consulta; o do dia e as ideias, nunca', () => {
    const d = { referencia: '2026-11-23', ate: '2026-11-29' };
    expect(perguntaDoRelatorio('resumo_semana', d, { marketing: true })).toContain(LINHA_DO_MARKETING_NO_RESUMO);
    expect(perguntaDoRelatorio('resumo_semana', d, { marketing: true })).toContain('marketing_da_loja');
    expect(perguntaDoRelatorio('resumo_semana', d)).not.toContain('marketing_da_loja');
    expect(perguntaDoRelatorio('resumo_dia', { referencia: '2026-11-30', ate: '2026-11-30' }, { marketing: true })).not.toContain('marketing_da_loja');
    expect(perguntaDoRelatorio('ideias_semana', d, { marketing: true })).not.toContain('marketing_da_loja');
  });
});

describe('nasce desligada: a consulta só entra na conversa com MISTER_MARKETING=1 (depois da avaliação de regressão)', () => {
  const antes = process.env.MISTER_MARKETING;
  afterEach(() => {
    if (antes === undefined) delete process.env.MISTER_MARKETING;
    else process.env.MISTER_MARKETING = antes;
  });
  it('sem a chave, fora da conversa; com ela, dentro', () => {
    delete process.env.MISTER_MARKETING;
    expect(marketingNoMister()).toBe(false);
    expect(ferramentasDaConversa().map((f) => f.name)).not.toContain('marketing_da_loja');
    process.env.MISTER_MARKETING = '1';
    expect(marketingNoMister()).toBe(true);
    expect(ferramentasDaConversa().map((f) => f.name)).toContain('marketing_da_loja');
  });
});

// PC11c (P49, "Mister na loja"): o cartão "Marketing (Liame)" do Resumo do Mister — a situação, as datas e os números do Liame;
// o gerente sem o ajuste recebe só a situação e, com ele, sem os pedidos (bloco C) — cortados no servidor.
describe('PC11c — o cartão do marketing no Resumo do Mister', () => {
  const cartao = (o: Partial<Parameters<typeof cartaoDoMarketing>[0]> = {}) =>
    cartaoDoMarketing({ agora: AGORA, escopo: PRESIDENTE, gerenteVe: false, ligadoNaInstalacao: true, lojas: [loja()], avisosAbertos: 2, ...o });

  it('recebendo: as datas de cada resumo, os posts que saíram, o alcance médio e os pedidos (presidente), com o período', () => {
    const c = cartao();
    expect(c).toMatchObject({ situacao: 'recebendo', comDinheiro: true, avisosAbertos: 2, periodo: '23/11 a 29/11', lojas: [{ loja: 'Loja Centro', situacao: 'recebendo' }] });
    // O resumo da semana é o mais novo (5 h): os números são os dele — 4 de 5 posts, a foto com 590 de alcance médio, 14 pedidos.
    expect(c.numeros).toEqual({ posts: { publicados: 4, planejados: 5 }, alcanceMedioReels: null, alcanceMedioFoto: 590, alcanceSomado: null, pedidos: 14 });
    expect(c.ultimoDaSemana).toMatchObject({ ha: 'há 5 horas' });
    expect(c.ultimoDoDia).toMatchObject({ ha: 'há 8 horas' });
    expect(c.abrir.length).toBeGreaterThan(0);
    for (const l of c.abrir) expect(l.url.startsWith('https://app.agencialiame.com/')).toBe(true);
  });

  it('o gerente sem "O gerente vê o marketing da loja dele" recebe só a situação; com o ajuste, sem os pedidos (bloco C)', () => {
    const sem = cartao({ escopo: GERENTE, gerenteVe: false });
    expect(sem).toMatchObject({ situacao: 'gerente_nao_liberado', numeros: null, lojas: [], ultimoDaSemana: null, avisosAbertos: null, abrir: [] });
    const com = cartao({ escopo: GERENTE, gerenteVe: true });
    expect(com.situacao).toBe('recebendo');
    expect(com.comDinheiro).toBe(false);
    expect(com.numeros).toMatchObject({ posts: { publicados: 4, planejados: 5 }, pedidos: null });
    // Nenhum número de C e D escapa no cartão do gerente.
    const json = JSON.stringify(com);
    for (const n of ['672', '528', '"pedidos":14']) expect(json).not.toContain(n);
  });

  it('velho: o resumo mais novo passou do prazo (semana > 8 dias e o dia > 36 h) — com o "desde quando"', () => {
    const velha = loja({ semana: resumo('semana', 24 * 9), dia: null });
    expect(situacaoNoCartao(velha, AGORA)).toBe('velho');
    const c = cartao({ lojas: [velha] });
    expect(c.situacao).toBe('velho');
    expect(c.semNadaDesde).toMatchObject({ ha: 'há 9 dias' });
    // A atualização do dia mais nova que 36 h segura a loja em "recebendo".
    expect(situacaoNoCartao(loja({ semana: resumo('semana', 24 * 9), dia: resumo('dia', 20) }), AGORA)).toBe('recebendo');
  });

  it('esperando o primeiro, sem a permissão e sem o Liame: diz qual, sem número nenhum', () => {
    const esperando = cartao({ lojas: [loja({ semana: null, dia: null })] });
    expect(esperando).toMatchObject({ situacao: 'esperando_primeiro', numeros: null });
    expect(esperando.liberadoEm).not.toBeNull();
    expect(cartao({ lojas: [loja({ liberado: false, semana: null, dia: null })] })).toMatchObject({ situacao: 'sem_permissao', numeros: null, liberadoEm: null });
    expect(cartao({ lojas: [loja({ ligado: false, liberado: false, semana: null, dia: null })] })).toMatchObject({ situacao: 'sem_liame', numeros: null });
    expect(cartao({ lojas: [] })).toMatchObject({ situacao: 'sem_liame' });
  });

  it('várias lojas: a melhor situação vale, o alcance vira a soma e só soma o mesmo período', () => {
    const c = cartao({ lojas: [loja(), loja({ unidadeId: 'u2', loja: 'Loja Norte' }), loja({ unidadeId: 'u3', loja: 'Loja Sul', liberado: false, semana: null, dia: null })] });
    expect(c.situacao).toBe('recebendo');
    expect(c.lojas.map((l) => l.situacao)).toEqual(['recebendo', 'recebendo', 'sem_permissao']);
    expect(c.numeros).toMatchObject({ posts: { publicados: 8, planejados: 10 }, alcanceSomado: 4720, alcanceMedioFoto: null, alcanceMedioReels: null, pedidos: 28 });
    // Períodos diferentes: sem número somado (não se soma semana com semana de outra data).
    const outra = loja({ unidadeId: 'u2', loja: 'Loja Norte', semana: resumo('semana', 3, blocos(), ['2026-11-16', '2026-11-22']), dia: null });
    expect(cartao({ lojas: [loja({ dia: null }), outra] }).numeros).toBeNull();
  });

  it('o marketing desligado nesta instalação vem dito (a tela avisa; os números seguem os do resumo guardado)', () => {
    expect(cartao({ ligadoNaInstalacao: false })).toMatchObject({ ligadoNaInstalacao: false, situacao: 'recebendo' });
  });
});
