'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { distApi } from '@/lib/api';
import { type EstadoDoVigia, type FilaDoHub, CARTAO, NEUTRO, PRIMARIO, mensagemDe, plural, quando, soHora } from './vigia-codigo/comum';
import { ParteAchados } from './vigia-codigo/parte-achados';
import { oQueOlhou, ParteVoltas, testesEmTexto } from './vigia-codigo/parte-voltas';
import { ParteChave } from './vigia-codigo/parte-chave';

// Console da distribuição → aba "Vigia de código" (protótipo `mockups/regem-vigia-de-codigo.html`, aprovado pelo dono em
// 09/12/2026 com as recomendadas, VG-1 a VG-10). O vigia é a rotina na nuvem da Anthropic que confere a `main` a cada 3
// horas e, no fim de toda volta, entrega aqui o que viu (mig 572, `POST /vigia/voltas`). A faixa do topo nunca diz
// "entregando" sem volta recente (VG-4): mais de 4 horas sem volta é "sem volta desde". Diretoria e Técnico; a chave, só a
// Diretoria.
//
// Desde a mig 597 (a fila de achados do hub, FA-8), depois que a lista vai para o hub as decisões são lá: aqui fica o atalho, e
// a lista só de leitura com a prova inteira, as voltas e a chave.

type Parte = 'achados' | 'voltas' | 'chave';

function FaixaDaSituacao({ e, ehDiretoria, irPara }: { e: Extract<EstadoDoVigia, { semMigration: false }>; ehDiretoria: boolean; irPara: (p: Parte) => void }) {
  if (e.situacao === 'nunca') {
    return (
      <div className={`${CARTAO} flex flex-wrap items-start justify-between gap-3`} role="status">
        <div className="min-w-0 max-w-3xl">
          <p className="font-semibold text-slate-100">O vigia ainda não entregou nenhuma volta</p>
          <p className="mt-1 text-sm text-slate-300">
            {ehDiretoria
              ? 'Para ele entregar aqui, gere a chave em "Chave do vigia" e cole na nuvem da Anthropic, com os passos que aparecem lá. A primeira entrega chega na volta seguinte.'
              : 'Para ele entregar aqui, a Diretoria gera a chave em "Chave do vigia" e cola na nuvem da Anthropic. A primeira entrega chega na volta seguinte.'}
          </p>
        </div>
        {ehDiretoria && (
          <button type="button" className={PRIMARIO} onClick={() => irPara('chave')}>
            Chave do vigia
          </button>
        )}
      </div>
    );
  }
  if (e.situacao === 'sem_volta') {
    const desde = e.semVoltaDesde ? new Date(e.semVoltaDesde).getTime() : Date.now();
    const horas = Math.max(4, Math.floor((Date.now() - desde) / 3_600_000));
    const faltaram = Math.max(1, Math.floor(horas / 3));
    const email =
      e.semVoltaAvisadoEm && (e.semVoltaEmail === 'enviado' || e.semVoltaEmail === 'parcial')
        ? `Avisamos a Diretoria por e-mail ${quando(e.semVoltaAvisadoEm)}.`
        : e.semVoltaEmail === 'sem_chave'
          ? 'O e-mail à Diretoria não saiu: falta a chave do Resend no servidor.'
          : e.semVoltaEmail === 'falhou'
            ? 'O e-mail à Diretoria falhou; a rotina tenta de novo.'
            : 'O e-mail à Diretoria sai na próxima conferência (a cada 15 minutos).';
    return (
      <div className="rounded-xl border border-red-500/50 bg-red-500/10 p-4" role="status">
        <p className="font-semibold text-red-100">
          ⚠️ Sem volta desde {quando(e.semVoltaDesde)} (há {horas} h)
        </p>
        <p className="mt-1 max-w-3xl text-sm text-red-100/90">
          O vigia roda a cada 3 horas, então já {faltaram === 1 ? 'faltou 1 volta' : `faltaram ${faltaram} voltas`}. {email} Isso não quer dizer que o código está bem: quer dizer que ninguém conferiu. Veja em claude.ai/code › Rotinas ›
          &quot;Vigia de código do Regem&quot; se a rotina está ligada e o que a última volta disse.
          {!e.temChave ? ' Hoje não há chave ligada: sem ela o Regem recusa as entregas.' : ''}
        </p>
      </div>
    );
  }
  const u = e.ultimaVolta;
  const testes = u ? testesEmTexto(u) : null;
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4" role="status">
      <div className="min-w-0 max-w-3xl">
        <p className="font-semibold text-emerald-100">✅ O vigia está entregando</p>
        {u && (
          <p className="mt-1 text-sm text-emerald-50/90">
            Última volta {quando(u.iniciadaEm)}: {u.tipo === 'funda' ? 'funda' : 'curta'}, {oQueOlhou(u).replace(/^S/, 's')}
            {testes ? `, testes ${testes}` : ''}.{e.proximaPrevista ? ` A próxima é por volta das ${soHora(e.proximaPrevista)}.` : ''}
            {u.falhas > 0 ? ` O vigia anotou ${plural(u.falhas, 'falha dele', 'falhas dele')} nessa volta (veja em "Voltas").` : ''}
          </p>
        )}
      </div>
      <button type="button" className={NEUTRO} onClick={() => irPara('voltas')}>
        Ver as voltas
      </button>
    </div>
  );
}

