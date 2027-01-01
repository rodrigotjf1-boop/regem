// O VÉU DO CLIENTE (D-AG-33 do plano dos agentes; Q13 do `docs/plano-atendente-qualidade.md`): "no chat do iFood, o texto vai à
// IA sem nome, telefone nem endereço, até o iFood responder". O que é do cliente vira uma marca antes de ir à IA — "[nome]",
// "[endereço 1]", "[telefone 1]" — e volta a ser o que era no que ela escreve: a resposta, o recado a quem entrega, o resumo do
// caso. A IA trabalha com a marca; o atendente não perde o recado "moro na rua tal, nº tal", nem o nome na resposta.
//
// Puro, uma instância por resposta (as marcas não passam de uma conversa para outra). O nome é o que a plataforma mandou; o
// telefone, o e-mail e o documento saem pelo formato; o endereço, pelas palavras de endereço ("rua", "avenida", "apto 302"), com
// o número ou o nome da rua logo depois. O que não tem cara de endereço ("perto da padaria") segue como texto.

export type Veu = {
  /** O texto com as marcas no lugar do que é do cliente. */
  cobrir(texto: string): string;
  /** O mesmo em cada texto de um objeto ou lista (o retorno de uma ferramenta). */
  cobrirTudo<T>(valor: T): T;
  /** As marcas trocadas pelo que eram, em cada texto; a marca que a IA inventou some. */
  descobrir<T>(valor: T): T;
  /** "[nome]", se a plataforma mandou o nome. */
  readonly nome: string | null;
};

/** O que a IA precisa saber das marcas (vai junto da conversa). */
export const AVISO_DO_VEU =
  'Nesta conversa, o que está entre colchetes — [nome], [endereço 1], [telefone 1] — são dados do cliente que o sistema guardou. Para usar um deles (na resposta, no recado a quem entrega, no resumo), escreva a marca igual, com os colchetes: o sistema põe o dado certo no lugar. Nunca diga ao cliente que há uma marca nem que falta o dado. Sem a marca [nome], fale com ele sem usar nome: nunca escreva um nome que não está nesta conversa.';

const MARCA = /\[(nome|sobrenome|endere[çc]o|telefone|documento|e-?mail)(?:\s+(\d{1,3}))?\]/giu;
const semAcento = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Palavras que a plataforma manda no lugar do nome, ou que o texto usa o tempo todo: não são nome de ninguém. */
const NAO_E_NOME = new Set(['cliente', 'consumidor', 'usuario', 'ifood', 'loja', 'pedido', 'entregador', 'nome', 'endereco', 'telefone']);

/**
 * O NOME QUE A IA INVENTOU (G3 de 31/12/2026 e G5 de 01/01/2027): "Bom jantar, Ana!", "Pode deixar, Ana!" — e a cliente era a Fernanda.
 * Com o véu, a IA nunca lê o nome do cliente: o nome com que ela o chama e que não está em nada do que leu saiu dela. No lugar vai a
 * marca, que o Regem troca pelo nome certo; sem o nome da plataforma, a frase fica sem nome. Só no chamado ("…, Ana!" e "Entendi,
 * Ana."): o nome no meio da frase é assunto, e a palavra que está na conversa (o lanche, quem vai receber) fica.
 */
const NAO_E_CHAMADO = new Set([...NAO_E_NOME, ...'obrigado obrigada valeu abraco abracos tchau pessoal amigo amiga senhor senhora feliz bom boa ate sim nao claro certo pronto'.split(' ')]);
const CHAMADO_COM_EXCLAMACAO = /,[ \t]+(\p{Lu}\p{Ll}{2,})(?=[ \t]*!)/gu;
const CHAMADO_NA_ABERTURA =
  /(?<=(?<![\p{L}\p{N}])(?:[Oo]i|[Oo]l[áa]|[Pp]ode deixar|[Dd]e nada|[Oo]brigad[oa]|[Ee]ntend[io]|[Cc]laro|[Cc]erto|[Pp]ronto|[Pp]rontinho|[Aa]notado|[Pp]erfeito|[Cc]ombinado|[Ii]magina|[Ii]sso mesmo|[Ss]into muito|[Pp]oxa|[Dd]esculp[ae]|[Bb]o[am] [a-zç]{3,7})),[ \t]+(\p{Lu}\p{Ll}{2,})(?=[ \t]*(?:[.,:;?]|$))/gmu;
