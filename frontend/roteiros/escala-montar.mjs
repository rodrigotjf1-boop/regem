// ROTEIRO — Escalas › Montar escala (fase E2 da escala montada pela conversa, mig 606; protótipo
// `mockups/regem-escala-pela-conversa.html`, abas "Montar pela conversa", com a conversa desligada, e "Prévia e publicar",
// aprovado em 21/12/2026). Com a API simulada:
//  • em 16 larguras, abertos e medidos: o formulário (quem entra, quem não entra e por quê, as regras, a lei), montando, a prévia
//    nas 4 partes (grade, cobertura do dia, o que muda, domingos), o "não cabe", publicar em diálogo com o PIN e a publicada;
//  • o que sai: a loja que a tela mostrou, o período, só quem ficou marcado e a chave; o pedido sem resposta vai de novo com a MESMA
//    chave (V149), o outro pedido com chave nova; o período errado não chega ao servidor;
//  • já há uma montagem em andamento ("Acompanhar"); "Virar preferência" muda a regra com a versão e monta de novo;
//  • a escala mudou no meio: o "Publicar" trava e "Montar de novo" pede outra; a recusa na hora de publicar fecha o diálogo e relê;
//  • o PIN errado, o PIN que ainda não existe, a resposta que se perdeu depois de gravar, as vagas marcadas e desmarcadas;
//  • a publicada com "Copiar a lista", o recarregar que não perde a montagem, a montagem que não existe mais, o erro do montador,
//    "Todas as lojas", o gerente e a supervisão;
//  • a conversa com IA (fase E4): desligada, a faixa com o preço e o diálogo de ligar; ligada, os cartões de "Entendi assim" ao lado
//    do formulário em cada largura, o período e quem fica de fora já preenchidos, o "Está certo" só com o marcado, a correção que
//    tira o cartão antigo, a falha que não perde o texto, o limite do dia, a empresa sem IA e o gerente;
//  • a escala que já existe (fase E3, EC-7): o período que vem no endereço, o que fazer com ela (o padrão muda só o necessário), nada
//    precisa mudar, a menor mudança com o que cai em cima da hora, "Ver a troca que cumpre" a preferência, voltar à menor mudança e
//    oferecer dali mesmo o turno que ficou sem gente.
import { responder, tokenFalso } from './comum.mjs';
import { chega, medir } from './contratacao-admissoes.mjs';
import { esmagadosPeloTexto } from './contratacao-trabalhador.mjs';

const ESCALAS = { escalas: { ver: true, criar: true, editar: true, excluir: true } };
const PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', nome: 'Paulo Exemplo', perm: ESCALAS });
const GERENTE = tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Carla Exemplo', perm: ESCALAS });
const GERENTE_SO_VE = tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Carla Exemplo', perm: { escalas: { ver: true } } });
const SUPERVISAO = tokenFalso({ cat: 'supervisao', perfil: 'supervisao', nome: 'Sara Exemplo', perm: ESCALAS });
const FOTOS = [320, 375, 768, 1280];

const HOJE = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const somarDias = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const semana = (iso) => new Date(`${iso}T12:00:00Z`).getUTCDay();
const br = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const AMANHA = somarDias(HOJE, 1);
const [ANO, MES] = HOJE.split('-').map(Number);
const DE = `${MES === 12 ? ANO + 1 : ANO}-${String((MES % 12) + 1).padStart(2, '0')}-01`;
const ATE = somarDias(`${MES >= 11 ? ANO + 1 : ANO}-${String(((MES + 1) % 12) + 1).padStart(2, '0')}-01`, -1);
const DIAS = [];
for (let d = DE; d <= ATE; d = somarDias(d, 1)) DIAS.push(d);

const LOJA = { id: 'u1', nome: 'Centro' };
const NOME_COMPRIDO = 'Maria Aparecida dos Santos Albuquerque Figueiredo';
const FUNCAO_COMPRIDA = 'Auxiliar de cozinha e chapeira';
const PESSOAS = [
  { id: 'c1', nome: 'Marta Exemplo', funcao: 'Gerente', jornadaTipo: '5x2' },
  { id: 'c2', nome: 'Rosa Exemplo', funcao: 'Atendente de salão', jornadaTipo: '5x2' },
  { id: 'c3', nome: 'Lia Exemplo', funcao: 'Atendente de salão', jornadaTipo: null },
  { id: 'c4', nome: NOME_COMPRIDO, funcao: FUNCAO_COMPRIDA, jornadaTipo: '5x2' },
];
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
const REGRAS = () => [
  { id: 'r1', nomeDoTipo: 'Nunca juntas', resumo: 'Marta Exemplo e Rosa Exemplo nunca de folga no mesmo dia', forca: 'obrigatoria', valeDe: null, valeAte: null },
  { id: 'r2', nomeDoTipo: 'Mínimo do dia', resumo: 'Frente: pelo menos 2 por dia, todos os dias (Atendente de salão, Gerente)', forca: 'obrigatoria', valeDe: '2027-01-01', valeAte: '2027-02-28' },
  { id: 'r4', nomeDoTipo: 'Preferência', resumo: `${NOME_COMPRIDO} folga de preferência na quarta`, forca: 'preferencia', valeDe: null, valeAte: null },
];
const preparo = (S) => ({
  loja: LOJA,
  amanha: AMANHA,
  escaladoAte: S.escaladoAte,
  maxDias: 100,
  pessoas: PESSOAS,
  fora: [
    { id: 'c5', nome: 'Dora Exemplo', motivo: 'Intermitente: entra pelo turno oferecido, não pela montagem.' },
    { id: 'c6', nome: 'Edna Exemplo', motivo: 'Ainda sem função e turno na escala desta loja: coloque a pessoa na Escala uma vez.' },
  ],
  regras: S.regras,
  regrasDeOutraVersao: 0,
  lei: LEI,
  ultima: S.ultima,
});

/** O que a gaveta da regra lê (o mesmo `GET /escala/regras-da-loja` da E1), só com o que esta tela usa. */
const regrasDaLoja = (S) => ({
  loja: LOJA,
  regras: S.regras.map((r) => ({
    ...r, tipo: r.id === 'r1' ? 'nunca_juntas' : r.id === 'r2' ? 'minimo_do_dia' : 'preferencia',
    params: r.id === 'r1' ? { pessoas: ['c1', 'c2'], quando: 'folga' } : r.id === 'r2' ? { funcaoIds: ['f1', 'f2'], quantidade: 2, dias: [0, 1, 2, 3, 4, 5, 6], nome: 'Frente' } : { colaboradorId: 'c4', oQue: 'folgar_em', dias: [3] },
    frase: null, origem: 'formulario', situacao: 'valendo', criadoPorNome: 'Paulo Exemplo', mudadoPorNome: null, criadoEm: '2026-12-21T13:00:00.000Z', mudadoEm: '2026-12-21T13:00:00.000Z', versao: '1000',
  })),
  lei: LEI,
  tipos: [['nunca_juntas', 'Nunca juntas'], ['minimo_do_dia', 'Mínimo do dia'], ['preferencia', 'Preferência', 'preferencia']].map(([tipo, nome, fixa]) => ({ tipo, nome, forca: fixa ?? 'obrigatoria', forcaFixa: !!fixa })),
  limite: 200,
  opcoes: { pessoas: PESSOAS.map(({ id, nome }) => ({ id, nome })), funcoes: [{ id: 'f1', nome: 'Atendente de salão' }, { id: 'f2', nome: 'Gerente' }], turnos: [{ id: 't1', nome: 'Noite', horaInicio: '19:00', horaFim: '03:40' }] },
});

