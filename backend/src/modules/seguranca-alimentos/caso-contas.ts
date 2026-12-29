import { somarDias } from '../../common/data';
import { MINUTOS_ATE_O_SEGUINTE, QUEM_CHAMA, type QuemChama } from '../../common/passou-mal';
import { diasEntre } from '../../common/regras-escala';
import {
  casarComAsHoras,
  type DiasDiferentes,
  grau,
  horaDe,
  horasDeMedir,
  JANELA_DA_HORA_MS,
  type Medida,
  type RelogioDaLoja,
  type VersaoDaRotina,
  VIRADA_DO_TURNO_MIN,
} from '../cozinha/cozinha-contas';
import { diaCurto, diaInteiro, plural } from '../cozinha/cozinha-textos';
import { nomeDoEstadoDaNorma, NUMEROS_DA_REGRA, numeroQueValeOuVem } from '../cozinha/regras-da-cozinha';
import { chaveDePessoa } from '../dados-da-loja/a-pessoa';
import { chaveDoProduto } from './anvisa-csv';
import { junta } from './equipe-contas';

// O CLIENTE QUE ESCREVEU "PASSEI MAL" (fase S4 da "Segurança dos alimentos", SA-12 e SA-13; protótipo, aba "Quando dá problema"). Sem
// banco: quantas pessoas são, o que fazer agora, o que o Regem juntou, o texto da resposta. A mesma conta no painel, no PDF e no Mister.
//
// O QUE NINGUÉM ESCREVE, NEM O REGEM: que foi ou que não foi a comida, oferta de dinheiro ou de prêmio, conselho de remédio. O que o Regem
// não sabe sai escrito como não sabido: ninguém pode ler um silêncio como "estava tudo certo".
//
// O ROBÔ NÃO MUDA: quem reconhece a fala, chama a equipe e sai da conversa é o atendente, como sempre. Aqui é o que a loja faz depois.

// ─── Quantas pessoas ─────────────────────────────────────────────────────────

export interface ItemDoPedido {
  nome: string;
  quantidade: number;
  /** O produto e, no combo, as partes dele. Vazio: o item do canal que não casou com o cadastro, comparado pelo nome. */
  produtos: readonly string[];
}
export interface PedidoDoCaso {
  id: string;
  numero: string;
  canal: string | null;
  dia: string;
  hora: string;
  itens: readonly ItemDoPedido[];
  /** Por que pode não ser este o pedido. Nula ou ausente: foi o caso que disse qual é. */
  duvida?: string | null;
}
/** Um caso com o sinal "passou mal". */
export interface Relato {
  chamadoId: string;
  telefone: string | null;
  em: number;
  dia: string;
  hora: string;
  pedido: PedidoDoCaso | null;
}

/** Até quantos dias entre um pedido e outro. */
export const DIAS_DO_SURTO = 3;
/** De quantas pessoas em diante é surto: o número da regra. */
export const PESSOAS_DO_SURTO: number = NUMEROS_DA_REGRA.surto_pessoas[0].valor;

const deQuem = (r: Relato): string[] => {
  const tel = chaveDePessoa(r.telefone);
  return [...(tel ? [`tel:${tel}`] : []), ...(r.pedido ? [`ped:${r.pedido.id}`] : [])];
};
/**
 * O mesmo telefone ou o mesmo pedido é a mesma pessoa, mesmo escrevendo duas vezes ou por dois canais. O número que é de muitos (a central
 * do iFood) não junta ninguém: dois clientes do aplicativo virariam uma pessoa só, e o surto não apareceria.
 */
export const mesmaPessoa = (a: Relato, b: Relato): boolean => a.chamadoId === b.chamadoId || deQuem(a).some((x) => deQuem(b).includes(x));
function quantasPessoas(relatos: readonly Relato[]): number {
  const vistas: Relato[] = [];
  for (const r of relatos) if (!vistas.some((v) => mesmaPessoa(v, r))) vistas.push(r);
  return vistas.length;
}

const chavesDoItem = (i: ItemDoPedido): string[] => [...i.produtos, `nome:${chaveDoProduto(i.nome)}`];
/** O que os dois pedidos têm em comum, pelo nome que está no primeiro. */
export const emComum = (a: PedidoDoCaso, b: PedidoDoCaso): string[] => {
  const doOutro = new Set(b.itens.flatMap(chavesDoItem));
  return [...new Set(a.itens.filter((i) => chavesDoItem(i).some((c) => doOutro.has(c))).map((i) => i.nome))];
};

