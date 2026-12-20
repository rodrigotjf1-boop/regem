import { cnpjsComLetrasNoTexto, trocarCnpjComLetrasNoTexto } from '../../common/cnpj';
import { documentoEscondido } from '../../common/documento-no-texto';
import { documentoUtilizavel } from '../fiscal/destinatario';
import { PRAZO_CANCELAMENTO_MINUTOS } from '../fiscal/sefaz/evento-cancelamento';
import type { NotaVigente } from '../fiscal/troca-da-nota';

// O CPF NA NOTA PELO ATENDENTE (C14/E4, P1c — `mockups/regem-forma-pagamento-cpf.html`, CPF-1 a CPF-5, aprovado pelo dono em
// 01/12/2026). Aqui fica o que é regra sem banco: ler o CPF (ou CNPJ) que o cliente disse, escondê-lo na resposta e decidir o que
// fazer com a nota da venda. Quem grava e fala com a SEFAZ é `DeliveryService.cpfNaNota` (com `FiscalService.trocarNotaPeloCpf`).
//  • CPF-1: só quando o cliente pede; o do cadastro já vai na nota sozinho (`dadosFiscaisDoPedido`).
//  • CPF-2: conferido pelos dígitos; volta ao cliente sempre escondido; entra no pedido e no cadastro, como no cardápio.
//  • CPF-3: a nota já autorizada sem ele, até 30 minutos → cancela e emite de novo (ajuste "O atendente troca a nota para pôr o
//    CPF"); a SEFAZ recusou ou calou → a equipe.
//  • CPF-4: depois de 30 minutos → explica e anota no cadastro (sem equipe).
//  • CPF-5: a loja não emite pelo Regem → anota no pedido e avisa a equipe (o aviso não cala o atendente).

/**
 * O que o cliente disse, lido: o documento (só dígitos), ou por que não deu. `cnpj_com_letras`: um CNPJ alfanumérico que confere
 * — a NFC-e do Regem ainda não sai com ele (`fiscal/cnpj-na-nfce.ts`).
 */
export type DocumentoDito =
  | { ok: true; documento: string }
  | { ok: false; motivo: 'sem_documento' | 'invalido' | 'varios' | 'cnpj_com_letras' };

/**
 * O CPF (11 dígitos) ou CNPJ (14) que veio no texto, com ou sem pontuação ("123.456.789-09", "12345678909", "123 456 789 09"),
 * conferido pelos dígitos verificadores (a SEFAZ rejeita o errado — 237). Dois números diferentes = não se escolhe por ele.
 * O CNPJ com letras que confere é lido antes (os números dele, sozinhos, não são documento nenhum) e volta como
 * `cnpj_com_letras`; o que não confere não conta como CNPJ (o "CPF12345678909" colado segue lido pelos números).
 */
export function documentoDoTexto(texto: unknown): DocumentoDito {
  const s = typeof texto === 'string' ? texto : typeof texto === 'number' ? String(texto) : '';
  const comLetras = new Set(cnpjsComLetrasNoTexto(s).achados.filter((a) => a.valido).map((a) => a.cnpj));
  const semEles = comLetras.size ? trocarCnpjComLetrasNoTexto(s, () => ' ') : s;
  const achados = new Set<string>();
  for (const trecho of semEles.match(/\d[\d.\-/ ]*\d/g) ?? []) {
    const d = trecho.replace(/\D/g, '');
    if (d.length === 11 || d.length === 14) achados.add(d);
  }
  if (comLetras.size) return comLetras.size + achados.size > 1 ? { ok: false, motivo: 'varios' } : { ok: false, motivo: 'cnpj_com_letras' };
  if (!achados.size) return { ok: false, motivo: 'sem_documento' };
  if (achados.size > 1) return { ok: false, motivo: 'varios' };
  const [documento] = [...achados];
  return documentoUtilizavel(documento) ? { ok: true, documento } : { ok: false, motivo: 'invalido' };
}

/** O documento como volta ao cliente e vai para a auditoria (a mesma de `common/documento-no-texto.ts`). */
export { documentoEscondido };

/**
 * A margem antes dos 30 minutos: o cancelamento leva alguns segundos até a SEFAZ — perto do limite, ela recusaria (501) DEPOIS de
 * o pedido ter o CPF, e o cliente ouviria "troquei". Com 29 minutos ou mais, vale o "prazo passou".
 */
export const MARGEM_DO_PRAZO_MIN = 1;

/** O que fazer com a nota da venda quando o cliente pede o CPF nela. */
export type PassoDaNota =
  /** A venda ainda não tem nota: gravar o CPF no pedido — a nota que sair o leva. */
  | 'gravar'
  /** A nota que vale já tem este documento. */
  | 'ja_estava'
  /** Em contingência ou enviada sem resposta: não se troca agora (a equipe acompanha). */
  | 'andamento'
  /** Passou do prazo de cancelamento: fica como está (o CPF vai para o cadastro). */
  | 'prazo'
  /** O ajuste "O atendente troca a nota para pôr o CPF" desligado: a equipe decide. */
  | 'desligada'
  /** Cancelar e emitir de novo. */
  | 'trocar';

export function passoDaNota(nota: NotaVigente | null, documento: string, o: { trocar: boolean; agora: Date }): PassoDaNota {
  if (!nota) return 'gravar';
  if (nota.documento && nota.documento === documento) return 'ja_estava';
  if (nota.status !== 'autorizada') return 'andamento';
  const minutos = (o.agora.getTime() - nota.emitidaEm.getTime()) / 60_000;
  if (!(minutos < PRAZO_CANCELAMENTO_MINUTOS - MARGEM_DO_PRAZO_MIN)) return 'prazo';
  return o.trocar ? 'trocar' : 'desligada';
}

/** Por que o CPF ficou com a equipe (o caso que não cala diz à equipe o que fazer). */
export type MotivoDaEquipe =
  /** A loja tem o servidor ligado e emite pelo Regem: a troca da nota é no servidor dela (a fase seguinte). */
  | 'servidor'
  | 'troca_desligada'
  /** O atendente passou do limite de trocas dele (`cardapio/teto-do-atendente.ts`). */
  | 'troca_teto'
  | 'nota_em_andamento'
  | 'sefaz_recusou'
  | 'sefaz_sem_resposta'
  /** Cancelou e a nova não saiu: a venda está sem nota. */
  | 'sem_nota_nova';

/** O que aconteceu com o CPF — a resposta de `DeliveryService.cpfNaNota`, com o número do pedido para os textos. */
export type CpfNaNota = { numero: string | null; escondido: string } & (
  | { situacao: 'gravado' }
  | { situacao: 'ja_estava' }
  | { situacao: 'trocada'; cancelada: { numero: number; serie: number }; nova: { numero: number; serie: number; qrcode: string | null } }
  | { situacao: 'prazo'; emitidaEm: string }
  | { situacao: 'sem_nota_regem' }
  | { situacao: 'equipe'; motivo: MotivoDaEquipe; detalhe: string }
);