// ── a conversa com IA (fase E4) ─────────────────────────────────────────────────────────────────────────────────────
const estadoDaConversa = (S) => ({ loja: LOJA, porDia: 60, ...S.conversa });
const proposta = (tipo, nomeDoTipo, resumo, params, extra = {}) => ({ tipo, nomeDoTipo, params, resumo, forca: 'obrigatoria', forcaFixa: false, valeDe: null, valeAte: null, frase: null, origem: 'conversa', jaVale: false, ...extra });
/** Uma leitura com um cartão de cada jeito: a obrigatória, a preferência com prazo e nome comprido, a sugestão, a que já vale. */
const LEITURA = () => ({
  periodo: { de: DE, ate: ATE },
  semEstas: [{ id: 'c3', nome: 'Lia Exemplo' }],
  propostas: [
    proposta('folga_dias_proibidos', 'Folga: dias sem folga', 'Sem folga nos dias: sexta e sábado · todas as pessoas', { pessoas: 'todas', dias: [5, 6] }, { frase: 'ninguém folga sexta e sábado' }),
    proposta('nunca_juntas', 'Nunca juntas', `Rosa Exemplo e ${NOME_COMPRIDO} · nenhum dia de folga em comum`, { pessoas: ['c2', 'c4'], quando: 'folga' }, { forca: 'preferencia', valeDe: '2027-01-01', valeAte: '2027-02-28' }),
    proposta('pausas', 'Pausas', `Cozinha: no máximo 1 em pausa ao mesmo tempo (${FUNCAO_COMPRIDA})`, { funcaoIds: ['f3'], maximo: 1 }, { origem: 'sugestao' }),
    proposta('nunca_juntas', 'Nunca juntas', 'Marta Exemplo e Rosa Exemplo · nenhum dia de folga em comum', { pessoas: ['c1', 'c2'], quando: 'folga' }, { jaVale: true }),
  ],
  deixamDeValer: [{ id: 'r2', versao: '1000', nomeDoTipo: 'Mínimo do dia', resumo: 'Frente: pelo menos 2 por dia, todos os dias (Atendente de salão, Gerente)' }],
  naoVirouRegra: [{ frase: 'a Joana entra mais cedo', motivo: 'A pessoa citada não está no cadastro desta loja.' }],
  pergunta: 'A Marta também conta para o mínimo da frente?',
});

// ── a prévia que o servidor devolve ─────────────────────────────────────────────────────────────────────────────────
const DOMINGOS = DIAS.filter((d) => semana(d) === 0);
const FECHADO = DIAS[9];
const daRegra = (id, extra = {}) => {
  const r = REGRAS().find((x) => x.id === id);
  return { regraId: id, nomeDoTipo: r.nomeDoTipo, resumo: r.resumo, frase: null, forca: r.forca, versao: '1000', semConferencia: false, cumprida: true, total: 0, ocorrencias: [], ...extra };
};
function previa({ completa = false, haviaEscala = true, modo = 'menor_mudanca', semMudanca = false } = {}) {
  const turnos = [];
  PESSOAS.forEach((q, i) => {
    for (const [n, d] of DIAS.entries()) {
      if (d === FECHADO || (q.id === 'c3' && n < 4) || (n + i * 2) % 7 < 2) continue;
      turnos.push({ p: q.id, d, t: 't1', f: q.id === 'c1' ? 'f2' : q.id === 'c4' ? 'f3' : 'f1', hi: '19:00', hf: '03:40', pi: i % 2 ? '23:00' : '22:00', pf: i % 2 ? '00:00' : '23:00', fixo: null });
    }
  });
  const faltam = completa ? [] : [DOMINGOS[1], DOMINGOS[3]];
  return {
    pessoas: PESSOAS.map((q) => ({ ...q, funcaoId: q.id === 'c1' ? 'f2' : q.id === 'c4' ? 'f3' : 'f1', naMontagem: true })),
    funcoes: { f1: 'Atendente de salão', f2: 'Gerente', f3: FUNCAO_COMPRIDA },
    turnos,
    ausencias: DIAS.slice(0, 4).map((d) => ({ p: 'c3', d, oQue: 'ferias' })),
    fechados: [FECHADO],
    minimos: [{ regraId: 'r2', nome: 'Frente', resumo: REGRAS()[1].resumo, funcaoIds: ['f1', 'f2'], dias: [0, 1, 2, 3, 4, 5, 6], quantidade: 2, valeDe: null, valeAte: null }],
    semGente: faltam.map((data) => ({
      regraId: 'r2', data, pede: 2, tem: 1,
      porque: [{ nome: 'Rosa Exemplo', motivo: 'é o domingo de folga que a lei pede' }, { nome: 'Lia Exemplo', motivo: 'já trabalha todos os dias que a lei deixa nesta semana' }],
    })),
    regras: [
      daRegra('r1'),
      daRegra('r2', completa ? {} : { cumprida: false, total: 2, ocorrencias: faltam.map((data) => ({ data, msg: `Dia ${br(data)}: 1 na Frente, e a regra pede 2.` })) }),
      daRegra('r4', completa ? {} : { cumprida: false, total: 5, ocorrencias: DIAS.filter((d) => semana(d) === 3).slice(0, 4).map((data) => ({ data, msg: `${NOME_COMPRIDO} trabalha na quarta, ${br(data)}.` })) }),
    ],
    modo,
    perto: DIAS[2],
    haviaEscala,
    mudancas: semMudanca ? [] : [
      ...DIAS.slice(0, 10).map((d, i) => ({ p: 'c4', d, antes: i % 2 ? null : '19:00–03:40', depois: i % 2 ? '19:00–03:40' : null })),
      { p: 'c1', d: DIAS[5], antes: '19:00–03:40', depois: null },
    ],
    horasPorSemana: PESSOAS.map((q) => ({ p: q.id, maior: 38 + 1 / 3 })),
    deAntes: completa ? [] : [{ p: 'c2', avisos: ['Trabalhou 6 dias seguidos antes deste período.'] }],
    fora: completa ? [] : [{ p: 'c3', nome: 'Lia Exemplo', inteiro: false, motivos: [`De férias de ${br(DIAS[0])} a ${br(DIAS[3])}.`] }],
    tipoDiferente: completa ? [] : [{ p: 'c3', noCadastro: null, naRegra: '5x2' }],
    lei: LEI,
    provada: completa,
  };
}
const naoCabe = () => ({
  conflito: [
    { ...daRegra('r1'), frase: 'a Marta e a Rosa nunca podem folgar no mesmo dia', solta: true, podeSerPreferencia: true },
    { ...daRegra('r2'), frase: null, solta: false, podeSerPreferencia: true },
  ],
  lei: ['as 2 folgas por semana', 'o domingo de folga'],
  exato: false,
  fora: [{ p: 'c3', nome: 'Lia Exemplo', inteiro: true, motivos: ['Afastada no período inteiro.'] }],
});
const publicacao = (vagas) => ({
  id: 'm1', de: DE, ate: ATE, turnos: 80, novos: 60, mantidos: 20, tirados: 7, vagas, vagasSemPosto: vagas ? 1 : 0,
  vagasAbertas: vagas ? [{ id: 'v1', d: DOMINGOS[1], funcao: 'Atendente de salão', horario: '19:00–03:40' }, { id: 'v2', d: DOMINGOS[3], funcao: FUNCAO_COMPRIDA, horario: '19:00–03:40' }] : [],
  quemPrecisaSaber: [
    { p: 'c4', nome: NOME_COMPRIDO, dias: DIAS.slice(0, 10).map((d, i) => ({ d, antes: i % 2 ? null : '19:00–03:40', depois: i % 2 ? '19:00–03:40' : null })) },
    { p: 'c1', nome: 'Marta Exemplo', dias: [{ d: DIAS[5], antes: '19:00–03:40', depois: null }] },
  ],
});
/** O que a gaveta "Oferecer aos intermitentes" lê (frente 3 da contratação). */
const OFERTA = {
  turno: { titulo: 'AT2 · Noite', dia: `domingo, ${br(DOMINGOS[1])}`, horario: '19:00–03:40', funcao: 'Atendente de salão' },
  antecedencia: { dias: 20, ok: true, texto: '20 dias', frase: null },
  prazo: { texto: 'Até 3 dias antes do turno.', oferecerAte: DOMINGOS[1], convocarAte: DOMINGOS[1] },
  quemRecebe: [{ colaboradorId: 'c5', nome: 'Dora Exemplo', detalhe: 'Atendente de salão', temCelular: true }],
  nota: 'Ninguém fica convocado por responder.', mensagem: 'Turno disponível.', botoes: ['Posso', 'Não posso'], custo: 'Sem custo.', rodape: 'O aviso sai para 1 pessoa.', aviso: null, bloqueio: null, podeOferecer: true,
};
const montagem = (id, situacao, extra = {}) => ({
  id, loja: LOJA, de: DE, ate: ATE, pessoas: PESSOAS.map((q) => q.id), modo: 'menor_mudanca', situacao, criadoPorNome: 'Paulo Exemplo', criadoEm: '2026-12-21T18:00:00.000Z',
  montadaEm: situacao === 'montando' ? null : '2026-12-21T18:00:09.000Z', mudou: null, textoDoMudou: null, motivo: null, texto: null, fora: null, previa: null, naoCabe: null,
  publicacao: null, publicadaEm: null, publicadaPorNome: null, ...extra,
});

