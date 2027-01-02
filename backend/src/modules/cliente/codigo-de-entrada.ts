import { createHash, randomInt } from 'node:crypto';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { chaveTelefone, formasDaChaveTelefone } from '../../common/telefone-chave';
import { clienteOtp } from '../../db/schema';
import { linkDoWhatsapp, telefoneParaWhatsapp } from '../compras/pedido-texto';
import { sqlConversaNaJanela } from '../whatsapp/janela-da-conversa';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CÓDIGO DE ENTRADA EM "MINHA CONTA" (cardápio digital) — o que é igual nos dois caminhos por onde ele sai:
//  • a tela pede (`ClienteService.enviarOtp`): vai na conversa de quem escreveu para a loja nas últimas 24 h;
//  • o cliente pede pelo WhatsApp da loja (`WhatsappCloudService.processar`): o botão da tela abre a conversa com a mensagem
//    já escrita, e o código volta na resposta — sem modelo da Meta, e a conversa aberta também recebe os avisos do pedido.
// Pedido do dono de 30/12/2026: na loja da API oficial, o código ainda saía pelo número antigo, pelo n8n (ERR-2115).
// O número do código nunca fica guardado em claro: no banco vai o resumo, e na caixa de conversas, só `CODIGO_NA_CONVERSA`.

/** Quanto o código vale, quantos palpites ele aceita, o intervalo entre dois pedidos da tela e o teto por telefone. */
export const CODIGO_MINUTOS = 5;
export const CODIGO_TENTATIVAS = 5;
export const CODIGO_INTERVALO_SEG = 60;
export const CODIGOS_POR_TELEFONE = 5;
export const CODIGOS_JANELA_MS = 15 * 60 * 1000;

/** SHA-256 do código (o banco só guarda o resumo; a comparação é resumo com resumo). */
export const resumoDoCodigo = (codigo: string): string => createHash('sha256').update(codigo.trim()).digest('hex');

/** A mensagem que o botão da tela deixa escrita no WhatsApp do cliente. */
export const TEXTO_DO_PEDIDO = 'Quero o código para entrar na minha conta do cardápio.';

/** O que a equipe e o atendente leem na conversa no lugar do código. */
export const CODIGO_NA_CONVERSA = 'Código para entrar em "Minha conta" mandado ao cliente. O número não aparece aqui.';

export const MUITOS_CODIGOS = 'Você já pediu vários códigos. Espere 15 minutos e peça de novo.';

/** O código não achado para o telefone digitado: venceu, já foi usado, ou foi mandado a OUTRO telefone (ERR-2188). A mesma frase nos
 *  três casos: dizer qual contaria a quem tenta se aquele telefone pediu código. */
export const CODIGO_NAO_VALE = 'O código venceu ou é de outro telefone. Confira o telefone digitado ou peça um código novo.';

/** "(21) 98765-4321", ou nulo quando não tem a cara de um número do Brasil. */
function telefoneEscrito(telefone: string | null | undefined): string | null {
  const c = chaveTelefone(telefone) ?? '';
  return /^[1-9][0-9](9\d{8}|[2-5]\d{7})$/.test(c) ? `(${c.slice(0, 2)}) ${c.slice(2, -4)}-${c.slice(-4)}` : null;
}

/**
 * A mensagem do código. O nome da loja é o que o presidente escreveu: sem quebra de linha nem asterisco, que mudariam a mensagem.
 * `telefone`: o que recebe o código, e o único para o qual ele vale. Na noite de 01/01, quem digitou um número na página e escreveu de
 * outro WhatsApp recebia um código que a página recusava como "expirado" (ERR-2188): a mensagem agora diz o telefone.
 */
export function textoDoCodigoDeEntrada(codigo: string, loja: string | null | undefined, telefone?: string | null): string {
  const nome = String(loja ?? '').replace(/[\s*]+/g, ' ').trim();
  const tel = telefoneEscrito(telefone);
  return [
    `Seu código para entrar em *Minha conta*, no cardápio${nome ? ` ${nome}` : ' da loja'}:`,
    `*${codigo}*`,
    tel
      ? `Ele vale por ${CODIGO_MINUTOS} minutos e só para o telefone *${tel}*. Volte à página do cardápio, confira se o telefone digitado é esse e digite o código lá.`
      : `Ele vale por ${CODIGO_MINUTOS} minutos. Volte à página do cardápio e digite o código lá.`,
    'Não passe este código para ninguém, nem para a loja.',
  ].join('\n\n');
}

const semAcento = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const DA_CONTA = /\b(minha conta|entrar na conta|conta do cardapio|(entrar|acessar|logar|login) (no|na|o|do) (cardapio|site))\b/;
// Outros códigos que o cliente cita (o da entrega, o da portaria, o de desconto, o do Pix) e quem reclama de um código que não pediu.
const DE_OUTRA_COISA = /\b(entrega\w*|portaria|porteiro|predio|condominio|bloco|cupom|desconto|promocional|pix|barras)\b/;
const NAO_FOI_ELE = /\bnao (pedi|quero|solicitei|fui eu|foi eu)\b/;

