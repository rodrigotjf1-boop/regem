'use client';

import Link from 'next/link';
import type { SituacaoDaPonte } from '@/lib/atendimento';
import { AvisoEmLinha } from '@/components/atendimento/limpo/aviso-em-linha';
import { COMO_FECHAR_A_JANELA_DA_99, COMO_RESPONDER_PELA_99, COMO_RETOMAR_A_PONTE, oQueFazerSemPc } from '@/lib/ponte-do-chat';

// A FAIXA DA PONTE DO CHAT no alto da tela Atendimento (ponte do chat do iFood e da 99, parte A2 — protótipo
// `mockups/regem-central-atendimento.html` v3). Desligada (ou sem leitura, como no servidor da loja): nada.
// Só o que pede ação fica à vista, uma linha cada (protótipo `mockups/regem-atendimento-limpo.html`): canal sem PC respondendo — o
// que o Regem manda no chat espera a ponte voltar e, depois de 30 min, não sai mais (a regra do `pegar` em `ponte-chat.service.ts`) —,
// a página que não abriu, o canal que parou de enviar. Ligada e respondendo, por qual PC o chat passa vai ao menu "Mais".

type Canal = 'ifood' | '99food';
/** `lendo` (4a, a 99): as pontes que LEEM o chat do canal, mas ainda não enviam por ele (servidor antigo: não vem). */
type DoCanal = { responde: { nome: string; maquina: string | null } | null; reservas: string[]; lendo?: string[]; naoAbriu?: boolean };

const NOME: Record<Canal, string> = { ifood: 'iFood', '99food': '99' };
const NO: Record<Canal, string> = { ifood: 'no iFood', '99food': 'na 99' };
const DO: Record<Canal, string> = { ifood: 'do iFood', '99food': 'da 99' };
const TELA: Record<Canal, string> = { ifood: 'Gestor de Pedidos do iFood', '99food': 'portal da 99' };

/** O canal sem PC respondendo, mas que alguma ponte LÊ: as mensagens entram no Atendimento — não é "sem sinal". */
export const soLendo = (c: DoCanal) => !c.responde && !!c.lendo?.length;

/**
 * "99 só lendo pela ponte do PC do delivery: para a resposta sair por ela, … › Responder pela 99 neste PC (ou responda pelo
 * portal da 99)" — os canais que a ponte lê, mas não envia (na 99, o item do menu da ponte que liga o envio — ERR-543).
 */
export function porOndeLe(canais: [Canal, DoCanal][]): string {
  return canais
    .filter(([, c]) => soLendo(c))
    .map(([k, c]) =>
      k === '99food'
        ? `${NOME[k]} só lendo pela ponte do ${c.lendo!.join(' e ')}: ${COMO_RESPONDER_PELA_99} (ou responda pelo portal ${DO[k]})`
        : `${NOME[k]} só lendo pela ponte do ${c.lendo!.join(' e ')}: responda pelo portal ${DO[k]}`,
    )
    .join(' · ');
}

/** "agora" / "há 3 min" / "há 2 h" / "há 3 dias" — `agora` só existe depois de montar (V35). */
export function haQuanto(iso: string | null, agora: number | null): string | null {
  if (!iso || agora === null) return null;
  const min = Math.max(0, Math.floor((agora - new Date(iso).getTime()) / 60_000));
  if (min < 1) return 'agora';
  if (min < 60) return `há ${min} min`;
  return min < 48 * 60 ? `há ${Math.floor(min / 60)} h` : `há ${Math.floor(min / 1440)} dias`;
}

/** "iFood e 99 pela ponte do PC do delivery · reserva do iFood: Servidor da loja" (os canais que têm PC respondendo). */
export function porOndePassa(canais: [Canal, DoCanal][]): string {
  const comPc = canais.filter(([, c]) => c.responde);
  if (!comPc.length) return '';
  const nomes = new Set(comPc.map(([, c]) => c.responde!.nome));
  const partes =
    nomes.size === 1
      ? [`${comPc.map(([k]) => NOME[k]).join(' e ')} pela ponte do ${comPc[0][1].responde!.nome}`]
      : comPc.map(([k, c]) => `${NOME[k]} pela ponte do ${c.responde!.nome}`);
  for (const [k, c] of comPc)
    if (c.reservas.length) partes.push(`reserva${canais.length > 1 ? ` do ${NOME[k]}` : ''}: ${c.reservas.join(' e ')}`);
  return partes.join(' · ');
}

/** Os canais conectados que a ponte atende. */
const canaisDaPonte = (ponte: Extract<SituacaoDaPonte, { ligada: true }>) =>
  (Object.entries(ponte.canais) as [Canal, DoCanal | undefined][]).filter((x): x is [Canal, DoCanal] => !!x[1] && x[0] in NOME);
const semPcRespondendo = (canais: [Canal, DoCanal][]) => canais.filter(([, c]) => !c.responde && !soLendo(c));

