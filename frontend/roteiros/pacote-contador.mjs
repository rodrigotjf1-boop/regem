// Roteiro do pacote do contador (mig 631; protótipo `mockups/regem-pacote-do-contador.html`, PC-1 a PC-13), dos dois lados, contra o app buildado e com o servidor simulado
// de `pacote-contador-simulada.mjs`: cada resposta é a que a porta devolveu num banco de teste (ERR-1919), e o filtro que a simulação refaz é conferido contra o que o serviço
// gravou.
// - Financeiro › Pacote do contador: a porta desligada, com erro, lenta e em cada nível; o mês com o que falta, a soma, a venda por canal, as 11 partes, as situações, a
//   busca (uma leitura, não uma por letra) e quem recebe, tudo no servidor; cada gaveta; as vendas sem nota; "Como o contador vê"; "Baixar tudo";
// - mandar, com o "enviar" e o número e depois só com o PIN, pedir à gerência, cobrar, mandar outro link, responder e corrigir: o corpo exato, o foco no que vem primeiro, o
//   PIN errado, a prévia que mudou no meio, o que outra pessoa já fez, o toque duplo e a resposta que se perdeu (o segundo toque leva a MESMA chave);
// - a primeira vez, quem recebe, os ajustes e os meses mandados;
// - o gerente, com e sem a permissão "financeiro": nem na tela nem nas gavetas dele há valor, contato, quem recebe ou envio;
// - a página do escritório (`/k/<endereço>`), sem login: nada dos arquivos antes do código, o código, os arquivos, "Recebi", "Falta uma coisa", a página que fecha com a
//   pergunta pela metade, os links que não abrem e o contato novo; e nada dela em `localStorage`, `sessionStorage`, cookie ou endereço;
// - o papel avulso (mig 642), pela mesma página: nada dele antes do código, o texto só como texto, com as quebras de linha, "Recebi", e cada fim do link;
// - o layout: nas 16 larguras, com CADA gaveta e CADA diálogo aberto, nomes compridos e "R$ 11.234.567,89" (V45, ERR-2003); trocar de largura não fecha o diálogo (ERR-347);
//   em volta da largura em que a tabela vira cartões, 1 px por vez, nenhuma barra (ERR-2031).
// `ROTEIRO_SO=mandar,aPagina`: só esses blocos (para acertar uma tela).
import { isDeepStrictEqual } from 'node:util';
import { comALojaEscolhida, umaLinha } from './comum.mjs';
import { alerta, ate, avisou, chega, conferencias, dormir, espacos, focoEm, medir, relogioEm, semAvisos, sumiu } from './medidas.mjs';
import {
  AGORA, CENAS, CENTRO, CODIGO, DO_CONTATO, DO_PAPEL, ENDERECO, FRASE, GERENTE, GERENTE_DO_FINANCEIRO, MES, MILHOES, NOVEMBRO, OUTUBRO, P, PIN, PIN_ERRADO, PRESIDENTE, R, SUPERVISAO,
  comNomesEMilhoes, filtrar, ligarServidor, mesGravado, servidor, somarAjustes,
} from './pacote-contador-simulada.mjs';

const PORTA = 'GET /pacote-contador/disponivel';
const AJUSTES = '/pacote-contador/ajustes';
const DO_MES = `/pacote-contador/mes/${MES}`;
const DA_PAGINA = `/publico/pacote/${ENDERECO}`;
const SEM_REDE = 'Sem conexão com o servidor. Verifique a internet.';
const SEM_REGEM = 'Sem conexão com o Regem. Confira a internet e tente de novo.';
const MUDOU = R['recusa · o mês mudou'].corpo.message;
const CHAVE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FOTOS = [375, 1280];

// ── achar na tela ───────────────────────────────────────────────────────────────────────────────────
const escapado = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s');
const inteiro = (t) => new RegExp(`^${escapado(t)}$`);
const painel = (page, nome) => page.getByRole('dialog', { name: inteiro(nome) });
const quadro = (page, nome) => page.getByRole('region', { name: inteiro(nome) });
const botao = (onde, nome) => onde.getByRole('button', { name: inteiro(nome) });
const tela = (page) => page.locator('main');
const abaDoPacote = (page) => page.getByRole('group', { name: 'Partes do Financeiro', exact: true }).getByRole('button', { name: 'Pacote do contador', exact: true });
const parteDaTela = (page, nome) => page.getByRole('group', { name: 'Partes do pacote do contador', exact: true }).getByRole('button', { name: inteiro(nome) });
const situacoes = (page) => page.locator('main [role="group"][aria-label="Situação"] button');
const ficha = (page, nome) => situacoes(page).filter({ hasText: new RegExp(`^${escapado(nome)}\\s*\\d+$`) });
const contadas = async (page) => (await situacoes(page).allTextContents()).map(espacos).join('|');
const linhaDa = (page, acao) => tela(page).locator('tr, li').filter({ has: page.getByRole('button', { name: inteiro(acao) }) }).last();
/** O nome de cada botão, como o leitor de tela o diz. */
const osNomes = (loc) => loc.evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') ?? e.textContent).replace(/\s+/g, ' ').trim()));
/** Toca no botão e espera o diálogo ou a gaveta. */
async function dialogo(page, toque, titulo, onde = tela(page)) {
  await botao(onde, toque).first().click();
  const d = painel(page, titulo);
  await d.waitFor();
  return d;
}

// ── o que a tela mandou ─────────────────────────────────────────────────────────────────────────────
const leituras = (S) => S.pedidos.filter((p) => /^GET \/pacote-contador\/mes(\?|$)/.test(p));
const envios = (S, rota) => S.envios.filter((e) => e.rota === rota).map((e) => e.corpo);
const semChave = ({ chave: _chave, ...resto }) => resto;
/** O último envio da rota levou este corpo, com a chave do toque. Espera por ele. */
const levou = (S, rota, corpo) =>
  ate(() => {
    const c = envios(S, rota).at(-1);
    return CHAVE.test(c?.chave) && isDeepStrictEqual(semChave(c), corpo);
  });
/** O mesmo, nas portas que conferem a versão e não levam chave. */
const levouSemChave = (S, rota, corpo) => ate(() => isDeepStrictEqual(envios(S, rota).at(-1), corpo));
const mostrar = (x) => umaLinha(JSON.stringify(x) ?? 'nada', 260);

