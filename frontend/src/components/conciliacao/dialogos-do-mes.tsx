'use client';

import { useState } from 'react';
import { apiConciliacao } from '@/lib/api-conciliacao';
import { comMaiuscula, emReais, motivoServe, nasLojas, nomeDoMes, quantos, SEM_FILTRO, type Feito, type MesDaConciliacao, type Nomeada } from '@/lib/conciliacao';
import { Button } from '@/components/ui/button';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { Faixa, Par, Pares } from '@/components/financeiro/contas/pecas';
import { BlocoDoPin, usePin } from '@/components/financeiro/contas/pin';
import { Motivo, Quadro, useEnvio } from './quadro';

// FECHAR E REABRIR O MÊS (CN-12): só o presidente, com o PIN de aprovação; o servidor confere de novo o extrato do mês inteiro e o que
// ainda pede a pessoa. O mês fecha para a empresa inteira: a conta do diálogo é a de todas as lojas, com a tela filtrada ou não.

interface Props {
  mes: string;
  hoje: string;
  lojas: readonly Nomeada[];
  aoFechar: () => void;
  aoFeito: (f: Feito) => void;
  aoReler: () => void;
}

const oMes = (mes: string) => apiConciliacao.mes({ ...SEM_FILTRO, mes });

export function FecharOMes(props: Props) {
  const { mes, hoje, aoFechar } = props;
  const { l, carregar } = useLeitura<MesDaConciliacao>(() => oMes(mes), 0, 'Não consegui ler o mês agora.');
  const titulo = `Fechar ${nomeDoMes(mes, hoje)}?`;
  if (l.tipo === 'ok' && l.v.fechar?.pode) return <Fechar {...props} m={l.v} titulo={titulo} />;
  const motivos = l.tipo === 'ok' ? (l.v.fechar?.motivos.map((x) => x.texto) ?? ['Este mês já está fechado.']) : [];
  return (
    <Dialogo
      titulo={titulo}
      aoFechar={aoFechar}
      rodape={
        <Button type="button" variant="outline" onClick={aoFechar}>
          Voltar
        </Button>
      }
    >
      {l.tipo === 'lendo' && <SkeletonList rows={2} />}
      {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
      {motivos.length > 0 && (
        <div className="space-y-2 text-sm">
          <p>Ainda não dá para fechar:</p>
          <ul className="list-disc space-y-1 pl-5">
            {motivos.map((x) => (
              <li key={x} className="break-words">
                {x}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Dialogo>
  );
}

function Fechar({ mes, hoje, lojas, aoFechar, aoFeito, aoReler, m, titulo }: Props & { m: MesDaConciliacao; titulo: string }) {
  const p = usePin(apiConciliacao.pin);
  const envio = useEnvio<Feito>({ p, mudou: async () => (await oMes(mes)).situacao === 'fechado', aoFeito, aoReler });
  const pronto = p.completo && !p.travado;
  const enviar = () => {
    if (pronto) void envio.mandar(() => apiConciliacao.fechar(mes, m.versao, p.pin));
  };
  const { recebiveis, deviaCentavos, caiuCentavos, diferencaCentavos, partes } = m.conta;
  return (
    <Quadro titulo={titulo} resumo={`${comMaiuscula(nomeDoMes(mes, hoje))}${nasLojas(lojas, null)}`} botao="Fechar com o PIN" pronto={pronto} envio={envio} p={p} aoFechar={aoFechar} aoEnviar={enviar}>
      <Pares>
        <Par rotulo="Recebíveis">{quantos(recebiveis, 'recebível na conta', 'recebíveis na conta')}</Par>
        <Par rotulo="Devia cair">{emReais(deviaCentavos)}</Par>
        <Par rotulo="Caiu">{emReais(caiuCentavos)}</Par>
        <Par rotulo="Diferença">{diferencaCentavos ? [emReais(diferencaCentavos), ...partes.map((x) => `${x.rotulo}: ${emReais(-x.centavos)}`)].join(' · ') : 'Nenhuma'}</Par>
        {m.fechar?.resumoPara && <Par rotulo="Resumo à contabilidade">Só os totais por canal e as diferenças, por e-mail, para {m.fechar.resumoPara}.</Par>}
      </Pares>
      <Faixa tom="info" titulo="Fechado, nada dele muda sem você reabrir">
        O Regem guarda cada recebível como está agora. Um combinado novo, ou um crédito que apareça depois, não mexe no que foi guardado.
      </Faixa>
      <BlocoDoPin p={p} id="fechar-pin" oQue="Fechar o mês" aoConfirmar={enviar} />
    </Quadro>
  );
}

export function ReabrirOMes({ mes, hoje, lojas, aoFechar, aoFeito, aoReler }: Props) {
  const p = usePin(apiConciliacao.pin);
  const envio = useEnvio<Feito>({ p, mudou: async () => (await oMes(mes)).situacao === 'aberto', aoFeito, aoReler });
  const [motivo, setMotivo] = useState('');
  const nome = nomeDoMes(mes, hoje);
  const pronto = motivoServe(motivo) && p.completo && !p.travado;
  const enviar = () => {
    if (pronto) void envio.mandar(() => apiConciliacao.reabrir(mes, motivo.trim(), p.pin));
  };
  return (
    <Quadro titulo={`Reabrir ${nome}?`} botao="Reabrir com o PIN" pronto={pronto} envio={envio} p={p} aoFechar={aoFechar} aoEnviar={enviar}>
      <p>
        {comMaiuscula(nome)} volta a &quot;em aberto&quot;{nasLojas(lojas, null)}. Os ajustes aceitos continuam; o que mudar fica no histórico.
      </p>
      <Motivo id="reabrir-motivo" rotulo="Por que reabrir?" exemplo={`Por exemplo: o iFood devolveu um cancelamento de ${nome}.`} valor={motivo} aoMudar={setMotivo} />
      <BlocoDoPin p={p} id="reabrir-pin" oQue="Reabrir o mês" aoConfirmar={enviar} />
    </Quadro>
  );
}
