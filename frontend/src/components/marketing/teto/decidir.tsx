'use client';

import { useRef, useState } from 'react';
import { apiCampanhasComTeto } from '@/lib/api-campanhas-com-teto';
import { MOTIVOS_DO_NAO, doRegem, type MotivoDoNao, type PropostaAberta } from '@/lib/campanhas-com-teto';
import type { Nomeada } from '@/lib/conciliacao';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { FiltroSelect } from '@/components/ui/lista';
import { CampoDaMensagem, useMensagem } from './campo-da-mensagem';
import { useEnvioDaCampanha } from './envio';
import { Balao, Dica, Quadro } from './pecas';

// O QUE SE DECIDE SEM MANDAR NADA: mudar o texto, usar o que a lei deixa, "Agora não" e pedir uma campanha. Nenhum pede o PIN.

type Comum = { aoFechar: () => void; aoFeito: () => void; aoReler: () => void; voltarPara: string };
const SEM_RESPOSTA = 'Não sei se ficou guardado. Toque de novo: nada se repete.';

/** O texto novo da que espera, ou outro no lugar do que a lei segurou. */
export function MudarOTexto({ c, aoFechar, aoFeito, aoReler, voltarPara }: Comum & { c: PropostaAberta }) {
  const envio = useEnvioDaCampanha({ aoReler });
  const segurada = c.sit === 'segurada';
  const m = useMensagem(segurada ? (c.lei?.troca ?? c.mensagem) : c.mensagem);
  const guardar = () =>
    void envio.mandar(
      () => apiCampanhasComTeto.mudarOTexto(c.id, c.versao, m.limpo),
      () => {
        toast.success(segurada ? 'Virou proposta.' : 'Guardado.');
        aoFeito();
      },
      { falha: 'Não consegui guardar o texto agora.', semResposta: SEM_RESPOSTA },
    );
  return (
    <Quadro
      titulo={segurada ? 'Escrever outra' : 'Mudar o texto'} botao="Guardar" pronto={m.cabe && !m.segura} envio={envio} aoFechar={aoFechar} aoMandar={guardar} voltarPara={voltarPara} focoNoCampo leiJaDita={!!m.segura}
      aoUsar={m.setTexto}
    >
      <CampoDaMensagem id="campanha-texto" rotulo="A mensagem" m={m} dica={'Eu confiro de novo se a lei deixa. O "responda SAIR" entra sozinho.'} />
    </Quadro>
  );
}

export function UsarEsteTexto({ c, aoFechar, aoFeito, aoReler, voltarPara }: Comum & { c: PropostaAberta }) {
  const envio = useEnvioDaCampanha({ aoReler });
  const usar = () =>
    void envio.mandar(
      () => apiCampanhasComTeto.usar(c.id, c.versao),
      () => {
        toast.success('Virou proposta.');
        aoFeito();
      },
      { falha: 'Não consegui usar o texto agora.', semResposta: SEM_RESPOSTA },
    );
  return (
    <Quadro titulo="Usar este texto" botao="Usar" pronto envio={envio} aoFechar={aoFechar} aoMandar={usar} voltarPara={voltarPara}>
      <Balao texto={c.lei?.troca ?? ''} />
      <Dica>Vira uma proposta, com público, hora e custo. Nada sai agora.</Dica>
    </Quadro>
  );
}