// ── o que a tela escreve ────────────────────────────────────────────────────────────────────────────
const CUIDA = { fiscal: 'fiscal', folha: 'folha', tudo: 'fiscal e folha' };
const SITUACAO = { falta: 'Falta alguma coisa', mudou: 'Mudou depois', pronta: 'Prontas', mandada: 'Mandadas', recebida: 'Recebidas', desligada: 'Ainda não ligadas' };
const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const RELOGIO = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** "segunda, 04/01, às 09:00", com o ano quando não é o de hoje. */
function quando(iso) {
  const p = Object.fromEntries(RELOGIO.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  const semana = DIAS[new Date(`${p.year}-${p.month}-${p.day}T12:00:00Z`).getUTCDay()];
  return `${semana}, ${p.day}/${p.month}${p.year === '2027' ? '' : `/${p.year}`}, às ${p.hour}:${p.minute}`;
}
const soODia = (iso) => quando(iso).split(', às ')[0];
const reais = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const quantos = (n, um, varios) => `${n.toLocaleString('pt-BR')} ${n === 1 ? um : varios}`;
const primeiro = (nome) => nome.split(' ')[0];

const asMudancas = (x) => [x.oQue, x.antes ?? 'Não estava no pacote', x.depois ?? 'Não está mais', x.efeito];
const asFaixas = (faixas) => faixas.flatMap((f) => [f.titulo, f.texto, ...(f.lista ?? []).map((x) => `${x.nome}. ${x.texto}.`)]);
/** O que falta já está dito: na lista do ponto, ou no alto, quando é uma coisa só. */
const jaDisse = (v) => v.secoes.some((s) => s.titulo === 'O que falta') || (v.faltas.length === 1 && v.faltas[0].onde?.rota === v.acao?.onde.rota);
const daParte = (v) => [
  v.sub, v.topo.titulo, v.topo.texto, ...v.mudou.flatMap(asMudancas),
  ...(jaDisse(v) ? [] : v.faltas.flatMap((x) => [`${x.texto}.`, x.onde?.texto])),
  ...v.secoes.flatMap((s) => [s.titulo, s.texto, ...s.linhas.flatMap((x) => [x.rotulo, x.detalhe, x.centavos === null ? x.valor : reais(x.centavos), x.marca?.texto])]),
  ...v.arquivos.flatMap((a) => [a.nome, a.detalhe]),
  v.acao && v.id !== 'emitidas' && `${v.acao.texto}, em ${v.acao.onde.texto}.`,
];
const daPagina = (p) => [
  ...asFaixas(p.faixas), ...p.correcoes.flatMap((c) => c.linhas.flatMap(asMudancas)), ...p.arquivos.flatMap((a) => [a.parte, a.nome, a.detalhe]),
  ...p.perguntas.flatMap((q) => [q.texto, q.resposta ? `A loja respondeu: ${q.resposta}` : 'A loja ainda não respondeu.']),
  ...p.partes.filter((x) => x.faltas.length).map((x) => `${x.nome}. ${x.faltas.join('. ')}.`), ...p.avisos, p.naoVao,
];
const daSoma = (s) => [
  'Venda no Regem', reais(s.venda.centavos), quantos(s.venda.quantos, 'venda', 'vendas'),
  ...(s.notas ? ['Notas autorizadas', reais(s.notas.centavos), quantos(s.notas.quantos, 'nota', 'notas'), 'Vendas sem nota', reais(s.semNota.centavos)] : ['A emissão de notas não está ligada, e não há com o que comparar a venda.']),
  'Formas de pagamento', reais(s.formas.centavos), s.formas.bate ? 'Bate com a venda' : `Não bate com a venda: ${reais(Math.abs(s.formas.diferenca))} a ${s.formas.diferenca < 0 ? 'menos' : 'mais'}`,
  s.taxaDeServico > 0 && `A taxa de serviço, de ${reais(s.taxaDeServico)}, vai em linha à parte.`,
];
const dosCanais = (s) =>
  s.canais.flatMap((c) => [
    c.nome, reais(c.venda.centavos), quantos(c.venda.quantos, 'venda', 'vendas'),
    s.notas && c.semNota.quantos > 0 && `${c.semNota.quantos.toLocaleString('pt-BR')} sem nota, ${reais(c.semNota.centavos)}`,
    c.diferencaDoRecebido !== 0 && `recebido: ${reais(Math.abs(c.diferencaDoRecebido))} a ${c.diferencaDoRecebido < 0 ? 'menos' : 'mais'}`,
  ]);
const deQuemRecebeu = (m) => [
  `Mandado por ${m.por}.`,
  ...m.pessoas.flatMap((p) => [
    `${p.nome}, ${CUIDA[p.cuida]}`, p.espera === 'correcao' ? 'Falta confirmar a correção' : p.confirmouEm ? 'Confirmou' : 'Falta confirmar',
    p.abriu ? `${p.abriu.vezes === 1 ? '1 vez' : `${p.abriu.vezes} vezes, a última`} em ${quando(p.abriu.em)}` : 'Ainda não', p.confirmouEm && `Em ${quando(p.confirmouEm)}`,
    p.link.frase, p.link.recado, p.cobrar?.porque, `Mandar outro link a ${primeiro(p.nome)}`,
  ]),
  m.faltaMandar.length > 0 && `Ainda não recebeu: ${m.faltaMandar.map((p) => p.nome).join(', ')}. O contato foi conferido depois do envio.`,
];
const doMesMandado = (v) => [
  v.sub, v.topo.titulo, v.topo.texto, ...v.quem.flatMap((q) => [`${q.nome}, ${CUIDA[q.cuida]}`, q.confirmou ? 'Confirmou' : 'Falta confirmar', q.frase, q.dica, `Recebeu ${q.recebeu}.`]),
  ...v.correcoes.flatMap((c) => [...c.linhas.flatMap(asMudancas), c.frase]), ...v.partes.map((p) => `${p.nome}. ${p.vai.join('. ')}.`), v.copia.semArquivo, ...v.trilha.map((t) => t.frase),
];

// ── a simulação responde como o serviço ─────────────────────────────────────────────────────────────
async function aSimulacao({ ok }) {
  for (const [quem, m, gravados] of [['do presidente', mesGravado('falta'), R['filtros do mês']], ['do gerente', mesGravado('falta', true), R['filtros do gerente']]]) {
    ok(isDeepStrictEqual({ ...m, ...filtrar(m.partes) }, m), `simulação: sem filtro, o mês ${quem} é o gravado`);
    for (const [consulta, r] of Object.entries(gravados)) {
      const refeito = { ...m, ...filtrar(m.partes, Object.fromEntries(new URLSearchParams(consulta))), lidoEm: r.lidoEm };
      ok(isDeepStrictEqual(refeito, r), `simulação: "${consulta}" filtra e conta como o serviço, no mês ${quem}`);
    }
  }
  ok(isDeepStrictEqual(R['página · de volta'], { tipo: 'mes', estado: 'aberta', pagina: R['página · aberta'].pagina }), 'simulação: reler a página aberta devolve a mesma página');
  ok(isDeepStrictEqual(P['papel · de volta'], { tipo: 'avulso', estado: 'aberta', papel: P['papel · aberta'].papel }), 'simulação: reler o papel aberto devolve o mesmo papel');
  ok(isDeepStrictEqual(somarAjustes(R.ajustes.ajustes, { versao: 0, validade: 3, cobranca: '5' }), R['feito · ajustes']), 'simulação: os ajustes somados são os que o serviço devolveu');
}

// ── a porta ─────────────────────────────────────────────────────────────────────────────────────────
async function aPorta({ abrir, fim, ok, diz }) {
  const DE_SEMPRE = ['Conta de luz'];
  const { faixas } = mesGravado('falta');
  const semPorta = [
    ['desligada', { disponivel: { disponivel: false } }], ['com uma resposta fora do formato', { disponivel: [] }],
    ['sem a rota', { falhas: [{ rota: PORTA, status: 404, corpo: { message: 'Cannot GET' } }] }],
    ['recusada pelo servidor', { falhas: [{ rota: PORTA, status: 409, corpo: { message: 'Só na nuvem.', code: 'PACOTE_INDISPONIVEL' } }] }],
  ];
  for (const [como, campos] of semPorta) {
    const a = await abrir(1280, { caminho: '/financeiro', espera: null, S: servidor(campos) });
    await diz(tela(a.page), DE_SEMPRE, `porta ${como}: o Financeiro é o de sempre`);
    ok((await a.page.getByText('Pacote do contador').count()) === 0, `porta ${como}: nada do pacote na tela`);
    ok(a.S.pedidos.join() === PORTA, `porta ${como}: pergunta uma vez, e nada mais — ${a.S.pedidos.join(' | ')}`);
    await fim(a, `porta ${como}`);
  }
  let a = await abrir(1280, { caminho: '/financeiro?pacote=meses', espera: null, S: servidor({ disponivel: { disponivel: false } }) });
  await diz(tela(a.page), DE_SEMPRE, 'porta desligada: o link que abriria o pacote leva a "A pagar"');
  await fim(a, 'porta desligada, pelo link');

  a = await abrir(1280, { caminho: '/financeiro', espera: null, S: servidor({ falhas: [{ rota: PORTA, status: 500 }] }) });
  await abaDoPacote(a.page).click();
  await diz(tela(a.page), ['Não consegui abrir o pacote do contador agora.'], 'porta com erro: a aba aparece e diz que não abriu');
  await botao(tela(a.page), 'Tentar de novo').click();
  await diz(tela(a.page), [faixas[0].titulo], 'porta com erro: "Tentar de novo" abre o mês');
  await fim(a, 'porta com erro');

  a = await abrir(1280, { espera: null, S: servidor({ atrasos: { [PORTA]: 1500 } }) });
  await diz(tela(a.page), ['Abrindo o pacote do contador…'], 'porta lenta: a tela diz que está abrindo');
  await diz(tela(a.page), [faixas[0].titulo], 'porta lenta: e abre em seguida');
  await fim(a, 'porta lenta');

  a = await abrir(1280, { token: SUPERVISAO, espera: null, S: servidor({ nivel: 'supervisao' }) });
  await diz(tela(a.page), DE_SEMPRE, 'supervisão: com a permissão "financeiro", vê as contas');
  ok(!a.S.pedidos.length && (await a.page.getByText('Pacote do contador').count()) === 0, `supervisão: o pacote não é dela, e a tela nem pergunta — ${a.S.pedidos.join(' | ')}`);
  await fim(a, 'supervisão');

  for (const [parte, espera] of [['meses', '#pacote-meses'], ['ajustes', '#pacote-ajustes-titulo']]) {
    const b = await abrir(1280, { caminho: `/financeiro?pacote=${parte}`, espera, S: servidor({ cena: 'pronto' }) });
    await parteDaTela(b.page, 'O pacote do mês').click();
    await b.page.waitForSelector('#pacote-partes');
    ok(new URL(b.page.url()).search === '', `o link "?pacote=${parte}" abre direto na parte, e o endereço se limpa ao sair dela — ${b.page.url()}`);
    await fim(b, `o link ${parte}`);
  }
}

// ── o mês do presidente ─────────────────────────────────────────────────────────────────────────────
async function oMes({ abrir, fim, ok, diz }) {
  const m = mesGravado('falta');
  for (const w of [1280, 375]) {
    const a = await abrir(w);
    const { page, S } = a;
    const r = `${w}px o mês`;
    ok(leituras(S).join() === 'GET /pacote-contador/mes', `${r}: a primeira leitura é uma só, sem consulta — ${leituras(S).join(' | ')}`);
    await diz(tela(page), [m.topo, ...asFaixas(m.faixas)], `${r}: a empresa inteira e o que falta em cada parte`);
    await diz(quadro(page, 'A soma bate?'), daSoma(m.soma), `${r}: a venda, a nota e o recebimento, com o que não bate`);
    await diz(quadro(page, 'A venda de dezembro, por canal'), ['Da empresa inteira, sem a taxa de serviço.', ...dosCanais(m.soma)], `${r}: a venda de cada canal`);
    ok(espacos(await page.locator('#pacote-partes + p').textContent()) === '11 partes', `${r}: o título conta as 11 partes`);
    const nomes = await osNomes(tela(page).getByRole('button', { name: /^Abrir: / }));
    ok(isDeepStrictEqual(nomes, m.partes.map((p) => `Abrir: ${p.nome}`)), `${r}: na ordem do servidor — ${nomes.join(' | ')}`);
    const faltou = [];
    for (const p of m.partes) {
      const v = await chega(linhaDa(page, `Abrir: ${p.nome}`), [p.nome, ...p.vai, p.rotulo, p.porque, ...p.para.map((q) => `${q.nome}, ${CUIDA[q.cuida]}`)].filter(Boolean), 2000);
      if (!v.ok) faltou.push(`${p.nome}: ${v.faltam.join(', ')}`);
    }
    ok(!faltou.length, `${r}: cada linha com o que vai, a situação, o motivo e quem recebe — ${faltou.join(' | ')}`);
    const esperadas = [`Todas ${m.contagens.todas}`, ...Object.entries(SITUACAO).flatMap(([s, nome]) => (m.contagens[s] ? [`${nome} ${m.contagens[s]}`] : []))].join('|');
    ok((await contadas(page)) === esperadas, `${r}: as situações contadas, sem a que não tem nenhuma — ${await contadas(page)}`);
    ok(isDeepStrictEqual(await osNomes(page.getByRole('group', { name: 'Partes do pacote do contador', exact: true }).getByRole('button')), ['Dezembro de 2026', 'Meses mandados', 'Ajustes']), `${r}: as três partes, a primeira com o nome do mês`);

    // a situação, a busca e quem recebe vão ao servidor
    await ficha(page, 'Prontas').click();
    ok(await ate(() => leituras(S).at(-1) === 'GET /pacote-contador/mes?situacao=pronta'), `${r}: a situação vai ao servidor — ${leituras(S).at(-1)}`);
    ok(await ate(async () => (await tela(page).getByRole('button', { name: /^Abrir: / }).count()) === m.contagens.pronta), `${r}: ficam as ${m.contagens.pronta} prontas`);
    ok(espacos(await page.locator('#pacote-partes + p').textContent()) === `${m.contagens.pronta} de 11 partes` && (await ficha(page, 'Prontas').getAttribute('aria-pressed')) === 'true', `${r}: a escolhida fica marcada, e o título conta quantas de quantas`);
    await ficha(page, 'Prontas').click();
    ok(await ate(() => leituras(S).at(-1) === 'GET /pacote-contador/mes'), `${r}: tocar de novo volta a todas`);
    const antes = leituras(S).length;
    await page.locator('#pacote-busca').pressSequentially('notas', { delay: 40 });
    ok(await ate(() => leituras(S).at(-1) === 'GET /pacote-contador/mes?busca=notas'), `${r}: a busca vai ao servidor — ${leituras(S).at(-1)}`);
    ok(leituras(S).length === antes + 1, `${r}: uma leitura para a palavra, não uma por letra — ${leituras(S).slice(antes).join(' | ')}`);
    await page.locator('#pacote-lado').selectOption('folha');
    ok(await ate(() => leituras(S).at(-1) === 'GET /pacote-contador/mes?busca=notas&lado=folha'), `${r}: quem recebe se soma à busca — ${leituras(S).at(-1)}`);
    await diz(tela(page), ['Nada com esse filtro', 'Mude a busca, a situação ou quem recebe.'], `${r}: sem nada para mostrar, a tela diz o que mudar`);
    await botao(tela(page), 'Limpar filtros').click();
    ok(await ate(async () => (await tela(page).getByRole('button', { name: /^Abrir: / }).count()) === 11), `${r}: "Limpar filtros" traz as 11 de volta`);
    ok((await page.locator('#pacote-busca').inputValue()) === '' && (await page.locator('#pacote-lado').inputValue()) === '', `${r}: com a busca e a escolha em branco`);
    ok(isDeepStrictEqual((await page.locator('#pacote-lado option').allTextContents()).map(espacos), ['Para todos do escritório', 'Rita Moraes, fiscal', 'Paulo Siqueira, folha']), `${r}: quem recebe, pelo nome e pelo que cuida`);
    await fim(a, r);
  }
}

/** Abre cada parte pela lista, confere tudo o que o servidor mandou e o botão do pé, e fecha com o Esc. */
async function conferirPartes({ ok, diz }, page, partes, rotulo, { gerente = false } = {}) {
  for (const v of Object.values(partes)) {
    const g = await dialogo(page, `Abrir: ${v.nome}`, v.nome);
    await diz(g, daParte(v), `${rotulo}, ${v.nome}: o que falta, a conta e os arquivos`);
    const pe = g.getByRole(v.acao && (v.id !== 'emitidas' || gerente) && v.situacao !== 'mudou' ? 'link' : 'button', { name: inteiro(v.situacao === 'mudou' && !gerente ? 'Mandar a correção' : (v.acao?.texto ?? 'Fechar')) }).last();
    const rota = v.acao && (v.id !== 'emitidas' || gerente) && v.situacao !== 'mudou' ? v.acao.onde.rota : null;
    ok((await pe.isVisible()) && (rota === null || (await pe.getAttribute('href')) === rota), `${rotulo}, ${v.nome}: o pé leva aonde se resolve — ${v.acao?.texto ?? 'só fechar'} ${rota ?? ''}`);
    await page.keyboard.press('Escape');
    ok(await sumiu(g), `${rotulo}, ${v.nome}: o Esc fecha`);
  }
}

async function asGavetas(C) {
  const { abrir, fim, ok, diz } = C;
  for (const cena of ['falta', 'mandado', 'recebido', 'pronto']) {
    const a = await abrir(1280, { S: servidor({ cena }) });
    await conferirPartes(C, a.page, R[CENAS[cena].partes], `gavetas, ${cena}`);
    await fim(a, `gavetas, ${cena}`);
  }

  // as vendas sem nota, pela soma e pela gaveta das notas emitidas
  const v = R['sem nota · com falta'];
  let a = await abrir(1280, { S: servidor({ paginas: 3 }) });
  let g = await dialogo(a.page, 'Ver quais vendas estão sem nota', v.titulo);
  await diz(g, [v.topo.titulo, v.topo.texto, ...v.grupos.flatMap((x) => [x.motivo, x.loja, reais(x.centavos), x.fazer])], 'sem nota: por que cada uma ficou sem, em qual loja, quanto soma e o que fazer');
  await diz(g, v.vendas.flatMap((x) => [quando(x.em), `${x.loja}, ${x.canal}`, x.motivo, reais(x.centavos)]), 'sem nota: e uma a uma');
  ok((await g.getByRole('link', { name: 'Abrir em Notas fiscais', exact: true }).getAttribute('href')) === '/notas', 'sem nota: "Abrir em Notas fiscais" leva à tela das notas');
  const paginas = g.getByRole('navigation', { name: 'Páginas das vendas sem nota', exact: true });
  await diz(paginas, ['Página 1 de 3'], 'sem nota: em páginas, quando são muitas');
  await botao(paginas, 'Próxima').click();
  await diz(paginas, ['Página 2 de 3'], 'sem nota: a página seguinte');
  ok(a.S.pedidos.at(-1) === `GET ${DO_MES}/sem-nota?pagina=2`, `sem nota: a página vem do servidor — ${a.S.pedidos.at(-1)}`);
  await a.page.keyboard.press('Escape');
  g = await dialogo(a.page, 'Abrir: Notas emitidas', 'Notas emitidas');
  await botao(g, R['partes · com falta'].emitidas.acao.texto).click();
  ok((await painel(a.page, v.titulo).waitFor().then(() => true, () => false)) && (await ate(async () => (await a.page.getByRole('dialog').count()) === 1)), 'sem nota: pela gaveta das notas emitidas, que se fecha');
  await fim(a, 'sem nota');

  // "Ver como o contador vê": a página de cada pessoa, sem nada que se baixe ou confirme
  for (const [cena, resposta] of [['falta', 'como vê · com falta'], ['mandado', 'como vê · mandado']]) {
    a = await abrir(1280, { S: servidor({ cena }) });
    g = await dialogo(a.page, 'Ver como o contador vê', 'Como o contador vê');
    await diz(g, [R[resposta].rita.topo, ...daPagina(R[resposta].rita)], `como o contador vê, ${cena}: a página de Rita`);
    await g.locator('#pacote-quem-abre').selectOption({ label: 'Paulo Siqueira, folha' });
    await diz(g, [R[resposta].paulo.topo, ...daPagina(R[resposta].paulo)], `como o contador vê, ${cena}: a de Paulo`);
    const deRita = R[resposta].rita.arquivos.map((x) => x.nome).filter((n) => !R[resposta].paulo.arquivos.some((x) => x.nome === n));
    const t = espacos(await g.textContent());
    ok(deRita.length > 0 && deRita.every((n) => !t.includes(n)), `como o contador vê, ${cena}: os arquivos de Rita não aparecem na de Paulo`);
    ok(isDeepStrictEqual(await osNomes(g.getByRole('button')), ['Fechar', 'Fechar']), `como o contador vê, ${cena}: daqui nada se baixa nem se confirma`);
    await fim(a, `como o contador vê, ${cena}`);
  }

  // "Baixar tudo", só antes do envio
  a = await abrir(1280);
  const [baixou] = await Promise.all([a.page.waitForEvent('download'), botao(tela(a.page), 'Baixar tudo').click()]);
  ok(baixou.suggestedFilename() === 'pacote-de-dezembro.zip' && (await avisou(a.page, 'Pacote baixado, com uma pasta por loja.')), `baixar tudo: o arquivo com o nome que o servidor deu — ${baixou.suggestedFilename()}`);
  a.S.falhas.push({ rota: `GET ${DO_MES}/baixar`, status: 500 });
  await botao(tela(a.page), 'Baixar tudo').click();
  ok(await avisou(a.page, 'Não consegui montar o arquivo agora. Tente de novo.'), 'baixar tudo: a falha é dita, e o botão continua lá');
  await fim(a, 'baixar tudo');
}

// ── mandar ──────────────────────────────────────────────────────────────────────────────────────────
async function mandar({ abrir, fim, ok, diz }) {
  const rota = `POST ${DO_MES}/mandar`;
  const TITULO = 'Mandar dezembro à contabilidade?';
  const { envio } = mesGravado('falta');
  const agora = R['recusa · o mês mudou'].corpo.details.agora;
  let a = await abrir(1280);
  let { page, S } = a;
  let d = await dialogo(page, 'Mandar assim mesmo', TITULO);
  const enviar = d.locator('#pacote-enviar');
  const pin = d.locator('#pacote-pin');
  const oBotao = botao(d, 'Mandar');
  ok(await focoEm(page, 'pacote-enviar'), 'mandar: com um texto antes do PIN, o foco começa no texto');
  await diz(d, [
    ...envio.pessoas.flatMap((p) => [p.nome, p.frase, `Contato conferido em ${soODia(p.conferidoEm)}`]), 'O link vale até', envio.valeAte.escrito, envio.falta.titulo, ...envio.falta.lista.map((x) => `${x.nome}. ${x.texto}.`),
    'Ainda não vai pelo Regem: gorjeta.', envio.dica, 'Para mandar, digite "enviar 10"', 'Só neste primeiro envio: são 10 partes. Os próximos pedem só o PIN.', FRASE,
  ], 'mandar: a quem, o quê, até quando, o que falta e o que não vai, antes de pedir o PIN');
  await enviar.fill('enviar 9');
  await pin.fill(PIN);
  ok(await oBotao.isDisabled(), 'mandar: "enviar 9" não liga o botão');
  await pin.press('Enter');
  await dormir(300);
  ok(!envios(S, rota).length, 'mandar: nem o Enter manda com o número errado');
  const ESCRITO = 'Enviar  10 ';
  await enviar.fill(ESCRITO);
  ok(await ate(() => oBotao.isEnabled()), 'mandar: maiúscula e espaço a mais não atrapalham');

  await pin.fill(PIN_ERRADO);
  await oBotao.click();
  await diz(d, [R['recusa · PIN errado'].corpo.message], 'mandar: o PIN errado é dito no campo, com quantas tentativas restam');
  ok((await focoEm(page, 'pacote-pin')) && (await ate(async () => (await pin.inputValue()) === '')) && (await enviar.inputValue()) === ESCRITO, 'mandar: o PIN se apaga, o texto fica e o foco volta ao PIN');

  S.falhas.push({ rota, ...R['recusa · número diferente'] });
  await pin.fill(PIN);
  await oBotao.click();
  await diz(d, [R['recusa · número diferente'].corpo.message], 'mandar: o número que o servidor não reconhece é dito no diálogo');

  S.mudouNoMeio = true;
  await pin.fill(PIN);
  await oBotao.click();
  await diz(d, [MUDOU, agora.envio.dica], 'mandar: o mês mudou no meio, e o diálogo continua aberto com a prévia de agora');
  ok(envio.dica !== agora.envio.dica && (await chega(quadro(page, 'A soma bate?'), [reais(agora.soma.venda.centavos)])).ok && (await enviar.inputValue()) === ESCRITO, 'mandar: a tela de baixo também passa a mostrar o mês de agora, e o que a pessoa escreveu fica');

  S.falhas.push({ rota, semRede: true, aplica: true });
  await pin.fill(PIN);
  await oBotao.click();
  await diz(d, [SEM_REDE], 'mandar: a resposta se perdeu, e o diálogo continua aberto');
  await pin.fill(PIN);
  await oBotao.click();
  ok((await avisou(page, R['feito · mandado'].frase)) && (await sumiu(d)), 'mandar: o segundo toque recebe a resposta do primeiro');
  const corpos = envios(S, rota);
  ok(corpos.length === 5 && CHAVE.test(corpos[0].chave) && new Set(corpos.map((c) => c.chave)).size === 1 && S.repetidos === 1, `mandar: a MESMA chave em todos os toques deste diálogo, e o servidor reconheceu o repetido — ${corpos.length} envios`);
  ok(isDeepStrictEqual(semChave(corpos.at(-1)), { versao: agora.envio.versao, pin: PIN, confirmacao: ESCRITO }), `mandar: com a versão que estava na tela, o PIN e o que a pessoa escreveu — ${mostrar(corpos.at(-1))}`);
  await diz(tela(page), asFaixas(mesGravado('mandado').faixas), 'mandar: a tela passa a dizer quando foi e quem falta abrir');
  await fim(a, 'mandar');

  a = await abrir(1280, { S: servidor({ atrasos: { [rota]: 700 } }) });
  ({ page, S } = a);
  d = await dialogo(page, 'Mandar assim mesmo', TITULO);
  await d.locator('#pacote-enviar').fill('enviar 10');
  await d.locator('#pacote-pin').fill(PIN);
  await botao(d, 'Mandar').dblclick();
  await sumiu(d, 8000);
  ok(envios(S, rota).length === 1, `mandar: dois toques seguidos mandam uma vez só — ${envios(S, rota).length}`);
  await fim(a, 'mandar, dois toques');

  a = await abrir(1280, { S: servidor({ jaMandaram: true }) });
  ({ page, S } = a);
  d = await dialogo(page, 'Mandar assim mesmo', TITULO);
  await d.locator('#pacote-enviar').fill('enviar 10');
  await d.locator('#pacote-pin').fill(PIN);
  await d.locator('#pacote-pin').press('Enter');
  ok((await avisou(page, R['recusa · já mandado'].corpo.message)) && (await sumiu(d)), 'mandar: outra pessoa já mandou, a tela diz quem e quando, e o diálogo se fecha');
  await diz(tela(page), asFaixas(mesGravado('mandado').faixas), 'mandar: e mostra o mês como ele está');
  await fim(a, 'mandar, já mandado');

  // sem o PIN criado, e com a leitura dele falhando
  const semPin = structuredClone(R.ajustes);
  semPin.pin = { tipo: 'criar' };
  a = await abrir(1280, { S: servidor({ ajustes: semPin }) });
  ({ page } = a);
  d = await dialogo(page, 'Mandar assim mesmo', TITULO);
  await d.locator('#pacote-enviar').fill('enviar 10');
  await diz(d, ['Mandar o pacote pede o seu PIN de aprovação, e você ainda não criou.'], 'sem o PIN criado: o diálogo diz o que falta');
  await botao(d, 'Criar o PIN de aprovação').click();
  await painel(page, 'Criar o PIN de aprovação').waitFor();
  await page.keyboard.press('Escape');
  await d.waitFor();
  ok((await d.locator('#pacote-enviar').inputValue()) === 'enviar 10', 'sem o PIN criado: a gaveta de criar abre daqui, e fechar volta ao diálogo com o que já estava escrito');
  await fim(a, 'sem o PIN criado');

  a = await abrir(1280, { S: servidor({ falhas: [{ rota: `GET ${AJUSTES}`, status: 500 }] }) });
  d = await dialogo(a.page, 'Mandar assim mesmo', TITULO);
  await diz(d, ['Não consegui abrir a autorização agora.'], 'o PIN não leu: o diálogo diz');
  await botao(d, 'Tentar de novo').click();
  await d.locator('#pacote-pin').waitFor();
  ok(await focoEm(a.page, 'pacote-enviar') || (await d.locator('#pacote-pin').isVisible()), 'o PIN não leu: "Tentar de novo" traz o campo');
  await fim(a, 'o PIN não leu');
}

/** Depois do primeiro mês, só o PIN: ele é a primeira coisa que o diálogo pede. */
async function soComOPin({ abrir, fim, ok, diz }) {
  const rota = `POST ${DO_MES}/mandar`;
  const { envio, faixas } = mesGravado('pronto');
  const a = await abrir(1280, { S: servidor({ cena: 'pronto' }) });
  const { page, S } = a;
  await diz(tela(page), asFaixas(faixas), 'mês pronto: o alto diz que está completo, e até quando');
  ok((await botao(tela(page), 'Mandar assim mesmo').count()) === 0 && (await botao(tela(page), 'Pedir à gerência').count()) === 0, 'mês pronto: não há o que pedir à gerência');
  const d = await dialogo(page, 'Mandar com o PIN', 'Mandar dezembro à contabilidade?');
  ok(await focoEm(page, 'pacote-pin'), 'mês pronto: o PIN é a primeira coisa, e o foco vai a ele');
  ok((await d.locator('#pacote-enviar').count()) === 0, 'mês pronto: sem o "enviar" e o número');
  await d.locator('#pacote-pin').pressSequentially(PIN);
  await page.keyboard.press('Enter');
  ok(await levou(S, rota, { versao: envio.versao, pin: PIN }), `mês pronto: o Enter manda, sem a confirmação escrita — ${mostrar(envios(S, rota).at(-1))}`);
  ok((await avisou(page, R['feito · mandado sem o número'].frase)) && (await sumiu(d)), 'mês pronto: mandado');
  await fim(a, 'mês pronto');
}

async function pedirAGerencia({ abrir, fim, ok, diz }) {
  const rota = `POST ${DO_MES}/pedir`;
  const { pedir } = mesGravado('falta');
  const a = await abrir(1280);
  const { page, S } = a;
  const itens = pedir.para.flatMap((l) => [`${l.gerentes.map((g) => g.nome).join(', ')}, ${l.loja}`, ...l.itens.map((x) => `${x}.`)]);
  let d = await dialogo(page, 'Pedir à gerência', 'Pedir à gerência o que falta?');
  await diz(d, [...itens, pedir.comVoce, 'A lista fica na tela do pacote de cada gerente. Quem ligou o WhatsApp ao Mister recebe também lá, se o aviso estiver ligado.'], 'pedir: a quem, o quê, o que fica com o presidente e que a lista não vai ao celular');
  await botao(d, 'Pedir').click();
  ok((await levou(S, rota, {})) && (await avisou(page, R['feito · pedido à gerência'].frase)) && (await sumiu(d)), `pedir: registrado — ${mostrar(envios(S, rota).at(-1))}`);
  d = await dialogo(page, 'Pedir à gerência', 'Pedir à gerência o que falta?');
  await diz(d, mesGravado('pedido').pedir.para.map((l) => `Já pedido em ${quando(l.pedidoEm)}.`), 'pedir: abrindo de novo, o diálogo diz quando já foi pedido');
  await fim(a, 'pedir à gerência');
}

// ── depois do envio ─────────────────────────────────────────────────────────────────────────────────
async function depoisDoEnvio({ abrir, fim, ok, diz }) {
  for (const cena of ['mandado', 'pergunta', 'faltaUm', 'cobrado', 'recebido', 'corrigido', 'avisos', 'todosReceberam']) {
    const m = mesGravado(cena);
    const a = await abrir(1280, { S: servidor({ cena }) });
    const r = `depois do envio, ${cena}`;
    await diz(tela(a.page), [...m.avisos.flatMap((x) => [x.titulo, x.texto]), ...asFaixas(m.faixas)], `${r}: os avisos e quando foi`);
    await diz(quadro(a.page, 'Quem recebeu'), deQuemRecebeu(m.mandado).filter(Boolean), `${r}: em que pé está cada pessoa`);
    const cobrar = await osNomes(tela(a.page).getByRole('button', { name: /^Cobrar / }));
    ok(isDeepStrictEqual(cobrar, m.mandado.pessoas.filter((p) => p.cobrar?.pode).map((p) => `Cobrar ${primeiro(p.nome)}`)), `${r}: só se cobra quem falta e ainda não foi cobrado hoje — ${cobrar.join(', ') || 'ninguém'}`);
    ok((await botao(tela(a.page), 'Baixar tudo').count()) === 0 && (await tela(a.page).getByRole('button', { name: /^Mandar (assim mesmo|com o PIN)$/ }).count()) === 0, `${r}: não se manda o mês de novo`);
    await fim(a, r);
  }

  // a pergunta do escritório
  const [pergunta] = mesGravado('pergunta').perguntas;
  const daPergunta = `POST ${DO_MES}/perguntas/${pergunta.id}/responder`;
  const RESPOSTA = 'Está na relação das notas de compra, na segunda folha.';
  let a = await abrir(1280, { S: servidor({ cena: 'pergunta' }) });
  let d = await dialogo(a.page, 'Responder a Rita Moraes', 'Responder a Rita');
  ok(await focoEm(a.page, 'pacote-resposta'), 'responder: o foco começa na resposta');
  await diz(d, [`Rita Moraes, em ${quando(pergunta.em)}`, pergunta.texto, 'Aparece na página de Rita. Não vai por e-mail.'], 'responder: a pergunta fica à vista, e a tela diz onde a resposta aparece');
  ok(await botao(d, 'Responder').isDisabled(), 'responder: sem texto, não responde');
  await d.locator('#pacote-resposta').pressSequentially(RESPOSTA);
  await botao(d, 'Responder').click();
  ok(await levouSemChave(a.S, daPergunta, { versao: pergunta.versao, texto: RESPOSTA }), `responder: com a versão da pergunta — ${mostrar(envios(a.S, daPergunta).at(-1))}`);
  ok((await avisou(a.page, R['feito · resposta'].frase)) && (await sumiu(d)), 'responder: a frase do servidor diz até quando ela lê');
  const [respondida] = mesGravado('faltaUm').perguntas;
  await diz(quadro(a.page, 'O que o escritório escreveu'), [pergunta.texto, `${respondida.respondidaPor} respondeu em ${quando(respondida.respondidaEm)}`, RESPOSTA], 'responder: a resposta fica embaixo da pergunta');
  await fim(a, 'responder');

  a = await abrir(1280, { S: servidor({ cena: 'pergunta', jaRespondida: true }) });
  d = await dialogo(a.page, 'Responder a Rita Moraes', 'Responder a Rita');
  await d.locator('#pacote-resposta').fill('Vou conferir.');
  await botao(d, 'Responder').click();
  ok((await avisou(a.page, R['recusa · a pergunta mudou'].corpo.message)) && (await sumiu(d)), 'responder: outra pessoa respondeu no meio, e a tela lê de novo');
  await diz(quadro(a.page, 'O que o escritório escreveu'), [RESPOSTA], 'responder: e mostra a resposta que ela deu');
  await fim(a, 'responder, já respondida');

  // cobrar quem falta, e mandar outro link
  const paulo = mesGravado('faltaUm').mandado.pessoas.find((p) => p.nome.startsWith('Paulo'));
  a = await abrir(1280, { S: servidor({ cena: 'faltaUm' }) });
  d = await dialogo(a.page, 'Cobrar Paulo', 'Cobrar Paulo?');
  const mensagem = d.getByLabel('A mensagem', { exact: true });
  ok((await mensagem.inputValue()) === paulo.cobrar.texto, 'cobrar: a mensagem já vem escrita pelo servidor');
  await diz(d, [`1 vez em ${quando(paulo.abriu.em)}`, paulo.link.frase, 'Vai por e-mail. Já faz parte do envio que você aprovou.'], 'cobrar: se já abriu, até quando o link vale e que não pede o PIN');
  await mensagem.fill(`${paulo.cobrar.texto} Obrigada!`);
  await botao(d, 'Cobrar').click();
  ok(await levou(a.S, `POST ${DO_MES}/cobrar`, { pessoaId: paulo.id, texto: `${paulo.cobrar.texto} Obrigada!` }), `cobrar: vai a mensagem como a pessoa deixou — ${mostrar(envios(a.S, `POST ${DO_MES}/cobrar`).at(-1))}`);
  ok((await avisou(a.page, R['feito · cobrança'].frase)) && (await sumiu(d)), 'cobrar: mandada');
  await diz(quadro(a.page, 'Quem recebeu'), ['A cobrança de hoje já foi.'], 'cobrar: a de hoje já foi, e o botão some');
  d = await dialogo(a.page, 'Mandar outro link a Paulo', 'Mandar outro link a Paulo Siqueira?');
  await diz(d, [paulo.outro.frase, 'O link pelo e-mail, e o código pelo WhatsApp', 'O link de antes para de abrir assim que o novo sai.'], 'outro link: o que abre, como chega e o que acontece com o de antes');
  ok((await d.locator('#pacote-pin').count()) === 0, 'outro link: com as mesmas partes, não pede o PIN');
  await botao(d, 'Mandar outro link').click();
  ok(await levou(a.S, `POST ${DO_MES}/link`, { pessoaId: paulo.id, partes: paulo.outro.partes }), `outro link: a pessoa e as partes que a tela mostrou — ${mostrar(envios(a.S, `POST ${DO_MES}/link`).at(-1))}`);
  ok((await avisou(a.page, R['feito · outro link'].frase)) && (await sumiu(d)), 'outro link: mandado');
  await fim(a, 'cobrar e outro link');

  // quem foi conferido depois do envio: o primeiro link dela pede o PIN
  const [ivo] = mesGravado('avisos').mandado.faltaMandar;
  a = await abrir(1280, { S: servidor({ cena: 'avisos' }) });
  d = await dialogo(a.page, 'Mandar a Ivo', 'Mandar dezembro a Ivo Braga?');
  ok(await focoEm(a.page, 'pacote-pin'), 'quem faltava: o foco vai ao PIN');
  await diz(d, [ivo.frase], 'quem faltava: o que a pessoa vai abrir');
  await d.locator('#pacote-pin').fill(PIN);
  await botao(d, 'Mandar').click();
  ok(await levou(a.S, `POST ${DO_MES}/link`, { pessoaId: ivo.id, partes: ivo.partes, pin: PIN }), `quem faltava: com o PIN — ${mostrar(envios(a.S, `POST ${DO_MES}/link`).at(-1))}`);
  ok((await avisou(a.page, R['feito · mandado a quem faltava'].frase)) && (await sumiu(tela(a.page).getByText('Ainda não recebeu:'))), 'quem faltava: mandado, e o quadro não a mostra mais em falta');
  await fim(a, 'quem faltava');
}

async function aCorrecao(C) {
  const { abrir, fim, ok, diz } = C;
  const m = mesGravado('mudou');
  const rota = `POST ${DO_MES}/correcao`;
  const a = await abrir(1280, { S: servidor({ cena: 'mudou' }) });
  const { page, S } = a;
  await diz(tela(page), asFaixas(m.faixas), 'mudou depois: o alto diz o que mudou, e que o pacote já foi');
  await ficha(page, 'Mudou depois').click();
  ok(await ate(() => leituras(S).at(-1) === 'GET /pacote-contador/mes?situacao=mudou'), 'mudou depois: é uma situação que filtra');
  await conferirPartes(C, page, R['partes · mudou depois'], 'mudou depois');
  const g = await dialogo(page, 'Abrir: Ponto do mês', 'Ponto do mês');
  await botao(g, 'Mandar a correção').click();
  const d = painel(page, 'Mandar a correção a Paulo?');
  await d.waitFor();
  ok((await sumiu(g)) && (await focoEm(page, 'pacote-pin')), 'correção: a gaveta dá lugar ao diálogo, com o foco no PIN');
  await diz(d, [...m.mudou.flatMap(asMudancas), 'Vão só essas 2 linhas. O pacote de dezembro continua o mesmo.'], 'correção: só as linhas que mudaram, com o antes e o depois');
  await d.locator('#pacote-pin').fill(PIN);
  await botao(d, 'Mandar a correção').click();
  ok(await levou(S, rota, { versao: m.correcao.versao, pin: PIN }), `correção: com a versão que estava na tela — ${mostrar(envios(S, rota).at(-1))}`);
  ok((await avisou(page, R['feito · correção'].frase)) && (await sumiu(d)), 'correção: mandada');
  await botao(tela(page), 'Limpar filtros').click();
  await diz(quadro(page, 'Quem recebeu'), ['Falta confirmar a correção'], 'correção: agora é ela que falta confirmar');
  ok(await sumiu(botao(tela(page), 'Mandar a correção')), 'correção: não há mais o que corrigir');
  await fim(a, 'a correção');
}

// ── a primeira vez ──────────────────────────────────────────────────────────────────────────────────
const RITA = { nome: 'Rita Moraes', email: 'rita@contabilhorizonte.exemplo', whatsapp: '21 5555-0142' };
async function aPrimeiraVez({ abrir, fim, ok, diz }) {
  const TITULO = 'Conferir este contato?';
  let a = await abrir(1280, { espera: '#pacote-quem', S: servidor({ cena: 'primeira' }) });
  let { page, S } = a;
  const campo = (c) => page.locator(`#pacote-pessoa-${c}`);
  const conferir = botao(tela(page), 'Conferir com o PIN');
  ok((await page.locator('#pacote-partes').count()) === 0 && (await tela(page).getByRole('button', { name: /^(Mandar|Baixar|Pedir)/ }).count()) === 0, 'primeira vez: sem partes e sem envio, só quem recebe');
  ok(await conferir.isDisabled(), 'primeira vez: com o formulário em branco, nada a conferir');
  await campo('email').pressSequentially('rita');
  ok((await page.locator('#pacote-pessoa-email-nota').count()) === 0, 'primeira vez: enquanto a pessoa escreve, nenhum campo reclama');
  await campo('nome').fill('R');
  await campo('whatsapp').fill('5555-0142');
  await page.locator('#pacote-pessoa-cuida').focus();
  await diz(tela(page), ['Escreva o nome da pessoa.', 'Confira o e-mail.', 'Confira o WhatsApp, com o DDD.'], 'primeira vez: ao sair do campo, cada um diz o que falta');
  for (const c of ['nome', 'email', 'whatsapp']) {
    await campo(c).fill('');
    await campo(c).pressSequentially(RITA[c]);
  }
  ok(await sumiu(page.locator('[id^="pacote-pessoa-"][aria-invalid="true"]')), 'primeira vez: certo, o aviso some');
  let d = await dialogo(page, 'Conferir com o PIN', TITULO);
  await diz(d, [RITA.nome, RITA.email, RITA.whatsapp, 'Notas, vendas e banco'], 'primeira vez: o resumo do contato, antes do PIN');
  ok(await focoEm(page, 'pacote-pin'), 'primeira vez: o foco vai ao PIN');
  await d.locator('#pacote-pin').fill(PIN);
  await botao(d, 'Mandar os códigos').click();
  ok(await levou(S, 'POST /pacote-contador/pessoas', { ...RITA, cuida: 'fiscal', pin: PIN }), `primeira vez: o contato e o PIN — ${mostrar(envios(S, 'POST /pacote-contador/pessoas').at(-1))}`);
  ok(await avisou(page, R['feito · pessoa nova'].frase), 'primeira vez: os códigos saíram');
  await diz(tela(page), [mesGravado('ninguem').envio.impede.frase], 'primeira vez: a tela passa a mostrar o mês, e o que falta para mandar');
  await fim(a, 'primeira vez');

  // o contador que já está no cadastro da loja: só se pede o que falta
  const antes = R['mês · primeira vez · do cadastro'].primeiraVez.sugestao;
  const agora = R['recusa · o cadastro mudou'].corpo.details.agora;
  a = await abrir(1280, { espera: '#pacote-quem', S: servidor({ cena: 'cadastro', mudouNoMeio: true }) });
  ({ page, S } = a);
  await diz(tela(page), [`${antes.nome} já é o contador no cadastro`, `WhatsApp de final ${antes.finalDoWhatsapp}. Falta só o que está embaixo.`], 'do cadastro: a tela aproveita quem já é o contador');
  ok((await page.locator('#pacote-pessoa-nome, #pacote-pessoa-whatsapp').count()) === 0 && (await page.locator('#pacote-pessoa-cuida').inputValue()) === 'tudo', 'do cadastro: só o e-mail se pede, e ele começa cuidando de tudo');
  await page.locator('#pacote-pessoa-email').fill(RITA.email);
  d = await dialogo(page, 'Conferir com o PIN', TITULO);
  await diz(d, [antes.nome, RITA.email, `Final ${antes.finalDoWhatsapp}, o do cadastro`], 'do cadastro: o número aparece só pelo final');
  await d.locator('#pacote-pin').fill(PIN);
  await botao(d, 'Mandar os códigos').click();
  await diz(d, [R['recusa · o cadastro mudou'].corpo.message], 'do cadastro: o cadastro mudou no meio, e o diálogo continua aberto');
  await d.locator('#pacote-pin').fill(PIN);
  await botao(d, 'Mandar os códigos').click();
  ok(await levou(S, 'POST /pacote-contador/pessoas', { cuida: 'tudo', email: RITA.email, cadastro: agora.marca, pin: PIN }), `do cadastro: vai a marca do cadastro de agora, sem repetir o nome — ${mostrar(envios(S, 'POST /pacote-contador/pessoas').at(-1))}`);
  await fim(a, 'do cadastro');

  a = await abrir(1280, { espera: '#pacote-quem', S: servidor({ cena: 'cadastro' }) });
  await botao(tela(a.page), 'Escolher outra pessoa').click();
  ok(await ate(async () => (await a.page.locator('#pacote-pessoa-nome, #pacote-pessoa-email, #pacote-pessoa-whatsapp').count()) === 3), 'do cadastro: "Escolher outra pessoa" abre o formulário inteiro');
  await fim(a, 'do cadastro, outra pessoa');

  // com alguém na lista que ainda não digitou os códigos, a tela diz por que não dá para mandar
  a = await abrir(1280, { S: servidor({ cena: 'ninguem' }) });
  const impedido = tela(a.page).getByRole('button', { name: /^Mandar (assim mesmo|com o PIN)$/ });
  ok((await impedido.isDisabled()) && (await impedido.getAttribute('aria-describedby')) === 'pacote-impede', 'ninguém conferido: o botão de mandar fica desligado e aponta o porquê');
  await diz(a.page.locator('#pacote-impede'), ['Ainda não dá para mandar', mesGravado('ninguem').envio.impede.frase], 'ninguém conferido: o porquê');
  await botao(a.page.locator('#pacote-impede'), 'Ver quem recebe').click();
  await diz(tela(a.page), ['Ajustes do pacote', 'Falta digitar os dois códigos'], 'ninguém conferido: "Ver quem recebe" leva aos ajustes');
  await fim(a, 'ninguém conferido');
}

// ── o gerente ───────────────────────────────────────────────────────────────────────────────────────
const NAO_E_DELE = /R\$|@|\b(Rita|Paulo|Ivo)\b|\bPIN\b|WhatsApp|e-mail|Quem rece|Mandar|Cobrar|Baixar|Responder|contador vê|Meses mandados|Ajustes|Loja Norte/i;
/** O que a peça mostra e não é do gerente. A frase da primeira vez, que não diz quem é, sai da conta antes. */
const oQueNaoEDele = async (loc) => NAO_E_DELE.exec((await tudoDe(loc)).replaceAll('Quem liga e escolhe quem recebe é o presidente.', ''))?.[0];
/** Tudo o que a peça diz: o texto e o que só o leitor de tela lê. */
const tudoDe = (loc) => loc.evaluate((el) => [el.innerText, ...[...el.querySelectorAll('*')].flatMap((x) => ['aria-label', 'title', 'placeholder', 'href', 'value'].map((n) => x.getAttribute(n) ?? ''))].join('\n'));
async function oGerente(C) {
  const { abrir, fim, ok, diz } = C;
  for (const [token, como, doPacote] of [
    [GERENTE, 'sem a permissão "financeiro"', (page) => page.locator('main section[aria-labelledby="pacote-do-contador"]')],
    [GERENTE_DO_FINANCEIRO, 'com a permissão "financeiro"', tela],
  ]) {
    for (const cena of ['falta', 'pedido', 'mandado', 'pronto', 'mudou', 'primeira']) {
      const m = mesGravado(cena, true);
      const r = `gerente ${como}, ${cena}`;
      const a = await abrir(1280, { token, S: servidor({ nivel: 'gerente', cena }), espera: cena === 'primeira' ? null : '#pacote-partes' });
      const { page, S } = a;
      const peca = doPacote(page);
      const partes = cena === 'primeira' ? [] : ['Você vê o que falta da sua loja. Os valores e o envio são do presidente.', ...m.partes.flatMap((p) => [p.nome, ...p.vai, p.rotulo])];
      await diz(peca, [`Dezembro de 2026 · Loja Centro`, ...asFaixas(m.faixas), ...partes], `${r}: o que falta da loja dele`);
      const barrado = [await oQueNaoEDele(peca)];
      const gavetas = R[CENAS[cena].partesDoGerente] ?? {};
      for (const v of Object.values(gavetas)) {
        const g = await dialogo(page, `Abrir: ${v.nome}`, v.nome);
        await diz(g, daParte(v), `${r}, ${v.nome}: o que falta e onde se resolve`);
        barrado.push(await oQueNaoEDele(g));
        await page.keyboard.press('Escape');
        await sumiu(g);
      }
      ok(!barrado.some(Boolean), `${r}: nem na tela nem em ${Object.keys(gavetas).length} gavetas há valor, contato, quem recebe ou envio — ${barrado.filter(Boolean).join(', ') || 'nada'}`);
      ok(!S.doPresidente.length && !S.envios.length, `${r}: a tela não pede nada que seja do presidente — ${[...S.doPresidente, ...S.envios.map((e) => e.rota)].join(' | ') || 'nada'}`);
      await fim(a, r);
    }
  }
  const a = await abrir(1280, { token: GERENTE, caminho: '/financeiro', S: servidor({ nivel: 'gerente' }) });
  ok((await a.page.getByRole('heading', { name: 'Pacote do contador', exact: true, level: 2 }).count()) === 1 && (await a.page.getByRole('group', { name: 'Partes do Financeiro', exact: true }).count()) === 0, 'gerente sem a permissão "financeiro": o pacote vem embaixo do aviso que ele já via, sem as abas');
  await a.page.locator('#pacote-busca').pressSequentially('ponto');
  ok(await ate(() => leituras(a.S).at(-1) === 'GET /pacote-contador/mes?busca=ponto'), 'gerente: a busca dele também é do servidor');
  ok((await a.page.locator('#pacote-lado').count()) === 0, 'gerente: sem o filtro de quem recebe');
  await fim(a, 'gerente, a busca');

  // O menu: o gerente que não vê "Contas a pagar" chega por um item próprio, e o pacote vem antes de tudo.
  for (const [token, como, noMenu] of [[GERENTE, 'sem a permissão "financeiro"', true], [GERENTE_DO_FINANCEIRO, 'com a permissão "financeiro"', false]]) {
    const m = await abrir(1280, { token, S: servidor({ nivel: 'gerente', noMenu }) });
    const doMenu = m.page.locator('aside a[href^="/financeiro"] >> visible=true').filter({ hasText: /^(Contas a pagar|Pacote do contador)$/ });
    const certo = noMenu ? 'Pacote do contador (aqui)' : 'Contas a pagar (aqui)';
    const lidos = async () => (await doMenu.evaluateAll((els) => els.map((e) => `${e.textContent.trim()}${e.getAttribute('aria-current') === 'page' ? ' (aqui)' : ''}`))).join(' | ');
    ok(await ate(async () => (await lidos()) === certo), `gerente ${como}, o menu: ${certo} — ${await lidos()}`);
    if (noMenu) {
      const alto = async (nome) => (await m.page.getByRole('heading', { name: nome, exact: true, level: 2 }).boundingBox())?.y ?? NaN;
      ok((await alto('Pacote do contador')) < (await alto('Formas de pagamento')), 'gerente que veio pelo menu: o pacote é a primeira coisa da tela');
    }
    await fim(m, `gerente ${como}, o menu`);
  }
}

// ── os meses mandados ───────────────────────────────────────────────────────────────────────────────
async function osMeses({ abrir, fim, ok, diz }) {
  const NA_ORDEM = [['a_mandar', 'A mandar'], ['esperando', 'Esperando'], ['recebido', 'Recebidos'], ['com_correcao', 'Com correção']];
  const { todos } = R.meses;
  const daLista = (v) => v.meses.flatMap((m) => [m.nome, m.mandadoEm ? quando(m.mandadoEm) : 'Ainda não foi mandado', m.rotulo, m.mudou ?? 'Só depois do envio']);
  let a = await abrir(1280, { caminho: '/financeiro?pacote=meses', espera: '#pacote-meses', S: servidor({ cena: 'pronto' }) });
  let { page, S } = a;
  await diz(tela(page), [...asFaixas([todos.faixa]), ...daLista(todos)], 'meses: cada mês, quando foi, o recibo e o que mudou depois');
  ok((await contadas(page)) === [`Todos ${todos.contagens.todos}`, ...NA_ORDEM.map(([f, nome]) => `${nome} ${todos.contagens[f]}`)].join('|'), `meses: as situações contadas — ${await contadas(page)}`);
  for (const [f, nome] of NA_ORDEM) {
    await ficha(page, nome).click();
    const achou = await ate(async () => S.pedidos.at(-1) === `GET /pacote-contador/meses?situacao=${f}` && (await tela(page).getByRole('button', { name: /^(Abrir|Ver .*): / }).count()) === R.meses[f].meses.length);
    ok(achou && (await chega(tela(page), daLista(R.meses[f]))).ok, `meses: "${nome}" vem do servidor — ${S.pedidos.at(-1)}`);
  }
  await ficha(page, 'Todos').click();
  await ate(async () => (await tela(page).getByRole('button', { name: /^(Abrir|Ver .*): / }).count()) === todos.meses.length);
  for (const [mes, nome, arquivo] of [[NOVEMBRO, 'Novembro de 2026', 'pacote-de-novembro.zip'], [OUTUBRO, 'Outubro de 2026', 'pacote-de-outubro.zip']]) {
    const v = R['meses por dentro'][mes];
    const g = await dialogo(page, `Abrir: ${nome}`, nome);
    await diz(g, [...doMesMandado(v), ...v.trilha.map((t) => quando(t.em))], `meses, ${nome}: quem recebeu, o que mudou depois, o que foi e o que aconteceu`);
    const [baixou] = await Promise.all([page.waitForEvent('download'), botao(g, 'Baixar a cópia').click()]);
    ok(baixou.suggestedFilename() === arquivo, `meses, ${nome}: "Baixar a cópia" traz a daquele mês — ${baixou.suggestedFilename()}`);
    await page.keyboard.press('Escape');
    await sumiu(g);
  }
  await botao(tela(page), 'Ver dezembro: Dezembro de 2026').click();
  await page.waitForSelector('#pacote-partes');
  ok(leituras(S).at(-1) === `GET /pacote-contador/mes?mes=${MES}` && (await parteDaTela(page, 'Dezembro de 2026').getAttribute('aria-pressed')) === 'true', `meses: "Ver dezembro" leva ao pacote do mês — ${leituras(S).at(-1)}`);
  await fim(a, 'meses');

  a = await abrir(1280, { caminho: '/financeiro?pacote=meses', espera: '#pacote-meses', S: servidor({ cena: 'mudou' }) });
  ({ page, S } = a);
  await diz(tela(page), daLista(R['meses · mudou depois'].todos), 'meses: o que mudou e ainda não foi mandado');
  S.cena = 'corrigido';
  const g = await dialogo(page, 'Abrir: Dezembro de 2026', 'Dezembro de 2026');
  await diz(g, doMesMandado(R['mês por dentro · com correção']), 'meses: dezembro, com a correção que foi depois');
  await fim(a, 'meses, com a correção');

  const { vazio } = R['meses · antes do primeiro'];
  a = await abrir(1280, { caminho: '/financeiro?pacote=meses', espera: null, S: servidor({ cena: 'primeira' }) });
  await diz(tela(a.page), [vazio.titulo, vazio.texto], 'meses: antes do primeiro envio');
  await botao(tela(a.page), 'Ver o pacote do mês').click();
  ok(await a.page.locator('#pacote-quem').waitFor().then(() => true, () => false), 'meses: "Ver o pacote do mês" leva à primeira vez');
  await fim(a, 'meses, vazio');

  a = await abrir(1280, { caminho: '/financeiro?pacote=meses', espera: null, S: servidor({ cena: 'pronto', falhas: [{ rota: 'GET /pacote-contador/meses', status: 500 }] }) });
  await diz(tela(a.page), ['Não consegui ler os meses mandados agora.'], 'meses: a leitura que falha não vira lista vazia');
  await botao(tela(a.page), 'Tentar de novo').click();
  await diz(tela(a.page), daLista(todos), 'meses: "Tentar de novo" traz a lista');
  await fim(a, 'meses, com erro');
}

// ── os ajustes e quem recebe ────────────────────────────────────────────────────────────────────────
const NOS_AJUSTES = { caminho: '/financeiro?pacote=ajustes', espera: '#pacote-ajustes-titulo' };
async function osAjustes({ abrir, fim, ok, diz }) {
  const id = (c) => `#pacote-ajustes-${c}`;
  let a = await abrir(1280, NOS_AJUSTES);
  let { page, S } = a;
  await diz(tela(page), [
    ...R.ajustes.pessoas.flatMap((p) => [p.nome, `${p.recebe}. WhatsApp de final ${p.finalDoWhatsapp}, e-mail ${p.email}.`, `Conferido em ${soODia(p.conferidoEm)}`]),
    'Sempre com o PIN', 'Motivo de afastamento, exame e atestado', 'Senha, certificado e código do banco', 'Nunca vai', 'Sempre pede',
  ], 'ajustes: quem recebe, e o que nunca vai, com cadeado');
  await diz(tela(page), ['Receber as guias pela página', 'O imposto, o FGTS e os contracheques voltam por ela e entram para você conferir.'], 'ajustes: receber as guias pela página, no grupo "O link"');
  await page.locator(id('cobranca')).selectOption('5');
  await page.locator(id('validade')).selectOption('3');
  await diz(tela(page), ['2 alterações ainda não salvas'], 'ajustes: a tela conta o que ainda não foi salvo');
  await botao(tela(page), 'Salvar alterações').click();
  let d = painel(page, 'Salvar 2 alterações?');
  await diz(d, ['Cobrar o recibo: Em 3 e em 7 dias → Só em 5 dias', 'Vale por: 7 dias → 3 dias'], 'ajustes: cada mudança, de quanto para quanto, antes de gravar');
  await botao(d, 'Salvar').click();
  ok(await levouSemChave(S, `PATCH ${AJUSTES}`, { versao: 0, cobranca: '5', validade: 3 }), `ajustes: só o que mudou, com a versão que estava na tela — ${mostrar(envios(S, `PATCH ${AJUSTES}`).at(-1))}`);
  ok((await avisou(page, 'Ajustes salvos.')) && (await sumiu(botao(tela(page), 'Salvar alterações'))), 'ajustes: salvos, e a barra some');

  // sair com alteração por salvar
  await page.locator(id('diaDeMontar')).selectOption('2');
  await parteDaTela(page, 'Meses mandados').click();
  const saida = alerta(page, 'Sair sem salvar?');
  await diz(saida, ['Uma alteração ainda não foi salva. Se sair agora, ela se perde.'], 'ajustes: trocar de parte com alteração pergunta antes');
  ok(await ate(async () => espacos(await page.evaluate(() => document.activeElement?.textContent)) === 'Continuar editando'), 'ajustes: o foco fica em "Continuar editando"');
  await botao(saida, 'Continuar editando').click();
  ok((await sumiu(saida)) && (await page.locator(id('diaDeMontar')).inputValue()) === '2', 'ajustes: continuar editando não perde o que foi mudado');
  await parteDaTela(page, 'Dezembro de 2026').or(parteDaTela(page, 'O pacote do mês')).click();
  await botao(saida, 'Sair sem salvar').click();
  ok(await page.locator('#pacote-partes').waitFor().then(() => true, () => false), 'ajustes: "Sair sem salvar" troca de parte');
  await fim(a, 'ajustes');

  // outra pessoa salvou no meio
  a = await abrir(1280, { ...NOS_AJUSTES, S: servidor({ mudouNoMeio: true }) });
  ({ page, S } = a);
  const agora = R['recusa · os ajustes mudaram'].corpo.details.agora;
  await page.locator(id('validade')).selectOption('15');
  await botao(tela(page), 'Salvar alterações').click();
  d = painel(page, 'Salvar 1 alteração?');
  await botao(d, 'Salvar').click();
  await diz(d, [R['recusa · os ajustes mudaram'].corpo.message, `Vale por: ${agora.validade} dias → 15 dias`], 'ajustes: outra pessoa salvou no meio, e o "antes" passa a ser o de agora');
  await botao(d, 'Salvar').click();
  ok(await levouSemChave(S, `PATCH ${AJUSTES}`, { versao: agora.versao, validade: 15 }), `ajustes: a segunda vez vai com a versão nova — ${mostrar(envios(S, `PATCH ${AJUSTES}`).at(-1))}`);
  await fim(a, 'ajustes, mudou no meio');

  a = await abrir(1280, { ...NOS_AJUSTES, espera: null, S: servidor({ falhas: [{ rota: `GET ${AJUSTES}`, status: 500 }] }) });
  await diz(tela(a.page), ['Não consegui ler os ajustes agora.'], 'ajustes: a leitura que falha é dita');
  await botao(tela(a.page), 'Tentar de novo').click();
  await diz(tela(a.page), ['Ajustes do pacote'], 'ajustes: "Tentar de novo" abre');
  await fim(a, 'ajustes, com erro');
}

async function quemRecebe({ abrir, fim, ok, diz }) {
  const [rita, paulo] = R.ajustes.pessoas;
  const daRita = `/pacote-contador/pessoas/${rita.id}`;
  let a = await abrir(1280, NOS_AJUSTES);
  let { page, S } = a;
  const campo = (g, c) => g.locator(`#pacote-mudar-${c}`);
  // só o nome: sem o PIN
  let g = await dialogo(page, `Mudar ${rita.nome}`, rita.nome);
  await diz(g, [`Este contato recebe: ${rita.recebe.toLowerCase()}.`, 'Contato conferido', `Hoje, final ${rita.finalDoWhatsapp}. Em branco, continua o mesmo.`], 'quem recebe: o que a pessoa recebe e em que pé está o contato');
  ok((await campo(g, 'whatsapp').inputValue()) === '', 'quem recebe: o WhatsApp não vem escrito, só o final dele');
  const corrigido = R['feito · nome corrigido'].pessoa;
  await campo(g, 'nome').fill(corrigido.nome);
  ok((await g.locator('#pacote-pin').count()) === 0, 'quem recebe: corrigir o nome não pede o PIN');
  await botao(g, 'Salvar').click();
  ok(await levouSemChave(S, `PATCH ${daRita}`, { versao: rita.versao, nome: corrigido.nome }), `quem recebe: vai só o nome — ${mostrar(envios(S, `PATCH ${daRita}`).at(-1))}`);
  ok((await avisou(page, R['feito · nome corrigido'].frase)) && (await sumiu(g)), 'quem recebe: salvo');
  await semAvisos(page);

  // o contato: com o PIN, e o aviso do golpe da troca por mensagem
  const trocado = R['feito · contato trocado'].pessoa;
  g = await dialogo(page, `Mudar ${corrigido.nome}`, corrigido.nome);
  await campo(g, 'email').fill(trocado.email);
  await campo(g, 'whatsapp').fill('21 5555-0143');
  await diz(g, ['Pediram a troca por mensagem?', 'Ligue antes para o número que você já tem.', 'Os links que estão com esta pessoa param de abrir.', FRASE], 'quem recebe: trocar o contato avisa do golpe e pede o PIN');
  ok(await botao(g, 'Mudar com o PIN').isDisabled(), 'quem recebe: sem o PIN, não troca');
  await g.locator('#pacote-pin').fill(PIN);
  await botao(g, 'Mudar com o PIN').click();
  ok(await levouSemChave(S, `PATCH ${daRita}`, { versao: corrigido.versao, email: trocado.email, whatsapp: '21 5555-0143', pin: PIN }), `quem recebe: o contato novo e o PIN — ${mostrar(envios(S, `PATCH ${daRita}`).at(-1))}`);
  ok((await avisou(page, R['feito · contato trocado'].frase)) && (await sumiu(g)), 'quem recebe: trocado, e o antigo foi avisado');
  await diz(tela(page), ['Falta digitar os dois códigos'], 'quem recebe: o contato novo só vale depois dos dois códigos');
  await semAvisos(page);

  g = await dialogo(page, `Mudar ${trocado.nome}`, trocado.nome);
  await diz(g, ['Falta digitar os dois códigos', 'O e-mail foi mandado.', 'O WhatsApp foi mandado.', `A página do contato vale até ${quando(trocado.esperaAte)}. Antes disso, nada vai para esta pessoa.`], 'quem recebe: em que pé está cada código');
  await botao(g, 'Mandar os códigos de novo').click();
  ok((await levouSemChave(S, `POST ${daRita}/codigos`, { versao: trocado.versao })) && (await avisou(page, R['feito · códigos de novo'].frase)) && (await g.isVisible()), 'quem recebe: "Mandar os códigos de novo" manda, e a gaveta continua aberta');
  await semAvisos(page);

  // sair da lista
  await botao(g, 'Tirar da lista').click();
  const sair = alerta(page, `Tirar ${trocado.nome} da lista?`);
  ok(await ate(async () => (await sair.isVisible()) && espacos(await page.evaluate(() => document.activeElement?.textContent)) === 'Voltar'), 'quem recebe: tirar da lista pergunta antes, com o foco em "Voltar"');
  await botao(sair, 'Tirar da lista').click();
  ok(await levouSemChave(S, `POST ${daRita}/remover`, { versao: trocado.versao }), 'quem recebe: tirada');
  ok((await avisou(page, 'Fora da lista. Os próximos pacotes não vão mais para esta pessoa.')) && (await sumiu(botao(tela(page), `Mudar ${trocado.nome}`))), 'quem recebe: some da lista');

  // alguém novo: o e-mail de quem já recebe é recusado
  g = await dialogo(page, 'Escolher a pessoa', 'Um contato novo');
  for (const [c, v] of [['nome', 'Ivo Braga'], ['email', paulo.email], ['whatsapp', '21 5555-0177']]) await g.locator(`#pacote-pessoa-${c}`).fill(v);
  const d = await dialogo(page, 'Conferir com o PIN', 'Conferir este contato?', g);
  await d.locator('#pacote-pin').fill(PIN);
  await botao(d, 'Mandar os códigos').click();
  await diz(d, [R['recusa · e-mail repetido'].corpo.message], 'contato novo: o e-mail de outra pessoa da lista é recusado, e o diálogo diz');
  await fim(a, 'quem recebe');

  a = await abrir(1280, { ...NOS_AJUSTES, S: servidor({ mudouNoMeio: true }) });
  ({ page, S } = a);
  g = await dialogo(page, `Mudar ${rita.nome}`, rita.nome);
  await campo(g, 'nome').fill('Rita M. Lima');
  await botao(g, 'Salvar').click();
  const deAgora = R['recusa · a pessoa mudou'].corpo.details.agora;
  g = painel(page, deAgora.nome);
  await diz(g, [R['recusa · a pessoa mudou'].corpo.message], 'quem recebe: alguém mudou a pessoa no meio, e a gaveta mostra como ela está');
  await botao(g, 'Salvar').click();
  ok(await levouSemChave(S, `PATCH ${daRita}`, { versao: deAgora.versao, nome: 'Rita M. Lima' }), `quem recebe: a segunda vez vai com a versão nova — ${mostrar(envios(S, `PATCH ${daRita}`).at(-1))}`);
  await fim(a, 'quem recebe, mudou no meio');

  // cinco pessoas é o máximo
  const cheia = structuredClone(R.ajustes);
  cheia.pessoas = [0, 1, 2, 3, 4].map((n) => ({ ...cheia.pessoas[n % 2], id: `00000000-0000-4000-8000-00000000009${n}`, nome: `Pessoa ${n + 1}` }));
  a = await abrir(1280, { ...NOS_AJUSTES, S: servidor({ ajustes: cheia }) });
  await diz(tela(a.page), ['O pacote vai para até 5 pessoas. Tire uma da lista antes.'], 'cinco pessoas: a tela diz por que não cabe mais');
  ok(await botao(tela(a.page), 'Escolher a pessoa').isDisabled(), 'cinco pessoas: o botão fica desligado');
  await fim(a, 'cinco pessoas');
}

// ── a página do escritório ──────────────────────────────────────────────────────────────────────────
const doEscritorio = (page) => page.locator('[data-pagina-do-escritorio]');
const noEstado = (page, nome) => ate(async () => (await doEscritorio(page).getAttribute('data-estado')) === nome);
/** Pede o código, se ainda não foi pedido, e entra com ele. */
async function entrarComOCodigo(page) {
  const pedir = botao(page, 'Receber o código');
  if (await pedir.isVisible()) await pedir.click();
  await page.locator('#pacote-codigo').pressSequentially(CODIGO);
  await botao(page, 'Abrir').click();
  await page.locator('[data-estado="aberta"]').waitFor();
}

async function oCodigo({ abrirPagina, fim, ok, diz, direto }) {
  // O endereço servido pelo Next, antes de qualquer programa rodar.
  const html = await (await fetch(`${direto}/k/${ENDERECO}`)).text();
  const meta = (nome) => new RegExp(`<meta name="${nome}" content="([^"]*)"`).exec(html)?.[1];
  ok(meta('robots') === 'noindex, nofollow' && meta('referrer') === 'no-referrer', `página: fora das buscas, e o endereço não segue para outro site — ${meta('robots')}, ${meta('referrer')}`);
  ok(/<title>Pacote do contador<\/title>/.test(html) && !html.includes('Burger da Praça'), 'página: o título não diz de qual empresa é');

  const link = R['página · código'];
  const a = await abrirPagina(1280);
  const { page, S } = a;
  await diz(page.locator('body'), [`Regem · ${link.empresa}`, link.topo, link.titulo, link.texto, 'Não é você? Feche a página. Depois de 5 códigos errados, o link para e a loja é avisada.'], 'página, antes do código: de qual empresa, para quem, e para onde o código vai');
  const { pagina } = R['página · aberta'];
  const antes = espacos(await page.locator('body').textContent());
  const cedo = daPagina(pagina).filter((t) => t && antes.includes(espacos(t)));
  ok(!cedo.length && (await page.getByRole('button', { name: /Baixar|Recebi|Falta/ }).count()) === 0, `página, antes do código: nada dos arquivos, do que falta nem dos avisos — ${cedo.join(' | ') || 'nada'}`);
  ok((await page.locator('nav, aside').count()) === 0 && !S.outros.length, `página: sem o menu do Regem, e sem nenhuma outra leitura — ${S.outros.join(' | ') || 'nada'}`);
  ok(!S.envios.length, 'página: o código não sai sozinho');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await dormir(300);
  ok(S.pedidos.length === 1, `página, antes do código: voltar à aba não relê — ${S.pedidos.length} leitura`);

  await botao(page, 'Receber o código').click();
  await diz(doEscritorio(page), ['Código a caminho.'], 'código: a página diz que ele saiu');
  ok((await focoEm(page, 'pacote-codigo')) && (await botao(page, 'Abrir').isDisabled()), 'código: o foco vai ao campo, e "Abrir" espera os 6 números');
  await botao(page, 'Mandar outro').click();
  await diz(doEscritorio(page), ['Outro código a caminho. O anterior não vale mais.'], 'código: outro, e o de antes não vale mais');
  S.k.cedo = true;
  await botao(page, 'Mandar outro').click();
  await diz(page.locator('#pacote-pedir-erro'), [R['recusa · outro código cedo'].corpo.message], 'código: cedo demais para outro, e a página diz quanto esperar');

  await page.locator('#pacote-codigo').fill('111111');
  await page.keyboard.press('Enter');
  await diz(page.locator('#pacote-codigo-erro'), [R['recusa · código errado'].corpo.message], 'código errado: quantas tentativas restam');
  ok((await focoEm(page, 'pacote-codigo')) && (await ate(async () => (await page.locator('#pacote-codigo').inputValue()) === '')), 'código errado: o campo se limpa e continua com o foco');
  await page.locator('#pacote-codigo').pressSequentially(`${CODIGO.slice(0, 3)} ${CODIGO.slice(3)}`);
  await botao(page, 'Abrir').click();
  ok(await noEstado(page, 'aberta'), 'código: com um espaço no meio também abre');
  ok(isDeepStrictEqual(envios(S, `POST ${DA_PAGINA}/abrir`).at(-1), { codigo: CODIGO }), 'código: vão só os seis números');
  await fim(a, 'o código');

  const b = await abrirPagina(1280, { S: servidor({ k: { erros: 4 } }) });
  await b.page.locator('#pacote-codigo').fill('111111');
  await botao(b.page, 'Abrir').click();
  ok(await noEstado(b.page, 'parou'), 'cinco códigos errados: o link para');
  await diz(doEscritorio(b.page), [R['página · parou'].titulo, R['página · parou'].texto], 'cinco códigos errados: a página diz o que fazer');
  await fim(b, 'cinco códigos errados');

  // o WhatsApp da loja que só escreve a quem falou com ela
  const naoSaiu = R['página · o código não saiu'];
  const c = await abrirPagina(1280, { S: servidor({ k: { codigo: 'página · o código não saiu' } }) });
  await botao(c.page, 'Receber o código').click();
  await diz(doEscritorio(c.page), [naoSaiu.frase], 'código que não saiu: a página diz por quê e o que fazer');
  const oi = c.page.getByRole('link', { name: inteiro(`Mandar um oi para a loja, ${naoSaiu.oi.numero}`) });
  ok((await oi.getAttribute('href')) === naoSaiu.oi.link && /noreferrer/.test(await oi.getAttribute('rel')), 'código que não saiu: o "oi" já vem escrito, e o endereço da página não vai junto');
  await fim(c, 'o código que não saiu');
}

/** O que ficou no aparelho e no endereço. */
const oQueFicou = (page) => page.evaluate(() => JSON.stringify({ local: { ...localStorage }, sessao: { ...sessionStorage }, cookie: document.cookie, historico: history.state, endereco: location.href }));

async function aPagina({ abrirPagina, fim, ok, diz }) {
  const PERGUNTA = 'Falta a nota 1.204 do atacado?';
  const { pagina, sessao } = R['página · aberta'];
  // Com o login do Regem no mesmo aparelho: a página do escritório não o leva.
  const a = await abrirPagina(1280, { login: PRESIDENTE });
  const { page, S } = a;
  await entrarComOCodigo(page);
  ok(await ate(async () => (await page.evaluate(() => `${document.activeElement?.tagName} ${document.activeElement?.textContent}`)) === 'H1 O pacote de dezembro'), 'página aberta: o foco vai ao título');
  await diz(page.locator('body'), [`Regem · ${pagina.empresa}`, pagina.topo, ...daPagina(pagina)], 'página aberta: a parte dela, os arquivos e o que a loja avisou');
  const deOutros = R['página · aberta · folha'].pagina.arquivos.map((x) => x.nome);
  const naTela = espacos(await page.locator('body').textContent());
  ok(deOutros.length > 0 && deOutros.every((n) => !naTela.includes(n)), 'página aberta: nenhum arquivo da folha na página de quem cuida do fiscal');

  const arquivo = pagina.arquivos[1];
  let [baixou] = await Promise.all([page.waitForEvent('download'), botao(page, `Baixar ${arquivo.nome}`).click()]);
  ok(baixou.suggestedFilename() === arquivo.nome && S.pedidos.at(-1) === `GET ${DA_PAGINA}/arquivos/${arquivo.id}`, `página aberta: baixa um arquivo, com o nome dele — ${baixou.suggestedFilename()}`);
  [baixou] = await Promise.all([page.waitForEvent('download'), botao(page, 'Baixar tudo').click()]);
  ok(baixou.suggestedFilename() === 'pacote-de-dezembro.zip', `página aberta: ou tudo de uma vez — ${baixou.suggestedFilename()}`);
  S.falhas.push({ rota: `GET ${DA_PAGINA}/tudo`, status: 500 });
  await botao(page, 'Baixar tudo').click();
  ok(await avisou(page, 'Não consegui montar o arquivo agora. Tente de novo.'), 'página aberta: a falha de baixar é dita, e a página continua');
  await semAvisos(page);

  // "Falta uma coisa": a resposta se perde, e o segundo toque não manda duas vezes
  const daPergunta = `POST ${DA_PAGINA}/pergunta`;
  const d = await dialogo(page, 'Falta uma coisa', 'O que falta?', page);
  ok((await focoEm(page, 'pacote-pergunta')) && (await botao(d, 'Mandar à loja').isDisabled()), 'pergunta: o foco vai ao texto, e sem ele não se manda');
  await d.locator('#pacote-pergunta').pressSequentially(PERGUNTA);
  S.falhas.push({ rota: daPergunta, semRede: true, aplica: true });
  await botao(d, 'Mandar à loja').click();
  await diz(d, [SEM_REGEM], 'pergunta: sem resposta, o diálogo continua aberto');
  ok((await d.locator('#pacote-pergunta').inputValue()) === PERGUNTA, 'pergunta: com o que a pessoa escreveu');
  await botao(d, 'Mandar à loja').click();
  ok((await avisou(page, R['página · pergunta'].frase)) && (await sumiu(d)), 'pergunta: o segundo toque recebe a resposta do primeiro');
  const duas = envios(S, daPergunta);
  ok(duas.length === 2 && CHAVE.test(duas[0].chave) && isDeepStrictEqual(duas[0], duas[1]) && duas[0].texto === PERGUNTA && S.repetidos === 1, `pergunta: os dois toques levaram a MESMA chave — ${mostrar(duas)}`);
  await diz(doEscritorio(page), [PERGUNTA, 'A loja ainda não respondeu.'], 'pergunta: ela aparece, à espera');
  S.k.pagina = R['página · respondida'].pagina;
  await botao(page, 'Ver se a loja respondeu').click();
  await diz(doEscritorio(page), daPagina(R['página · respondida'].pagina), 'pergunta: a resposta aparece sem recarregar');
  ok(await sumiu(botao(page, 'Ver se a loja respondeu')), 'pergunta: respondida, o botão some');

  // "Recebi", com a resposta que se perde
  S.falhas.push({ rota: `POST ${DA_PAGINA}/recebi`, semRede: true, aplica: true });
  await botao(page, 'Recebi').click();
  ok(await avisou(page, SEM_REGEM), 'recebi: sem resposta, a página diz');
  await semAvisos(page);
  await botao(page, 'Recebi').click();
  ok((await avisou(page, R['página · recebi'].frase)) && (await sumiu(botao(page, 'Recebi'))), 'recebi: anotado, e o botão some');
  await diz(doEscritorio(page), asFaixas(R['página · recebi'].pagina.faixas), 'recebi: a página diz quando');

  // de volta à aba, relê; a releitura que falha não tira a página da frente
  const quantas = () => S.pedidos.filter((p) => p === `GET ${DA_PAGINA}`).length;
  const lidas = quantas();
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  ok(await ate(() => quantas() === lidas + 1), 'página aberta: de volta à aba, relê');
  S.falhas.push({ rota: `GET ${DA_PAGINA}`, status: 500 });
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  ok((await avisou(page, 'Não consegui abrir a página agora. Confira a internet e tente de novo.')) && (await noEstado(page, 'aberta')), 'página aberta: a releitura que falha vira aviso, e a página fica');

  const ficou = await oQueFicou(page);
  const vazou = [sessao, CODIGO, PERGUNTA, 'Rita', 'Burger', pagina.arquivos[0].nome].filter((t) => ficou.replaceAll(PRESIDENTE, '').includes(t));
  ok(!vazou.length && !/pacote/i.test(Object.keys(JSON.parse(ficou).local).concat(Object.keys(JSON.parse(ficou).sessao)).join()), `nada fica no aparelho: nem a sessão, nem o código, nem o que ela escreveu — ${umaLinha(vazou.join(' | ') || ficou.replaceAll(PRESIDENTE, '(o login)'), 300)}`);
  ok(new URL(page.url()).pathname === `/k/${ENDERECO}` && !new URL(page.url()).search && !new URL(page.url()).hash, 'nada fica no endereço');
  ok(!S.comLogin.length, `o login do Regem que estava no aparelho não vai junto — ${S.comLogin.join(' | ') || 'nada'}`);
  await page.reload();
  ok(await noEstado(page, 'codigo'), 'recarregar pede outro código');
  await fim(a, 'página aberta');

  // a correção, com "Recebi a correção"
  const comCorrecao = R['página · com a correção'];
  const b = await abrirPagina(1280, { S: servidor({ k: { aberta: 'página · com a correção' } }) });
  await entrarComOCodigo(b.page);
  await diz(quadro(b.page, 'A correção'), [`Mandada em ${quando(comCorrecao.pagina.correcoes[0].em)}.`, ...comCorrecao.pagina.correcoes[0].linhas.flatMap(asMudancas)], 'correção na página: só as linhas que mudaram, com o antes e o depois');
  await botao(b.page, 'Recebi a correção').click();
  ok(await avisou(b.page, R['página · recebi a correção'].frase), 'correção na página: anotada');
  await diz(quadro(b.page, 'A correção'), [`Você confirmou em ${quando(R['página · recebi a correção'].pagina.correcoes[0].confirmouEm)}.`], 'correção na página: e quando');
  await fim(b, 'a correção na página');
}

/** A página fecha no meio da pergunta (a sessão venceu): o texto não se perde, e nada do pacote continua na tela. */
async function aPerguntaPelaMetade({ abrirPagina, fim, ok, diz }) {
  const METADE = 'O extrato da Loja Norte para no dia 28, e';
  const a = await abrirPagina(1280);
  const { page, S } = a;
  await entrarComOCodigo(page);
  let d = await dialogo(page, 'Falta uma coisa', 'O que falta?', page);
  await d.locator('#pacote-pergunta').pressSequentially(METADE);
  S.k.caiu = true;
  await botao(d, 'Mandar à loja').click();
  ok((await noEstado(page, 'codigo')) && (await sumiu(d)), 'pergunta pela metade: a página fechou, e volta ao código');
  await diz(doEscritorio(page), [R['recusa · sessão vencida'].corpo.message], 'pergunta pela metade: e diz por quê');
  const t = espacos(await page.locator('body').textContent());
  ok(R['página · aberta'].pagina.arquivos.every((x) => !t.includes(x.nome)) && !(await oQueFicou(page)).includes('extrato da Loja Norte'), 'pergunta pela metade: nada do pacote fica na tela, e o texto não fica guardado no aparelho');
  await entrarComOCodigo(page);
  d = await dialogo(page, 'Falta uma coisa', 'O que falta?', page);
  const campo = d.locator('#pacote-pergunta');
  ok((await campo.inputValue()) === METADE, `pergunta pela metade: o que ela escreveu continua lá — ${await campo.inputValue()}`);

  // o texto que mudou é outra pergunta: a chave é outra
  const rota = `POST ${DA_PAGINA}/pergunta`;
  S.falhas.push({ rota, semRede: true });
  await botao(d, 'Mandar à loja').click();
  await diz(d, [SEM_REGEM], 'pergunta mudada: a primeira não chegou');
  await campo.press('Control+End');
  await campo.pressSequentially(' faltam três dias.');
  await botao(d, 'Mandar à loja').click();
  await sumiu(d);
  const [antes, depois] = envios(S, rota).slice(-2);
  ok(antes.chave !== depois.chave && depois.texto === `${METADE} faltam três dias.`, `pergunta mudada: o texto novo leva outra chave — ${mostrar([antes, depois])}`);
  await dialogo(page, 'Falta uma coisa', 'O que falta?', page);
  ok((await page.locator('#pacote-pergunta').inputValue()) === '', 'pergunta mandada: a seguinte começa em branco');
  await fim(a, 'a pergunta pela metade');
}

async function oLinkFechado({ abrirPagina, fim, ok, diz }) {
  for (const [estado, nome] of [['venceu', 'página · venceu'], ['esgotou', 'página · esgotou'], ['parou', 'página · parou'], ['trocado', 'página · trocado'], ['venceu', 'página · venceu, já pediu']]) {
    const v = R[nome];
    const a = await abrirPagina(1280, { S: servidor({ k: { link: nome } }) });
    ok(await noEstado(a.page, estado), `${nome}: a página sabe que o link não abre`);
    await diz(doEscritorio(a.page), [v.titulo, v.texto], `${nome}: diz por quê`);
    const pedir = botao(a.page, 'Pedir outro link');
    ok((await pedir.count()) === (v.outro.pode && !v.outro.feito ? 1 : 0) && (await a.page.locator('#pacote-codigo').count()) === 0, `${nome}: ${v.outro.pode && !v.outro.feito ? 'dá para pedir outro' : 'não há o que pedir'}`);
    if (nome === 'página · venceu') {
      a.S.falhas.push({ rota: `POST ${DA_PAGINA}/outro-link`, semRede: true });
      await pedir.click();
      await diz(a.page.locator('#pacote-outro-erro'), [SEM_REGEM], 'pedir outro link: sem resposta, a página diz');
      await pedir.click();
      await diz(doEscritorio(a.page), [R['feito · pediu outro link'].frase], 'pedir outro link: a loja vê no Regem');
      ok(await sumiu(pedir), 'pedir outro link: uma vez só');
    }
    await fim(a, nome);
  }
  let a = await abrirPagina(1280, { S: servidor({ k: { link: null } }) });
  ok(await noEstado(a.page, 'naoVale'), 'link que não existe: a página diz que não abre');
  await diz(a.page.locator('body'), ['Este link não abre', R['recusa · link vencido'].corpo.message, 'Nada do pacote aparece sem o link certo.'], 'link que não existe: sem dizer de quem seria');
  ok(!espacos(await a.page.locator('body').textContent()).includes('Burger'), 'link que não existe: nem a empresa aparece');
  await fim(a, 'link que não existe');

  a = await abrirPagina(1280, { S: servidor({ falhas: [{ rota: `GET ${DA_PAGINA}`, status: 500 }] }) });
  await diz(doEscritorio(a.page), ['Não consegui abrir o link', 'Não consegui abrir a página agora. Confira a internet e tente de novo.'], 'página com erro: a falha não vira "link vencido"');
  await botao(a.page, 'Tentar de novo').click();
  ok(await noEstado(a.page, 'codigo'), 'página com erro: "Tentar de novo" abre');
  await fim(a, 'página com erro');
}

/** O texto do papel como a pessoa o vê, linha a linha. */
const textoDoPapel = (page) => page.locator('[data-texto-do-papel]').evaluate((e) => e.innerText);
const tituloDaAba = 'Pacote do contador';
async function oPapelAvulso({ abrirPagina, fim, ok, diz }) {
  const doPapel = (k = {}) => ({ S: servidor({ k: { ...DO_PAPEL, ...k } }) });
  const { papel, sessao } = P['papel · aberta'];
  const antes = P['papel · código'];
  const a = await abrirPagina(1280, { ...doPapel(), login: PRESIDENTE });
  const { page, S } = a;
  ok(await noEstado(page, 'codigo'), 'papel: o endereço pede o código');
  await diz(page.locator('body'), [`Regem · ${antes.empresa}`, antes.topo, antes.titulo, antes.texto], 'papel, antes do código: de que loja veio, para quem e para onde o código vai');
  const cedo = espacos(await page.locator('body').textContent());
  const vazou = [papel.titulo, papel.mandado, ...papel.faixas.map((f) => f.titulo), ...papel.texto.split('\n').filter(Boolean)].filter((t) => cedo.includes(espacos(t)));
  ok(!vazou.length && !/acidente/i.test(cedo) && !S.envios.length, `papel, antes do código: nem o assunto, nem o prazo, nem o texto, e o código não sai sozinho — ${vazou.join(' | ') || 'nada'}`);

  await botao(page, 'Receber o código').click();
  await diz(doEscritorio(page), ['Código a caminho.'], 'papel: o código saiu');
  S.k.cedo = true;
  await botao(page, 'Mandar outro').click();
  await diz(page.locator('#pacote-pedir-erro'), [P['recusa · outro código cedo'].corpo.message], 'papel: cedo demais para outro código');
  await page.locator('#pacote-codigo').fill('111111');
  await botao(page, 'Abrir').click();
  await diz(page.locator('#pacote-codigo-erro'), [P['recusa · código errado'].corpo.message], 'papel, código errado: quantas tentativas restam');
  await entrarComOCodigo(page);
  ok(await ate(async () => (await page.evaluate(() => `${document.activeElement?.tagName} ${document.activeElement?.textContent}`)) === `H1 ${papel.titulo}`), 'papel aberto: o foco vai ao título dele');
  await diz(page.locator('body'), [`Regem · ${papel.empresa}`, papel.topo, papel.titulo, ...asFaixas(papel.faixas), ...papel.texto.split('\n'), papel.mandado, 'Este link abre até segunda, 11/01'], 'papel aberto: o prazo, o texto, quem mandou e até quando o link abre');
  ok(await ate(async () => (await textoDoPapel(page)) === papel.texto), `papel aberto: linha a linha, como a loja escreveu — ${mostrar(await textoDoPapel(page))}`);
  ok((await page.getByRole('button', { name: /Baixar|Falta uma coisa|Ver se a loja/ }).count()) === 0, 'papel aberto: não há o que baixar nem pergunta para mandar');

  // "Recebi": a falha de dentro não vira a frase do servidor; a resposta que se perde não conta duas vezes
  const daPorta = `POST ${DA_PAGINA}/recebi`;
  S.falhas.push({ rota: daPorta, status: 500 });
  await botao(page, 'Recebi').click();
  ok(await avisou(page, 'Não consegui anotar agora. Toque de novo: não conta duas vezes.'), 'papel, "Recebi": a falha de dentro diz o que fazer');
  await semAvisos(page);
  S.falhas.push({ rota: daPorta, semRede: true, aplica: true });
  await botao(page, 'Recebi').click();
  ok(await avisou(page, SEM_REGEM), 'papel, "Recebi": sem resposta, a página diz');
  await semAvisos(page);
  await botao(page, 'Recebi').click();
  ok((await avisou(page, P['papel · recebi'].frase)) && (await sumiu(botao(page, 'Recebi'))), 'papel, "Recebi": anotado, e o botão some');
  await diz(doEscritorio(page), asFaixas(P['papel · recebi'].papel.faixas), 'papel, "Recebi": a página diz quando');

  // nada dele fica no aparelho, no endereço nem no título da aba
  const ficou = (await oQueFicou(page)).replaceAll(PRESIDENTE, '');
  const guardado = [sessao, CODIGO, papel.empresa, papel.titulo, 'Sofia', 'cozinha', 'cidente'].filter((t) => ficou.includes(t));
  ok(!guardado.length && !/papel|pacote/i.test(Object.keys(JSON.parse(ficou).local).concat(Object.keys(JSON.parse(ficou).sessao)).join()), `papel: nada fica no aparelho — ${guardado.join(' | ') || 'nada'}`);
  const onde = new URL(page.url());
  ok(onde.pathname === `/k/${ENDERECO}` && !onde.search && !onde.hash && (await page.title()) === tituloDaAba, `papel: nem no endereço, nem no título da aba — ${await page.title()}`);
  ok(!S.comLogin.length && !S.outros.length, `papel: o login do Regem que estava no aparelho não vai junto — ${S.comLogin.concat(S.outros).join(' | ') || 'nada'}`);
  ok(!a.escritos.some((t) => /cidente|Sofia|cozinha/.test(t) || t.includes(sessao) || t.includes(CODIGO)), `papel: nada dele no registro do navegador — ${umaLinha(a.escritos.join(' | '), 200) || 'nada'}`);

  // a loja cancela com o papel aberto: de volta à aba, ele sai da tela
  Object.assign(S.k, { caiu: true, link: 'papel · desfeito' });
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  ok((await noEstado(page, 'desfeito')) && (await sumiu(page.locator('[data-texto-do-papel]'))), 'papel cancelado com a página aberta: de volta à aba, ele sai da tela');
  await diz(doEscritorio(page), [P['papel · desfeito'].titulo, P['papel · desfeito'].texto], 'papel cancelado: a página diz que ele não vale mais');
  ok((await botao(page, 'Pedir outro link').count()) === 0, 'papel cancelado: não há outro para pedir');
  Object.assign(S.k, { link: 'papel · código', caiu: false });
  await page.reload();
  ok(await noEstado(page, 'codigo'), 'papel: recarregar pede outro código');
  await fim(a, 'o papel avulso');

  // o que parece página dentro do texto aparece escrito, e não faz nada
  const comMarcas = P['papel · aberta · com marcas'].papel;
  const b = await abrirPagina(1280, doPapel({ aberta: 'papel · aberta · com marcas' }));
  await entrarComOCodigo(b.page);
  ok(await ate(async () => (await textoDoPapel(b.page)) === comMarcas.texto), `papel com marcas: vão à tela como texto — ${mostrar(await textoDoPapel(b.page))}`);
  ok((await b.page.getByRole('heading', { level: 1 }).textContent()) === comMarcas.titulo && (await doEscritorio(b.page).locator('img, a, script, iframe, h1 *, [data-texto-do-papel] *').count()) === 0, 'papel com marcas: nenhuma imagem, nenhum link e nenhum programa nascem do texto da loja');
  ok((await b.page.title()) === tituloDaAba, `papel com marcas: o título da aba não muda — ${await b.page.title()}`);
  ok(!comMarcas.faixas.length && (await botao(b.page, 'Recebi').count()) === 1, 'papel sem prazo: sem a faixa dele, e com o "Recebi"');
  // o endereço comprido, numa palavra só, quebra dentro do papel (fora do `oLayout`: as linhas curtas são do texto da loja, e não da tela)
  for (const w of [320, 768]) {
    await b.page.setViewportSize({ width: w, height: 820 });
    const cabe = () => b.page.evaluate(() => {
      const texto = document.querySelector('[data-texto-do-papel]');
      return !!texto && texto.scrollWidth <= texto.clientWidth + 1 && document.documentElement.scrollWidth <= window.innerWidth;
    });
    ok(await ate(cabe), `papel com marcas, ${w}px: o texto comprido quebra e nada rola para o lado`);
  }
  ok((await b.page.getByRole('button', { name: /^Baixar/ }).count()) === 0, 'papel sem arquivo: não há botão de baixar');
  // a sessão que venceu no meio: volta ao código, com o porquê, e o papel sai da tela
  b.S.k.caiu = true;
  await botao(b.page, 'Recebi').click();
  ok((await noEstado(b.page, 'codigo')) && (await sumiu(b.page.locator('[data-texto-do-papel]'))), 'papel, a página que fechou: volta ao código, e o papel sai da tela');
  await diz(doEscritorio(b.page), [P['recusa · sessão vencida'].corpo.message], 'papel, a página que fechou: e diz por quê');
  await fim(b, 'o papel com marcas');

  // o papel com um arquivo (a pasta da fiscalização): o nome e o tamanho, baixar com o nome dele, a falha dita, e o "Recebi" de sempre
  const { arquivo } = P['papel · aberta · com arquivo'].papel;
  const f = await abrirPagina(1280, doPapel({ aberta: 'papel · aberta · com arquivo' }));
  ok((await noEstado(f.page, 'codigo')) && !espacos(await f.page.locator('body').textContent()).includes(arquivo.nome), 'papel com arquivo, antes do código: nem o nome dele');
  await entrarComOCodigo(f.page);
  await diz(f.page.getByRole('region', { name: 'O arquivo que veio junto' }), [arquivo.nome, '1,3 MB'], 'papel com arquivo: o nome e o tamanho');
  const [veio] = await Promise.all([f.page.waitForEvent('download'), botao(f.page, `Baixar ${arquivo.nome}`).click()]);
  ok(veio.suggestedFilename() === arquivo.nome && f.S.pedidos.at(-1) === `GET ${DA_PAGINA}/arquivos/${arquivo.id}`, `papel com arquivo: baixa com o nome dele — ${veio.suggestedFilename()}`);
  f.S.falhas.push({ rota: `GET ${DA_PAGINA}/arquivos/${arquivo.id}`, status: 500 });
  await botao(f.page, `Baixar ${arquivo.nome}`).click();
  ok(await avisou(f.page, 'Não consegui baixar agora. Tente de novo.'), 'papel com arquivo: a falha de baixar é dita, e o papel continua na tela');
  await semAvisos(f.page);
  ok((await botao(f.page, 'Recebi').count()) === 1 && (await botao(f.page, 'Falta uma coisa').count()) === 0, 'papel com arquivo: "Recebi" continua, e não há pergunta para mandar');
  for (const w of [320, 768]) {
    await f.page.setViewportSize({ width: w, height: 820 });
    ok(await ate(() => f.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)), `papel com arquivo, ${w}px: nada rola para o lado`);
  }
  await fim(f, 'o papel com arquivo');

  // o link que parou enquanto a página esperava o código: a recusa não apaga a tela, e a página diz o que houve
  const noMeio = await abrirPagina(1280, doPapel());
  ok(await noEstado(noMeio.page, 'codigo'), 'papel, o link que parou no meio: a página pedia o código');
  noMeio.S.k.link = 'papel · parou';
  await botao(noMeio.page, 'Receber o código').click();
  ok(await noEstado(noMeio.page, 'parou'), 'papel, o link que parou no meio: a página diz que ele parou');
  await diz(doEscritorio(noMeio.page), [P['papel · parou'].titulo, P['papel · parou'].texto], 'papel, o link que parou no meio: e diz por quê');
  await fim(noMeio, 'o link que parou no meio');

  for (const nome of ['papel · venceu', 'papel · esgotou', 'papel · parou', 'papel · trocado', 'papel · desfeito', 'papel · venceu, já pediu']) {
    const v = P[nome];
    const c = await abrirPagina(1280, doPapel({ link: nome }));
    ok(await noEstado(c.page, v.estado), `${nome}: a página sabe que o link não abre`);
    await diz(doEscritorio(c.page), [v.titulo, v.texto], `${nome}: diz por quê`);
    const pedir = botao(c.page, 'Pedir outro link');
    ok((await pedir.count()) === (v.outro.pode && !v.outro.feito ? 1 : 0) && (await c.page.locator('#pacote-codigo').count()) === 0, `${nome}: ${v.outro.pode && !v.outro.feito ? 'dá para pedir outro' : 'não há o que pedir'}`);
    if (nome === 'papel · venceu') {
      await pedir.click();
      await diz(doEscritorio(c.page), [P['papel · pediu outro link'].frase], 'papel, pedir outro link: a loja vê no Regem');
      ok(await sumiu(pedir), 'papel, pedir outro link: uma vez só');
    }
    await fim(c, nome);
  }

  // o link que para com a página já na tela: ao pedir o código, ela passa a dizer isso
  const d = await abrirPagina(1280, doPapel());
  d.S.k.link = 'papel · parou';
  await botao(d.page, 'Receber o código').click();
  ok(await noEstado(d.page, 'parou'), 'papel, o link que parou com a página na tela: ela sabe');
  await diz(doEscritorio(d.page), [P['papel · parou'].titulo, P['papel · parou'].texto], 'papel, o link que parou com a página na tela: diz por quê e o que fazer');
  await fim(d, 'o link que parou com a página na tela');

  const e = await abrirPagina(1280, doPapel({ erros: 4 }));
  await e.page.locator('#pacote-codigo').fill('111111');
  await botao(e.page, 'Abrir').click();
  ok(await noEstado(e.page, 'parou'), 'papel, cinco códigos errados: o link para');
  await fim(e, 'papel, cinco códigos errados');
}

