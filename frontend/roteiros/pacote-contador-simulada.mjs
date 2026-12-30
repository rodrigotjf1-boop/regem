// O servidor simulado do roteiro do Pacote do contador (mig 631), dos dois lados: Financeiro › Pacote do contador e a página do escritório (`/k/<endereço>`). Cada resposta é
// a que a porta da API devolveu num banco de teste (`pacote-contador-respostas.json`, gravada por `backend/src/modules/pacote-contador/pacote-telas-pg.spec.ts` com
// GRAVAR_RESPOSTAS=1; ERR-1919). Aqui só se escolhe qual delas vale, se guarda o que mudou para a leitura seguinte e se confere o que a tela mandou, na ordem do serviço. O que
// ninguém gravou não é inventado: fica em `desconhecidos`, e o roteiro reprova. Nada é de verdade: nem as pessoas, nem as lojas, nem o escritório.
// O papel que a loja manda fora do mês (mig 642) usa a mesma página: as respostas dele são as de `papel-avulso-respostas.json`, gravadas por `pacote-avulso-pg.spec.ts`.
// As guias que voltam pela página (mig 643) são da história "as guias que voltam" da mesma spec: quem as usa é o roteiro `pacote-guias.mjs`.
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { responder, tokenFalso } from './comum.mjs';
import { ligarServidor as ligarAsContas, servidor as asContas } from './contas-simuladas.mjs';
import { semAcento } from './medidas.mjs';

/** 9h05 do dia em que o banco respondeu: o que foi "às 09:00" já passou. */
export const AGORA = new Date('2027-01-04T09:05:00-03:00');
/** Passa por todo objeto de dentro para fora. `trocar(chave, valor)` devolve o valor que fica. */
const andar = (v, trocar, chave = '') =>
  trocar(chave, Array.isArray(v) ? v.map((x) => andar(x, trocar)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, andar(x, trocar, k)])) : v);
// O prazo dos códigos do contato novo sai do relógio do banco, que não parou junto com o do teste.
const PRAZO = '2027-01-07T12:00:00.000Z';
const comPrazo = (k, v) => (k === 'esperaAte' && v ? PRAZO : v?.tipo === 'contato' ? { ...v, valeAte: PRAZO } : v);
const gravadas = (arquivo) => JSON.parse(readFileSync(new URL(`./${arquivo}`, import.meta.url), 'utf8'));
export const R = andar(gravadas('pacote-contador-respostas.json'), comPrazo);
/** As do papel avulso. */
export const P = gravadas('papel-avulso-respostas.json');

export const [MES, NOVEMBRO, OUTUBRO] = ['2026-12', '2026-11', '2026-10'];
export const PIN = '730951';
export const PIN_ERRADO = '112358';
export const FRASE = 'maré alta de sábado';
/** O link de quem abre a página, o código que chega pelo WhatsApp e os dois do contato novo. */
export const ENDERECO = 'EnderecoDeExemploDoEscritorio001';
export const CODIGO = '204817';
export const DO_CONTATO = { codigoEmail: '318204', codigoWhatsapp: '590137' };

const lojaDe = (nome) => R['sem nota · com falta'].grupos.find((g) => g.loja === nome).lojaId;
export const [CENTRO, NORTE] = ['Loja Centro', 'Loja Norte'].map(lojaDe);
const LOJAS = [{ id: CENTRO, nome: 'Loja Centro' }, { id: NORTE, nome: 'Loja Norte' }];
const NOME_DO_MES = { [MES]: 'dezembro', [NOVEMBRO]: 'novembro', [OUTUBRO]: 'outubro' };

const TUDO = { ver: true, criar: true, editar: true };
const pessoa = (cat, nome, uni, perm) => tokenFalso({ cat, perfil: cat, nome, uni, perm });
export const PRESIDENTE = pessoa('presidente', 'Sofia Prado', null, { financeiro: TUDO, ver_financeiro: true });
/** O perfil de fábrica do gerente: ele vê as formas de pagamento, e não tem a permissão "financeiro". */
export const GERENTE = pessoa('gerente', 'Marina Alves', CENTRO, { formas_pagamento: { ver: true } });
export const GERENTE_DO_FINANCEIRO = pessoa('gerente', 'Marina Alves', CENTRO, { financeiro: TUDO });
export const SUPERVISAO = pessoa('supervisao', 'Igor Exemplo', CENTRO, { financeiro: TUDO });

