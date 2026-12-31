'use client';

import { useId, useState } from 'react';
import { BellRing, Eye } from 'lucide-react';
import { Bloco } from '@/components/conciliacao/quadro';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { CursoDaPessoa } from '@/components/salao/curso-da-pessoa';
import { SemLinha } from '@/components/salao/lista-das-placas';
import { EscreverRecado } from '@/components/salao/mandar-o-recado';
import { ALei, mudouNoMeio } from '@/components/salao/pecas';
import { TrocarTurnos } from '@/components/salao/trocar-turnos';
import { BotaoDaLinha, Dica, Linha, LINHAS } from '@/components/seguranca-alimentos/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { FiltroBusca, FiltroSelect, Filtros, ListaDados, NomeComApoio, Selo, semAcento, Situacoes, texto2, TituloLista, type Situacao } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { Dialogo } from '@/components/ui/sobreposto';
import { apiSalao } from '@/lib/api-regras-do-salao';
import {
  algunsNomes, desdeQuando, DO_CURSO_NA_LISTA, fraseDoMandado, horasDescobertas, quandoDescoberta, quantoFaltaParaVencer, resumoDoCurso, semOCurso, SITUACOES_NO_CURSO, type CursoNaTela, type HoraDescoberta, type PessoaNoCurso,
} from '@/lib/curso-e-recados';
import { diaBr } from '@/lib/regras-do-salao';
import { ID_DO_CURSO } from './pecas';

// TREINOS › O CURSO QUE A LEI PEDE (a ajuda à mulher em risco): quem fez, até quando vale, a foto do certificado e a hora da escala sem ninguém
// treinado, com a troca que resolve. A troca é uma sugestão: ela só leva a Escalas. Na loja em que a lei não pede o curso, nada disto aparece.

type Descoberta = HoraDescoberta & { hoje: string };
type Aberto = { o: 'curso'; p: PessoaNoCurso; titulo?: string } | { o: 'avisar'; p: PessoaNoCurso } | { o: 'troca'; h: Descoberta } | { o: 'guardar' } | null;

const chaveDe = (p: Pick<PessoaNoCurso, 'id' | 'lojaId'>): string => `${p.lojaId}:${p.id}`;
/** O valor com uma explicação embaixo. As duas linhas seguem o lado da célula: à esquerda na tabela, à direita no cartão. */
const ComApoio = ({ valor, apoio }: { valor: string; apoio: string }) => (
  <>
    <span className="block break-words font-bold">{valor}</span>
    <span className={`block break-words text-xs ${texto2}`}>{apoio}</span>
  </>
);
/** Só as lojas que pedem o curso, ou que a DMS está conferindo. */
const lojasDoCurso = (d: CursoNaTela) => d.lojas.filter((l) => l.regra);
export const temCurso = (d: CursoNaTela | null): d is CursoNaTela => !!d && lojasDoCurso(d).length > 0;

