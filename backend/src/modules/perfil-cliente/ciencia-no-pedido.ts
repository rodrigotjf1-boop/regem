import { sql } from 'drizzle-orm';
import { perfilSoComAviso } from './aviso-do-perfil';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CIÊNCIA NO PEDIDO (decisão do dono de 31/12/2026: "não deveríamos ter que pedir… quando o usuário se cadastra e faz pedido já deve
// ter um aceite de ciência dessa prática"). Guardar os pedidos que o cliente faz com a própria loja, para atender melhor e fazer ofertas
// dela, é LEGÍTIMO INTERESSE (LGPD art. 7º, IX e art. 10, I; o exemplo 5 do guia da ANPD de fev/2024): não se pede permissão, se AVISA —
// por escrito (CDC art. 43 §2º), à vista (LGPD arts. 9º e 10 §2º) e com a saída sempre aberta.
//  • no cardápio, a frase curta fica no rodapé fixo, logo acima do botão que envia (no fim da rolagem dava para enviar sem vê-la), e
//    "Saiba mais" abre o resto; a tela manda a VERSÃO da frase que mostrou, e só ela vale como prova;
//  • no pedido pelo atendente, a frase vai no resumo para conferir, a quem ainda não a recebeu; o "Pode registrar" registra a ciência;
//  • o pedido nunca depende disto: a gravação que falha vira aviso no log, e a do próximo pedido grava;
//  • quem disse "não quero ser analisado" continua fora: a escolha dele vence o aviso (`calculo-do-perfil.ts`);
//  • iFood, 99 e Anota AI não passam por aqui: o cliente não viu a frase.
// A posse do telefone (V79) não se exige: o perfil é da equipe, e o cliente só vê o dele com o código do WhatsApp.

/** Mudou o texto, muda a versão: o histórico prova o que cada cliente leu. */
export const CIENCIA_NO_CARDAPIO = {
  versao: '2026-12-31-pedido',
  /** Sempre à vista, acima do botão. */
  texto: 'Ao enviar, você fica ciente de que a loja guarda os seus pedidos para atender você melhor e fazer ofertas do seu gosto.',
  /** O que "Saiba mais" abre. */
  detalhe:
    'Ela guarda os pedidos que você faz e já fez direto com ela: itens, dias e horários, valores, pagamento, avaliações e reclamações. ' +
    'Não vendemos seus dados. Para não participar, use a Privacidade do seu Perfil ou mande PRIVACIDADE no WhatsApp.',
};
/** O que fica gravado como prova: a frase e o que o "Saiba mais" trazia. */
export const PROVA_DO_CARDAPIO = `${CIENCIA_NO_CARDAPIO.texto} [Saiba mais: ${CIENCIA_NO_CARDAPIO.detalhe}]`;

export const CIENCIA_NA_CONVERSA = {
  versao: '2026-12-31-whatsapp',
  texto:
    '_Ao registrar, você fica ciente de que a loja guarda os pedidos que você faz e já fez direto com ela (itens, dias e horários, valores, ' +
    'pagamento, avaliações e reclamações) para atender você melhor e fazer ofertas do seu gosto. Para não participar, mande PRIVACIDADE._',
};

/** Desta data em diante, todo texto do aviso fala das ofertas: quem leu um deles não recebe a frase de novo na conversa. */
const DESDE = '2026-12-31';

const linhas = (r: any): any[] => r?.rows ?? r ?? [];

/** O que o fechamento do cardápio mostra. `null` = a regra ou o módulo desligado (nada se guarda, nada se diz). */
export function cienciaDoCardapio(moduloLigado: boolean) {
  return moduloLigado && perfilSoComAviso() ? CIENCIA_NO_CARDAPIO : null;
}

/** Este cliente ainda não recebeu a frase? (o número novo, sem cadastro, também não). Falhou a leitura: `false`, e o pedido segue. */
export async function faltaACiencia(db: any, tenantId: string, clienteId: string | null | undefined): Promise<boolean> {
  if (!perfilSoComAviso()) return false;
  try {
    const [r] = linhas(
      await db.execute(sql`
        select exists (select 1 from modulo_ativacao where tenant_id = ${tenantId}::uuid and modulo = 'perfil_cliente' and ativo)
           and not exists (select 1 from cliente_aviso_perfil av
                            where av.tenant_id = ${tenantId}::uuid and av.cliente_id = ${clienteId ?? null}::uuid and av.versao >= ${DESDE}) as falta`),
    );
    return r?.falta === true;
  } catch {
    return false;
  }
}

/**
 * Grava a ciência do pedido que ACABOU de entrar. `versao` = a que a tela mostrou (do navegador: só vale a que o servidor mostra hoje) ou
 * a da conversa. O texto gravado é sempre o DESTE arquivo. Repetir não muda a primeira. Devolve se gravou.
 */
export async function registrarCiencia(db: any, p: { tenantId: string; clienteId: string | null | undefined; versao: unknown }): Promise<boolean> {
  if (!p.clienteId || !perfilSoComAviso()) return false;
  const lida = [
    { versao: CIENCIA_NO_CARDAPIO.versao, texto: PROVA_DO_CARDAPIO, origem: 'cardapio_pedido' },
    { ...CIENCIA_NA_CONVERSA, origem: 'whatsapp' },
  ].find((c) => c.versao === p.versao);
  if (!lida) return false;
  const r = await db.execute(sql`
    insert into cliente_aviso_perfil (tenant_id, cliente_id, versao, texto, resposta, origem)
    select ${p.tenantId}::uuid, ${p.clienteId}::uuid, ${lida.versao}, ${lida.texto}, 'continuou', ${lida.origem}
     where exists (select 1 from modulo_ativacao where tenant_id = ${p.tenantId}::uuid and modulo = 'perfil_cliente' and ativo)
    on conflict (cliente_id, versao) do nothing
    returning id`);
  return linhas(r).length > 0;
}