class Recusa extends Error {
  constructor({ status, corpo }) {
    super(corpo.message);
    this.status = status;
    this.corpo = { statusCode: status, ...corpo };
  }
}
const recusa = (nome, de = R) => new Recusa(de[`recusa · ${nome}`]);

// ── em que pé está o mês ────────────────────────────────────────────────────────────────────────────
const falta = {
  mes: 'mês · com falta', partes: 'partes · com falta', semNota: 'sem nota · com falta', comoVe: 'como vê · com falta',
  gerente: 'gerente · com falta', partesDoGerente: 'gerente · partes com falta', ajustes: 'ajustes',
};
const mandado = { mes: 'mês · mandado', partes: 'partes · mandadas', semNota: 'sem nota · mandado', comoVe: 'como vê · mandado', gerente: 'gerente · mandado', ajustes: 'ajustes' };
const pronto = { mes: 'mês · pronto', partes: 'partes · prontas', comoVe: 'como vê · pronto', gerente: 'gerente · pronto', meses: 'meses', porDentro: 'meses por dentro', ajustes: 'ajustes' };
/** Cada cena, com o nome das respostas dela. */
export const CENAS = {
  primeira: { mes: 'mês · primeira vez', gerente: 'mês · primeira vez · gerente', meses: 'meses · antes do primeiro', ajustes: 'ajustes · sem ninguém' },
  cadastro: { mes: 'mês · primeira vez · do cadastro', ajustes: 'ajustes · do cadastro' },
  ninguem: { mes: 'mês · ninguém conferido', ajustes: 'ajustes · esperando os códigos' },
  falta,
  pedido: { ...falta, mes: 'mês · pedido à gerência', gerente: 'gerente · com o pedido' },
  mandado,
  pergunta: { ...mandado, mes: 'mês · com pergunta' },
  faltaUm: { ...mandado, mes: 'mês · falta um confirmar' },
  cobrado: { ...mandado, mes: 'mês · cobrado hoje' },
  recebido: { ...mandado, mes: 'mês · recebido', partes: 'partes · recebidas' },
  mudou: { ...mandado, mes: 'mês · mudou depois', partes: 'partes · mudou depois', gerente: 'gerente · mudou depois', partesDoGerente: 'gerente · partes mudou depois', meses: 'meses · mudou depois' },
  corrigido: { ...mandado, mes: 'mês · correção mandada', partes: 'partes · correção mandada', porDentro: 'mês por dentro · com correção' },
  avisos: { mes: 'mês · com avisos', ajustes: 'ajustes · o código não saiu' },
  todosReceberam: { mes: 'mês · mandado a quem faltava', ajustes: 'ajustes · o código não saiu' },
  pronto,
  prontoMandado: { ...pronto, mes: 'mês · mandado sem o número' },
};

/** O mês como a porta o mostra a quem pediu, sem filtro nenhum. */
export const mesGravado = (cena, gerente = false) => R[CENAS[cena][gerente ? 'gerente' : 'mes']];

const DO_LADO = { fiscal: ['emitidas', 'compra', 'vendas', 'bebida', 'estoque', 'areceber', 'extrato'], folha: ['ponto', 'gorjeta', 'equipe', 'jornada'] };
/** O filtro do servidor (`filtrarPartes`), refeito sobre a lista gravada. O roteiro o confere com o que o serviço devolveu em cada consulta. */
export function filtrar(partes, { situacao = '', busca = '', lado = '' } = {}) {
  const procurado = semAcento(busca);
  const cabem = partes.filter((p) => (!lado || DO_LADO[lado].includes(p.id)) && (!procurado || semAcento([p.nome, ...p.vai].join(' ')).includes(procurado)));
  const contagens = { todas: cabem.length, falta: 0, mudou: 0, pronta: 0, mandada: 0, recebida: 0, desligada: 0 };
  for (const p of cabem) contagens[p.situacao] += 1;
  return { contagens, partes: situacao ? cabem.filter((p) => p.situacao === situacao) : cabem };
}

/** As duas coisas que um endereço `/k/` abre, pelas mesmas portas: as respostas de cada uma, onde vem o que ela mostra e o nome de cada desfecho. */
const LINKS = {
  mes: { de: R, tipo: 'mes', dentro: 'pagina', parou: 'página · parou', pediu: 'feito · pediu outro link', jaPediu: 'página · venceu, já pediu', recebi: 'página · recebi' },
  papel: { de: P, tipo: 'avulso', dentro: 'papel', parou: 'papel · parou', pediu: 'papel · pediu outro link', jaPediu: 'papel · venceu, já pediu', recebi: 'papel · recebi' },
};

