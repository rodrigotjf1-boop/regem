'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { Carregando, DE_NOVO_MS, useTela } from '@/components/manutencao/pecas';
import { GavetaDosAjustes } from '@/components/salao/ajustes-do-salao';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { texto2 } from '@/components/ui/lista';
import { apiSalao } from '@/lib/api-regras-do-salao';
import { apiTreino } from '@/lib/api-treino-equipe';
import { AsAulas, OQuePedeVoce, QuandoNasceUmaAula } from './as-aulas';
import { NovaAula } from './dialogos-da-aula';
import { GavetaDaAula } from './gaveta-da-aula';
import { ListaDoCurso, ResumoDoCurso, temCurso } from './o-curso';
import { ID_DO_CURSO, ID_DOS_TREINOS, seLigada } from './pecas';

// CHECKLIST & REGISTROS › TREINOS (protótipo `mockups/regem-salao-e-treino.html`, ST-9 a ST-12; migs 649 e 663, só na nuvem, desligado de
// fábrica): as aulas de 2 minutos tiradas do procedimento da casa e, à parte, o curso que a lei pede. São duas chaves: a tela mostra a que estiver
// ligada, e a falha de uma não tira a outra.

type Aberto = { o: 'aula'; id: string; lojaId: string; nome: string } | { o: 'nova' } | { o: 'ajustes' } | null;

export function SecaoDosTreinos({ treino, salao, lojaInicial }: { treino: boolean; salao: boolean; lojaInicial: string }) {
  const aulas = useTela(() => seLigada(treino, apiTreino.aba, 'TREINO_INDISPONIVEL'), 0, 'Não consegui abrir as aulas agora. As que já foram mandadas continuam chegando.', DE_NOVO_MS);
  const curso = useTela(() => seLigada(salao, apiSalao.curso, 'SALAO_INDISPONIVEL'), 0, 'Não consegui abrir o curso agora. Os certificados estão guardados.', DE_NOVO_MS * 5);
  const [aberto, setAberto] = useState<Aberto>(null);
  const fechar = useCallback(() => setAberto(null), []);
  /** Tirada a aula, a linha que abriu a gaveta some na leitura seguinte: o cursor vai ao título, e não a ela. */
  const [tiradas, setTiradas] = useState(0);
  useEffect(() => {
    if (tiradas) document.getElementById(ID_DOS_TREINOS)?.focus();
  }, [tiradas]);
  const ligado = useMemo(() => ({ salao, treino }), [salao, treino]);
  if (aulas.l.tipo === 'lendo' || curso.l.tipo === 'lendo') return <Carregando texto="Lendo os treinos" />;

  const aba = aulas.l.tipo === 'ok' ? aulas.l.v : null;
  const doCurso = curso.l.tipo === 'ok' && temCurso(curso.l.v) ? curso.l.v : null;
  const lojas = aba?.lojas ?? (curso.l.tipo === 'ok' ? curso.l.v?.lojas : null) ?? [];
  const daLista = lojas.find((l) => l.id === lojaInicial) ?? lojas[0];
  const criar = aba?.podeGravar && aba.lojas.length > 0 ? () => setAberto({ o: 'nova' }) : null;
  const titulo = aba ? ID_DOS_TREINOS : ID_DO_CURSO;
  const abrirAula = (a: { id: string; lojaId: string; nome: string }) => setAberto({ o: 'aula', id: a.id, lojaId: a.lojaId, nome: a.nome });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className={`min-w-0 flex-1 basis-72 break-words text-sm ${texto2}`}>
          {aba ? 'Aulas de 2 minutos, tiradas do procedimento da sua casa. Chegam no começo do turno, nunca na folga.' : 'O curso que a lei pede, com o certificado de cada pessoa da equipe.'}
        </p>
        <div className="flex flex-wrap gap-2">
          {criar && (
            <Button type="button" size="sm" onClick={criar}>
              Nova aula
            </Button>
          )}
          {daLista && (
            <Button type="button" size="sm" variant="outline" onClick={() => setAberto({ o: 'ajustes' })}>
              Ajustes
            </Button>
          )}
        </div>
      </div>
      <QuandoFalhou l={aulas.l} tentar={aulas.carregar} />
      <QuandoFalhou l={curso.l} tentar={curso.carregar} />
      {!aba && !doCurso && aulas.l.tipo === 'ok' && curso.l.tipo === 'ok' && (
        <Card className="p-8 text-center text-sm">
          <h2 className="font-display text-lg font-bold">Nada por aqui ainda</h2>
          <p className="break-words">O lugar da sua loja não pede o curso de ajuda à mulher em risco, e as aulas de 2 minutos ainda não estão ligadas.</p>
        </Card>
      )}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        {aba && <OQuePedeVoce aba={aba} aoAbrir={abrirAula} />}
        <div className="min-w-0 space-y-4 empty:hidden">
          {doCurso && <ResumoDoCurso d={doCurso} aoReler={curso.carregar} />}
          {aba && <QuandoNasceUmaAula lojas={aba.lojas} />}
        </div>
      </div>
      {aba && <AsAulas aba={aba} lojaInicial={lojaInicial} aoAbrir={abrirAula} aoCriar={criar} />}
      {doCurso && <ListaDoCurso d={doCurso} lojaInicial={lojaInicial} aoReler={curso.carregar} />}

      {aberto?.o === 'aula' && (
        <GavetaDaAula
          key={aberto.id}
          id={aberto.id}
          lojaId={aberto.lojaId}
          nome={aberto.nome}
          voltarPara={titulo}
          aoFechar={fechar}
          aoMudar={aulas.carregar}
          aoTirar={() => {
            fechar();
            setTiradas((n) => n + 1);
            aulas.carregar();
          }}
        />
      )}
      {aberto?.o === 'nova' && aba && (
        <NovaAula
          lojas={aba.lojas}
          lojaInicial={lojaInicial}
          voltarPara={titulo}
          aoFechar={fechar}
          aoCriar={(a) => {
            aulas.carregar();
            abrirAula(a);
          }}
          aoAbrir={(id, lojaId) => abrirAula({ id, lojaId, nome: aba.aulas.find((a) => a.id === id)?.nome ?? 'A aula' })}
        />
      )}
      {aberto?.o === 'ajustes' && daLista && (
        <GavetaDosAjustes
          lojaInicial={daLista.id}
          ligado={ligado}
          voltarPara={titulo}
          aoContar={null}
          aoFechar={fechar}
          aoSalvo={() => {
            aulas.carregar();
            curso.carregar();
          }}
        />
      )}
    </div>
  );
}

function QuandoFalhou({ l, tentar }: { l: { tipo: 'lendo' } | { tipo: 'erro'; msg: string } | { tipo: 'ok'; velha?: string }; tentar: () => void }) {
  const msg = l.tipo === 'erro' ? l.msg : l.tipo === 'ok' && l.velha ? `${l.velha} O que está aqui é da leitura de antes.` : '';
  return msg ? (
    <Card className="p-4">
      <Falhou msg={msg} tentar={tentar} />
    </Card>
  ) : null;
}
