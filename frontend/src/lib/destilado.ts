// A BEBIDA DESTILADA (CF-12 de "Compras e fornecedores", mig 635; protótipo `mockups/regem-compras-e-fornecedores.html`, "A bebida destilada"): o que
// as portas `/estoque/destilados` devolvem e as regras puras das duas telas — a entrada (o pedido e a nota avulsa) e a bebida separada para
// conferência. Quem trava é o servidor (`backend/src/common/destilado.ts`), na nuvem e no servidor da loja: a tela só diz antes o que ele vai dizer.
// A nota mostra de onde a bebida veio. Não diz que ela é boa, e nenhum texto daqui diz. O `npm run check:compras-entrega` compara com o servidor.
import { cnpjComMascara, cnpjLimpo, cnpjValido, cpfValido } from './br';
import { canaisPausados, destinosDoTodos, pausaNoRegem, type CanalDeFora, type CanalDoTodos } from './catalogo-gestao';
import { emLista, reaisDe } from './compras-prontas';
import { chaveUnidade } from './conversao-unidade';
import { chaveEmGrupos, FORMA_DA_CHAVE, limparChave } from './notas-compra';

// ─── O que a porta devolve ───────────────────────────────────────────────────

export type PessoaDaEquipe = { id: string; nome: string };
export type ProvaGuardada = { chave: string; lote: string; fotoLacre: string; fotoRotulo: string; pessoas: [string, string] };
export type LinhaDoDestilado = {
  linhaId: string;
  itemId: string;
  nome: string;
  unidade: string;
  quantidade: number;
  /** Os dois só vêm para quem vê valores em R$. */
  custo: number | null;
  anterior: { dia: string; custo: number } | null;
  /** O recebimento foi desfeito: a prova guardada volta preenchida, para conferir. */
  prova: ProvaGuardada | null;
};
export type VendedorDoDocumento = { nome: string; cnpj: string | null; jaVendeu: boolean };
export type EntradaDoDestilado = {
  /** Quem está logado, quando é da equipe da loja: é a primeira das duas pessoas. */
  eu: string | null;
  pessoas: PessoaDaEquipe[];
  vendedor: VendedorDoDocumento | null;
  linhas: LinhaDoDestilado[];
};

export type EntradaDaSuspeita = {
  id: string;
  dia: string;
  hora: string;
  em: string;
  quantidade: number;
  nota: string | null;
  chave: string;
  lote: string;
  fotoLacre: string;
  fotoRotulo: string;
  pessoas: string[];
  recebeu: string | null;
  vendedor: string | null;
};
export type DrinqueDaSuspeita = {
  id: string;
  nome: string;
  codigo: string | null;
  disponivelBalcao: boolean;
  disponivelCardapio: boolean;
  canaisPausados: string[];
  noIfood: boolean;
  na99: boolean;
  pausadoEstoque: boolean;
  permiteNegativo: boolean;
};
export type SuspeitaDoDestilado = {
  produto: { id: string; nome: string; unidade: string };
  saldo: number;
  /** As últimas, da mais nova para a mais antiga. */
  entradas: EntradaDaSuspeita[];
  escolhida: string | null;
  vendido: { porDia: { dia: string; quantidade: number }[]; total: number };
  drinques: DrinqueDaSuspeita[];
  /** A opção que soma a bebida a um prato: a pausa dela é em Gestão do catálogo › Complementos. */
  complementos: string[];
};

// ─── Quantidade com a medida ao lado ─────────────────────────────────────────

/** Até três casas; o que é menor que isso sai com três algarismos, nunca como "0". */
function numeroLegivel(n: number): string {
  const curto = n.toLocaleString('pt-BR', { maximumFractionDigits: 3 });
  return n !== 0 && /^-?0$/.test(curto) ? n.toLocaleString('pt-BR', { maximumSignificantDigits: 3 }) : curto;
}
/** "6 garrafas", "1 garrafa", "0,75 litro", "6 UN": a mesma escrita do servidor (`quanto`). Só a primeira palavra vai para o plural. */
export function comMedida(n: number, unidade: string): string {
  const u = unidade.trim();
  const [, nome, resto] = /^(\S*)([\s\S]*)$/.exec(u) as RegExpExecArray;
  const valor = numeroLegivel(n);
  if ((n !== 0 && Math.abs(n) < 2) || nome.length < 4 || ['kg', 'ml'].includes(chaveUnidade(nome)) || /s$/i.test(nome)) return `${valor} ${u}`.trim();
  const plural = /ão$/i.test(nome)
    ? `${nome.slice(0, -2)}ões`
    : /il$/i.test(nome)
      ? `${nome.slice(0, -1)}s`
      : /[rz]$/i.test(nome)
        ? `${nome}es`
        : /m$/i.test(nome)
          ? `${nome.slice(0, -1)}ns`
          : `${nome}s`;
  return `${valor} ${plural}${resto}`;
}
const dataInteira = (dia: string): string => `${dia.slice(8, 10)}/${dia.slice(5, 7)}/${dia.slice(0, 4)}`;