// ── as guias que voltam ─────────────────────────────────────────────────────────────────────────────
/** O que cada envio da página devolve, pelos arquivos que foram nele. */
const ENTREGAS = ['guias · uma chegou', 'guias · umas chegaram', 'guias · contracheques chegaram'];
/** O que o servidor lê em cada arquivo, na primeira vez que o presidente abre e na seguinte. */
const LEITURAS = {
  'das-12-2026.pdf': ['guia · lida'], 'darf-12-2026.jpg': ['guia · não leu', 'guia · de outro'], 'foto da folha.jpg': ['guia · é da folha'], 'foto.png': ['guia · papel de saúde'],
};
/** As duas guias que a história conferiu: a que bate com a agenda e a segurada. */
const CONFERIDAS = ['feito · guia conferida', 'feito · guia segurada'];
const comoFicou = (c) => ({ confere: c.confere, guias: [...c.guias], contracheques: [...c.contracheques] });
function dasGuias(S, metodo, id, acao, corpo) {
  const c = S.chegou;
  if (!id) return metodo === 'GET' ? c : undefined;
  const lado = ['guias', 'contracheques'].find((l) => c[l].some((x) => x.id === id));
  if (!lado) throw recusa('o arquivo saiu');
  const v = c[lado].find((x) => x.id === id);
  const tirar = () => (c[lado] = c[lado].filter((x) => x !== v));
  if (metodo === 'GET') return acao === 'arquivo' ? new Arquivo(`${v.nome.replace(/\.(pdf|jpe?g|png)$/i, '')}.pdf`) : undefined;
  if (acao === 'abrir') {
    const vez = (S.abriu[id] = (S.abriu[id] ?? 0) + 1);
    const lida = R[LEITURAS[v.nome]?.[Math.min(vez, LEITURAS[v.nome].length) - 1]];
    if (lida?.apagou) tirar();
    return lida && { ...lida, volta: v };
  }
  if (corpo.versao !== v.versao) throw recusa('o arquivo mudou');
  const mudar = (campos) => Object.assign(v, campos, { versao: v.versao + 1 });
  switch (acao) {
    case 'conferir': {
      const feito = CONFERIDAS.map((n) => R[n]).find((r) => isDeepStrictEqual(r.corpo.guia, corpo.guia));
      if (!feito) return undefined;
      tirar();
      S.conferiu.push(corpo.guia.obrigacaoId);
      return { ...feito.resposta, chegou: comoFicou(c) };
    }
    case 'devolver':
      mudar({ situacao: 'recusada', motivo: corpo.motivo });
      return { frase: R['feito · guia devolvida'].resposta.frase.replace(R['feito · guia devolvida'].resposta.chegou.guias[0].quem, v.quem), chegou: comoFicou(c) };
    case 'da-folha':
      tirar();
      mudar({ tipo: 'contracheques', sai: R['guias · chegaram'].contracheques[0].sai });
      c.contracheques.unshift(v);
      return { frase: R['feito · guardada na folha'].resposta.frase, chegou: comoFicou(c) };
    case 'reabrir':
      mudar({ situacao: 'a_conferir', motivo: null });
      return { frase: R['feito · guia de volta'].resposta.frase, chegou: comoFicou(c) };
    default:
      return undefined;
  }
}

/** O endereço de um papel avulso, no lugar do de um mês. */
export const DO_PAPEL = { que: 'papel', link: 'papel · código', codigo: 'papel · código a caminho', aberta: 'papel · aberta' };

