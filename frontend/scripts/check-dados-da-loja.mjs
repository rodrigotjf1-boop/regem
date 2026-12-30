// Confere Configurações › Dados e câmeras (`src/lib/dados-da-loja.ts`, `cameras-da-loja.ts`, `casos-da-loja.ts` e `api-dados-da-loja.ts`; protótipo
// `regem-dados-da-loja`, CD-1 a CD-14; migs 624 e 634): as listas da tela contra as do servidor, com os nomes (V74); cada chamada do cliente contra a
// rota e o DTO dela (o caminho existe, e o corpo leva todos os campos obrigatórios e nenhum a mais — V100, V158); toda ação que o servidor devolve tem
// onde aparecer; a gaveta das câmeras e a do caso de vazamento, campo a campo; os códigos de recusa que a tela trata; os caminhos de menu dos textos
// (V65); a página da cópia, aberta com o código (V127); e o "por onde pedir", que o cardápio e a página de vagas mostram.
// Uso: npm run check:dados-da-loja
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const front = join(aqui, '..', 'src');
const back = join(aqui, '..', '..', 'backend', 'src');
const porta = join(back, 'modules', 'dados-da-loja');
const dto = join(porta, 'dto', 'dados-da-loja.dto.ts');
const dtoDasCameras = join(porta, 'dto', 'cameras.dto.ts');
const tmp = mkdtempSync(join(tmpdir(), 'check-dados-da-loja-'));