/** Quantas das outras vendas levaram cada item, e quantas levaram algum. Cada venda conta uma vez, e o combo conta pelas partes dele. */
export function outrosComOMesmo(meus: readonly ItemDoPedido[], outras: readonly (readonly ItemDoPedido[])[]): { itens: { nome: string; pedidos: number }[]; total: number } {
  const delas = outras.map((itens) => new Set(itens.flatMap(chavesDoItem)));
  const porNome = new Map<string, string[]>();
  for (const i of meus) porNome.set(i.nome, [...(porNome.get(i.nome) ?? []), ...chavesDoItem(i)]);
  const com = (chaves: readonly string[]): number => delas.filter((d) => chaves.some((c) => d.has(c))).length;
  return { itens: [...porNome].map(([nome, chaves]) => ({ nome, pedidos: com(chaves) })), total: com([...porNome.values()].flat()) };
}

export interface Surto {
  /** Quantas pessoas, pelo menos, passaram mal depois da mesma comida. */
  pessoas: number;
  /** O que os pedidos têm em comum. */
  itens: string[];
  /** Os outros casos com um item em comum. */
  juntos: Relato[];
  /** Outra pessoa que passou mal nestes dias, e o Regem não sabe se comeu a mesma coisa. */
  semSaber: Relato[];
}
/** `maisDeUma`: quem leu a conversa disse que ela fala de mais de uma pessoa ("eu e a minha filha"). */
export function surtoDe(deste: Relato, relatos: readonly Relato[], maisDeUma: boolean): Surto {
  const outros = relatos.filter((r) => !mesmaPessoa(deste, r));
  const meu = deste.pedido;
  const juntos = meu ? outros.filter((r) => r.pedido && Math.abs(diasEntre(meu.dia, r.pedido.dia)) <= DIAS_DO_SURTO && emComum(meu, r.pedido).length > 0) : [];
  const semSaber = outros.filter((r) => (!meu || !r.pedido) && Math.abs(diasEntre(deste.dia, r.dia)) <= DIAS_DO_SURTO);
  return {
    pessoas: 1 + Math.max(quantasPessoas(juntos), maisDeUma ? 1 : 0),
    itens: meu ? [...new Set(juntos.flatMap((r) => emComum(meu, r.pedido as PedidoDoCaso)))] : [],
    juntos,
    semSaber,
  };
}
export const ehSurto = (s: Pick<Surto, 'pessoas'>): boolean => s.pessoas >= PESSOAS_DO_SURTO;

// ─── A faixa do alto ─────────────────────────────────────────────────────────

export interface Faixa {
  tom: 'crit' | 'warn' | 'ok';
  titulo: string;
  texto: string;
}
const POR_EXTENSO = ['Nenhuma', 'Uma', 'Duas', 'Três', 'Quatro', 'Cinco', 'Seis', 'Sete', 'Oito', 'Nove', 'Dez'];
/** "Duas pessoas", "12 pessoas". */
export const pessoasDitas = (n: number): string => `${POR_EXTENSO[n] ?? n} ${n === 1 ? 'pessoa' : 'pessoas'}`;
/** A regra do estado sobre avisar a Vigilância, numa frase. Vazia onde a tabela não tem essa regra. */
export function fraseDaVigilancia(uf: string | null, hoje: string): string {
  const r = numeroQueValeOuVem('surto_avisar', uf, hoje);
  if (!r || !r.norma.uf) return '';
  const onde = nomeDoEstadoDaNorma(r.norma.uf);
  return r.comeca ? `Em ${onde}, avisar passa a ser obrigação da loja em ${diaCurto(r.comeca.dia)}.` : `Em ${onde}, avisar é obrigação da loja.`;
}