async function oContatoNovo({ abrirPagina, fim, ok, diz }) {
  const c = R['página · contato'];
  let a = await abrirPagina(1280, { S: servidor({ k: { link: 'página · contato' } }) });
  const { page, S } = a;
  const [doEmail, doWhatsapp] = [page.getByLabel('O código do e-mail', { exact: true }), page.getByLabel('O código do WhatsApp', { exact: true })];
  await diz(page.locator('body'), [`Regem · ${c.empresa}`, 'Confirme o seu contato', `${c.nome}, ${c.empresa} escolheu você`, `Foi para o número de final ${c.finalDoWhatsapp}.`, `Esta página vale até ${quando(c.valeAte)}.`], 'contato novo: quem escolheu, para quê, e para onde o código foi');
  ok(await botao(page, 'Confirmar').isDisabled(), 'contato novo: precisa dos dois códigos');
  await doEmail.fill(DO_CONTATO.codigoEmail);
  ok(await botao(page, 'Confirmar').isDisabled(), 'contato novo: um só não basta');
  await doWhatsapp.fill('000000');
  await botao(page, 'Confirmar').click();
  await diz(page.locator('#pacote-contato-erro'), [R['recusa · códigos do contato'].corpo.message], 'contato novo: não diz qual dos dois está errado');
  await botao(page, 'Mandar de novo ao WhatsApp').click();
  await diz(doEscritorio(page), ['O mesmo código foi mandado de novo ao seu WhatsApp.'], 'contato novo: o do WhatsApp se pede de novo');
  await doWhatsapp.fill(DO_CONTATO.codigoWhatsapp);
  await botao(page, 'Confirmar').click();
  ok(await noEstado(page, 'conferido'), 'contato novo: com os dois certos, confirma');
  ok(isDeepStrictEqual(envios(S, `POST ${DA_PAGINA}/contato`).at(-1), DO_CONTATO), 'contato novo: vão os dois códigos');
  await diz(doEscritorio(page), ['Contato confirmado', 'O link do próximo pacote chega no seu e-mail.', 'Pode fechar esta página.'], 'contato novo: e a página diz o que vem depois');
  await fim(a, 'contato novo');

  const sem = R['página · contato sem o código'];
  a = await abrirPagina(1280, { S: servidor({ k: { link: 'página · contato sem o código' } }) });
  await diz(doEscritorio(a.page), [sem.codigo.frase], 'contato novo sem o código: a página já abre dizendo por que ele não chegou');
  ok((await a.page.getByRole('link', { name: inteiro(`Mandar um oi para a loja, ${sem.codigo.oi.numero}`) }).getAttribute('href')) === sem.codigo.oi.link, 'contato novo sem o código: com o "oi" pronto');
  await fim(a, 'contato novo sem o código');
}