/** O alto da tela: quem está sem o curso, o próximo que vence e as horas sem ninguém treinado. */
export function ResumoDoCurso({ d, aoReler }: { d: CursoNaTela; aoReler: () => void }) {
  const [aberto, setAberto] = useState<Aberto>(null);
  const resumo = resumoDoCurso(d);
  const horas = horasDescobertas(d);
  const variasLojas = d.lojas.length > 1;
  const conferindo = d.lojas.filter((l) => l.regra === 'conferindo');
  return (
    <Bloco titulo="O curso que a lei pede">
      {resumo.map((r) => (
        <p key={r.loja ?? ''} className="break-words text-sm">
          {r.loja && <span className="font-semibold">{r.loja}: </span>}
          {r.sem.length ? (
            <>
              <b>{algunsNomes(r.sem)}</b> ainda {r.sem.length === 1 ? 'não tem' : 'não têm'} o curso em dia.
            </>
          ) : (
            'Ninguém está sem o curso.'
          )}
          {r.perto && ` O de ${algunsNomes(r.perto.nomes)} vence em ${diaBr(r.perto.vence, r.hoje)}.`}
        </p>
      ))}
      {conferindo.length > 0 && <Dica>{variasLojas ? `${algunsNomes(conferindo.map((l) => l.nome))}: a` : 'A'} DMS está conferindo a regra deste curso. Por enquanto, ele não conta como falta.</Dica>}
      {horas.length > 0 && (
        <div className="border-t border-border pt-3">
          <h3 className="text-sm font-bold">Sem ninguém treinado na escala</h3>
          <ul className={LINHAS}>
            {horas.map((h) => {
              const quando = quandoDescoberta(h, h.hoje);
              const titulo = variasLojas ? `${quando}, ${h.loja}` : quando;
              return (
                <Linha key={`${h.lojaId}:${h.dia}:${h.horas}`} titulo={titulo} detalhe={h.porque}>
                  {h.troca && <BotaoDaLinha rotulo="Ver a troca" de={titulo} aoClicar={() => setAberto({ o: 'troca', h })} />}
                </Linha>
              );
            })}
          </ul>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {d.podeGravar && d.pessoas.length > 0 && (
          <Button type="button" size="sm" variant="outline" className="h-auto min-h-10 whitespace-normal" onClick={() => setAberto({ o: 'guardar' })}>
            Guardar um certificado
          </Button>
        )}
      </div>
      <OsDialogos d={d} aberto={aberto} aoAbrir={setAberto} aoReler={aoReler} />
    </Bloco>
  );
}

const TOM = { nunca: 'aviso', vencido: 'critico', perto: 'aviso', ok: undefined, conferindo: undefined } as const;

export function ListaDoCurso({ d, lojaInicial, aoReler }: { d: CursoNaTela; lojaInicial: string; aoReler: () => void }) {
  const [aberto, setAberto] = useState<Aberto>(null);
  const lojas = lojasDoCurso(d);
  const [busca, setBusca] = useState('');
  const [loja, setLoja] = useState(lojas.length > 1 && lojas.some((l) => l.id === lojaInicial) ? lojaInicial : '');
  const [sit, setSit] = useState(-1);
  const situacoes: Situacao<PessoaNoCurso>[] = SITUACOES_NO_CURSO.filter((s) => s !== 'conferindo' || d.pessoas.some((p) => p.situacao === s)).map((s) => ({
    rotulo: DO_CURSO_NA_LISTA[s].rotulo, filtro: (p) => p.situacao === s, tom: TOM[s],
  }));
  const procura = semAcento(busca.trim());
  const base = d.pessoas.filter((p) => (!loja || p.lojaId === loja) && (!procura || semAcento(p.nome).includes(procura)));
  const linhas = sit < 0 ? base : base.filter(situacoes[sit].filtro);
  const hojeDe = new Map(d.lojas.map((l) => [l.id, l.hoje]));
  const hoje = (p: PessoaNoCurso): string => hojeDe.get(p.lojaId)!;
  const regras = [...new Map(lojas.flatMap((l) => (l.regra && l.regra !== 'conferindo' ? [[l.regra.norma, l.regra] as const] : []))).values()];
  return (
    <section aria-labelledby={ID_DO_CURSO} className="space-y-3">
      <TituloLista id={ID_DO_CURSO} titulo="Quem tem o curso" total={d.pessoas.length} mostrando={linhas.length} um="pessoa" varios="pessoas" />
      {d.pessoas.length === 0 ? (
        <Card className="p-8 text-center text-sm">
          <p>Ninguém na equipe desta loja ainda. Cadastre as pessoas, e a lista aparece aqui.</p>
        </Card>
      ) : (
        <>
          <Situacoes base={base} opcoes={situacoes} valor={sit} aoMudar={setSit} todas={{ rotulo: 'Todos', filtro: () => true }} />
          <Filtros>
            <FiltroBusca id="treinos-curso-busca" valor={busca} aoMudar={setBusca} placeholder="Buscar pelo nome" />
            {lojas.length > 1 && <FiltroSelect id="treinos-curso-loja" rotulo="Loja" todos="Todas as lojas" opcoes={lojas.map((l) => ({ v: l.id, rotulo: l.nome }))} valor={loja} aoMudar={setLoja} />}
          </Filtros>
          {linhas.length === 0 ? (
            <SemLinha
              titulo="Ninguém com esse filtro"
              aoLimpar={() => {
                setBusca('');
                setLoja('');
                setSit(-1);
              }}
            />
          ) : (
            <ListaDados
              legenda="O curso anual de cada pessoa da equipe"
              linhas={linhas}
              chave={chaveDe}
              nome={(p) => `${p.nome}, ${p.loja}`}
              colunas={[
                { titulo: 'Pessoa', classe: 'min-w-44', celula: (p) => <NomeComApoio nome={p.nome} apoio={p.funcao} /> },
                { titulo: 'Loja', classe: 'min-w-32', celula: (p) => p.loja },
                { titulo: 'Fez em', classe: 'min-w-44', celula: (p) => (p.curso ? diaBr(p.curso.dia, hoje(p)) : <ComApoio valor="Ainda não fez" apoio={desdeQuando(p.desde, hoje(p))} />) },
                { titulo: 'Vale até', classe: 'min-w-40', celula: (p) => (p.curso ? <ComApoio valor={diaBr(p.curso.vence, hoje(p))} apoio={quantoFaltaParaVencer(p.curso.vence, hoje(p))} /> : 'Sem certificado') },
                {
                  titulo: 'Situação', classe: 'min-w-44', inteira: true,
                  celula: (p) => (
                    <span className="block space-y-1">
                      <Selo tom={DO_CURSO_NA_LISTA[p.situacao].tom} quebrar={p.situacao === 'conferindo'}>
                        {DO_CURSO_NA_LISTA[p.situacao].rotulo}
                      </Selo>
                      {p.avisada && <span className="block break-words text-xs">{fraseDoMandado(p.avisada, hoje(p), 'Avisada')}</span>}
                    </span>
                  ),
                },
              ]}
              acoes={(p) => [
                ...(d.podeGravar && (semOCurso(p) || p.situacao === 'perto') ? [{ rotulo: 'Avisar', icone: BellRing, aoClicar: (x: PessoaNoCurso) => setAberto({ o: 'avisar', p: x }) }] : []),
                { rotulo: 'Ver', icone: Eye, aoClicar: (x: PessoaNoCurso) => setAberto({ o: 'curso', p: x }) },
              ]}
            />
          )}
        </>
      )}
      {regras.map((r) => (
        <ALei key={r.norma} regra={r} />
      ))}
      <Dica>A aula de 2 minutos não vale como curso, e o de boas práticas da cozinha é outro.</Dica>
      <OsDialogos d={d} aberto={aberto} aoAbrir={setAberto} aoReler={aoReler} />
    </section>
  );
}

function OsDialogos({ d, aberto, aoAbrir, aoReler }: { d: CursoNaTela; aberto: Aberto; aoAbrir: (a: Aberto) => void; aoReler: () => void }) {
  const fechar = () => aoAbrir(null);
  if (!aberto) return null;
  if (aberto.o === 'troca') return <TrocarTurnos troca={aberto.h.troca!} quando={quandoDescoberta(aberto.h, aberto.h.hoje)} voltarPara={ID_DO_CURSO} aoFechar={fechar} />;
  if (aberto.o === 'guardar') return <DeQuemEOCertificado d={d} aoFechar={fechar} aoEscolher={(p) => aoAbrir({ o: 'curso', p, titulo: 'Guardar um certificado' })} />;
  const { p } = aberto;
  const daLoja = d.lojas.find((l) => l.id === p.lojaId)!;
  if (aberto.o === 'curso')
    return <CursoDaPessoa key={chaveDe(p)} pessoa={{ id: p.id, nome: p.nome }} lojaId={p.lojaId} hoje={daLoja.hoje} titulo={aberto.titulo} voltarPara={ID_DO_CURSO} aoFechar={fechar} aoMudar={aoReler} />;
  return (
    <EscreverRecado
      titulo={`Avisar ${p.nome}`}
      equipe={null}
      textoPronto={p.aviso}
      dica="Chega em Tarefas, no começo do turno. O curso conta como trabalho: combine dentro do horário."
      feito={(nome) => `Mandada. ${nome} lê no começo do turno.`}
      mandar={({ id, texto }) => apiSalao.avisarDoCurso(p.id, { lojaId: p.lojaId, id, cursoId: p.curso?.id ?? null, texto })}
      voltarPara={ID_DO_CURSO}
      aoFechar={fechar}
      aoErro={(e) => mudouNoMeio(e, { aoFechar: fechar, reler: aoReler })}
      aoMandar={() => {
        fechar();
        aoReler();
      }}
    />
  );
}

function DeQuemEOCertificado({ d, aoFechar, aoEscolher }: { d: CursoNaTela; aoFechar: () => void; aoEscolher: (p: PessoaNoCurso) => void }) {
  const id = useId();
  const [quem, setQuem] = useState('');
  const p = d.pessoas.find((x) => chaveDe(x) === quem);
  const variasLojas = lojasDoCurso(d).length > 1;
  return (
    <Dialogo
      titulo="Guardar um certificado"
      aoFechar={aoFechar}
      voltarPara={ID_DO_CURSO}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="button" className={BOTAO_DO_PE} disabled={!p} onClick={() => p && aoEscolher(p)}>
            Continuar
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <div className="space-y-1">
          <Label htmlFor={`${id}-quem`}>De quem</Label>
          <Select id={`${id}-quem`} value={quem} onChange={(e) => setQuem(e.target.value)} data-foco-inicial>
            <option value="">Escolha a pessoa</option>
            {d.pessoas.map((x) => (
              <option key={chaveDe(x)} value={chaveDe(x)}>
                {[x.nome, x.funcao, variasLojas && x.loja].filter(Boolean).join(', ')}
              </option>
            ))}
          </Select>
        </div>
        <Dica>O certificado vale por um ano. Eu aviso antes de vencer.</Dica>
      </div>
    </Dialogo>
  );
}
