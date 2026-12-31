'use client';

import { useState } from 'react';
import { Eye } from 'lucide-react';
import { Bloco } from '@/components/conciliacao/quadro';
import { LinhaDoQuadro } from '@/components/lucro/pecas';
import { SemLinha } from '@/components/salao/lista-das-placas';
import { BotaoDaLinha, Dica, Linha, LINHAS } from '@/components/seguranca-alimentos/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FiltroBusca, FiltroSelect, Filtros, ListaDados, NomeComApoio, Selo, semAcento, Situacoes, TituloLista, type Situacao } from '@/components/ui/lista';
import { aulasQuePedem, DA_AULA, maximoPorSemana, quantosFizeram, SITUACOES_DA_AULA, type AbaDosTreinos, type AulaNaLista } from '@/lib/treino-equipe';
import { ID_DOS_TREINOS } from './pecas';

// TREINOS › AS AULAS DE 2 MINUTOS: o que pede a pessoa, quando nasce uma aula e a lista. A tela diz quem já fez, e nunca quem errou a pergunta: o
// servidor não guarda isso.

export function OQuePedeVoce({ aba, aoAbrir }: { aba: AbaDosTreinos; aoAbrir: (a: AulaNaLista) => void }) {
  const pedem = aulasQuePedem(aba);
  const variasLojas = aba.lojas.length > 1;
  return (
    <Bloco titulo="O que pede você">
      {pedem.length === 0 ? (
        <p className="text-sm">Nenhuma aula espera você agora.</p>
      ) : (
        <ol className="divide-y divide-border">
          {pedem.map((a, i) => (
            <LinhaDoQuadro key={a.id} n={i + 1} titulo={variasLojas ? `${a.nome}, ${a.loja}` : a.nome} texto={a.porQue}>
              <BotaoDaLinha rotulo="Ler a aula" de={`${a.nome}, ${a.loja}`} tom={i ? 'outline' : 'default'} aoClicar={() => aoAbrir(a)} />
            </LinhaDoQuadro>
          ))}
        </ol>
      )}
      {aba.semProcedimento.length > 0 && (
        <div className="border-t border-border pt-3">
          <h3 className="text-sm font-bold">Falta o procedimento</h3>
          <ul className={LINHAS}>
            {aba.semProcedimento.map((s) => (
              <Linha key={`${s.lojaId}:${s.erro}`} titulo={variasLojas ? s.loja : 'O mesmo erro se repetiu'} detalhe={s.frase} />
            ))}
          </ul>
          <Dica>A aula sai do que a casa escreveu. Publique o jeito de fazer em &ldquo;Checklists e documentos&rdquo;, e eu proponho a aula.</Dica>
        </div>
      )}
    </Bloco>
  );
}

export function QuandoNasceUmaAula({ lojas }: { lojas: AbaDosTreinos['lojas'] }) {
  return (
    <Bloco titulo="Quando nasce uma aula">
      <ul className="list-disc space-y-1 pl-5 text-sm">
        <li>Entrou gente nova na função.</li>
        <li>O procedimento mudou.</li>
        <li>O mesmo erro se repetiu no mês.</li>
      </ul>
      {lojas.length > 0 && <Dica>{maximoPorSemana(lojas)} Ela chega 5 minutos depois do começo do turno, e nunca na folga.</Dica>}
    </Bloco>
  );
}

const TOM = { pedir: 'critico', refazer: 'aviso', noar: undefined, feita: undefined } as const;

export function AsAulas({ aba, lojaInicial, aoAbrir, aoCriar }: { aba: AbaDosTreinos; lojaInicial: string; aoAbrir: (a: AulaNaLista) => void; aoCriar: (() => void) | null }) {
  const [busca, setBusca] = useState('');
  const [loja, setLoja] = useState(aba.lojas.length > 1 && aba.lojas.some((l) => l.id === lojaInicial) ? lojaInicial : '');
  const [sit, setSit] = useState(-1);
  const situacoes: Situacao<AulaNaLista>[] = SITUACOES_DA_AULA.map((s) => ({ rotulo: DA_AULA[s].rotulo, filtro: (a) => a.situacao === s, tom: TOM[s] }));
  const procura = semAcento(busca.trim());
  const base = aba.aulas.filter((a) => (!loja || a.lojaId === loja) && (!procura || semAcento(`${a.nome} ${a.procedimento}`).includes(procura)));
  const linhas = sit < 0 ? base : base.filter(situacoes[sit].filtro);
  if (!aba.aulas.length)
    return (
      <Card className="space-y-3 p-8 text-center text-sm">
        <h2 id={ID_DOS_TREINOS} tabIndex={-1} className="font-display text-lg font-bold outline-none">
          Nenhuma aula ainda
        </h2>
        <p className="break-words">A aula sai de um procedimento da casa. Escreva o primeiro em &ldquo;Checklists e documentos&rdquo;, ou escolha um que já existe.</p>
        {aoCriar && (
          <Button type="button" onClick={aoCriar}>
            Nova aula
          </Button>
        )}
      </Card>
    );
  return (
    <section aria-labelledby={ID_DOS_TREINOS} className="space-y-3">
      <TituloLista id={ID_DOS_TREINOS} titulo="As aulas" total={aba.aulas.length} mostrando={linhas.length} um="aula" varios="aulas" />
      <Situacoes base={base} opcoes={situacoes} valor={sit} aoMudar={setSit} todas={{ rotulo: 'Todas', filtro: () => true }} />
      <Filtros>
        <FiltroBusca id="treinos-busca" valor={busca} aoMudar={setBusca} placeholder="Buscar pela aula ou pelo procedimento" />
        {aba.lojas.length > 1 && (
          <FiltroSelect id="treinos-loja" rotulo="Loja" todos="Todas as lojas" opcoes={aba.lojas.map((l) => ({ v: l.id, rotulo: l.nome }))} valor={loja} aoMudar={setLoja} />
        )}
      </Filtros>
      {linhas.length === 0 ? (
        <SemLinha
          titulo="Nenhuma aula com esse filtro"
          aoLimpar={() => {
            setBusca('');
            setLoja('');
            setSit(-1);
          }}
        />
      ) : (
        <ListaDados
          legenda="As aulas de dois minutos, com quem já fez"
          linhas={linhas}
          chave={(a) => a.id}
          nome={(a) => `${a.nome}, ${a.loja}`}
          colunas={[
            { titulo: 'Aula', classe: 'min-w-64', inteira: true, celula: (a) => <NomeComApoio nome={a.nome} apoio={`Do procedimento "${a.procedimento}"`} /> },
            { titulo: 'Loja', classe: 'min-w-32', celula: (a) => a.loja },
            { titulo: 'Quem fez', classe: 'min-w-28', celula: (a) => (a.total ? quantosFizeram(a) : 'Ninguém escolhido') },
            { titulo: 'Situação', classe: 'min-w-40', celula: (a) => <Selo tom={DA_AULA[a.situacao].tom}>{a.escrevendo ? 'Escrevendo' : DA_AULA[a.situacao].rotulo}</Selo> },
          ]}
          acoes={() => [{ rotulo: 'Abrir', icone: Eye, aoClicar: aoAbrir }]}
        />
      )}
    </section>
  );
}
