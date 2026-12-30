'use client';

import { useId, useState } from 'react';
import Link from 'next/link';
import type { SituacaoDaPonte } from '@/lib/atendimento';
import { COMO_FECHAR_A_JANELA_DA_99, COMO_RESPONDER_PELA_99, COMO_RETOMAR_A_PONTE, oQueFazerSemPc } from '@/lib/ponte-do-chat';

// A FAIXA DA PONTE DO CHAT no topo da tela Atendimento (ponte do chat do iFood e da 99, parte A2 — protótipo
// `mockups/regem-central-atendimento.html` v3). Desligada (ou sem leitura, como no servidor da loja): nada.
// Ligada: por canal conectado, por qual PC o chat passa e qual fica de reserva; algum canal sem PC respondendo: o aviso
// de que o que o Regem manda no chat espera a ponte voltar e, depois de 30 min, não sai mais (a regra do `pegar` em
// `ponte-chat.service.ts`). As mensagens dos clientes entram na fila na etapa 2; até lá a faixa não diz que entram aqui.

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

// TOPO COMPACTO (protótipo v9): as peças entram direto na LINHA do topo da tela (um `flex-wrap`). Ligada = um selo na
// linha, e por onde o chat passa fica a um clique (`aria-expanded`); sem sinal = o aviso à vista, numa linha só dele
// logo abaixo (`basis-full order-last`) — o que pede ação nunca fica escondido.
const LINHA_DE_BAIXO = 'order-last basis-full';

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
          <p
            key={m.canal}
            role="alert"
            data-ponte={`mudo-${m.canal}`}
            className={`${LINHA_DE_BAIXO} break-words rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm`}
          >
            <strong>
              ⚠️ O chat {DO[m.canal]} não está enviando{ha && ha !== 'agora' ? ` ${ha}` : ''}.
            </strong>{' '}
            O que o Regem escreve não chega ao cliente: responda pelo {TELA[m.canal]}. As conversas sem resposta entram nesta fila.
            {m.caixa !== null && (
              <>
                {' '}
                Há uma janela da 99 aberta na frente do chat{m.caixa ? ` ("${m.caixa}")` : ''}. Para voltar, {COMO_FECHAR_A_JANELA_DA_99}.
              </>
            )}
          </p>
        );
      })}
    </>
  );
}

export function FaixaDaPonte({ ponte, agora }: { ponte: SituacaoDaPonte | null; agora: number | null }) {
  const [aberto, setAberto] = useState(false);
  const idDetalhe = useId();
  if (!ponte || !ponte.ligada) return null;
  const canais = (Object.entries(ponte.canais) as [Canal, DoCanal | undefined][]).filter(
    (x): x is [Canal, DoCanal] => !!x[1] && x[0] in NOME,
  );
  if (!canais.length)
    return (
      <p className={`${LINHA_DE_BAIXO} rounded-lg border border-border bg-card px-3 py-2 text-sm text-secondary-foreground`} role="status" data-ponte="sem-canal">
        A ponte do chat está ligada, mas nem o iFood nem a 99 estão conectados nesta empresa.
      </p>
    );

  const parados = canais.filter(([, c]) => !c.responde && !soLendo(c));
  const semPc = parados.map(([k]) => k);
  // a página que não abriu no PC da ponte não é "sem sinal" nem falta de login (ERR-2103)
  const naoAbriu = parados.length > 0 && parados.every(([, c]) => c.naoAbriu === true);
  const passa = [porOndePassa(canais), porOndeLe(canais)].filter(Boolean).join(' · ');
  const ultima = haQuanto(ponte.ultimaMensagemEm, agora);
  // pausada pela pessoa no PC (mig 368): o que fazer é retomar lá, não "entrar no iFood"
  const pausadas = ponte.pausadas ?? [];
  // a 99 fora do ar (ERR-556): as conversas com mensagem esperando o chat voltar
  const semAbrir = ponte.chat99SemAbrir ?? 0;
  const mudos = (ponte.mudos ?? []).filter((m) => m.canal in NOME && !semPc.includes(m.canal));

  if (semPc.length)
    return (
      <>
      <div
        className={`${LINHA_DE_BAIXO} flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm`}
        role="alert"
        data-ponte="sem-sinal"
      >
        <span className="rounded-full bg-destructive/15 px-2 py-0.5 text-xs font-bold text-destructive">
          ⚠️{' '}
          {naoAbriu && !pausadas.length
            ? `A página ${semPc.map((k) => DO[k]).join(' e ')} não abriu`
            : `Ponte do chat ${pausadas.length ? 'pausada' : 'sem sinal'} ${semPc.map((k) => NO[k]).join(' e ')}`}
        </span>
        <span className="min-w-0 flex-1 basis-64 break-words">
          O que o Regem manda no chat (saiu para entrega, entregador chegando) espera a ponte voltar; o que passar de
          30 min não sai mais.{' '}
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
        </span>
      </div>
      <CanaisMudos mudos={mudos} agora={agora} />
      </>
    );

  const detalhe = [passa, pausadas.length ? `pausada: ${pausadas.join(' e ')}` : '', ultima ? `última mensagem do cliente ${ultima}` : '']
    .filter(Boolean)
    .join(' · ');
  return (
    <>
      <span className="contents" data-ponte="ligada">
        <button
          type="button"
          aria-expanded={aberto}
          aria-controls={idDetalhe}
          onClick={() => setAberto((a) => !a)}
          className="inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap rounded-full border border-ok/40 bg-ok/15 px-3 text-xs font-bold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span aria-hidden="true">🔗</span> Ponte do chat ligada
          <span aria-hidden="true" className="text-secondary-foreground">
            {aberto ? '▴' : '▾'}
          </span>
        </button>
      </span>
      <p id={idDetalhe} hidden={!aberto} className={`${LINHA_DE_BAIXO} break-words rounded-lg border border-border bg-card px-3 py-2 text-sm text-secondary-foreground`}>
        {detalhe || 'A ponte do chat está ligada.'}
      </p>
      {semAbrir > 0 && (
        <p
          role="alert"
          data-ponte="chat-99-sem-abrir"
          className={`${LINHA_DE_BAIXO} break-words rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm`}
        >
          <strong>⚠️ O chat da 99 não está abrindo agora</strong> ({semAbrir === 1 ? '1 conversa esperando' : `${semAbrir} conversas esperando`}). O Regem
          tenta de novo sozinho por até 30 min; se for urgente, fale com o cliente pelo app da 99.
        </p>
      )}
      <CanaisMudos mudos={mudos} agora={agora} />
    </>
  );
}