// ── o que falha ─────────────────────────────────────────────────────────────────────────────────────
async function asFalhas({ abrir, fim, ok, diz }) {
  const NAO_MONTOU = 'Não consegui montar o pacote agora. Nada foi mandado, e o mês continua como estava.';
  let a = await abrir(1280, { espera: null, S: servidor({ falhas: [{ rota: 'GET /pacote-contador/mes', status: 500 }] }) });
  await diz(tela(a.page), [NAO_MONTOU], 'o mês não leu: a tela diz que nada foi mandado');
  await botao(tela(a.page), 'Tentar de novo').click();
  await diz(tela(a.page), asFaixas(mesGravado('falta').faixas), 'o mês não leu: "Tentar de novo" traz o mês');

  // o filtro que falha não vira lista de outro filtro, e os quadros continuam
  a.S.falhas.push({ rota: 'GET /pacote-contador/mes', status: 500 });
  await ficha(a.page, 'Prontas').click();
  await diz(tela(a.page), [NAO_MONTOU], 'o filtro não leu: a tela diz');
  ok((await sumiu(tela(a.page).getByRole('button', { name: /^Abrir: / }))) && (await quadro(a.page, 'A soma bate?').isVisible()), 'o filtro não leu: a lista de antes não passa pela deste filtro, e a soma continua na tela');
  await botao(tela(a.page), 'Tentar de novo').click();
  ok(await ate(async () => (await tela(a.page).getByRole('button', { name: /^Abrir: / }).count()) === mesGravado('falta').contagens.pronta), 'o filtro não leu: "Tentar de novo" lê o filtro escolhido');
  await fim(a, 'o mês não leu');

  // depois de uma ação, a releitura que falha guarda o que estava na tela, e diz
  a = await abrir(1280);
  const d = await dialogo(a.page, 'Pedir à gerência', 'Pedir à gerência o que falta?');
  a.S.falhas.push({ rota: 'GET /pacote-contador/mes', status: 500 });
  await botao(d, 'Pedir').click();
  await diz(tela(a.page), [`${NAO_MONTOU} O que aparece é da leitura de antes.`, mesGravado('falta').faixas[0].titulo], 'a releitura não leu: o que estava na tela fica, dito como de antes');
  await fim(a, 'a releitura não leu');

  for (const [rota, abrirGaveta, frase] of [
    [`GET ${DO_MES}/partes/ponto`, (p) => dialogo(p, 'Abrir: Ponto do mês', 'Ponto do mês'), 'Não consegui abrir esta parte agora.'],
    [`GET ${DO_MES}/sem-nota`, (p) => dialogo(p, 'Ver quais vendas estão sem nota', 'Vendas sem nota'), 'Não consegui abrir as vendas sem nota agora.'],
    [`GET ${DO_MES}/contador/${mesGravado('falta').envio.pessoas[0].id}`, (p) => dialogo(p, 'Ver como o contador vê', 'Como o contador vê'), 'Não consegui montar a página agora.'],
  ]) {
    const b = await abrir(1280, { S: servidor({ falhas: [{ rota, status: 500 }] }) });
    await abrirGaveta(b.page);
    const g = b.page.getByRole('dialog');
    await diz(g, [frase], `gaveta com erro: "${frase}"`);
    await botao(g, 'Tentar de novo').click();
    ok(await ate(async () => (await g.getByText(frase).count()) === 0 && espacos(await g.textContent()).length > 120), 'gaveta com erro: "Tentar de novo" traz o conteúdo');
    await fim(b, `gaveta com erro, ${rota}`);
  }

  // só a resposta da última pergunta vale: a primeira chega depois
  a = await abrir(1280);
  a.S.atrasos['GET /pacote-contador/mes'] = 900;
  await ficha(a.page, 'Prontas').click();
  await dormir(80);
  a.S.atrasos = {};
  await ficha(a.page, 'Falta alguma coisa').click();
  await dormir(1400);
  ok(await ate(async () => (await ficha(a.page, 'Falta alguma coisa').getAttribute('aria-pressed')) === 'true' && (await tela(a.page).getByRole('button', { name: /^Abrir: / }).count()) === mesGravado('falta').contagens.falta), 'a resposta atrasada de um filtro não passa por cima da do filtro seguinte');
  await fim(a, 'a resposta atrasada');
}