// ── o estado ────────────────────────────────────────────────────────────────────────────────────────
export function servidor(campos = {}) {
  return {
    nivel: 'presidente', disponivel: { ...R.porta }, cena: 'falta', noMenu: false,
    /** O mês como o servidor o tem agora, quando já não é o da cena. */
    oMes: null, ajustes: null,
    /** Entre a pessoa abrir o diálogo e mandar: outra venda entrou, ou alguém já mandou. */
    mudouNoMeio: false, jaMandaram: false,
    /** Em quantas páginas as vendas sem nota vêm. */
    paginas: 1,
    /** O que o escritório mandou de volta e ainda está guardado, quantas vezes cada arquivo foi aberto e a obrigação de cada guia conferida. */
    chegou: structuredClone(R[campos.guias ?? 'guias · nada']), abriu: {}, conferiu: [],
    /** A última coisa antes de responder: nomes compridos, milhões. */
    trocar: (corpo) => corpo,
    /** O que a página do escritório tem: de que é o endereço, o link, o código e a página aberta, pelo nome da resposta. */
    k: { que: 'mes', link: 'página · código', codigo: 'página · código a caminho', aberta: 'página · aberta', cedo: false, erros: 0, sessao: null, caiu: false, pagina: null, ...campos.k },
    falhas: [], atrasos: {}, pedidos: [], envios: [], outros: [], desconhecidos: [], doPresidente: [], feitos: new Map(), repetidos: 0,
    /** O que a página do escritório pediu levando o login do Regem que estava no aparelho: nunca pode ter nada. */
    comLogin: [],
    ...Object.fromEntries(Object.entries(campos).filter(([k]) => k !== 'k' && k !== 'guias')),
  };
}
const daCena = (S) => CENAS[S.cena] ?? {};
const oPresidente = (S) => S.oMes ?? R[daCena(S).mes];
/** Quem recebe os ajustes agora: os da cena, ou os que a tela mudou. */
const osAjustes = (S) => (S.ajustes ??= structuredClone(R[daCena(S).ajustes]));
/** Sem a frase secreta, a tela não pede o PIN: ela é de cada pessoa, e o banco de teste não a tem. */
const comFrase = (x) => (x?.pin ? { ...x, pin: { ...x.pin, frase: FRASE } } : x);

/** O mesmo toque responde o que o primeiro fez (V149). */
function umaVez(S, corpo, fazer) {
  if (S.feitos.has(corpo.chave)) {
    S.repetidos += 1;
    const { antes, resposta } = S.feitos.get(corpo.chave);
    if (!isDeepStrictEqual(antes, corpo)) S.desconhecidos.push(`a mesma chave com outro pedido: ${JSON.stringify(corpo)}`);
    return resposta;
  }
  const resposta = fazer();
  S.feitos.set(corpo.chave, { antes: structuredClone(corpo), resposta });
  return resposta;
}
const conferirOPin = (corpo) => {
  if (corpo.pin !== PIN) throw recusa('PIN errado');
};

// ── o que o presidente faz com o mês ───────────────────────────────────────────────────────────────────
const DO_MES = {
  mandar(S, corpo) {
    if (S.jaMandaram) {
      Object.assign(S, { cena: 'mandado', jaMandaram: false });
      throw recusa('já mandado');
    }
    if (S.mudouNoMeio) Object.assign(S, { oMes: R['recusa · o mês mudou'].corpo.details.agora, mudouNoMeio: false });
    const { envio } = oPresidente(S);
    if (corpo.versao !== envio.versao) throw recusa('o mês mudou');
    // Como o serviço: maiúscula e espaço a mais não atrapalham.
    if (envio.digite && `enviar ${/^\s*enviar\s+(\d+)\s*$/i.exec(corpo.confirmacao ?? '')?.[1]}` !== envio.digite) throw recusa('número diferente');
    conferirOPin(corpo);
    const semNumero = !envio.digite;
    Object.assign(S, { cena: semNumero ? 'prontoMandado' : 'mandado', oMes: null });
    return R[semNumero ? 'feito · mandado sem o número' : 'feito · mandado'];
  },
  pedir(S) {
    S.cena = 'pedido';
    return R['feito · pedido à gerência'];
  },
  cobrar(S) {
    S.cena = 'cobrado';
    return R['feito · cobrança'];
  },
  correcao(S, corpo) {
    if (corpo.versao !== oPresidente(S).correcao.versao) return undefined;
    conferirOPin(corpo);
    S.cena = 'corrigido';
    return R['feito · correção'];
  },
  link(S, corpo) {
    const m = oPresidente(S).mandado;
    const novo = m.faltaMandar.find((p) => p.id === corpo.pessoaId);
    const partes = (novo ?? m.pessoas.find((p) => p.id === corpo.pessoaId)?.outro)?.partes;
    if (!isDeepStrictEqual(partes, corpo.partes)) return undefined;
    if (!novo) return R['feito · outro link'];
    conferirOPin(corpo);
    S.cena = 'todosReceberam';
    return R['feito · mandado a quem faltava'];
  },
};
function responderA(S, id, corpo) {
  const p = oPresidente(S).perguntas.find((x) => x.id === id);
  if (S.jaRespondida || !p || p.versao !== corpo.versao) {
    S.cena = 'faltaUm';
    throw recusa('a pergunta mudou');
  }
  S.cena = 'faltaUm';
  return R['feito · resposta'];
}

