'use client';

import { useCallback, useId, useMemo, useState } from 'react';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { BotaoDaLinha, Dica, Linha, LINHAS } from '@/components/seguranca-alimentos/pecas';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { semAcento } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';
import { api } from '@/lib/api';
import { foraDeVenda } from '@/lib/fora-de-venda';

// O CLIENTE DISSE O QUE COMEU, e o Regem não sabia: a pessoa acha o prato pelo nome. Escolher ainda não tira nada de venda; o próximo passo
// mostra de onde ele sai e pergunta.

const QUANTOS = 8;
type Prato = { id: string; nome: string };

export function EscolherOPrato({
  jaFora,
  voltarPara,
  aoFechar,
  aoEscolher,
}: {
  /** Os que já saíram de venda não aparecem. */
  jaFora: readonly string[];
  voltarPara: string;
  aoFechar: () => void;
  aoEscolher: (prato: Prato) => void;
}) {
  const id = useId();
  const [busca, setBusca] = useState('');
  const buscar = useCallback(async (): Promise<Prato[]> => {
    const lista = (await api.produtos()) as { id: string; nome: string; ativo?: boolean; foraDeVenda?: boolean }[];
    return (Array.isArray(lista) ? lista : []).filter((p) => p.ativo !== false && !foraDeVenda(p)).map((p) => ({ id: p.id, nome: p.nome }));
  }, []);
  const { l, carregar } = useLeitura(buscar, 0, 'Não consegui ler os pratos agora.');
  const dados = l.tipo === 'ok' ? l.v : null;
  const achados = useMemo(() => {
    const palavras = semAcento(busca).split(/\s+/).filter(Boolean);
    if (!palavras.length) return [];
    return (dados ?? []).filter((p) => !jaFora.includes(p.id) && palavras.every((x) => semAcento(p.nome).includes(x)));
  }, [busca, dados, jaFora]);
  return (
    <Dialogo titulo="Que prato o cliente comeu?" aoFechar={aoFechar} voltarPara={voltarPara} fecharNoFundo={false}>
      <div className="space-y-3 text-sm">
        <div className="space-y-1">
          <Label htmlFor={`${id}-busca`}>Nome do prato</Label>
          <Input id={`${id}-busca`} value={busca} maxLength={60} autoComplete="off" onChange={(e) => setBusca(e.target.value)} />
        </div>
        {l.tipo === 'erro' ? (
          <Falhou msg={l.msg} tentar={carregar} />
        ) : !dados ? (
          <SkeletonList rows={2} />
        ) : (
          <div aria-live="polite">
            {achados.length > 0 ? (
              <ul className={LINHAS}>
                {achados.slice(0, QUANTOS).map((p) => (
                  <Linha key={p.id} titulo={p.nome}>
                    <BotaoDaLinha rotulo="Escolher" de={p.nome} aoClicar={() => aoEscolher(p)} />
                  </Linha>
                ))}
              </ul>
            ) : (
              <Dica>{busca.trim() ? 'Nenhum prato à venda com este nome.' : 'Escreva uma parte do nome.'}</Dica>
            )}
            {achados.length > QUANTOS && <Dica>{`Há mais ${achados.length - QUANTOS}. Escreva mais uma parte do nome.`}</Dica>}
          </div>
        )}
        <Dica>Escolher ainda não tira de venda. Na próxima tela, você vê de onde ele sai e confirma.</Dica>
      </div>
    </Dialogo>
  );
}
