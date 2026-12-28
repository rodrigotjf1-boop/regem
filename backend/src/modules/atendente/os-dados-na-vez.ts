import { DICA_DOS_DADOS, DICA_DOS_DADOS_NA_SEQUENCIA, type FalaDelicada } from '../atendimento/fala-delicada';
import type { CanalDoAtendente } from './atendente.regras';
import { FERRAMENTA_DOS_DADOS, type FeitoDaFerramenta } from './atendente-ferramentas';

// O PEDIDO SOBRE OS DADOS, DENTRO DE UMA RESPOSTA (fase CD4). No WhatsApp a equipe não é mais chamada antes: quem atende é a IA, com a ferramenta
// `pedido_dos_dados`, que oferece o cardápio ou anota o pedido para a loja. O Regem confere no fim: se ela não cuidou disso, ou disse que anotou (ou que
// apagou) sem a ferramenta confirmar, pergunta de novo; se continuar, a equipe é chamada, como nos outros canais.

/** O nome da ferramenta na memória da conversa diz no que deu: a mensagem seguinte precisa saber se o pedido foi só oferecido ou já está anotado. */
export const SO_OFERECEU = `${FERRAMENTA_DOS_DADOS} (só ofereceu, nada anotado)`;
export const ANOTOU = `${FERRAMENTA_DOS_DADOS} (anotado)`;

const semAcento = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const DIZ_QUE_FEZ =
  /(?<!\b(?:nao|nada|nem|nao foi|nada foi|nao esta|nada esta) )\b(?:anotei|anotad[oa]s?|registrei|registrad[oa]s?|encaminhei|encaminhad[oa]s?|passei|repassei|apaguei|apagad[oa]s|exclui|excluid[oa]s|removi|removid[oa]s|deletei|deletad[oa]s)\b/;
const E_SOBRE_OS_DADOS = /\b(?:dados|cadastro)\b|\b15 dias\b|\ba loja (?:confere|responde)\b/;

/** A resposta afirma que o pedido sobre os dados foi anotado, passado ou cumprido? "Anotei 1 X-Bacon" é o pedido de comida. */
export function dizQueCuidouDosDados(texto: string): boolean {
  const t = semAcento(String(texto ?? ''));
  return DIZ_QUE_FEZ.test(t) && E_SOBRE_OS_DADOS.test(t);
}

export class OsDadosNaVez {
  /** Esta mensagem fala dos dados da pessoa, num canal em que o atendente cuida disso. */
  readonly pediu: boolean;
  /** A resposta anterior ofereceu o caminho: "façam vocês" só vira pedido se a ferramenta for chamada de novo. */
  readonly seguindo: boolean;
  private ofereceu = false;
  private anotou = false;
  private chamouAEquipe = false;
  private link: string | null = null;

  /** Só o WhatsApp (e o teste dele): nos outros canais não se sabe quem é a pessoa, e a equipe continua sendo chamada na hora. */
  constructor(o: { canal: CanalDoAtendente | null; provedor: unknown; fala: FalaDelicada | null; ultimaVez?: { consultas: readonly string[] } | null }) {
    const cuidaAqui = o.canal === 'whatsapp' || (o.canal === 'teste' && o.provedor === 'evolution');
    this.pediu = cuidaAqui && o.fala === 'dados';
    this.seguindo = cuidaAqui && !!o.ultimaVez?.consultas.includes(SO_OFERECEU);
  }

  get dica(): string {
    return [this.pediu ? DICA_DOS_DADOS : '', this.seguindo ? DICA_DOS_DADOS_NA_SEQUENCIA : ''].filter(Boolean).join('\n');
  }

  /** O que cada ferramenta desta resposta devolveu. */
  aoUsar(nome: string, feito: FeitoDaFerramenta | null): void {
    if (!feito?.ok) return;
    if (nome === 'chamar_atendente') this.chamouAEquipe = true;
    if (nome !== FERRAMENTA_DOS_DADOS) return;
    const d = (feito.dados ?? {}) as { ok?: unknown; anotado?: unknown; link?: unknown };
    if (d.ok !== true) return;
    if (d.anotado === true) this.anotou = true;
    else this.ofereceu = true;
    if (typeof d.link === 'string') this.link = d.link;
  }

  /** O cardápio oferecido nesta resposta. O link é o próprio caminho para apagar: vai mesmo já tendo ido antes na conversa. */
  get linkDoCardapio(): string | null {
    return this.link;
  }

  /** A oferta do cardápio que a IA escreveu sem o endereço: ele vai no fim, antes das linhas que o envio lê (OPCOES e REACAO). */
  comOLink(texto: string): string {
    if (!this.link || !/excluir conta/i.test(texto) || texto.includes(this.link)) return texto;
    const linhas = texto.trimEnd().split('\n');
    const i = linhas.findIndex((l) => /^\s*(?:OPCOES|REACAO)\s*:/i.test(l));
    linhas.splice(i < 0 ? linhas.length : i, 0, this.link);
    return linhas.join('\n');
  }

  /** O caminho foi oferecido, o pedido foi anotado ou a equipe foi chamada. */
  get cuidou(): boolean {
    return this.ofereceu || this.anotou || this.chamouAEquipe;
  }

  /** A resposta não pode sair assim. Sem texto (a IA falhou), falta quando ninguém cuidou. */
  falta(texto: string): boolean {
    if (this.pediu && !this.cuidou) return true;
    return (this.pediu || this.seguindo) && !this.anotou && !this.chamouAEquipe && dizQueCuidouDosDados(texto);
  }

  naMemoria(consultas: string[]): string[] {
    const como = this.anotou ? ANOTOU : this.ofereceu ? SO_OFERECEU : FERRAMENTA_DOS_DADOS;
    return consultas.map((n) => (n === FERRAMENTA_DOS_DADOS ? como : n));
  }

  /** Só oferecer não mudou nada: quem continua a conversa não tem o que conferir. */
  mudouAlgo(nome: string): boolean {
    return nome !== FERRAMENTA_DOS_DADOS || this.anotou;
  }
}
