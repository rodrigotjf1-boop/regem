'use client';

import { porOndeLe, porOndePassa, soLendo } from '@/components/atendimento/faixa-da-ponte';
import { COMO_RETOMAR_A_PONTE, oQueFazerSemPc } from '@/lib/ponte-do-chat';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PONTE DO CHAT EM EQUIPAMENTOS (peça 6 do protótipo de conexão, `mockups/regem-conexao-servidor.html` #p7): por loja,
// por qual PC passa o chat de cada canal conectado e qual fica de reserva — a mesma conta da faixa do Atendimento
// (`quemResponde`, que vem pronta em `e.ponte.canais`). Canal sem PC respondendo: o aviso, com o que fazer. Só aparece na
// nuvem (no servidor da loja a lista vem sem `ponte`) e com ao menos uma ponte cadastrada.

type Canal = 'ifood' | '99food';
type DoCanal = { responde: { nome: string; maquina: string | null } | null; reservas: string[]; lendo: string[]; naoAbriu: boolean };
const NO: Record<Canal, string> = { ifood: 'no iFood', '99food': 'na 99' };

const pcDa = (e: any): string => e.ponte?.maquina || e.nome;

export function FaixaDaPonteNosPcs({ lista, nomeDaLoja }: { lista: any[]; nomeDaLoja: (unidadeId: string | null) => string }) {
  const pontes = lista.filter((e) => e.tipo === 'ponte_chat' && e.ativo !== false && e.ponte);
  if (!pontes.length) return null;
  if (!pontes.some((e) => e.ponte.ligada))
    return (
      <p className="rounded-md border-l-4 border-input bg-secondary px-3 py-2 text-sm" role="status" data-ponte-pcs="desligada">
        <strong>Ponte do chat desligada:</strong> as mensagens do chat do iFood e da 99 não entram no Atendimento. Ligue em Delivery ›
        Configurações › Atendimento, no grupo “iFood e 99 · chat pela ponte”.
      </p>
    );
  // Por loja quando há pontes em mais de uma (a sem loja entra em todas): a regra de quem responde é por loja.
  const nomeadas = [...new Set(pontes.map((e) => e.unidadeId).filter(Boolean))] as string[];
  const varias = nomeadas.length > 1;
  const lojas: (string | null)[] = varias ? nomeadas : [null];
  const linhas = lojas.map((u) => {
    const daLoja = pontes.filter((e) => !u || !e.unidadeId || e.unidadeId === u);
    const canais: [Canal, DoCanal][] = (['ifood', '99food'] as Canal[])
      .filter((c) => daLoja.some((e) => c in (e.ponte.canais ?? {})))
      .map((c): [Canal, DoCanal] => {
        const responde = daLoja.find((e) => e.ponte.canais?.[c] === 'responde');
        // as que dão sinal e estão sem o chat: a página não abriu em todas (ERR-2103), ou há onde entrar com o login?
        const semChat = daLoja.filter((e) => e.ponte.viva && !e.ponte.pausadaEm && e.ponte.canais?.[c] === 'fora');
        return [
          c,
          {
            responde: responde ? { nome: pcDa(responde), maquina: responde.ponte.maquina ?? null } : null,
            reservas: daLoja.filter((e) => e.ponte.canais?.[c] === 'reserva').map(pcDa),
            // 4a (a 99): lê o chat, mas ainda não envia — não é "nenhum PC"
            lendo: daLoja.filter((e) => e.ponte.canais?.[c] === 'lendo').map(pcDa),
            naoAbriu: semChat.length > 0 && semChat.every((e) => e.ponte.naoAbriu?.includes(c)),
          },
        ];
      });
    const parados = canais.filter(([, c]) => !c.responde && !soLendo(c)).map(([canal, c]) => ({ canal, naoAbriu: c.naoAbriu }));
    const semPc = parados.map((c) => c.canal);
    // pausada pela pessoa no PC (mig 368), com sinal: a faixa diz onde retomar em vez de "entre no iFood"
    const pausadas = daLoja.filter((e) => e.ponte.pausadaEm && e.ponte.viva).map(pcDa);
    return { u, canais, parados, semPc, pausadas, passa: [porOndePassa(canais), porOndeLe(canais)].filter(Boolean).join(' · ') };
  });
  const comAviso = linhas.some((l) => l.semPc.length);
  const semCanal = linhas.every((l) => !l.canais.length);
  if (semCanal)
    return (
      <p className="rounded-md border-l-4 border-input bg-secondary px-3 py-2 text-sm" role="status" data-ponte-pcs="sem-canal">
        <strong>Ponte do chat ligada,</strong> mas nem o iFood nem a 99 estão conectados nesta empresa.
      </p>
    );
  return (
    <div
      className={`space-y-1 rounded-md border-l-4 px-3 py-2 text-sm ${comAviso ? 'border-destructive bg-destructive/10' : 'border-ok bg-ok/10'}`}
      role={comAviso ? 'alert' : 'status'}
      data-ponte-pcs={comAviso ? 'aviso' : 'ok'}
    >
      {linhas.map((l) => (
        <p key={l.u ?? 'todas'} className="break-words">
          {varias && <strong>{l.u ? nomeDaLoja(l.u) : 'Todas as lojas'}: </strong>}
          {l.semPc.length ? (
            <>
              <strong>Nenhum PC responde o chat {l.semPc.map((k) => NO[k]).join(' e ')} agora.</strong> O que o Regem manda no chat
              espera a ponte voltar; o que passar de 30 min não sai mais.{' '}
              {l.pausadas.length ? (
                <>
                  A ponte está pausada {l.pausadas.length > 1 ? 'nos PCs' : 'no PC'} {l.pausadas.join(' e ')}. {COMO_RETOMAR_A_PONTE}
                </>
              ) : (
                oQueFazerSemPc(l.parados)
              )}
              {l.passa ? ` · ${l.passa}` : ''}
            </>
          ) : (
            <>
              <strong>Ponte do chat em ordem:</strong> {l.passa}.{l.pausadas.length ? ` Pausada no ${l.pausadas.join(' e ')}.` : ''}
            </>
          )}
        </p>
      ))}
    </div>
  );
}