export interface QuemFoiChamado {
  nomes: readonly string[];
  hora: string;
}
export function faixaDoCaso(p: { surto: Surto; roboSaiu: string; chamados: QuemFoiChamado | null; uf: string | null; hoje: string }): Faixa {
  if (ehSurto(p.surto)) {
    const n = p.surto.pessoas;
    const texto = ['Pare o prato, separe o que sobrou e avise a Vigilância agora.', fraseDaVigilancia(p.uf, p.hoje)].filter(Boolean).join(' ');
    return { tom: 'crit', titulo: `${pessoasDitas(n)}: trate como surto`, texto };
  }
  const quem = p.chamados?.nomes.length ? `O aviso foi para ${junta(p.chamados.nomes)} ${p.chamados.hora === p.roboSaiu ? 'na mesma hora' : `às ${p.chamados.hora}`}.` : 'O aviso ainda não foi para ninguém: veja quem é chamado, nos ajustes.';
  const outra = p.surto.semSaber.length ? ` Outra pessoa também escreveu que passou mal, e eu não sei se comeram a mesma coisa. Confira.` : '';
  return { tom: 'crit', titulo: 'Um cliente escreveu que passou mal', texto: `O robô saiu da conversa às ${p.roboSaiu}. ${quem}${outra}` };
}

// ─── O que fazer agora ───────────────────────────────────────────────────────

export const PASSOS_DO_CASO = ['responder', 'tirar', 'separar', 'guardar', 'vigilancia'] as const;
export type PassoDoCaso = (typeof PASSOS_DO_CASO)[number];
/** Os que a pessoa marca com um toque. O "tirar" sai do que está fora de venda, e o "guardar" é do Regem. */
export const PASSOS_MARCADOS = ['responder', 'separar', 'vigilancia'] as const;
export type PassoMarcado = (typeof PASSOS_MARCADOS)[number];

export interface SituacaoDoCaso {
  aberto: boolean;
  surto: Surto;
  /** "Marina, às 10:45". */
  feitos: Partial<Record<PassoMarcado, string>>;
  temPedido: boolean;
  /** Os pratos deste pedido que já estão fora de venda na loja. */
  foraDeVenda: readonly string[];
  /** Os ingredientes do pedido com a entrega conhecida. */
  separar: readonly { nome: string; recebido: string | null }[];
  vigilancia: { cidade: string | null; telefone: string | null };
}
export interface PassoNaTela {
  passo: PassoDoCaso;
  titulo: string;
  texto: string;
  /** Quem fez e quando; nulo enquanto ninguém marcou. */
  feito: string | null;
  /** É o primeiro a fazer agora. */
  primeiro: boolean;
}
const SEPARAR_NO_MAXIMO = 4;
const daCidade = (cidade: string | null): string => `da Vigilância da sua cidade${cidade ? ` (${cidade})` : ''}`;

export function oQueFazer(s: SituacaoDoCaso): PassoNaTela[] {
  const surto = ehSurto(s.surto);
  const separar = s.separar.slice(0, SEPARAR_NO_MAXIMO).map((x) => (x.recebido ? `${x.nome} de ${diaCurto(x.recebido)}` : x.nome));
  const vigilancia = s.vigilancia.telefone
    ? surto
      ? 'Ligue agora. Eu não falo por você.'
      : 'Com uma pessoa só, a decisão é sua. O telefone é o da cidade.'
    : `${surto ? 'Avise agora. Eu não falo por você.' : 'Com uma pessoa só, a decisão é sua.'} Eu ainda não tenho o telefone ${daCidade(s.vigilancia.cidade)}: procure no site da prefeitura.`;
  const passos: Record<PassoDoCaso, Omit<PassoNaTela, 'passo' | 'primeiro'>> = {
    responder: { titulo: 'Falar com o cliente', texto: 'O texto está pronto. Ele não diz que foi nem que não foi a comida.', feito: s.feitos.responder ?? null },
    tirar: {
      titulo: 'Tirar o prato de venda',
      texto: s.foraDeVenda.length
        ? `${junta(s.foraDeVenda)}: fora de venda. Voltar pede o PIN.`
        : s.temPedido
          ? 'Sai de todos os canais que o Regem controla, com um toque. Voltar pede o PIN.'
          : 'Eu não sei o que o cliente comeu. Quando ele disser, escolha o prato.',
      feito: s.foraDeVenda.length ? 'Feito' : null,
    },
    separar: {
      titulo: 'Separar o que sobrou',
      texto: `${separar.length ? junta(separar) : 'O que sobrou dos ingredientes deste prato'}. Etiqueta "NÃO USAR".`,
      feito: s.feitos.separar ?? null,
    },
    guardar: s.aberto
      ? { titulo: 'Guardar os registros', texto: 'Já guardei. Nada deste caso é apagado enquanto ele estiver aberto.', feito: 'Feito' }
      : { titulo: 'Guardar os registros', texto: 'O caso foi fechado. Os registros seguem o tempo de guarda da loja.', feito: 'Feito' },
    vigilancia: { titulo: 'Avisar a Vigilância', texto: vigilancia, feito: s.feitos.vigilancia ?? null },
  };
  const ordem: readonly PassoDoCaso[] = surto ? ['vigilancia', 'tirar', 'separar', 'responder', 'guardar'] : PASSOS_DO_CASO;
  const primeiro = ordem.find((p) => !passos[p].feito && (surto || p !== 'vigilancia'));
  return ordem.map((passo) => ({ passo, ...passos[passo], primeiro: passo === primeiro }));
}

