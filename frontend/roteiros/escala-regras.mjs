// ROTEIRO — as regras da escala e o "Conferir" (fase E1 da escala montada pela conversa, mig 604; protótipo
// `mockups/regem-escala-pela-conversa.html`, abas "Regras da escala" e "Mudou alguma coisa", aprovado em 21/12/2026). Com a API
// simulada:
//  • Escalas › Regras da escala, em 16 larguras: as situações com a contagem, a frase, "O Regem entendeu", o cadeado da lei, a
//    busca e o tipo; a gaveta de criar em CADA um dos 12 tipos e a de mudar, abertas e medidas; excluir em diálogo; o Esc;
//  • o que sai: criar leva a loja que a tela mostrou (ERR-1018) e só os campos do tipo; mudar, pausar e excluir levam a versão;
//    o formulário incompleto não chega ao servidor;
//  • outra pessoa mudou a regra (409): a gaveta fica aberta com o motivo e "Abrir a de agora" traz a versão nova;
//  • a lista vazia, a falha com "Tentar de novo", "Todas as lojas", o gerente com a nota e a supervisão sem a tela;
//  • na Escala: "Conferir" com o período da tela, o resultado com a lei e as regras, o período mudado, a falha; remover uma
//    alocação confere na hora (EC-11) e "Ver o que é" abre o MESMO resultado, sem conferir de novo; a supervisão sem os botões.
import { responder, tokenFalso, umaLinha } from './comum.mjs';
import { chega, medir } from './contratacao-admissoes.mjs';
import { esmagadosPeloTexto } from './contratacao-trabalhador.mjs';

const ESCALAS = { escalas: { ver: true, criar: true, editar: true, excluir: true } };
const PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', nome: 'Paulo Exemplo', perm: ESCALAS });
const GERENTE = tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Carla Exemplo', perm: ESCALAS });
const SUPERVISAO = tokenFalso({ cat: 'supervisao', perfil: 'supervisao', nome: 'Sara Exemplo', perm: ESCALAS });
const FOTOS = [320, 375, 768, 1280];

const HOJE = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const somarDias = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const diaDaSemana = new Date(`${HOJE}T12:00:00Z`).getUTCDay();
const SEGUNDA = somarDias(HOJE, diaDaSemana === 0 ? -6 : 1 - diaDaSemana);
const DOMINGO = somarDias(SEGUNDA, 6);

const LOJA = { id: 'u1', nome: 'Centro' };
const NOME_COMPRIDO = 'Maria Aparecida dos Santos Albuquerque Figueiredo';
const OPCOES = {
  pessoas: [
    { id: 'c1', nome: 'Marta Exemplo' },
    { id: 'c2', nome: 'Rosa Exemplo' },
    { id: 'c3', nome: 'Lia Exemplo' },
    { id: 'c4', nome: NOME_COMPRIDO },
  ],
  funcoes: [
    { id: 'f1', nome: 'Atendente de salão' },
    { id: 'f2', nome: 'Chapeira' },
    { id: 'f3', nome: 'Auxiliar de cozinha' },
  ],
  turnos: [{ id: 't1', nome: 'Noite', horaInicio: '19:00', horaFim: '03:40' }],
};
const TIPOS = [
  ['horario', 'Horário'],
  ['tipo_escala', 'Tipo de escala'],
  ['folga_dias_proibidos', 'Folga: dias sem folga'],
  ['folga_domingo_emenda', 'Folga: domingo emenda com a segunda'],
  ['domingo_rodizio', 'Rodízio do domingo'],
  ['nunca_juntas', 'Nunca juntas'],
  ['minimo_do_dia', 'Mínimo do dia'],
  ['quem_cobre', 'Quem cobre quem'],
  ['pausas', 'Pausas'],
  ['dia_fechado', 'Dia fechado', 'obrigatoria'],
  ['fato', 'Fato', 'obrigatoria'],
  ['preferencia', 'Preferência', 'preferencia'],
].map(([tipo, nome, fixa]) => ({ tipo, nome, forca: fixa ?? 'obrigatoria', forcaFixa: !!fixa }));
const LEI = [
  '2 folgas por semana (desde 16/12/2026)',
  'Até 42 horas por semana',
  '11 horas entre um turno e outro, e a folga de 24 horas de verdade',
  'No máximo 6 dias seguidos de trabalho',
  'Domingo de folga a cada 2 semanas para as mulheres, a cada 3 para os demais',
  'Menor de 18 fora do horário das 22h às 5h',
  'Pausa de 1 a 2 horas em turno de mais de 6 horas',
  'Teto de horas do dia',
];
const regra = (id, tipo, params, resumo, frase, extra = {}) => ({
  id, tipo, nomeDoTipo: TIPOS.find((t) => t.tipo === tipo)?.nome ?? 'Regra', params, resumo, forca: 'obrigatoria', valeDe: null, valeAte: null, frase,
  origem: 'formulario', situacao: 'valendo', criadoPorNome: 'Paulo Exemplo', mudadoPorNome: null, criadoEm: '2026-12-21T13:00:00.000Z', mudadoEm: '2026-12-21T13:00:00.000Z', versao: '1000', ...extra,
});
const regrasIniciais = () => [
  regra('r1', 'nunca_juntas', { pessoas: ['c1', 'c2'], quando: 'folga' }, 'Marta Exemplo e Rosa Exemplo nunca de folga no mesmo dia', 'a Marta e a Rosa nunca podem folgar no mesmo dia'),
  regra('r2', 'minimo_do_dia', { funcaoIds: ['f1'], quantidade: 1, dias: [0, 1, 2, 3, 4, 5, 6], nome: 'Frente' }, 'Frente: pelo menos 1 por dia, todos os dias (Atendente de salão)', null, { valeDe: '2027-01-01', valeAte: '2027-02-28' }),
  regra('r3', 'quem_cobre', { cobre: 'f2', coberta: 'f3', aPartirDe: 2 }, 'Quando há 2 ou mais de Chapeira no dia, a segunda conta também como Auxiliar de cozinha', 'a chapeira serve também de auxiliar quando tem mais de uma na escala'),
  regra('r4', 'preferencia', { colaboradorId: 'c4', oQue: 'folgar_em', dias: [3] }, `${NOME_COMPRIDO} folga de preferência na quarta`, 'ela prefere folgar na quarta', { forca: 'preferencia' }),
  regra('r5', 'folga_dias_proibidos', { pessoas: 'todas', dias: [5, 6] }, 'Sem folga na sexta e no sábado, para todas as pessoas', null, { situacao: 'pausada' }),
];