// ── quem recebe e os ajustes ─────────────────────────────────────────────────────────────────────────
/** A pessoa como ficou, na lista da leitura seguinte. */
function guardarPessoa(S, resposta) {
  const a = osAjustes(S);
  const i = a.pessoas.findIndex((p) => p.id === resposta.pessoa.id);
  if (i < 0) a.pessoas.push(resposta.pessoa);
  else a.pessoas[i] = resposta.pessoa;
  a.sugestao = null;
  return resposta;
}
const PESSOAS = {
  nova(S, corpo) {
    if (osAjustes(S).pessoas.some((p) => p.email === corpo.email?.toLowerCase())) throw recusa('e-mail repetido');
    if (S.mudouNoMeio) {
      S.mudouNoMeio = false;
      throw recusa('o cadastro mudou');
    }
    conferirOPin(corpo);
    if (['primeira', 'cadastro'].includes(S.cena)) S.cena = 'ninguem';
    return guardarPessoa(S, R[corpo.cadastro ? 'feito · pessoa do cadastro' : 'feito · pessoa nova']);
  },
  mudar(S, id, corpo) {
    if (S.mudouNoMeio || corpo.versao !== osAjustes(S).pessoas.find((p) => p.id === id)?.versao) {
      S.mudouNoMeio = false;
      guardarPessoa(S, { pessoa: R['recusa · a pessoa mudou'].corpo.details.agora });
      throw recusa('a pessoa mudou');
    }
    const comContato = corpo.email || corpo.whatsapp;
    if (comContato || corpo.cuida) conferirOPin(corpo);
    return guardarPessoa(S, R[comContato ? 'feito · contato trocado' : 'feito · nome corrigido']);
  },
  codigos: (S) => guardarPessoa(S, R['feito · códigos de novo']),
  remover(S, id) {
    const a = osAjustes(S);
    a.pessoas = a.pessoas.filter((p) => p.id !== id);
    return R['feito · pessoa tirada'];
  },
};
/** Os ajustes gravados, somados ao que a tela mandou: com o corpo que o serviço gravou, dá a resposta dele. */
export const somarAjustes = (antes, { versao, ...mudou }) => ({ ...antes, ...mudou, versao: versao + 1 });
function mudarAjustes(S, corpo) {
  const a = osAjustes(S);
  if (S.mudouNoMeio || corpo.versao !== a.ajustes.versao) {
    S.mudouNoMeio = false;
    a.ajustes = R['recusa · os ajustes mudaram'].corpo.details.agora;
    throw recusa('os ajustes mudaram');
  }
  a.ajustes = somarAjustes(a.ajustes, corpo);
  a.mudou = R['ajustes · depois de mudar'].mudou;
  return a.ajustes;
}

// ── as portas ───────────────────────────────────────────────────────────────────────────────────────
class Arquivo {
  constructor(nome) {
    this.nome = nome;
  }
}
/** De quem é a página que o presidente quer ver, pelo primeiro nome: o id muda a cada gravação. */
const apelidoDe = (S, id) => {
  const m = oPresidente(S);
  return semAcento((m.mandado?.pessoas ?? m.envio?.pessoas ?? []).find((p) => p.id === id)?.nome.split(' ')[0]);
};