// ─── As medidas da cozinha no dia ────────────────────────────────────────────

export interface MedidasDoEquipamento {
  nome: string;
  medidas: { hora: string; em: number; valor: number | null; fora: boolean }[];
}
/** As medidas do turno do pedido (das 05:00 às 05:00), com as horas em que era para medir e ninguém mediu. */
export function medidasDoTurno(p: {
  em: number;
  agora: number;
  relogio: RelogioDaLoja;
  dias: DiasDiferentes;
  equipamentos: readonly { nome: string; versoes: readonly VersaoDaRotina[]; medidas: readonly Medida[] }[];
}): MedidasDoEquipamento[] {
  const { relogio } = p;
  const virada = horaDe(VIRADA_DO_TURNO_MIN);
  const turno = relogio.turno(p.em);
  const de = relogio.instante(turno, virada);
  const ate = Math.min(relogio.instante(somarDias(turno, 1), virada), p.agora + 1);
  const saida: MedidasDoEquipamento[] = [];
  for (const e of p.equipamentos) {
    const feitas = e.medidas.filter((m) => m.em >= de && m.em < ate);
    const horas = horasDeMedir(e.versoes, de, ate, relogio, p.dias);
    const casadas = casarComAsHoras(horas, feitas);
    const medidas = [
      ...feitas.map((m) => ({ hora: relogio.hora(m.em), em: m.em, valor: m.valor as number | null, fora: m.fora })),
      ...horas.filter((h) => !casadas.has(h.em) && h.em + JANELA_DA_HORA_MS <= p.agora).map((h) => ({ hora: h.hora, em: h.em, valor: null, fora: false })),
    ].sort((a, b) => a.em - b.em);
    if (medidas.length) saida.push({ nome: e.nome, medidas });
  }
  return saida;
}
const medidaEscrita = (m: MedidasDoEquipamento['medidas'][number]): string => (m.valor === null ? `ninguém mediu às ${m.hora}` : `${grau(m.valor)}, às ${m.hora}${m.fora ? ' (fora da faixa)' : ''}`);

// ─── O que o Regem juntou ────────────────────────────────────────────────────

export interface EntregaDoIngrediente {
  nome: string;
  lote: string | null;
  recebido: string | null;
  fornecedor: string | null;
}
export interface FatosDoCaso {
  pedido: PedidoDoCaso | null;
  /** Nem o caso nem o pedido dizem de que loja são: o que é da cozinha não dá para saber. */
  semLoja: boolean;
  /** Os outros pedidos do mesmo turno com cada item, e quantos são ao todo. Nulo: sem a loja, não dá para contar. */
  outros: { itens: readonly { nome: string; pedidos: number }[]; total: number } | null;
  juntos: readonly Relato[];
  /** O que saiu do estoque neste pedido e de que entrega veio. */
  entregas: readonly EntregaDoIngrediente[];
  /** O que saiu do estoque, e o sistema não sabe de que entrega. */
  semEntrega: readonly string[];
  /** Os pratos deste pedido sem ficha técnica. */
  semFicha: readonly string[];
  /** Nulo: a loja não anota as medidas no Regem. */
  medidas: readonly MedidasDoEquipamento[] | null;
  /** Quem estava escalado na cozinha na hora do pedido. */
  naCozinha: readonly string[];
  amostra: { guarda: boolean; daquele: readonly { hora: string; gramas: number; pratos: readonly string[]; guardarAte: string; descartada: string | null }[] };
}
export interface Juntado {
  chave: 'pedido' | 'itens' | 'outros' | 'ingredientes' | 'medidas' | 'quem' | 'amostra';
  rotulo: string;
  linhas: string[];
  nota: string | null;
  /** O Regem tem o dado. Falso: a linha diz que não sabe. */
  sabe: boolean;
}
export const itemDito = (i: Pick<ItemDoPedido, 'nome' | 'quantidade'>): string => (i.quantidade > 1 ? `${String(i.quantidade).replace('.', ',')} ${i.nome}` : i.nome);
const entregaDita = (e: EntregaDoIngrediente): string =>
  [e.recebido ? `${e.nome}, recebido em ${diaInteiro(e.recebido)}` : e.nome, e.fornecedor, e.lote ? `lote ${e.lote}` : null].filter(Boolean).join(' · ');