export function trocarONomeInventado(texto: string, lido: readonly unknown[], marca: string | null): string {
  const t = String(texto ?? '');
  const conhecidas = new Set(semAcento(lido.map((x) => String(x ?? '')).join(' ')).match(/\p{L}+/gu) ?? []);
  const trocar = (tudo: string, nome: string) => (conhecidas.has(semAcento(nome)) || NAO_E_CHAMADO.has(semAcento(nome)) ? tudo : marca ? `, ${marca}` : '');
  return t.replace(CHAMADO_COM_EXCLAMACAO, trocar).replace(CHAMADO_NA_ABERTURA, trocar);
}

const LOGRADOURO = new Set(
  'rua r avenida av travessa tv trav estrada estr rodovia rod alameda al praca beco viela ladeira servidao condominio cond conjunto loteamento vila bairro'.split(' '),
);
/** Escritas como abreviação, só valem com o ponto ("r. das Flores", "al. Santos"). */
const SO_COM_PONTO = new Set(['r', 'al', 'rod', 'trav', 'tv', 'estr', 'cond']);
const COMPLEMENTO = new Set('casa apto apt ap apartamento bloco bl quadra qd lote lt torre sala fundos sobrado'.split(' '));
const LIGACAO = new Set(['de', 'da', 'do', 'das', 'dos']);
const MESES = new Set('janeiro fevereiro marco abril maio junho julho agosto setembro outubro novembro dezembro'.split(' '));
/** Depois do número, dizem que ele é tempo, quantidade ou preço — não o número da casa. */
const MEDIDA = /^(min|minuto|minutos|h|hr|hrs|hora|horas|dia|dias|real|reais|vezes|x|km|metros|m|pedido|pedidos|lanche|lanches)$/;
/** A palavra que fecha o nome da rua: o que vem depois já é outra coisa. */
const FIM_DO_NOME = new Set(
  'e que mas o a os as um uma ta esta estao ja ainda agora aqui ali la cade meu minha seu sua nosso nossa com sem pra para por pelo pela faz ha quando chegou chega vem vai foi eu ele ela voces vc vcs nao sim so se atras tras cima baixo frente lado esquina errada certa mesma outra no na nos nas em ate perto'.split(
    ' ',
  ),
);

type Palavra = { texto: string; miolo: string; chave: string; de: number; ate: number };