function daEmpresa(S, metodo, caminho, q, corpo) {
  const [area, mes, acao, id, fim] = caminho.split('/').slice(1);
  const c = daCena(S);
  const rota = `${metodo} ${[area, area === 'mes' && mes ? ':mes' : '', acao ?? ''].filter(Boolean).join('/')}`;
  if (rota === 'GET disponivel') return S.disponivel;
  if (S.disponivel.disponivel !== true || !['presidente', 'gerente'].includes(S.nivel)) return undefined;
  const gerente = S.nivel === 'gerente';
  if (gerente && !['GET mes', 'GET mes/:mes/partes'].includes(rota)) {
    S.doPresidente.push(`${metodo} ${caminho}`);
    throw new Recusa({ status: 403, corpo: { message: 'Só o presidente vê isto.', code: 'SO_PRESIDENTE' } });
  }
  if (area === 'guias') return dasGuias(S, metodo, mes, acao, corpo);
  const outroMes = (area === 'mes' && metodo === 'GET' && !mes ? q.mes : mes) ?? MES;
  switch (rota) {
    case 'GET mes': {
      if (outroMes === NOVEMBRO && !gerente && S.cena === 'pronto') return comFrase(R['mês · novembro, já mandado']);
      const m = gerente ? R[c.gerente] : oPresidente(S);
      return m && outroMes === MES ? comFrase({ ...m, ...filtrar(m.partes, q) }) : undefined;
    }
    case 'GET mes/:mes/partes':
      return R[gerente ? c.partesDoGerente : c.partes]?.[id];
    case 'GET mes/:mes/sem-nota': {
      const v = R[c.semNota];
      return v && { ...v, pagina: Number(q.pagina ?? 1), paginas: S.paginas };
    }
    case 'GET mes/:mes/contador':
      return R[c.comoVe]?.[apelidoDe(S, id)];
    case 'GET mes/:mes/baixar':
      return NOME_DO_MES[mes] && new Arquivo(`pacote-de-${NOME_DO_MES[mes]}.zip`);
    case 'POST mes/:mes/perguntas':
      return fim === 'responder' && mes === MES ? responderA(S, id, corpo) : undefined;
    case 'GET meses':
      return mes ? (S.cena === 'corrigido' && mes === MES ? R[c.porDentro] : R[c.porDentro]?.[mes]) : (R[c.meses]?.[q.situacao ?? 'todos'] ?? (S.cena === 'primeira' ? R[c.meses] : undefined));
    case 'GET ajustes':
      return comFrase(osAjustes(S));
    case 'PATCH ajustes':
      return mudarAjustes(S, corpo);
    case 'POST pessoas':
      return umaVez(S, corpo, () => PESSOAS.nova(S, corpo));
    case 'PATCH pessoas':
      return PESSOAS.mudar(S, mes, corpo);
    case 'POST pessoas/codigos':
      return PESSOAS.codigos(S);
    case 'POST pessoas/remover':
      return PESSOAS.remover(S, mes);
    default:
      return metodo === 'POST' && area === 'mes' && mes === MES && DO_MES[acao] ? umaVez(S, corpo, () => DO_MES[acao](S, corpo)) : undefined;
  }
}

/** A página do escritório: sem login. O endereço diz qual link é, e a sessão que o código abriu vem no cabeçalho. */
function daPagina(S, metodo, caminho, corpo, sessao) {
  const { k } = S;
  const [endereco, acao, id] = caminho.split('/').slice(1);
  if (endereco !== ENDERECO || !k.link) throw recusa('link vencido');
  const { de, tipo, dentro, ...nomes } = LINKS[k.que];
  const aberta = !!sessao && sessao === k.sessao && !k.caiu;
  const comSessao = (fazer) => {
    if (!aberta) throw recusa('sessão vencida', de);
    return fazer();
  };
  const anotar = (nome) => {
    k.pagina = de[nome][dentro];
    return de[nome];
  };
  /** Do papel não se pergunta, e só se baixa o arquivo que veio junto: a tela nem oferece o resto, e quem pedisse ficaria em `desconhecidos`. */
  if (k.que === 'papel' && !['', 'codigo', 'abrir', 'outro-link', 'recebi', ...(k.pagina?.arquivo ? ['arquivos'] : [])].includes(acao ?? '')) return undefined;
  switch (`${metodo} ${acao ?? ''}`) {
    case 'GET ':
      return aberta ? { tipo, estado: 'aberta', [dentro]: k.pagina } : de[k.link];
    case 'POST codigo':
      // O link que parou depois de a página abrir: a recusa diz que ele não abre, e a página lê de novo.
      if (k.que === 'papel' && de[k.link].estado !== 'codigo') throw recusa('o link não abre mais', de);
      if (k.cedo) throw recusa('outro código cedo', de);
      return de[k.codigo];
    case 'POST abrir':
      if (corpo.codigo !== CODIGO) {
        k.erros += 1;
        if (k.erros < 5) throw recusa('código errado', de);
        k.link = nomes.parou;
        throw recusa('o código parou o link', de);
      }
      Object.assign(k, { sessao: de[k.aberta].sessao, caiu: false, pagina: k.pagina ?? de[k.aberta][dentro] });
      return { ...de[k.aberta], [dentro]: k.pagina };
    case 'POST outro-link':
      k.link = nomes.jaPediu;
      return de[nomes.pediu];
    case 'POST recebi':
      return comSessao(() => anotar(k.aberta === 'página · com a correção' ? 'página · recebi a correção' : nomes.recebi));
    case 'POST pergunta':
      return comSessao(() => umaVez(S, corpo, () => anotar('página · pergunta')));
    case 'GET arquivos':
      return comSessao(() => (k.que === 'papel' ? [k.pagina.arquivo] : k.pagina.arquivos).filter((a) => a.id === id).map((a) => new Arquivo(a.nome))[0]);
    case 'GET tudo':
      return comSessao(() => new Arquivo('pacote-de-dezembro.zip'));
    case 'POST guias':
      return comSessao(() => {
        const nome = ENTREGAS.find((n) => isDeepStrictEqual(de[n].arquivos.map((a) => a.nome), corpo.arquivos));
        return nome && anotar(nome);
      });
    case 'POST contato':
      if (!isDeepStrictEqual(corpo, DO_CONTATO)) throw recusa('códigos do contato');
      k.link = null;
      return R['feito · contato conferido'];
    default:
      return undefined;
  }
}