const ler = (arquivo) => readFileSync(arquivo, 'utf8').replace(/\r\n/g, '\n');
const fonteDe = (arquivo) => ts.createSourceFile(arquivo, ler(arquivo), ts.ScriptTarget.ES2022, true);
/** Os textos de um `export type NOME = 'a' | 'b'`, ou os do campo de uma interface ("NOME.campo"). */
function uniaoDe(arquivo, nome) {
  const [tipo, campo] = nome.split('.');
  let achado = null;
  fonteDe(arquivo).forEachChild((n) => {
    if (campo ? !ts.isInterfaceDeclaration(n) : !ts.isTypeAliasDeclaration(n)) return;
    if (n.name.text === tipo) achado = campo ? n.members.find((m) => m.name?.getText() === campo)?.type : n.type;
  });
  const lista = achado && (ts.isUnionTypeNode(achado) ? achado.types : [achado]).map((t) => (ts.isLiteralTypeNode(t) && ts.isStringLiteral(t.literal) ? t.literal.text : null));
  assert.ok(lista && !lista.includes(null), `${nome} em ${arquivo}: só textos`);
  return lista;
}
const dtos = readdirSync(join(porta, 'dto')).filter((a) => a.endsWith('.dto.ts')).map((a) => join(porta, 'dto', a));
/** Os campos de um DTO da área, com os da classe de que ele herda: `{ campo: obrigatório? }`. */
function camposDoDto(classe) {
  let campos = null;
  for (const arquivo of dtos)
    fonteDe(arquivo).forEachChild((n) => {
      if (!ts.isClassDeclaration(n) || n.name?.text !== classe) return;
      const mae = n.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0]?.expression.getText();
      campos = mae ? camposDoDto(mae) : {};
      for (const m of n.members) if (ts.isPropertyDeclaration(m)) campos[m.name.getText()] = !m.questionToken;
    });
  assert.ok(campos, `${classe} não está nos DTOs`);
  return campos;
}
/** As rotas de cada controlador do arquivo, "MÉTODO /caminho": cada um com o prefixo dele. */
function rotasDe(arquivo) {
  const [, ...cada] = ler(arquivo).split(/^(?=@Controller\()/m);
  assert.ok(cada.length, `nenhum controlador em ${arquivo}`);
  return cada.flatMap((texto) => {
    const base = /^@Controller\('([^']+)'\)/.exec(texto)?.[1];
    assert.ok(base, `o prefixo de ${arquivo}`);
    return [...texto.matchAll(/^ {2}@(Get|Post|Put|Patch|Delete)\((?:'([^']*)')?\)/gm)].map(([, m, c]) => `${m.toUpperCase()} /${base}${c ? `/${c}` : ''}`);
  });
}
/** O módulo em JavaScript, no rascunho, com os vizinhos trocados pelos que já estão lá. */
async function abrir(nome, arquivo, vizinhos = {}) {
  let js = ts.transpileModule(ler(arquivo), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  for (const [de, para] of Object.entries(vizinhos)) js = js.split(`from '${de}'`).join(`from './${para}.mjs'`);
  const soltos = [...js.matchAll(/^import .* from ['"]([^'"]+)['"]/gm)].map((m) => m[1]).filter((c) => !/^\.\/[\w-]+\.mjs$/.test(c));
  assert.deepEqual(soltos, [], `${nome} importa ${soltos.join(', ')}: ponha o vizinho no rascunho`);
  writeFileSync(join(tmp, `${nome}.mjs`), js);
  return import(pathToFileURL(join(tmp, `${nome}.mjs`)).href);
}
const ordenada = (l) => [...l].sort();
const trechos = (pasta) => readdirSync(pasta, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? trechos(join(pasta, e.name)) : /\.tsx?$/.test(e.name) && !/spec\.ts$/.test(e.name) ? [join(pasta, e.name)] : []));

try {
  // O servidor de verdade nas contas puras: só o calendário, que esta conferência não usa, fica de fora.
  const deFora = (nomes, porque) => nomes.map((f) => `export const ${f} = () => { throw new Error('${porque} não entra nesta conferência'); };`).join('\n');
  writeFileSync(join(tmp, 'calendario.mjs'), deFora(['somarDias', 'somarMeses', 'diaDaSemana', 'diasEntre', 'eventosDaRegra', 'somarExpedientes'], 'o calendário'));
  writeFileSync(join(tmp, 'quem-abre.mjs'), deFora(['abre'], 'o perfil'));
  const s = await abrir('regras', join(porta, 'dados.regras.ts'), { '../../common/data': 'calendario', '../perfil-cliente/calendario-regra': 'calendario' });
  await abrir('br', join(front, 'lib', 'br.ts'));
  const c = await abrir('dados', join(front, 'lib', 'dados-da-loja.ts'), { './br': 'br' });

  // ── V74: as listas da tela são as do servidor, com os mesmos nomes ──
  assert.deepEqual(c.SITUACOES.map((x) => x.v), [...s.SITUACOES], 'as situações, na ordem');
  assert.deepEqual(Object.fromEntries(c.QUEM_PEDIU.map((x) => [x.v, x.rotulo])), s.NOME_DE_QUEM, 'quem pediu');
  assert.deepEqual(Object.fromEntries(c.POR_ONDE_PEDIU.map((x) => [x.v, x.rotulo])), s.NOME_DE_POR_ONDE, 'por onde pediu');
  assert.deepEqual(c.O_QUE_QUER.map((x) => x.v), s.QUER.filter((q) => q !== 'promocao'), 'o que a pessoa quer: "não receber promoção" para na hora, no SAIR');
  assert.deepEqual([c.DIAS_DA_LEI, c.GUARDA_PADRAO, c.GUARDA_MAX, [...c.FOLGAS]], [s.DIAS_DA_LEI, s.GUARDA_PADRAO, s.GUARDA_MAX, [...s.FOLGAS]], 'os números da área');
  const tipos = join(front, 'lib', 'dados-da-loja.ts');
  const regras = join(porta, 'dados.regras.ts');
  for (const nome of ['AcaoDoPedido', 'Fecho', 'VerboQueConfirma', 'SituacaoDoPedido']) assert.deepEqual(ordenada(uniaoDe(tipos, nome)), ordenada(uniaoDe(regras, nome)), nome);
  assert.deepEqual(ordenada(Object.keys(c.TOM)), ordenada(uniaoDe(join(porta, 'dados.frases.ts'), 'Tom')), 'cada tom do servidor tem a cor dele');
  const doDto = (nome) => [...(new RegExp(`export const ${nome} = \\[([^\\]]+)\\]`).exec(ler(dto))?.[1] ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(c.O_QUE_QUER.map((x) => x.v), doDto('QUER_DA_TELA'), 'o que a porta aceita que a pessoa queira');
  const ajustesDoServidor = [...(/POR_ONDE_PEDEM = \[([^\]]+)\]/.exec(ler(dto))?.[1] ?? /POR_ONDE_PEDEM = \[([^\]]+)\]/.exec(ler(join(porta, 'os-ajustes.ts')))?.[1] ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(c.POR_ONDE_PEDEM.map((x) => x.v), ajustesDoServidor, 'por onde a pessoa pede');
  // O e-mail se confere igual nos dois lados: o que a tela deixa salvar, a porta aceita.
  const forma = /EMAIL_OU_VAZIO = \/\^\(\?:(.+)\)\?\$\//.exec(ler(dto))?.[1];
  assert.ok(forma && ler(tipos).includes(`!/^${forma}$/.test(`), 'a forma do e-mail é a da porta');

  // ── As câmeras: os lugares com o nome e a frase, quem vê, o que se acerta, o texto da placa e os limites ──
  const [telaDasCameras, regrasDasCameras] = [join(front, 'lib', 'cameras-da-loja.ts'), join(porta, 'cameras.regras.ts')];
  const cam = await abrir('cameras', telaDasCameras);
  const sc = await abrir('regras-das-cameras', regrasDasCameras, { '../vencimento-regras/vencimento-regras': 'calendario', './dados.regras': 'regras' });
  assert.deepEqual(cam.LUGARES.map((l) => [l.v, l.rotulo]), sc.LUGARES.map((l) => [l, sc.NOME_DO_LUGAR[l]]), 'os lugares, na ordem, com o nome');
  assert.deepEqual(cam.LUGARES_DA_PLACA.map((l) => [l.v, l.no]), sc.LUGARES_DA_PLACA.map((l) => [l, sc.noLugar(l)]), 'como o lugar entra na frase');
  for (const l of cam.LUGARES) assert.equal(sc.lugarIntimo(l.rotulo), null, `a lista não oferece ${l.rotulo}`);
  assert.deepEqual(['equipe', ...cam.DE_FORA.map((x) => x.v)], [...sc.PAPEIS_DE_QUEM_VE], 'quem vê as imagens');
  for (const nome of ['SituacaoDasCameras', 'TipoDeAcerto', 'FaltaDizer', 'PapelDeQuemVe']) assert.deepEqual(ordenada(uniaoDe(telaDasCameras, nome)), ordenada(uniaoDe(regrasDasCameras, nome)), nome);
  assert.equal(cam.TEXTO_DA_PLACA.join(' '), sc.TEXTO_DA_PLACA, 'o texto da placa');
  assert.deepEqual([[...c.GUARDAS_DO_COMBINADO], [...c.MESES_DE_NOVO]], [[...sc.GUARDAS_DO_COMBINADO], [...sc.MESES_DE_NOVO]], 'os dias e os meses que os ajustes oferecem');
  const numeroDe = (arquivo, nome) => Number(new RegExp(`const ${nome} = (\\d+)`).exec(ler(arquivo))?.[1]);
  for (const nome of ['MAX_CAMERAS', 'MAX_DE_QUEM_VE']) assert.equal(cam[nome], numeroDe(dtoDasCameras, nome), nome);
  assert.equal(numeroDe(telaDasCameras, 'GUARDA_MAX'), s.GUARDA_MAX, 'quantos dias o gravador pode guardar');

  // ── Se vazar: o que houve, o aparelho, os grupos de dado, os passos, as perguntas e como cada coisa saiu são os do servidor ──
  const [telaDosCasos, regrasDoVazamento, casoLido, frasesDoCaso] = [join(front, 'lib', 'casos-da-loja.ts'), ...['vazamento.regras.ts', 'caso-lido.ts', 'caso.frases.ts'].map((a) => join(porta, a))];
  const v = await abrir('casos', telaDosCasos, { './dados-da-loja': 'dados' });
  const sv = await abrir('vazamento', regrasDoVazamento, {
    '../../common/data': 'calendario', '../governo/governo.dias': 'calendario', '../perfil-cliente/calendario-regra': 'calendario', '../vencimento-regras/vencimento-regras': 'calendario',
    './dados.regras': 'regras', './quem-abre': 'quem-abre',
  });
  assert.deepEqual(v.O_QUE_HOUVE.map((x) => [x.v, x.rotulo]), sv.O_QUE_HOUVE.map((x) => [x, sv.NOME_DO_QUE_HOUVE[x]]), 'o que houve, na ordem, com o nome');
  assert.deepEqual(v.GRUPOS.map((x) => [x.v, x.rotulo]), sv.GRUPOS.map((g) => [g, sv.NOME_DO_GRUPO[g]]), 'que dado dava para ver, na ordem, com o nome');
  for (const [nome, lista, arquivo = casoLido] of [['Aparelho', v.APARELHOS, regrasDoVazamento], ['Como', v.COMOS], ['AvisouPor', v.AVISOU_POR]]) assert.deepEqual(lista.map((x) => x.v), uniaoDe(arquivo, nome), `as escolhas de ${nome}`);
  for (const [daTela, arquivo, doServidor = daTela] of [
    ...['OQueHouve', 'Aparelho', 'GrupoDeDado', 'PassoDoRegem', 'PassoDaLoja', 'PerguntaId', 'Resposta'].map((n) => [n, regrasDoVazamento]),
    ...['Como', 'AvisouPor', 'AnexoDoCaso.tipo', 'EnvioDoCaso.porOnde'].map((n) => [n, casoLido]),
    ['EnvioDoCaso.situacao', casoLido, 'SituacaoDoEnvio'], ['EnvioDoCaso.para', casoLido, 'ParaOnde'], ['CasoDoPresidente.situacao', regrasDoVazamento, 'SituacaoDoCaso'], ['AcaoDoCaso', frasesDoCaso],
  ])
    assert.deepEqual(ordenada(uniaoDe(telaDosCasos, daTela)), ordenada(uniaoDe(arquivo, doServidor)), daTela);
  // Cada ação tem o diálogo dela, e as duas que não descem ao pé têm o botão no quadro. Os passos do Regem não passam pelo "Já fiz".
  const oCaso = ler(join(front, 'components', 'dados-da-loja', 'o-caso.tsx'));
  const acoesDoCaso = uniaoDe(frasesDoCaso, 'AcaoDoCaso');
  for (const a of acoesDoCaso) assert.ok(a === 'registro' ? oCaso.includes("a === 'registro' ? void baixar(") : oCaso.includes(`case '${a}':`), `o caso abre "${a}"`);
  assert.deepEqual(acoesDoCaso.filter((a) => !v.acoesDoPeDoCaso([a]).length).sort(), ['dms', 'responder'], 'as que ficam no quadro delas');
  for (const a of ['dms', 'responder']) assert.ok(oCaso.includes(`onClick={() => aoAbrir({ qual: '${a}' })}`), `"${a}" tem o botão no quadro`);
  for (const p of sv.PASSOS_DO_REGEM) assert.ok(oCaso.includes(`aberto.passo.id === '${p}'`), `o passo "${p}" tem o diálogo dele`);

  // ── Toda ação que o servidor devolve tem onde aparecer na gaveta ──
  const gaveta = ler(join(front, 'components', 'dados-da-loja', 'gaveta-do-pedido.tsx'));
  const emQuemE = [...(/EM_QUEM_E: readonly AcaoDoPedido\[\] = \[([^\]]+)\]/.exec(gaveta)?.[1] ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.ok(emQuemE.length && gaveta.includes("g.acoes.includes('separei')"), 'as ações de conferir ficam em "Quem é", e a de separar, junto do que a loja tem');
  const cabe = new Set([...c.NO_PE, ...emQuemE, 'separei']);
  const sim = [true, false];
  let vistos = 0;
  for (const quem of s.QUEM)
    for (const quer of s.QUER)
      for (const ligado of sim)
        for (const peloCodigo of sim)
          for (const temCelular of sim)
            for (const conferido of sim)
              for (const separado of sim)
                for (const feitoDia of [null, '2027-05-20'])
                  for (const cashback of [0, 900]) {
                    const p = { quem, quer, dia: '2027-05-12', ligado, peloCodigo, temCelular, conferido, separado, feitoDia, cashback };
                    const acoes = s.acoesDoPedido(p, 'presidente');
                    for (const a of acoes) assert.ok(cabe.has(a), `a gaveta não mostra "${a}" (${quem}, ${quer})`);
                    // Nada fica sem saída: aberto, dá para encerrar; feito, dá para baixar a prova. E o "respondido" só com o "Responder" à vista.
                    if (quer !== 'promocao') assert.ok(acoes.includes(feitoDia ? 'prova' : 'fechar'), `${quem}, ${quer}: sem saída`);
                    if (s.fechosDoPedido(p).includes('respondido')) assert.ok(acoes.includes('responder'), `${quem}, ${quer}: "respondido" sem o texto da resposta`);
                    vistos++;
                  }
  assert.deepEqual(c.acoesDoPe(['fechar', 'cadastro', 'cashback', 'apagar']), ['apagar', 'cashback', 'fechar'], 'o principal vem primeiro, e o de conferir não desce ao pé');

  // ── O que se escreve para confirmar é a mesma frase dos dois lados ──
  for (const verbo of ['apagar', 'enviar', 'entregar']) {
    assert.equal(c.fraseQueConfirma(verbo, 51), s.fraseQueConfirma(verbo, 51));
    for (const escrito of [`${verbo} 51`, `  ${verbo.toUpperCase()}   51 `, `${verbo}51`, `${verbo} 5`, verbo, '51', ''])
      assert.equal(c.confirmouEscrevendo(verbo, 51, escrito), s.confirmouEscrevendo(verbo, 51, escrito), `"${escrito}"`);
  }

  // ── V100 e V158: cada chamada do cliente existe na porta e leva só o que o DTO lê, com tudo o que ele exige ──
  writeFileSync(
    join(tmp, 'api.mjs'),
    `export class ApiError extends Error { constructor(e) { super(e.message); Object.assign(this, e); } }
export const MSG_MUITAS_CHAMADAS = 'muitas'; export const apiBase = () => ''; export const clearToken = () => {}; export const getJwt = () => null; export const getUnidadeAtual = () => null;`,
  );
  await abrir('anexo', join(front, 'lib', 'anexo-do-servidor.ts'));
  const { apiDados } = await abrir('cliente', join(front, 'lib', 'api-dados-da-loja.ts'), { './api': 'api', './anexo-do-servidor': 'anexo' });
  const publica = await abrir('publica', join(front, 'lib', 'api-copia-publica.ts'), { './api': 'api' });
  const chamadas = [];
  globalThis.fetch = async (url, o = {}) => {
    const corpo = o.body instanceof FormData ? Object.fromEntries(o.body.entries()) : o.body ? JSON.parse(o.body) : undefined;
    chamadas.push({ metodo: o.method ?? 'GET', url: String(url), corpo, opcoes: o });
    return { ok: true, status: 200, headers: new Headers(), json: async () => ({}), blob: async () => new Blob(['x'], { type: 'application/pdf' }) };
  };
  const controladores = readdirSync(porta).filter((a) => a.endsWith('.controller.ts')).map((a) => join(porta, a));
  const rotas = controladores.flatMap(rotasDe);
  assert.equal(new Set(rotas).size, rotas.length, 'nenhuma rota repetida');

  const HOJE = '2027-05-20';
  const lojas = [{ id: 'l1', nome: 'Loja Centro', hoje: HOJE }];
  const branco = { ...c.pedidoEmBranco(lojas, [{ lojaId: 'l1', dias: 15 }], HOJE), nome: ' Bruna Teles ' };
  const comTelefone = { ...branco, telefone: '(11) 90000-0000' };
  const daEquipe = { ...comTelefone, quem: 'equipe', pessoa: { id: 'p1', nome: 'Rafael', detalhe: '' } };
  const filmado = { ...comTelefone, quem: 'outra', quer: 'gravacao', gravadoDia: '2027-05-16', gravadoDe: '21:30', gravadoAte: '22:10', gravadoOnde: ' Caixa ', guardaDias: '15' };
  const versao = 3;
  const pin = '730951';
  const foto = new File(['x'], 'pedido.pdf', { type: 'application/pdf' });
  const FILTRO = { situacao: 'pronto', busca: 'ana', unidadeId: 'l1', pagina: 2 };
  const ENTREGA = { versao, a: 'policia', papel: 'BO 1', recebeu: 'Investigador', dia: HOJE, pin };
  // Uma loja com tudo: as câmeras guardadas e uma nova, quem é da equipe e quem é de fora, a placa posta e a que falta.
  const ESTADO = {
    cameras: [{ id: 'c1', lugar: 'salao', nome: null, mostra: 'Mesas e entrada', pegaPorta: false }, { id: 'c2', lugar: 'outro', nome: 'Varanda', mostra: null, pegaPorta: false }],
    quem: [{ id: 'q1', papel: 'equipe', nome: 'Paulo Reis', colaboradorId: 'p1' }, { id: 'q2', papel: 'instalou', nome: null, colaboradorId: null }],
    placas: [{ lugar: 'entrada', postaEm: '2027-03-09' }], guardaDias: 30, som: false, avisoDocumentoId: 'd1',
  };
  const aberta = cam.formDasCameras({ tem: true, estado: ESTADO });
  const cheia = { ...aberta, cameras: [...aberta.cameras, { ...cam.cameraEmBranco('n1'), lugar: 'fundos', mostra: ' Entrega ' }], quem: [...aberta.quem, { chave: 'n2', id: null, papel: 'equipe', nome: 'Marina', colaboradorId: 'p2' }] };
  const base = 'GET /dados-da-loja';
  const post = (acao) => `POST /dados-da-loja/pedidos/:id/${acao}`;
  const AJUSTES = { porOnde: 'dois', email: 'a@loja.invalid', oferecerCardapio: false, folgaDias: '3', guardaImagemDias: '15', perguntarMeses: '12', gerenteCameras: false };
  // Dois casos: o celular furtado, com tudo dito, e o dado que foi à pessoa errada. Em cada um, o que sobrou de outra escolha, para ver que não vai.
  const doCaso = (acao) => `POST /dados-da-loja/casos/:id/${acao}`;
  const emBranco = { ...v.casoEmBranco([{ id: 'l1' }]), soubeDia: HOJE, soubeHora: '08:05' };
  const sumiu = {
    ...emBranco, oQue: 'aparelho', aparelho: 'celular', como: 'furtado', foiDia: HOJE, foiHora: '07:50', usavaId: 'p1', equipamentoId: 'e1', whatsappNele: 'sim', descricao: ' sobrou ', dados: ['notas'], quantas: '3',
  };
  const errada = { ...emBranco, oQue: 'pessoa_errada', descricao: ' A planilha foi ao grupo errado. ', dados: ['clientes', 'notas'], quantas: '40', aparelho: 'tablet', como: 'perdido', usavaId: 'p1', whatsappNele: 'nao' };
  const PASSO = { dia: HOJE, hora: '08:40', numero: '' };
  const AVISO = { pessoas: true, anpd: true, dia: HOJE, numero: ' 00261.000001 ', receberam: '1167', porOnde: 'varios' };
  const AO_ADVOGADO = { versao, texto: 'Sumiu um celular da loja.', escrito: 'enviar 12', pin };
  const NAO_AVISAR = { versao, motivo: 'O aparelho estava bloqueado e voltou no mesmo dia.', pin };
  const CONTATO = { escritorio: null, whatsapp: '(11) 90000-0000', email: 'a@loja.invalid', visto: 'a1b2', pin };
  /** [a chamada, a rota, o DTO, quais campos opcionais vão] */
  const CASOS = [
    [() => apiDados.listar(), `${base}/pedidos`, null, []],
    [() => apiDados.listar({ situacao: 'todos', busca: '', unidadeId: '', pagina: 1 }), `${base}/pedidos`, null, []],
    [() => apiDados.listar(FILTRO), `${base}/pedidos`, 'ListarPedidosDto', ['situacao', 'busca', 'unidadeId', 'pagina']],
    [() => apiDados.abrir('x1'), `${base}/pedidos/:id`, null, []],
    [() => apiDados.abrirSaida('x1'), `${base}/saidas/:id`, null, []],
    [() => apiDados.noAtendimento(), `${base}/no-atendimento`, null, []],
    [() => apiDados.equipe(''), `${base}/equipe`, null, []],
    [() => apiDados.equipe('raf'), `${base}/equipe`, 'BuscarEquipeDto', ['busca']],
    [() => apiDados.pin(), `${base}/pin`, null, []],
    [() => apiDados.criar(c.corpoDoPedido(branco, 'k')), 'POST /dados-da-loja/pedidos', 'NovoPedidoDto', ['lojaId']],
    [() => apiDados.criar(c.corpoDoPedido(comTelefone, 'k')), 'POST /dados-da-loja/pedidos', 'NovoPedidoDto', ['lojaId', 'telefone']],
    [() => apiDados.criar(c.corpoDoPedido(daEquipe, 'k')), 'POST /dados-da-loja/pedidos', 'NovoPedidoDto', ['lojaId', 'colaboradorId']],
    [() => apiDados.criar(c.corpoDoPedido(filmado, 'k')), 'POST /dados-da-loja/pedidos', 'NovoPedidoDto', ['lojaId', 'gravadoDia', 'gravadoDe', 'gravadoAte', 'gravadoOnde', 'guardaDias']],
    [() => apiDados.cadastro('x1', { versao, telefone: '11900000000' }), post('cadastro'), 'LigarCadastroDto', ['telefone']],
    [() => apiDados.cadastro('x1', { versao, colaboradorId: 'p1' }), post('cadastro'), 'LigarCadastroDto', ['colaboradorId']],
    [() => apiDados.codigo('x1', versao), post('codigo'), 'VersaoDoPedidoDto', []],
    [() => apiDados.conferirCodigo('x1', '482913'), post('conferir-codigo'), 'ConferirCodigoDto', []],
    [() => apiDados.documento('x1', { versao, ehEla: true, dia: HOJE }), post('documento'), 'DocumentoVistoDto', []],
    [() => apiDados.separei('x1', { versao, onde: 'pendrive', dia: HOJE }), post('separei'), 'SepareiDto', []],
    [() => apiDados.lembrar('x1', versao), post('lembrar'), 'VersaoDoPedidoDto', []],
    [() => apiDados.fechar('x1', { versao, como: 'desistiu' }), post('fechar'), 'FecharPedidoDto', []],
    [() => apiDados.fechar('x1', { versao, como: 'corrigido', nome: 'Bruna Teles' }), post('fechar'), 'FecharPedidoDto', ['nome']],
    [() => apiDados.cashback('x1', { versao, texto: 'Oi, Bruna.', escrito: 'enviar 51' }), post('cashback'), 'AvisarDoCashbackDto', []],
    [() => apiDados.apagar('x1', { versao, visto: { pedidos: 4 }, escrito: 'apagar 51', pin }), post('apagar'), 'ApagarDadosDto', []],
    [() => apiDados.copia('x1', { versao, como: 'link', escrito: 'entregar 52', pin }), post('copia'), 'EntregarCopiaDto', []],
    [() => apiDados.entregarGravacao('x1', ENTREGA, null), post('entregar-gravacao'), 'EntregarGravacaoDto', []],
    // O arquivo vai no mesmo envio, no campo que a porta espera, e não é um campo do DTO.
    [() => apiDados.entregarGravacao('x1', ENTREGA, foto), post('entregar-gravacao'), 'EntregarGravacaoDto', ['arquivo']],
    [() => apiDados.baixarCopia('x1', 51), `${base}/pedidos/:id/copia`, null, []],
    [() => apiDados.baixarProva('x1', 51), `${base}/pedidos/:id/prova`, null, []],
    [() => apiDados.baixarPedidoAssinado('x1', 51), `${base}/pedidos/:id/pedido-assinado`, null, []],
    [() => apiDados.ajustes(), `${base}/ajustes`, null, []],
    [() => apiDados.salvarAjustes(c.corpoDosAjustes(AJUSTES, Object.keys(AJUSTES), versao)), 'PUT /dados-da-loja/ajustes', 'SalvarAjustesDto', Object.keys(AJUSTES)],
    [() => apiDados.cameras(null), `${base}/cameras`, null, []],
    [() => apiDados.cameras('l1'), `${base}/cameras`, 'VerCamerasDto', ['lojaId']],
    [() => apiDados.mudarCameras(cam.corpoDasCameras(cheia, 'l1', versao)), 'PUT /dados-da-loja/cameras', 'MudarCamerasDto', ['lojaId']],
    [() => apiDados.mudarCameras(cam.corpoDasCameras(cam.SEM_CAMERA, 'l1', 0)), 'PUT /dados-da-loja/cameras', 'MudarCamerasDto', ['lojaId']],
    [() => apiDados.acertarCamera(cam.corpoDoAcerto({ tipo: 'som', alvo: null }, 'l1', HOJE), null), 'POST /dados-da-loja/cameras/acerto', 'AcertarCameraDto', ['lojaId']],
    [() => apiDados.acertarCamera(cam.corpoDoAcerto({ tipo: 'gravador', alvo: null, dias: 30 }, 'l1', HOJE), null), 'POST /dados-da-loja/cameras/acerto', 'AcertarCameraDto', ['lojaId', 'dias']],
    [() => apiDados.acertarCamera(cam.corpoDoAcerto({ tipo: 'placa', alvo: 'fundos' }, 'l1', HOJE), foto), 'POST /dados-da-loja/cameras/acerto', 'AcertarCameraDto', ['lojaId', 'alvo', 'arquivo']],
    [() => apiDados.conferiCameras('l1', versao), 'POST /dados-da-loja/cameras/conferi', 'ConferiCamerasDto', ['lojaId']],
    [() => apiDados.fotoDaCamera('f1'), `${base}/cameras/fotos/:id`, null, []],
    [() => apiDados.baixarPlaca(), `${base}/placa`, null, []],
    [() => apiDados.folha(), `${base}/folha`, null, []],
    [() => apiDados.conferiFolha('a1b2'), 'POST /dados-da-loja/folha/conferi', 'ConferiFolhaDto', []],
    [() => apiDados.baixarFolha(), `${base}/folha/pdf`, null, []],
    [() => apiDados.casos(), `${base}/casos`, null, []],
    [() => apiDados.opcoesDoCaso('l1'), `${base}/casos/opcoes`, 'OpcoesDoCasoDto', ['lojaId']],
    [() => apiDados.abrirCaso(v.corpoDoCaso(sumiu, 'k')), 'POST /dados-da-loja/casos', 'NovoCasoDto', ['lojaId', 'foiDia', 'foiHora', 'aparelho', 'como', 'usavaId', 'equipamentoId', 'whatsappNele']],
    [() => apiDados.abrirCaso(v.corpoDoCaso(errada, 'k')), 'POST /dados-da-loja/casos', 'NovoCasoDto', ['lojaId', 'descricao', 'dados', 'quantas']],
    [() => apiDados.caso('x1'), `${base}/casos/:id`, null, []],
    [() => apiDados.passoFeito('x1', v.corpoDoPasso(versao, 'chip', PASSO), null), doCaso('passo'), 'PassoFeitoDto', []],
    [() => apiDados.passoFeito('x1', v.corpoDoPasso(versao, 'boletim', { ...PASSO, numero: ' 1234/2027 ' }), foto), doCaso('passo'), 'PassoFeitoDto', ['numero', 'arquivo']],
    [() => apiDados.desmarcarPasso('x1', versao, 'chip'), doCaso('desmarcar'), 'DesmarcarPassoDto', []],
    [() => apiDados.tirarDosAparelhos('x1', versao), doCaso('sessoes'), 'SoAVersaoDto', []],
    [() => apiDados.desligarAparelho('x1', versao), doCaso('aparelho'), 'DesligarAparelhoDto', []],
    [() => apiDados.desligarAparelho('x1', versao, 'Servidor do Centro'), doCaso('aparelho'), 'DesligarAparelhoDto', ['nome']],
    [() => apiDados.conferirOPin('x1', versao), doCaso('pins'), 'SoAVersaoDto', []],
    [() => apiDados.fotosDoAparelho('x1', versao, true), doCaso('fotos'), 'FotosDoAparelhoDto', []],
    [() => apiDados.responderPerguntas('x1', versao, { saude: 'sim' }), doCaso('respostas'), 'ResponderDto', []],
    [() => apiDados.corrigirCaso('x1', v.corpoDaCorrecao(sumiu, versao)), doCaso('corrigir'), 'CorrigirCasoDto', []],
    [() => apiDados.avisarADms('x1', versao), doCaso('dms'), 'SoAVersaoDto', []],
    // Por e-mail quem manda é o Regem: vão a frase e o PIN. Pelo WhatsApp só abre a conversa.
    [() => apiDados.mandarPorEmail('x1', AO_ADVOGADO), doCaso('advogado'), 'MandarAoAdvogadoDto', ['escrito', 'pin']],
    [() => apiDados.abrirNoWhatsapp('x1', versao, AO_ADVOGADO.texto), doCaso('advogado'), 'MandarAoAdvogadoDto', []],
    [() => apiDados.jaAvisei('x1', v.corpoDoAviso(versao, { ...AVISO, numero: '', receberam: '', porOnde: '' }), null), doCaso('avisei'), 'JaAviseiDto', []],
    [() => apiDados.jaAvisei('x1', v.corpoDoAviso(versao, AVISO), foto), doCaso('avisei'), 'JaAviseiDto', ['numero', 'receberam', 'porOnde', 'arquivo']],
    [() => apiDados.naoAvisar('x1', NAO_AVISAR), doCaso('nao-avisar'), 'NaoAvisarDto', []],
    [() => apiDados.naoAvisar('x1', { ...NAO_AVISAR, quemAjudou: 'Dr. Exemplo' }), doCaso('nao-avisar'), 'NaoAvisarDto', ['quemAjudou']],
    [() => apiDados.jaDeclarei('x1', versao, HOJE, null), doCaso('declarei'), 'DeclareiDto', []],
    [() => apiDados.jaDeclarei('x1', versao, HOJE, foto), doCaso('declarei'), 'DeclareiDto', ['arquivo']],
    [() => apiDados.jaCompletei('x1', versao, HOJE), doCaso('completei'), 'CompleteiDto', []],
    [() => apiDados.baixarRegistro('x1', 12), `${base}/casos/:id/registro`, null, []],
    [() => apiDados.baixarAnexoDoCaso('x1', 'a1', 'boletim-caso-12'), `${base}/casos/:id/anexos/:anexoId`, null, []],
    [() => apiDados.advogado(), `${base}/advogado`, null, []],
    [() => apiDados.salvarAdvogado(CONTATO), 'PUT /dados-da-loja/advogado', 'SalvarAdvogadoDto', []],
    [() => publica.verCopia('e1'), 'GET /publico/dados/:endereco', null, []],
    [() => publica.abrirCopia('e1', 'K7PX-9MTR'), 'POST /publico/dados/:endereco/abrir', 'AbrirCopiaDto', []],
  ];
  /** As portas em que um arquivo pode ir junto: ele chega ao lado dos campos, e não é um deles. */
  const COM_ARQUIVO = ['EntregarGravacaoDto', 'AcertarCameraDto', 'PassoFeitoDto', 'JaAviseiDto', 'DeclareiDto'];
  const cadaPorta = controladores.flatMap((a) => ler(a).split('\n\n'));
  for (const classe of COM_ARQUIVO)
    assert.ok(cadaPorta.some((p) => p.includes(`lerPelaPorta(${classe}, corpo)`) && p.includes('@UseInterceptors(...ENVIO_DA_ADMISSAO)')), `${classe}: o arquivo entra pelo mesmo envio dos papéis da admissão`);
  assert.ok(ler(join(back, 'modules', 'admissao', 'arquivo-da-admissao.ts')).includes("FileInterceptor('arquivo'"), 'o campo do arquivo é o que a porta espera');
  const caminho = (rota) => new RegExp(`^${rota.replace(/^\w+ /, '').replace(/:\w+/g, '[^/?]+')}$`);
  for (const [chamar, rota, classe, opcionais] of CASOS) {
    chamadas.length = 0;
    await chamar();
    assert.equal(chamadas.length, 1, `${rota}: uma chamada`);
    const [{ metodo, url, corpo }] = chamadas;
    assert.ok(rotas.includes(rota), `${rota} existe na porta`);
    assert.equal(metodo, rota.split(' ')[0], `${rota}: o método`);
    const [semConsulta, consulta] = url.split('?');
    assert.match(semConsulta, caminho(rota), `${rota}: o caminho`);
    if (!classe) {
      assert.ok(!consulta && Object.keys(corpo ?? {}).length === 0, `${rota}: não leva nada`);
      continue;
    }
    const campos = { ...camposDoDto(classe), ...(COM_ARQUIVO.includes(classe) ? { arquivo: false } : {}) };
    const mandados = consulta ? [...new URLSearchParams(consulta).keys()] : Object.keys(corpo);
    const obrigatorios = Object.keys(campos).filter((k) => campos[k]);
    assert.deepEqual(ordenada(mandados), ordenada([...obrigatorios, ...opcionais]), `${rota}: os campos que vão e os de ${classe}`);
    for (const k of opcionais) assert.equal(campos[k], false, `${classe}.${k} é opcional`);
  }
  assert.deepEqual(ordenada(new Set(CASOS.map(([, rota]) => rota))), ordenada(rotas), 'as rotas da porta e as desta tabela');
  assert.deepEqual(Object.keys(apiDados).filter((nome) => !CASOS.some(([chamar]) => String(chamar).includes(`apiDados.${nome}(`))), [], 'as chamadas do cliente que ninguém conferiu');

  // ── Os valores de cada corpo ──
  assert.deepEqual(c.corpoDoPedido(comTelefone, 'k'), { chave: 'k', nome: 'Bruna Teles', quem: 'cliente', quer: 'copia', porOnde: 'whatsapp', dia: HOJE, lojaId: 'l1', telefone: '11900000000' });
  assert.equal(c.corpoDoPedido({ ...comTelefone, quem: 'outra' }, 'k').telefone, undefined, 'quem é de fora não tem cadastro para achar');
  assert.equal(c.corpoDoPedido(filmado, 'k').telefone, undefined, 'a gravação não sai pelo cadastro de ninguém');
  assert.deepEqual([c.corpoDoPedido(filmado, 'k').gravadoOnde, c.corpoDoPedido(filmado, 'k').guardaDias], ['Caixa', 15]);
  assert.equal(c.corpoDoPedido({ ...filmado, quer: 'copia' }, 'k').gravadoDia, undefined, 'o que sobrou da gravação não vai com outro pedido');
  assert.equal(branco.guardaDias, '15', 'o gravador guarda o que o último pedido da loja disse');
  assert.equal(c.pedidoEmBranco([...lojas, { ...lojas[0], id: 'l2' }], [], HOJE).lojaId, '', 'com duas lojas, a pessoa escolhe');
  assert.deepEqual(c.corpoDosAjustes({ ...AJUSTES, email: ' a@loja.invalid ' }, ['email', 'folgaDias', 'guardaImagemDias', 'gerenteCameras'], 4), { versao: 4, email: 'a@loja.invalid', folgaDias: 3, guardaImagemDias: 15, gerenteCameras: false }, 'vai só o que mudou');
  const lidos = { ...AJUSTES, email: null, folgaDias: 3, guardaImagemDias: 15, perguntarMeses: 12 };
  assert.deepEqual(c.ajustesNaTela(lidos), { ...AJUSTES, email: '' }, 'cada ajuste salvo volta à tela com o mesmo valor');
  // O gravador que está em Câmeras manda: quem anota o pedido não diz de novo, e o servidor recusaria um número velho.
  const registrado = { ...filmado, ...c.guardaDaLoja([{ lojaId: 'l1', dias: 45, registrado: true }, { lojaId: 'l2', dias: 20, registrado: false }], 'l1') };
  assert.deepEqual([registrado.guardaDias, registrado.guardaRegistrada, 'guardaDias' in c.corpoDoPedido(registrado, 'k')], ['45', true, false]);
  assert.deepEqual(c.guardaDaLoja([{ lojaId: 'l1', dias: 45, registrado: true }], 'l2'), { guardaDias: '30', guardaRegistrada: false }, 'a loja que ninguém contou pergunta');

  // ── A gaveta das câmeras: a loja inteira vai de uma vez, e cada linha leva só o que a porta lê ──
  const daLoja = cam.corpoDasCameras(cheia, 'l1', versao);
  assert.deepEqual(daLoja, {
    lojaId: 'l1', versao, tem: true, guardaDias: 30, som: false, avisoDocumentoId: 'd1',
    cameras: [
      { id: 'c1', lugar: 'salao', nome: null, mostra: 'Mesas e entrada', pegaPorta: false },
      { id: 'c2', lugar: 'outro', nome: 'Varanda', mostra: null, pegaPorta: false },
      { lugar: 'fundos', nome: null, mostra: 'Entrega', pegaPorta: false },
    ],
    quem: [{ id: 'q1', papel: 'equipe', colaboradorId: 'p1' }, { id: 'q2', papel: 'instalou', nome: null }, { papel: 'equipe', colaboradorId: 'p2' }],
    placas: [{ lugar: 'entrada', postaEm: '2027-03-09' }],
  });
  for (const [lista, classe] of [['cameras', 'CameraDto'], ['quem', 'QuemVeDto'], ['placas', 'PlacaDto']]) {
    const campos = camposDoDto(classe);
    for (const linha of daLoja[lista]) {
      assert.deepEqual(Object.keys(linha).filter((k) => !(k in campos)), [], `${classe}: nenhum campo a mais`);
      assert.deepEqual(Object.keys(campos).filter((k) => campos[k] && !(k in linha)), [], `${classe}: nenhum campo a menos`);
    }
  }
  assert.deepEqual(cam.corpoDasCameras({ ...cheia, tem: false }, 'l1', 3), { lojaId: 'l1', versao: 3, tem: false, cameras: [], quem: [], placas: [], guardaDias: null, som: null, avisoDocumentoId: null }, 'a loja sem câmera vai vazia');
  assert.deepEqual(cam.placasNaTela(cheia), [{ lugar: 'entrada', postaEm: '2027-03-09' }, { lugar: 'fundos', postaEm: '' }], 'a dos fundos aparece quando há câmera lá');
  const faltaNaLoja = (campos) => Object.keys(cam.faltaNasCameras({ ...cheia, ...campos }, HOJE));
  assert.deepEqual(faltaNaLoja({}), []);
  assert.deepEqual(faltaNaLoja({ tem: null }), ['tem']);
  assert.deepEqual(faltaNaLoja({ tem: false, guardaDias: '999' }), [], 'sem câmera, nada segura');
  assert.deepEqual(faltaNaLoja({ cameras: [cam.cameraEmBranco('n1')] }), ['n1-lugar']);
  assert.deepEqual(faltaNaLoja({ cameras: [{ ...cam.cameraEmBranco('n1'), lugar: 'outro', mostra: 'a' }] }), ['n1-nome', 'n1-mostra']);
  assert.deepEqual(faltaNaLoja({ quem: [{ chave: 'n2', id: null, papel: 'empresa', nome: 'V', colaboradorId: null }] }), ['n2-quem']);
  assert.deepEqual(faltaNaLoja({ placas: [{ lugar: 'entrada', postaEm: '2027-05-21' }] }), ['placa-entrada'], 'a placa não é de amanhã');
  assert.deepEqual([faltaNaLoja({ guardaDias: '' }), faltaNaLoja({ guardaDias: '0' }), faltaNaLoja({ guardaDias: '366' })], [[], ['guardaDias'], ['guardaDias']], 'em branco é "ninguém sabe ainda"');
  const nomes = [{ ...cam.cameraEmBranco('n1'), lugar: 'salao' }, { ...cam.cameraEmBranco('n2'), lugar: 'salao' }, { ...cam.cameraEmBranco('n3'), lugar: 'caixa' }];
  assert.deepEqual(nomes.map((x) => cam.pedeNome(x, nomes)), [true, true, false], 'duas no mesmo lugar pedem o nome');
  assert.equal(cam.pedeNome({ ...nomes[2], comNome: true }, nomes), true, 'o campo que apareceu não some enquanto a pessoa escreve');
  assert.deepEqual(['dizer_onde', 'dizer_quem', 'virei', 'placa'].map((tipo) => cam.soFaltaDizer({ tipo })), [true, true, false, false]);

  // ── O caso de vazamento: cada escolha leva só o que é dela, e "Corrigir" sem mexer devolve os fatos como estão ──
  const SOUBE = { chave: 'k', lojaId: 'l1', soubeDia: HOJE, soubeHora: '08:05' };
  assert.deepEqual(v.corpoDoCaso(sumiu, 'k'), { ...SOUBE, oQue: 'aparelho', foiDia: HOJE, foiHora: '07:50', aparelho: 'celular', como: 'furtado', usavaId: 'p1', equipamentoId: 'e1', whatsappNele: true });
  assert.deepEqual(v.corpoDoCaso(errada, 'k'), { ...SOUBE, oQue: 'pessoa_errada', descricao: 'A planilha foi ao grupo errado.', dados: ['clientes', 'notas'], quantas: 40 });
  assert.deepEqual(v.corpoDoCaso({ ...sumiu, oQue: 'whatsapp', foiHora: '' }, 'k'), { ...SOUBE, oQue: 'whatsapp' }, 'o dia sem a hora não vai pela metade');
  const naoSabe = v.corpoDoCaso({ ...sumiu, usavaId: v.NINGUEM, equipamentoId: '', whatsappNele: 'nao_sei' }, 'k');
  assert.deepEqual(['usavaId', 'equipamentoId', 'whatsappNele'].filter((k) => k in naoSabe), [], 'o que ninguém sabe não vai como resposta');
  const nada = { foiDia: null, foiHora: null, descricao: null, usavaId: null, equipamentoId: null, whatsappNele: null, dados: [], quantas: null };
  for (const corrige of [{ ...nada, soubeDia: HOJE, soubeHora: '08:05' }, { ...nada, soubeDia: HOJE, soubeHora: '08:05', foiDia: HOJE, foiHora: '07:50', usavaId: 'p1', whatsappNele: false }, { ...nada, soubeDia: HOJE, soubeHora: '08:05', descricao: 'Foi ao grupo errado.', dados: ['clientes'], quantas: 40 }])
    assert.deepEqual(v.corpoDaCorrecao(v.formDoCaso({ oQue: 'aparelho', aparelho: 'celular', como: 'perdido', lojaId: 'l1', ...corrige }), versao), { versao, ...corrige });
  const faltaNoCaso = (de, campos = {}) => Object.keys(v.faltaNoCaso({ ...de, ...campos }, HOJE));
  assert.deepEqual([faltaNoCaso(sumiu), faltaNoCaso(errada), faltaNoCaso({ ...emBranco, oQue: 'whatsapp' })], [[], [], []]);
  assert.deepEqual(faltaNoCaso(v.casoEmBranco([{ id: 'l1' }, { id: 'l2' }])), ['lojaId', 'oQue', 'soube'], 'com duas lojas, a pessoa escolhe');
  assert.deepEqual(faltaNoCaso(sumiu, { aparelho: null, como: null, usavaId: '' }), ['aparelho', 'como', 'usavaId'], 'quem usava nunca vem escolhido');
  assert.deepEqual(faltaNoCaso(sumiu, { usavaId: v.NINGUEM }), [], '"Ninguém, ou não sei" é resposta');
  for (const soube of [{ soubeHora: '' }, { soubeDia: '2027-05-21' }]) assert.deepEqual(faltaNoCaso(emBranco, { oQue: 'whatsapp', ...soube }), ['soube'], JSON.stringify(soube));
  for (const foi of [{ foiHora: '' }, { foiHora: '08:06' }]) assert.deepEqual(faltaNoCaso(sumiu, foi), ['foi'], JSON.stringify(foi));
  assert.deepEqual([faltaNoCaso(errada, { oQue: 'outro', descricao: ' ' }), faltaNoCaso(errada, { descricao: '' }), faltaNoCaso(errada, { descricao: 'ab' }), faltaNoCaso(errada, { quantas: '0' })], [['descricao'], [], ['descricao'], ['quantas']]);
  // "Já avisei": o que é das pessoas só vai com elas marcadas; o número, com a ANPD.
  assert.deepEqual(v.corpoDoAviso(versao, { ...AVISO, pessoas: false }), { versao: '3', pessoas: 'false', anpd: 'true', dia: HOJE, numero: '00261.000001' });
  assert.deepEqual(v.corpoDoAviso(versao, { ...AVISO, anpd: false }), { versao: '3', pessoas: 'true', anpd: 'false', dia: HOJE, receberam: '1167', porOnde: 'varios' });
  const perguntas = [{ id: 'saude', resposta: 'sim' }, { id: 'cartao', resposta: null }];
  assert.deepEqual([v.respostasQueMudaram(perguntas, { saude: 'sim', cartao: null }), v.respostasQueMudaram(perguntas, { saude: null, cartao: 'nao' })], [{}, { saude: null, cartao: 'nao' }], 'vai só o que mudou, e o nulo tira a resposta');
  // O endereço que o aviso abre: só o id de verdade.
  const ID = '0d9f3a1e-5b6c-4d7e-8f90-1a2b3c4d5e6f';
  assert.deepEqual([[`caso=${ID}`, 'caso'], [`caso=${ID}`, 'pedido'], ['caso=x1', 'caso'], ['', 'caso']].map(([q, qual]) => c.idDoEndereco(new URLSearchParams(q), qual)), [ID, null, null, null]);

  // ── O que falta em cada formulário ──
  const falta = (campos) => Object.keys(c.faltaNoPedido({ ...comTelefone, ...campos }, HOJE));
  assert.deepEqual(falta({}), []);
  assert.deepEqual(falta({ nome: ' a ', lojaId: '' }), ['nome', 'lojaId']);
  for (const dia of ['', '2027-05-21', '2026-05-19']) assert.deepEqual(falta({ dia }), ['dia'], `o dia ${dia || 'vazio'}`);
  assert.deepEqual(falta({ dia: '2026-05-20' }), [], 'um ano atrás ainda vale');
  assert.deepEqual(falta({ telefone: '9000' }), ['telefone']);
  assert.deepEqual(falta({ telefone: '9000', quem: 'outra' }), [], 'o telefone que não vai não segura');
  const faltaGravacao = (campos) => Object.keys(c.faltaNoPedido({ ...filmado, ...campos }, HOJE));
  assert.deepEqual(faltaGravacao({}), []);
  assert.deepEqual(faltaGravacao({ gravadoDia: '' }), ['gravadoDia']);
  assert.deepEqual(faltaGravacao({ dia: '2027-05-15' }), ['gravadoDia'], 'ninguém pede a gravação de um dia que ainda não chegou');
  assert.deepEqual(faltaGravacao({ gravadoDe: '' }), ['gravadoDe'], 'a hora do fim pede a do começo');
  for (const guardaDias of ['', '0', '366', '1.5']) assert.deepEqual(faltaGravacao({ guardaDias }), ['guardaDias'], `o gravador que guarda "${guardaDias}"`);
  for (const [porOnde, email, falta] of [['whatsapp', '', false], ['email', '', true], ['dois', 'loja', true], ['dois', 'a@loja.invalid', false]])
    assert.equal(!!c.faltaOEmail({ porOnde, email }), falta, `${porOnde}, "${email}"`);

  // ── A página da cópia (`/d/<endereço>`): fora das buscas, sem mandar o endereço a outro site, sem sessão nem cache, e o código como se digita ──
  chamadas.length = 0;
  await publica.verCopia('e1');
  assert.deepEqual([chamadas[0].opcoes.credentials, chamadas[0].opcoes.cache, chamadas[0].opcoes.referrerPolicy], ['omit', 'no-store', 'no-referrer']);
  const layout = ler(join(front, 'app', 'd', '[endereco]', 'layout.tsx'));
  assert.match(layout, /robots:\s*\{\s*index:\s*false,\s*follow:\s*false\s*\}/);
  assert.match(layout, /referrer:\s*'no-referrer'/);
  const mascara = new RegExp(/CODIGO_NA_PAGINA = \/(.+)\/i;/.exec(ler(join(front, 'components', 'telemetria-cliente.tsx')))[1], 'i');
  assert.equal('/d/9f3a7c21'.replace(mascara, '$1***'), '/d/***', 'o endereço da cópia não vai à telemetria');
  assert.equal('/dados-da-loja'.replace(mascara, '$1***'), '/dados-da-loja');
  assert.deepEqual(['k7px9mtr', 'K7PX-9MTR', ' k7px 9mtr 5', 'k7p', ''].map(c.codigoDaCopia), ['K7PX-9MTR', 'K7PX-9MTR', 'K7PX-9MTR', 'K7P', '']);

  // ── Por onde pedir: o que a loja escolheu chega ao cardápio e à página de vagas, e o caminho que ela não preencheu não aparece ──
  await abrir('caso', join(front, 'lib', 'endereco-do-caso.ts'));
  const { ondePedirOsDados } = await abrir('onde', join(front, 'lib', 'pedir-dados.ts'), { './endereco-do-caso': 'caso' });
  assert.deepEqual(ondePedirOsDados(null, undefined), []);
  // O WhatsApp de Configurações › Loja é campo livre: com ou sem o 55, celular ou fixo. O que não é um número não vira link.
  for (const [gravado, link] of [
    ['+55 (11) 90000-0000', 'https://wa.me/5511900000000'], ['(11) 90000-0000', 'https://wa.me/5511900000000'],
    ['55 11 3000-0000', 'https://wa.me/551130000000'], ['11 3000-0000', 'https://wa.me/551130000000'], ['90000-0000', undefined], ['a combinar', undefined],
  ])
    assert.deepEqual([gravado, ondePedirOsDados(gravado, '')[0]?.href.split('?')[0]], [gravado, link]);
  assert.deepEqual(ondePedirOsDados('', ' a@loja.invalid ').map((o) => [o.rotulo, o.href.split('?')[0]]), [['a@loja.invalid', 'mailto:a@loja.invalid']]);
  // Os botões de WhatsApp do cardápio passam pela mesma conta: com o número salvo só com o DDD, eles abriam conversa com outro país (ERR-2039).
  for (const tela of ['checkout.tsx', 'confirmacao.tsx', 'folhas.tsx']) {
    const links = [...ler(join(front, 'components', 'loja', 'cardapio', tela)).matchAll(/wa\.me\/\$\{([^}]*)\}/g)].map((m) => m[1]);
    assert.ok(links.length, `${tela} tem o botão do WhatsApp da loja`);
    for (const l of links) assert.ok(l === 'zap' || l.startsWith('numeroDoWhatsapp('), `${tela} monta o link do WhatsApp pelo número inteiro, com o 55: ${l}`);
  }
  assert.ok(ler(join(front, 'components', 'loja', 'cardapio', 'folhas.tsx')).includes('const zap = numeroDoWhatsapp('), 'folhas.tsx monta o número da loja com o 55');
  for (const onde of ['cardapio/cardapio.service.ts', 'vagas/vagas.service.ts']) {
    const texto = ler(join(back, 'modules', ...onde.split('/')));
    assert.ok(texto.includes('comoPedirOsDados(') && /\bpedirDados:/.test(texto), `${onde} manda por onde pedir`);
  }
  for (const [onde, peca] of [['loja/cardapio/folhas.tsx', '<CaminhosDosDados'], ['loja/cardapio/conta.tsx', '<CaminhosDosDados'], ['vagas/publico/capa.tsx', '<PedirDados'], ['vagas/publico/recebida.tsx', '<PedirDados']])
    assert.ok(ler(join(front, 'components', ...onde.split('/'))).includes(peca), `${onde} mostra por onde pedir`);

  // ── Os arquivos das telas ──
  const telas = [
    ...['dados-da-loja.ts', 'cameras-da-loja.ts', 'casos-da-loja.ts', 'api-dados-da-loja.ts', 'api-copia-publica.ts', 'pedir-dados.ts'].map((a) => join(front, 'lib', a)),
    ...['dados-da-loja', 'copia-publica'].flatMap((p) => trechos(join(front, 'components', p))),
    ...trechos(join(front, 'app', 'dados-da-loja')),
    ...trechos(join(front, 'app', 'd')),
  ];
  const servidor = trechos(porta).filter((a) => !a.includes('teste-spec')).map(ler).join('\n');
  // Cada recusa que a tela trata pelo código é uma que o servidor manda. As três da lista são da própria tela: a rede, a sessão e o limite por minuto.
  const codigos = new Set([...c.PEDE_RELER, ...c.CODIGO_ACABOU, ...telas.flatMap((t) => [...ler(t).matchAll(/'([A-Z]{2,}(?:_[A-Z]+)+)'/g)].map((m) => m[1]))]);
  for (const daTela of ['INTERNAL_ERROR', 'NETWORK', 'AUTH_UNAUTHENTICATED', 'MUITAS_CHAMADAS']) codigos.delete(daTela);
  assert.ok(codigos.size >= 15, 'achei os códigos que a tela trata');
  for (const code of codigos) assert.ok(servidor.includes(`'${code}'`), `o servidor manda ${code}`);
  for (const t of telas) {
    const texto = ler(t);
    const nome = t.slice(front.length + 1);
    // V54: o PIN e o código nunca vão em campo de senha (o PC da loja é de todos).
    assert.doesNotMatch(texto, /type=["{']+password|window\.prompt/, `${nome}: o PIN fora de campo de senha`);
    // V46: o "hoje" vem do servidor, pelo dia da loja.
    if (!t.endsWith(join('lib', 'dados-da-loja.ts'))) assert.doesNotMatch(texto, /toISOString\(/, `${nome}: o dia da loja`);
    // O que a pessoa pediu não fica guardado no aparelho.
    assert.doesNotMatch(texto, /localStorage|sessionStorage|indexedDB/, `${nome}: nada guardado no aparelho`);
  }

  // ── V65: cada caminho de menu escrito nos textos existe com esse nome ──
  const menu = ler(join(front, 'components', 'app-shell', 'shell.tsx'));
  assert.match(menu, /\{ href: '\/dados-da-loja', label: 'Dados e câmeras',[^}]*soGestao: true, soNuvem: true \}/, 'o item do menu, só da gestão e só na nuvem');
  /** O item de um grupo do menu, pelo nome dos dois. */
  const noMenu = (grupo, item) => () => menu.includes(`label: '${grupo}'`) && menu.includes(`label: '${item}'`);
  /** Uma parte da tela do Mister, pelo nome que ela tem lá. */
  const noMister = (parte) => () => menu.includes("label: 'Mister'") && ler(join(front, 'app', 'mister', 'page.tsx')).includes(`: '${parte}'`);
  const ONDE = {
    'Mister › Avisos e relatórios': noMister('Avisos e relatórios'),
    'Mister › Pessoas': noMister('Pessoas'),
    'Configurações › Dados e câmeras': noMenu('Configurações', 'Dados e câmeras'),
    'Configurações › Loja': noMenu('Configurações', 'Loja'),
    'Configurações › Equipamentos': noMenu('Configurações', 'Equipamentos'),
    'Configurações › Servidor local': noMenu('Configurações', 'Servidor local'),
    'Configurações › Acessos & perfis': noMenu('Configurações', 'Acessos & perfis'),
    'Financeiro › Notas fiscais': noMenu('Financeiro', 'Notas fiscais'),
    'Delivery › WhatsApp': noMenu('Delivery', 'WhatsApp'),
    'Pessoas › Saúde e segurança': noMenu('Pessoas', 'Saúde e segurança'),
    'Cadastros › Colaboradores': () => menu.includes("label: 'Cadastros'") && /titulo: 'Colaboradores'/.test(ler(join(front, 'components', 'cadastros', 'build-secoes.ts'))),
  };
  const citados = new Set();
  const doMister = ['mister-avisos-dados-da-loja.ts', 'mister-avisos-dos-casos.ts'].map((a) => ler(join(back, 'modules', 'mister', a)));
  for (const texto of [...telas.map(ler), servidor, ...doMister])
    for (const linha of texto.replaceAll('&quot;', '"').split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)))
      for (const [achado] of linha.matchAll(/(Configurações|Cadastros|Pessoas|Atendimento|Delivery|Mister|Financeiro|Estoque) › [A-ZÀ-Ú][^."'`<>,;:(){}]*/g)) citados.add(achado.trim());
  assert.ok(citados.size >= 3, 'achei os caminhos citados');
  for (const x of citados) {
    const conhecido = Object.keys(ONDE).filter((k) => x === k || x.startsWith(`${k} `)).sort((a, b) => b.length - a.length)[0];
    assert.ok(conhecido, `"${x}" não está nos caminhos que esta conferência conhece`);
    assert.ok(ONDE[conhecido](), `"${conhecido}" existe no menu com esse nome`);
  }

  console.log(`check:dados-da-loja ok (${CASOS.length} chamadas contra ${rotas.length} rotas, ${vistos} situações de pedido, ${codigos.size} recusas, ${citados.size} caminhos de menu)`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
