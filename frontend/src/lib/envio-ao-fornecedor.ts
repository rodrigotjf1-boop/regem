// MANDAR AO FORNECEDOR (fase F2 das compras; protótipo `mockups/regem-compras-e-fornecedores.html`, CF-7 a CF-10): o que a porta
// `/compras-prontas/envios` devolve antes e depois de mandar, e as regras puras do diálogo "Mandar", que é um só para o pedido, a cotação, a
// cobrança da diferença e o recado (F4). Nada sai sem a pessoa digitar "enviar" e o número. A mesma mensagem nunca sai duas vezes: o mesmo
// toque leva sempre a mesma `tentativa`, e quem não sabe se foi pergunta de novo em vez de mandar outra. O `npm run check:compras-prontas`
// compara com a porta.
import type { AvisoDoPlastico, MarcaDoItem } from './compras-prontas';
import type { PinDaPagina } from './mister-link';

// ─── O que a porta devolve ───────────────────────────────────────────────────

export type SituacaoDoEnvio = 'mandando' | 'mandado' | 'nao_saiu' | 'nao_sei' | 'nao_entregue' | 'sem_resposta' | 'respondido';
/** `mandar`: ela manda. `pedir`: passa do teto, e quem manda é o presidente. `nao`: este perfil não manda. */
export type AcaoDoEnvio = 'mandar' | 'pedir' | 'nao';

export type EnvioNaTela = {
  id: string;
  rascunhoId: string;
  numero: number;
  /** O pedido em Estoque › Pedidos, depois de mandado. */
  listaId: string | null;
  situacao: SituacaoDoEnvio;
  selo: string;
  /** "hoje, às 10:20" */
  quando: string;
  /** "Caio, por e-mail" */
  para: string;
  /** O e-mail, ou "Final 31." */
  onde: string;
  quem: string | null;
  /** O que a pessoa precisa saber, ou fazer. */
  frase: string | null;
  texto: string;
  respostas: { quando: string; texto: string; quem: string | null; alertas: string[] }[];
  telefone: string | null;
  /** Não se sabe se foi: a pessoa confere com o fornecedor e diz. */
  podeResolver: boolean;
  /** A resposta não chegou ao Regem (o e-mail, a ligação): a pessoa marca. */
  podeMarcar: boolean;
};
export type DoEnvio = {
  acao: AcaoDoEnvio;
  /** Por que ele não manda, ou pede ao presidente. */
  porque: string | null;
  pediu: { nome: string | null; quando: string } | null;
  /** A mensagem que não fechou o pedido: está saindo, não saiu, não se sabe se foi. */
  ultimo: EnvioNaTela | null;
};
export type MensagemNaTela = {
  rascunhoId: string;
  numero: number;
  versao: number;
  fornecedor: { id: string; nome: string };
  /** Voltam com o "mandar": se o contato mudou no meio, a porta recusa. Nulos: por nenhum canal. */
  canal: 'email' | 'whatsapp' | null;
  para: string | null;
  quem: string | null;
  onde: string | null;
  impede: string[];
  emPdf: boolean;
  assunto: string;
  texto: string;
  marcas: { itemId: string; nome: string; marcas: string[] }[];
};
export type PreviaDoEnvio = {
  /** `licenca`: um recado, o que pede a licença ou o que pede outra hora de entrega. */
  tipo: 'pedido' | 'cotacao' | 'cobranca' | 'licenca';
  /** O que a pessoa digita: "enviar 4". */
  frase: string;
  acao: AcaoDoEnvio;
  porque: string | null;
  mensagens: MensagemNaTela[];
  valorCentavos: number | null;
  /** Só na cobrança: o crédito que se pede e o que vai junto dela. */
  credito?: { valorCentavos: number | null; vaiJunto: string };
  /** Só no pedido que leva plástico que a lei do lugar não deixa entregar ao cliente. */
  plastico?: AvisoDoPlastico;
  teto: { titulo: string; texto: string } | null;
  pin: boolean;
  avisosDoPin: string[];
};
export type Mandado = { repetido: boolean; envios: EnvioNaTela[]; avisos: string[] };