/** A conversa com IA (fase E4): desligada, a gaveta "Nova regra" é só o formulário; ligada, começa por "Escreva como você fala". */
const estadoDaConversa = (S) => ({ loja: LOJA, porDia: 60, ...S.conversa });

const conferencia = (de, ate, S) => ({
  loja: LOJA, de, ate,
  pessoas: Object.fromEntries(OPCOES.pessoas.map((p) => [p.id, p.nome])),
  lei: S.tudoCerto ? [] : [{ colaboradorId: 'c4', nome: NOME_COMPRIDO, violacoes: [{ regra: 'domingo', nivel: 'aviso', msg: 'Trabalha 3 domingos seguidos: 06/12, 13/12 e 20/12. A lei pede um domingo de folga a cada 2 semanas.' }, { regra: 'folgas', nivel: 'bloqueio', msg: `Só 1 folga na semana de ${de.slice(8, 10)}/${de.slice(5, 7)}. A lei pede 2.` }] }],
  regras: S.tudoCerto
    ? [{ regraId: 'r1', tipo: 'nunca_juntas', forca: 'obrigatoria', semConferencia: false, cumprida: true, total: 0, ocorrencias: [], nomeDoTipo: 'Nunca juntas', resumo: 'Marta Exemplo e Rosa Exemplo nunca de folga no mesmo dia', frase: null }]
    : [
        { regraId: 'r1', tipo: 'nunca_juntas', forca: 'obrigatoria', semConferencia: false, cumprida: true, total: 0, ocorrencias: [], nomeDoTipo: 'Nunca juntas', resumo: 'Marta Exemplo e Rosa Exemplo nunca de folga no mesmo dia', frase: null },
        { regraId: 'r2', tipo: 'minimo_do_dia', forca: 'obrigatoria', semConferencia: false, cumprida: false, total: 8, ocorrencias: Array.from({ length: 8 }, (_, i) => ({ data: somarDias(de, i % 7), pessoas: [], msg: `Dia ${i + 1}: ninguém na Frente, e a regra pede 1.` })), nomeDoTipo: 'Mínimo do dia', resumo: 'Frente: pelo menos 1 por dia, todos os dias (Atendente de salão)', frase: null },
        { regraId: 'r4', tipo: 'preferencia', forca: 'preferencia', semConferencia: false, cumprida: false, total: 1, ocorrencias: [{ data: somarDias(de, 2), pessoas: ['c4'], msg: `${NOME_COMPRIDO} trabalha na quarta.` }], nomeDoTipo: 'Preferência', resumo: `${NOME_COMPRIDO} folga de preferência na quarta`, frase: null },
      ],
  semSexo: S.tudoCerto ? [] : [OPCOES.pessoas[2]],
  fechados: S.tudoCerto ? [] : [somarDias(de, 3)],
  foraDaConferencia: 0,
  resumo: S.tudoCerto
    ? { pessoas: 4, bloqueios: 0, avisosDaLei: 0, regrasNaoCumpridas: 0, preferenciasNaoCumpridas: 0, tudoCerto: true }
    : { pessoas: 4, bloqueios: 1, avisosDaLei: 1, regrasNaoCumpridas: 1, preferenciasNaoCumpridas: 1, tudoCerto: false },
});

// ── a Escala (`app/escala/page.tsx`: Aloc, Etiqueta, Colab) ─────────────────────────────────────────────────────────
const ETIQUETAS = [{ id: 'e1', sigla: 'AT', contador: 1, cor: null, setorId: 's1', setorNome: 'Salão', setorCor: '#E2A340', categoria: 'execucao', funcaoId: 'f1' }];
const semanaDaEscala = (inicio) =>
  Array.from({ length: 7 }, (_, n) => ({
    id: `a-${n}`, data: somarDias(inicio, n), tipo: 'turno', etiquetaId: 'e1', etiquetaSigla: 'AT', etiquetaContador: 1, categoria: 'execucao', setorNome: 'Salão', setorCor: '#E2A340', turnoNome: 'Noite', turnoInicio: '19:00', turnoFim: '03:40', colaboradorId: 'c1', colaboradorNome: 'Marta Exemplo', oferecido: null,
  }));