export function AgoraNao({ c, aoFechar, aoFeito, aoReler, voltarPara }: Comum & { c: PropostaAberta }) {
  const envio = useEnvioDaCampanha({ aoReler });
  const [motivo, setMotivo] = useState<MotivoDoNao | ''>('');
  const guardar = () => {
    if (!motivo) return;
    void envio.mandar(
      () => apiCampanhasComTeto.agoraNao(c.id, c.versao, motivo),
      () => {
        toast.success('Guardado. Não insisto.');
        aoFeito();
      },
      { falha: 'Não consegui guardar agora.', semResposta: SEM_RESPOSTA },
    );
  };
  return (
    <Quadro titulo="Agora não" botao="Guardar" pronto={!!motivo} envio={envio} aoFechar={aoFechar} aoMandar={guardar} voltarPara={voltarPara} focoNoCampo>
      <fieldset className="space-y-2">
        <legend className="mb-1 font-semibold">Por quê</legend>
        {MOTIVOS_DO_NAO.map((x, i) => (
          <label key={x.motivo} htmlFor={`campanha-nao-${x.motivo}`} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-md border border-input bg-card p-3">
            <input
              id={`campanha-nao-${x.motivo}`} type="radio" name="campanha-nao" checked={motivo === x.motivo} onChange={() => setMotivo(x.motivo)} data-foco-inicial={i === 0 || undefined}
              className="mt-0.5 h-5 w-5 flex-none accent-[hsl(var(--primary))]"
            />
            <span className="min-w-0 break-words">
              <b className="block">{x.rotulo}</b>
              {doRegem(c) && x.depois}
            </span>
          </label>
        ))}
      </fieldset>
      {!doRegem(c) && <Dica>Ela sai da lista. Nada foi mandado.</Dica>}
    </Quadro>
  );
}

/** O gerente pede ao presidente que mande esta. */
export function PedirAoPresidente({ c, aoFechar, aoFeito, aoReler, voltarPara }: Comum & { c: PropostaAberta }) {
  const envio = useEnvioDaCampanha({ aoReler });
  const pedir = () =>
    void envio.mandar(
      () => apiCampanhasComTeto.pedirEsta(c.id),
      () => {
        toast.success('Pedido. Você recebe a resposta por aqui.', 6000);
        aoFeito();
      },
      { falha: 'Não consegui pedir agora.', semResposta: 'Toque de novo: se o pedido já foi, não vai duas vezes.' },
    );
  return (
    <Quadro titulo="Pedir ao presidente" botao="Pedir" pronto envio={envio} aoFechar={aoFechar} aoMandar={pedir} voltarPara={voltarPara}>
      <p className="break-words">O presidente passa a ver que você pediu a campanha &quot;{c.nome}&quot;.</p>
      <Dica>Quem manda é ele, com o PIN dele. Se ele mandar, aqui aparece &quot;Marcada&quot;.</Dica>
    </Quadro>
  );
}

/** O gerente diz o que quer divulgar; o Regem monta o público, a hora e o custo. */
export function PedirUmaCampanha({ lojas, aoFechar, aoFeito, aoReler, voltarPara }: Comum & { lojas: readonly Nomeada[] }) {
  const envio = useEnvioDaCampanha({ aoReler });
  const m = useMensagem('');
  const [loja, setLoja] = useState('');
  // A chave muda com o que foi escrito: repetir o mesmo pedido não cria outro, e um pedido novo não é tomado pelo velho (V149).
  const chave = useRef<{ de: string; id: string } | null>(null);
  const pedir = () => {
    const de = `${loja}|${m.limpo}`;
    if (chave.current?.de !== de) chave.current = { de, id: uuid() };
    const pedido = chave.current.id;
    void envio.mandar(
      () => apiCampanhasComTeto.pedirNova({ pedido, texto: m.limpo, ...(loja ? { lojaId: loja } : {}) }),
      () => {
        toast.success('Pedido. Eu monto e mando ao presidente.', 6000);
        aoFeito();
      },
      { falha: 'Não consegui pedir agora.', semResposta: 'Toque de novo: se o pedido já foi, não vai duas vezes.' },
    );
  };
  return (
    <Quadro titulo="Pedir uma campanha" botao="Pedir" pronto={m.cabe && !m.segura} envio={envio} aoFechar={aoFechar} aoMandar={pedir} voltarPara={voltarPara} focoNoCampo leiJaDita={!!m.segura} aoUsar={m.setTexto}>
      <CampoDaMensagem id="campanha-ideia" rotulo="O que você quer divulgar" m={m} dica="Escreva como o cliente vai ler. Eu monto o público, a hora e o custo, e o presidente decide." />
      {lojas.length > 1 && <FiltroSelect id="campanha-ideia-loja" rotulo="A loja" todos="Todas as lojas" opcoes={lojas.map((l) => ({ v: l.id, rotulo: l.nome }))} valor={loja} aoMudar={setLoja} />}
    </Quadro>
  );
}
