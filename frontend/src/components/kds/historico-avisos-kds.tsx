'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { AVISOS_DA_TELA, horaDoAviso, situacaoDoAviso, tiposQueRecebe, type AvisosDoKds } from '@/lib/kds-fila';
import { contagemDoHistorico, juntarPaginaDoHistorico, noFiltroDoHistorico, type FiltroDoHistorico } from '@/lib/kds-tela';

/* eslint-disable @typescript-eslint/no-explicit-any */

// HISTÓRICO DOS AVISOS DESTA TELA (auditoria do KDS de 11/11/2026, onda 3 — mig 412; protótipo aprovado, aba 1, gaveta
// "Histórico"): cada aviso que foi ao rodapé, com a hora, de onde veio e o que aconteceu — quem tocou "Ciente" e quando,
// se saiu sozinho, se ainda espera, ou se esta tela não o mostra (os tipos que ela não recebe, o alerta de outro KDS) —
// para ninguém achar que o aviso sumiu. As últimas 24 horas do servidor (guardado por 90 dias).
// Rodada 4 (KDS-R4-10): o filtro e as contagens vão ao SERVIDOR, com o KDS e os tipos desta tela, e valem antes da página
// de 300 — antes 300 informativos mais novos zeravam o "Sem ciente" com um urgente esperando. "Mostrar mais antigos" lê a
// página seguinte. Servidor antigo (sem `contagem`): a conta e o filtro são feitos aqui, como antes.

export function HistoricoAvisosKds({ avisos, kdsId }: { avisos: AvisosDoKds; kdsId: string | null }) {
  const [rows, setRows] = useState<any[] | null>(null);
  const [resposta, setResposta] = useState<any>(null);
  const [proximo, setProximo] = useState<string | null>(null);
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(false);
  const [carregandoMais, setCarregandoMais] = useState(false);
  const [filtro, setFiltro] = useState<FiltroDoHistorico>('todos');
  // Só a resposta da leitura mais nova vale (trocar de filtro no meio de uma leitura — V64).
  const seq = useRef(0);
  const tipos = useMemo(() => tiposQueRecebe(avisos), [avisos]);

  const carregar = useCallback(async () => {
    const minha = ++seq.current;
    setCarregando(true);
    setErro('');
    try {
      const r: any = await api.kdsAvisosHistorico(undefined, { kds: kdsId, tipos, situacao: filtro });
      if (minha !== seq.current) return;
      setRows(Array.isArray(r?.avisos) ? r.avisos : []);
      setResposta(r);
      setProximo(typeof r?.proximo === 'string' ? r.proximo : null);
    } catch (e) {
      if (minha !== seq.current) return;
      // 404 = servidor ainda sem esta rota (servidor da loja antes da atualização)
      setErro((e as any)?.status === 404 ? 'O histórico dos avisos chega com a próxima atualização do servidor.' : e instanceof Error ? e.message : 'Não foi possível carregar.');
    } finally {
      if (minha === seq.current) setCarregando(false);
    }
  }, [kdsId, tipos, filtro]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  async function maisAntigos() {
    if (!proximo) return;
    const minha = seq.current;
    setCarregandoMais(true);
    try {
      const r: any = await api.kdsAvisosHistorico(undefined, { kds: kdsId, tipos, situacao: filtro, antes: proximo });
      if (minha !== seq.current) return; // trocou o filtro no meio: a página não é deste filtro
      setRows((atual) => juntarPaginaDoHistorico(atual ?? [], Array.isArray(r?.avisos) ? r.avisos : []));
      setProximo(typeof r?.proximo === 'string' ? r.proximo : null);
    } catch (e) {
      if (minha === seq.current) setErro(e instanceof Error ? e.message : 'Não consegui ler os avisos mais antigos.');
    } finally {
      setCarregandoMais(false);
    }
  }

  const lista = useMemo(
    () =>
      (rows ?? []).map((a) => {
        const s = situacaoDoAviso(a, avisos, kdsId);
        // O pedido de medida fica até alguém anotar, e não é urgente (a mesma conta do servidor).
        const urg = a.prioridade === 'danger' || (a.fica === true && a.tipo !== 'medida');
        return { ...a, ...s, urg, ic: AVISOS_DA_TELA.find((t) => t.k === a.tipo)?.ic ?? '🔔' };
      }),
    [rows, avisos, kdsId],
  );
  const conta = contagemDoHistorico(lista, resposta);
  // Com o servidor novo a lista já vem filtrada; o filtro daqui é a mesma régua (e o que vale no servidor antigo).
  const vistos = lista.filter((a) => noFiltroDoHistorico(a, filtro));

  return (
    <>
      <div className="k-seg2" role="group" aria-label="Filtrar o histórico dos avisos">
        {(
          [
            ['todos', 'Todos'],
            ['urg', 'Urgentes'],
            ['sem', 'Sem ciente'],
            ['nao', 'Não mostrados'],
          ] as const
        ).map(([f, rotulo]) => (
          <button key={f} type="button" aria-pressed={filtro === f} onClick={() => setFiltro(f)}>
            {rotulo} {conta[f]}
          </button>
        ))}
      </div>
      <div className="k-grupo">
        <button type="button" className="k-bt" onClick={carregar} disabled={carregando}>
          {carregando ? 'Atualizando…' : 'Atualizar'}
        </button>
      </div>
      {erro && (
        <p className="k-nota" role="alert" style={{ color: 'var(--k-erro)' }}>
          {erro}
        </p>
      )}
      {!erro && rows === null && <p className="k-nota">Carregando…</p>}
      {rows && vistos.length === 0 && (
        <p className="k-nota">{conta.todos ? 'Nada com este filtro nas últimas 24 horas.' : 'Nenhum aviso nas últimas 24 horas.'}</p>
      )}
      {vistos.length > 0 && (
        <ol className="k-hist" aria-label="Avisos das últimas 24 horas">
          {vistos.map((a) => (
            <li key={a.id} className="k-h" data-aviso={a.id}>
              <time>{horaDoAviso(a.em)}</time>
              <b>
                <span aria-hidden="true">{a.ic} </span>
                {a.titulo}
              </b>
              <p>
                {a.origem ?? ''}
                {a.detalhe ? ` · ${a.detalhe}` : ''}
              </p>
              <span className="st">{a.texto}</span>
            </li>
          ))}
        </ol>
      )}
      {proximo && (
        <div className="k-grupo">
          <button type="button" className="k-bt" onClick={() => void maisAntigos()} disabled={carregandoMais}>
            {carregandoMais ? 'Lendo…' : 'Mostrar mais antigos'}
          </button>
        </div>
      )}
      <p className="k-nota">Últimas 24 horas desta loja · guardado por 90 dias.</p>
    </>
  );
}