function palavras(texto: string): Palavra[] {
  const r: Palavra[] = [];
  for (const m of texto.matchAll(/[^\s"]+/g)) {
    if (m[0].length > 60) continue; // não é palavra de endereço (e o texto do cliente não prende o servidor)
    const antes = /^[^\p{L}\p{N}[]*/u.exec(m[0])![0].length;
    const depois = /[^\p{L}\p{N}\]]*$/u.exec(m[0].slice(antes))![0].length;
    const miolo = m[0].slice(antes, m[0].length - depois);
    if (!miolo) continue;
    const de = m.index! + antes;
    r.push({ texto: m[0], miolo, chave: semAcento(miolo), de, ate: de + miolo.length });
  }
  return r;
}

/** O número da casa: "120", "120a", "nº120". */
const ehNumero = (p: Palavra | undefined) => !!p && /^(?:n[º°o]?\.?)?\d{1,6}[a-z]?$/i.test(p.miolo);
/** "nº", "número", "n." antes do número. */
const ehRotuloDoNumero = (p: Palavra | undefined) => !!p && /^(?:n|no|nº|n°|num|numero)$/.test(p.chave);
/** A palavra termina a frase (ou a parte dela, com vírgula). */
const fechaFrase = (p: Palavra) => /[.!?;:…]$/.test(p.texto) && !/^\p{L}{1,4}\.$/u.test(p.texto);
const temVirgula = (p: Palavra) => /[,)]$/.test(p.texto);

/** Os trechos de endereço: [de, ate] no texto, sem sobrepor. */
function enderecos(texto: string): Array<[number, number]> {
  const ps = palavras(texto);
  const trechos: Array<[number, number]> = [];
  /** Junta o "apto 302", "bloco B" que vem logo depois. Devolve o índice da última palavra do trecho. */
  const comComplemento = (fim: number): number => {
    let i = fim;
    while (ps[i + 1] && COMPLEMENTO.has(ps[i + 1].chave)) {
      const valor = ps[i + 2];
      if (valor && (ehNumero(valor) || /^[a-z]$/i.test(valor.miolo)) && !MEDIDA.test(ps[i + 3]?.chave ?? '')) i += 2;
      else if (ps[i + 1].chave === 'fundos') i += 1;
      else break;
    }
    return i;
  };
  for (let i = 0; i < ps.length; i++) {
    const p = ps[i];
    if (COMPLEMENTO.has(p.chave) && !fechaFrase(p)) {
      const fim = comComplemento(i - 1);
      if (fim > i) {
        trechos.push([p.de, ps[fim].ate]);
        i = fim;
      }
      continue;
    }
    if (!LOGRADOURO.has(p.chave) || (SO_COM_PONTO.has(p.chave) && !p.texto.includes(`${p.miolo}.`))) continue;
    if (temVirgula(p) || (fechaFrase(p) && !SO_COM_PONTO.has(p.chave))) continue;
    let fim = -1; // a última palavra do endereço
    let nome = 0; // quantas palavras de nome já entraram
    let comMaiuscula = false;
    let comLigacao = false;
    for (let j = i + 1; j < ps.length && nome < 7; j++) {
      const w = ps[j];
      const k = ehRotuloDoNumero(w) && ehNumero(ps[j + 1]) ? j + 1 : j;
      if (ehNumero(ps[k])) {
        // "rua 15 de novembro": o número é do nome da rua.
        if (ps[k + 1]?.chave === 'de' && MESES.has(ps[k + 2]?.chave ?? '')) {
          fim = k + 2;
          j = k + 2;
          nome += 3;
          if (fechaFrase(ps[j])) break;
          continue;
        }
        if (!MEDIDA.test(ps[k + 1]?.chave ?? '') && !/^[\d]+[:,%]\d/.test(ps[k].texto)) fim = k;
        break;
      }
      if (LIGACAO.has(w.chave)) {
        comLigacao = true;
        continue;
      }
      if (FIM_DO_NOME.has(w.chave) || COMPLEMENTO.has(w.chave) || !/^[\p{L}.'’ªº-]+$/u.test(w.miolo)) break;
      nome++;
      const maiuscula = /^\p{Lu}/u.test(w.miolo);
      if (nome === 1) comMaiuscula = maiuscula;
      // Sem número, o endereço é o nome da rua: as palavras com maiúscula, ou a primeira depois do "das".
      if (nome === 1 ? maiuscula || comLigacao : comMaiuscula && maiuscula) fim = j;
      if (fechaFrase(w)) break;
      if (temVirgula(w) && !ehNumero(ps[j + 1]) && !ehRotuloDoNumero(ps[j + 1])) break;
    }
    if (fim < 0) continue;
    fim = comComplemento(fim);
    trechos.push([p.de, ps[fim].ate]);
    i = fim;
  }
  return trechos;
}

const EMAIL = /(?<![\w.+-])[\w.+-]{1,64}@[\w-]{1,63}\.[\w.-]{1,120}/g;
const DOCUMENTO = /(?<!\d)(?:\d{3}\.\d{3}\.\d{3}-\d{2}|\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2})(?!\d)/g;
const CEP = /(?<![\d-])\d{5}-\d{3}(?![\d-])/g;
// Com DDD (e o 55), o celular sem DDD e o fixo com traço. O número do pedido (curto, ou os 19 da 99) não entra.
const TELEFONE = /(?<![\d.,-])(?:(?:\+?55[ .-]?)?\(?0?[1-9]\d\)?[ .-]?9?\d{4}[ .-]?\d{4}|9\d{4}[ .-]?\d{4}|\d{4}-\d{4})(?![\d-])/g;

export function veuDoCliente(nomeDaPlataforma: string | null | undefined): Veu {
  const guardado = new Map<string, string>(); // "endereço 1" → o texto do cliente
  const marcaDe = new Map<string, string>(); // tipo + texto → a marca já dada
  const conta = new Map<string, number>();
  const marcar = (tipo: string, texto: string): string => {
    const chave = `${tipo}|${semAcento(texto)}`;
    const ja = marcaDe.get(chave);
    if (ja) return ja;
    const n = (conta.get(tipo) ?? 0) + 1;
    conta.set(tipo, n);
    const marca = `[${tipo} ${n}]`;
    marcaDe.set(chave, marca);
    guardado.set(`${semAcento(tipo)} ${n}`, texto);
    return marca;
  };

  const partes = String(nomeDaPlataforma ?? '')
    .trim()
    .split(/\s+/)
    .filter((p) => /^\p{L}[\p{L}.'’-]+$/u.test(p) && !NAO_E_NOME.has(semAcento(p)));
  const primeiro = partes[0] ? partes[0].charAt(0).toLocaleUpperCase('pt-BR') + partes[0].slice(1).toLocaleLowerCase('pt-BR') : null;
  if (primeiro) guardado.set('nome', primeiro);
  const comoPalavra = (t: string) => new RegExp(`(?<![\\p{L}\\p{N}[])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}\\]])`, 'giu');
  const doNome = primeiro ? comoPalavra(partes[0]) : null;
  const doSobrenome = partes.slice(1).filter((p) => p.length >= 4).map(comoPalavra);

  const cobrir = (texto: string): string => {
    let t = String(texto ?? '');
    if (!t) return t;
    t = t.replace(EMAIL, (m) => marcar('e-mail', m));
    t = t.replace(DOCUMENTO, (m) => marcar('documento', m));
    t = t.replace(CEP, (m) => marcar('endereço', m));
    t = t.replace(TELEFONE, (m) => marcar('telefone', m));
    for (const [de, ate] of enderecos(t).reverse()) t = t.slice(0, de) + marcar('endereço', t.slice(de, ate)) + t.slice(ate);
    if (doNome) t = t.replace(doNome, '[nome]');
    for (const s of doSobrenome) t = t.replace(s, (m) => marcar('sobrenome', m));
    return t;
  };
  const descobrirTexto = (texto: string): string =>
    texto.includes('[')
      ? texto.replace(MARCA, (_m, tipo: string, n: string | undefined) => {
          const t = semAcento(tipo).replace('email', 'e-mail');
          const dado = guardado.get(n ? `${t} ${Number(n)}` : t) ?? (n ? undefined : guardado.get(`${t} 1`));
          // Uma marca pode guardar outra dentro (o endereço com um telefone no meio).
          return dado == null ? '' : dado.includes('[') ? descobrirTexto(dado) : dado;
        })
      : texto;
  const emTudo = (v: unknown, f: (t: string) => string): unknown => {
    if (typeof v === 'string') return f(v);
    if (Array.isArray(v)) return v.map((x) => emTudo(x, f));
    if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype)
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, emTudo(x, f)]));
    return v;
  };

  return {
    cobrir,
    cobrirTudo: (v) => emTudo(v, cobrir) as typeof v,
    descobrir: (v) => emTudo(v, descobrirTexto) as typeof v,
    nome: primeiro ? '[nome]' : null,
  };
}
