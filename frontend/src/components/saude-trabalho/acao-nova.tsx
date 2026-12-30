'use client';

import { useId, useState } from 'react';
import type { ApiError } from '@/lib/api';
import { apiLoja } from '@/lib/api-saude-loja';
import { LIMITES_DA_LOJA, type AnotadoNaLoja, type Janela } from '@/lib/saude-loja';
import { CampoDoDia, diaCabe, QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { CampoDeTexto, useOQueNaoCabe } from './campo-de-texto';

// UMA AÇÃO DO PROGRAMA DE RISCOS, com dono e data: a que o papel pediu, ou a que um acidente mostrou que falta. Ela fica na lista da loja, e o
// Regem cobra a data.

export const umaLinha = (t: string): string => t.replace(/\s+/g, ' ').trim();

/** Quem cuida: a equipe da loja, como o servidor mandou. */
export function QuemCuida({ id, rotulo = 'Quem cuida', pessoas, valor, aoMudar }: { id: string; rotulo?: string; pessoas: readonly { id: string; nome: string }[]; valor: string; aoMudar: (v: string) => void }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{rotulo}</Label>
      <Select id={id} value={valor} onChange={(e) => aoMudar(e.target.value)}>
        <option value="">Escolha a pessoa</option>
        {pessoas.map((p) => (
          <option key={p.id} value={p.id}>
            {p.nome}
          </option>
        ))}
      </Select>
    </div>
  );
}

export function AcaoNova({
  loja,
  inicial = '',
  janela,
  pessoas,
  voltarPara,
  aoFechar,
  aoGravar,
  aoErro,
}: {
  loja: string;
  /** O que já veio escrito, para a pessoa conferir. */
  inicial?: string;
  janela: Janela;
  pessoas: readonly { id: string; nome: string }[];
  voltarPara: string;
  aoFechar: () => void;
  aoGravar: (r: AnotadoNaLoja) => void;
  aoErro: (e: ApiError) => boolean;
}) {
  const id = useId();
  const envio = useEnvio();
  const naoCabe = useOQueNaoCabe();
  const [oQue, setOQue] = useState(inicial);
  const [quem, setQuem] = useState('');
  const [ate, setAte] = useState('');
  const campo = { rotulo: 'Até quando', min: janela.de, max: janela.ate };
  const texto = umaLinha(oQue);
  const pronto = texto.length >= 2 && !!quem && diaCabe(campo, ate);
  const enviar = () => {
    if (!pronto) return;
    const corpo = { oQue: texto, quem, ate };
    void envio.mandar(corpo, (pedido) => apiLoja.acao(loja, { ...corpo, pedido }), aoGravar, (e) => naoCabe.daRecusa(e) || aoErro(e));
  };
  return (
    <QuadroDoEnvio titulo="Anotar uma ação" confirmar="Guardar" pronto={pronto} voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <CampoDeTexto
        id={`${id}-oque`}
        rotulo="O que falta fazer"
        dica={inicial ? 'Confira o texto.' : 'Como está no programa. Por exemplo: grade na quina da chapa.'}
        valor={oQue}
        maximo={LIMITES_DA_LOJA.acao}
        naoCabem={naoCabe.em('oQue')}
        aoMudar={(v) => {
          naoCabe.limpar('oQue');
          setOQue(v);
        }}
        foco
      />
      <QuemCuida id={`${id}-quem`} pessoas={pessoas} valor={quem} aoMudar={setQuem} />
      <CampoDoDia id={`${id}-ate`} campo={campo} valor={ate} aoMudar={setAte} />
    </QuadroDoEnvio>
  );
}
