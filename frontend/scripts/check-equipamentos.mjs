// Confere o selo da situação das IMPRESSORAS em Configurações › Equipamentos (`src/components/equipamentos/equipamento.ts`).
// IMP-R1-25 da auditoria da Impressão (28/11/2026): quando a leitura do estado falhava, o mapa de estados virava vazio e a
// impressora sem papel passava a selo verde "ativo". Agora a falha sem leitura anterior marca o mapa (`ESTADO_NAO_LIDO`) e a
// impressora sai "estado não lido" (aviso), nunca "ativo".
// Uso: npm run check:equipamentos
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const src = join(aqui, '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-equipamentos-'));
const transpilar = (caminho, nome, trocas = []) => {
  let js = ts.transpileModule(readFileSync(caminho, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  for (const [de, para] of trocas) js = js.split(de).join(para);
  writeFileSync(join(tmp, nome), js);
};

let n = 0;
const falhas = [];
// Cada caso roda mesmo que um anterior falhe (a saída mostra todos os que falharam); o código de saída é 1 se algum falhou.
const caso = (nome, fn) => {
  try {
    fn();
    n++;
    console.log('  ✓', nome);
  } catch (e) {
    falhas.push(nome);
    console.log('  ✗', nome, '\n     ', String(e?.message ?? e).split('\n')[0]);
  }
};

try {
  transpilar(join(src, 'lib', 'ponte-do-chat.ts'), 'ponte-do-chat.mjs');
  transpilar(join(src, 'components', 'equipamentos', 'equipamento.ts'), 'equipamento.mjs', [["'@/lib/ponte-do-chat'", "'./ponte-do-chat.mjs'"]]);
  const E = await import(pathToFileURL(join(tmp, 'equipamento.mjs')).href);
  const impressora = { id: 'imp-1', tipo: 'impressora', ativo: true, pareado: true };

  caso('impressora sem papel na última leitura: selo crítico', () => {
    const s = E.seloDe(impressora, { 'imp-1': { estado: 'sem_papel' } }, [impressora]);
    assert.equal(s.tom, 'critico');
    assert.equal(s.rotulo, 'sem papel');
  });
  caso('a leitura do estado falhou sem leitura anterior: "estado não lido", nunca o verde "ativo"', () => {
    const estado = { [E.ESTADO_NAO_LIDO]: true };
    assert.equal(E.situacaoDe(impressora, estado, [impressora]), 'atencao');
    assert.deepEqual(E.seloDe(impressora, estado, [impressora]), { tom: 'aviso', rotulo: 'estado não lido' });
  });
  caso('impressora que respondeu pronta: ativo (a leitura vale)', () => {
    assert.equal(E.situacaoDe(impressora, { 'imp-1': { estado: 'pronta' } }, [impressora]), 'ativo');
  });

  // EDGE-R1-64 (auditoria do edge, rodada 1 do prompt único, 04/12/2026) — o cenário do auditor: as duas lojas, um servidor e
  // um PDV em cada, o MESMO IP privado nos dois PDVs; "Por PC" e o filtro só na loja B.
  const agora = new Date().toISOString();
  const haMin = (m) => new Date(Date.now() - m * 60_000).toISOString();
  const srvA = { id: 'sA', nome: 'Servidor A', tipo: 'servidor_local', ativo: true, unidadeId: 'A', servidor: { rede: { ip: '192.168.0.2', maquina: 'SRV-A' } } };
  const srvB = { id: 'sB', nome: 'Servidor B', tipo: 'servidor_local', ativo: true, unidadeId: 'B', servidor: { rede: { ip: '192.168.0.3', maquina: 'SRV-B' } } };
  const pdvA = { id: 'pA', nome: 'Caixa A', tipo: 'pdv', ativo: true, unidadeId: 'A', presenca: { vistoEm: agora, ip: '192.168.0.21' } };
  const pdvB = { id: 'pB', nome: 'Caixa B', tipo: 'pdv', ativo: true, unidadeId: 'B', presenca: { vistoEm: agora, ip: '192.168.0.21' } };
  const todos = [srvA, srvB, pdvA, pdvB];
  const nomeDaLoja = (u) => ({ A: 'Loja A', B: 'Loja B' })[u] ?? 'Sem unidade';
  const cartaoCom = (grupos, id) => grupos.filter((g) => g.itens.some((i) => i.id === id));

  caso('EDGE-R1-64: o mesmo IP privado em duas lojas não junta os PDVs; cada loja tem o cartão do seu servidor', () => {
    const g = E.agruparPorPc(todos, todos, null, nomeDaLoja);
    assert.equal(cartaoCom(g, 'pA').length, 1);
    assert.notEqual(cartaoCom(g, 'pA')[0], cartaoCom(g, 'pB')[0], 'os dois PDVs num cartão só');
    assert.deepEqual(cartaoCom(g, 'pA')[0].itens.map((i) => i.id), ['pA']);
    assert.notEqual(cartaoCom(g, 'sA')[0], cartaoCom(g, 'sB')[0], 'os dois servidores num cartão só');
    assert.match(cartaoCom(g, 'pB')[0].apoio, /^Loja B · 192\.168\.0\.21/);
  });
  caso('EDGE-R1-64: filtro só na loja B — o cabeçalho e a rede são os do servidor B, nunca os do A', () => {
    // A rede "desta máquina" de outro servidor (o A) não passa por cima da do servidor do grupo.
    const g = E.agruparPorPc([srvB, pdvB], todos, srvA.servidor.rede, nomeDaLoja);
    const [cartao] = cartaoCom(g, 'sB');
    assert.equal(cartao.apoio, 'Loja B · SRV-B · 192.168.0.3');
    assert.doesNotMatch(cartao.apoio, /SRV-A|192\.168\.0\.2(?!\d)/);
    assert.equal(cartaoCom(g, 'sA').length, 0);
  });
  caso('uma loja só: o cartão do servidor de sempre — com a impressora sem estação, a sem loja e a rede desta máquina como reserva', () => {
    const s = { id: 's', nome: 'Servidor', tipo: 'servidor_local', ativo: true, unidadeId: 'A' };
    const imp = { id: 'i1', nome: 'Cozinha', tipo: 'impressora', ativo: true, unidadeId: 'A' };
    const semLoja = { id: 'i2', nome: 'Bar', tipo: 'impressora', ativo: true, unidadeId: null };
    const g = E.agruparPorPc([s, imp, semLoja], [s, imp, semLoja], { ip: '192.168.1.3', maquina: 'SRV' }, nomeDaLoja);
    assert.equal(g.length, 1);
    assert.deepEqual(g[0].itens.map((i) => i.id), ['s', 'i1', 'i2']);
    assert.equal(g[0].titulo, 'Servidor da loja');
    assert.equal(g[0].apoio, 'SRV · 192.168.1.3');
  });
  caso('EDGE-R1-64: dois PCs (nomes do Windows diferentes) no mesmo IP da mesma loja ficam em cartões separados', () => {
    const cozinha = { id: 'e1', nome: 'Estação cozinha', tipo: 'estacao_impressao', ativo: true, unidadeId: 'A', presenca: { vistoEm: haMin(5), ip: '192.168.0.30', maquina: 'PC-COZINHA' } };
    const balcao = { id: 'e2', nome: 'Estação balcão', tipo: 'estacao_impressao', ativo: true, unidadeId: 'A', presenca: { vistoEm: agora, ip: '192.168.0.30', maquina: 'PC-BALCAO' } };
    const caixa = { id: 'p1', nome: 'Caixa 1', tipo: 'pdv', ativo: true, unidadeId: 'A', presenca: { vistoEm: agora, ip: '192.168.0.30' } }; // o navegador não manda o nome
    const impCozinha = { id: 'i1', nome: 'Térmica cozinha', tipo: 'impressora', ativo: true, unidadeId: 'A', estacaoId: 'e1' };
    const lista = [cozinha, balcao, caixa, impCozinha];
    const g = E.agruparPorPc(lista, lista, null, nomeDaLoja);
    assert.deepEqual(cartaoCom(g, 'e1')[0].itens.map((i) => i.id).sort(), ['e1', 'i1']);
    assert.deepEqual(cartaoCom(g, 'e2')[0].itens.map((i) => i.id).sort(), ['e2', 'p1']); // o terminal sem nome vai ao visto por último
    assert.equal(cartaoCom(g, 'e1')[0].titulo, 'PC-COZINHA');
    assert.equal(cartaoCom(g, 'e2')[0].apoio, '192.168.0.30');
  });

  // EDGE-R1-76 — a mesma regra do `edgeAtivo` com a loja do registro (common/edge-ativo.ts).
  caso('EDGE-R1-76: o servidor da loja A não trava o equipamento da loja B; sem loja, qualquer servidor da empresa trava', () => {
    const s = { ativo: true, unidades: ['A'], semUnidade: false };
    assert.equal(E.servidorAtivoNaLoja(s, 'A'), true);
    assert.equal(E.servidorAtivoNaLoja(s, 'B'), false);
    assert.equal(E.servidorAtivoNaLoja(s, null), true);
    assert.equal(E.servidorAtivoNaLoja({ ativo: true, unidades: ['A'], semUnidade: true }, 'B'), true); // batida sem loja vale para todas
    assert.equal(E.servidorAtivoNaLoja({ ativo: true }, 'B'), true); // servidor antigo (só `ativo`): como antes
    assert.equal(E.servidorAtivoNaLoja({ ativo: false, unidades: [], semUnidade: false }, 'A'), false);
    assert.equal(E.servidorAtivoNaLoja(null, 'A'), false);
    assert.deepEqual([...E.TIPOS_DO_SERVIDOR_DA_LOJA], ['impressora', 'kds', 'estacao_impressao', 'tela_senhas']);
    const pagina = readFileSync(join(src, 'app', 'equipamentos', 'page.tsx'), 'utf8');
    assert.match(pagina, /const doServidorLocal = \(e: any\) => servidorAtivoNaLoja\(servidorAtivo, e\.unidadeId\)/);
    const form = readFileSync(join(src, 'components', 'equipamentos', 'equipamento-form.tsx'), 'utf8');
    assert.match(form, /servidorAtivoNaLoja\(servidorAtivo, f\.unidadeId \|\| null\)/);
  });

  // Lateral do EDGE-R1-76 na tela da Impressão (Impressoras e cupons › Impressoras): o servidor da loja A deixava somente
  // leitura as impressoras de TODAS as lojas. A página manda a regra do servidor e a lista decide por impressora.
  caso('lateral do EDGE-R1-76: a lista de impressoras trava só as da loja com servidor; a nova (sem loja) pela empresa', () => {
    const pagina = readFileSync(join(src, 'app', 'impressao', 'page.tsx'), 'utf8');
    assert.match(pagina, /travadaPeloServidor=\{\(unidadeId\) => servidorAtivoNaLoja\(servidorAtivo, unidadeId\)\}/);
    assert.doesNotMatch(pagina, /!!r\?\.ativo/, 'a página ainda decide pelo "ativo" da empresa inteira');
    const lista = readFileSync(join(src, 'components', 'impressao', 'impressoras-lista.tsx'), 'utf8');
    assert.match(lista, /const travada = \(i: any\) => !!travadaPeloServidor\?\.\(i\?\.unidadeId \? String\(i\.unidadeId\) : null\);/);
    assert.match(lista, /const podeEditar = \(i: any\) => pode && !travada\(i\);/);
    assert.match(lista, /const podeCriar = pode && !travadaPeloServidor\?\.\(null\);/);
    assert.match(lista, /podeEditar\(i\) \? <Chave/);
    assert.match(lista, /acoes=\{\(linha\) => \[[\s\S]*?\.\.\.\(podeEditar\(linha\)/);
    assert.doesNotMatch(lista, /peloServidorLocal/);
    // O cenário: servidor ligado só na loja A — a impressora de A fica só leitura, a de B não, a nova (sem loja) também trava.
    const s = { ativo: true, unidades: ['A'], semUnidade: false };
    const travadaPeloServidor = (u) => E.servidorAtivoNaLoja(s, u);
    assert.equal(travadaPeloServidor('A'), true);
    assert.equal(travadaPeloServidor('B'), false);
    assert.equal(travadaPeloServidor(null), true);
  });

  // EDGE-R1-72 — a MESMA regra do controlador: o servidor da loja só pelo presidente.
  caso('EDGE-R1-72: o gerente (e o suporte) não recebe "Servidor local" no cadastro; o presidente sim — como o controlador', () => {
    for (const c of ['gerente', 'suporte', 'supervisao', 'execucao', null]) assert.equal(E.podeCadastrarTipo('servidor_local', c), false, c);
    assert.equal(E.podeCadastrarTipo('servidor_local', 'presidente'), true);
    for (const t of E.TIPOS.map((x) => x.value).filter((v) => v !== 'servidor_local')) assert.equal(E.podeCadastrarTipo(t, 'gerente'), true, t);
    const controlador = readFileSync(join(aqui, '..', '..', 'backend', 'src', 'modules', 'equipamento', 'equipamento.controller.ts'), 'utf8');
    assert.match(controlador, /if \(dto\.tipo === 'servidor_local' && user\.categoria !== 'presidente'\)/, 'a regra do controlador mudou: ajuste TIPOS_SO_DO_PRESIDENTE');
    assert.deepEqual([...E.TIPOS_SO_DO_PRESIDENTE], ['servidor_local']);
    const form = readFileSync(join(src, 'components', 'equipamentos', 'equipamento-form.tsx'), 'utf8');
    assert.match(form, /podeCadastrarTipo\(t\.value, categoria\)/);
  });

  // EDGE-R1-130 (auditoria do Edge, PDF 345cb252, 07/12/2026; V149) — o cenário do auditor: o formulário cadastra um terminal de
  // ponto, a 1ª resposta se perde DEPOIS da gravação, o formulário libera o botão e a pessoa reenvia os mesmos valores. O servidor
  // falso faz o que o de verdade faz com a chave (`equipamento.service.ts` › `criar`): a mesma chave e o mesmo pedido devolvem o
  // gravado; sem chave, cada envio é um cadastro (o formulário antigo).
  transpilar(join(src, 'lib', 'intencao-pendente.ts'), 'intencao-pendente.mjs');
  transpilar(join(src, 'lib', 'cadastro-com-chave.ts'), 'cadastro-com-chave.mjs', [["'./intencao-pendente'", "'./intencao-pendente.mjs'"]]);
  const CC = await import(pathToFileURL(join(tmp, 'cadastro-com-chave.mjs')).href);
  const armazemFalso = () => {
    const m = new Map();
    return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
  };
  const servidorFalso = () => {
    const linhas = [];
    let perderProxima = false;
    let recusar = null;
    const assinatura = (c) => JSON.stringify(Object.keys(c).filter((k) => k !== 'chave' && c[k] !== undefined).sort().map((k) => [k, c[k]]));
    return {
      linhas,
      perderAProxima: () => (perderProxima = true),
      recusarAProxima: (e) => (recusar = e),
      async criar(corpo) {
        if (recusar) {
          const e = recusar;
          recusar = null;
          throw e;
        }
        let r;
        const ja = corpo.chave ? linhas.find((l) => l.chave === corpo.chave) : null;
        if (ja) {
          if (ja.assinatura !== assinatura(corpo)) throw Object.assign(new Error('já cadastrado'), { status: 409, code: 'EQUIPAMENTO_JA_CADASTRADO' });
          r = { id: ja.id, token: ja.token, repetida: true };
        } else {
          const l = { id: `eq-${linhas.length + 1}`, token: `tok-${linhas.length + 1}`, chave: corpo.chave ?? null, assinatura: assinatura(corpo), nome: corpo.nome };
          linhas.push(l);
          r = { id: l.id, token: l.token };
        }
        if (perderProxima) {
          perderProxima = false;
          throw Object.assign(new Error('Sem conexão com o servidor. Verifique a internet.'), { status: 0, code: 'NETWORK' }); // gravou, a resposta se perdeu
        }
        return r;
      },
    };
  };
  let seq = 0;
  const novaChave = () => `chave-${String(++seq).padStart(4, '0')}`;
  const corpoDoPonto = { tipo: 'terminal_ponto', nome: 'Ponto da entrada', unidadeId: 'A', setorId: undefined };
  const enviar = (s, armazem, corpo = corpoDoPonto, dono = 'pessoa|A') =>
    CC.enviarComChave({ armazem, tentativa: CC.TENTATIVA_DE_CADASTRO_DE_EQUIPAMENTO, dono, corpo, novaChave, enviar: (c) => s.criar(c) });
  const casoAsync = async (nome, fn) => {
    try {
      await fn();
      n++;
      console.log('  ✓', nome);
    } catch (e) {
      falhas.push(nome);
      console.log('  ✗', nome, '\n     ', String(e?.message ?? e).split('\n')[0]);
    }
  };

  await casoAsync('EDGE-R1-130: o formulário ANTIGO (sem chave) — a resposta perdida e o reenvio criam DOIS terminais (o defeito)', async () => {
    const s = servidorFalso();
    s.perderAProxima();
    await assert.rejects(s.criar({ ...corpoDoPonto }));
    await s.criar({ ...corpoDoPonto });
    assert.equal(s.linhas.length, 2);
  });
  await casoAsync('EDGE-R1-130: com a chave — a resposta perdida e o reenvio dos mesmos valores: UMA linha, o mesmo token', async () => {
    const s = servidorFalso();
    const armazem = armazemFalso();
    s.perderAProxima();
    await assert.rejects(enviar(s, armazem), /Sem conexão/);
    const r = await enviar(s, armazem); // o botão voltou e a pessoa mandou de novo
    assert.equal(s.linhas.length, 1);
    assert.equal(r.id, 'eq-1');
    assert.equal(r.token, 'tok-1');
    assert.equal(r.repetida, true);
  });
  await casoAsync('EDGE-R1-130: a tentativa sem resposta sobrevive ao recarregar (a sessão da aba) e só a resposta a libera', async () => {
    const s = servidorFalso();
    const armazem = armazemFalso(); // a sessão da aba: a gaveta nova (depois de recarregar) lê a mesma
    s.perderAProxima();
    await assert.rejects(enviar(s, armazem));
    assert.equal(armazem.getItem('regem:intencao:' + CC.TENTATIVA_DE_CADASTRO_DE_EQUIPAMENTO) !== null, true);
    await enviar(s, armazem);
    assert.equal(armazem.getItem('regem:intencao:' + CC.TENTATIVA_DE_CADASTRO_DE_EQUIPAMENTO), null); // a resposta liberou
    // Depois da resposta, o MESMO conteúdo é outro cadastro de verdade: dois equipamentos com o mesmo nome continuam possíveis.
    const outro = await enviar(s, armazem);
    assert.equal(s.linhas.length, 2);
    assert.notEqual(outro.id, 'eq-1');
  });
  await casoAsync('EDGE-R1-130: o 429 (limite de chamadas) não decide — a chave fica; o 409 do servidor decide — a chave sai', async () => {
    const s = servidorFalso();
    const armazem = armazemFalso();
    s.perderAProxima();
    await assert.rejects(enviar(s, armazem));
    s.recusarAProxima(Object.assign(new Error('Muitas chamadas'), { status: 429, code: 'MUITAS_CHAMADAS' }));
    await assert.rejects(enviar(s, armazem), /Muitas/);
    const r = await enviar(s, armazem);
    assert.equal(r.id, 'eq-1'); // a mesma chave depois do 429
    assert.equal(s.linhas.length, 1);
    s.recusarAProxima(Object.assign(new Error('já cadastrado'), { status: 409, code: 'EQUIPAMENTO_JA_CADASTRADO' }));
    const e = await enviar(s, armazem).then(() => null, (x) => x);
    assert.equal(CC.ehCadastroJaFeito(e), true);
    assert.equal(armazem.getItem('regem:intencao:' + CC.TENTATIVA_DE_CADASTRO_DE_EQUIPAMENTO), null);
    assert.equal(CC.ehCadastroJaFeito({ code: 'NETWORK' }), false);
  });
  await casoAsync('EDGE-R1-130: outra pessoa ou outra loja na mesma aba = outra tentativa (nunca a chave de outro dono)', async () => {
    const s = servidorFalso();
    const armazem = armazemFalso();
    s.perderAProxima();
    await assert.rejects(enviar(s, armazem, corpoDoPonto, 'pessoa|A'));
    await enviar(s, armazem, corpoDoPonto, 'outra|A');
    assert.equal(s.linhas.length, 2);
  });
  caso('EDGE-R1-130: o formulário e o "Novo PC com impressora" cadastram pelo envio com chave (nada de `api.criarEquipamento` direto)', () => {
    const form = readFileSync(join(src, 'components', 'equipamentos', 'equipamento-form.tsx'), 'utf8');
    assert.match(form, /await enviarComChave\(\{[\s\S]*?tentativa: TENTATIVA_DE_CADASTRO_DE_EQUIPAMENTO,[\s\S]*?enviar: \(c\) => api\.criarEquipamento\(c\)/);
    assert.match(form, /dono: donoDaIntencao\(getColaboradorDaSessao\(\), getUnidadeAtual\(\)\)/);
    assert.match(form, /if \(novo && ehCadastroJaFeito\(err\)\) aoMudarLista\?\.\(\);/);
    assert.equal((form.match(/api\.criarEquipamento\(/g) ?? []).length, 1, 'o formulário chama o cadastro fora do envio com chave');
    const novoPc = readFileSync(join(src, 'components', 'equipamentos', 'novo-pc-impressora.tsx'), 'utf8');
    assert.match(novoPc, /await enviarComChave\(\{[\s\S]*?enviar: \(c\) => api\.criarEquipamento\(c\)/);
    assert.equal((novoPc.match(/api\.criarEquipamento\(/g) ?? []).length, 1);
    const pagina = readFileSync(join(src, 'app', 'equipamentos', 'page.tsx'), 'utf8');
    assert.match(pagina, /aoMudarLista=\{\(\) => void reload\(\)\}/);
  });

  if (falhas.length) {
    console.error(`\ncheck:equipamentos — ${falhas.length} caso(s) falharam, ${n} certo(s)`);
    process.exitCode = 1;
  } else console.log(`\ncheck:equipamentos — ${n} casos, tudo certo`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