/** `veQuem`: só o presidente e o gerente veem quem estava na cozinha; para os outros, a linha nem existe. */
export function oQueJuntei(f: FatosDoCaso, veQuem: boolean): Juntado[] {
  const r: Juntado[] = [];
  const junte = (chave: Juntado['chave'], rotulo: string, linhas: string[], nota: string | null = null, sabe = true) => r.push({ chave, rotulo, linhas, nota, sabe });
  const naoSei = (chave: Juntado['chave'], rotulo: string, linha: string, nota: string | null = null) => junte(chave, rotulo, [linha], nota, false);
  if (!f.pedido) {
    naoSei('pedido', 'O pedido', 'Não sei qual é', 'O cliente não disse, ou não achei. Pergunte o dia, a hora e o que ele comeu.');
  } else {
    const { pedido, outros, juntos } = f;
    junte('pedido', 'O pedido', [`${pedido.numero}, de ${diaInteiro(pedido.dia)}, às ${pedido.hora}`], pedido.duvida || null);
    junte('itens', 'O que levou', [pedido.itens.length ? junta(pedido.itens.map(itemDito)) : 'O pedido não tem os itens guardados'], null, pedido.itens.length > 0);
    const quem = !juntos.length ? 'Ninguém mais reclamou' : juntos.length === 1 ? `1 deles reclamou em ${diaCurto(juntos[0].dia)}, às ${juntos[0].hora}` : `${juntos.length} deles reclamaram`;
    if (pedido.itens.length && outros)
      junte('outros', 'Quem mais levou', outros.total ? outros.itens.filter((i) => i.pedidos > 0).map((i) => `${plural(i.pedidos, 'pedido', 'pedidos')} com ${i.nome}`) : ['Nenhum outro pedido do dia'], quem);
    const faltam = [
      ...(f.semEntrega.length ? [`Não sei de que entrega veio: ${junta(f.semEntrega)}.`] : []),
      ...(f.semFicha.length ? [`Sem ficha técnica, não sei o que foi em ${junta(f.semFicha)}.`] : []),
    ];
    if (f.entregas.length) junte('ingredientes', 'De onde veio', f.entregas.map(entregaDita), ['Pela ordem de validade do estoque.', ...faltam].join(' '));
    else naoSei('ingredientes', 'De onde veio', 'O estoque não sabe de que entrega foi', faltam.join(' ') || null);
  }
  if (!f.pedido || f.semLoja) {
    naoSei('medidas', 'A cozinha naquele dia', f.pedido ? 'O caso e o pedido não dizem de que loja são' : 'Com o dia do pedido, eu junto as temperaturas e a amostra');
    return r;
  }
  if (f.medidas === null) naoSei('medidas', 'As temperaturas', 'Esta loja não anota as medidas no Regem');
  else if (!f.medidas.length) naoSei('medidas', 'As temperaturas', 'Não havia hora de medir naquele dia, e ninguém mediu');
  else junte('medidas', 'As temperaturas', f.medidas.map((e) => `${e.nome}: ${e.medidas.map(medidaEscrita).join('; ')}`), null, f.medidas.some((e) => e.medidas.some((m) => m.valor !== null)));
  if (veQuem) {
    const nota = 'Só o presidente e o gerente veem';
    if (f.naCozinha.length) junte('quem', 'Quem estava na cozinha', [junta(f.naCozinha)], `Pela escala. ${nota}`);
    else naoSei('quem', 'Quem estava na cozinha', 'A escala não diz', nota);
  }
  const { guarda, daquele } = f.amostra;
  if (!guarda) junte('amostra', 'Amostra do prato', ['Esta loja não guarda'], 'A regra pede de quem serve por quilo ou bufê');
  else if (!daquele.length) naoSei('amostra', 'Amostra do prato', 'Ninguém guardou amostra naquele dia');
  else junte('amostra', 'Amostra do prato', daquele.map((a) => `${a.gramas} g${a.pratos.length ? ` de ${junta(a.pratos)}` : ''}, das ${a.hora}: ${a.descartada ? `descartada em ${a.descartada}` : `guardada até ${a.guardarAte}`}`));
  return r;
}

