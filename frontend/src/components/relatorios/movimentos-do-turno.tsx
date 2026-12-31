'use client';

import { api } from '@/lib/api';
import { dataHoraNaLoja } from '@/lib/hoje-na-loja';
import { motivoDoMovimento, permissaoDoMovimento, somaDosMovimentos, type MovimentoDoTurno } from '@/lib/movimentos-do-turno';
import { SkeletonList } from '@/components/ui/skeleton';
import { Selo, brl, texto2 } from '@/components/ui/lista';
import { ErroDeLeitura } from '@/components/relatorios/pecas';
import { useLeitura } from '@/components/relatorios/leitura';

// SANGRIAS E SUPRIMENTOS DO TURNO — cada um com a hora, o motivo, quem fez e quem deu a permissão (pedido do dono, 31/12/2026).

/** A lista, para as duas telas de turno. `mostrar` escreve o valor (a tela que esconde os valores passa a dela). */
export function ListaDeMovimentos({ movimentos, mostrar = brl }: { movimentos: MovimentoDoTurno[]; mostrar?: (v: any) => string }) {
  return (
    <>
      <ul className="divide-y divide-border rounded-md border border-border" data-movimentos-do-turno>
        {movimentos.map((m) => {
          const permissao = permissaoDoMovimento(m);
          return (
            <li key={m.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 basis-56">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <Selo tom={m.categoria === 'sangria' ? 'critico' : 'ok'}>{m.categoria}</Selo>
                  <span className="min-w-0 break-words font-semibold">{motivoDoMovimento(m)}</span>
                </span>
                <span className={`mt-0.5 block break-words text-xs ${texto2}`}>
                  {dataHoraNaLoja(m.em)}
                  {m.quem && ` · ${m.categoria === 'sangria' ? 'feita' : 'feito'} por ${m.quem}`}
                  {permissao && ` · ${permissao}`}
                </span>
              </span>
              <span className="whitespace-nowrap font-mono">{mostrar(m.valor)}</span>
            </li>
          );
        })}
      </ul>
      {movimentos.some((m) => m.permissao === 'sem_senha') && (
        <p className={`text-xs ${texto2}`}>“Não pediu senha”: o acesso de quem fez já permite mexer no caixa.</p>
      )}
    </>
  );
}

/** A parte da gaveta de Relatórios › Turnos: lê sozinha e falha sozinha. */
export function MovimentosDoTurno({ turnoId }: { turnoId: string }) {
  const lida = useLeitura<{ movimentos: MovimentoDoTurno[] }>(() => api.movimentosDoTurno(turnoId), turnoId);
  const lista = lida.dados?.movimentos ?? null;
  const soma = lista ? somaDosMovimentos(lista) : [];
  return (
    <section className="space-y-1.5" aria-labelledby="movimentos-do-turno">
      <h3 id="movimentos-do-turno" className={`text-xs font-bold ${texto2}`}>Sangrias e suprimentos</h3>
      {lida.erro ? (
        <ErroDeLeitura oQue="as sangrias e os suprimentos deste turno" motivo={lida.erro} aoTentar={lida.recarregar} ocupado={lida.carregando} />
      ) : !lista ? (
        <SkeletonList rows={1} />
      ) : lista.length === 0 ? (
        <p className={`text-sm ${texto2}`}>Nenhuma sangria nem suprimento neste turno.</p>
      ) : (
        <>
          <p className="text-sm">
            {soma.map((s, i) => (
              <span key={s.rotulo}>{i > 0 && ' · '}{s.rotulo}: <span className="whitespace-nowrap font-mono">{brl(s.valor)}</span></span>
            ))}
          </p>
          <ListaDeMovimentos movimentos={lista} />
        </>
      )}
    </section>
  );
}