/** O atalho para a fila de achados do hub, ou por que ela ainda não vale. */
function FaixaDaFila({ h }: { h: FilaDoHub }) {
  if (!h.historiaEm) {
    return h.erro ? (
      <p className={`${CARTAO} text-sm text-slate-300`} role="status">
        As decisões vão passar para a fila de achados do hub da DMS, com tudo o que já está aqui. Por enquanto, decida aqui. {h.erro}
      </p>
    ) : null;
  }
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-sky-500/40 bg-sky-500/10 p-4">
      <div className="min-w-0 max-w-3xl" role="status">
        <p className="font-semibold text-sky-100">As decisões dos achados agora são na fila do hub da DMS</p>
        <p className="mt-1 text-sm text-sky-50/90">
          Lá estão os achados de todos os produtos, com prazo e dono. Aqui ficam a prova inteira, as voltas e a chave. O que for decidido lá aparece aqui em até 5 minutos
          {h.lidoEm ? ` (última leitura: ${quando(h.lidoEm)})` : ''}.{h.avisa ? ' O e-mail dos achados críticos e altos também sai de lá.' : ''}
        </p>
        {h.erro && (
          <p className="mt-1 text-sm text-amber-100">
            {h.erro}
            {h.pendentes > 0 ? ` ${plural(h.pendentes, 'volta espera', 'voltas esperam')} para ir.` : ''}
          </p>
        )}
      </div>
      {h.endereco && (
        <a href={h.endereco} target="_blank" rel="noopener noreferrer" className={PRIMARIO}>
          Abrir a fila de achados ↗
        </a>
      )}
    </div>
  );
}

export function VigiaCodigoNoConsole({ ehDiretoria, aoContar }: { ehDiretoria: boolean; aoContar?: (atencao: number) => void }) {
  const [estado, setEstado] = useState<EstadoDoVigia | null>(null);
  const [erro, setErro] = useState('');
  const [parte, setParte] = useState<Parte>('achados');
  const leitura = useRef(0);
  // A contagem do selo da aba sobe pela ref: uma função nova a cada desenho da página não pode refazer a leitura.
  const contar = useRef(aoContar);
  contar.current = aoContar;

  const carregar = useCallback(async () => {
    const vez = ++leitura.current;
    setErro('');
    try {
      const r = (await distApi.vigiaCodigo()) as EstadoDoVigia;
      if (vez !== leitura.current) return;
      setEstado(r);
      if (!r.semMigration) contar.current?.(r.contagens.atencao);
    } catch (e) {
      if (vez === leitura.current) setErro(mensagemDe(e, 'Não consegui ler a situação do vigia.'));
    }
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const vivo = estado && !estado.semMigration ? estado : null;

  return (
    <section className="space-y-3" aria-labelledby="vigia-codigo-titulo">
      <div className="min-w-0">
        <h2 id="vigia-codigo-titulo" className="text-sm font-semibold text-slate-100">
          Vigia de código
        </h2>
        <p className="mt-1 max-w-3xl text-xs text-slate-300">
          O vigia é a rotina na nuvem da Anthropic que confere cada mudança na <code className="font-mono">main</code> a cada 3 horas (às 02, 05, 08, 11, 14, 17, 20 e 23 h). Às 08:00 ele faz a volta funda, com a suíte inteira e as dependências. No fim de toda volta ele entrega aqui o que viu, mesmo quando não acha nada. Ele não corrige o código nem abre PR: quem corrige é você, a partir do que está aqui.
        </p>
      </div>

      {erro && (
        <div className={`${CARTAO} flex flex-wrap items-center justify-between gap-3`} role="alert">
          <p className="text-sm text-red-300">
            {erro} {estado ? 'O que já estava aqui não foi apagado.' : ''}
          </p>
          <button type="button" className={NEUTRO} onClick={() => void carregar()}>
            Tentar de novo
          </button>
        </div>
      )}
      {!estado && !erro && <div className="h-20 animate-pulse rounded-xl bg-slate-800/60 motion-reduce:animate-none" aria-busy="true" aria-label="Carregando a situação do vigia" />}
      {estado?.semMigration && (
        <p className={`${CARTAO} text-sm text-amber-100`} role="status">
          As tabelas do vigia ainda não existem nesta nuvem (migration 572). Os achados aparecem depois da migration.
        </p>
      )}
      {vivo && <FaixaDaSituacao e={vivo} ehDiretoria={ehDiretoria} irPara={setParte} />}
      {vivo?.hub && <FaixaDaFila h={vivo.hub} />}

      {vivo && (
        <>
          <div className="flex flex-wrap gap-2 border-b border-slate-800 pb-2" role="group" aria-label="Partes do vigia">
            {(
              [
                ['achados', 'Achados'],
                ['voltas', 'Voltas'],
                ['chave', 'Chave do vigia'],
              ] as const
            ).map(([valor, rotulo]) => (
              <button
                key={valor}
                type="button"
                aria-pressed={parte === valor}
                onClick={() => setParte(valor)}
                className={`min-h-10 rounded-lg px-3.5 text-sm font-semibold ${parte === valor ? 'bg-slate-100 text-slate-950' : 'text-slate-300 hover:bg-slate-800'}`}
              >
                {rotulo}
              </button>
            ))}
          </div>
          {parte === 'achados' && <ParteAchados contagens={vivo.contagens} ultimaVoltaEm={vivo.ultimaVolta?.iniciadaEm ?? null} fila={vivo.hub?.historiaEm ? vivo.hub : null} aoMudar={() => void carregar()} />}
          {parte === 'voltas' && <ParteVoltas />}
          {parte === 'chave' && <ParteChave ehDiretoria={ehDiretoria} proximaPrevista={vivo.proximaPrevista} aoMudar={() => void carregar()} />}
        </>
      )}
    </section>
  );
}