// ─── O texto da resposta ─────────────────────────────────────────────────────

export const O_QUE_NINGUEM_ESCREVE: readonly string[] = [
  '"Foi a nossa comida" ou "não foi a nossa comida". Ninguém sabe ainda.',
  'Oferta de dinheiro ou de prêmio para encerrar o assunto.',
  'Conselho de remédio ou de tratamento.',
];

/** Quando a loja volta a falar: daqui a duas horas, na hora cheia. De madrugada e tarde da noite, às 10:00. */
export function voltaAFalar(hora: string): { quando: 'ainda hoje' | 'amanhã'; ate: string } {
  const [h, m] = hora.split(':').map(Number);
  const cheia = h + 2 + (m > 0 ? 1 : 0);
  if (cheia < 10) return { quando: 'ainda hoje', ate: '10:00' };
  return cheia > 22 ? { quando: 'amanhã', ate: '10:00' } : { quando: 'ainda hoje', ate: `${String(cheia).padStart(2, '0')}:00` };
}
const CARGO: Readonly<Record<string, string>> = { presidente: 'responsável pela loja', gerente: 'gerente da loja' };

/** O texto pronto: fixo, sem IA, e a pessoa muda o que quiser antes de mandar. Não diz que foi nem que não foi a comida. */
export function textoDaResposta(p: { nome: string; categoria: string; pedidoDia: string | null; hoje: string; hora: string }): string {
  const { quando, ate } = voltaAFalar(p.hora);
  const dia = p.pedidoDia === p.hoje ? 'de hoje' : p.pedidoDia === somarDias(p.hoje, -1) ? 'de ontem' : p.pedidoDia ? `de ${diaCurto(p.pedidoDia)}` : null;
  const olhando = dia ? `Já estou olhando o seu pedido ${dia} e como ele foi feito.` : 'Quero olhar o seu pedido e como ele foi feito: você me diz o dia, a hora e o que comeu?';
  return [
    'Sinto muito que você esteja passando mal.',
    `Quem fala é ${p.nome.trim().split(/\s+/)[0]}, ${CARGO[p.categoria] ?? 'da equipe da loja'}.`,
    olhando,
    `Volto a falar com você ${quando}, até as ${ate}.`,
    'Se precisar, procure um serviço de saúde.',
    'Você pode me contar o que sentiu e a que horas começou?',
  ].join(' ');
}

// ─── Quem é chamado ──────────────────────────────────────────────────────────

/** O ajuste "Quem é chamado". Quem o cumpre é o aviso do "ninguém pegou", no Atendimento (`sqlEAVezDesteGestor`). */
export { MINUTOS_ATE_O_SEGUINTE, QUEM_CHAMA, type QuemChama };
export const NOME_DE_QUEM_CHAMA: Record<QuemChama, string> = {
  gerente: 'O gerente, depois o presidente',
  presidente: 'O presidente, depois o gerente',
  os_dois: 'Os dois ao mesmo tempo',
};
/** Quem tem de ter sido chamado, `minutos` depois de o cliente escrever e com o caso ainda sem ninguém. */
export function quemJaChama(ajuste: QuemChama, minutos: number): ('gerente' | 'presidente')[] {
  if (ajuste === 'os_dois') return ['gerente', 'presidente'];
  const seguinte = ajuste === 'gerente' ? 'presidente' : 'gerente';
  return minutos >= MINUTOS_ATE_O_SEGUINTE ? [ajuste, seguinte] : [ajuste];
}