// ── nomes compridos e milhões, só na hora de responder ─────────────────────────────────────────────────
const COMPRIDOS = [
  ['Rita Moraes', 'Rita de Cássia Moraes Albuquerque de Vasconcelos'], ['Paulo Siqueira', 'Paulo Henrique Siqueira do Nascimento Filho'], ['Ivo Braga', 'Ivo Sebastião Braga de Almeida Figueiredo'],
  ['Marina Alves', 'Marina Aparecida Alves de Oliveira Bittencourt'], ['Loja Centro', 'Loja Centro Comercial Praia Grande'], ['Loja Norte', 'Loja Norte do Aeroporto Internacional'],
  ['Burger da Praça', 'Burger da Praça Comércio de Alimentos e Bebidas'], ['Rede de Teste', 'Rede de Teste Comércio de Alimentos e Bebidas'],
  ['https://exemplo.invalid', `https://exemplo.invalid/${'umenderecosemondequebrar'.repeat(6)}`], ['@contabilhorizonte.exemplo', '.departamento.fiscal@escritoriodecontabilidadehorizonte.exemplo'],
  // No nome do arquivo, a loja vai sem o "Loja" (`nomesDeArquivo`, no servidor).
  ['notas-emitidas-centro.zip', 'notas-emitidas-centro-comercial-praia-grande.zip'], ['ponto-centro.pdf', 'ponto-centro-comercial-praia-grande.pdf'],
  // Os que o escritório manda de volta.
  ['das-12-2026', 'documento-de-arrecadacao-do-simples-nacional-da-empresa-12-2026'], ['holerites-12-2026', 'holerites_e_recibos_de_pagamento_da_equipe_inteira_12_2026'], ['foto da folha', 'IMG_20270104_090000_foto_da_folha_de_pagamento'],
];
export const MILHOES = 'R$ 11.234.567,89';
const EM_CENTAVOS = ['centavos', 'recebido', 'diferenca', 'diferencaDaNota', 'diferencaDoRecebido', 'taxaDeServico'];
/** O maior número que uma loja pode ter, no lugar de cada quantia, e os nomes que não cabem numa linha. O que não havia continua não havendo. */
export const comNomesEMilhoes = (corpo) =>
  andar(corpo, (k, v) => {
    if (typeof v === 'number' && v && EM_CENTAVOS.includes(k)) return Math.sign(v) * 1_123_456_789;
    if (typeof v === 'number' && v && k === 'quantos') return 12_345;
    return typeof v === 'string' ? COMPRIDOS.reduce((t, [de, para]) => t.replaceAll(de, para), v).replace(/R\$\s?[\d.]+,\d{2}/g, MILHOES) : v;
  });

