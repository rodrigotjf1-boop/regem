import { horaNoFuso } from '../../common/data';
import type { CpfNaNota, DocumentoDito } from '../delivery/cpf-na-nota';
import { documentoEscondido } from '../delivery/cpf-na-nota';
import { noPedido } from './robo-mudanca';

// O CPF NA NOTA PELO ATENDENTE (C14/E4, P1c — `mockups/regem-forma-pagamento-cpf.html`, CPF-1 a CPF-5, aprovado pelo dono em
// 01/12/2026): os textos que o Regem manda ao cliente e o caso que avisa a equipe. A regra (ler, conferir, gravar, trocar a nota)
// mora em `delivery/cpf-na-nota.ts` e `DeliveryService.cpfNaNota`. O documento volta ao cliente SEMPRE escondido (CPF-2).

/** As ações do CPF (`mexer_no_pedido`): no pedido em montagem, e no pedido já feito quando não há montagem. */
export const ACOES_DO_CPF = ['cpf_na_nota', 'cpf', 'cpf_da_nota', 'nota_com_cpf', 'por_cpf', 'cpf_no_pedido', 'pedido_cpf'];

/** O CPF (ou CNPJ) por extenso, para a equipe digitar no outro sistema: 123.456.789-09 / 12.345.678/0001-95. */
export function documentoFormatado(documento: string): string {
  const d = String(documento ?? '').replace(/\D/g, '');
  if (d.length === 11) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
  if (d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  return d;
}

/** O que dizer quando o documento dito não serve (CPF-2: conferido pelos dígitos). */
export function textoDoDocumentoRecusado(motivo: Extract<DocumentoDito, { ok: false }>['motivo']): string {
  if (motivo === 'varios') return 'Vi mais de um número aqui 🤔 Qual é o CPF para a nota? Pode mandar só os 11 números?';
  if (motivo === 'sem_documento') return 'Pode mandar o CPF para a nota? Só os 11 números 🙂';
  // O CNPJ com letras (alfanumérico): a NFC-e do Regem ainda não sai com ele (`fiscal/cnpj-na-nfce.ts`).
  if (motivo === 'cnpj_com_letras') return 'A nota fiscal ainda não sai com CNPJ com letras 😕 Se quiser, mande o CPF para a nota (os 11 números).';
  return 'Esse CPF não confere 🤔 Pode mandar os 11 números de novo?';
}

/** O CPF anotado no pedido em montagem (o resumo não muda: o cliente segue para o "Pode registrar"). */
export function textoDoCpfNaMontagem(documento: string): string {
  return `Anotado! CPF na nota: ${documentoEscondido(documento)} ✅`;
}

/** O que aconteceu com o CPF no pedido já feito, para o cliente. */
export function textoDoCpfNoPedido(r: CpfNaNota): string {
  const p = noPedido(r.numero);
  const cpf = r.escondido;
  switch (r.situacao) {
    case 'gravado':
      return `Pronto! A nota do ${p} vai sair com o CPF ${cpf} ✅`;
    case 'ja_estava':
      return `A nota do ${p} já saiu com o CPF ${cpf} ✅`;
    case 'trocada':
      return `A nota do ${p} já tinha saído sem o CPF. Cancelei e emiti de novo com o CPF ${cpf} ✅${r.nova.qrcode ? ' A nota nova está aqui 👇' : ''}`;
    case 'prazo':
      return (
        `A nota do ${p} saiu às ${horaNoFuso(new Date(r.emitidaEm))} sem o CPF. A nota só pode ser trocada até 30 minutos depois de ` +
        'emitida, e esse prazo passou 😕 Anotei o seu CPF no cadastro: no próximo pedido ele já vai na nota.'
      );
    case 'sem_nota_regem':
      return `Anotei o CPF ${cpf} no ${p} ✅ Avisei a equipe da loja para a nota sair com ele.`;
    case 'equipe':
      return `Anotei o CPF ${cpf} no ${p}. A troca da nota fica com a equipe da loja: já avisei 👍`;
  }
}

/** O link da nota nova (o QR da NFC-e — a consulta da SEFAZ), depois da troca. `null` = nada a mandar. */
export function textoDoLinkDaNota(r: CpfNaNota): string | null {
  return r.situacao === 'trocada' && r.nova.qrcode ? `📄 NFC-e do ${noPedido(r.numero)}: ${r.nova.qrcode}` : null;
}

/**
 * O caso que avisa a equipe (o aviso que NÃO cala o atendente — `common/caso-que-nao-cala.ts`): CPF-5 e o que o atendente não
 * resolveu. A `mensagem` (que o aviso ao gerente pelo WhatsApp cita) leva o documento escondido; o resumo da gaveta leva o
 * documento por extenso — é o que a equipe digita no outro sistema. A venda que ficou sem nota é Urgente (3); o resto, Não
 * urgente (5). `null` = nada a avisar.
 */
export function casoDoCpf(r: CpfNaNota, documento: string): { mensagem: string; resumo: { motivo: string; quer: string; jaFez: string }; nivel: number } | null {
  const p = noPedido(r.numero);
  const quer = `Pôr na nota o CPF ${documentoFormatado(documento)}`;
  if (r.situacao === 'sem_nota_regem')
    return {
      mensagem: `CPF na nota do ${p}: ${r.escondido}. A loja não emite a nota pelo Regem — emita com o CPF.`,
      resumo: { motivo: 'O cliente pediu o CPF na nota (a loja não emite a nota pelo Regem)', quer, jaFez: 'Anotei o CPF no pedido e no cadastro' },
      nivel: 5,
    };
  if (r.situacao === 'equipe')
    return {
      mensagem: `CPF na nota do ${p}: ${r.escondido}. ${r.detalhe}`,
      resumo: { motivo: 'O cliente pediu o CPF na nota e a troca não foi feita pelo atendente', quer, jaFez: r.detalhe },
      nivel: r.motivo === 'sem_nota_nova' ? 3 : 5,
    };
  return null;
}

/** O caso do CPF-5 no pedido que o atendente acabou de registrar (a loja não emite pelo Regem). */
export function casoDoCpfNaMontagem(numero: string | null, documento: string): { mensagem: string; resumo: { motivo: string; quer: string; jaFez: string }; nivel: number } {
  return casoDoCpf({ numero, escondido: documentoEscondido(documento), situacao: 'sem_nota_regem' }, documento)!;
}