export default async function roteiroEscalaRegras({ nav, base, ok, foto, larguras }) {
  async function abrir(w, caminho, { token = PRESIDENTE, S: inicial = {} } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), token);
    const page = await ctx.newPage();
    const erros = [];
    const S = { conversa: { ligada: false, temIa: true, podeLigar: true, restam: 60 }, ligadas: [], mensagens: [], leituras: [], conjuntos: [], regras: regrasIniciais(), posts: [], patches: [], deletes: [], conferidas: [], removidas: [], recusas: 0, falhaLista: false, todasAsLojas: false, mudouNoMeio: false, falhaConferir: false, tudoCerto: false, ...inicial };
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    page.on('dialog', (d) => void d.accept());
    page.on('response', (r) => {
      if ([401, 429].includes(r.status())) S.recusas++;
    });
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const u = new URL(req.url());
      const p = u.pathname.replace(/^.*\/api\/v1/, '');
      const metodo = req.method();
      const corpo = () => JSON.parse(req.postData() || '{}');
      if (p === '/modulos/meus') return responder(route, {});
      if (p === '/escala/regras-da-loja' && metodo === 'GET') {
        if (S.falhaLista) return responder(route, { message: 'Falha de exemplo' }, 500);
        if (S.todasAsLojas) return responder(route, { message: 'Escolha a loja no topo da tela: as regras são de uma loja só.', code: 'ESCOLHA_A_LOJA' }, 400);
        return responder(route, { loja: LOJA, regras: S.regras, lei: LEI, tipos: TIPOS, limite: 200, opcoes: OPCOES });
      }
      if (p === '/escala/regras-da-loja' && metodo === 'POST') {
        const c = corpo();
        S.posts.push(c);
        const nova = regra(`n${S.posts.length}`, c.tipo, c.params, 'Resumo escrito pelo servidor', c.frase ?? null, { forca: c.forca ?? TIPOS.find((t) => t.tipo === c.tipo)?.forca });
        S.regras = [...S.regras, nova];
        return responder(route, nova, 201);
      }
      if (p === '/escala/conversa' && metodo === 'GET') return responder(route, estadoDaConversa(S));
      if (p === '/escala/conversa' && metodo === 'PATCH') {
        S.ligadas.push(corpo());
        S.conversa = { ...S.conversa, ligada: corpo().ligada };
        return responder(route, estadoDaConversa(S));
      }
      if (p === '/escala/entender' && metodo === 'POST') {
        S.mensagens.push(corpo());
        const l = S.leituras.shift() ?? {};
        if (l.erro) return responder(route, l.erro.corpo, l.erro.status);
        S.conversa = { ...S.conversa, restam: S.conversa.restam - 1 };
        return responder(route, { resposta: 'Entendi assim. Confira antes de valer.', pergunta: null, periodo: null, semEstas: [], propostas: [], deixamDeValer: [], cartoesQueSaem: [], naoVirouRegra: [], restam: S.conversa.restam, ...l });
      }
      if (p === '/escala/regras-da-loja/conjunto' && metodo === 'POST') {
        const c = corpo();
        S.conjuntos.push(c);
        S.regras = [...S.regras, ...c.regras.map((x, n) => regra(`g${S.conjuntos.length}${n}`, x.tipo, x.params, 'Resumo escrito pelo servidor', x.frase ?? null, { forca: x.forca, origem: x.origem }))];
        return responder(route, { loja: LOJA, criadas: c.regras.length, jaValiam: 0, pausadas: c.pausar.length }, 201);
      }
      const m = p.match(/^\/escala\/regras-da-loja\/([^/]+)$/);
      if (m && metodo === 'PATCH') {
        const c = corpo();
        S.patches.push({ id: m[1], ...c });
        const atual = S.regras.find((r) => r.id === m[1]);
        if (S.mudouNoMeio) {
          S.mudouNoMeio = false;
          S.regras = S.regras.map((r) => (r.id === m[1] ? { ...r, frase: 'a frase que a Carla escreveu agora', versao: '2000', mudadoPorNome: 'Carla Exemplo', mudadoEm: '2026-12-21T15:00:00.000Z' } : r));
          return responder(route, { message: 'Carla Exemplo mudou esta regra agora há pouco. Veja como ela está antes de mudar.', code: 'REGRA_MUDOU' }, 409);
        }
        const { versao: _v, ...campos } = c;
        const nova = { ...atual, ...campos, versao: String(Number(atual.versao) + 1) };
        S.regras = S.regras.map((r) => (r.id === m[1] ? nova : r));
        return responder(route, nova);
      }
      if (m && metodo === 'DELETE') {
        S.deletes.push({ id: m[1], versao: u.searchParams.get('versao') });
        S.regras = S.regras.filter((r) => r.id !== m[1]);
        return responder(route, { ok: true, id: m[1] });
      }
      if (p === '/escala/conferir') {
        S.conferidas.push(u.search);
        if (S.falhaConferir) return responder(route, { message: 'Falha de exemplo' }, 500);
        return responder(route, conferencia(u.searchParams.get('de'), u.searchParams.get('ate'), S));
      }
      if (p === '/escala/semana') return responder(route, semanaDaEscala(u.searchParams.get('inicio') ?? SEGUNDA));
      if (p === '/etiquetas') return responder(route, ETIQUETAS);
      if (p === '/colaboradores') return responder(route, OPCOES.pessoas);
      if (/^\/escala\/a-\d$/.test(p) && metodo === 'DELETE') {
        S.removidas.push(p);
        return responder(route, { ok: true });
      }
      return responder(route, metodo === 'GET' ? [] : {});
    });
    await page.goto(base + caminho);
    await page.waitForSelector('main', { timeout: 20000 });
    return { ctx, page, erros, S };
  }
  const gaveta = (page, nome) => page.getByRole('dialog', { name: nome, exact: true });
  const naLista = (page) => page.locator('section[aria-labelledby="regras-da-escala"]');
  /** A grade da semana é de antes desta frente e pode rolar dentro do próprio cartão: fica fora da medida. */
  const GRADE = 'main table, main .overflow-x-auto';

  async function medirTela(page, w, rotulo, raiz, nomeDaFoto, ignorar = null) {
    const m = await medir(page, ignorar);
    ok(m.length === 0, `${w}: ${rotulo} — nenhuma barra lateral, nada fora da janela, nenhum texto vazando ${m.slice(0, 3).join(' | ')}`);
    const e = await esmagadosPeloTexto(page, raiz);
    ok(e.length === 0, `${w}: ${rotulo} — nenhum texto esmagado ${e.slice(0, 3).join(' | ')}`);
    if (nomeDaFoto && FOTOS.includes(w)) await page.screenshot({ path: foto(`escala-regras-${nomeDaFoto}-${w}.png`) });
  }
  const semErros = (erros, S, rotulo) => ok(erros.length === 0 && S.recusas === 0, `${rotulo}: sem erro de script nem recusa (${erros.join(' | ')}; ${S.recusas})`);

  // ══ 1. A lista, as gavetas e o diálogo, em cada largura ═════════════════════════════════════════════════════════════
  for (const w of larguras) {
    const { ctx, page, erros, S } = await abrir(w, '/escala/regras');
    let r = await chega(naLista(page), ['Regras da escala', 'Centro', '"a Marta e a Rosa nunca podem folgar no mesmo dia"', 'O Regem entendeu: Nunca juntas · Marta Exemplo e Rosa Exemplo nunca de folga no mesmo dia', 'vale de 01/01/2027 a 28/02/2027', 'pelo formulário, Paulo Exemplo, em 21/12/2026'], 10000);
    ok(r.ok, `${w}: a lista com a frase, o que o Regem entendeu, o prazo e a origem (falta: ${r.faltam.join(' | ')})`);
    ok((await naLista(page).locator('li').count()) === 3, `${w}: "Valendo" abre com as 3 obrigatórias`);
    await medirTela(page, w, 'a lista', 'main', 'lista');

    await page.getByRole('button', { name: /^Da lei/ }).click();
    r = await chega(naLista(page), LEI);
    ok(r.ok && (await naLista(page).locator('li').count()) === 8, `${w}: as 8 da lei (falta: ${r.faltam.join(' | ')})`);
    ok((await naLista(page).getByRole('button', { name: /^(Mudar|Pausar|Excluir)/ }).count()) === 0, `${w}: a da lei não tem Mudar, Pausar nem Excluir`);
    await medirTela(page, w, 'as da lei', 'main', 'lei');
    await page.getByRole('button', { name: /^Preferências/ }).click();
    r = await chega(naLista(page), [NOME_COMPRIDO, 'preferência']);
    ok(r.ok, `${w}: a preferência com o nome comprido (falta: ${r.faltam.join(' | ')})`);
    await medirTela(page, w, 'as preferências', 'main', null);
    await page.getByRole('button', { name: /^Valendo/ }).click();

    // mudar, com a gaveta aberta
    await naLista(page).getByRole('button', { name: /^Mudar a regra Quem cobre/ }).click();
    const g = gaveta(page, 'Regra da escala');
    r = await chega(g, ['Quem cobre quem', 'Conta também como', 'Vale como', 'Vale a partir de', 'O que foi dito']);
    ok(r.ok, `${w}: a gaveta de mudar (falta: ${r.faltam.join(' | ')})`);
    await medirTela(page, w, 'mudar a regra', '[role="dialog"]', 'mudar');
    await page.keyboard.press('Escape');
    await g.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);
    ok(!(await g.isVisible()), `${w}: o Esc fecha a gaveta`);

    // criar: cada um dos 12 tipos aberto e medido
    await page.getByRole('button', { name: '＋ Nova regra' }).first().click();
    const n = gaveta(page, 'Nova regra');
    await n.waitFor({ timeout: 6000 });
    for (const t of TIPOS) {
      await n.getByLabel('Tipo da regra').selectOption(t.tipo);
      const comForca = await n.getByText('Vale como', { exact: true }).count();
      ok(comForca === (t.forcaFixa ? 0 : 1), `${w}: ${t.nome} — "Vale como" só no tipo que escolhe`);
      await medirTela(page, w, `criar "${t.nome}"`, '[role="dialog"]', ['minimo_do_dia', 'fato'].includes(t.tipo) ? `criar-${t.tipo}` : null);
    }
    await page.keyboard.press('Escape');

    // excluir, com o diálogo aberto
    await naLista(page).getByRole('button', { name: /^Excluir a regra Nunca juntas/ }).click();
    const d = page.getByRole('alertdialog', { name: 'Excluir esta regra?' });
    r = await chega(d, ['a Marta e a Rosa nunca podem folgar no mesmo dia', 'A escala publicada não muda.', 'Fica no histórico.']);
    ok(r.ok, `${w}: o diálogo de excluir diz a consequência (falta: ${r.faltam.join(' | ')})`);
    await medirTela(page, w, 'excluir', '[role="alertdialog"]', 'excluir');
    await page.keyboard.press('Escape');
    ok(S.posts.length + S.patches.length + S.deletes.length === 0, `${w}: olhar não grava nada`);
    semErros(erros, S, `${w}: a tela das regras`);
    await ctx.close();
  }

  // ══ 2. O que sai: criar, mudar, pausar, excluir ═════════════════════════════════════════════════════════════════════
  {
    const { ctx, page, erros, S } = await abrir(1280, '/escala/regras');
    await chega(naLista(page), ['Regras da escala', 'Centro']);
    await page.getByRole('button', { name: '＋ Nova regra' }).first().click();
    const n = gaveta(page, 'Nova regra');
    await n.waitFor();
    await n.getByRole('button', { name: 'Guardar a regra' }).click();
    ok((await chega(n.getByRole('alert'), ['Escolha pelo menos 2 pessoas.'])).ok && S.posts.length === 0, 'criar incompleta: a tela diz o que falta e nada sai');
    await n.getByLabel('Tipo da regra').selectOption('minimo_do_dia');
    await n.getByLabel('Nome (opcional)').fill('Cozinha');
    await n.getByLabel('Chapeira').check();
    await n.getByLabel('Pelo menos quantas pessoas').selectOption('2');
    await n.getByLabel('segunda', { exact: true }).uncheck();
    await n.getByLabel('O que foi dito (opcional)').fill('na cozinha sempre 2, menos na segunda');
    await n.getByRole('button', { name: 'Guardar a regra' }).click();
    await n.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => null);
    const p = S.posts[0] ?? {};
    ok(p.lojaId === 'u1' && p.tipo === 'minimo_do_dia' && p.forca === 'obrigatoria' && p.frase === 'na cozinha sempre 2, menos na segunda', `criar leva a loja da tela, o tipo, a força e a frase (${JSON.stringify(p)})`);
    ok(JSON.stringify(p.params) === JSON.stringify({ funcaoIds: ['f2'], quantidade: 2, dias: [0, 2, 3, 4, 5, 6], nome: 'Cozinha' }), `só os campos do tipo (${JSON.stringify(p.params)})`);
    ok((await chega(naLista(page), ['na cozinha sempre 2, menos na segunda'])).ok, 'a regra nova aparece na lista relida');

    // o dia fechado não leva "vale de/até" nem a força (tem as próprias datas)
    await page.getByRole('button', { name: '＋ Nova regra' }).first().click();
    await n.getByLabel('Tipo da regra').selectOption('dia_fechado');
    await n.getByLabel('De', { exact: true }).fill('2026-12-31');
    await n.getByRole('button', { name: 'Guardar a regra' }).click();
    await n.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => null);
    const f = S.posts[1] ?? {};
    ok(JSON.stringify(f.params) === JSON.stringify({ de: '2026-12-31', ate: null }) && !('valeDe' in f) && !('valeAte' in f) && !('forca' in f), `o dia fechado só com as datas dele (${JSON.stringify(f)})`);

    // o fato anotado: a escala não muda sozinha, e a tela oferece ver o que muda (fase E3)
    ok((await naLista(page).getByText('Anotado. A escala não mudou.').count()) === 0, 'a regra comum não oferece refazer a escala');
    await page.getByRole('button', { name: '＋ Nova regra' }).first().click();
    await n.getByLabel('Tipo da regra').selectOption('fato');
    await n.getByLabel('Pessoa', { exact: true }).selectOption('c2');
    await n.getByLabel('De', { exact: true }).fill('2026-12-20');
    await n.getByRole('button', { name: 'Guardar a regra' }).click();
    await n.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => null);
    ok((await chega(naLista(page), ['Anotado. A escala não mudou.', 'Resumo escrito pelo servidor.'])).ok && (await page.getByRole('link', { name: 'Ver o que muda' }).getAttribute('href')) === '/escala/montar?refazer=1', 'o fato: "Ver o que muda" leva à montagem, de amanhã até o fim da escala');
    await page.screenshot({ path: foto('escala-regras-anotado-1280.png') });
    await naLista(page).getByRole('button', { name: 'Deixar como está' }).click();
    ok((await naLista(page).getByText('Anotado. A escala não mudou.').count()) === 0, '"Deixar como está" tira a faixa');

    // pausar e voltar a valer levam a versão que a tela mostra
    await naLista(page).getByRole('button', { name: /^Pausar: Marta Exemplo e Rosa/ }).click();
    ok((await chega(page.locator('body'), ['Regra pausada: a montagem e a conferência deixam de usar.'])).ok, 'pausar avisa o que muda');
    ok(S.patches[0]?.id === 'r1' && S.patches[0]?.versao === '1000' && S.patches[0]?.situacao === 'pausada' && !('params' in S.patches[0]), `pausar manda só a situação e a versão (${JSON.stringify(S.patches[0])})`);
    await page.getByRole('button', { name: /^Pausadas/ }).click();
    await naLista(page).getByRole('button', { name: /^Voltar a valer: Marta Exemplo/ }).click();
    await chega(page.locator('body'), ['A regra voltou a valer.']);
    ok(S.patches[1]?.versao === '1001' && S.patches[1]?.situacao === 'valendo', `voltar a valer com a versão nova (${JSON.stringify(S.patches[1])})`);

    // outra pessoa mudou no meio: a gaveta fica aberta, e "Abrir a de agora" traz a versão nova
    await page.getByRole('button', { name: /^Valendo/ }).click();
    S.mudouNoMeio = true;
    await naLista(page).getByRole('button', { name: /^Mudar a regra Quem cobre/ }).click();
    const g = gaveta(page, 'Regra da escala');
    await g.waitFor();
    await g.getByRole('button', { name: 'Salvar', exact: true }).click();
    ok((await chega(g.getByRole('alert'), ['Carla Exemplo mudou esta regra agora há pouco.'])).ok && (await g.isVisible()), 'outra pessoa mudou: o motivo na gaveta aberta');
    await g.getByRole('button', { name: 'Abrir a de agora' }).click();
    await page.waitForFunction(() => [...document.querySelectorAll('[role="dialog"] textarea')].some((t) => t.value === 'a frase que a Carla escreveu agora'), null, { timeout: 5000 }).catch(() => null);
    ok((await g.getByLabel('O que foi dito (opcional)').inputValue()) === 'a frase que a Carla escreveu agora', '"Abrir a de agora" traz o que está gravado');
    await g.getByRole('button', { name: 'Salvar', exact: true }).click();
    await g.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => null);
    ok(S.patches.at(-1)?.versao === '2000' && JSON.stringify(S.patches.at(-1)?.params) === JSON.stringify({ cobre: 'f2', coberta: 'f3', aPartirDe: 2 }), `salvar vai com a versão nova (${JSON.stringify(S.patches.at(-1))})`);

    // excluir leva a versão
    await naLista(page).getByRole('button', { name: /^Excluir a regra Mínimo do dia: Frente/ }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Excluir', exact: true }).click();
    await page.getByRole('alertdialog').waitFor({ state: 'hidden', timeout: 5000 }).catch(() => null);
    ok(S.deletes.length === 1 && S.deletes[0].id === 'r2' && S.deletes[0].versao === '1000', `excluir com a versão (${JSON.stringify(S.deletes)})`);

    // a busca acha pelo nome da pessoa, sem o acento, e o vazio limpa os filtros
    await page.locator('#regras-escala-busca').fill('marta');
    await page.waitForFunction(() => document.querySelectorAll('section[aria-labelledby="regras-da-escala"] li').length === 1, null, { timeout: 4000 }).catch(() => null);
    ok((await naLista(page).locator('li').count()) === 1, 'a busca pelo nome da pessoa acha a regra dela');
    await page.locator('#regras-escala-busca').fill('nada com este nome');
    await naLista(page).getByRole('button', { name: 'Limpar filtros' }).click();
    ok((await page.locator('#regras-escala-busca').inputValue()) === '', '"Limpar filtros" limpa a busca');
    semErros(erros, S, 'as gravações');
    await ctx.close();
  }

  // ══ 3. Vazia, falha, "Todas as lojas", gerente e supervisão ═════════════════════════════════════════════════════════
  {
    const { ctx, page, erros, S } = await abrir(375, '/escala/regras', { S: { regras: [] } });
    ok((await chega(naLista(page), ['Nenhuma regra desta loja ainda.', 'As 8 regras da lei já valem.'])).ok, 'a loja sem regras diz o que já vale');
    await medirTela(page, 375, 'a lista vazia', 'main', 'vazia');
    semErros(erros, S, 'a lista vazia');
    await ctx.close();
  }
  {
    const { ctx, page, erros, S } = await abrir(375, '/escala/regras', { S: { falhaLista: true } });
    const alerta = page.locator('main').getByRole('alert');
    ok((await chega(alerta, ['Não deu para ler as regras agora.'])).ok && (await page.getByText('Nenhuma regra desta loja ainda.').count()) === 0, 'a falha diz que não leu, nunca "nenhuma regra"');
    S.falhaLista = false;
    await alerta.getByRole('button', { name: 'Tentar de novo' }).click();
    ok((await chega(naLista(page), ['a Marta e a Rosa nunca podem folgar no mesmo dia'])).ok, '"Tentar de novo" lê a lista');
    ok(erros.length === 0, `a falha: sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    const { ctx, page, erros } = await abrir(1280, '/escala/regras', { S: { todasAsLojas: true } });
    ok((await chega(page.locator('main').getByRole('alert'), ['Escolha a loja no topo da tela'])).ok, '"Todas as lojas": a tela pede a loja');
    ok(erros.length === 0, `"Todas as lojas": sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    const { ctx, page } = await abrir(1280, '/escala/regras', { token: GERENTE });
    ok((await chega(page.locator('main'), ['Você vê as regras da sua loja.', 'o presidente vê quem mudou'])).ok, 'o gerente com a nota da loja dele');
    await ctx.close();
    const s = await abrir(1280, '/escala/regras', { token: SUPERVISAO });
    ok((await chega(s.page.locator('main'), ['As regras da escala são do presidente e do gerente da loja.'])).ok && (await s.page.getByRole('button', { name: '＋ Nova regra' }).count()) === 0, 'a supervisão não vê a lista nem os botões');
    await s.ctx.close();
  }

  // ══ 3b. "Nova regra" pela conversa (fase E4) ════════════════════════════════════════════════════════════════════════
  for (const w of larguras) {
    const fato = { tipo: 'fato', nomeDoTipo: 'Fato', params: { colaboradorId: 'c4', de: '2026-12-20', ate: null, oQue: 'folgou' }, resumo: `${NOME_COMPRIDO} folgou em 20/12/2026`, forca: 'obrigatoria', forcaFixa: true, valeDe: null, valeAte: null, frase: 'folgou no dia 20', origem: 'conversa', jaVale: false };
    const { ctx, page, erros, S } = await abrir(w, '/escala/regras', { S: { conversa: { ligada: true, temIa: true, podeLigar: true, restam: 60 }, leituras: [{ propostas: [fato] }] } });
    await page.getByRole('button', { name: '＋ Nova regra' }).first().click();
    const n = gaveta(page, 'Nova regra');
    let r = await chega(n, ['Escreva como você fala', 'Ver o que o Regem entendeu', 'Ou escolha o tipo', 'Tipo da regra', 'Guardar a regra'], 8000);
    ok(r.ok, `${w}: com a conversa ligada, "Nova regra" começa por escrever, e o formulário continua (falta: ${r.faltam.join(' | ')})`);
    await medirTela(page, w, 'a nova regra com a conversa', '[role="dialog"]', 'conversa');
    await n.getByLabel('Escreva como você fala').fill('ela folgou no dia 20');
    await n.getByRole('button', { name: 'Ver o que o Regem entendeu' }).click();
    r = await chega(n, ['Entendi assim.', `${NOME_COMPRIDO} folgou em 20/12/2026`, 'Está certo, guardar a regra', 'Preencher pelo formulário']);
    ok(r.ok && (await n.getByRole('button', { name: 'Guardar a regra', exact: true }).count()) === 0 && !(await n.getByLabel('Tipo da regra').isVisible()), `${w}: o cartão no lugar do formulário, com um botão de guardar só (falta: ${r.faltam.join(' | ')})`);
    await medirTela(page, w, 'o que o Regem entendeu', '[role="dialog"]', 'entendeu');
    if (w === 1280) {
      await n.getByRole('button', { name: 'Preencher pelo formulário' }).click();
      ok(await n.getByLabel('Tipo da regra').isVisible(), '"Preencher pelo formulário" traz os tipos de volta');
      S.leituras = [{ propostas: [fato] }];
      await n.getByLabel('Escreva como você fala').fill('ela folgou no dia 20');
      await n.getByRole('button', { name: 'Ver o que o Regem entendeu' }).click();
    }
    await n.getByRole('button', { name: 'Está certo, guardar a regra' }).click();
    await n.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => null);
    ok(JSON.stringify(S.conjuntos) === JSON.stringify([{ lojaId: 'u1', regras: [{ tipo: 'fato', params: fato.params, forca: 'obrigatoria', valeDe: null, valeAte: null, frase: 'folgou no dia 20', origem: 'conversa' }], pausar: [] }]), `${w}: guarda a regra do cartão (${JSON.stringify(S.conjuntos)})`);
    r = await chega(naLista(page), ['Anotado. A escala não mudou.', `${NOME_COMPRIDO} folgou em 20/12/2026.`, 'folgou no dia 20']);
    ok(r.ok, `${w}: a lista relida e o "Ver o que muda" (falta: ${r.faltam.join(' | ')})`);
    semErros(erros, S, `${w}: nova regra pela conversa`);
    await ctx.close();
  }

  // ══ 4. Na Escala: "Conferir" e a mudança conferida na hora ══════════════════════════════════════════════════════════
  for (const w of larguras) {
    const { ctx, page, erros, S } = await abrir(w, '/escala');
    await page.getByRole('button', { name: 'Conferir', exact: true }).waitFor({ timeout: 15000 });
    ok(await page.getByRole('button', { name: 'Regras da escala' }).isVisible(), `${w}: "Conferir" e "Regras da escala" na Escala`);
    await page.waitForTimeout(300);
    await medirTela(page, w, 'a Escala com os dois botões', 'main header, main > div:first-child', null, GRADE);
    await page.getByRole('button', { name: 'Conferir', exact: true }).click();
    const g = gaveta(page, 'Conferir a escala');
    const r = await chega(g, ['Achei 1 impedimento da lei, 1 regra da loja não cumprida, 1 aviso da lei e 1 preferência que não deu.', '4 pessoas conferidas', 'Só 1 folga na semana', '1 de 3 cumpridas.', 'ninguém na Frente', 'Ver os outros 2', 'Sem o sexo no cadastro: Lia Exemplo', 'Loja fechada em']);
    ok(r.ok, `${w}: o resultado com a lei, as regras e o cadastro (falta: ${r.faltam.join(' | ')}) ${r.ok ? '' : umaLinha(r.t, 400)}`);
    ok(S.conferidas[0] === `?de=${SEGUNDA}&ate=${DOMINGO}`, `${w}: o período é o da semana na tela (${S.conferidas[0]})`);
    ok((await g.getByRole('link', { name: 'Resolver pelo Regem' }).count()) === (DOMINGO > HOJE ? 1 : 0) && (DOMINGO <= HOJE || (await g.getByRole('link', { name: 'Resolver pelo Regem' }).getAttribute('href')) === `/escala/montar?de=${SEGUNDA}&ate=${DOMINGO}`), `${w}: "Resolver pelo Regem" leva o período conferido`);
    await medirTela(page, w, 'a conferência aberta', '[role="dialog"]', 'conferir', GRADE);
    await g.getByRole('button', { name: 'Ver os outros 2' }).click();
    ok((await chega(g, ['Dia 8: ninguém na Frente', 'Mostrar menos'])).ok, `${w}: "Ver os outros 2" mostra o resto`);
    await page.keyboard.press('Escape');
    semErros(erros, S, `${w}: conferir na Escala`);
    await ctx.close();
  }
  {
    const { ctx, page, erros, S } = await abrir(1280, '/escala');
    // o período mudado só vale depois do toque; o período comprido demais não chega ao servidor
    await page.getByRole('button', { name: 'Conferir', exact: true }).click();
    const g = gaveta(page, 'Conferir a escala');
    await chega(g, ['Achei 1 impedimento']);
    await g.getByLabel('Até').fill(somarDias(SEGUNDA, 13));
    ok((await chega(g, ['Você mudou o período.'])).ok && S.conferidas.length === 1, 'mudar a data não confere sozinho e avisa que o resultado é do período anterior');
    S.tudoCerto = true;
    await g.getByRole('button', { name: 'Conferir', exact: true }).click();
    ok((await chega(g, ['Tudo certo: a lei e as regras da loja foram cumpridas.', 'Nenhum aviso: horas, folgas'])).ok && (await g.getByRole('link', { name: 'Resolver pelo Regem' }).count()) === 0 && S.conferidas[1] === `?de=${SEGUNDA}&ate=${somarDias(SEGUNDA, 13)}`, `o período novo, tudo certo (${S.conferidas[1]})`);
    await g.getByLabel('Até').fill(somarDias(SEGUNDA, 150));
    ok((await chega(g, ['Confira até 100 dias de cada vez.'])).ok && (await g.getByRole('button', { name: 'Conferir', exact: true }).isDisabled()), 'mais de 100 dias: a tela diz o limite e não manda');
    await g.getByLabel('Até').fill(DOMINGO);
    S.falhaConferir = true;
    await g.getByRole('button', { name: 'Conferir', exact: true }).click();
    ok((await chega(g.getByRole('alert').last(), ['Falha de exemplo'])).ok && !/Tudo certo/.test(await g.innerText()), 'a falha não deixa o "Tudo certo" de antes na tela');
    S.falhaConferir = false;
    S.tudoCerto = false;
    await g.getByRole('button', { name: 'Tentar de novo' }).click();
    ok((await chega(g, ['Achei 1 impedimento'])).ok, '"Tentar de novo" confere');
    await page.keyboard.press('Escape');

    // EC-11: remover uma alocação confere na hora; "Ver o que é" abre o mesmo resultado
    const antes = S.conferidas.length;
    // a célula preenchida abre o resumo do dia, que tem o "Remover …"
    await page.locator('main table').getByText('Marta Exemplo').first().click();
    await page.getByRole('button', { name: 'Remover Marta Exemplo' }).first().click();
    await page.getByRole('button', { name: 'Fechar', exact: true }).click();
    const faixa = page.locator('main').getByRole('alert').filter({ hasText: 'Conferi a escala' });
    const r = await chega(faixa, ['Conferi a escala: há 1 impedimento da lei, 1 regra da loja não cumprida', 'para todas as pessoas da loja']);
    ok(r.ok && S.removidas.length === 1 && S.conferidas.length === antes + 1, `remover confere na hora, uma vez (${S.removidas.length}, ${S.conferidas.length - antes}; falta: ${r.faltam.join(' | ')})`);
    if (DOMINGO > HOJE) ok((await page.locator('main').getByRole('link', { name: 'Resolver pelo Regem' }).getAttribute('href')) === `/escala/montar?de=${SEGUNDA}&ate=${DOMINGO}`, 'e "Resolver pelo Regem" ao lado, com o período');
    await page.screenshot({ path: foto('escala-regras-mudanca-1280.png') });
    await page.getByRole('button', { name: 'Ver o que é' }).click();
    ok((await chega(g, ['Achei 1 impedimento', 'ninguém na Frente'])).ok && S.conferidas.length === antes + 1, '"Ver o que é" abre o mesmo resultado, sem conferir de novo');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Fechar o aviso' }).click();
    ok((await faixa.count()) === 0, '"Fechar o aviso" tira a faixa');
    await page.getByRole('button', { name: 'Regras da escala' }).click();
    await page.waitForURL('**/escala/regras', { timeout: 8000 }).catch(() => null);
    ok(/\/escala\/regras$/.test(page.url()), '"Regras da escala" leva à lista');
    ok(erros.length === 0, `conferir e mudar: sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    const { ctx, page, erros } = await abrir(1280, '/escala', { token: SUPERVISAO });
    await page.getByRole('button', { name: 'Gerar escala' }).waitFor({ timeout: 15000 });
    ok((await page.getByRole('button', { name: 'Conferir', exact: true }).count()) === 0 && (await page.getByRole('button', { name: 'Regras da escala' }).count()) === 0, 'a supervisão não vê "Conferir" nem "Regras da escala"');
    ok(erros.length === 0, `a supervisão: sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }
}
