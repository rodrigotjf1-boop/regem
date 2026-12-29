'use client';

import { useId } from 'react';
import { AREA_DE_TEXTO, Marca } from '@/components/financeiro/contas/pecas';
import { Input } from '@/components/ui/input';
import { texto2 } from '@/components/ui/lista';
import { INSTALACAO_ATE, O_QUE_HOUVE_ATE, type CamposDoCaso } from '@/lib/manutencao-nuvem';
import { Campo } from './pecas';

// OS CAMPOS DE UM CASO DE LUZ: os mesmos para abrir e para corrigir. São o que a distribuidora pergunta (art. 602 da norma).

interface Mudaveis<C> {
  c: C;
  mudar: (mais: Partial<CamposDoCaso>) => void;
}

/** A hora em que a luz caiu e a em que voltou. `caiuFixo`: a que o servidor da loja mostrou não se muda, porque é ela que vale como prova. */
export function CamposDaHora({
  c,
  mudar,
  hoje,
  caiuFixo = false,
  focoInicial = false,
}: Mudaveis<Pick<CamposDoCaso, 'caiuDia' | 'caiuHora' | 'voltouDia' | 'voltouHora'>> & { hoje: string; caiuFixo?: boolean; focoInicial?: boolean }) {
  const [caiuDia, caiuHora, voltouDia, voltouHora] = [useId(), useId(), useId(), useId()];
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <Campo id={caiuDia} rotulo="Dia em que a luz caiu">
        <Input id={caiuDia} data-foco-inicial={(focoInicial && !caiuFixo) || undefined} type="date" required max={hoje} disabled={caiuFixo} value={c.caiuDia} onChange={(e) => mudar({ caiuDia: e.target.value })} />
      </Campo>
      <Campo id={caiuHora} rotulo="A que horas">
        <Input id={caiuHora} type="time" required disabled={caiuFixo} value={c.caiuHora} onChange={(e) => mudar({ caiuHora: e.target.value })} />
      </Campo>
      <Campo id={voltouDia} rotulo="Dia em que voltou (opcional)">
        <Input id={voltouDia} data-foco-inicial={(focoInicial && caiuFixo) || undefined} type="date" min={c.caiuDia || undefined} max={hoje} value={c.voltouDia} onChange={(e) => mudar({ voltouDia: e.target.value })} />
      </Campo>
      <Campo id={voltouHora} rotulo="A que horas voltou">
        <Input id={voltouHora} type="time" value={c.voltouHora} onChange={(e) => mudar({ voltouHora: e.target.value })} />
      </Campo>
    </div>
  );
}

export function CamposDoAparelho({ c, mudar }: Mudaveis<Pick<CamposDoCaso, 'oQueHouve' | 'guardaComida' | 'instalacao'>>) {
  const [oQue, comida, conta] = [useId(), useId(), useId()];
  return (
    <>
      <Campo id={oQue} rotulo="O que aconteceu com ele">
        <textarea
          id={oQue}
          rows={2}
          maxLength={O_QUE_HOUVE_ATE}
          className={AREA_DE_TEXTO}
          value={c.oQueHouve}
          placeholder="Exemplo: não liga mais, e o visor ficou apagado"
          onChange={(e) => mudar({ oQueHouve: e.target.value })}
        />
      </Campo>
      <div className="space-y-1.5">
        <Marca id={comida} marcada={c.guardaComida} aoMudar={(guardaComida) => mudar({ guardaComida })}>
          Ele guarda comida ou remédio
        </Marca>
        <p className={`break-words ${texto2}`}>Marcado, o prazo para vir olhar é de 1 dia útil. Sem marcar, são 10 dias.</p>
      </div>
      <Campo id={conta} rotulo="Número da instalação (opcional)" dica="Está na conta de luz, no alto. Dá para pôr depois.">
        <Input id={conta} autoComplete="off" maxLength={INSTALACAO_ATE} className="max-w-72" value={c.instalacao} onChange={(e) => mudar({ instalacao: e.target.value })} />
      </Campo>
    </>
  );
}
