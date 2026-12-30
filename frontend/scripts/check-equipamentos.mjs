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

  // EDGE-R1-110 (auditoria do Edge, PDF 345cb252, 07/12/2026) — o cenário do auditor: os servidores A e B com o mesmo nome do
  // Windows (SERVIDOR) e uma ponte do chat registrada na loja A, rodando nesse PC. "Por PC": com as duas lojas, a ponte de A ia
  // para o cartão do servidor B (o mapa só pelo nome ficava com o último servidor lido); com A sozinha, para o de A.
  {
    const srvA2 = { id: 'sA', nome: 'Servidor A', tipo: 'servidor_local', ativo: true, unidadeId: 'A', servidor: { rede: { ip: '192.168.0.2', maquina: 'SERVIDOR' } } };
    const srvB2 = { id: 'sB', nome: 'Servidor B', tipo: 'servidor_local', ativo: true, unidadeId: 'B', servidor: { rede: { ip: '192.168.0.2', maquina: 'SERVIDOR' } } };
    const ponteA = { id: 'pcA', nome: 'Ponte da loja A', tipo: 'ponte_chat', ativo: true, pareado: true, unidadeId: 'A', ponte: { maquina: 'SERVIDOR', vistoEm: agora, viva: true, ligada: true } };
    const todos2 = [srvA2, srvB2, ponteA];
    caso('EDGE-R1-110: as duas lojas na tela — a ponte da loja A fica no cartão do servidor A, nunca no do B', () => {
      for (const ordem of [todos2, [srvB2, srvA2, ponteA]]) {
        const g = E.agruparPorPc(ordem, ordem, null, nomeDaLoja);
        const [cartao] = cartaoCom(g, 'pcA');
        assert.ok(cartao, 'a ponte sumiu da tela');
        assert.deepEqual(cartao.itens.map((i) => i.id).sort(), ['pcA', 'sA'], `a ponte foi para ${cartao.chave}`);
      }
    });
    caso('EDGE-R1-110: só a loja A na tela — a ponte no cartão do servidor A (como já era)', () => {
      const g = E.agruparPorPc([srvA2, ponteA], todos2, null, nomeDaLoja);
      assert.deepEqual(cartaoCom(g, 'pcA')[0].itens.map((i) => i.id).sort(), ['pcA', 'sA']);
    });
    caso('EDGE-R1-110: com MAIS DE UM candidato (a ponte sem loja e os dois "SERVIDOR"), a ponte aparece sem PC — em "Outros aparelhos"', () => {
      const semLoja = { ...ponteA, id: 'pc0', unidadeId: null };
      const lista = [srvA2, srvB2, semLoja];
      const g = E.agruparPorPc(lista, lista, null, nomeDaLoja);
      const [cartao] = cartaoCom(g, 'pc0');
      assert.equal(cartao.chave, 'outros');
      assert.equal(cartaoCom(g, 'sA')[0].itens.some((i) => i.id === 'pc0'), false);
      assert.equal(cartaoCom(g, 'sB')[0].itens.some((i) => i.id === 'pc0'), false);
    });
    caso('EDGE-R1-110: dois PCs da MESMA loja com o mesmo nome do Windows (IPs diferentes) — a ponte não escolhe um deles', () => {
      const e1 = { id: 'e1', nome: 'Estação 1', tipo: 'estacao_impressao', ativo: true, unidadeId: 'A', presenca: { vistoEm: agora, ip: '192.168.0.31', maquina: 'CAIXA' } };
      const e2 = { id: 'e2', nome: 'Estação 2', tipo: 'estacao_impressao', ativo: true, unidadeId: 'A', presenca: { vistoEm: agora, ip: '192.168.0.32', maquina: 'CAIXA' } };
      const p = { ...ponteA, id: 'pX', ponte: { ...ponteA.ponte, maquina: 'caixa' } };
      const g = E.agruparPorPc([e1, e2, p], [e1, e2, p], null, nomeDaLoja);
      assert.equal(cartaoCom(g, 'pX')[0].chave, 'outros');
    });
    caso('EDGE-R1-110: a ponte de uma loja só com o PC dela (uma loja) — vai para o PC de mesmo nome; sem PC, o cartão só dela', () => {
      const est = { id: 'e1', nome: 'Estação delivery', tipo: 'estacao_impressao', ativo: true, unidadeId: 'A', presenca: { vistoEm: agora, ip: '192.168.0.40', maquina: 'PC-DELIVERY' } };
      const p = { ...ponteA, id: 'pD', ponte: { ...ponteA.ponte, maquina: 'pc-delivery' } };
      const g = E.agruparPorPc([est, p], [est, p], null, nomeDaLoja);
      assert.deepEqual(cartaoCom(g, 'pD')[0].itens.map((i) => i.id).sort(), ['e1', 'pD']);
      // Um PC com o mesmo nome só em OUTRA loja não é o PC desta ponte: ela fica no cartão próprio, com a loja dela.
      const outraLoja = { ...est, unidadeId: 'B' };
      const g2 = E.agruparPorPc([outraLoja, p], [outraLoja, p], null, nomeDaLoja);
      const [proprio] = cartaoCom(g2, 'pD');
      assert.match(proprio.chave, /^maq:/);
      assert.equal(proprio.itens.length, 1);
      assert.match(proprio.apoio, /^Loja A · só a ponte do chat neste PC/);
    });
  }

  // ERR-2103 (29/12/2026) — a página do iFood que não abriu na ponte aparecia como "sem login", e a loja ia entrar de novo.
  caso('ERR-2103: a página que não abriu não é falta de login, no cartão, no selo e no que fazer', () => {
    const ponte = (o) => ({ id: 'pc1', nome: 'Ponte', tipo: 'ponte_chat', ativo: true, pareado: true, ponte: { vistoEm: agora, viva: true, ligada: true, logado: {}, hoje: {}, ...o } });
    const fechada = ponte({ canais: { ifood: 'fora', '99food': 'fora' }, naoAbriu: ['ifood', '99food'] });
    assert.equal(E.loginsDaPonte(fechada.ponte), 'iFood não abriu · 99 não abriu');
    assert.deepEqual(E.seloDe(fechada, {}, [fechada]), { tom: 'aviso', rotulo: 'a página não abriu' });
    assert.equal(E.detalheDaPonte(fechada.ponte), 'A página do iFood e da 99 não abriu (não é o login): a ponte tenta de novo sozinha');
    // uma fechada e a outra na tela de login: cada uma com o seu, e o selo é o que a pessoa resolve
    const mista = ponte({ canais: { ifood: 'fora', '99food': 'fora' }, naoAbriu: ['ifood'] });
    assert.equal(E.loginsDaPonte(mista.ponte), 'iFood não abriu · 99 sem login');
    assert.equal(E.seloDe(mista, {}, [mista]).rotulo, 'sem login');
    assert.equal(E.detalheDaPonte(mista.ponte), 'A página do iFood não abriu (não é o login): a ponte tenta de novo sozinha · Sem login na 99: entre dentro da janela da ponte');
    // o servidor antigo não manda `naoAbriu`: como era
    const antiga = ponte({ canais: { ifood: 'fora' } });
    assert.equal(E.loginsDaPonte(antiga.ponte), 'iFood sem login');
    assert.equal(E.seloDe(antiga, {}, [antiga]).rotulo, 'sem login');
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
    // A tela decide pela loja do equipamento (EDGE-R3-12: pela regra com os três estados da presença, `ondeSeConfigura`).
    const pagina = readFileSync(join(src, 'app', 'equipamentos', 'page.tsx'), 'utf8');
    assert.match(pagina, /acoesDoEquipamento\(e, \{ pode, desatualizada, noServidorDaLoja: NO_SERVIDOR_DA_LOJA, presenca \}\)/);
    const form = readFileSync(join(src, 'components', 'equipamentos', 'equipamento-form.tsx'), 'utf8');
    assert.match(form, /ondeSeConfigura\(\{ tipo: f\.tipo, unidadeId: f\.unidadeId \|\| null \}, presenca, NO_SERVIDOR_DA_LOJA\)/);
    const lida = E.presencaDepoisDaLeitura(E.PRESENCA_AINDA_NAO_LIDA, s);
    assert.equal(E.ondeSeConfigura({ tipo: 'kds', unidadeId: 'A' }, lida, false), 'no_servidor_da_loja');
    assert.equal(E.ondeSeConfigura({ tipo: 'kds', unidadeId: 'B' }, lida, false), 'aqui');
    assert.equal(E.ondeSeConfigura({ tipo: 'kds', unidadeId: null }, lida, false), 'no_servidor_da_loja');
  });

  // Lateral do EDGE-R1-76 na tela da Impressão (Impressoras e cupons › Impressoras): o servidor da loja A deixava somente
  // leitura as impressoras de TODAS as lojas. A página manda a regra do servidor e a lista decide por impressora.
  caso('lateral do EDGE-R1-76: a lista de impressoras trava só as da loja com servidor; a nova (sem loja) pela empresa', () => {
    const pagina = readFileSync(join(src, 'app', 'impressao', 'page.tsx'), 'utf8');
    // Lateral F-L1 do EDGE-R3-12: a página passa a presença com os três estados, e a lista decide pela regra pura.
    assert.match(pagina, /<ImpressorasLista[\s\S]*?presenca=\{presenca\}/);
    assert.doesNotMatch(pagina, /!!r\?\.ativo/, 'a página ainda decide pelo "ativo" da empresa inteira');
    const lista = readFileSync(join(src, 'components', 'impressao', 'impressoras-lista.tsx'), 'utf8');
    assert.match(lista, /const \{ travada, podeEditar, podeCriar \} = regraDasImpressoras\(\{ pode, presenca, noServidorDaLoja: NO_SERVIDOR_DA_LOJA \}\);/);
    assert.match(lista, /podeEditar\(i\) \? <Chave/);
    assert.match(lista, /acoes=\{\(linha\) => \[[\s\S]*?\.\.\.\(podeEditar\(linha\)/);
    assert.match(lista, /\{podeCriar && <Button/);
    assert.doesNotMatch(lista, /peloServidorLocal/);
    assert.doesNotMatch(lista, /travadaPeloServidor/, 'a lista voltou a receber um sim/não sem o "não li"');
    // O cenário: servidor ligado só na loja A — a impressora de A fica só leitura, a de B não, a nova (sem loja) também trava.
    const s = { ativo: true, unidades: ['A'], semUnidade: false };
    const r = E.regraDasImpressoras({ pode: true, presenca: E.presencaDepoisDaLeitura(E.PRESENCA_AINDA_NAO_LIDA, s), noServidorDaLoja: false });
    assert.equal(r.travada({ unidadeId: 'A' }), true);
    assert.equal(r.travada({ unidadeId: 'B' }), false);
    assert.equal(r.travada({ unidadeId: null }), true);
    assert.equal(r.podeEditar({ unidadeId: 'A' }), false);
    assert.equal(r.podeEditar({ unidadeId: 'B' }), true);
    assert.equal(r.podeCriar, false);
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
  // `m`: os dados da sessão da aba. Um armazém NOVO sobre os mesmos dados = a página recarregada (a memória da aba começa vazia).
  const armazemFalso = (m = new Map()) => ({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) });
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
    const dados = new Map(); // a sessão da aba
    const armazem = armazemFalso(dados);
    s.perderAProxima();
    await assert.rejects(enviar(s, armazem));
    assert.equal(armazem.getItem('regem:intencao:' + CC.TENTATIVA_DE_CADASTRO_DE_EQUIPAMENTO) !== null, true);
    const recarregada = armazemFalso(dados); // a gaveta nova, depois de recarregar: a memória da aba começa vazia, a sessão é a mesma
    const r = await enviar(s, recarregada);
    assert.equal(r.id, 'eq-1');
    assert.equal(armazem.getItem('regem:intencao:' + CC.TENTATIVA_DE_CADASTRO_DE_EQUIPAMENTO), null); // a resposta liberou
    // Depois da resposta, o MESMO conteúdo é outro cadastro de verdade: dois equipamentos com o mesmo nome continuam possíveis.
    const outro = await enviar(s, recarregada);
    assert.equal(s.linhas.length, 2);
    assert.notEqual(outro.id, 'eq-1');
  });
  // EDGE-R1-130, reincidência parcial (auditoria do Edge R2, PDF cdf7a7e3, 09/12/2026) — o cenário do auditor: a cota da sessão da
  // aba esgotada (o `setItem` lança), a 1ª resposta se perde depois da gravação e a pessoa reenvia os mesmos valores. Antes: a
  // intenção não ficava em lugar nenhum, o reenvio saía com chave NOVA — duas chaves, dois terminais ativos.
  const cotaEsgotada = () => Object.assign(new Error("Failed to execute 'setItem' on 'Storage': exceeded the quota."), { name: 'QuotaExceededError' });
  const armazemCheio = (m = new Map()) => ({ getItem: (k) => m.get(k) ?? null, setItem: () => { throw cotaEsgotada(); }, removeItem: (k) => m.delete(k) });
  await casoAsync('EDGE-R1-130 (R2): cota da sessão esgotada — a resposta perdida e o reenvio dos mesmos valores: UMA linha, a mesma chave', async () => {
    const s = servidorFalso();
    const chaves = [];
    const cheio = armazemCheio();
    const enviarVendo = () =>
      CC.enviarComChave({ armazem: cheio, tentativa: CC.TENTATIVA_DE_CADASTRO_DE_EQUIPAMENTO, dono: 'pessoa|A', corpo: corpoDoPonto, novaChave, enviar: (c) => (chaves.push(c.chave), s.criar(c)) });
    s.perderAProxima();
    await assert.rejects(enviarVendo(), /Sem conexão/);
    const r = await enviarVendo();
    assert.equal(chaves[1], chaves[0], `o reenvio saiu com outra chave (${chaves.join(' × ')})`);
    assert.equal(s.linhas.length, 1, `${s.linhas.length} terminais ativos`); // antes: 2
    assert.equal(r.id, 'eq-1');
    assert.equal(r.token, 'tok-1');
    // A resposta chegou e liberou também da memória: o mesmo conteúdo, de propósito, é outro equipamento.
    await enviarVendo();
    assert.equal(s.linhas.length, 2);
  });
  await casoAsync('EDGE-R1-130 (R2): sessão bloqueada (sem armazém) — o reenvio depois da resposta perdida leva a mesma chave', async () => {
    const s = servidorFalso();
    s.perderAProxima();
    await assert.rejects(enviar(s, null), /Sem conexão/);
    const r = await enviar(s, null);
    assert.equal(s.linhas.length, 1); // antes: 2
    assert.equal(r.repetida, true);
  });
  await casoAsync('EDGE-R1-130 (R2): a cota esgota com duas tentativas pendentes — a liberada não volta da sessão depois de recarregar', async () => {
    const s = servidorFalso();
    const dados = new Map();
    let cheia = false;
    const sobre = () => ({ getItem: (k) => dados.get(k) ?? null, setItem: (k, v) => { if (cheia) throw cotaEsgotada(); dados.set(k, String(v)); }, removeItem: (k) => dados.delete(k) });
    const a1 = sobre();
    const corpoB = { ...corpoDoPonto, nome: 'Ponto dos fundos' };
    s.perderAProxima();
    await assert.rejects(enviar(s, a1)); // A: gravou, a resposta se perdeu (pendente na sessão)
    s.perderAProxima();
    await assert.rejects(enviar(s, a1, corpoB)); // B: idem
    cheia = true; // a cota esgota
    assert.equal((await enviar(s, a1)).id, 'eq-1'); // o reenvio de A: a mesma chave, a resposta chega e libera A
    // Recarregou: a memória da aba começa vazia e lê a sessão. A liberada não pode voltar: o mesmo conteúdo agora é outro cadastro.
    const r = await enviar(s, sobre());
    assert.equal(r.id, 'eq-3', `a chave já liberada voltou da sessão (${r.id}${r.repetida ? ', repetida' : ''})`);
    assert.equal(s.linhas.length, 3);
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

  const pagina = () => readFileSync(join(src, 'app', 'equipamentos', 'page.tsx'), 'utf8').replace(/\r\n/g, '\n');

  // EDGE-R1-111 (auditoria do Edge, PDF 345cb252, 07/12/2026; V64) — o cenário do auditor: duas edições seguidas, cada uma relê a
  // lista; a releitura da 1ª atrasa, a da 2ª chega primeiro com "Renomeado" e a da 1ª chega por último com "Antigo".
  transpilar(join(src, 'lib', 'leitura-mais-nova.ts'), 'leitura-mais-nova.mjs');
  const LM = await import(pathToFileURL(join(tmp, 'leitura-mais-nova.mjs')).href);
  const adiada = () => {
    let ok;
    let falha;
    const p = new Promise((res, rej) => ((ok = res), (falha = rej)));
    return { p, ok, falha };
  };
  await casoAsync('EDGE-R1-111: a releitura antiga ("Antigo") que chega por último não desfaz o "Renomeado" já mostrado', async () => {
    // O jeito ANTIGO da página (cada releitura pinta o que chegar): termina em "Antigo" — o defeito.
    {
      let lista = null;
      const r1 = adiada();
      const r2 = adiada();
      const reloadAntigo = async (d) => {
        lista = await d.p;
      };
      const a = reloadAntigo(r1);
      const b = reloadAntigo(r2);
      r2.ok([{ id: 'k1', nome: 'Renomeado' }]);
      await b;
      r1.ok([{ id: 'k1', nome: 'Antigo' }]);
      await a;
      assert.equal(lista[0].nome, 'Antigo');
    }
    // O jeito NOVO (o `soAMaisNova` da página): fica "Renomeado".
    const ler = LM.soAMaisNova();
    let lista = null;
    let erro = '';
    const r1 = adiada();
    const r2 = adiada();
    const a = ler(() => r1.p, (v) => (lista = v), () => (erro = 'falhou'));
    const b = ler(() => r2.p, (v) => (lista = v), () => (erro = 'falhou'));
    r2.ok([{ id: 'k1', nome: 'Renomeado' }]);
    assert.equal(await b, true);
    assert.equal(lista[0].nome, 'Renomeado');
    r1.ok([{ id: 'k1', nome: 'Antigo' }]);
    assert.equal(await a, false); // a antiga foi descartada (e a página não dispara as leituras de apoio dela)
    assert.equal(lista[0].nome, 'Renomeado');
    // O ERRO da antiga também não pinta: a 1ª falha depois de a 2ª ter dado certo.
    const r3 = adiada();
    const r4 = adiada();
    const c = ler(() => r3.p, (v) => (lista = v), () => (erro = 'falhou'));
    const d = ler(() => r4.p, (v) => (lista = v), () => (erro = 'falhou'));
    r4.ok([{ id: 'k1', nome: 'Terceiro' }]);
    await d;
    r3.falha(new Error('rede'));
    await c;
    assert.equal(erro, '');
    assert.equal(lista[0].nome, 'Terceiro');
  });
  caso('EDGE-R1-111: a página relê a lista pelo `soAMaisNova` (sucesso e erro) e só a releitura aceita dispara as de apoio', () => {
    const p = pagina();
    assert.match(p, /const lerListaUma = useRef\(soAMaisNova\(\)\)\.current;/);
    // EDGE-R2-31: o sucesso também limpa o erro; a falha guarda a lista (de passagem) ou a esquece (recusa) — pela mesma fila.
    assert.match(p, /const leu = await lerListaUma\(\n\s+\(\) => api\.equipamentos\(\),\n\s+\(r: any\) => \{\n\s+setLista\(\(r as any\[\]\) \?\? \[\]\);\n\s+setErroLista\(''\);\n\s+\},\n\s+\(e\) => \{\n\s+setLista\(\(l\) => listaDepoisDaFalha\(l, e\)\);\n\s+setErroLista\(motivo\(e, 'Erro ao carregar'\)\);\n\s+\},/);
    assert.match(p, /if \(!leu\) return;/);
    assert.doesNotMatch(p, /setLista\(\(\(await api\.equipamentos\(\)\)/, 'a releitura antiga (pinta o que chegar) voltou');
  });

  // EDGE-R2-29 (auditoria do Edge R2, PDF cdf7a7e3, 09/12/2026; V64) — o cenário do auditor: duas recargas; cada uma, com a lista
  // aceita, lê a presença do servidor da loja. A da recarga NOVA chega primeiro e põe a faixa "servidor local (edge) ativo"; a da
  // VELHA chega depois com o retrato de antes (sem servidor) e apagava a faixa.
  await casoAsync('EDGE-R2-29: a presença da recarga velha que chega por último não tira a faixa "servidor ativo" que a nova pôs', async () => {
    const ativo = { ativo: true, unidades: ['A'], semUnidade: false };
    const semServidor = { ativo: false, unidades: [], semUnidade: false };
    const duasRecargas = async (lerPresenca) => {
      let servidorAtivo = null;
      const velha = adiada();
      const nova = adiada();
      const a = lerPresenca(velha, (r) => (servidorAtivo = r ?? null));
      const b = lerPresenca(nova, (r) => (servidorAtivo = r ?? null));
      nova.ok(ativo);
      await b;
      assert.equal(servidorAtivo?.ativo, true, 'a recarga nova não pôs a faixa');
      velha.ok(semServidor);
      await a;
      return servidorAtivo;
    };
    // O jeito ANTIGO da página (`api.edgeAtivo().then(set).catch(() => {})`): a faixa some — o defeito.
    const antigo = await duasRecargas((d, set) => d.p.then(set).catch(() => {}));
    assert.equal(antigo?.ativo, false);
    // O jeito NOVO (uma fila `soAMaisNova` para a presença, como na página): a faixa fica.
    const fila = LM.soAMaisNova();
    const novo = await duasRecargas((d, set) => fila(() => d.p, set));
    assert.equal(novo?.ativo, true, 'a resposta velha da presença tirou a faixa "servidor ativo"');
    assert.deepEqual(novo?.unidades, ['A']);
    // A FALHA da presença velha também não mexe (e a falha da mais nova guarda a faixa da última leitura boa).
    const r1 = adiada();
    const r2 = adiada();
    let s = null;
    const c = fila(() => r1.p, (r) => (s = r));
    const d = fila(() => r2.p, (r) => (s = r));
    r2.ok(ativo);
    await d;
    r1.falha(new Error('rede'));
    await c;
    assert.equal(s?.ativo, true);
  });
  caso('EDGE-R2-29: a página lê a presença, os avisos e o endereço do servidor pelo `soAMaisNova` (cada leitura presa à recarga)', () => {
    const p = pagina();
    assert.match(p, /const lerPresencaUma = useRef\(soAMaisNova\(\)\)\.current;/);
    assert.match(p, /const lerAvisosUma = useRef\(soAMaisNova\(\)\)\.current;/);
    assert.match(p, /const lerRedeUma = useRef\(soAMaisNova\(\)\)\.current;/);
    // EDGE-R3-12: a presença sai pelo `lerPresenca` (a mesma fila `lerPresencaUma`, também no "Tentar de novo").
    assert.match(p, /return lerPresencaUma\(\n\s+\(\) => api\.edgeAtivo\(\),/);
    assert.match(p, /void lerAvisosUma\(\(\) => api\.avisosRoteamento\(\),/);
    assert.match(p, /void lerRedeUma\(\(\) => api\.edgeRede\(\),/);
    for (const cru of ['api.edgeAtivo().then(', 'api.avisosRoteamento().then(', 'api.edgeRede().then(', 'setServidorAtivo(r ?? null)).catch'])
      assert.ok(!p.includes(cru), `a leitura de apoio voltou a pintar o que chegar: ${cru}`);
    assert.equal((p.match(/api\.edgeAtivo\(/g) ?? []).length, 1, 'a presença é lida por fora da fila `lerPresencaUma`');
    // As de apoio só saem da recarga aceita (depois do `if (!leu) return;`).
    assert.ok(p.indexOf('if (!leu) return;') < p.indexOf('void lerPresenca();'));
    assert.ok(p.indexOf('void lerPresenca();') > 0);
  });

  // EDGE-R1-113 (auditoria do Edge, PDF 345cb252, 07/12/2026; V144) — o cenário do auditor: o código sai com 15 min; o diálogo
  // na hora certa (15:00), num PC 20 min adiantado ("Este código venceu" na hora) e num 20 min atrasado (35:00).
  transpilar(join(src, 'lib', 'prazo-do-codigo.ts'), 'prazo-do-codigo.mjs');
  const P = await import(pathToFileURL(join(tmp, 'prazo-do-codigo.mjs')).href);
  const real = Date.parse('2026-12-07T15:00:00Z'); // a hora do servidor ao emitir
  const resposta = { codigo: '123456', expiraEm: new Date(real + 900_000).toISOString(), validoPorSeg: 900 };
  const chegou = 5_000; // o relógio monotônico do navegador quando a resposta chegou
  const antigo = (r, agoraDoPc) => Math.max(0, Math.round((new Date(r.expiraEm).getTime() - agoraDoPc) / 1000));
  caso('EDGE-R1-113: o jeito ANTIGO (pelo relógio do PC) — adiantado 20 min "venceu" na hora; atrasado, 35:00 (o defeito)', () => {
    assert.equal(antigo(resposta, real), 900);
    assert.equal(antigo(resposta, real + 20 * 60_000), 0);
    assert.equal(antigo(resposta, real - 20 * 60_000), 2100);
  });
  caso('EDGE-R1-113: pela duração no relógio monotônico — 15:00 nos três PCs, 14:00 um minuto depois, 0 no fim', () => {
    for (const desvio of [0, 20 * 60_000, -20 * 60_000]) {
      const prazo = P.prazoDoCodigo(resposta, chegou);
      assert.equal(P.segundosQueFaltam(prazo, chegou, real + desvio), 900, `desvio ${desvio}`);
      assert.equal(P.segundosQueFaltam(prazo, chegou + 60_000, real + desvio + 60_000), 840);
      assert.equal(P.segundosQueFaltam(prazo, chegou + 900_000, real + desvio + 900_000), 0);
      assert.equal(P.segundosQueFaltam(prazo, chegou + 999_000, real + desvio), 0); // nunca negativo
    }
  });
  caso('EDGE-R1-113: o relógio do PC acertado NO MEIO da contagem (pulo de 20 min) não mexe no que falta', () => {
    const prazo = P.prazoDoCodigo(resposta, chegou);
    assert.equal(P.segundosQueFaltam(prazo, chegou + 120_000, real + 120_000 - 20 * 60_000), 780);
  });
  caso('EDGE-R1-113: servidor antigo (sem `validoPorSeg`) — pelo vencimento e o relógio do PC, como antes; sem nada, vencido', () => {
    const prazo = P.prazoDoCodigo({ expiraEm: resposta.expiraEm }, chegou);
    assert.deepEqual(prazo, { ateRelogio: real + 900_000 });
    assert.equal(P.segundosQueFaltam(prazo, 0, real + 60_000), 840);
    assert.equal(P.prazoDoCodigo({ expiraEm: resposta.expiraEm, validoPorSeg: null }, chegou).ateRelogio, real + 900_000);
    assert.equal(P.segundosQueFaltam(P.prazoDoCodigo({}, chegou), chegou, real), 0);
  });
  const dialogosDosEquipamentos = () => readFileSync(join(src, 'components', 'equipamentos', 'equipamento-dialogos.tsx'), 'utf8').replace(/\r\n/g, '\n');
  caso('EDGE-R1-113: o diálogo conta pelo prazo (gerar e o código inicial da reativação); nada de `expiraEm − Date.now()`', () => {
    const dialogos = dialogosDosEquipamentos();
    // EDGE-R2-30: o prazo agora sai do `pedirComPrazo` (contado do pedido) — gerar e reativar; o diálogo conta por ele.
    assert.match(dialogos, /setCodigo\(\{ codigo: String\(r\.codigo\), expiraEm: r\.expiraEm, onde: r\.onde \?\? null, prazo \}\);/);
    assert.match(dialogos, /const prazo = codigo\.prazo \?\? prazoDoCodigo\(codigo, relogioMonotonico\(\)\);/);
    assert.match(dialogos, /setResta\(segundosQueFaltam\(prazo, relogioMonotonico\(\), Date\.now\(\)\)\)/);
    assert.doesNotMatch(dialogos, /new Date\(codigo\.expiraEm\)\.getTime\(\) - Date\.now\(\)/);
    assert.match(pagina(), /inicial: \{ codigo: String\(r\.codigo\), expiraEm: r\.expiraEm, onde: r\.onde \?\? null, prazo \}/);
    const servico = readFileSync(join(aqui, '..', '..', 'backend', 'src', 'modules', 'equipamento', 'equipamento.service.ts'), 'utf8');
    assert.match(servico, /validoPorSeg: CODIGO_VALE_MS \/ 1000, nome: alvo\.nome/, 'gerarCodigo deixou de mandar a duração');
    assert.match(servico, /validoPorSeg: codigo \? CODIGO_VALE_MS \/ 1000 : null/, 'reativar deixou de mandar a duração');
  });

  // EDGE-R2-30 (auditoria do Edge R2, PDF cdf7a7e3, 09/12/2026; V144) — o cenário do auditor: a resposta do código chega com 20 s
  // de atraso; contado da CHEGADA, a tela ainda mostrava 20 s quando o código já tinha vencido no servidor.
  await casoAsync('EDGE-R2-30: com 20 s de viagem da resposta, a contagem chega a 0 quando o código vence no servidor (gerar e reativar)', async () => {
    let mono = 50_000; // o relógio monotônico do navegador
    const relogio = () => mono;
    // O servidor gera o código assim que o pedido chega (o pior caso: a ida instantânea) e a resposta leva 20 s para voltar.
    const pedir = (r) => async () => {
      const emitido = mono;
      mono += 20_000;
      return { ...r, emitidoMono: emitido };
    };
    const reativado = { id: 'pdv-1', ativo: true, codigo: '654321', expiraEm: resposta.expiraEm, validoPorSeg: 900, onde: null };
    for (const r of [resposta, reativado]) {
      mono = 50_000;
      const { resposta: veio, prazo } = await P.pedirComPrazo(pedir(r), relogio);
      const vence = veio.emitidoMono + 900_000; // o instante (no relógio do navegador) em que o servidor deixa de aceitar
      const chegou = mono;
      // O jeito ANTIGO (contado da chegada): 20 s na tela com o código já vencido — o defeito.
      assert.equal(P.segundosQueFaltam(P.prazoDoCodigo(veio, chegou), vence, 0), 20);
      // Contado do pedido: 0 quando vence; na chegada, 880 (os 20 s da viagem já passaram).
      assert.equal(P.segundosQueFaltam(prazo, vence, 0), 0, `${r.codigo}: a tela ainda mostrava tempo com o código vencido no servidor`);
      assert.equal(P.segundosQueFaltam(prazo, chegou, 0), 880);
    }
    // Servidor antigo (sem a duração): pelo vencimento, como antes. O erro sobe como veio (nenhum prazo para o código que não saiu).
    assert.deepEqual((await P.pedirComPrazo(async () => ({ expiraEm: resposta.expiraEm }), relogio)).prazo, { ateRelogio: real + 900_000 });
    await assert.rejects(P.pedirComPrazo(async () => { throw new Error('falhou'); }, relogio), /falhou/);
  });
  caso('EDGE-R2-30: gerar e reativar pedem pelo `pedirComPrazo` (o instante do pedido); a página usa o prazo que o diálogo mediu', () => {
    const dialogos = dialogosDosEquipamentos();
    assert.match(dialogos, /const \{ resposta: r, prazo \} = await pedirComPrazo<any>\(\(\) => api\.gerarCodigoTerminal\(equipamento\.id\)\);/);
    assert.match(dialogos, /const \{ resposta: r, prazo \} = await pedirComPrazo<any>\(\(\) => api\.reativarEquipamento\(equipamento\.id\)\);/);
    assert.match(dialogos, /aoReativar\(r, prazo\);/);
    assert.equal((dialogos.match(/api\.gerarCodigoTerminal\(/g) ?? []).length, 1, 'outro pedido de código fora do `pedirComPrazo`');
    assert.equal((dialogos.match(/api\.reativarEquipamento\(/g) ?? []).length, 1, 'outra reativação fora do `pedirComPrazo`');
    assert.doesNotMatch(dialogos, /prazoDoCodigo\(r, relogioMonotonico\(\)\)/, 'o prazo voltou a contar da chegada da resposta');
    const p = pagina();
    assert.match(p, /aoReativar=\{\(r, prazo\) => \{/);
    assert.doesNotMatch(p, /prazoDoCodigo\(r, relogioMonotonico\(\)\)/, 'a reativação voltou a contar da chegada da resposta');
  });

  // EDGE-R1-116 (auditoria do Edge, PDF 345cb252, 07/12/2026; V37) — o cenário do auditor: dois terminais das unidades A e B;
  // SÓ a leitura dos nomes das unidades falha: o seletor oferecia só "Unidade fora da lista" e, escolhida, mostrava os dois.
  {
    const UA = 'aaaaaaaa-1111-4111-8111-111111111111';
    const UB = 'bbbbbbbb-2222-4222-8222-222222222222';
    const tA = { id: 't1', nome: 'Ponto A', tipo: 'terminal_ponto', ativo: true, unidadeId: UA };
    const tB = { id: 't2', nome: 'Ponto B', tipo: 'terminal_ponto', ativo: true, unidadeId: UB };
    const semLoja = { id: 't3', nome: 'Ponto sem loja', tipo: 'terminal_ponto', ativo: true, unidadeId: null };
    const lista = [tA, tB, semLoja];
    caso('EDGE-R1-116: o jeito ANTIGO (o nome como valor, o catálogo vazio na falha) — uma opção só, com os dois terminais (o defeito)', () => {
      const unidadeDeAntigo = (e) => (e.unidadeId ? [].find((u) => u.id === e.unidadeId)?.nome ?? 'Unidade fora da lista' : 'Sem unidade');
      const opcoes = [...new Set(lista.map(unidadeDeAntigo).filter(Boolean))];
      assert.deepEqual(opcoes.sort(), ['Sem unidade', 'Unidade fora da lista']);
      assert.equal(lista.filter((e) => unidadeDeAntigo(e) === 'Unidade fora da lista').length, 2);
    });
    caso('EDGE-R1-116: nunca lido — uma opção POR LOJA (pelo ID, com o começo dele) e a escolhida mostra só os dela', () => {
      const opcoes = E.opcoesPorId(lista, (e) => e.unidadeId, (id) => E.nomeDaUnidade(id, [], false));
      assert.equal(opcoes.length, 3);
      assert.deepEqual(opcoes.map((o) => o.v).sort(), [E.SEM_NO_FILTRO, UA, UB].sort());
      const rotulos = opcoes.map((o) => o.rotulo);
      assert.ok(rotulos.includes('Unidade aaaaaaaa (nome não carregado)'));
      assert.ok(rotulos.includes('Unidade bbbbbbbb (nome não carregado)'));
      assert.ok(rotulos.includes('Sem unidade'));
      assert.deepEqual(lista.filter((e) => E.valorNoFiltro(e.unidadeId) === UA).map((e) => e.id), ['t1']);
      assert.deepEqual(lista.filter((e) => E.valorNoFiltro(e.unidadeId) === E.SEM_NO_FILTRO).map((e) => e.id), ['t3']);
    });
    caso('EDGE-R1-116: com os nomes (da leitura de agora ou da última boa) — o nome; lida e sem a loja — "fora da lista" com o começo do ID', () => {
      const unidades = [{ id: UA, nome: 'Loja Centro' }];
      assert.equal(E.nomeDaUnidade(UA, unidades, true), 'Loja Centro');
      assert.equal(E.nomeDaUnidade(UA, unidades, false), 'Loja Centro'); // a última leitura boa vale mesmo com a de agora falhando
      assert.equal(E.nomeDaUnidade(UB, unidades, true), 'Unidade fora da lista (bbbbbbbb)');
      assert.equal(E.nomeDaUnidade(null, unidades, true), 'Sem unidade');
      assert.equal(E.nomeDoSetorDaLista(null, [], false), '');
      assert.equal(E.nomeDoSetorDaLista('cccccccc-3333', [], false), 'Setor cccccccc (nome não carregado)');
      // O setor: o equipamento sem setor não vira opção (como antes).
      const comSetor = [{ id: 'k', setorId: 's1' }, { id: 'k2', setorId: null }];
      assert.deepEqual(E.opcoesPorId(comSetor, (e) => e.setorId, (id) => E.nomeDoSetorDaLista(id, [{ id: 's1', nome: 'Cozinha' }], true), true), [{ v: 's1', rotulo: 'Cozinha' }]);
    });
    caso('EDGE-R1-116: o aviso de "não li" (V37) — qual catálogo, e se a tela segue com a última leitura ou com o começo do código', () => {
      assert.equal(E.avisoDosNomes({ erroUnidades: false, unidadesLidas: true, erroSetores: false, setoresLidos: true }), null);
      assert.equal(
        E.avisoDosNomes({ erroUnidades: true, unidadesLidas: false, erroSetores: false, setoresLidos: true }),
        'Não foi possível carregar os nomes das unidades — onde falta o nome, aparece o começo do código da loja ou do setor.',
      );
      assert.equal(
        E.avisoDosNomes({ erroUnidades: true, unidadesLidas: true, erroSetores: true, setoresLidos: true }),
        'Não foi possível carregar os nomes das unidades e dos setores — mostrando os da última leitura.',
      );
    });
    caso('EDGE-R1-116: a página filtra pelo ID, guarda os nomes na falha e mostra o aviso com "Tentar de novo"', () => {
      const p = pagina();
      assert.match(p, /opcoes=\{opcoesPorId\(lista, \(e\) => e\.unidadeId, nomeDaLoja\)\}/);
      assert.match(p, /\(!filtroUnidade \|\| valorNoFiltro\(e\.unidadeId\) === filtroUnidade\)/);
      assert.match(p, /\(!filtroSetor \|\| valorNoFiltro\(e\.setorId\) === filtroSetor\)/);
      assert.doesNotMatch(p, /catch\(\(\) => setUnidades\(\[\]\)\)/, 'a falha voltou a apagar os nomes');
      assert.doesNotMatch(p, /catch\(\(\) => setSetores\(\[\]\)\)/, 'a falha voltou a apagar os nomes');
      assert.match(p, /\(\) => setErroUnidades\(true\),/);
      assert.match(p, /\{avisoNomes && \([\s\S]*?role="alert"[\s\S]*?onClick=\{lerCatalogos\}>Tentar de novo<\/Button>/);
      assert.doesNotMatch(p, /'Unidade fora da lista'/);
    });
  }

  // EDGE-R2-31 (auditoria do Edge R2, PDF cdf7a7e3, 09/12/2026; V37) — o cenário do auditor: editar um equipamento, a releitura da
  // lista falha → a tela trocava a lista inteira pela tela de erro.
  {
    const lida = [{ id: 'k1', nome: 'Caixa 1' }, { id: 'k2', nome: 'KDS cozinha' }];
    const semConexao = () => Object.assign(new Error('Sem conexão com o servidor. Verifique a internet.'), { status: 0, code: 'NETWORK' });
    caso('EDGE-R2-31: a releitura que falha de passagem guarda a última lista (desatualizada); a tela de erro só sem lista ou na recusa', () => {
      // O jeito ANTIGO da página (`if (erroLista) return <tela de erro>`): qualquer falha escondia a lista — o defeito.
      const telaAntiga = (lista, erro) => (erro ? 'erro' : lista ? 'ok' : 'carregando');
      assert.equal(telaAntiga(lida, 'Sem conexão'), 'erro');
      // Rede, 408, 429, 5xx e o erro do navegador sem status: a lista fica, desatualizada.
      for (const falha of [semConexao(), { status: 503 }, { status: 502 }, { status: 500 }, { status: 408 }, { status: 429, code: 'MUITAS_CHAMADAS' }, new TypeError('Failed to fetch')]) {
        const depois = E.listaDepoisDaFalha(lida, falha);
        assert.equal(depois, lida, `${falha.status ?? falha.name}: a lista sumiu`);
        assert.equal(E.estadoDaListaDeEquipamentos(depois, 'Sem conexão com o servidor.'), 'desatualizada');
      }
      // A recusa do servidor (perdeu o acesso, a sessão venceu, a rota não existe mais): a lista deixa de valer — a tela de erro.
      for (const recusa of [{ status: 403 }, { status: 401 }, { status: 404 }, { status: 400 }]) {
        const depois = E.listaDepoisDaFalha(lida, recusa);
        assert.equal(depois, null, `${recusa.status}: a lista ficou depois da recusa`);
        assert.equal(E.estadoDaListaDeEquipamentos(depois, 'Sem acesso.'), 'erro');
      }
      // Sem lista ainda: a falha é a tela de erro; sem erro, carregando; a leitura boa: ok. A lista vazia lida antes também fica.
      assert.equal(E.estadoDaListaDeEquipamentos(E.listaDepoisDaFalha(null, semConexao()), 'Sem conexão'), 'erro');
      assert.equal(E.estadoDaListaDeEquipamentos(null, ''), 'carregando');
      assert.equal(E.estadoDaListaDeEquipamentos(lida, ''), 'ok');
      assert.equal(E.estadoDaListaDeEquipamentos([], 'Sem conexão'), 'desatualizada');
      assert.equal(
        E.avisoDaListaDesatualizada('Sem conexão com o servidor. Verifique a internet.'),
        'Não foi possível atualizar a lista de equipamentos: Sem conexão com o servidor. Verifique a internet. Mostrando a última leitura, só para consulta — para cadastrar, configurar ou revogar, tente de novo.',
      );
      assert.equal(
        E.avisoDaListaDesatualizada('Erro ao carregar'),
        'Não foi possível atualizar a lista de equipamentos: Erro ao carregar. Mostrando a última leitura, só para consulta — para cadastrar, configurar ou revogar, tente de novo.',
      );
      assert.match(E.avisoDaListaDesatualizada(''), /^Não foi possível atualizar a lista de equipamentos\. Mostrando/);
    });
    await casoAsync('EDGE-R2-31: o fluxo da página — lida, editar, a releitura falha (a lista fica com o aviso), "Tentar de novo" lê e o aviso sai', async () => {
      // Os mesmos passos do `reload` da página (a fila `soAMaisNova` com o sucesso e a falha dela).
      const ler = LM.soAMaisNova();
      let lista = null;
      let erro = '';
      const reload = (buscar) =>
        ler(buscar, (r) => ((lista = r ?? []), (erro = '')), (e) => ((lista = E.listaDepoisDaFalha(lista, e)), (erro = e.message)));
      await reload(async () => lida);
      assert.equal(E.estadoDaListaDeEquipamentos(lista, erro), 'ok');
      await reload(async () => { throw semConexao(); }); // editou; a releitura falhou
      assert.equal(E.estadoDaListaDeEquipamentos(lista, erro), 'desatualizada', 'a falha ao recarregar escondeu a lista');
      assert.deepEqual(lista.map((e) => e.nome), ['Caixa 1', 'KDS cozinha']);
      await reload(async () => [{ id: 'k1', nome: 'Caixa 1 renomeado' }, lida[1]]); // "Tentar de novo"
      assert.equal(E.estadoDaListaDeEquipamentos(lista, erro), 'ok');
      assert.equal(lista[0].nome, 'Caixa 1 renomeado');
    });
    caso('EDGE-R2-31: a página — a tela de erro só sem lista; a lista desatualizada com o aviso, "Tentar de novo" e sem ações', () => {
      const p = pagina();
      assert.match(p, /const estadoDaLista = estadoDaListaDeEquipamentos\(lista, erroLista\);\n\s+if \(estadoDaLista === 'erro'\)\n\s+return \(/);
      assert.doesNotMatch(p, /if \(erroLista\)\n\s+return \(/, 'a falha ao recarregar voltou a esconder a lista inteira');
      assert.match(p, /const desatualizada = estadoDaLista === 'desatualizada';/);
      // A lista desatualizada não oferece ação nenhuma (a regra passou para `acoesDoEquipamento` — EDGE-R3-12).
      const lidaSem = E.presencaDepoisDaLeitura(E.PRESENCA_AINDA_NAO_LIDA, { ativo: false, unidades: [], semUnidade: false });
      for (const tipo of E.TIPOS.map((t) => t.value))
        assert.deepEqual(E.acoesDoEquipamento({ id: 'x', tipo, ativo: true }, { pode: true, desatualizada: true, noServidorDaLoja: false, presenca: lidaSem }), [], tipo);
      assert.match(p, /\{pode && !desatualizada && <Button type="button" variant="outline" onClick=\{\(\) => setNovoPc\(true\)\}>/);
      assert.match(p, /\{pode && !desatualizada && <Button type="button" onClick=\{\(\) => setForm\(\{ item: null \}\)\}>/);
      assert.match(p, /\{desatualizada && \(\n\s+<div role="alert"[^>]*>\n\s+<span className="min-w-0">\{avisoDaListaDesatualizada\(erroLista\)\}<\/span>\n\s+<Button type="button" variant="outline" size="sm" disabled=\{relendo\} onClick=\{\(\) => void reload\(\)\}>\{relendo \? 'Tentando…' : 'Tentar de novo'\}<\/Button>/);
      // O erro só sai com uma leitura boa (não no começo da releitura): a lista não volta a aceitar ações enquanto relê.
      assert.match(p, /const reload = useCallback\(async \(\) => \{\n\s+setRelendo\(true\);\n\s+const leu = await lerListaUma\(/);
      assert.match(p, /\(\) => setRelendo\(false\),\n\s+\);/);
    });
  }

  // EDGE-R3-12 (auditoria do Edge R3, PDF 6062b7b7, 09/12/2026; V37) — o cenário do auditor: Equipamentos na NUVEM com duas lojas,
  // servidor ativo em A e nenhum em B, uma TV (tela de senhas) em cada. Só a 1ª leitura da presença falha; a lista carrega normal.
  // A página oferecia "Gerar código" e "Configurar" nas duas TVs, sem aviso nem "Tentar de novo"; a rede voltava, filtrar A não
  // mudava nada; só uma recarga boa punha a faixa "servidor ativo" e tirava as ações da TV de A.
  {
    const srvSoEmA = { ativo: true, unidades: ['A'], semUnidade: false };
    const tvA = { id: 'tvA', nome: 'TV da loja A', tipo: 'tela_senhas', ativo: true, pareado: true, unidadeId: 'A' };
    const tvB = { id: 'tvB', nome: 'TV da loja B', tipo: 'tela_senhas', ativo: true, pareado: true, unidadeId: 'B' };
    const semConexao = () => Object.assign(new Error('Sem conexão com o servidor. Verifique a internet.'), { status: 0, code: 'NETWORK' });
    const QUE_DEPENDEM_DO_LUGAR = ['ajustes_da_tela', 'gerar_codigo', 'configurar', 'reativar'];
    // O jeito de 6062b7b7 (a página): a presença num `servidorAtivo` que a falha deixava como estava — `null` na 1ª leitura.
    const acoesAntigas = (e, { pode = true, desatualizada = false, noServidorDaLoja = false, servidorAtivo }) => {
      const doServidorLocal = E.servidorAtivoNaLoja(servidorAtivo, e.unidadeId) && E.TIPOS_DO_SERVIDOR_DA_LOJA.includes(e.tipo);
      const soPelaNuvem = noServidorDaLoja && (e.tipo === 'atendimento' || e.tipo === 'ponte_chat');
      const configuravel = !doServidorLocal && !soPelaNuvem;
      if (!pode || desatualizada || soPelaNuvem) return [];
      if (!e.ativo) return E.podeReativar(e) && !doServidorLocal ? ['reativar'] : [];
      return [
        ...(e.tipo === 'impressora' ? ['imprimir_teste'] : []),
        ...(e.tipo === 'tela_senhas' && configuravel ? ['ajustes_da_tela'] : []),
        ...((['pdv', 'salao'].includes(e.tipo) && !E.ehGogem(e)) || (['estacao_impressao', 'tela_senhas', 'atendimento', 'ponte_chat'].includes(e.tipo) && !doServidorLocal)
          ? ['gerar_codigo']
          : []),
        ...(configuravel ? ['configurar'] : []),
        ...(e.padrao ? [] : ['revogar']),
      ];
    };
    const naNuvem = (presenca) => ({ pode: true, desatualizada: false, noServidorDaLoja: false, presenca });
    // Os passos da página: a fila da presença (`lerPresencaUma`), com o sucesso e a falha dela, pelo `lerPresenca`.
    const telaDaPresenca = () => {
      const fila = LM.soAMaisNova();
      const t = { presenca: E.PRESENCA_AINDA_NAO_LIDA };
      t.ler = (buscar) => fila(buscar, (r) => (t.presenca = E.presencaDepoisDaLeitura(t.presenca, r)), (e) => (t.presenca = E.presencaDepoisDaFalha(t.presenca, e)));
      return t;
    };

    await casoAsync('EDGE-R3-12: o jeito ANTIGO — a 1ª leitura da presença falha e as duas TVs oferecem "Gerar código" e "Configurar", sem aviso (o defeito)', async () => {
      // A página antiga: `lerPresencaUma(() => api.edgeAtivo(), (r) => setServidorAtivo(r ?? null))` — sem o tratamento da falha.
      const fila = LM.soAMaisNova();
      let servidorAtivo = null;
      await fila(async () => { throw semConexao(); }, (r) => (servidorAtivo = r ?? null));
      assert.equal(servidorAtivo, null); // "não li" virou "nenhum servidor"
      for (const tv of [tvA, tvB]) assert.deepEqual(acoesAntigas(tv, { servidorAtivo }), ['ajustes_da_tela', 'gerar_codigo', 'configurar', 'revogar'], tv.id);
      // Só uma recarga boa tirava as ações da TV de A.
      await fila(async () => srvSoEmA, (r) => (servidorAtivo = r ?? null));
      assert.deepEqual(acoesAntigas(tvA, { servidorAtivo }), ['revogar']);
    });

    await casoAsync('EDGE-R3-12: a 1ª leitura falha — presença DESCONHECIDA: nas duas TVs, gerar código, configurar e ajustes esperam; o aviso com "Tentar de novo"', async () => {
      const t = telaDaPresenca();
      await t.ler(async () => { throw semConexao(); });
      assert.deepEqual(t.presenca, { servidor: null, lida: false, falhou: true });
      assert.equal(E.presencaNaLoja(t.presenca, 'A'), 'desconhecida');
      assert.equal(E.presencaNaLoja(t.presenca, 'B'), 'desconhecida');
      for (const tv of [tvA, tvB]) {
        const a = E.acoesDoEquipamento(tv, naNuvem(t.presenca));
        assert.deepEqual(a, ['revogar'], `${tv.id}: ofereceu ${a.join(', ')} sem saber onde a TV se configura`);
      }
      assert.equal(
        E.avisoDaPresenca(t.presenca),
        'Não foi possível saber quais lojas têm servidor local (edge) ligado. Até conseguir, gerar código, configurar e reativar impressoras, KDS, estações de impressão e telas de senhas ficam suspensos — na loja com servidor, isso se faz nele, não aqui.',
      );
      // A rede volta e a pessoa filtra a loja A (o filtro não relê): as ações da TV de A seguem suspensas — nunca liberadas.
      assert.deepEqual([tvA, tvB].filter((e) => E.valorNoFiltro(e.unidadeId) === 'A').map((e) => E.acoesDoEquipamento(e, naNuvem(t.presenca))), [['revogar']]);
      // "Tentar de novo" (relê só a presença): a faixa vale, a TV de A fica sem as ações da nuvem, a de B ganha todas.
      await t.ler(async () => srvSoEmA);
      assert.deepEqual(t.presenca, { servidor: srvSoEmA, lida: true, falhou: false });
      assert.equal(E.avisoDaPresenca(t.presenca), null);
      assert.deepEqual(E.acoesDoEquipamento(tvA, naNuvem(t.presenca)), ['revogar']);
      assert.deepEqual(E.acoesDoEquipamento(tvB, naNuvem(t.presenca)), ['ajustes_da_tela', 'gerar_codigo', 'configurar', 'revogar']);
    });

    caso('EDGE-R3-12: desconhecida suspende SÓ o que depende de onde se configura — igual a "servidor ligado"; os outros tipos, como sempre', () => {
      const desconhecida = E.presencaDepoisDaFalha(E.PRESENCA_AINDA_NAO_LIDA, semConexao());
      const ligadaEmTodas = { ativo: true, unidades: ['A', 'B'], semUnidade: false };
      const tipos = E.TIPOS.map((t) => t.value).concat(['totem', 'ponto_baixa']);
      for (const tipo of tipos)
        for (const unidadeId of ['A', 'B', null]) {
          const e = { id: `${tipo}-${unidadeId}`, tipo, ativo: true, unidadeId };
          const agora = E.acoesDoEquipamento(e, naNuvem(desconhecida));
          // Para os quatro tipos do servidor da loja, o mesmo que a loja COM servidor; para os outros, o de sempre (sem servidor).
          const esperado = E.TIPOS_DO_SERVIDOR_DA_LOJA.includes(tipo) ? acoesAntigas(e, { servidorAtivo: ligadaEmTodas }) : acoesAntigas(e, { servidorAtivo: null });
          assert.deepEqual(agora, esperado, `${tipo} na loja ${unidadeId}`);
          // E nunca some o que não depende do lugar (imprimir teste, revogar).
          const fora = (xs) => xs.filter((a) => !QUE_DEPENDEM_DO_LUGAR.includes(a));
          assert.deepEqual(fora(agora), fora(acoesAntigas(e, { servidorAtivo: null })), `${tipo}: sumiu ação que não depende do lugar`);
        }
      // O caixa e o terminal de ponto da loja A seguem com o código e o configurar; a impressora, com o teste.
      assert.deepEqual(E.acoesDoEquipamento({ id: 'p', tipo: 'pdv', ativo: true, unidadeId: 'A' }, naNuvem(desconhecida)), ['gerar_codigo', 'configurar', 'revogar']);
      assert.deepEqual(E.acoesDoEquipamento({ id: 'i', tipo: 'impressora', ativo: true, unidadeId: 'A' }, naNuvem(desconhecida)), ['imprimir_teste', 'revogar']);
      // Revogada há 2 dias: reativar só sabendo onde (a TV da loja B, sem servidor, depois da leitura).
      const revogada = { ...tvB, ativo: false, revogadoEm: haMin(2 * 1440) };
      assert.deepEqual(E.acoesDoEquipamento(revogada, naNuvem(desconhecida)), []);
      assert.deepEqual(E.acoesDoEquipamento(revogada, naNuvem(E.presencaDepoisDaLeitura(desconhecida, srvSoEmA))), ['reativar']);
      assert.deepEqual(E.acoesDoEquipamento({ ...revogada, unidadeId: 'A' }, naNuvem(E.presencaDepoisDaLeitura(desconhecida, srvSoEmA))), []);
    });

    caso('EDGE-R3-12: com a presença LIDA (ligada ou desligada), as ações são as de antes — em todos os tipos e situações', () => {
      const presencas = [
        { ativo: true, unidades: ['A'], semUnidade: false },
        { ativo: false, unidades: [], semUnidade: false },
        { ativo: true, unidades: ['A'], semUnidade: true }, // batida sem loja: vale para todas
        { ativo: true }, // servidor antigo: só `ativo`
      ];
      const equipamentos = [];
      for (const tipo of E.TIPOS.map((t) => t.value).concat(['totem']))
        for (const unidadeId of ['A', 'B', null]) {
          equipamentos.push({ id: `${tipo}-${unidadeId}`, tipo, ativo: true, unidadeId });
          equipamentos.push({ id: `${tipo}-${unidadeId}-p`, tipo, ativo: true, unidadeId, padrao: true });
          equipamentos.push({ id: `${tipo}-${unidadeId}-r`, tipo, ativo: false, unidadeId, revogadoEm: haMin(60) });
          equipamentos.push({ id: `${tipo}-${unidadeId}-v`, tipo, ativo: false, unidadeId, revogadoEm: haMin(40 * 1440) });
        }
      equipamentos.push({ id: 'gogem', tipo: 'pdv', ativo: true, unidadeId: 'A', integrador: 'gogem' });
      for (const s of presencas) {
        const lida = E.presencaDepoisDaLeitura(E.PRESENCA_AINDA_NAO_LIDA, s);
        for (const e of equipamentos)
          for (const pode of [true, false])
            for (const desatualizada of [false, true])
              assert.deepEqual(
                E.acoesDoEquipamento(e, { pode, desatualizada, noServidorDaLoja: false, presenca: lida }),
                acoesAntigas(e, { pode, desatualizada, servidorAtivo: s }),
                `${e.id} com ${JSON.stringify(s)}`,
              );
      }
      // No servidor da loja (a rota responde sempre "sem servidor" lá): o de antes — e a presença nem conta (desconhecida também).
      for (const presenca of [E.presencaDepoisDaLeitura(E.PRESENCA_AINDA_NAO_LIDA, { ativo: false, unidades: [], semUnidade: false }), E.presencaDepoisDaFalha(E.PRESENCA_AINDA_NAO_LIDA, semConexao())])
        for (const e of equipamentos)
          assert.deepEqual(
            E.acoesDoEquipamento(e, { pode: true, desatualizada: false, noServidorDaLoja: true, presenca }),
            acoesAntigas(e, { noServidorDaLoja: true, servidorAtivo: { ativo: false, unidades: [], semUnidade: false } }),
            `${e.id} no servidor da loja`,
          );
    });

    caso('EDGE-R3-12: a falha depois de uma leitura boa guarda a dela (com o aviso); a recusa (4xx) e a resposta fora do formato não valem como leitura', () => {
      const boa = E.presencaDepoisDaLeitura(E.PRESENCA_AINDA_NAO_LIDA, srvSoEmA);
      for (const falha of [semConexao(), { status: 503 }, { status: 502 }, { status: 429 }, { status: 408 }, new TypeError('Failed to fetch')]) {
        const depois = E.presencaDepoisDaFalha(boa, falha);
        assert.deepEqual(depois, { servidor: srvSoEmA, lida: true, falhou: true }, String(falha.status ?? falha.name));
        assert.deepEqual(E.acoesDoEquipamento(tvA, naNuvem(depois)), ['revogar']);
        assert.deepEqual(E.acoesDoEquipamento(tvB, naNuvem(depois)), ['ajustes_da_tela', 'gerar_codigo', 'configurar', 'revogar']);
        assert.equal(E.avisoDaPresenca(depois), 'Não foi possível atualizar quais lojas têm servidor local (edge) ligado — mostrando a última leitura.');
      }
      for (const recusa of [{ status: 403 }, { status: 404 }, { status: 400 }]) {
        const depois = E.presencaDepoisDaFalha(boa, recusa);
        assert.deepEqual(depois, { servidor: null, lida: false, falhou: true }, String(recusa.status));
        assert.equal(E.presencaNaLoja(depois, 'B'), 'desconhecida');
        assert.deepEqual(E.acoesDoEquipamento(tvB, naNuvem(depois)), ['revogar']);
      }
      // Um 200 fora do formato não é "nenhum servidor": sem leitura antes, desconhecida com o aviso; com uma, fica a dela.
      for (const torta of [null, undefined, {}, [], 'ok', { ativo: 'sim' }, { unidades: ['A'] }]) {
        assert.deepEqual(E.presencaDepoisDaLeitura(E.PRESENCA_AINDA_NAO_LIDA, torta), { servidor: null, lida: false, falhou: true }, JSON.stringify(torta));
        assert.deepEqual(E.presencaDepoisDaLeitura(boa, torta), { servidor: srvSoEmA, lida: true, falhou: true }, JSON.stringify(torta));
      }
      // Antes da 1ª resposta: desconhecida, sem aviso (a leitura está a caminho) — as ações esperam.
      assert.equal(E.avisoDaPresenca(E.PRESENCA_AINDA_NAO_LIDA), null);
      assert.deepEqual(E.acoesDoEquipamento(tvB, naNuvem(E.PRESENCA_AINDA_NAO_LIDA)), ['revogar']);
    });

    caso('EDGE-R3-12: o cadastro novo — impressora, KDS, estação e tela de senhas esperam a presença; os outros tipos, não', () => {
      const desconhecida = E.presencaDepoisDaFalha(E.PRESENCA_AINDA_NAO_LIDA, semConexao());
      const lida = E.presencaDepoisDaLeitura(E.PRESENCA_AINDA_NAO_LIDA, srvSoEmA);
      for (const tipo of E.TIPOS.map((t) => t.value)) {
        const doServidor = E.TIPOS_DO_SERVIDOR_DA_LOJA.includes(tipo);
        assert.equal(E.ondeSeConfigura({ tipo, unidadeId: 'B' }, desconhecida, false), doServidor ? 'nao_se_sabe' : 'aqui', tipo);
        assert.equal(E.ondeSeConfigura({ tipo, unidadeId: 'A' }, lida, false), doServidor ? 'no_servidor_da_loja' : 'aqui', tipo);
        assert.equal(E.ondeSeConfigura({ tipo, unidadeId: 'B' }, lida, false), 'aqui', tipo);
        assert.equal(E.ondeSeConfigura({ tipo, unidadeId: 'A' }, desconhecida, true), 'aqui', `${tipo} no servidor da loja`);
      }
      const form = readFileSync(join(src, 'components', 'equipamentos', 'equipamento-form.tsx'), 'utf8').replace(/\r\n/g, '\n');
      assert.match(form, /const ondeCadastra = novo \? ondeSeConfigura\(\{ tipo: f\.tipo, unidadeId: f\.unidadeId \|\| null \}, presenca, NO_SERVIDOR_DA_LOJA\) : 'aqui';/);
      assert.match(form, /const travadoPeloServidor = ondeCadastra === 'no_servidor_da_loja';/);
      assert.match(form, /const semSaberOnde = ondeCadastra === 'nao_se_sabe';/);
      assert.match(form, /if \(salvando \|\| travadoPeloServidor \|\| semSaberOnde\) return;/);
      assert.match(form, /disabled=\{salvando \|\| travadoPeloServidor \|\| semSaberOnde\}/);
      assert.match(form, /\{semSaberOnde && \(\n\s+<p role="alert"/);
      assert.doesNotMatch(form, /servidorAtivoNaLoja\(servidorAtivo/, 'o formulário voltou a ler a presença sem o "não li"');
    });

    caso('EDGE-R3-12: a página — a presença em três estados, o aviso com "Tentar de novo" que relê SÓ a presença, as ações pela regra pura', () => {
      const p = pagina();
      assert.match(p, /const \[presenca, setPresenca\] = useState<PresencaLida>\(PRESENCA_AINDA_NAO_LIDA\);/);
      assert.doesNotMatch(p, /useState<ServidorAtivo>/, 'a presença voltou a ser um valor só ("não li" = "nenhum servidor")');
      assert.doesNotMatch(p, /setServidorAtivo\(/);
      assert.doesNotMatch(p, /const doServidorLocal =/, 'a regra das ações voltou para dentro da página');
      // O `lerPresenca`: só a presença, pela fila da recarga, com o sucesso e a FALHA tratados.
      const ini = p.indexOf('const lerPresenca = useCallback(() => {');
      const fim = p.indexOf('}, [lerPresencaUma]);', ini);
      assert.ok(ini > 0 && fim > ini, 'o `lerPresenca` sumiu');
      const corpo = p.slice(ini, fim);
      assert.deepEqual(corpo.match(/api\.\w+\(/g), ['api.edgeAtivo('], 'o "Tentar de novo" da presença relê outra coisa');
      assert.match(corpo, /\(r: any\) => setPresenca\(\(p\) => presencaDepoisDaLeitura\(p, r\)\),/);
      assert.match(corpo, /\(e\) => setPresenca\(\(p\) => presencaDepoisDaFalha\(p, e\)\),/);
      assert.match(corpo, /\(\) => setRelendoPresenca\(false\),/);
      // O aviso (só na nuvem — no servidor da loja a presença não conta) com o "Tentar de novo" no padrão das faixas vizinhas.
      assert.match(p, /const avisoPresenca = NO_SERVIDOR_DA_LOJA \? null : avisoDaPresenca\(presenca\);/);
      assert.match(
        p,
        /\{avisoPresenca && \(\n\s+<div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-warn\/40 bg-warn\/10 px-3 py-2 text-sm">\n\s+<span className="min-w-0">\{avisoPresenca\}<\/span>\n\s+<Button type="button" variant="outline" size="sm" disabled=\{relendoPresenca\} onClick=\{\(\) => void lerPresenca\(\)\}>\{relendoPresenca \? 'Tentando…' : 'Tentar de novo'\}<\/Button>/,
      );
      // As ações (lista e "Por PC" usam o mesmo `acoesDe`) e o formulário recebem a presença com os três estados.
      assert.match(p, /const acoesDe = \(e: any\): Acao<any>\[\] =>\n\s+acoesDoEquipamento\(e, \{ pode, desatualizada, noServidorDaLoja: NO_SERVIDOR_DA_LOJA, presenca \}\)\.map\(\(a\) => ACOES\[a\]\);/);
      assert.match(p, /presenca=\{presenca\}/);
      assert.match(p, /const servidorAtivo = presenca\.servidor;/);
    });
  }

  // Lateral F-L1 do EDGE-R3-12 (auditoria do Edge R3, PDF 6062b7b7, 09/12/2026; V37) — o mesmo defeito em Configurações ›
  // Impressoras e cupons › Impressoras: a página lia a presença com `api.edgeAtivo().then(set).catch(() => {})`. O cenário: duas
  // lojas, servidor ligado em A e nenhum em B, uma impressora em cada; só a 1ª leitura da presença falha.
  {
    const srvSoEmA = { ativo: true, unidades: ['A'], semUnidade: false };
    const impA = { id: 'impA', nome: 'Caixa da loja A', unidadeId: 'A' };
    const impB = { id: 'impB', nome: 'Caixa da loja B', unidadeId: 'B' };
    const semConexao = () => Object.assign(new Error('Sem conexão com o servidor. Verifique a internet.'), { status: 0, code: 'NETWORK' });
    // A lista de 6062b7b7: `travadaPeloServidor(loja)` = `servidorAtivoNaLoja(servidorAtivo, loja)`, e a falha deixava `servidorAtivo` nulo.
    const listaAntiga = (servidorAtivo, pode = true) => {
      const travada = (i) => E.servidorAtivoNaLoja(servidorAtivo, i?.unidadeId ? String(i.unidadeId) : null);
      return { travada, podeEditar: (i) => pode && !travada(i), podeCriar: pode && !E.servidorAtivoNaLoja(servidorAtivo, null) };
    };
    const regra = (presenca, pode = true, noServidorDaLoja = false) => E.regraDasImpressoras({ pode, presenca, noServidorDaLoja });

    await casoAsync('F-L1 (lateral do EDGE-R3-12): o jeito ANTIGO de Impressoras — a 1ª leitura da presença falha e a impressora da loja com servidor fica editável, sem aviso (o defeito)', async () => {
      let servidorAtivo = null;
      await Promise.reject(semConexao()).then((r) => (servidorAtivo = r ?? null)).catch(() => {});
      assert.equal(servidorAtivo, null); // "não li" virou "nenhum servidor"
      const antiga = listaAntiga(servidorAtivo);
      assert.equal(antiga.podeEditar(impA), true); // a da loja A: a chave, "Editar" e "Excluir" — o servidor recusa ao salvar
      assert.equal(antiga.podeEditar(impB), true);
      assert.equal(antiga.podeCriar, true);
      assert.equal(antiga.travada(impA), false); // e nenhuma faixa
    });

    await casoAsync('F-L1: a 1ª leitura falha — presença DESCONHECIDA: ativar, editar, excluir e o "＋ Impressora" esperam nas duas lojas; a faixa com "Tentar de novo"', async () => {
      const fila = LM.soAMaisNova();
      let presenca = E.PRESENCA_AINDA_NAO_LIDA;
      const ler = (buscar) => fila(buscar, (r) => (presenca = E.presencaDepoisDaLeitura(presenca, r)), (e) => (presenca = E.presencaDepoisDaFalha(presenca, e)));
      // Antes da 1ª resposta: espera, sem aviso (a leitura está a caminho).
      assert.equal(regra(presenca).podeEditar(impB), false);
      assert.equal(E.avisoDaPresenca(presenca, E.SUSPENSO_EM_IMPRESSORAS), null);
      await ler(async () => { throw semConexao(); });
      const r = regra(presenca);
      for (const i of [impA, impB]) {
        assert.equal(r.podeEditar(i), false, `${i.id}: editável sem saber onde a impressora se configura`);
        assert.equal(r.travada(i), false, `${i.id}: "servidor ativo" sem a leitura`);
      }
      assert.equal(r.podeCriar, false);
      assert.equal(
        E.avisoDaPresenca(presenca, E.SUSPENSO_EM_IMPRESSORAS),
        'Não foi possível saber quais lojas têm servidor local (edge) ligado. Até conseguir, cadastrar, editar, ativar e excluir impressoras ficam suspensos — na loja com servidor, isso se faz nele, não aqui.',
      );
      // "Tentar de novo" (servidor só em A): a de A fica só leitura (com a faixa), a de B volta a ser editável; a nova (sem loja), pela empresa.
      await ler(async () => srvSoEmA);
      const depois = regra(presenca);
      assert.equal(E.avisoDaPresenca(presenca, E.SUSPENSO_EM_IMPRESSORAS), null);
      assert.equal(depois.travada(impA), true);
      assert.equal(depois.podeEditar(impA), false);
      assert.equal(depois.podeEditar(impB), true);
      assert.equal(depois.podeCriar, false);
      // Nenhum servidor: tudo como sempre.
      await ler(async () => ({ ativo: false, unidades: [], semUnidade: false }));
      assert.deepEqual([regra(presenca).podeEditar(impA), regra(presenca).podeEditar(impB), regra(presenca).podeCriar], [true, true, true]);
      // A falha DEPOIS de uma leitura boa guarda a dela, com o aviso "mostrando a última leitura".
      await ler(async () => srvSoEmA);
      await ler(async () => { throw semConexao(); });
      assert.equal(regra(presenca).podeEditar(impA), false);
      assert.equal(regra(presenca).podeEditar(impB), true);
      assert.equal(E.avisoDaPresenca(presenca, E.SUSPENSO_EM_IMPRESSORAS), 'Não foi possível atualizar quais lojas têm servidor local (edge) ligado — mostrando a última leitura.');
    });

    caso('F-L1: com a presença LIDA a lista é a de antes (toda loja, todo perfil); no servidor da loja a presença não conta', () => {
      const presencas = [srvSoEmA, { ativo: false, unidades: [], semUnidade: false }, { ativo: true, unidades: ['A'], semUnidade: true }, { ativo: true }];
      for (const s of presencas)
        for (const pode of [true, false]) {
          const agora = regra(E.presencaDepoisDaLeitura(E.PRESENCA_AINDA_NAO_LIDA, s), pode);
          const antes = listaAntiga(s, pode);
          for (const unidadeId of ['A', 'B', null, undefined, '']) {
            const i = { id: 'x', unidadeId };
            assert.equal(agora.travada(i), antes.travada(i), `${JSON.stringify(s)} na loja ${unidadeId}`);
            assert.equal(agora.podeEditar(i), antes.podeEditar(i), `${JSON.stringify(s)} na loja ${unidadeId}, pode=${pode}`);
          }
          assert.equal(agora.podeCriar, antes.podeCriar, `${JSON.stringify(s)}, pode=${pode}`);
        }
      // No servidor da loja (a rota responde sempre "sem servidor" lá): editável como antes, lida ou não.
      for (const presenca of [E.PRESENCA_AINDA_NAO_LIDA, E.presencaDepoisDaFalha(E.PRESENCA_AINDA_NAO_LIDA, semConexao())]) {
        const r = regra(presenca, true, true);
        assert.deepEqual([r.podeEditar(impA), r.podeEditar(impB), r.podeCriar, r.travada(impA)], [true, true, true, false]);
      }
      // O aviso de Equipamentos segue o mesmo (o padrão).
      assert.equal(
        E.avisoDaPresenca(E.presencaDepoisDaFalha(E.PRESENCA_AINDA_NAO_LIDA, semConexao())),
        'Não foi possível saber quais lojas têm servidor local (edge) ligado. Até conseguir, gerar código, configurar e reativar impressoras, KDS, estações de impressão e telas de senhas ficam suspensos — na loja com servidor, isso se faz nele, não aqui.',
      );
    });

    caso('F-L1: a página de Impressoras — a presença em três estados, a faixa com "Tentar de novo" que relê SÓ a presença, a lista pela regra pura', () => {
      const p = readFileSync(join(src, 'app', 'impressao', 'page.tsx'), 'utf8').replace(/\r\n/g, '\n');
      assert.match(p, /const \[presenca, setPresenca\] = useState<PresencaLida>\(PRESENCA_AINDA_NAO_LIDA\);/);
      assert.doesNotMatch(p, /useState<ServidorAtivo>/, 'a presença voltou a ser um valor só ("não li" = "nenhum servidor")');
      assert.doesNotMatch(p, /setServidorAtivo\(/);
      assert.ok(!p.includes('api.edgeAtivo().then('), 'a presença voltou a ser lida sem tratar a falha');
      assert.equal((p.match(/api\.edgeAtivo\(/g) ?? []).length, 1, 'a presença é lida por fora do `lerPresenca`');
      assert.match(p, /const lerPresencaUma = useRef\(soAMaisNova\(\)\)\.current;/);
      const ini = p.indexOf('const lerPresenca = useCallback(() => {');
      const fim = p.indexOf('}, [lerPresencaUma]);', ini);
      assert.ok(ini > 0 && fim > ini, 'o `lerPresenca` sumiu');
      const corpo = p.slice(ini, fim);
      assert.deepEqual(corpo.match(/api\.\w+\(/g), ['api.edgeAtivo('], 'o "Tentar de novo" da presença relê outra coisa');
      assert.match(corpo, /\(r: any\) => setPresenca\(\(p\) => presencaDepoisDaLeitura\(p, r\)\),/);
      assert.match(corpo, /\(e\) => setPresenca\(\(p\) => presencaDepoisDaFalha\(p, e\)\),/);
      assert.match(corpo, /\(\) => setRelendoPresenca\(false\),/);
      assert.match(p, /void lerPresenca\(\);\n\s+\}, \[router, lerImpressoras, lerPerfis, lerTexto, lerPresenca\]\);/);
      assert.match(p, /const avisoPresenca = NO_SERVIDOR_DA_LOJA \|\| !pode \? null : avisoDaPresenca\(presenca, SUSPENSO_EM_IMPRESSORAS\);/);
      assert.match(
        p,
        /aviso=\{\n\s+avisoPresenca && \(\n\s+<div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-warn\/40 bg-warn\/10 px-3 py-2 text-sm">\n\s+<span className="min-w-0">\{avisoPresenca\}<\/span>\n\s+<Button type="button" variant="outline" size="sm" disabled=\{relendoPresenca\} onClick=\{\(\) => void lerPresenca\(\)\}>\{relendoPresenca \? 'Tentando…' : 'Tentar de novo'\}<\/Button>/,
      );
      // A faixa logo abaixo do título, antes das faixas "somente leitura" (como em Equipamentos).
      const lista = readFileSync(join(src, 'components', 'impressao', 'impressoras-lista.tsx'), 'utf8').replace(/\r\n/g, '\n');
      assert.match(lista, /<\/TituloLista>\n\s+\{aviso\}\n\s+\{travadas > 0/);
    });
  }

  // Lateral F-L2 do EDGE-R3-12 (auditoria do Edge R3, PDF 6062b7b7, 09/12/2026; V37/V39) — o "Novo PC com impressora" nunca olhou a
  // presença: com o servidor da loja LIGADO, "Mostrar o código" seguia, e o servidor recusava. O cenário: duas lojas, servidor
  // ligado em A e nenhum em B; o PC do delivery da loja A.
  {
    const srvSoEmA = { ativo: true, unidades: ['A'], semUnidade: false };
    const desligado = { ativo: false, unidades: [], semUnidade: false };
    const semConexao = () => Object.assign(new Error('Sem conexão com o servidor. Verifique a internet.'), { status: 0, code: 'NETWORK' });
    const lida = (s) => E.presencaDepoisDaLeitura(E.PRESENCA_AINDA_NAO_LIDA, s);
    // As portas do servidor que o assistente atravessa (V39 — as linhas conferidas no caso abaixo): a estação pela loja dela (a
    // nova, pela escolhida; a que já existe, pela gravada) e as impressoras novas pela loja escolhida.
    const servidorAceita = (s, { estacao, unidadeId }) => {
      const lojaDaEstacao = estacao ? estacao.unidadeId || null : unidadeId || null;
      return !E.servidorAtivoNaLoja(s, lojaDaEstacao) && !E.servidorAtivoNaLoja(s, unidadeId || null);
    };

    caso('F-L2: as linhas do serviço que recusam o assistente (criar a estação, gerar o código, reativar, ligar a impressora nova)', () => {
      const servico = readFileSync(join(aqui, '..', '..', 'backend', 'src', 'modules', 'equipamento', 'equipamento.service.ts'), 'utf8').replace(/\r\n/g, '\n');
      assert.match(servico, /private async garantirConfigLocal\(tenantId: string, tipo\?: string, unidadeId: string \| null = null\) \{\n\s+if \(await edgeAtivo\(this\.db, tenantId, unidadeId\)\) \{/);
      assert.match(servico, /if \(\['impressora', 'kds', 'estacao_impressao', 'tela_senhas'\]\.includes\(dto\.tipo\)\) await this\.garantirConfigLocal\(tenantId, dto\.tipo, dto\.unidadeId \?\? null\);/);
      assert.match(servico, /if \(alvo\.tipo === 'estacao_impressao' \|\| alvo\.tipo === 'tela_senhas'\) await this\.garantirConfigLocal\(tenantId, alvo\.tipo, alvo\.unidadeId \?\? null\);/);
      assert.match(servico, /if \(\['impressora', 'kds', 'estacao_impressao', 'tela_senhas'\]\.includes\(row\.tipo\)\) await this\.garantirConfigLocal\(tenantId, row\.tipo, row\.unidadeId \?\? null\);/);
      assert.match(servico, /else await this\.garantirConfigLocal\(tenantId, undefined, typeof dto\?\.unidadeId === 'string' && dto\.unidadeId \? dto\.unidadeId : null\);/);
      // O que o assistente manda: a estação nova com a loja escolhida e a impressora nova com a mesma loja.
      const a = readFileSync(join(src, 'components', 'equipamentos', 'novo-pc-impressora.tsx'), 'utf8');
      assert.match(a, /corpo: \{ tipo: 'estacao_impressao', nome: nome\.trim\(\), unidadeId: unidadeId \|\| null \}/);
      assert.match(a, /estacaoId: estacao\.id,\s*unidadeId: unidadeId \|\| null,/);
    });

    caso('F-L2: o jeito ANTIGO — com o servidor ligado na loja A, "Mostrar o código" do PC da loja A ficava liberado (o servidor recusava)', () => {
      // O assistente de 6062b7b7: `disabled={ocupado || (escolha === 'nova' && !nome.trim())}` — sem a presença.
      const liberadoAntes = ({ ocupado = false, escolha = 'nova', nome = 'PC do delivery' } = {}) => !(ocupado || (escolha === 'nova' && !nome.trim()));
      assert.equal(liberadoAntes(), true);
      assert.equal(servidorAceita(srvSoEmA, { estacao: null, unidadeId: 'A' }), false);
    });

    caso('F-L2: a regra — ligada → no servidor da loja; desconhecida → espera; lida, a MESMA decisão das portas do servidor', () => {
      assert.equal(E.ondeSeCadastraONovoPc({ estacao: null, unidadeId: 'A' }, lida(srvSoEmA), false), 'no_servidor_da_loja');
      assert.equal(E.ondeSeCadastraONovoPc({ estacao: null, unidadeId: 'B' }, lida(srvSoEmA), false), 'aqui');
      assert.equal(E.ondeSeCadastraONovoPc({ estacao: null, unidadeId: '' }, lida(srvSoEmA), false), 'no_servidor_da_loja'); // sem loja = a empresa
      // O PC que pareia de novo numa estação SEM loja, com a loja B escolhida: o código sai pela empresa inteira — recusa.
      assert.equal(E.ondeSeCadastraONovoPc({ estacao: { unidadeId: null }, unidadeId: 'B' }, lida(srvSoEmA), false), 'no_servidor_da_loja');
      assert.equal(E.ondeSeCadastraONovoPc({ estacao: { unidadeId: 'B' }, unidadeId: 'B' }, lida(srvSoEmA), false), 'aqui');
      const desconhecida = E.presencaDepoisDaFalha(E.PRESENCA_AINDA_NAO_LIDA, semConexao());
      const presencas = [srvSoEmA, desligado, { ativo: true, unidades: ['A'], semUnidade: true }, { ativo: true }];
      for (const unidadeId of ['A', 'B', '', null])
        for (const estacao of [null, { unidadeId: null }, { unidadeId: 'A' }, { unidadeId: 'B' }]) {
          const qual = `${JSON.stringify(estacao)} na loja ${unidadeId}`;
          assert.equal(E.ondeSeCadastraONovoPc({ estacao, unidadeId }, desconhecida, false), 'nao_se_sabe', qual);
          assert.equal(E.ondeSeCadastraONovoPc({ estacao, unidadeId }, E.PRESENCA_AINDA_NAO_LIDA, false), 'nao_se_sabe', qual);
          assert.equal(E.ondeSeCadastraONovoPc({ estacao, unidadeId }, desconhecida, true), 'aqui', `${qual} no servidor da loja`);
          for (const s of presencas) {
            const onde = E.ondeSeCadastraONovoPc({ estacao, unidadeId }, lida(s), false);
            assert.equal(onde === 'aqui', servidorAceita(s, { estacao, unidadeId }), `${JSON.stringify(s)} ${qual}`);
            assert.ok(onde === 'aqui' || onde === 'no_servidor_da_loja', `${JSON.stringify(s)} ${qual}: ${onde}`);
          }
        }
      // A falha DEPOIS de uma leitura boa guarda a dela (o PC da loja B segue).
      assert.equal(E.ondeSeCadastraONovoPc({ estacao: null, unidadeId: 'B' }, E.presencaDepoisDaFalha(lida(srvSoEmA), semConexao()), false), 'aqui');
    });

    caso('F-L2: o assistente — a presença da página, "Mostrar o código" só onde o PC se cadastra aqui, as duas faixas', () => {
      const a = readFileSync(join(src, 'components', 'equipamentos', 'novo-pc-impressora.tsx'), 'utf8').replace(/\r\n/g, '\n');
      assert.match(a, /presenca: PresencaLida;/);
      assert.match(a, /const estacaoEscolhida = escolha === 'nova' \? null : existentes\.find\(\(e\) => e\.id === escolha\) \?\? null;/);
      assert.match(a, /const ondeSeCadastra = ondeSeCadastraONovoPc\(\{ estacao: estacaoEscolhida, unidadeId \}, presenca, NO_SERVIDOR_DA_LOJA\);/);
      assert.match(a, /if \(\(!ja && !nome\.trim\(\)\) \|\| ocupado \|\| ondeSeCadastra !== 'aqui'\) return;/);
      assert.match(a, /disabled=\{ocupado \|\| \(escolha === 'nova' && !nome\.trim\(\)\) \|\| ondeSeCadastra !== 'aqui'\}/);
      assert.match(a, /\{ondeSeCadastra === 'no_servidor_da_loja' && \(\n\s+<p role="alert"/);
      assert.match(a, /\{ondeSeCadastra === 'nao_se_sabe' && \(\n\s+<p role="alert"/);
      assert.match(a, /use Configurações › Equipamentos › “Novo PC com impressora”\./);
      const p = pagina();
      assert.match(p, /<NovoPcComImpressora unidades=\{unidades\} unidadeAtual=\{getUnidadeAtual\(\)\} todos=\{lista\} presenca=\{presenca\}/);
      // V65: o caminho que a faixa aponta (no Regem do servidor da loja) existe — o grupo do menu, o item e o botão da página.
      const shell = readFileSync(join(src, 'components', 'app-shell', 'shell.tsx'), 'utf8');
      assert.match(shell, /label: 'Configurações', icon: Settings,\s*children: \[[\s\S]*?\{ href: '\/equipamentos', label: 'Equipamentos'/);
      assert.match(p, /\/> Novo PC com impressora<\/Button>/);
      assert.doesNotMatch(p, /NO_SERVIDOR_DA_LOJA && <Button[^\n]*Novo PC com impressora/, 'o botão sumiu do servidor da loja, para onde a faixa aponta');
    });
  }

  if (falhas.length) {
    console.error(`\ncheck:equipamentos — ${falhas.length} caso(s) falharam, ${n} certo(s)`);
    process.exitCode = 1;
  } else console.log(`\ncheck:equipamentos — ${n} casos, tudo certo`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
