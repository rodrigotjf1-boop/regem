'use client';

import { useState } from 'react';
import { apiBebida } from '@/lib/api-bebida';
import { antesDeConfirmar, diaCurto, diaDaEscolha, escolhas, fraseDeGuardado, NOME_DA_ESCOLHA, type EscolhaDaBebida, type QuadroDaBebida } from '@/lib/bebida-pela-internet';
import { Bloco, Quadro } from '@/components/conciliacao/quadro';
import { Escolha } from '@/components/cozinha/pecas';
import { Par, Pares } from '@/components/financeiro/contas/pecas';
import { BlocoDoPin, usePin } from '@/components/financeiro/contas/pin';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { useEnvioDaBebida } from './envio-da-bebida';

// A ESCOLHA DO PRESIDENTE (AP-12): o que o cardápio digital faz com a bebida alcoólica quando a regra começar. Antes da data, ele muda quando quiser;
// depois, o servidor só deixa apertar. Sem escolha, nada sai sozinho.

export const ID_DO_TITULO = 'bebida-titulo';

type DaEscolha = { q: QuadroDaBebida; aoFeito: (q: QuadroDaBebida) => void; reler: () => void };

export function EscolhaDaBebidaPelaInternet({ q, aoFeito, reler }: DaEscolha) {
  const [marcada, setMarcada] = useState<EscolhaDaBebida | null>(q.escolha?.qual ?? null);
  const [confirmando, setConfirmando] = useState<EscolhaDaBebida | null>(null);
  const opcoes = escolhas(q);
  const outras = opcoes.some((o) => o.id !== q.escolha?.qual);
  return (
    <Bloco titulo="O que você escolhe">
      {q.escolha && (
        <Pares>
          <Par rotulo="Está guardado">{NOME_DA_ESCOLHA[q.escolha.qual]}</Par>
          <Par rotulo="Escolhido em">
            {diaDaEscolha(q.escolha.em)}
            {q.escolha.quem ? `, por ${q.escolha.quem}` : ''}
          </Par>
          {q.valendo && q.escolha.qual !== 'seguir' && <Par rotulo="Para voltar">Falta um serviço de conferência de idade. Quando houver, mostro o preço antes.</Par>}
        </Pares>
      )}
      {!q.presidente && <p className="break-words text-sm">Quem escolhe é o presidente. Você confere se falta marcar alguma bebida.</p>}
      {q.presidente && outras && (
        <div className="space-y-3">
          <Escolha rotulo={q.valendo ? 'O que fazer com a bebida' : `O que fazer depois de ${diaCurto(q.ultimoDia)}`} opcoes={opcoes} valor={marcada} aoMudar={setMarcada} />
          <Button type="button" className="min-h-11" disabled={!marcada || marcada === q.escolha?.qual} onClick={() => setConfirmando(marcada)}>
            Guardar a escolha
          </Button>
          {!q.escolha && <p className={`break-words text-sm ${texto2}`}>Sem escolha, nada sai sozinho do cardápio digital.</p>}
        </div>
      )}
      {confirmando && <Confirmar q={q} escolha={confirmando} aoFeito={aoFeito} reler={reler} aoFechar={() => setConfirmando(null)} />}
    </Bloco>
  );
}

function Confirmar({ q, escolha, aoFeito, reler, aoFechar }: DaEscolha & { escolha: EscolhaDaBebida; aoFechar: () => void }) {
  const p = usePin(apiBebida.pin);
  const envio = useEnvioDaBebida({ p, aoFeito, reler });
  const { frase, quais, depois } = antesDeConfirmar(q, escolha);
  const pronto = p.completo && !p.travado;
  const mandar = async () => {
    if (pronto && (await envio.mandar(() => apiBebida.escolher({ escolha, versao: q.versao, pin: p.pin }), fraseDeGuardado))) aoFechar();
  };
  return (
    <Quadro titulo={NOME_DA_ESCOLHA[escolha]} botao="Confirmar" pronto={pronto} envio={envio} p={p} aoFechar={aoFechar} aoEnviar={() => void mandar()} voltarPara={ID_DO_TITULO}>
      <p className="break-words">{frase}</p>
      {quais.length > 0 && (
        <ul className="max-h-48 list-disc space-y-1 overflow-y-auto pl-5">
          {quais.map((nome, i) => (
            <li key={`${i} ${nome}`} className="break-words">
              {nome}
            </li>
          ))}
        </ul>
      )}
      <p className={`break-words ${texto2}`}>{depois}</p>
      <BlocoDoPin p={p} id="bebida-pin" oQue="Esta escolha" aoConfirmar={() => void mandar()} />
    </Quadro>
  );
}
