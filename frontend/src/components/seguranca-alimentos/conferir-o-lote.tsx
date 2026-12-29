'use client';

import { useId, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { Par, Pares } from '@/components/financeiro/contas/pecas';
import { CampoDaFoto, useFoto } from '@/components/manutencao/pecas';
import { QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Escolhas } from '@/components/vencimentos/governo/pecas';
import type { ApiError } from '@/lib/api';
import { apiRecolhidos } from '@/lib/api-seguranca-alimentos';
import { TETO_DO_LOTE, type GavetaDoRecolhido, type LoteLido, type RespostaDoLote } from '@/lib/seguranca-alimentos';
import { Dica } from './pecas';

// CONFERIR O LOTE (SA-10): a pessoa olha a embalagem e a resolução, e diz o que viu. A foto propõe o código e fica guardada com a resposta; o
// Regem não decide se é o lote recolhido, nem o que fazer com ele.

export function ConferirOLote({
  r,
  voltarPara,
  aoFechar,
  aoGravar,
  aoErro,
}: {
  r: GavetaDoRecolhido;
  voltarPara: string;
  aoFechar: () => void;
  aoGravar: (x: { feito: string; gaveta: GavetaDoRecolhido }) => void;
  aoErro: (e: ApiError) => boolean;
}) {
  const id = useId();
  const envio = useEnvio();
  const [lote, setLote] = useState('');
  const [resposta, setResposta] = useState<RespostaDoLote | ''>('');
  const [lida, setLida] = useState<{ fotoRef: string; texto: string } | null>(null);
  const foto = useFoto<LoteLido>({
    mandar: (arquivo) => apiRecolhidos.lerLote(r.id, arquivo),
    aoChegar: (x) => {
      setLida({ fotoRef: x.fotoRef, texto: x.texto });
      // O que a pessoa já escreveu vale mais do que a leitura.
      setLote((l) => (l.trim() ? l : (x.lote ?? '')));
    },
    semFoto: 'Dá para conferir sem ela.',
  });
  const escrito = lote.trim();
  const pronto = resposta !== '' && (resposta === 'ilegivel' || escrito !== '') && !foto.foto?.indo;

  const enviar = () => {
    if (!pronto || !resposta) return;
    const oQue = { resposta, ...(escrito && resposta !== 'ilegivel' ? { lote: escrito } : {}), ...(lida ? { fotoRef: lida.fotoRef } : {}), versao: r.versao };
    void envio.mandar(oQue, (pedido) => apiRecolhidos.conferir(r.id, { ...oQue, pedido }), aoGravar, aoErro);
  };
  return (
    <QuadroDoEnvio titulo="Conferir o lote" confirmar="Guardar" pronto={pronto} voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <Pares>
        <Par rotulo="Produto">{[r.nome, r.marca].filter(Boolean).join(', ')}</Par>
        <Par rotulo="Separar">{r.compra.sobra}</Par>
      </Pares>
      <CampoDaFoto f={foto} rotulo="Fotografar o lote" indo="Lendo a foto…" dito={lida?.texto ?? ''} dica="Eu leio o código, e você confere. A foto é opcional." focoInicial aoTirar={() => setLida(null)} />
      <div className="space-y-1">
        <Label htmlFor={id}>O lote que está na embalagem</Label>
        <Input id={id} autoComplete="off" maxLength={TETO_DO_LOTE} value={lote} onChange={(e) => setLote(e.target.value)} className="h-11" />
      </div>
      <a href={r.anvisa.diario} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-2 font-semibold underline underline-offset-2">
        <ExternalLink className="h-4 w-4 flex-none" aria-hidden="true" />
        Procurar a resolução no Diário Oficial
      </a>
      <Escolhas legenda="O que diz a resolução" opcoes={r.respostas.map((x) => ({ v: x.id, rotulo: x.nome }))} valor={resposta} aoMudar={setResposta} />
      <div aria-live="polite">{resposta && <Dica>{r.respostas.find((x) => x.id === resposta)?.efeito}</Dica>}</div>
      {resposta && resposta !== 'ilegivel' && !escrito && <p className="break-words text-sm font-semibold">Escreva o lote que está na embalagem.</p>}
    </QuadroDoEnvio>
  );
}
