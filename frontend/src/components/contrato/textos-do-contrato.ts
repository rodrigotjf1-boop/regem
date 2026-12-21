import type { ResultadoDoEnvio } from '@/lib/api-admissao';
import type { EnvelopeDoContrato, SituacaoDoEnvelope, TipoDoEnvelope } from '@/lib/api-contrato';

// OS TEXTOS E AS CONTAS DA TELA DO CONTRATO (protótipo `mockups/regem-contratacao-intermitente.html`, aba "Contrato e
// assinatura", linhas 2943–3110). A tela não decide nada do contrato: o que pode e o que não pode vem do servidor (V74);
// aqui ficam o nome de cada situação, a frase do envio que não saiu e o abrir/baixar do PDF.

export type TomDoSelo = 'ok' | 'aviso' | 'critico' | 'info' | 'neutro';

/** Os chips do protótipo (linha 2992), um por situação. */
const SELO: Record<SituacaoDoEnvelope, { texto: string; tom: TomDoSelo }> = {
  pronto: { texto: 'Pronto para imprimir', tom: 'info' },
  impresso: { texto: 'Impresso · falta anexar', tom: 'aviso' },
  anexado: { texto: 'Assinado no papel', tom: 'ok' },
  rascunho: { texto: 'Rascunho', tom: 'neutro' },
  enviado: { texto: 'Enviado · falta assinar', tom: 'aviso' },
  assinado: { texto: 'Assinado', tom: 'ok' },
  recusado: { texto: 'Recusado', tom: 'neutro' },
  vencido: { texto: 'Venceu sem assinar', tom: 'critico' },
  cancelado: { texto: 'Cancelado', tom: 'neutro' },
};

export function seloDoEnvelope(e: EnvelopeDoContrato | null): { texto: string; tom: TomDoSelo } {
  return e ? SELO[e.situacao] : { texto: 'Envelope não montado', tom: 'neutro' };
}

/**
 * O envelope da vez de um tipo: o mais novo (a lista vem do mais novo ao mais velho). O cancelado não conta — a gaveta
 * oferece montar de novo; o vencido conta (a gaveta mostra o "venceu" com "Mandar de novo").
 */
export function envelopeDaVez(envelopes: EnvelopeDoContrato[], tipo: TipoDoEnvelope): EnvelopeDoContrato | null {
  const e = envelopes.find((x) => x.tipo === tipo) ?? null;
  return e && e.situacao !== 'cancelado' ? e : null;
}

/** As situações que o servidor deixa cancelar (o assinado e o anexado valem: a mudança é por termo aditivo). */
export const PODE_CANCELAR: SituacaoDoEnvelope[] = ['pronto', 'impresso', 'rascunho', 'enviado', 'recusado'];

/** O primeiro nome de quem assina pela loja ("Rafael"), ou o genérico. */
export const primeiroDe = (nome: string | null | undefined, sem = 'quem assina pela loja') => String(nome ?? '').trim().split(/\s+/)[0] || sem;

/** "Impresso hoje, 15:20" / "Impresso em 18/01, 10:15" — `quando` vem do `quandoCurto`. */
export const comQuando = (rotulo: string, quando: string) => (quando.startsWith('hoje') ? `${rotulo} ${quando}` : `${rotulo} em ${quando}`);

/**
 * Por que o link de assinatura (ou o lembrete) não saiu pelo WhatsApp da loja, em linguagem de dono. `nome` = o primeiro
 * nome da pessoa (sem artigo: o sexo só chega pelo link — CI-14). O `wa.me` pronto, quando há, vem no botão ao lado.
 */
export function motivoDoEnvioDoContrato(resultado: ResultadoDoEnvio, nome: string): string {
  switch (resultado) {
    case 'fora_da_janela':
      return `O link não saiu pelo WhatsApp da loja: já passou de 24 horas da última mensagem de ${nome}, e o WhatsApp só deixa mandar dentro desse prazo. Mande pelo seu WhatsApp, com o texto pronto.`;
    case 'equipe_na_conversa':
      return `O link não saiu: alguém da equipe está na conversa com ${nome}, e o Regem não fala por cima. Mande pelo seu WhatsApp, com o texto pronto.`;
    case 'sem_telefone':
      return `O link não saiu: a ficha de ${nome} não tem um WhatsApp que dê para usar. O envelope continua esperando a assinatura; confira o número na admissão.`;
    case 'falhou':
      return 'O link não saiu: o WhatsApp da loja não aceitou o envio. Mande pelo seu WhatsApp, com o texto pronto, ou tente de novo com "Mandar um lembrete".';
    default:
      return '';
  }
}

/** O nome do arquivo como o servidor dá ("contrato-carla-souza.pdf"; o cabeçalho do nome não passa pela outra origem). */
export function nomeDoArquivo(tipo: TipoDoEnvelope | 'ficha_uniforme', nome: string, sufixo: string, ext: string): string {
  const base = String(nome ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50);
  const comeco = tipo === 'termo_imagem' ? 'termo-de-imagem' : tipo === 'ficha_uniforme' ? 'ficha-do-uniforme' : 'contrato';
  return `${comeco}${base ? `-${base}` : ''}${sufixo}.${ext}`;
}

/** A extensão pelo tipo do arquivo que voltou (a cópia anexada pode ser foto ou PDF). */
export function extensaoDe(mime: string): string {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  if (mime === 'image/jpeg') return 'jpg';
  return 'pdf';
}

/** Baixa o arquivo pelo navegador (o padrão da `lista-de-acordos.tsx`). */
export function baixar(blob: Blob, nome: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = nome;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Abre a aba do PDF JÁ no clique (antes de qualquer espera: depois dela, o navegador bloqueia a janela nova). Devolve a aba,
 * ou `null` se o navegador não deixou — aí o PDF é baixado.
 */
export function abrirAbaDoPdf(): Window | null {
  if (typeof window === 'undefined') return null;
  const aba = window.open('', '_blank');
  if (!aba) return null;
  try {
    aba.opener = null;
    aba.document.title = 'Abrindo o PDF…';
    aba.document.body.textContent = 'Abrindo o PDF…';
  } catch {
    // A aba abriu; o texto de espera é só um enfeite.
  }
  return aba;
}

/** Mostra o PDF na aba aberta no clique; sem a aba, baixa. Diz o que fez, para o aviso da tela. */
export function mostrarPdf(aba: Window | null, blob: Blob, nome: string): 'aberto' | 'baixado' {
  if (aba && !aba.closed) {
    const url = URL.createObjectURL(blob);
    aba.location.href = url;
    // O leitor de PDF da aba ainda lê o endereço depois de abrir: some só depois de um minuto.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return 'aberto';
  }
  baixar(blob, nome);
  return 'baixado';
}

/** Fecha a aba aberta no clique quando o PDF não veio (sem deixar uma aba em branco). */
export function fecharAba(aba: Window | null) {
  try {
    if (aba && !aba.closed) aba.close();
  } catch {
    // Nada a fazer: a aba já não é nossa.
  }
}
