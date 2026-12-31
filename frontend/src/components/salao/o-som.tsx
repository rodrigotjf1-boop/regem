'use client';

import { useId, useState } from 'react';
import { QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { BotaoDaLinha, Dica, Linha, LINHAS, useToque } from '@/components/seguranca-alimentos/pecas';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { FiltroSelect } from '@/components/ui/lista';
import type { ApiError } from '@/lib/api';
import { apiSalao } from '@/lib/api-regras-do-salao';
import { comoFicouOSom, oCombinadoDoSom, vezDoSom, type SomNaTela } from '@/lib/curso-e-recados';
import { comSemana } from '@/lib/regras-do-salao';
import { toast } from '@/lib/toast';

// O VIZINHO RECLAMOU DO SOM: a hora de cada reclamação e a hora em que a loja baixou. Nada sobre quem reclamou.

/** As mais novas aparecem; as outras abrem num toque. */
const A_VISTA = 3;

export function OSom({
  sons,
  lojas,
  hojeDe,
  baixarSom = null,
  podeGravar,
  voltarPara,
  aoMudar,
}: {
  sons: readonly SomNaTela[];
  /** As lojas em que dá para anotar. */
  lojas: readonly { id: string; nome: string }[];
  hojeDe: (lojaId: string) => string;
  /** O combinado da loja, quando é uma só. */
  baixarSom?: string | null;
  podeGravar: boolean;
  voltarPara: string;
  aoMudar: () => void;
}) {
  const [anotando, setAnotando] = useState(false);
  const toque = useToque();
  const variasLojas = lojas.length > 1;
  const linha = (s: SomNaTela) => {
    const titulo = `${comSemana(s.dia, hojeDe(s.lojaId))}, às ${vezDoSom(s)}`;
    return (
      <Linha key={s.id} titulo={titulo} detalhe={[variasLojas && s.loja, comoFicouOSom(s), s.porNome && `Anotou: ${s.porNome}`].filter(Boolean).join('. ')}>
        {podeGravar && !s.baixouAs && (
          <BotaoDaLinha
            rotulo="Baixei o som"
            de={titulo}
            ocupado={toque.parado}
            aoClicar={() =>
              void toque.tocar(
                () => apiSalao.baixouOSom(s.id, { lojaId: s.lojaId }),
                (r) => {
                  toast.success(`Anotado, às ${r.find((x) => x.id === s.id)?.baixouAs ?? 'agora'}.`);
                  aoMudar();
                },
              )
            }
          />
        )}
        {podeGravar && (
          <BotaoDaLinha
            rotulo="Desfazer"
            de={titulo}
            ocupado={toque.parado}
            aoClicar={() =>
              void toque.tocar(
                () => apiSalao.desfazerOSom(s.id, { lojaId: s.lojaId }),
                () => {
                  toast.success('Desfeito.');
                  document.getElementById(voltarPara)?.focus();
                  aoMudar();
                },
              )
            }
          />
        )}
      </Linha>
    );
  };
  const combinado = sons[0] ? oCombinadoDoSom(sons[0].vez, baixarSom) : null;
  const guardadas = sons.slice(A_VISTA);
  return (
    <div className="space-y-3 text-sm" data-som>
      <p className="break-words">Anote a hora e baixe o som. Não discuta com o vizinho, e não anote quem reclamou.</p>
      {sons.length > 0 && <ul className={LINHAS}>{sons.slice(0, A_VISTA).map(linha)}</ul>}
      {guardadas.length > 0 && (
        <details>
          <summary className="min-h-10 cursor-pointer py-2 font-bold">As outras dos últimos 30 dias ({guardadas.length})</summary>
          <ul className={LINHAS}>{guardadas.map(linha)}</ul>
        </details>
      )}
      {combinado && <Dica>{combinado}</Dica>}
      {podeGravar && lojas.length > 0 && (
        <Button type="button" size="sm" variant="outline" className="h-auto min-h-10 whitespace-normal" onClick={() => setAnotando(true)}>
          O vizinho reclamou
        </Button>
      )}
      {anotando && (
        <Anotar
          lojas={lojas}
          voltarPara={voltarPara}
          aoFechar={() => setAnotando(false)}
          aoGravar={(s) => {
            setAnotando(false);
            toast.success(s ? `Anotei: ${vezDoSom(s)}. Baixe o som, e toque em "Baixei o som".` : 'Anotado.', 9000);
            aoMudar();
          }}
        />
      )}
    </div>
  );
}

function Anotar({ lojas, voltarPara, aoFechar, aoGravar }: { lojas: readonly { id: string; nome: string }[]; voltarPara: string; aoFechar: () => void; aoGravar: (s: SomNaTela | undefined) => void }) {
  const id = useId();
  const envio = useEnvio();
  const [loja, setLoja] = useState(lojas[0].id);
  const [hora, setHora] = useState('');
  const enviar = () => {
    const corpo = { lojaId: loja, ...(hora ? { hora } : {}) };
    let chave = '';
    void envio.mandar(
      corpo,
      (pedido) => apiSalao.reclamouDoSom({ ...corpo, id: (chave = pedido) }),
      (r) => aoGravar(r.find((s) => s.id === chave)),
      (e: ApiError) => {
        if (e.status !== 404) return false;
        aoFechar();
        return true;
      },
    );
  };
  return (
    <QuadroDoEnvio titulo="O vizinho reclamou do som" confirmar="Anotar" pronto voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      {lojas.length > 1 && <FiltroSelect id={`${id}-loja`} rotulo="Loja" opcoes={lojas.map((l) => ({ v: l.id, rotulo: l.nome }))} valor={loja} aoMudar={setLoja} />}
      <div className="space-y-1">
        <Label htmlFor={`${id}-hora`}>A que horas</Label>
        <Input id={`${id}-hora`} type="time" value={hora} onChange={(e) => setHora(e.target.value)} className="min-w-0 max-w-40" data-foco-inicial aria-describedby={`${id}-dica`} />
        <p id={`${id}-dica`} className="text-xs">
          Em branco, vale a hora de agora.
        </p>
      </div>
      <Dica>Só a hora fica anotada, com o seu nome. Nada sobre quem reclamou.</Dica>
    </QuadroDoEnvio>
  );
}
