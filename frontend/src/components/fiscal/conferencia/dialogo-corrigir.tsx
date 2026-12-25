'use client';

import { useState } from 'react';
import { apiConferenciaFiscal } from '@/lib/api-conferencia-fiscal';
import { corpoDaCorrecao, type CodigosNovos, type NcmAchado, type ProdutoAberto } from '@/lib/conferencia-fiscal';
import { uuid } from '@/lib/uuid';
import { CampoDoCodigo } from './campo-do-codigo';
import { DePara } from './de-para';
import { DialogoComPin } from './dialogo-com-pin';
import { EscolherNcm } from './escolher-ncm';
import { Faixa } from './faixa';

/** "Corrigir {produto}?": o que muda, o código que falta escolher e o PIN. Trabalha com o produto como ele estava ao abrir (V141). */
export function DialogoCorrigir({ produto, aoFechar, aoMudar, voltarPara }: {
  produto: ProdutoAberto;
  aoFechar: () => void;
  aoMudar: () => void;
  voltarPara: string;
}) {
  const [p] = useState(produto);
  const [chave] = useState(uuid);
  const [ncm, setNcm] = useState<NcmAchado | null>(null);
  const [digitados, setDigitados] = useState<CodigosNovos>({});
  const c = p.correcao;
  if (!c) return null;

  const corpo = corpoDaCorrecao(c, { ...digitados, ...(ncm ? { ncm: ncm.ncm } : {}) });
  const prontos = p.codigos.filter((x) => x.muda && !x.escolher);
  const digitar = p.codigos.filter((x) => c.escolher.includes(x.campo) && x.campo !== 'ncm');
  const escolheNcm = c.escolher.includes('ncm');
  const aviso = p.acoes.find((a) => a.chave === 'corrigir')?.dica;

  return (
    <DialogoComPin
      titulo={`Corrigir ${p.nome}?`}
      botao="Corrigir"
      id="corrigir-um"
      pronto={!!corpo}
      focarNoPin={!c.escolher.length}
      enviar={(pin) => apiConferenciaFiscal.corrigir(p.id, { chave, ...corpo!, pin })}
      aoMudar={aoMudar}
      aoFechar={aoFechar}
      voltarPara={voltarPara}
    >
      {aviso && <Faixa tom="aviso" texto={aviso} />}
      {prontos.length > 0 && (
        <DePara mudancas={prontos.map((x) => ({ campo: x.campo, curto: x.rotulo, deTexto: x.antesTexto, paraTexto: x.depoisTexto }))} />
      )}
      {escolheNcm && <EscolherNcm id="corrigir-um" produtoId={p.id} escolhido={ncm} aoEscolher={setNcm} />}
      {digitar.map((x, i) => (
        <CampoDoCodigo
          key={x.campo}
          id={`corrigir-um-${x.campo}`}
          campo={x.campo}
          rotulo={x.rotulo}
          ajuda={x.oQueE}
          valor={digitados[x.campo] ?? ''}
          aoMudar={(v) => setDigitados((d) => ({ ...d, [x.campo]: v }))}
          focoInicial={!escolheNcm && i === 0}
        />
      ))}
      {p.valePara && <p>{p.valePara}</p>}
    </DialogoComPin>
  );
}