export type SituacaoDoModelo = 'sem_whatsapp' | 'dispensa' | 'falta' | 'em_analise' | 'aprovado' | 'recusado';
/** A mensagem que a Meta tem de aprovar para o pedido, ou a cobrança, sair pelo WhatsApp fora de uma conversa aberta. */
export type QualModelo = 'pedido' | 'cobranca';
export type ModeloNaTela = { situacao: SituacaoDoModelo; texto: string; motivo: string | null; podeMandar: boolean };

// ─── Como cada situação aparece ──────────────────────────────────────────────

/** O tom do selo e da faixa. O nome vem da porta: a cor nunca diz sozinha. */
export const TOM_DO_ENVIO: Readonly<Record<SituacaoDoEnvio, 'info' | 'ok' | 'aviso' | 'critico'>> = {
  mandando: 'info',
  mandado: 'info',
  respondido: 'ok',
  sem_resposta: 'aviso',
  nao_sei: 'aviso',
  nao_saiu: 'critico',
  nao_entregue: 'critico',
};
/** A mensagem pode ter ido, ou ainda está indo: até saber, o pedido não muda e nada sai de novo. */
export const envioEmAberto = (e: Pick<EnvioNaTela, 'situacao'> | null | undefined): boolean => e?.situacao === 'mandando' || e?.situacao === 'nao_sei';

// ─── O que a pessoa digita ───────────────────────────────────────────────────

const numerosDe = (t: string): number[] => (/^\s*enviar\s+([\d\s,e]+)$/i.exec(t)?.[1].match(/\d+/g) ?? []).map(Number);
/** Ela digitou "enviar" e exatamente os números da frase? É a regra da porta (`envio/envio.ts`), que confere de novo. */
export function digitouEnviar(texto: string, frase: string): boolean {
  const [ditos, pedidos] = [numerosDe(texto), numerosDe(frase)];
  return pedidos.length > 0 && ditos.length === pedidos.length && pedidos.every((n) => ditos.includes(n));
}

// ─── O corpo que vai ─────────────────────────────────────────────────────────

/** O que se quer mandar: o rascunho (ou o texto da cotação) e, no pedido, a marca de quem tem mais de uma. */
export type QuemVai = { id: string; marcas?: MarcaDoItem[] };
export const TEXTO_MAXIMO = 40_000;

const semMarcas = ({ id, marcas }: QuemVai) => (marcas?.length ? { id, marcas } : { id });
export const corpoDaPrevia = (itens: readonly QuemVai[]) => ({ itens: itens.map(semMarcas) });

/** O mesmo texto para todos (a cotação): uma caixa só, que vale para cada um. */
export const textoIgual = (mensagens: readonly Pick<MensagemNaTela, 'texto'>[]): boolean => mensagens.every((m) => m.texto === mensagens[0]?.texto);

/** O corpo do "mandar": o que a pessoa viu, com o canal e o contato da prévia, e o que ela escreveu por cima. */
export function corpoDoEnvio(
  previa: Pick<PreviaDoEnvio, 'mensagens'>,
  o: { itens: readonly QuemVai[]; digitou: string; escritos: Readonly<Record<string, string>>; tentativa: string; pin: string },
) {
  return {
    enviar: o.digitou.trim(),
    itens: previa.mensagens.map((m) => ({
      ...semMarcas({ id: m.rascunhoId, marcas: o.itens.find((i) => i.id === m.rascunhoId)?.marcas }),
      versao: m.versao, canal: m.canal, para: m.para, texto: o.escritos[m.rascunhoId] ?? m.texto,
    })),
    tentativa: o.tentativa,
    ...(o.pin ? { pin: o.pin } : {}),
  };
}
export type CorpoDoEnvio = ReturnType<typeof corpoDoEnvio>;

// ─── O que voltou ────────────────────────────────────────────────────────────

const ehEnvio = (x: unknown): x is EnvioNaTela => !!x && typeof x === 'object' && 'situacao' in x && 'selo' in x;
/** Os envios que vieram com a recusa: já mandaram, ou alguém já resolveu. */
export function enviosDaRecusa(details: unknown): EnvioNaTela[] {
  if (!details || typeof details !== 'object') return [];
  const { envios, envio } = details as { envios?: unknown; envio?: unknown };
  return (Array.isArray(envios) ? envios : [envio]).filter(ehEnvio);
}

