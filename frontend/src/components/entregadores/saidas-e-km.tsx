'use client';

import { Secao } from '@/components/convocacao/pecas';
import { texto2 } from '@/components/ui/lista';
import type { DiaDeSaidas, SaidaDoEntregador } from '@/lib/api-entregadores';
import { reais } from '@/lib/api-convocacao';
import { comASemana, horaEscrita, km, paradas, saidas } from './textos';

// AS SAÍDAS DE CADA DIA E O KM (protótipo, aba "Entregadores"): o dia mais novo aberto e os outros recolhidos. O km é medido pelas
// ruas depois da entrega; a saída sem a medida diz por quê e nunca entra como zero no total (V37). Com a Contratação desligada na loja,
// nada é medido: a seção diz isso e mostra só os dias que já estavam gravados.

const aHora = (s: SaidaDoEntregador): string => {
  const saiu = horaEscrita(s.saiuEm);
  const voltou = horaEscrita(s.voltouEm);
  return saiu && voltou ? `${saiu}–${voltou}` : saiu ? `saiu às ${saiu}` : 'sem a hora';
};

function Dia({ d }: { d: DiaDeSaidas }) {
  return (
    <div className="space-y-1.5">
      <ul className="m-0 list-none space-y-1 p-0">
        {d.saidas.map((s) => (
          <li key={s.id} className="flex min-w-0 flex-wrap gap-x-3 gap-y-0.5 border-b border-border pb-1 last:border-b-0">
            <span className={`flex-none font-mono ${texto2}`}>{aHora(s)}</span>
            <span className="min-w-0 break-words">
              {paradas(s.paradas)} · {s.metros != null ? <span className="font-mono">{km(s.metros)}</span> : <span className={texto2}>{s.motivo || 'sem o km ainda'}</span>}
            </span>
          </li>
        ))}
      </ul>
      <p className="m-0 font-semibold">
        Total do dia: <span className="font-mono">{d.saidas.some((s) => s.metros != null) ? km(d.metros) : '—'}</span>
        {d.pendentes > 0 && <span className={`font-normal ${texto2}`}> · {d.pendentes === 1 ? 'falta o km de 1 saída' : `falta o km de ${saidas(d.pendentes)}`}</span>}
      </p>
      {d.ressarcirCentavos != null && (
        <p className="m-0">
          Ressarcimento da moto: <span className="whitespace-nowrap font-mono">{reais(d.ressarcirCentavos)}</span>
          {d.pendentes > 0 && <span className={texto2}>, sem a saída que falta</span>}
        </p>
      )}
    </div>
  );
}

export function SaidasEKm({ dias, medido }: { dias: DiaDeSaidas[]; medido: boolean }) {
  const [ultimo, ...outros] = dias;
  return (
    <Secao id="saidas-e-km" titulo={ultimo ? `Saídas de ${comASemana(ultimo.data)} e o km` : 'Saídas e o km'}>
      {!medido && (
        <p className="m-0 break-words">
          O km das saídas não é medido agora: a Contratação está desligada nesta loja. Quem liga é o presidente, em Visão C&amp;O › Módulos do produto; vale
          para as saídas dali em diante.
        </p>
      )}
      {ultimo ? <Dia d={ultimo} /> : medido && <p className="m-0 break-words">Nenhuma saída medida ainda. O km entra aqui depois que a entrega termina.</p>}
      {outros.map((d) => (
        <details key={d.data} className="rounded-md border border-border px-3 py-2">
          <summary className="cursor-pointer rounded font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {comASemana(d.data)} · {saidas(d.saidas.length)}
            {d.saidas.some((s) => s.metros != null) ? `, ${km(d.metros)}` : ''}
          </summary>
          <div className="pt-2">
            <Dia d={d} />
          </div>
        </details>
      ))}
      <p className={`m-0 break-words text-xs ${texto2}`}>
        A distância pelas ruas de cada saída. O km gravado prova a despesa da moto. O valor por km fica no contrato à parte, fora da conta do salário: com a despesa
        comprovada, não entra no INSS (a contribuição à Previdência) nem no FGTS (o fundo de garantia).
      </p>
    </Secao>
  );
}