export default async function roteiroEscalaMontar({ nav, base, ok, foto, larguras }) {
  async function abrir(w, caminho = '/escala/montar', { token = PRESIDENTE, S: inicial = {} } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(base).origin });
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), token);
    const page = await ctx.newPage();
    const erros = [];
    // `falhaMontar`: 'rede' (sem resposta) ou { status, corpo }; `falhaPublicar`: uma fila de respostas, a primeira sai primeiro.
    const S = { conversa: { ligada: false, temIa: true, podeLigar: token === PRESIDENTE, restam: 60 }, ligadas: [], mensagens: [], leituras: [], conjuntos: [], regras: REGRAS(), ultima: null, escaladoAte: DIAS[14], contratacao: false, oferecidos: [], montagens: {}, posts: [], patches: [], publicadas: [], recusas: 0, falhaMontar: [], falhaPublicar: [], pin: { tipo: 'aprovacao', frase: 'o gato azul da padaria' }, todasAsLojas: false, falhaPreparo: false, ...inicial };
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    page.on('response', (r) => {
      if ([401, 429].includes(r.status())) S.recusas++;
    });
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const p = new URL(req.url()).pathname.replace(/^.*\/api\/v1/, '');
      const metodo = req.method();
      const corpo = () => JSON.parse(req.postData() || '{}');
      if (p === '/modulos/meus') return responder(route, { contratacao: S.contratacao });
      if (p === '/turnos-oferecidos/previa') return responder(route, OFERTA);
      if (p === '/turnos-oferecidos' && metodo === 'POST') {
        S.oferecidos.push(corpo());
        return responder(route, { id: 'o1', avisados: 1, nomes: ['Dora Exemplo'], enviadoEm: '2026-12-21T18:10:00.000Z', faixa: 'O aviso saiu para 1 pessoa (Dora Exemplo).', envios: [{ colaboradorId: 'c5', nome: 'Dora Exemplo', resultado: 'enviado', motivo: null, waMe: null }] }, 201);
      }
      if (p === '/escala/montar' && metodo === 'GET') {
        if (S.falhaPreparo) return responder(route, { message: 'Falha de exemplo' }, 500);
        if (S.todasAsLojas) return responder(route, { message: 'Escolha a loja no topo da tela: a escala se monta uma loja de cada vez.', code: 'ESCOLHA_A_LOJA' }, 400);
        return responder(route, preparo(S));
      }
      if (p === '/escala/montar' && metodo === 'POST') {
        S.posts.push(corpo());
        const f = S.falhaMontar.shift();
        if (f === 'rede') return route.abort('connectionreset');
        if (f) return responder(route, f.corpo, f.status);
        const id = `m${S.posts.length}`;
        S.montagens[id] = montagem(id, 'montando');
        return responder(route, { id, situacao: 'montando', repetido: false }, 202);
      }
      if (p === '/escala/regras-da-loja' && metodo === 'GET') return responder(route, regrasDaLoja(S));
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
        S.regras = [...S.regras.filter((x) => !c.pausar.some((y) => y.id === x.id)), ...c.regras.map((x, n) => ({ id: `g${S.conjuntos.length}${n}`, nomeDoTipo: 'Regra da conversa', resumo: `Resumo do servidor (${x.tipo})`, forca: x.forca, valeDe: x.valeDe, valeAte: x.valeAte }))];
        return responder(route, { loja: LOJA, criadas: c.regras.length, jaValiam: 0, pausadas: c.pausar.length }, 201);
      }
      const r = p.match(/^\/escala\/regras-da-loja\/([^/]+)$/);
      if (r && metodo === 'PATCH') {
        const c = corpo();
        S.patches.push({ id: r[1], ...c });
        S.regras = S.regras.map((x) => (x.id === r[1] ? { ...x, forca: c.forca ?? x.forca } : x));
        return responder(route, { ...regrasDaLoja(S).regras.find((x) => x.id === r[1]), versao: '1001' });
      }
      const m = p.match(/^\/escala\/montagens\/([^/]+)(\/pin|\/publicar)?$/);
      if (m) {
        const atual = S.montagens[m[1]];
        if (!atual) return responder(route, { message: 'Esta montagem não existe mais.', code: 'MONTAGEM_NAO_ENCONTRADA' }, 404);
        if (!m[2]) return responder(route, atual);
        if (m[2] === '/pin') return responder(route, S.pin);
        const c = corpo();
        S.publicadas.push(c);
        const f = S.falhaPublicar.shift();
        if (f === 'gravou_e_caiu') {
          S.montagens[m[1]] = publicada(m[1], c.criarVagas ? 2 : 0);
          return route.abort('connectionreset');
        }
        if (f) {
          if (f.depois) S.montagens[m[1]] = f.depois(atual);
          return responder(route, f.corpo, f.status);
        }
        S.montagens[m[1]] = publicada(m[1], c.criarVagas ? 2 : 0);
        return responder(route, { ...publicacao(c.criarVagas ? 2 : 0), repetido: false });
      }
      if (p === '/escala/semana' || p === '/etiquetas' || p === '/colaboradores') return responder(route, []);
      return responder(route, metodo === 'GET' ? [] : {});
    });
    await page.goto(base + caminho);
    await page.waitForSelector('main', { timeout: 20000 });
    return { ctx, page, erros, S };
  }
  const publicada = (id, vagas) => montagem(id, 'publicada', { publicacao: publicacao(vagas), publicadaEm: '2026-12-21T18:05:00.000Z', publicadaPorNome: 'Paulo Exemplo' });
  const pronta = (id, extra = {}, daPrevia = {}) => montagem(id, 'pronta', { previa: previa(daPrevia), ...extra });
  const main = (page) => page.locator('main');
  const publicar = (page) => page.locator('section[aria-labelledby="previa-da-escala"]').getByRole('button', { name: 'Publicar', exact: true });
  const dialogo = (page) => page.getByRole('alertdialog').or(page.getByRole('dialog', { name: /^Publicar a escala/ })).first();

  async function medirTela(page, w, rotulo, raiz, nomeDaFoto) {
    const m = await medir(page, null);
    ok(m.length === 0, `${w}: ${rotulo} — nenhuma barra lateral, nada fora da janela, nenhum texto vazando ${m.slice(0, 3).join(' | ')}`);
    const e = await esmagadosPeloTexto(page, raiz);
    ok(e.length === 0, `${w}: ${rotulo} — nenhum texto esmagado ${e.slice(0, 3).join(' | ')}`);
    if (nomeDaFoto && FOTOS.includes(w)) await page.screenshot({ path: foto(`escala-montar-${nomeDaFoto}-${w}.png`), fullPage: true });
  }
  const semErros = (erros, S, rotulo) => ok(erros.length === 0 && S.recusas === 0, `${rotulo}: sem erro de script nem recusa (${erros.join(' | ')}; ${S.recusas})`);

  // ══ 1. Cada tela aberta e medida, em cada largura ═══════════════════════════════════════════════════════════════════
  for (const w of larguras) {
    const { ctx, page, erros, S } = await abrir(w);
    let r = await chega(main(page), ['O que vai ser montado', 'Quem entra (4 de 4)', NOME_COMPRIDO, '2 pessoas não entram na montagem', 'Regras desta montagem 3', 'preferência', 'Da lei · 8 regras fixas'], 12000);
    ok(r.ok, `${w}: o formulário com quem entra, quem não entra e as regras (falta: ${r.faltam.join(' | ')})`);
    ok((await page.getByLabel('De', { exact: true }).inputValue()) === DE && (await page.getByLabel('Até', { exact: true }).inputValue()) === ATE, `${w}: o período já vem com o mês que vem inteiro`);
    await main(page).getByText('2 pessoas não entram na montagem').click();
    await main(page).getByText('Da lei · 8 regras fixas').click();
    ok((await chega(main(page), ['entra pelo turno oferecido, não pela montagem.', 'Teto de horas do dia'])).ok, `${w}: o motivo de cada uma e as 8 da lei`);
    r = await chega(main(page), ['Já há escala neste período', 'Mudar só o necessário', 'recomendado', 'Cumprir também as preferências', 'Refazer do zero', 'Usar de amanhã até o fim da escala']);
    ok(r.ok && (await page.getByRole('radio', { name: /Mudar só o necessário/ }).isChecked()), `${w}: a escala que já existe — o padrão muda só o necessário (falta: ${r.faltam.join(' | ')})`);
    await medirTela(page, w, 'o formulário', 'main', 'formulario');

    await page.getByRole('button', { name: 'Montar a escala' }).click();
    r = await chega(main(page), ['Montando a escala…', `Testando as combinações de 4 pessoas em ${DIAS.length} dias`, 'Nada muda na escala enquanto isso.']);
    ok(r.ok, `${w}: montando (falta: ${r.faltam.join(' | ')})`);
    ok(/[?&]montagem=m1$/.test(page.url()), `${w}: a montagem fica no endereço (${page.url()})`);
    await medirTela(page, w, 'montando', 'main', 'montando');

    S.montagens.m1 = pronta('m1');
    r = await chega(main(page), ['Prévia ·', 'Nada está gravado ainda.', '2 turnos sem gente: Frente.', 'Por que ninguém cobre', '1 regra não deu para cumprir inteira:', 'e mais 2', 'A menor mudança que resolve: 2 pessoas mudam, em 11 dias.', '3 mudanças caem em cima da hora', 'Só a menor mudança', 'Ver a troca que cumpre', 'Quem ficou de fora:', 'O que já vinha da escala de antes', 'O tempo acabou antes de testar', 'avisos da lei no que foi montado', '1 de 2', '38h20'], 9000);
    ok(r.ok, `${w}: a prévia chega sozinha, com as faixas e os números (falta: ${r.faltam.join(' | ')})`);
    await main(page).getByText('Por que ninguém cobre').click();
    ok((await chega(main(page), ['já trabalha todos os dias que a lei deixa nesta semana'])).ok, `${w}: o porquê de cada pessoa`);
    ok((await chega(main(page), ['Férias', 'Folga', '19:00–03:40', 'muda', 'pausa 22:00'])).ok, `${w}: a grade com o turno, a pausa, a folga, as férias e o que muda`);
    await medirTela(page, w, 'a prévia com a grade', 'main', 'previa');
    const semanas = page.getByRole('group', { name: 'Semana' }).getByRole('button');
    await semanas.nth(1).click();
    ok((await semanas.nth(1).getAttribute('aria-pressed')) === 'true' && (await chega(main(page), ['Loja fechada'])).ok, `${w}: a segunda semana, com a loja fechada`);
    await medirTela(page, w, 'a segunda semana', 'main', null);
    for (const [parte, trechos, nome] of [
      ['Cobertura do dia', [`${FUNCAO_COMPRIDA}:`, 'falta 1 · Frente'], 'cobertura'],
      ['O que muda', ['2 pessoas têm dia diferente do que está na escala hoje.', 'O Regem não avisa cada uma', 'Ver os outros 3', 'em cima da hora'], 'muda'],
      ['Domingos', [`Domingo ${br(DOMINGOS[0])}`, 'Folgam:', 'Trabalham:'], 'domingos'],
    ]) {
      await page.getByRole('button', { name: parte, exact: true }).click();
      if (parte === 'Cobertura do dia') {
        // a semana do domingo sem gente
        const i = await semanas.count();
        for (let k = 0; k < i && !(await main(page).getByText('falta 1 · Frente').count()); k++) await semanas.nth(k).click();
      }
      r = await chega(main(page), trechos);
      ok(r.ok, `${w}: "${parte}" (falta: ${r.faltam.join(' | ')})`);
      await medirTela(page, w, `"${parte}"`, 'main', nome);
    }

    await publicar(page).click();
    const d = dialogo(page);
    r = await chega(d, ['Publicar a escala de', 'entram na Escala de Centro', 'Deixar os 2 turnos sem gente como vagas', 'A sua frase secreta', 'o gato azul da padaria', 'Digite o seu PIN de aprovação']);
    ok(r.ok, `${w}: publicar diz o que grava e mostra a frase secreta (falta: ${r.faltam.join(' | ')})`);
    ok(await d.getByRole('button', { name: 'Publicar', exact: true }).isDisabled(), `${w}: sem o PIN o "Publicar" não abre`);
    await medirTela(page, w, 'publicar', '[role="dialog"], [role="alertdialog"]', 'publicar');
    await page.keyboard.press('Escape');
    await d.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);
    ok(!(await d.isVisible()) && S.publicadas.length === 0, `${w}: o Esc fecha e nada é publicado`);
    semErros(erros, S, `${w}: do formulário à prévia`);

    // não cabe, e a publicada, pelo endereço
    S.montagens.m8 = montagem('m8', 'nao_cabe', { naoCabe: naoCabe() });
    S.montagens.m9 = publicada('m9', 2);
    await page.goto(`${base}/escala/montar?montagem=m8`);
    r = await chega(main(page), ['Não cabe do jeito que está', 'Nada foi gravado.', '"a Marta e a Rosa nunca podem folgar no mesmo dia"', 'sem esta regra, cabe', 'as 2 folgas por semana; o domingo de folga', 'O tempo acabou antes de provar', 'Sozinha, esta mudança pode não bastar.', 'Voltar e mudar'], 12000);
    ok(r.ok, `${w}: o "não cabe" com o que trava e as saídas (falta: ${r.faltam.join(' | ')})`);
    await medirTela(page, w, 'não cabe', 'main', 'nao-cabe');
    await page.goto(`${base}/escala/montar?montagem=m9`);
    r = await chega(main(page), ['Escala publicada:', '60 turnos novos, 20 turnos que já eram assim e ficaram, 7 turnos de antes saíram', 'Por Paulo Exemplo', '2 vagas ficaram abertas na Escala.', '1 turno não ganhou vaga', 'Turnos sem gente, abertos na Escala', 'abra a vaga e escolha quem trabalha.', FUNCAO_COMPRIDA, 'Quem precisa saber', 'Copiar a lista'], 12000);
    ok(r.ok, `${w}: a publicada com os números e quem precisa saber (falta: ${r.faltam.join(' | ')})`);
    await main(page).getByRole('button', { name: 'Ver os outros 3' }).click();
    await medirTela(page, w, 'a publicada', 'main', 'publicada');
    semErros(erros, S, `${w}: não cabe e publicada`);
    await ctx.close();
  }

  // ══ 1b. A conversa com IA (fase E4) ═════════════════════════════════════════════════════════════════════════════════
  const conversa = (page) => page.getByRole('log', { name: 'Conversa da escala' });
  const caixa = (page) => page.getByLabel('Escreva para o Regem');
  const mandar = async (page, texto) => {
    await caixa(page).fill(texto);
    await page.getByRole('button', { name: 'Enviar', exact: true }).click();
  };
  const LIGADA = { conversa: { ligada: true, temIa: true, podeLigar: true, restam: 60 } };
  for (const w of larguras) {
    const { ctx, page, erros, S } = await abrir(w, '/escala/montar', { S: { ...LIGADA, leituras: [LEITURA()] } });
    await chega(main(page), ['Conversa', 'IA da empresa', 'elas só valem depois do seu "Está certo"', 'O que vai ser montado'], 12000);
    await medirTela(page, w, 'a conversa vazia', 'main', 'conversa-vazia');
    await mandar(page, 'Monta fevereiro. Ninguém folga sexta e sábado, a Lia fica de fora e a Joana entra mais cedo.');
    let r = await chega(conversa(page), ['Você', 'Monta fevereiro.', 'Entendi assim.', 'Período', 'já preenchido em "O que vai ser montado"', 'Fica fora desta montagem', 'sexta e sábado', 'preferência', 'vale de 01/01/2027 a 28/02/2027', 'sugestão do Regem', 'já vale', 'Deixa de valer', 'Não virou regra', 'A pessoa citada não está no cadastro desta loja.', 'A Marta também conta para o mínimo da frente?', 'Do meu jeito'], 8000);
    ok(r.ok, `${w}: "Entendi assim" com um cartão de cada jeito (falta: ${r.faltam.join(' | ')})`);
    r = await chega(main(page), ['Quem entra (3 de 4)', '4 regras da conversa ainda esperam o seu "Está certo"']);
    ok(r.ok, `${w}: quem fica de fora já desmarcada, e o formulário diz o que espera (falta: ${r.faltam.join(' | ')})`);
    await medirTela(page, w, 'a conversa com os cartões', 'main', 'conversa');
    await conversa(page).getByRole('button', { name: 'Está certo, guardar as 3 regras' }).click();
    r = await chega(conversa(page), ['✓ 3 regras guardadas e 1 pausada. A próxima montagem já usa.', 'Deixou de valer']);
    ok(r.ok && S.conjuntos.length === 1, `${w}: "Está certo" guarda de uma vez (falta: ${r.faltam.join(' | ')})`);
    ok((await chega(main(page), ['Regras desta montagem 5'])).ok && !/ainda esperam? o seu/.test(await main(page).innerText()), `${w}: a lista ao lado é relida, e nada mais espera`);
    await medirTela(page, w, 'a conversa guardada', 'main', 'conversa-guardada');
    semErros(erros, S, `${w}: a conversa`);
    await ctx.close();
  }
  {
    // desligada: o preço ao lado, o diálogo diz o que a IA lê, e ligar põe a conversa ao lado do formulário
    const { ctx, page, erros, S } = await abrir(375);
    let r = await chega(main(page), ['a conversa com IA está desligada nesta loja.', 'cerca de R$ 0,01', 'até uns R$ 0,20', 'Sem a conversa, as regras entram pelo formulário'], 12000);
    ok(r.ok && (await caixa(page).count()) === 0, `desligada: a faixa com o preço, e nenhuma caixa de conversa (falta: ${r.faltam.join(' | ')})`);
    await page.getByRole('button', { name: 'Ligar a conversa' }).click();
    const d = page.getByRole('dialog', { name: 'Ligar a conversa na loja Centro?' });
    r = await chega(d, ['Quanto custa:', 'até 60 mensagens por dia', 'Nunca documento, salário ou telefone.', 'Você desliga quando quiser.']);
    ok(r.ok, `o diálogo diz o preço, o limite e o que a IA lê (falta: ${r.faltam.join(' | ')})`);
    await medirTela(page, 375, 'ligar a conversa', '[role="dialog"]', 'ligar-conversa');
    await d.getByRole('button', { name: 'Agora não' }).click();
    ok(S.ligadas.length === 0, '"Agora não" não liga');
    await page.getByRole('button', { name: 'Ligar a conversa' }).click();
    await d.getByRole('button', { name: 'Ligar', exact: true }).click();
    await caixa(page).waitFor({ timeout: 6000 });
    ok(JSON.stringify(S.ligadas) === JSON.stringify([{ lojaId: 'u1', ligada: true }]), `ligar leva a loja que a tela mostrou (${JSON.stringify(S.ligadas)})`);
    await page.getByRole('button', { name: 'Desligar', exact: true }).click();
    ok((await chega(main(page), ['a conversa com IA está desligada nesta loja.'])).ok && S.ligadas[1]?.ligada === false, '"Desligar" volta ao formulário');
    semErros(erros, S, 'ligar e desligar');
    await ctx.close();
  }
  {
    // o que sai: a mensagem com o período da tela e as falas de antes; a correção tira o cartão antigo; só o marcado é guardado
    const umCartao = (nome, id) => proposta('nunca_juntas', 'Nunca juntas', `Marta Exemplo e ${nome} · nenhum dia de folga em comum`, { pessoas: ['c1', id], quando: 'folga' }, { frase: 'a Marta e a Lia' });
    const { ctx, page, erros, S } = await abrir(1280, '/escala/montar', { S: { ...LIGADA, conversa: { ...LIGADA.conversa, restam: 12 } } });
    await chega(main(page), ['Quem entra (4 de 4)'], 12000);
    ok(await page.getByRole('button', { name: 'Enviar', exact: true }).isDisabled(), 'sem texto o "Enviar" não abre');
    S.leituras = [{ erro: { status: 503, corpo: { message: 'A IA não respondeu agora. Tente de novo em instantes, ou use o formulário.', code: 'IA_FORA' } } }, { propostas: [umCartao('Rosa Exemplo', 'c2')] }, { propostas: [umCartao('Lia Exemplo', 'c3'), proposta('folga_domingo_emenda', 'Folga: domingo emenda com a segunda', 'Quem folga no domingo folga também na segunda · todas as pessoas', { pessoas: 'todas' })], cartoesQueSaem: ['C1'] }];
    await mandar(page, 'a Marta e a Lia nunca folgam juntas');
    ok((await chega(main(page).getByRole('alert'), ['A IA não respondeu agora.'])).ok && (await caixa(page).inputValue()) === 'a Marta e a Lia nunca folgam juntas' && (await conversa(page).count()) === 0, 'a falha: o motivo, e o texto continua na caixa');
    await caixa(page).press('Control+Enter');
    await chega(conversa(page), ['Marta Exemplo e Rosa Exemplo']);
    ok((await caixa(page).inputValue()) === '' && JSON.stringify(S.mensagens[1]) === JSON.stringify({ lojaId: 'u1', texto: 'a Marta e a Lia nunca folgam juntas', antes: [], de: DE, ate: ATE }), `a mensagem com a loja e o período da tela (${JSON.stringify(S.mensagens[1])})`);
    await conversa(page).getByRole('button', { name: 'Do meu jeito' }).click();
    ok(await caixa(page).evaluate((e) => e === document.activeElement), '"Do meu jeito" leva à caixa');
    await mandar(page, 'não, é a Lia. E domingo emenda com segunda');
    await chega(conversa(page), ['Marta Exemplo e Lia Exemplo', 'não entrou']);
    ok(JSON.stringify(S.mensagens[2]?.antes) === JSON.stringify([{ de: 'eu', texto: 'a Marta e a Lia nunca folgam juntas' }, { de: 'regem', texto: 'Entendi assim. Confira antes de valer.\nCartões:\nC1 Nunca juntas: Marta Exemplo e Rosa Exemplo · nenhum dia de folga em comum (ainda não guardado)' }]), `a IA lê os cartões de antes com o código (${JSON.stringify(S.mensagens[2]?.antes)})`);
    ok((await conversa(page).getByRole('button', { name: /Está certo/ }).count()) === 1, 'o cartão corrigido não se guarda mais');
    await conversa(page).getByRole('checkbox', { name: /domingo emenda/ }).uncheck();
    // ir à prévia e voltar não perde a conversa
    await page.getByRole('button', { name: 'Montar a escala' }).click();
    await chega(main(page), ['Montando a escala…']);
    S.montagens.m1 = pronta('m1');
    await page.getByRole('button', { name: 'Voltar e mudar' }).click({ timeout: 9000 });
    ok((await chega(conversa(page), ['Marta Exemplo e Lia Exemplo'], 8000)).ok && !(await conversa(page).getByRole('checkbox', { name: /domingo emenda/ }).isChecked()), 'da prévia de volta: a conversa e as marcas continuam');
    await conversa(page).getByRole('button', { name: 'Está certo, guardar a regra' }).click();
    await chega(conversa(page), ['1 regra guardada.']);
    ok(JSON.stringify(S.conjuntos) === JSON.stringify([{ lojaId: 'u1', regras: [{ tipo: 'nunca_juntas', params: { pessoas: ['c1', 'c3'], quando: 'folga' }, forca: 'obrigatoria', valeDe: null, valeAte: null, frase: 'a Marta e a Lia', origem: 'conversa' }], pausar: [] }]), `só o marcado é guardado, com a frase da pessoa (${JSON.stringify(S.conjuntos)})`);
    ok((await chega(main(page), ['Restam 10 mensagens hoje.'])).ok, 'perto do fim do dia, a tela diz quantas restam');
    S.leituras = [{ erro: { status: 409, corpo: { message: 'A loja já usou as 60 mensagens de hoje. Amanhã a conversa volta; até lá, as regras entram pelo formulário.', code: 'LIMITE_DO_DIA' } } }];
    await mandar(page, 'mais uma');
    ok((await chega(main(page), ['A loja já usou as 60 mensagens de hoje.', 'As mensagens de hoje acabaram'])).ok && (await page.getByRole('button', { name: 'Enviar', exact: true }).isDisabled()), 'o limite do dia: o motivo, e o formulário continua');
    semErros(erros, S, 'o que a conversa manda');
    await ctx.close();
  }
  for (const [rotulo, token, estado, trechos, botao, link] of [
    ['a empresa sem IA', PRESIDENTE, { ligada: true, temIa: false, podeLigar: true, restam: 60 }, ['A conversa com IA precisa da IA da empresa ligada.', 'Cadastre a chave em Mister › IA e uso.'], 0, 1],
    ['o gerente com a conversa desligada', GERENTE, { ligada: false, temIa: true, podeLigar: false, restam: 60 }, ['a conversa com IA está desligada nesta loja.', 'Quem liga é o presidente.'], 0, 0],
  ]) {
    const { ctx, page, erros, S } = await abrir(1280, '/escala/montar', { token, S: { conversa: estado } });
    const r = await chega(main(page), [...trechos, 'O que vai ser montado'], 12000);
    ok(r.ok && (await page.getByRole('button', { name: 'Ligar a conversa' }).count()) === botao && (await page.getByRole('link', { name: 'Abrir IA e uso' }).count()) === link && (await caixa(page).count()) === 0, `${rotulo}: o motivo e o formulário (falta: ${r.faltam.join(' | ')})`);
    semErros(erros, S, rotulo);
    await ctx.close();
  }

  // ══ 2. O que sai no pedido ══════════════════════════════════════════════════════════════════════════════════════════
  {
    const { ctx, page, erros, S } = await abrir(1280);
    await chega(main(page), ['Quem entra (4 de 4)'], 12000);
    const montar = page.getByRole('button', { name: 'Montar a escala' });
    await page.getByLabel('Até', { exact: true }).fill(somarDias(DE, 120));
    await montar.click();
    ok((await chega(main(page).getByRole('alert'), ['Monte até 100 dias de cada vez.'])).ok && S.posts.length === 0, 'mais de 100 dias: a tela diz e nada sai');
    await page.getByLabel('De', { exact: true }).fill(HOJE);
    ok((await chega(main(page).getByRole('alert'), ['A montagem começa de amanhã em diante'])).ok, 'o dia de hoje: a tela diz que começa amanhã');
    await page.getByLabel('De', { exact: true }).fill(DE);
    await page.getByLabel('Até', { exact: true }).fill(ATE);
    await page.getByRole('checkbox', { name: /Lia Exemplo/ }).uncheck();
    ok((await chega(main(page), ['Quem entra (3 de 4)'])).ok, 'desmarcar tira da montagem');

    // a rede cai: o mesmo pedido vai de novo com a mesma chave; outro pedido leva chave nova
    S.falhaMontar = ['rede', { status: 409, corpo: { message: 'Já há uma montagem desta loja em andamento, de Carla Exemplo.', code: 'JA_MONTANDO', details: { montagemId: 'mx' } } }];
    await montar.click();
    await main(page).getByRole('alert').waitFor({ timeout: 8000 });
    ok(await montar.isEnabled(), 'sem resposta: o motivo na tela e o botão volta');
    await montar.click();
    ok((await chega(main(page).getByRole('alert'), ['Já há uma montagem desta loja em andamento'])).ok, 'já há uma montagem em andamento: o motivo');
    const [a, b] = S.posts;
    ok(a.lojaId === 'u1' && a.de === DE && a.ate === ATE && JSON.stringify(a.pessoas) === JSON.stringify(['c1', 'c2', 'c4']) && a.modo === 'menor_mudanca' && /^[0-9a-f-]{36}$/i.test(a.chave ?? ''), `o pedido com a loja da tela, o período, só as marcadas, a menor mudança e a chave (${JSON.stringify(a)})`);
    ok(a.chave === b.chave, 'o pedido sem resposta foi de novo com a MESMA chave');
    S.montagens.mx = montagem('mx', 'montando');
    await page.getByRole('button', { name: 'Acompanhar' }).click();
    ok((await chega(main(page), ['Montando a escala…'])).ok && /montagem=mx$/.test(page.url()), '"Acompanhar" abre a que está em andamento');

    // o montador não terminou a tempo: tentar de novo vai com chave nova e as mesmas pessoas; "Mudar" volta com o que foi pedido
    S.montagens.mx = montagem('mx', 'erro', { motivo: 'sem_tempo', texto: 'O tempo acabou antes de achar uma escala. Monte um período menor.', pessoas: ['c1', 'c2'] });
    ok((await chega(main(page), ['A escala não foi montada', 'Monte um período menor.'], 8000)).ok, 'o erro do montador diz o motivo');
    await page.getByRole('button', { name: 'Tentar de novo' }).click();
    ok((await chega(main(page), ['Montando a escala…'])).ok && S.posts.length === 3 && S.posts[2].chave !== a.chave && JSON.stringify(S.posts[2].pessoas) === JSON.stringify(['c1', 'c2']), `tentar de novo: as mesmas pessoas e chave nova (${JSON.stringify(S.posts[2])})`);
    S.montagens.m3 = montagem('m3', 'erro', { motivo: 'erro', texto: 'Falha de exemplo.', pessoas: ['c1', 'c2'] });
    await page.getByRole('button', { name: 'Mudar o período ou as pessoas' }).click({ timeout: 8000 });
    ok((await chega(main(page), ['Quem entra (2 de 4)'], 8000)).ok && !/montagem=/.test(page.url()), 'voltar ao formulário traz o que tinha sido pedido');
    semErros(erros, S, 'o pedido');
    await ctx.close();
  }

  // ══ 3. A regra que muda e monta de novo; nova regra no formulário ═══════════════════════════════════════════════════
  {
    const { ctx, page, erros, S } = await abrir(1280, '/escala/montar?montagem=m0', { S: { montagens: { m0: montagem('m0', 'nao_cabe', { naoCabe: naoCabe() }) } } });
    await chega(main(page), ['Não cabe do jeito que está'], 12000);
    await page.getByRole('button', { name: 'Ajustar e montar' }).first().click();
    await chega(main(page), ['Montando a escala…']);
    ok(JSON.stringify(S.patches[0]) === JSON.stringify({ id: 'r1', versao: '1000', forca: 'preferencia' }), `"Ajustar e montar" muda só a força, com a versão (${JSON.stringify(S.patches[0])})`);
    ok(S.posts.length === 1 && S.posts[0].de === DE && S.posts[0].pessoas.length === 4, 'e monta de novo o mesmo período com as mesmas pessoas');
    S.montagens.m1 = pronta('m1');
    await chega(main(page), ['2 turnos sem gente: Frente.'], 8000);
    await page.getByRole('button', { name: 'Virar preferência e montar de novo' }).click();
    await chega(main(page), ['Montando a escala…']);
    ok(S.patches[1]?.id === 'r2' && S.patches[1]?.forca === 'preferencia' && S.posts.length === 2 && S.posts[1].chave !== S.posts[0].chave, `na prévia, a regra dos turnos sem gente também (${JSON.stringify(S.patches[1])})`);
    S.montagens.m2 = pronta('m2', {}, { completa: true, haviaEscala: false });
    const r = await chega(main(page), ['Tudo cabe.', 'A lei e as 3 regras da loja foram cumpridas.'], 8000);
    ok(r.ok, `tudo cabe: a faixa verde (falta: ${r.faltam.join(' | ')})`);
    ok(!/muda/.test(await main(page).locator('table').first().innerText()), 'na escala que nasce agora, nada leva a marca "muda"');
    await page.getByRole('button', { name: 'O que muda', exact: true }).click();
    ok((await chega(main(page), ['Ninguém da montagem tinha escala neste período'])).ok, 'e "O que muda" diz que é escala nova');
    await page.getByRole('button', { name: 'Voltar e mudar' }).click();
    await chega(main(page), ['Quem entra (4 de 4)'], 8000);
    await page.getByRole('button', { name: 'Mudar a regra Nunca juntas: Marta Exemplo e Rosa Exemplo nunca de folga no mesmo dia' }).click();
    const g = page.getByRole('dialog', { name: 'Regra da escala', exact: true });
    ok((await chega(g, ['Nunca juntas', 'Vale como'])).ok, '"Mudar" abre a gaveta das Regras da escala');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: '＋ Nova regra' }).click();
    ok((await chega(page.getByRole('dialog', { name: 'Nova regra', exact: true }), ['Tipo da regra'])).ok, 'e "＋ Nova regra", a de criar');
    await page.keyboard.press('Escape');
    semErros(erros, S, 'as regras');
    await ctx.close();
  }

  // ══ 4. Alguém mexeu na escala; publicar ═════════════════════════════════════════════════════════════════════════════
  {
    const { ctx, page, erros, S } = await abrir(1280, '/escala/montar?montagem=m0', { S: { montagens: { m0: pronta('m0', { mudou: 'escala', textoDoMudou: 'A escala deste período mudou depois da montagem. Monte de novo para ver a prévia certa.' }) } } });
    const r = await chega(main(page), ['A escala mudou depois desta montagem.', 'Monte de novo para ver a prévia certa.'], 12000);
    ok(r.ok && (await publicar(page).isDisabled()), `a escala mudou: o motivo e o "Publicar" travado (falta: ${r.faltam.join(' | ')})`);
    ok((await page.getByRole('button', { name: 'Virar preferência e montar de novo' }).count()) === 0, 'com a prévia velha, só "Montar de novo"');
    await page.screenshot({ path: foto('escala-montar-mudou-1280.png'), fullPage: true });
    await page.getByRole('button', { name: 'Montar de novo' }).click();
    await chega(main(page), ['Montando a escala…']);
    ok(S.posts.length === 1, '"Montar de novo" pede outra montagem');
    S.montagens.m1 = pronta('m1');
    await chega(main(page), ['Nada está gravado ainda.'], 8000);

    // o PIN errado fica no diálogo; a escala que mudou no meio fecha e relê
    S.falhaPublicar = [
      { status: 403, corpo: { message: 'PIN errado. Restam 4 tentativas.', code: 'PIN_ERRADO', details: { restam: 4 } } },
      { status: 409, corpo: { message: 'A escala mudou depois da montagem. Monte de novo.', code: 'ESCALA_MUDOU' }, depois: (m) => ({ ...m, mudou: 'escala', textoDoMudou: 'A escala deste período mudou depois da montagem.' }) },
    ];
    await publicar(page).click();
    const d = dialogo(page);
    const pin = d.locator('#escala-pin');
    await pin.fill('12345');
    ok(await d.getByRole('button', { name: 'Publicar', exact: true }).isDisabled(), 'com 5 números o PIN de aprovação não está completo');
    await pin.fill('135790');
    await d.getByRole('button', { name: 'Publicar', exact: true }).click();
    ok((await chega(d, ['PIN errado. Restam 4 tentativas.'])).ok && (await pin.inputValue()) === '', 'o PIN errado: o motivo no diálogo e o campo vazio');
    await pin.fill('135791');
    await pin.press('Enter');
    await d.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => null);
    ok(!(await d.isVisible()) && (await chega(main(page), ['A escala mudou depois desta montagem.'])).ok && (await publicar(page).isDisabled()), 'a escala mudou no meio: o diálogo fecha e a prévia diz por quê');
    ok(erros.length === 0, `publicar recusado: sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    const { ctx, page, erros, S } = await abrir(1280, '/escala/montar?montagem=m0', { S: { montagens: { m0: pronta('m0') } } });
    await chega(main(page), ['Nada está gravado ainda.'], 12000);
    await publicar(page).click();
    const d = dialogo(page);
    await d.locator('#escala-pin').fill('246802');
    await d.getByRole('button', { name: 'Publicar', exact: true }).click();
    ok((await chega(main(page), ['Escala publicada:', '2 vagas ficaram abertas na Escala.'], 8000)).ok, 'publicou: os números do servidor');
    ok(JSON.stringify(S.publicadas) === JSON.stringify([{ pin: '246802', criarVagas: true }]), 'uma publicação, com as vagas marcadas');
    ok(!/246802/.test(page.url()) && (await page.locator('#escala-pin').count()) === 0, 'o PIN não fica na tela nem no endereço');
    await page.getByRole('button', { name: 'Copiar a lista' }).click();
    await chega(page.locator('body'), ['Lista copiada.']);
    const copiado = (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r/g, '');
    ok(copiado.startsWith('Escala de ') && copiado.includes(' · Centro\n\n') && copiado.includes(`${NOME_COMPRIDO}\n`) && copiado.includes(`${br(DIAS[5])}: folga (antes: 19:00–03:40)`), `a lista copiada tem o título, os nomes e os dias (${JSON.stringify(copiado.slice(0, 160))})`);
    await page.reload();
    ok((await chega(main(page), ['Escala publicada:'], 12000)).ok, 'recarregar não perde a montagem');
    await page.getByRole('button', { name: 'Montar outro período' }).click();
    ok((await chega(main(page), ['Quem entra (4 de 4)'], 8000)).ok && !/montagem=/.test(page.url()), '"Montar outro período" volta ao formulário');
    semErros(erros, S, 'publicar');
    await ctx.close();
  }
  {
    // a resposta se perdeu depois de gravar: a tela pergunta ao servidor e mostra a publicada; sem as vagas
    const { ctx, page, erros, S } = await abrir(375, '/escala/montar?montagem=m0', { S: { montagens: { m0: pronta('m0') }, falhaPublicar: ['gravou_e_caiu'] } });
    await chega(main(page), ['Nada está gravado ainda.'], 12000);
    await publicar(page).click();
    const d = dialogo(page);
    await d.getByRole('checkbox').uncheck();
    await d.locator('#escala-pin').fill('246802');
    await d.getByRole('button', { name: 'Publicar', exact: true }).click();
    ok((await chega(main(page), ['Escala publicada:'], 8000)).ok && S.publicadas.length === 1 && S.publicadas[0].criarVagas === false, 'a resposta perdida: a tela confere no servidor e não publica de novo; as vagas desmarcadas');
    ok(erros.length === 0, `a resposta perdida: sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    // quem ainda não tem o PIN de aprovação cria ali mesmo
    const { ctx, page, erros, S } = await abrir(375, '/escala/montar?montagem=m0', { S: { montagens: { m0: pronta('m0', {}, { completa: true }) }, pin: { tipo: 'criar', frase: null } } });
    await chega(main(page), ['Nada está gravado ainda.'], 12000);
    await publicar(page).click();
    const d = dialogo(page);
    ok((await chega(d, ['Publicar pede o seu PIN de aprovação, e você ainda não criou.'])).ok && (await d.locator('#escala-pin').count()) === 0 && (await d.getByRole('checkbox').count()) === 0, 'sem o PIN: o convite no lugar do campo; sem buraco, sem a escolha das vagas');
    await medirTela(page, 375, 'publicar sem o PIN', '[role="dialog"], [role="alertdialog"]', 'sem-pin');
    await d.getByRole('button', { name: 'Criar o PIN de aprovação' }).click();
    const g = page.getByRole('dialog', { name: 'Criar o PIN de aprovação', exact: true });
    ok(await g.isVisible({ timeout: 4000 }).catch(() => false), 'e abre a gaveta de criar');
    await page.keyboard.press('Escape');
    ok((await chega(dialogo(page), ['você ainda não criou.'])).ok, 'fechar a gaveta volta ao diálogo');
    ok(erros.length === 0 && S.publicadas.length === 0, `sem o PIN: nada publicado, sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 4b. A escala que já existe (fase E3) ════════════════════════════════════════════════════════════════════════════
  {
    // "Resolver pelo Regem" traz o período: o dia que já passou vira amanhã
    const { ctx, page, erros, S } = await abrir(1280, `/escala/montar?de=${somarDias(HOJE, -3)}&ate=${somarDias(HOJE, 20)}`, { S: { escaladoAte: somarDias(HOJE, 60) } });
    await chega(main(page), ['Já há escala neste período'], 12000);
    const datas = async () => [await page.getByLabel('De', { exact: true }).inputValue(), await page.getByLabel('Até', { exact: true }).inputValue()].join(' ');
    ok((await datas()) === `${AMANHA} ${somarDias(HOJE, 20)}`, `o período do endereço, de amanhã em diante (${await datas()})`);
    await page.getByRole('button', { name: /^Usar de amanhã até o fim da escala/ }).click();
    ok((await datas()) === `${AMANHA} ${somarDias(HOJE, 60)}` && (await page.getByRole('button', { name: /^Usar de amanhã/ }).count()) === 0, `o atalho até o fim da escala, e ele some (${await datas()})`);
    // depois do fim da escala não há o que mudar: a escolha some e o pedido vai com o padrão
    await page.getByRole('radio', { name: /Refazer do zero/ }).check();
    await page.getByLabel('Até', { exact: true }).fill(somarDias(HOJE, 80));
    await page.getByLabel('De', { exact: true }).fill(somarDias(HOJE, 61));
    ok((await page.getByRole('radio').count()) === 0, 'num período ainda sem escala, a tela não pergunta o que fazer com ela');
    await page.getByLabel('De', { exact: true }).fill(AMANHA);
    await page.getByRole('button', { name: 'Montar a escala' }).click();
    await chega(main(page), ['Montando a escala…']);
    ok(S.posts[0]?.modo === 'do_zero' && S.posts[0]?.de === AMANHA, `refazer do zero sai no pedido (${JSON.stringify(S.posts[0])})`);
    S.montagens.m1 = { ...pronta('m1', {}, { completa: true, modo: 'do_zero' }), modo: 'do_zero' };
    ok((await chega(main(page), ['Refazendo do zero: 2 pessoas mudam, em 11 dias.'], 8000)).ok, 'a prévia diz que refez tudo e quanto muda');
    await page.getByRole('button', { name: 'Voltar à menor mudança' }).click();
    await chega(main(page), ['Montando a escala…']);
    ok(S.posts[1]?.modo === 'menor_mudanca', '"Voltar à menor mudança" monta de novo só com o necessário');

    // nada precisa mudar: não há o que publicar
    S.montagens.m2 = pronta('m2', {}, { completa: true, semMudanca: true });
    ok((await chega(main(page), ['Nada precisa mudar.', 'A escala que já existe fica como está.'], 8000)).ok && (await publicar(page).count()) === 0, 'nada precisa mudar: sem "Publicar"');
    await page.screenshot({ path: foto('escala-montar-nada-muda-1280.png'), fullPage: true });
    await page.getByRole('link', { name: 'Deixar como está' }).click();
    await page.waitForURL('**/escala', { timeout: 8000 }).catch(() => null);
    ok(/\/escala$/.test(page.url()), '"Deixar como está" volta à Escala sem gravar nada');
    ok(S.publicadas.length === 0, 'e nada foi publicado');
    semErros(erros, S, 'a escala que já existe');
    await ctx.close();
  }
  {
    // a preferência que ficou sem cumprir: a troca só quando a loja pede; sem gente e sem mudança, ainda dá para abrir as vagas
    const { ctx, page, erros, S } = await abrir(375, '/escala/montar?montagem=m0', { S: { montagens: { m0: pronta('m0', {}, { semMudanca: true }) } } });
    const r = await chega(main(page), ['Nada precisa mudar.', 'Deixar como está', 'A preferência fica sem cumprir desta vez.', 'Cumprir a preferência', 'Mexe em mais gente.'], 12000);
    ok(r.ok && (await publicar(page).isEnabled()), `a preferência que não cabe na menor mudança, com o "Publicar" para abrir as vagas (falta: ${r.faltam.join(' | ')})`);
    await medirTela(page, 375, 'a preferência que ficou sem cumprir', 'main', 'preferencia');
    await page.getByRole('button', { name: 'Ver a troca que cumpre' }).click();
    await chega(main(page), ['Montando a escala…']);
    ok(S.posts.length === 1 && S.posts[0].modo === 'preferencias' && S.posts[0].de === DE, `a troca é outra montagem, do mesmo período (${JSON.stringify(S.posts[0])})`);
    S.montagens.m1 = { ...pronta('m1', {}, { modo: 'preferencias' }), modo: 'preferencias' };
    ok((await chega(main(page), ['Cumprindo também as preferências: 2 pessoas mudam, em 11 dias.', 'Nem assim todas cabem'], 8000)).ok, 'a troca diz quanta gente muda e o que nem assim coube');
    ok((await page.getByRole('button', { name: 'Ver a troca que cumpre' }).count()) === 0, 'e não oferece a mesma troca de novo');
    semErros(erros, S, 'a troca que cumpre');
    await ctx.close();
  }
  for (const w of [375, 1280]) {
    // o turno sem gente, oferecido dali mesmo
    const { ctx, page, erros, S } = await abrir(w, '/escala/montar?montagem=m9', { S: { contratacao: true, montagens: { m9: montagem('m9', 'publicada', { publicacao: publicacao(2), publicadaEm: '2026-12-21T18:05:00.000Z', publicadaPorNome: 'Paulo Exemplo' }) } } });
    await chega(main(page), ['Turnos sem gente, abertos na Escala'], 12000);
    const botoes = page.getByRole('button', { name: /^Oferecer o turno de/ });
    await botoes.first().waitFor({ timeout: 8000 }).catch(() => null);
    ok((await botoes.count()) === 2, `${w}: quem convoca oferece cada turno dali mesmo (${await botoes.count()})`);
    await medirTela(page, w, 'os turnos para oferecer', 'main', 'oferecer');
    await botoes.first().click();
    const g = page.getByRole('dialog', { name: 'Oferecer aos intermitentes' });
    await chega(g, ['O aviso sai para 1 pessoa.'], 8000);
    await g.getByRole('button', { name: 'Oferecer o turno', exact: true }).click();
    await chega(g, ['Turno oferecido']);
    await g.getByRole('button', { name: 'Fechar', exact: true }).last().click();
    ok(JSON.stringify(S.oferecidos) === JSON.stringify([{ alocacaoId: 'v1' }]) && (await chega(main(page), ['Turno oferecido.', 'O aviso saiu para 1 pessoa'])).ok && (await botoes.count()) === 1, `${w}: oferecido uma vez, com o id da vaga; o outro segue para oferecer (${JSON.stringify(S.oferecidos)})`);
    semErros(erros, S, `${w}: oferecer o turno`);
    await ctx.close();
  }

  // ══ 5. A que não existe mais, a esperando, a falha, "Todas as lojas" e quem pode ═════════════════════════════════════
  {
    const { ctx, page, erros } = await abrir(1280, '/escala/montar?montagem=sumiu', { S: { ultima: { id: 'm7', de: DE, ate: ATE, situacao: 'pronta', criadoPorNome: 'Carla Exemplo', criadoEm: '2026-12-21T18:00:00.000Z' }, montagens: { m7: pronta('m7') } } });
    ok((await chega(page.locator('body'), ['Esta montagem não está mais guardada. Monte de novo.', 'Há uma montagem esperando ser publicada.', 'de Carla Exemplo'], 12000)).ok && !/montagem=/.test(page.url()), 'a montagem que saiu: o aviso, o formulário e a que espera');
    await page.getByRole('button', { name: 'Abrir', exact: true }).click();
    ok((await chega(main(page), ['Prévia ·'], 8000)).ok, '"Abrir" mostra a que espera ser publicada');
    ok(erros.length === 0, `a que saiu: sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    const { ctx, page, S } = await abrir(375, '/escala/montar', { S: { falhaPreparo: true } });
    ok((await chega(main(page).getByRole('alert'), ['Não deu para abrir a montagem agora.', 'Falha de exemplo'], 12000)).ok, 'a falha da leitura diz que não abriu');
    S.falhaPreparo = false;
    await page.getByRole('button', { name: 'Tentar de novo' }).click();
    ok((await chega(main(page), ['Quem entra (4 de 4)'])).ok, '"Tentar de novo" lê');
    await ctx.close();
    const t = await abrir(1280, '/escala/montar', { S: { todasAsLojas: true } });
    ok((await chega(main(t.page).getByRole('alert'), ['Escolha a loja no topo da tela'], 12000)).ok && !/Não deu para abrir/.test(await main(t.page).innerText()), '"Todas as lojas": a tela pede a loja');
    await t.ctx.close();
  }
  for (const [nome, token, entra] of [['o gerente', GERENTE, true], ['o gerente que só vê a escala', GERENTE_SO_VE, false], ['a supervisão', SUPERVISAO, false]]) {
    const { ctx, page } = await abrir(1280, '/escala/montar', { token });
    const r = await chega(main(page), [entra ? 'O que vai ser montado' : 'Montar a escala é do presidente e do gerente que pode criar escala.'], 12000);
    ok(r.ok, `${nome}: ${entra ? 'monta' : 'não monta, com o motivo'}`);
    await page.goto(`${base}/escala`);
    await page.getByRole('button', { name: entra ? 'Montar escala' : /Escala|Gerar|Hoje/ }).first().waitFor({ timeout: 12000 }).catch(() => null);
    ok((await page.getByRole('button', { name: 'Montar escala' }).count()) === (entra ? 1 : 0), `${nome}: o botão "Montar escala" na Escala ${entra ? 'aparece' : 'não aparece'}`);
    if (entra) {
      await page.getByRole('button', { name: 'Montar escala' }).click();
      await page.waitForURL('**/escala/montar', { timeout: 8000 }).catch(() => null);
      ok(/\/escala\/montar$/.test(page.url()), 'e leva à tela');
    }
    await ctx.close();
  }
}