// ─── A chave da nota ─────────────────────────────────────────────────────────

export const NUMEROS_DA_CHAVE = 44;
/** A chave começa em número: a letra colada na frente ("NFe", "Chave de acesso:") não é dela. As de dentro ficam, sempre. */
const semOPrefixo = (t: string): string => limparChave(t).replace(/^[A-Z]+/, '');
/** E termina em número. É a limpeza da porta, e o que vai para ela. */
const chaveLimpa = (t: string): string => semOPrefixo(t).replace(/[A-Z]+$/, '');
/** O que se digita, cola ou fotografa, de quatro em quatro, como na nota. A letra do fim fica: quem digita ainda está no meio do CNPJ. */
export const chaveNoCampo = (t: string): string => chaveEmGrupos(semOPrefixo(t).slice(0, NUMEROS_DA_CHAVE));
export const quantosNumeros = (t: string): string => `${Math.min(semOPrefixo(t).length, NUMEROS_DA_CHAVE)} de ${NUMEROS_DA_CHAVE}`;
/** A que já tem letra abre com o teclado de letras. */
export const chaveTemLetras = (t: string): boolean => /[A-Z]/.test(semOPrefixo(t));

export type ErroNaChave = 'tamanho' | 'digito' | 'modelo';
/** Nota de compra e cupom fiscal: os dois documentos com que uma bebida chega. */
const MODELOS = ['55', '65'];
/** O último número confere as outras 43 posições (módulo 11, pesos 2 a 9 da direita para a esquerda; cada uma vale o código ASCII menos 48). Vale sem internet. */
function numeroQueConfere(base: string): number {
  let soma = 0;
  let peso = 2;
  for (let i = base.length - 1; i >= 0; i--) {
    soma += (base.charCodeAt(i) - 48) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const resto = soma % 11;
  return resto < 2 ? 0 : 11 - resto;
}
/** Quem emitiu mora dentro da própria chave: o CNPJ ou, na do produtor rural pessoa física, o CPF com três zeros na frente. */
function documentoDaChave(chave: string): 'cnpj' | 'cpf' | null {
  const doc = chave.slice(6, 20);
  if (cnpjValido(doc)) return 'cnpj';
  return /^000\d{11}$/.test(doc) && cpfValido(doc.slice(3)) ? 'cpf' : null;
}
export function erroNaChave(t: string): ErroNaChave | null {
  const c = chaveLimpa(t);
  if (c.length !== NUMEROS_DA_CHAVE) return 'tamanho';
  if (!FORMA_DA_CHAVE.test(c) || numeroQueConfere(c.slice(0, 43)) !== Number(c[43]) || !documentoDaChave(c)) return 'digito';
  return MODELOS.includes(c.slice(20, 22)) ? null : 'modelo';
}
/** Com as 44 posições escritas, é hora de dizer que ela não confere. Antes, a pessoa ainda está no meio. */
export const erroNoCampo = (t: string): ErroNaChave | null => (semOPrefixo(t).length < NUMEROS_DA_CHAVE ? null : erroNaChave(t));
/** O que a câmera leu: o código de barras da nota é a própria chave, e o QR Code do cupom a leva dentro do endereço. Nulo: não é uma chave que confere. */
export function chaveDoQueACameraLeu(texto: string): string | null {
  const noEndereco = /(?:[?&]p=|chNFe=)([0-9A-Z]{44})(?![0-9A-Z])/i.exec(texto);
  const chave = noEndereco ? noEndereco[1] : texto;
  return erroNaChave(chave) ? null : chaveNoCampo(chave);
}
export const TEXTO_DO_ERRO_NA_CHAVE: Readonly<Record<ErroNaChave, string>> = {
  tamanho: 'A chave da nota tem 44 números. Se o CNPJ de quem vendeu tem letras, elas entram também. Confira se faltou ou sobrou algum.',
  digito: 'A chave não confere. Leia de novo os 44 números embaixo do código de barras.',
  modelo: 'Esta chave não é de uma nota de compra. Use a da nota que veio com a bebida.',
};

/** De quem a linha veio, como a tela sabe agora. `cnpj` e `jaVendeu` ausentes: a pessoa trocou o fornecedor, e ninguém leu isso dele. */
export type VendedorDaLinha = { nome: string; cnpj?: string | null; jaVendeu?: boolean };

/** Quem emitiu, tirado da chave e comparado com o cadastro. `cnpj` nulo: a nota é de uma pessoa física. `mesmo` nulo: não há com o que comparar. */
export function quemEmitiu(chave: string, vendedor: VendedorDaLinha | null): { cnpj: string | null; mesmo: boolean | null; frase: string } {
  const limpa = chaveLimpa(chave);
  const doc = limpa.slice(6, 20);
  const doCadastro = vendedor?.cnpj ? cnpjLimpo(vendedor.cnpj) : null;
  if (documentoDaChave(limpa) === 'cpf')
    return { cnpj: null, mesmo: doCadastro ? false : null, frase: 'Quem emitiu usou um CPF, e não um CNPJ. Confirme com o vendedor antes de dar entrada.' };
  const cnpj = cnpjComMascara(doc);
  if (!vendedor) return { cnpj, mesmo: null, frase: `Quem emitiu tem o CNPJ ${cnpj}. Este recebimento está sem fornecedor.` };
  if (!doCadastro) return { cnpj, mesmo: null, frase: `Quem emitiu tem o CNPJ ${cnpj}. O cadastro de ${vendedor.nome} não tem CNPJ para comparar.` };
  return doCadastro === doc
    ? { cnpj, mesmo: true, frase: `Quem emitiu tem o CNPJ ${cnpj}, o mesmo de ${vendedor.nome} no cadastro.` }
    : { cnpj, mesmo: false, frase: `Quem emitiu tem o CNPJ ${cnpj}, e o de ${vendedor.nome} no cadastro é ${cnpjComMascara(vendedor.cnpj)}. Confirme com o vendedor antes de dar entrada.` };
}

// ─── A prova de cada linha ───────────────────────────────────────────────────

export const LOTE_MAXIMO = 60;
export type CamposDaProva = { chave: string; fotoLacre: string; fotoRotulo: string; lote: string; pessoas: [string, string] };
export type FaltaNaProva = 'lacre' | 'rotulo' | 'lote' | 'pessoas';

/** Os campos ao abrir: a prova guardada de antes, ou em branco com quem está logado na primeira pessoa. Quem saiu da equipe não volta escolhido. */
export function provaDeInicio(l: Pick<LinhaDoDestilado, 'prova'>, e: Pick<EntradaDoDestilado, 'eu' | 'pessoas'>): CamposDaProva {
  const daEquipe = (id: string): string => (e.pessoas.some((p) => p.id === id) ? id : '');
  if (!l.prova) return { chave: '', fotoLacre: '', fotoRotulo: '', lote: '', pessoas: [e.eu ?? '', ''] };
  const { chave, fotoLacre, fotoRotulo, lote, pessoas } = l.prova;
  return { chave: chaveNoCampo(chave), fotoLacre, fotoRotulo, lote, pessoas: [daEquipe(pessoas[0]), daEquipe(pessoas[1])] };
}

/** O que falta mostrar depois da chave, na ordem do servidor. A mesma foto não serve para o lacre e para o rótulo. */
export function faltaNaProva(c: CamposDaProva): FaltaNaProva[] {
  return [
    ...(c.fotoLacre ? [] : (['lacre'] as const)),
    ...(c.fotoRotulo && c.fotoRotulo !== c.fotoLacre ? [] : (['rotulo'] as const)),
    ...(c.lote.trim() ? [] : (['lote'] as const)),
    ...(new Set(c.pessoas.filter(Boolean)).size === 2 ? [] : (['pessoas'] as const)),
  ];
}
const NOME_DA_FALTA: Readonly<Record<FaltaNaProva, string>> = {
  lacre: 'a foto do lacre',
  rotulo: 'a foto do rótulo com o lote',
  lote: 'o número do lote',
  pessoas: 'as duas pessoas que abriram a caixa',
};
export const textoDoQueFalta = (falta: readonly FaltaNaProva[]): string => emLista(falta.map((f) => NOME_DA_FALTA[f]));

/** Por que esta linha ainda não entra. Nulo: está pronta. É a recusa do servidor, dita antes de confirmar. */
export function porQueNaoEntra(nome: string, c: CamposDaProva | undefined): string | null {
  if (!c || !chaveLimpa(c.chave)) return `"${nome}" é destilado e só entra no estoque com a chave de 44 números da nota.`;
  const erro = erroNaChave(c.chave);
  if (erro) return `"${nome}": ${TEXTO_DO_ERRO_NA_CHAVE[erro].charAt(0).toLowerCase()}${TEXTO_DO_ERRO_NA_CHAVE[erro].slice(1)}`;
  const falta = faltaNaProva(c);
  return falta.length ? `"${nome}": falta ${textoDoQueFalta(falta)}.` : null;
}

/** A prova como a porta do recebimento a lê (`ProvaDoDestiladoDto`). */
export const corpoDaProva = (c: CamposDaProva) => ({
  chave: chaveLimpa(c.chave), fotoLacre: c.fotoLacre, fotoRotulo: c.fotoRotulo, lote: c.lote.trim(), pessoas: [c.pessoas[0], c.pessoas[1]],
});
export type CorpoDaProva = ReturnType<typeof corpoDaProva>;
/** Cada bebida da nota avulsa, no "Confirmar" (`DestiladoDaNotaDto`): a prova dela, ou que volta ao vendedor. */
export type CorpoDoDestilado = { linhaId: string } & (CorpoDaProva | { devolver: true; chave?: string });
/** A chave que já conferia vai com a que volta: ela diz que uma nota cobrou a bebida, e a loja tem o que acertar com o vendedor. */
export const corpoDaNota = (linhas: readonly Pick<LinhaDoDestilado, 'linhaId'>[], provas: Readonly<Record<string, CamposDaProva>>, devolvidas: readonly string[]): CorpoDoDestilado[] =>
  linhas.map(({ linhaId }) => {
    const c = provas[linhaId];
    if (!devolvidas.includes(linhaId)) return { linhaId, ...corpoDaProva(c) };
    return { linhaId, devolver: true, ...(erroNaChave(c.chave) ? {} : { chave: chaveLimpa(c.chave) }) };
  });

/**
 * Uma nota costuma trazer mais de uma bebida: a chave conferida e as duas pessoas de uma linha passam às outras do mesmo fornecedor (`irmas`) que
 * ainda estão em branco. A foto e o lote são de cada uma.
 */
export function mudarAProva(provas: Readonly<Record<string, CamposDaProva>>, linhaId: string, novo: Partial<CamposDaProva>, irmas: readonly string[] = []): Record<string, CamposDaProva> {
  const depois: Record<string, CamposDaProva> = { ...provas, [linhaId]: { ...provas[linhaId], ...novo } };
  const chave = novo.chave !== undefined && !erroNaChave(novo.chave) ? novo.chave : null;
  const pessoas = novo.pessoas?.every(Boolean) ? novo.pessoas : null;
  for (const id of irmas) {
    const c = provas[id];
    if (!c || id === linhaId) continue;
    depois[id] = { ...c, ...(chave && !chaveLimpa(c.chave) ? { chave } : {}), ...(pessoas && !c.pessoas[1] ? { pessoas } : {}) };
  }
  return depois;
}

// ─── De onde ela veio ────────────────────────────────────────────────────────

/** Em pontos por cento. A partir daqui o preço caiu demais para passar sem um olhar: é a mesma folga de "Barato demais" em Estoque › Preços. */
export const QUEDA_QUE_CHAMA = -30;
export type SinalDaOrigem = { rotulo: string; valor: string; apoio: string | null; alerta: boolean };
/** O preço contra o da última nota, quem vendeu e o CNPJ dele. Sem a chave, é o que se tem para olhar. */
export function sinaisDaOrigem(l: Pick<LinhaDoDestilado, 'unidade' | 'anterior'> & { custo: number | null }, v: VendedorDaLinha | null): SinalDaOrigem[] {
  const sinais: SinalDaOrigem[] = [];
  if (l.anterior && l.custo !== null) {
    const { dia, custo } = l.anterior;
    const mudou = custo > 0 ? Math.round((l.custo / custo - 1) * 100) : 0;
    const quanto = mudou === 0 ? 'Como na' : `${Math.abs(mudou)}% a ${mudou < 0 ? 'menos' : 'mais'} que na`;
    sinais.push({
      rotulo: l.unidade ? `Preço por ${l.unidade}` : 'Preço',
      valor: reaisDe(Math.round(l.custo * 100)),
      apoio: `${quanto} nota de ${dataInteira(dia)}: lá foram ${reaisDe(Math.round(custo * 100))}`,
      alerta: mudou <= QUEDA_QUE_CHAMA,
    });
  }
  if (!v) return [...sinais, { rotulo: 'Vendedor', valor: 'Não informado', apoio: null, alerta: true }];
  sinais.push({ rotulo: 'Vendedor', valor: v.nome, apoio: v.jaVendeu === undefined ? null : v.jaVendeu ? 'Já vendeu para você' : 'Nunca vendeu para você', alerta: v.jaVendeu === false });
  if (v.cnpj !== undefined) sinais.push({ rotulo: 'CNPJ no cadastro', valor: v.cnpj ? cnpjComMascara(v.cnpj) : 'Não informou', apoio: null, alerta: !v.cnpj });
  return sinais;
}

/** Só copiado: o Regem não escreve para contato que ninguém conferiu. */
export const textoDePedirANota = (n: number, unidade: string, nome: string): string =>
  `Olá. Recebemos ${comMedida(n, unidade)} de ${nome} sem a nota. Pode mandar o arquivo ou a chave de 44 números? Sem ela, não damos entrada, e a mercadoria fica separada para devolução.`;

// ─── A bebida separada para conferência ──────────────────────────────────────

/** A orientação oficial que os quatro passos seguem. */
export const FONTE_DA_SUSPEITA = {
  nome: 'Ministério da Justiça, orientação da Senacon a quem vende bebida',
  url: 'https://www.gov.br/mj/pt-br/assuntos/noticias/senacon-orienta-combate-a-venda-de-bebidas-adulteradas-com-metanol-e-reforca-medidas-de-protecao',
} as const;

const ONDE: Readonly<Record<CanalDoTodos, string>> = { regem: 'no Regem', ifood: 'no iFood', '99food': 'na 99', gogem: 'no totem', regemboard: 'na TV' };
export type PlanoDaPausa = {
  /** O corpo de `POST /produtos/pausar-varios`: só o que muda. */
  produtos: { id: string; canais: CanalDoTodos[] }[];
  linhas: { id: string; nome: string; onde: string }[];
  jaPausados: string[];
  /** Os canais que não deu para ler agora: com um destes, a pausa espera (INT-R1-60). */
  faltam: CanalDeFora[];
};
/** O que o "Pausar" vai fazer, produto por produto, antes de fazer. */
export function planoDaPausa(drinques: readonly DrinqueDaSuspeita[], ligados: Parameters<typeof destinosDoTodos>[1]): PlanoDaPausa {
  const plano: PlanoDaPausa = { produtos: [], linhas: [], jaPausados: [], faltam: [] };
  for (const d of drinques) {
    const { canais, faltam } = destinosDoTodos(d, ligados);
    for (const f of faltam) if (!plano.faltam.includes(f)) plano.faltam.push(f);
    const pausados = canaisPausados(d);
    const mudam = canais.filter((c) => (c === 'regem' ? !pausaNoRegem(d).pausado : !pausados.includes(c)));
    if (!mudam.length) {
      if (!faltam.length) plano.jaPausados.push(d.nome);
      continue;
    }
    plano.produtos.push({ id: d.id, canais: mudam });
    plano.linhas.push({ id: d.id, nome: d.nome, onde: emLista(mudam.map((c) => ONDE[c])) });
  }
  return plano;
}
export const quantosProdutos = (n: number): string => `${n} ${n === 1 ? 'produto' : 'produtos'}`;
const NOME_DO_CANAL: Readonly<Record<CanalDeFora, string>> = { ifood: 'o iFood', '99food': 'a 99', gogem: 'o totem', regemboard: 'a TV' };
export const canaisSemLeitura = (faltam: readonly CanalDeFora[]): string => emLista(faltam.map((c) => NOME_DO_CANAL[c]));

// ─── A marca em Estoque › Produtos ───────────────────────────────────────────

export type MarcaDoDestilado = 'sim' | 'nao' | null;
/** A pergunta só faz sentido na bebida com álcool. Se o álcool deixa de ser "sim", a marca sai junto: é a regra do servidor. */
export const destiladoDepoisDoAlcool = (alcool: 'sim' | 'nao' | null, destilado: MarcaDoDestilado): MarcaDoDestilado => (alcool === 'sim' ? destilado : null);