/** O cliente está pedindo o código de "Minha conta"? A mensagem do botão, ou a mesma coisa dita com as palavras dele. */
export function pedeOCodigoDeEntrada(texto: string | null | undefined): boolean {
  const t = semAcento(String(texto ?? '').toLowerCase()).replace(/\s+/g, ' ').trim();
  if (!t || t.length > 160 || !/\bcodigo\b/.test(t)) return false;
  return DA_CONTA.test(t) && !DE_OUTRA_COISA.test(t) && !NAO_FOI_ELE.test(t);
}

/** O link que abre a conversa com a loja, com o pedido já escrito. Nulo: o Regem não tem o número da loja guardado. */
export function linkParaPedirOCodigo(numeroDaLoja: string | null | undefined): string | null {
  const numero = telefoneParaWhatsapp(numeroDaLoja);
  return numero ? linkDoWhatsapp(numero, TEXTO_DO_PEDIDO) : null;
}

/** O número da conversa aberta (o cliente escreveu para a loja nas últimas 24 h, pelo relógio do banco), ou nulo. */
export async function conversaAbertaCom(db: any, tenantId: string, telefone: string): Promise<string | null> {
  const chave = chaveTelefone(telefone);
  if (!chave) return null;
  const r: any = await db.execute(sql`
    select conversa.para from (select ${tenantId}::uuid as tenant_id, ${chave}::text as chave) b
      join ${sqlConversaNaJanela(sql`b.tenant_id`, sql`b.chave`)} conversa on true`);
  const para = (r?.rows ?? r ?? [])[0]?.para;
  return para ? String(para) : null;
}

/** As linhas de código deste telefone, em qualquer forma: a tela manda com o nono dígito, e o WhatsApp muitas vezes sem. */
export function codigosDoTelefone(tenantId: string, telefone: string) {
  const formas = formasDaChaveTelefone(chaveTelefone(telefone));
  return formas.length ? and(eq(clienteOtp.tenantId, tenantId), inArray(clienteOtp.telefone, formas)) : sql`false`;
}

export type CodigoGravado = { recente: Date } | { teto: true } | { id: string; codigo: string; expiraEm: Date };

/**
 * UM CÓDIGO NOVO POR TELEFONE A CADA MINUTO, e poucos por quarto de hora (segunda rodada da avaliação de segurança, B-02).
 * Cada código novo zera as tentativas e manda uma mensagem: sem intervalo por telefone, dois pedidos seguidos devolviam as
 * cinco tentativas a quem estava adivinhando. A decisão é tomada com o telefone travado (a tabela não tem índice único: dois
 * pedidos em paralelo gravavam dois códigos). Dentro do minuto, o pedido repetido não troca nada: o código que já foi segue
 * valendo, com as tentativas que ele tem.
 *
 * `peloDono`: quem pediu escreveu do próprio telefone — não é palpite de ninguém, e o código de antes pode não ter chegado.
 * Aí o minuto não vale (o resumo gravado não deixa mandar de novo o mesmo número); o teto por quarto de hora continua.
 */
export async function gravarCodigoDeEntrada(
  db: any,
  p: { tenantId: string; telefone: string; cabeMaisUm: (chave: string) => boolean; peloDono?: boolean },
): Promise<CodigoGravado> {
  const tel = chaveTelefone(p.telefone) ?? '';
  const chave = `${p.tenantId}:${tel}`;
  const codigo = String(randomInt(100000, 1000000)); // uniforme e imprevisível: [100000..999999]
  const expiraEm = new Date(Date.now() + CODIGO_MINUTOS * 60_000);
  return db.transaction(async (tx: any): Promise<CodigoGravado> => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('cliente-otp'), hashtext(${chave}))`);
    const doTelefone = codigosDoTelefone(p.tenantId, tel);
    if (!p.peloDono) {
      const [recente] = await tx
        .select({ expiraEm: clienteOtp.expiraEm })
        .from(clienteOtp)
        .where(and(doTelefone, sql`${clienteOtp.criadoEm} > now() - make_interval(secs => ${CODIGO_INTERVALO_SEG})`))
        .orderBy(desc(clienteOtp.criadoEm))
        .limit(1);
      if (recente) return { recente: recente.expiraEm };
    }
    if (!p.cabeMaisUm(chave)) return { teto: true };
    await tx.delete(clienteOtp).where(doTelefone);
    // Guarda só o resumo — o texto puro nunca vai ao banco.
    const [linha] = await tx
      .insert(clienteOtp)
      .values({ tenantId: p.tenantId, telefone: tel, codigoHash: resumoDoCodigo(codigo), expiraEm })
      .returning({ id: clienteOtp.id });
    return { id: linha.id, codigo, expiraEm };
  });
}

/** O código que não saiu não vale: a pessoa pode pedir outro na hora, sem esperar o minuto. */
export async function apagarCodigoDeEntrada(db: any, id: string): Promise<void> {
  await db.delete(clienteOtp).where(eq(clienteOtp.id, id));
}
