'use client';

import { useEffect } from 'react';
import { ParaConfirmar, useParaConfirmar } from '@/components/saude-trabalho/para-confirmar';
import { Card } from '@/components/ui/card';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { handleApiError } from '@/lib/api';
import { apiMinhaSaude } from '@/lib/api-saude-trabalho';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';

// O TREINO E O EQUIPAMENTO QUE ESPERAM A CONFIRMAÇÃO DE QUEM ENTROU, EM TAREFAS. Quase sempre não há nada, e nada aparece: nem com a saúde
// e segurança desligada, nem no servidor da loja, nem se a leitura falhar. O bloco se acrescenta a uma tela de todos e nunca a derruba.

const DE_NOVO_MS = 60_000;

const osMeus = async () => (await apiMinhaSaude.ler())?.itens ?? [];

export function SaudeParaConfirmar() {
  return NO_SERVIDOR_DA_LOJA ? null : <DaPessoa />;
}

function DaPessoa() {
  const m = useParaConfirmar(osMeus);
  const { carregar } = m;
  useEffect(() => lerComAbaVisivel(carregar, DE_NOVO_MS), [carregar]);
  if (!m.aparece) return null;
  return (
    <Card className="mb-5 space-y-3 p-4" data-para-confirmar>
      <h2 className="font-display text-base font-bold">Para você confirmar</h2>
      <ParaConfirmar itens={m.itens} confirmar={apiMinhaSaude.confirmar} aoMudar={m.trocar} reler={carregar} oErro={(e) => handleApiError(e, 'Não consegui confirmar agora. Tente de novo.')} />
    </Card>
  );
}