// ── o layout ────────────────────────────────────────────────────────────────────────────────────────
const daGaveta = (v) => [`parte ${v.id}`, (p) => botao(tela(p), `Abrir: ${v.nome}`).first().click()];
const toca = (nome) => (p) => botao(tela(p), nome).first().click();
/** Um botão cujo nome leva o nome da pessoa, que nos nomes compridos é outro. */
const tocaQuem = (comeco) => (p) => tela(p).getByRole('button', { name: new RegExp(`^${escapado(comeco)}`) }).first().click();
async function comTexto(p, id, texto) {
  await p.locator(id).waitFor();
  await p.locator(id).fill(texto);
}
const AS_TELAS = [
  ['falta', {}, [
    ['o mês', null], ...Object.values(R['partes · com falta']).map(daGaveta), ['sem nota', toca('Ver quais vendas estão sem nota')], ['como Rita vê', toca('Ver como o contador vê')],
    ['como Paulo vê', async (p) => {
      await botao(tela(p), 'Ver como o contador vê').click();
      await p.locator('#pacote-quem-abre').selectOption({ index: 1 });
    }],
    ['mandar', toca('Mandar assim mesmo')],
    ['mandar, com o PIN errado', async (p) => {
      await botao(tela(p), 'Mandar assim mesmo').click();
      await comTexto(p, '#pacote-enviar', 'enviar 10');
      await comTexto(p, '#pacote-pin', PIN_ERRADO);
      await botao(p.getByRole('dialog'), 'Mandar').click();
      await p.locator('#pacote-pin-nota[role="alert"]').waitFor();
    }],
    ['pedir à gerência', toca('Pedir à gerência')],
  ]],
  ['primeira', { espera: '#pacote-quem' }, [
    ['primeira vez', null],
    ['conferir o contato', async (p) => {
      for (const c of ['nome', 'email', 'whatsapp']) await comTexto(p, `#pacote-pessoa-${c}`, RITA[c]);
      await botao(tela(p), 'Conferir com o PIN').click();
      await p.locator('#pacote-pin').waitFor();
    }],
  ]],
  ['cadastro', { espera: '#pacote-quem' }, [['do cadastro', null]]],
  ['ninguem', {}, [['ninguém conferido', null]]],
  ['pergunta', {}, [['com a pergunta', null], ['responder', tocaQuem('Responder a')], ['cobrar', tocaQuem('Cobrar')], ['outro link', tocaQuem('Mandar outro link a')]]],
  ['avisos', {}, [['com os avisos', null], ['mandar a quem faltava', tocaQuem('Mandar a ')]]],
  ['mudou', {}, [['mudou depois', null], ...Object.values(R['partes · mudou depois']).map(daGaveta).map(([n, f]) => [`${n} mudou`, f]), ['a correção', toca('Mandar a correção')]]],
  ['pronto', {}, [['mês pronto', null], ['mandar só com o PIN', toca('Mandar com o PIN')]]],
  ['pronto', { caminho: '/financeiro?pacote=meses', espera: '#pacote-meses' }, [['os meses', null], ['novembro', tocaQuem('Abrir: Novembro')], ['outubro', tocaQuem('Abrir: Outubro')]]],
  ['primeira', { caminho: '/financeiro?pacote=meses', espera: null }, [['sem nenhum mês', null]]],
  ['falta', NOS_AJUSTES, [
    ['mudar a pessoa', tocaQuem('Mudar Rita')],
    ['trocar o contato', async (p) => {
      await tela(p).getByRole('button', { name: /^Mudar Rita/ }).click();
      await comTexto(p, '#pacote-mudar-email', 'rita.lima@contabilhorizonte.exemplo');
      await comTexto(p, '#pacote-mudar-whatsapp', '555');
      await p.locator('#pacote-pin').fill('12');
    }],
    ['tirar da lista', async (p) => {
      await tela(p).getByRole('button', { name: /^Mudar Rita/ }).click();
      await botao(p.getByRole('dialog'), 'Tirar da lista').click();
      return p.getByRole('alertdialog');
    }],
    ['um contato novo', toca('Escolher a pessoa')],
    ['os ajustes por salvar', async (p) => {
      await p.locator('#pacote-ajustes-cobranca').selectOption('5');
      await p.locator('#pacote-ajustes-validade').selectOption('3');
      return tela(p);
    }],
    ['salvar os ajustes', toca('Salvar alterações')],
    ['sair sem salvar', async (p) => {
      await parteDaTela(p, 'Meses mandados').click();
      return p.getByRole('alertdialog');
    }],
  ]],
  ['avisos', NOS_AJUSTES, [['o código que não saiu', tocaQuem('Mudar Nara')]]],
];
const DO_GERENTE = [
  ['falta', [['o mês do gerente', null], ...Object.values(R['gerente · partes com falta']).map(daGaveta).map(([n, f]) => [`${n} do gerente`, f])]],
  ['mudou', [['mudou, do gerente', null], ...Object.values(R['gerente · partes mudou depois']).map(daGaveta).map(([n, f]) => [`${n} mudou, do gerente`, f])]],
];
const codigoDigitado = async (p) => {
  await entrarComOCodigo(p);
  return doEscritorio(p);
};
const AS_PAGINAS = [
  [{}, [
    ['página, o código', null],
    ['página, o código errado', async (p) => {
      await botao(p, 'Receber o código').click();
      await p.locator('#pacote-codigo').fill('111111');
      await botao(p, 'Abrir').click();
      await p.locator('#pacote-codigo-erro').waitFor();
      return doEscritorio(p);
    }],
    ['página aberta', codigoDigitado],
    ['página, a pergunta', (p) => botao(p, 'Falta uma coisa').click()],
  ]],
  [{ aberta: 'página · aberta · folha' }, [['página da folha', codigoDigitado]]],
  [{ aberta: 'página · com a correção' }, [['página com a correção', codigoDigitado]]],
  [{ codigo: 'página · o código não saiu' }, [['página, o código não saiu', async (p) => {
    await botao(p, 'Receber o código').click();
    await p.getByRole('link', { name: /^Mandar um oi/ }).waitFor();
    return doEscritorio(p);
  }]]],
  ...['página · venceu', 'página · esgotou', 'página · parou', 'página · trocado', 'página · contato', 'página · contato sem o código', null].map((link) => [{ link }, [[link ?? 'link que não existe', null]]]),
  [DO_PAPEL, [['papel, o código', null], ['papel aberto', codigoDigitado], ['papel recebido', async (p) => {
    await botao(p, 'Recebi').click();
    await sumiu(botao(p, 'Recebi'));
    await semAvisos(p);
    return doEscritorio(p);
  }]]],
  ...['papel · venceu', 'papel · desfeito'].map((link) => [{ ...DO_PAPEL, link }, [[link, null]]]),
];