/** Por onde o chat passa, para o menu "Mais" da tela. `null` = nada a dizer ali: ponte desligada, ou sem PC (aí quem fala é a faixa). */
export function porOndeOChatPassa(ponte: SituacaoDaPonte | null, agora: number | null): { marca: 'ligada' | 'sem-canal'; texto: string } | null {
  if (!ponte?.ligada) return null;
  const canais = canaisDaPonte(ponte);
  if (!canais.length) return { marca: 'sem-canal', texto: 'A ponte do chat está ligada, mas nem o iFood nem a 99 estão conectados nesta empresa.' };
  if (semPcRespondendo(canais).length) return null;
  const pausadas = ponte.pausadas ?? [];
  const ultima = haQuanto(ponte.ultimaMensagemEm, agora);
  const texto = [porOndePassa(canais), porOndeLe(canais), pausadas.length ? `pausada: ${pausadas.join(' e ')}` : '', ultima ? `última mensagem do cliente ${ultima}` : '']
    .filter(Boolean)
    .join(' · ');
  return { marca: 'ligada', texto: texto || 'A ponte do chat está ligada.' };
}

/**
 * O canal que parou de ENVIAR (ERR-1942): a ponte está ligada e logada, lê o cliente, e nada do que o Regem escreve sai. Uma
 * linha por canal. O canal sem PC respondendo fica de fora: a causa é essa, e a linha dele já diz o que fazer.
 */
function CanaisMudos({ mudos, agora }: { mudos: { canal: Canal; desde: string; caixa: string | null }[]; agora: number | null }) {
  return (
    <>
      {mudos.map((m) => {
        const ha = haQuanto(m.desde, agora);
        return (
          <AvisoEmLinha
            key={m.canal}
            marca={`mudo-${m.canal}`}
            detalhe={
              <>
                O que o Regem escreve não chega ao cliente. As conversas sem resposta entram nesta fila.
                {m.caixa !== null && (
                  <>
                    {' '}
                    Há uma janela da 99 aberta na frente do chat{m.caixa ? ` ("${m.caixa}")` : ''}. Para voltar, {COMO_FECHAR_A_JANELA_DA_99}.
                  </>
                )}
              </>
            }
          >
            <strong>
              ⚠️ O chat {DO[m.canal]} não está enviando{ha && ha !== 'agora' ? ` ${ha}` : ''}.
            </strong>{' '}
            Responda pelo {TELA[m.canal]}.
          </AvisoEmLinha>
        );
      })}
    </>
  );
}

export function FaixaDaPonte({ ponte, agora }: { ponte: SituacaoDaPonte | null; agora: number | null }) {
  if (!ponte?.ligada) return null;
  const canais = canaisDaPonte(ponte);
  if (!canais.length) return null;

  const parados = semPcRespondendo(canais);
  const semPc = parados.map(([k]) => k);
  // a página que não abriu no PC da ponte não é "sem sinal" nem falta de login (ERR-2103)
  const naoAbriu = parados.length > 0 && parados.every(([, c]) => c.naoAbriu === true);
  const passa = [porOndePassa(canais), porOndeLe(canais)].filter(Boolean).join(' · ');
  // pausada pela pessoa no PC (mig 368): o que fazer é retomar lá, não "entrar no iFood"
  const pausadas = ponte.pausadas ?? [];
  // a 99 fora do ar (ERR-556): as conversas com mensagem esperando o chat voltar
  const semAbrir = ponte.chat99SemAbrir ?? 0;
  const mudos = (ponte.mudos ?? []).filter((m) => m.canal in NOME && !semPc.includes(m.canal));

  return (
    <>
      {semPc.length > 0 && (
        <AvisoEmLinha
          marca="sem-sinal"
          detalhe={
            <>
              O que o Regem manda no chat (saiu para entrega, entregador chegando) espera a ponte voltar; o que passar de 30 min não sai mais.{' '}
              {pausadas.length ? (
                <>
                  Pausada pela loja: {pausadas.join(' e ')}. {COMO_RETOMAR_A_PONTE}
                </>
              ) : ponte.pontes ? (
                oQueFazerSemPc(parados.map(([canal, c]) => ({ canal, naoAbriu: c.naoAbriu === true })))
              ) : (
                <>
                  Nenhum PC está cadastrado como ponte: cadastre e pareie em{' '}
                  <Link href="/equipamentos" className="font-semibold underline underline-offset-2">
                    Configurações › Equipamentos
                  </Link>
                  .
                </>
              )}
              {passa && <span className="text-secondary-foreground"> · {passa}</span>}
            </>
          }
        >
          <strong>
            ⚠️{' '}
            {naoAbriu && !pausadas.length
              ? `A página ${semPc.map((k) => DO[k]).join(' e ')} não abriu`
              : `Ponte do chat ${pausadas.length ? 'pausada' : 'sem sinal'} ${semPc.map((k) => NO[k]).join(' e ')}`}
            .
          </strong>{' '}
          O que o Regem manda no chat espera a ponte voltar.
        </AvisoEmLinha>
      )}
      {!semPc.length && semAbrir > 0 && (
        <AvisoEmLinha marca="chat-99-sem-abrir" detalhe="O Regem tenta de novo sozinho por até 30 min; se for urgente, fale com o cliente pelo app da 99.">
          <strong>⚠️ O chat da 99 não está abrindo agora</strong> ({semAbrir === 1 ? '1 conversa esperando' : `${semAbrir} conversas esperando`}).
        </AvisoEmLinha>
      )}
      <CanaisMudos mudos={mudos} agora={agora} />
    </>
  );
}
