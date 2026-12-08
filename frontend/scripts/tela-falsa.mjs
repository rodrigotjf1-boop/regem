// UMA TELA FALSA PARA OS CHECKS DE RELATÓRIOS (auditoria de Relatórios R1, frente E, 07/12/2026): roda o componente de
// verdade (transpilado com o TypeScript do projeto, sem os imports — o escopo falso entra no lugar deles) com um React
// falso que guarda o estado dos ganchos (`useState`, `useRef`, `useMemo`, `useCallback`, `useEffect`) e desenha de novo a
// cada mudança de estado — também a que chega depois de um `await`. Os componentes de fora (Shell, Card, Button…) entram
// como nomes: a árvore guarda o tipo, as props e os filhos, para o teste achar e tocar (o `onClick`, o `aoMudar`).
// Usado por `check-relatorios-leitura.mjs` e `check-relatorios-acesso.mjs`.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

export const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
// O fim de linha vira LF: no Windows (autocrlf) a cópia de trabalho vem com CRLF; no CI, com LF.
export const lerFonte = (arquivo) => readFileSync(join(src, ...arquivo.split('/')), 'utf8').replace(/\r\n/g, '\n');
export const arvoreTs = (arquivo) =>
  ts.createSourceFile(arquivo, lerFonte(arquivo), ts.ScriptTarget.Latest, true, arquivo.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
const OPCOES = { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.React };

/** O módulo sem os imports, transpilado (JSX vira `React.createElement`), com `escopo` no lugar do que ele importa. */
export function modulo(arquivo, nomes, escopo) {
  const sf = arvoreTs(arquivo);
  const corpo = sf.statements
    .filter((s) => !ts.isImportDeclaration(s))
    .map((s) => s.getText(sf).replace(/^export\s+(default\s+)?/, ''))
    .join('\n');
  const js = ts.transpileModule(corpo, { fileName: 'modulo.tsx', compilerOptions: OPCOES }).outputText;
  return new Function(...Object.keys(escopo), `${js}\nreturn { ${nomes.join(', ')} };`)(...Object.values(escopo));
}

/** Uma declaração solta de um arquivo (função, constante ou classe), transpilada — sem rodar o resto do arquivo. */
export function declaracao(arquivo, nome, escopo = {}) {
  const sf = arvoreTs(arquivo);
  let texto = null;
  const visitar = (no) => {
    if (texto) return;
    if ((ts.isFunctionDeclaration(no) || ts.isClassDeclaration(no)) && no.name?.getText(sf) === nome) texto = no.getText(sf);
    else if (ts.isVariableStatement(no) && no.declarationList.declarations.some((d) => d.name.getText(sf) === nome)) texto = no.getText(sf);
    else ts.forEachChild(no, visitar);
  };
  visitar(sf);
  if (!texto) throw new Error(`${nome} não achado em ${arquivo}`);
  const js = ts.transpileModule(texto.replace(/^export\s+/, ''), { fileName: 'decl.tsx', compilerOptions: OPCOES }).outputText;
  return new Function(...Object.keys(escopo), `${js}\nreturn ${nome};`)(...Object.values(escopo));
}

// ── O React falso ────────────────────────────────────────────────────────────────────────────────────────────────────
const criarElemento = (type, props, ...filhos) => ({ type, props: props ?? {}, filhos: filhos.flat() });
let telaAtual = null;
const iguais = (a, b) => !!a && !!b && a.length === b.length && a.every((x, k) => Object.is(x, b[k]));

/** Os ganchos que os módulos transpilados recebem: valem para a tela que está desenhando agora. */
export const ganchos = {
  useState: (ini) => telaAtual.useState(ini),
  useRef: (ini) => telaAtual.useRef(ini),
  useMemo: (fn, deps) => telaAtual.useMemo(fn, deps),
  useCallback: (fn, deps) => telaAtual.useMemo(() => fn, deps),
  useEffect: (fn, deps) => telaAtual.useEffect(fn, deps),
};
export const React = { createElement: criarElemento, Fragment: 'Fragment', ...ganchos };

/** Uma tela: `montar(Componente, props)`, `mudarProps(props)` e `arvore()` — o que o componente devolveu no último desenho. */
export function criarTela() {
  const slots = [];
  let i = 0;
  let efeitos = [];
  let desenhando = false;
  let sujo = false;
  let comp = null;
  let props = null;
  let resultado = null;
  const pedir = () => {
    if (desenhando) sujo = true;
    else desenhar();
  };
  const tela = {
    useState(ini) {
      const k = i++;
      if (!(k in slots)) slots[k] = { v: typeof ini === 'function' ? ini() : ini };
      const s = slots[k];
      if (!s.set)
        s.set = (nv) => {
          const novo = typeof nv === 'function' ? nv(s.v) : nv;
          if (Object.is(novo, s.v)) return;
          s.v = novo;
          pedir();
        };
      return [s.v, s.set];
    },
    useRef(ini) {
      const k = i++;
      if (!(k in slots)) slots[k] = { current: ini };
      return slots[k];
    },
    useMemo(fn, deps) {
      const k = i++;
      const s = slots[k];
      if (s && iguais(s.deps, deps)) return s.v;
      slots[k] = { v: fn(), deps };
      return slots[k].v;
    },
    useEffect(fn, deps) {
      const k = i++;
      const s = slots[k];
      if (s && deps && iguais(s.deps, deps)) return;
      slots[k] = { deps, limpar: s?.limpar };
      efeitos.push(() => {
        const e = slots[k];
        if (typeof e.limpar === 'function') e.limpar();
        e.limpar = fn();
      });
    },
  };
  function desenhar() {
    desenhando = true;
    let voltas = 0;
    try {
      do {
        sujo = false;
        i = 0;
        const anterior = telaAtual;
        telaAtual = tela;
        try {
          resultado = comp(props);
        } finally {
          telaAtual = anterior;
        }
        const agora = efeitos;
        efeitos = [];
        agora.forEach((f) => f());
        if (++voltas > 50) throw new Error('a tela não para de desenhar');
      } while (sujo);
    } finally {
      desenhando = false;
    }
  }
  return {
    montar(c, p = {}) {
      comp = c;
      props = p;
      desenhar();
      return this;
    },
    mudarProps(p) {
      props = p;
      desenhar();
    },
    arvore: () => resultado,
  };
}

// ── Ler a árvore ─────────────────────────────────────────────────────────────────────────────────────────────────────
export const ehElemento = (x) => !!x && typeof x === 'object' && 'type' in x && 'props' in x && Array.isArray(x.filhos);
/** Todo elemento da árvore — pelos filhos e pelas props que são elementos (as `acoes` do bloco). */
export function elementos(x, saida = []) {
  if (Array.isArray(x)) x.forEach((y) => elementos(y, saida));
  else if (ehElemento(x)) {
    saida.push(x);
    for (const v of Object.values(x.props)) elementos(v, saida);
    x.filhos.forEach((f) => elementos(f, saida));
  }
  return saida;
}
export const textoDe = (x) =>
  x == null || typeof x === 'boolean' || typeof x === 'function'
    ? ''
    : Array.isArray(x)
      ? x.map(textoDe).join('')
      : ehElemento(x)
        ? x.filhos.map(textoDe).join('')
        : String(x);
/** O botão (ou elemento) cujo texto é `texto`. */
export const acharPeloTexto = (arvore, tipo, texto) => elementos(arvore).find((e) => e.type === tipo && textoDe(e).trim() === texto);

/** O `useRouter()` do Next devolve o MESMO objeto a cada desenho (efeito com `[router]` roda uma vez). */
export const ROTEADOR = { replace() {}, push() {} };

/** Promessas que só terminam quando o teste manda: `pedidos[n].resolver(v)` / `.recusar(e)`; `args` = o que a tela pediu. */
export function leiturasFalsas() {
  const pedidos = [];
  const ler = (...args) =>
    new Promise((resolver, recusar) => {
      pedidos.push({ args, resolver, recusar });
    });
  return { pedidos, ler };
}
export const esvaziar = async () => {
  for (let k = 0; k < 30; k++) await Promise.resolve();
};

/** O relógio do navegador parado num instante (o `new Date()` sem argumento e o `Date.now()`), e o fuso do processo. */
export function comRelogio(iso, fuso, fn) {
  const DataReal = Date;
  const fusoAntes = process.env.TZ;
  const t = DataReal.parse(iso);
  class DataParada extends DataReal {
    constructor(...a) {
      if (a.length === 0) super(t);
      else super(...a);
    }
    static now() {
      return t;
    }
  }
  globalThis.Date = DataParada;
  process.env.TZ = fuso;
  const voltar = () => {
    globalThis.Date = DataReal;
    if (fusoAntes === undefined) delete process.env.TZ;
    else process.env.TZ = fusoAntes;
  };
  try {
    const r = fn();
    if (r && typeof r.then === 'function') return r.finally(voltar);
    voltar();
    return r;
  } catch (e) {
    voltar();
    throw e;
  }
}

// ── As peças comuns dos relatórios ───────────────────────────────────────────────────────────────────────────────────
/** A `ApiError` de verdade (`lib/api.ts`). */
export const ApiError = declaracao('lib/api.ts', 'ApiError');
/** O `useLeitura` de verdade (`components/relatorios/leitura.ts`), com os ganchos da tela falsa. */
export const { useLeitura, falhaDePassagem } = (() => {
  const sf = arvoreTs('components/relatorios/leitura.ts');
  const tem = (nome) => sf.statements.some((s) => ts.isFunctionDeclaration(s) && s.name?.getText(sf) === nome);
  const nomes = ['useLeitura', ...(tem('falhaDePassagem') ? ['falhaDePassagem'] : [])];
  return modulo('components/relatorios/leitura.ts', nomes, { ...ganchos, ApiError });
})();
/** `semAcento` de verdade (`components/ui/lista.tsx`). */
export const semAcento = declaracao('components/ui/lista.tsx', 'semAcento');
/** Os `atalhoDePeriodoNaLoja`/`hojeNaLoja` de verdade, quando existem (`lib/hoje-na-loja.ts`). */
export const horaDaLoja = (() => {
  const sf = arvoreTs('lib/hoje-na-loja.ts');
  const nomes = sf.statements.filter((s) => ts.isFunctionDeclaration(s) && s.name).map((s) => s.name.getText(sf));
  return modulo('lib/hoje-na-loja.ts', nomes, {});
})();

/**
 * Desenha a tela "Relatórios de entrega" (`app/delivery/relatorios/page.tsx`) de verdade, com a API falsa. `verFin` = o
 * perfil tem "Ver valores em R$"; `modo` = 1 tabela, 2 cartões. Devolve a tela, os pedidos à API e as mensagens de toast.
 */
export function telaDeEntregas({ verFin = true, modo = 1, categoria = 'gerente' } = {}) {
  const api = leiturasFalsas();
  const toasts = [];
  const { RelatoriosEntregaPage } = modulo('app/delivery/relatorios/page.tsx', ['RelatoriosEntregaPage'], {
    React,
    ...ganchos,
    Fragment: 'Fragment',
    useRouter: () => ROTEADOR,
    Link: 'Link',
    api: { relatorioEntregas: (...a) => api.ler(...a) },
    getToken: () => 'token',
    getCategoria: () => categoria,
    podeVerFinanceiro: () => verFin,
    atalhoDePeriodoNaLoja: horaDaLoja.atalhoDePeriodoNaLoja,
    toast: { error: (m) => toasts.push(m), success() {} },
    Shell: 'Shell',
    Card: 'Card',
    Button: 'Button',
    Input: 'Input',
    useModoDaLista: () => ({ caixa: null, modo }),
    useEscopoDeLoja: () => ({ podeTotal: false, total: false, mudarTotal() {}, texto: 'loja Matriz', opcao: undefined }),
    useLeitura,
    AvisoDeAtualizacao: 'AvisoDeAtualizacao',
    ErroDeLeitura: 'ErroDeLeitura',
  });
  const tela = criarTela().montar(RelatoriosEntregaPage, {});
  return { tela, pedidos: api.pedidos, toasts };
}
