'use client';

import { useState } from 'react';
import { apiCampanhasComTeto } from '@/lib/api-campanhas-com-teto';
import { OPCOES_DO_TETO, lojasDaTela, oQueMudaComOTeto, tetoEscolhido, type TelaDasPropostas } from '@/lib/campanhas-com-teto';
import { emReais } from '@/lib/conciliacao';
import { toast } from '@/lib/toast';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { BlocoDoPin, usePin } from '@/components/financeiro/contas/pin';
import { FiltroSelect } from '@/components/ui/lista';
import { InputMoeda } from '@/components/ui/input-moeda';
import { Label } from '@/components/ui/label';
import { useEnvioDaCampanha } from './envio';
import { Dica, Quadro } from './pecas';

/** Escolher, mudar ou tirar o teto do mês, sempre com o PIN. */
export function MudarOTeto({ t, aoFechar, aoFeito, aoReler, voltarPara }: { t: TelaDasPropostas; aoFechar: () => void; aoFeito: () => void; aoReler: () => void; voltarPara: string }) {
  const p = usePin(apiCampanhasComTeto.pin);
  const envio = useEnvioDaCampanha({ p, aoReler });
  const [opcao, setOpcao] = useState('');
  const [outro, setOutro] = useState('');
  const agora = t.teto?.centavos ?? null;
  const novo = tetoEscolhido(opcao, outro);
  const mudou = novo !== undefined && novo !== agora;
  const pronto = mudou && p.completo && !p.travado;
  const aviso = mudou ? oQueMudaComOTeto(t, novo) : null;
  const mudar = () => {
    if (!pronto || novo === undefined) return;
    void envio.mandar(
      () => apiCampanhasComTeto.mudarOTeto({ versao: t.ajustes.versao, centavos: novo, pin: p.pin }),
      () => {
        toast.success('Mudado. Vale a partir de agora.');
        aoFeito();
      },
      { falha: 'Não consegui mudar o teto agora.', semResposta: 'Feche e abra de novo para ver se ficou. Repetir não muda duas vezes.' },
    );
  };
  const opcoes = [
    ...OPCOES_DO_TETO.filter((c) => c !== agora).map((c) => ({ v: String(c), rotulo: emReais(c) })),
    { v: 'outro', rotulo: 'Outro valor' },
    ...(agora === null ? [] : [{ v: 'sem', rotulo: 'Sem teto' }]),
  ];
  return (
    <Quadro titulo={agora === null ? 'Escolher o teto' : 'Mudar o teto'} botao={agora === null ? 'Escolher' : 'Mudar'} pronto={pronto} envio={envio} p={p} aoFechar={aoFechar} aoMandar={mudar} voltarPara={voltarPara}>
      {agora !== null && (
        <p>
          Hoje é de <b className="whitespace-nowrap">{emReais(agora)}</b> por mês.
        </p>
      )}
      <FiltroSelect id="campanhas-teto-valor" rotulo="Quanto por mês" todos="Escolha" opcoes={opcoes} valor={opcao} aoMudar={setOpcao} />
      {opcao === 'outro' && (
        <div className="space-y-1">
          <Label htmlFor="campanhas-teto-outro">O valor</Label>
          <InputMoeda id="campanhas-teto-outro" value={outro} onChange={setOutro} descritoPor="campanhas-teto-outro-dica" />
          <p id="campanhas-teto-outro-dica" className="text-xs">
            De R$ 10,00 a R$ 100.000,00.
          </p>
        </div>
      )}
      <Dica>Vale para as campanhas e as automáticas{t.lojas.length > 1 && `, ${t.lojas.length === 2 ? 'das duas lojas' : 'de todas as lojas'}`}{t.lojas.length === 1 && `: ${lojasDaTela(t.lojas)}`}.</Dica>
      {aviso && (
        <Faixa tom="aviso" aoVivo>
          {aviso}
        </Faixa>
      )}
      <BlocoDoPin p={p} id="campanhas-teto-pin" oQue="Mudar o teto" aoConfirmar={mudar} />
    </Quadro>
  );
}