/**
 * O que fazer com a recusa do "mandar". `reler`: algo mudou enquanto a pessoa lia, e ela confere a prévia de agora. `ja_foi`: alguém já
 * mandou. `marca`: falta escolher a marca, na gaveta do pedido. `dizer`: a frase basta, e nada do que ela escreveu se perde.
 */
export function depoisDaRecusa(status: number, code: string | undefined): 'reler' | 'ja_foi' | 'marca' | 'dizer' {
  if (code === 'JA_MANDADO') return 'ja_foi';
  if (code === 'ESCOLHA_A_MARCA') return 'marca';
  return code === 'FALTA_PIN' || status === 403 || status === 404 || status === 409 ? 'reler' : 'dizer';
}

/** A prévia nova só guarda o que a pessoa escreveu por cima de um texto que continua o mesmo. */
export function escritosQueValem(escritos: Readonly<Record<string, string>>, antes: Pick<PreviaDoEnvio, 'mensagens'> | null, agora: Pick<PreviaDoEnvio, 'mensagens'>): Record<string, string> {
  const texto = (p: Pick<PreviaDoEnvio, 'mensagens'> | null, id: string) => p?.mensagens.find((m) => m.rascunhoId === id)?.texto;
  return Object.fromEntries(Object.entries(escritos).filter(([id]) => texto(agora, id) !== undefined && texto(agora, id) === texto(antes, id)));
}

/** Troca, na lista, o envio que mudou. */
export const comOEnvio = (envios: readonly EnvioNaTela[], novo: EnvioNaTela): EnvioNaTela[] => envios.map((e) => (e.id === novo.id ? novo : e));

/**
 * O que se manda, como a tela o abriu: os dois recados ao fornecedor (a licença e a outra hora) são o mesmo tipo na porta, e o `vale` é a
 * pergunta à operadora, que sai pela porta do lucro de cada prato.
 */
export type OQueSeManda = PreviaDoEnvio['tipo'] | 'hora' | 'vale';
/** Quem prepara, manda e guarda no que deu. O passo a passo é o mesmo em todas as portas. */
export type PortaDoEnvio = {
  pin: () => Promise<PinDaPagina>;
  previa: (itens: readonly QuemVai[]) => Promise<PreviaDoEnvio>;
  mandar: (corpo: CorpoDoEnvio) => Promise<Mandado>;
  /** A pessoa conferiu com quem recebe se a mensagem chegou. */
  resolver: (envioId: string, recebeu: boolean) => Promise<{ envios: EnvioNaTela[]; avisos: string[] }>;
};
const DEPOIS_DE_MANDADO: Readonly<Record<OQueSeManda, string>> = {
  pedido: 'Acompanhe a resposta em Estoque › Pedidos.',
  cotacao: 'Acompanhe as respostas na cotação.',
  cobranca: 'Quando ele responder, a resposta aparece na diferença.',
  licenca: 'Quando a licença chegar, guarde a foto dela no cadastro dele.',
  hora: 'Se ele aceitar, a hora do cadastro só muda com você.',
  vale: 'Quando a operadora responder, diga no vale dela, em Taxas do mês, se resolveu.',
};
/** O recado de quando tudo foi: o fecho do diálogo, e onde a resposta aparece. */
export function recadoDeMandado(tipo: OQueSeManda, envios: readonly Pick<EnvioNaTela, 'para'>[]): string {
  const foi = envios.length === 1 ? `Mandado: ${envios[0].para}.` : `Mandadas ${envios.length} mensagens.`;
  return `${foi} ${DEPOIS_DE_MANDADO[tipo]}`;
}
/** "Bruna pediu ao presidente hoje, às 07:01." */
export const quemPediu = (pediu: DoEnvio['pediu']): string | null => (pediu ? `${pediu.nome ?? 'Alguém da loja'} pediu ao presidente ${pediu.quando}.` : null);