async function oLayout({ abrir, abrirPagina, fim, ok, conferir, foto, larguras }) {
  const altura = (w) => (w < 700 ? 820 : 900);
  /** Uma peça aberta UMA vez, e a tela passando por cada largura: trocar de arranjo não a fecha. */
  async function percorrer(page, nome, como, pecaDaTela, medidas, comFoto) {
    await page.setViewportSize({ width: 1280, height: 900 });
    const peca = como ? ((await como(page)) ?? page.getByRole('dialog')) : pecaDaTela;
    const naTela = peca === pecaDaTela || !(await peca.first().getAttribute('role').catch(() => null))?.includes('dialog');
    for (const w of medidas) {
      await page.setViewportSize({ width: w, height: altura(w) });
      await conferir(page, `${w}px ${nome}`, peca.first(), naTela ? 'main' : undefined);
      if (!comFoto || !FOTOS.includes(w)) continue;
      await page.setViewportSize({ width: w, height: naTela ? 2600 : 1500 });
      await dormir(300); // o menu do lado acaba de deslizar
      await page.screenshot({ path: foto(`${nome.normalize('NFD').replace(/[^\w ]/g, '').trim().replace(/\s+/g, '-')}-${w}.png`) });
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    for (let i = 0; i < 3 && (await page.getByRole('dialog').or(page.getByRole('alertdialog')).count()); i++) await page.keyboard.press('Escape');
  }
  for (const [modo, trocar, medidas] of [['', undefined, FOTOS], ['com nomes compridos e milhões, ', comNomesEMilhoes, larguras]]) {
    const campos = trocar ? { trocar } : {};
    const nomeDe = (n) => (trocar ? `${n}, no maior` : n);
    for (const [cena, opcoes, pecas] of AS_TELAS) {
      const a = await abrir(1280, { ...opcoes, S: servidor({ cena, ...campos }) });
      if (opcoes.espera === null) await tela(a.page).getByRole('button', { name: 'Ver o pacote do mês', exact: true }).waitFor();
      for (const [nome, como] of pecas) await percorrer(a.page, nomeDe(nome), como, tela(a.page), medidas, true);
      await fim(a, `layout, ${modo}${pecas[0][0]}`);
    }
    for (const [cena, pecas] of DO_GERENTE) {
      const a = await abrir(1280, { token: GERENTE, S: servidor({ nivel: 'gerente', cena, ...campos }) });
      for (const [nome, como] of pecas) await percorrer(a.page, nomeDe(nome), como, tela(a.page), medidas, !trocar);
      await fim(a, `layout, ${modo}${pecas[0][0]}`);
    }
    for (const [k, pecas] of AS_PAGINAS) {
      const a = await abrirPagina(1280, { S: servidor({ k, ...campos }) });
      for (const [nome, como] of pecas) await percorrer(a.page, nomeDe(nome), como, doEscritorio(a.page), medidas, true);
      await fim(a, `layout, ${modo}${pecas[0][0]}`);
    }
  }

  // o maior número que uma loja pode ter, na caixa de cada quantia
  let a = await abrir(375, { S: servidor({ trocar: comNomesEMilhoes }) });
  const valores = await tela(a.page).locator('.font-mono').evaluateAll((els) => els.filter((e) => /R\$/.test(e.textContent)).map((e) => ({ t: e.textContent.replace(/\s/g, ' '), linhas: new Set([...(() => {
    const r = document.createRange();
    r.selectNodeContents(e);
    return r.getClientRects();
  })()].map((c) => Math.round(c.top))).size })));
  ok(valores.length >= 6 && valores.some((v) => v.t === MILHOES) && valores.every((v) => v.linhas === 1), `375px: cada quantia inteira numa linha, também "${MILHOES}" — ${valores.map((v) => `${v.t} em ${v.linhas}`).join(' | ')}`);
  await fim(a, 'layout, os milhões');

  // em volta da largura em que a tabela vira cartões, 1 px por vez
  for (const [onde, opcoes] of [['as partes', { S: servidor({ trocar: comNomesEMilhoes }) }], ['os meses', { caminho: '/financeiro?pacote=meses', espera: '#pacote-meses', S: servidor({ cena: 'pronto', trocar: comNomesEMilhoes }) }]]) {
    a = await abrir(1920, opcoes);
    const emTabela = async (w) => {
      await a.page.setViewportSize({ width: w, height: 900 });
      await dormir(120);
      return (await tela(a.page).locator('table').count()) > 0;
    };
    let [cartoes, tabela] = [375, 1920];
    const vira = (await emTabela(tabela)) && !(await emTabela(cartoes));
    while (vira && tabela - cartoes > 1) {
      const meio = Math.floor((tabela + cartoes) / 2);
      if (await emTabela(meio)) tabela = meio;
      else cartoes = meio;
    }
    const barras = [];
    for (let w = tabela - 6; vira && w <= tabela + 6; w++) {
      await a.page.setViewportSize({ width: w, height: 900 });
      let achados = [];
      await ate(async () => !(achados = await medir(a.page)).length, 1500);
      if (achados.length) barras.push(`${w}px: ${achados.join('; ')}`);
    }
    ok(vira && !barras.length, `${onde}: em volta de ${tabela}px, onde a tabela vira cartões, 1 px por vez, nenhuma barra — ${barras.join(' | ') || 'nenhuma'}`);
    await fim(a, `layout, a virada: ${onde}`);
  }
}

// ── a ordem ─────────────────────────────────────────────────────────────────────────────────────────
const BLOCOS = {
  aSimulacao, aPorta, oMes, asGavetas, mandar, soComOPin, pedirAGerencia, depoisDoEnvio, aCorrecao, aPrimeiraVez, oGerente, osMeses, osAjustes, quemRecebe, oCodigo, aPagina, aPerguntaPelaMetade,
  oLinkFechado, oPapelAvulso, oContatoNovo, asFalhas, oLayout,
};

export default async function roteiroPacoteContador({ nav, base, direto, ok, foto, larguras }) {
  const abertos = new Set();
  async function preparar(w, S) {
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900, acceptDownloads: true });
    abertos.add(ctx);
    await relogioEm(ctx, AGORA);
    await ctx.route('https://wa.me/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: 'de exemplo' }));
    const page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    const erros = [];
    page.on('pageerror', (e) => erros.push(e.message));
    /** O que a página escreveu no registro do navegador. */
    const escritos = [];
    page.on('console', (m) => escritos.push(m.text()));
    await ligarServidor(page, S);
    return { ctx, page, erros, escritos, S };
  }
  /** O Financeiro de quem está logado, já na aba do pacote. */
  async function abrir(w, { token = PRESIDENTE, caminho = '/financeiro?pacote=mes', espera = '#pacote-partes', S = servidor() } = {}) {
    const a = await preparar(w, S);
    await comALojaEscolhida(a.ctx, CENTRO);
    await a.ctx.addInitScript((t) => localStorage.setItem('regen_token', t), token);
    await a.page.goto(base + caminho, { waitUntil: 'domcontentloaded' });
    if (espera) await a.page.waitForSelector(espera);
    return a;
  }
  /** A página do escritório. `login`: o do Regem, de quem usa o mesmo aparelho. */
  async function abrirPagina(w, { S = servidor(), login = null } = {}) {
    const a = await preparar(w, S);
    if (login) await a.ctx.addInitScript((t) => localStorage.setItem('regen_token', t), login);
    await a.page.goto(`${base}/k/${ENDERECO}`, { waitUntil: 'domcontentloaded' });
    await a.page.waitForSelector('[data-pagina-do-escritorio]:not([data-estado="lendo"])');
    return a;
  }
  async function fim({ ctx, erros, S }, rotulo) {
    const achados = [...erros, ...S.desconhecidos.map((x) => `sem resposta gravada: ${x}`)];
    ok(!achados.length, `${rotulo}: sem erro na página, e nada pedido que o servidor não conheça — ${umaLinha(achados.join(' | '), 400) || 'nada'}`);
    abertos.delete(ctx);
    await ctx.close();
  }
  /** Os textos que têm de estar na peça, até o prazo. */
  async function diz(loc, trechos, rotulo, prazo) {
    const v = await chega(loc, trechos.filter(Boolean), prazo);
    ok(v.ok, `${rotulo}${v.ok ? '' : ` — faltou ${umaLinha(v.faltam.join(' | '), 400)}`}`);
  }
  const C = { abrir, abrirPagina, fim, ok, diz, direto, foto, larguras, conferir: conferencias(ok).conferir };

  const so = (process.env.ROTEIRO_SO ?? '').split(',').filter(Boolean);
  const desconhecido = so.find((n) => !BLOCOS[n]);
  if (desconhecido) throw new Error(`Não existe o bloco "${desconhecido}". Existem: ${Object.keys(BLOCOS).join(', ')}.`);
  for (const [nome, bloco] of Object.entries(BLOCOS)) {
    if (so.length && !so.includes(nome)) continue;
    try {
      await bloco(C);
    } catch (e) {
      ok(false, `${nome}: o bloco parou — ${umaLinha(e?.stack ?? e, 700)}`);
    } finally {
      for (const ctx of abertos) await ctx.close().catch(() => {});
      abertos.clear();
    }
  }
}