// ── a rede ──────────────────────────────────────────────────────────────────────────────────────────
/** O corpo de um envio com arquivo: os campos na ordem em que foram, e de cada arquivo só o nome. */
export function doMultipart(req) {
  const fronteira = /boundary=(.+)$/.exec(req.headers()['content-type'] ?? '')?.[1];
  const corpo = { ordem: [], arquivos: [] };
  for (const parte of (req.postDataBuffer() ?? Buffer.alloc(0)).toString('latin1').split(`--${fronteira}`)) {
    const m = /name="([^"]+)"(?:; filename="([^"]*)")?[\s\S]*?\r\n\r\n([\s\S]*)\r\n$/.exec(parte);
    if (!m) continue;
    const valor = Buffer.from(m[2] ?? m[3], 'latin1').toString('utf8');
    corpo.ordem.push(m[1]);
    if (m[2] === undefined) corpo[m[1]] = valor;
    else corpo.arquivos.push(valor);
  }
  return corpo;
}
const DO_PACOTE = /^\/(publico\/pacote|pacote-contador)(?=\/|$)/;
async function atender(route, S) {
  const req = route.request();
  const u = new URL(req.url());
  const caminho = u.pathname.replace(/^.*\/api\/v1/, '');
  const metodo = req.method();
  const lado = DO_PACOTE.exec(caminho);
  if (!lado) {
    S.outros.push(`${metodo} ${caminho}`);
    // O que o servidor põe no menu (`ModuloService.meus`, provado em `pacote-telas-pg.spec.ts`): só do gerente sem a permissão "financeiro".
    if (caminho === '/modulos/meus' && S.noMenu) return responder(route, { pacote_contador: true });
    return caminho === '/unidades' ? responder(route, LOJAS.map((l) => ({ ...l, cidade: null, endereco: null }))) : route.fallback();
  }
  const publica = lado[1] === 'publico/pacote';
  const cabecalhos = req.headers();
  let corpo = {};
  try {
    corpo = /^multipart\//.test(cabecalhos['content-type'] ?? '') ? doMultipart(req) : (req.postDataJSON() ?? {});
  } catch {
    S.desconhecidos.push(`${metodo} ${caminho}: o corpo não é JSON`);
  }
  const rota = `${metodo} ${caminho}`;
  S.pedidos.push(`${rota}${decodeURIComponent(u.search)}`);
  if (metodo !== 'GET') S.envios.push({ rota, corpo, cabecalhos });
  if (publica && (cabecalhos.authorization || cabecalhos.cookie)) S.comLogin.push(rota);
  if (S.atrasos[rota]) await new Promise((r) => setTimeout(r, S.atrasos[rota]));
  const fazer = () => (publica ? daPagina(S, metodo, caminho.slice(lado[0].length), corpo, cabecalhos['x-pacote-sessao']) : daEmpresa(S, metodo, caminho.slice(lado[0].length), Object.fromEntries(u.searchParams), corpo));
  const i = S.falhas.findIndex((f) => f.rota === rota);
  const falha = S.falhas[i];
  if (falha && !falha.sempre) S.falhas.splice(i, 1);
  try {
    // `aplica`: o servidor fez, e a resposta se perdeu no caminho.
    if (falha?.aplica) fazer();
    if (falha?.semRede) return await route.abort('connectionfailed');
    if (falha) return await responder(route, { statusCode: falha.status, code: 'INTERNAL_ERROR', message: 'Ocorreu um erro interno.', ...falha.corpo }, falha.status);
    const r = fazer();
    if (r instanceof Arquivo) {
      const disposicao = `attachment; filename="${r.nome}"; filename*=UTF-8''${encodeURIComponent(r.nome)}`;
      return await route.fulfill({ status: 200, headers: { 'content-type': 'application/octet-stream', 'content-disposition': disposicao, 'access-control-expose-headers': 'Content-Disposition' }, body: Buffer.from('de exemplo') });
    }
    if (r === undefined) {
      S.desconhecidos.push(`${rota}${decodeURIComponent(u.search)}`);
      return await responder(route, { statusCode: 500, message: 'Ninguém gravou esta resposta.' }, 500);
    }
    return await responder(route, S.trocar(structuredClone(r)));
  } catch (e) {
    if (e instanceof Recusa) return responder(route, S.trocar(e.corpo), e.status);
    // A página fechou no meio da resposta: não é falha da tela.
    if (/closed|Target|has been/i.test(String(e?.message))) return undefined;
    S.desconhecidos.push(`${rota}: ${e?.message}`);
    return responder(route, { statusCode: 500, message: 'O servidor simulado parou.' }, 500);
  }
}

/** O pacote do contador por cima do Financeiro de sempre, com as contas a pagar conferidas desligadas. */
export async function ligarServidor(page, S) {
  await ligarAsContas(page, asContas({ ligada: false }));
  await page.route('**/api/v1/**', (route) => atender(route, S).catch(() => {}));
}
