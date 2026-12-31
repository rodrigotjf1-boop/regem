'use client';

import { useRef, useState } from 'react';
import { apiCampanhasComTeto } from '@/lib/api-campanhas-com-teto';
import { fraseDeMandar, pessoas, quandoEscrito, type PropostaAberta } from '@/lib/campanhas-com-teto';
import { emReais, nomeDoMes } from '@/lib/conciliacao';
import { escreveu } from '@/lib/lucro-do-prato';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { Par, Pares } from '@/components/financeiro/contas/pecas';
import { BlocoDoPin, usePin } from '@/components/financeiro/contas/pin';
import { EscrevaAFrase } from '@/components/lucro/dialogo-de-precos';
import { Valor } from '@/components/lucro/pecas';
import { useEnvioDaCampanha } from './envio';
import { Dica, Quadro } from './pecas';

type DeUmaCampanha = {
  c: PropostaAberta;
  hoje: string;
  aoFechar: () => void;
  /** Deu certo: a campanha mudou de situação. */
  aoFeito: () => void;
  aoReler: () => void;
  voltarPara: string;
};

/** Mandar só com a frase e o PIN. A lista de quem recebe é refeita na hora: quem pediu para sair no meio tempo já não está nela. */
export function MandarACampanha({ c, hoje, aoFechar, aoFeito, aoReler, voltarPara }: DeUmaCampanha) {
  const p = usePin(apiCampanhasComTeto.pin);
  const envio = useEnvioDaCampanha({ p, aoReler });
  const [dita, setDita] = useState('');
  // Uma chave só enquanto o diálogo está aberto: a resposta que se perdeu não vira uma segunda campanha (V149).
  const pedido = useRef(uuid()).current;
  const frase = fraseDeMandar(c.numero);
  const quantos = c.quem?.recebem ?? 0;
  const conta = c.conta;
  const pronto = quantos > 0 && escreveu(dita, frase) && p.completo && !p.travado;
  const mandar = () => {
    if (!pronto) return;
    void envio.mandar(
      () => apiCampanhasComTeto.mandar(c.id, { pedido, versao: c.versao, quantos, frase, pin: p.pin }),
      () => {
        toast.success('Marcada. Dá para desistir até a hora de sair.', 6000);
        aoFeito();
      },
      { falha: 'Não consegui mandar agora.', semResposta: 'Digite o PIN e toque de novo: se ela já foi marcada, não vai duas vezes.' },
    );
  };
  return (
    <Quadro titulo="Mandar a campanha" botao="Mandar" pronto={pronto} envio={envio} p={p} aoFechar={aoFechar} aoMandar={mandar} voltarPara={voltarPara}>
      <Pares>
        <Par rotulo="Para">{pessoas(quantos)}</Par>
        <Par rotulo="Sai">
          {quandoEscrito(c.quando.dia, hoje)}, às {c.quando.hora}
        </Par>
        {conta && <Par rotulo="Custa">{conta.mensagens ? <Valor>{emReais(conta.mensagens)}</Valor> : 'Nada: pelo QR Code, a Meta não cobra'}</Par>}
        {conta?.outroMes ? (
          <Par rotulo="Entra no teto">De {nomeDoMes(conta.mes, hoje)}</Par>
        ) : (
          conta && conta.cabe !== null && (
            <Par rotulo="Ainda cabe no teto">
              <Valor>{emReais(Math.max(0, conta.cabe - conta.mensagens))}</Valor>
            </Par>
          )
        )}
      </Pares>
      <EscrevaAFrase id="campanha-frase" para="mandar" frase={frase} dita={dita} aoMudar={setDita} />
      <BlocoDoPin p={p} id="campanha-pin" oQue="Mandar uma campanha" aoConfirmar={mandar} />
    </Quadro>
  );
}

export function DesistirDaCampanha({ c, aoFechar, aoFeito, aoReler, voltarPara }: Omit<DeUmaCampanha, 'hoje'>) {
  const envio = useEnvioDaCampanha({ aoReler });
  const desistir = () =>
    void envio.mandar(
      () => apiCampanhasComTeto.desistir(c.id, c.versao),
      () => {
        toast.success('Desmarcada.');
        aoFeito();
      },
      { falha: 'Não consegui desmarcar agora.', semResposta: 'Toque de novo: se ela já foi desmarcada, nada se repete.' },
    );
  return (
    <Quadro titulo="Desistir da campanha" botao="Desistir" pronto envio={envio} aoFechar={aoFechar} aoMandar={desistir} voltarPara={voltarPara}>
      <p className="break-words">
        {c.nome}
        {c.quantos !== null && `, para ${pessoas(c.quantos)}`}.
      </p>
      <Dica>Nada foi mandado nem cobrado. O lugar dela no teto volta.</Dica>
    </Quadro>
  );
}
