'use client';

import { useId, useState } from 'react';
import Link from 'next/link';
import { FolderOpen } from 'lucide-react';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FiltroSelect, ListaDados, NomeComApoio, Selo, SituacoesContadas, TituloLista, texto2, type Coluna } from '@/components/ui/lista';
import { temPermissao } from '@/components/cozinha/pecas';
import { apiEquipe } from '@/lib/api-seguranca-alimentos';
import { AVISOS_AO_CLIENTE, NO_CARDAPIO, SITUACOES_DA_PESSOA, TOM_DA_PECA, type AbaDaEquipe, type LinhaDaPessoa, type LinhaDoProcedimento } from '@/lib/seguranca-alimentos';
import { cn } from '@/lib/utils';
import { EscolherFuncoes } from './escolher-funcoes';
import { GavetaDaPessoa } from './gaveta-da-pessoa';
import { GavetaDasPias } from './gaveta-das-pias';
import { GavetaDoProcedimento } from './gaveta-do-procedimento';
import { AFaixa, AvisoDaLeitura, BOTAO_DA_LINHA, BotaoDaLinha, Dica, Linha, LINHAS, useBaixarPdf, usePorLoja } from './pecas';

// CHECKLIST & REGISTROS › EQUIPE E PROCEDIMENTOS (protótipo `mockups/regem-seguranca-dos-alimentos.html`, aba "Equipe e papéis"; SA-11 a
// SA-14): quem tem o curso, quem está com a data do exame em dia, os procedimentos para assinar, o cartaz das mãos e a pasta do fiscal. Uma
// loja por vez. O que falta e quem pode o quê vêm prontos do servidor; a pasta abre sempre, com o que falta escrito na primeira página.

const NAO_CARREGOU = 'Não consegui carregar a equipe agora.';
const TITULO = 'equipe-pessoas';
const PROCEDIMENTOS = 'equipe-procedimentos';
const PASTA = 'equipe-pasta';

type Aberto = { o: 'pessoa' | 'procedimento'; id: string; nome: string } | { o: 'pias' | 'funcoes' } | null;

export function SecaoDaEquipe({ lojaInicial = '' }: { lojaInicial?: string }) {
  const campoDaLoja = useId();
  const { estado, d, lojas, lojaId, carregar, trocar, trocarDeLoja } = usePorLoja(apiEquipe.aba, NAO_CARREGOU, lojaInicial);
  const [situacao, setSituacao] = useState('todos');
  const [aberto, setAberto] = useState<Aberto>(null);

  return (
    <section className="space-y-4" aria-label="Equipe e procedimentos">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 max-w-full">
          {lojas.length > 1 ? (
            <FiltroSelect
              id={campoDaLoja}
              rotulo="Loja"
              opcoes={lojas.map((l) => ({ v: l.id, rotulo: l.nome }))}
              valor={lojaId || (d?.loja.id ?? '')}
              aoMudar={(id) => {
                setSituacao('todos');
                setAberto(null);
                trocarDeLoja(id);
              }}
            />
          ) : (
            d && <p className={`break-words text-sm ${texto2}`}>{d.loja.nome}</p>
          )}
        </div>
        {d?.podeEscolher && (
          <Link href={`/config/cozinha?loja=${encodeURIComponent(d.loja.id)}`} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
            Ajustes
          </Link>
        )}
      </div>
      <p className={`max-w-[75ch] break-words text-sm ${texto2}`}>
        Quem tem curso, quem está com o exame em dia e quais procedimentos falta assinar. A licença, a dedetização e a caixa-d&apos;água continuam em Vencimentos.
      </p>
      <AvisoDaLeitura estado={estado} lendo="Carregando a equipe" tentar={carregar} />
      {d && (
        <>
          {d.faixa && <AFaixa faixa={d.faixa} />}
          {(!d.jaDisse || d.semResposta.length > 0) && <FaltaDizer d={d} aoEscolher={() => setAberto({ o: 'funcoes' })} />}
          {d.falta && <OQueFalta falta={d.falta} />}
          <Pessoas d={d} situacao={situacao} aoFiltrar={setSituacao} aoAbrir={(p) => setAberto({ o: 'pessoa', id: p.id, nome: p.nome })} />
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
            <Procedimentos d={d} aoAbrir={(p) => setAberto({ o: 'procedimento', id: p.peca, nome: p.nome })} aoVerAsPias={() => setAberto({ o: 'pias' })} />
            <APasta d={d} />
          </div>
          {aberto?.o === 'pessoa' && (
            <GavetaDaPessoa key={aberto.id} id={aberto.id} lojaId={d.loja.id} leCertificado={d.leCertificado} voltarPara={TITULO} aoFechar={() => setAberto(null)} aoMudar={carregar} />
          )}
          {aberto?.o === 'procedimento' && (
            <GavetaDoProcedimento
              key={aberto.id}
              peca={aberto.id as LinhaDoProcedimento['peca']}
              nome={aberto.nome}
              lojaId={d.loja.id}
              voltarPara={PROCEDIMENTOS}
              aoFechar={() => setAberto(null)}
              aoMudar={carregar}
            />
          )}
          {aberto?.o === 'pias' && (
            <GavetaDasPias
              loja={d.loja}
              pias={d.pias}
              podeGravar={d.podeGravar}
              voltarPara={PROCEDIMENTOS}
              aoFechar={() => setAberto(null)}
              aoTrocar={(pias) => {
                trocar({ ...d, pias });
                carregar();
              }}
            />
          )}
          {aberto?.o === 'funcoes' && <EscolherFuncoes voltarPara={TITULO} aoFechar={() => setAberto(null)} aoMudar={carregar} />}
        </>
      )}
    </section>
  );
}

/** Quem mexe com a comida é o presidente quem diz. Até ele dizer, as pessoas dessas funções não entram na conta. */
function FaltaDizer({ d, aoEscolher }: { d: AbaDaEquipe; aoEscolher: () => void }) {
  return (
    <Faixa tom="aviso" titulo={d.jaDisse ? 'Falta dizer se estas funções mexem com a comida' : 'Primeiro, diga que funções mexem com a comida'}>
      {d.semResposta.length > 0 && (
        <ul className="mt-1 list-disc space-y-0.5 pl-5">
          {d.semResposta.map((f) => (
            <li key={f.id ?? 'sem-funcao'} className="break-words">
              <b>{f.nome}</b>
              {f.pessoas.length > 0 && `: ${f.pessoas.join(', ')}`}
            </li>
          ))}
        </ul>
      )}
      {d.podeEscolher ? (
        <Button type="button" size="sm" className={cn('mt-2', BOTAO_DA_LINHA)} onClick={aoEscolher}>
          Escolher as funções
        </Button>
      ) : (
        <span className="mt-1 block">Quem diz é o presidente.</span>
      )}
    </Faixa>
  );
}

function OQueFalta({ falta }: { falta: NonNullable<AbaDaEquipe['falta']> }) {
  const doCardapio = temPermissao('cadastros');
  return (
    <Card className="min-w-0 space-y-3 p-4">
      <h2 className="break-words font-display text-base font-bold">{falta.titulo}</h2>
      {falta.linhas.length === 0 ? (
        <p className="text-sm">Nada. Está tudo pronto.</p>
      ) : (
        <ul className={LINHAS}>
          {falta.linhas.map((l) => (
            <Linha key={l.chave} titulo={l.titulo} detalhe={l.detalhe}>
              {doCardapio && NO_CARDAPIO.includes(l.chave) && (
                <Link href={AVISOS_AO_CLIENTE} aria-label={`Ver: ${l.titulo}`} className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), BOTAO_DA_LINHA)}>
                  Ver
                </Link>
              )}
            </Linha>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Pessoas({ d, situacao, aoFiltrar, aoAbrir }: { d: AbaDaEquipe; situacao: string; aoFiltrar: (s: string) => void; aoAbrir: (p: LinhaDaPessoa) => void }) {
  const opcoes = SITUACOES_DA_PESSOA.map((s) => ({ ...s, quantos: d.pessoas.filter((p) => p.situacao === s.id).length })).filter((s) => s.quantos > 0);
  // A situação escolhida pode ter ficado sem ninguém depois de uma anotação: a lista volta a mostrar todos.
  const qual = opcoes.findIndex((s) => s.id === situacao);
  const linhas = qual < 0 ? d.pessoas : d.pessoas.filter((p) => p.situacao === situacao);
  const colunas: Coluna<LinhaDaPessoa>[] = [
    { titulo: 'Pessoa', celula: (p) => <NomeComApoio nome={p.nome} apoio={p.funcao} /> },
    { titulo: 'Curso', celula: (p) => p.curso, classe: 'min-w-40' },
    { titulo: 'Exame', celula: (p) => p.exame, classe: 'min-w-32' },
    {
      titulo: 'Situação',
      celula: (p) => {
        const s = SITUACOES_DA_PESSOA.find((x) => x.id === p.situacao)!;
        return (
          <span className="flex flex-wrap gap-1.5">
            <Selo tom={s.tom}>{s.nome}</Selo>
            {p.fora && <Selo tom="info">Hoje, longe da comida</Selo>}
          </span>
        );
      },
    },
  ];
  return (
    <div className="space-y-3">
      <TituloLista id={TITULO} titulo="Pessoas" total={d.pessoas.length} mostrando={linhas.length} um="pessoa" varios="pessoas" />
      <Dica>
        {d.responde ? `Quem responde pela cozinha: ${d.responde}.` : `Falta dizer quem responde pela cozinha. ${d.podeEscolher ? 'É nos Ajustes.' : 'Quem escolhe é o presidente.'}`}
      </Dica>
      {d.pessoas.length === 0 ? (
        <Card className="p-4">
          <p className="break-words text-sm">{d.jaDisse ? 'Ninguém desta loja está numa função que mexe com a comida.' : 'As pessoas aparecem aqui depois que o presidente disser que funções mexem com a comida.'}</p>
        </Card>
      ) : (
        <>
          <SituacoesContadas
            todas={{ rotulo: 'Todos', n: d.pessoas.length }}
            opcoes={opcoes.map((s) => ({ rotulo: s.nome, n: s.quantos, ...(s.tom === 'ok' ? {} : { tom: s.tom }) }))}
            valor={qual}
            aoMudar={(i) => aoFiltrar(i < 0 ? 'todos' : opcoes[i].id)}
          />
          <ListaDados
            legenda="O curso e o exame de cada pessoa"
            linhas={linhas}
            chave={(p) => p.id}
            nome={(p) => p.nome}
            colunas={colunas}
            acoes={() => [{ rotulo: 'Abrir', icone: FolderOpen, aoClicar: aoAbrir }]}
          />
        </>
      )}
    </div>
  );
}

function Procedimentos({ d, aoAbrir, aoVerAsPias }: { d: AbaDaEquipe; aoAbrir: (p: LinhaDoProcedimento) => void; aoVerAsPias: () => void }) {
  const pdf = useBaixarPdf('Não consegui montar o cartaz agora.');
  const { manual, lista } = d.procedimentos;
  return (
    <Card className="min-w-0 space-y-3 p-4">
      <h2 id={PROCEDIMENTOS} tabIndex={-1} className="break-words font-display text-base font-bold focus:outline-none">
        Manual e procedimentos
      </h2>
      <ul className={LINHAS}>
        {[manual, ...lista].map((p) => (
          <Linha key={p.peca} titulo={p.nome} detalhe={p.texto}>
            <Selo tom={TOM_DA_PECA[p.situacao]}>{p.chip}</Selo>
            <BotaoDaLinha rotulo="Abrir" de={p.nome} aoClicar={() => aoAbrir(p)} />
          </Linha>
        ))}
        <Linha titulo="Cartaz de lavar as mãos" detalhe={d.pias.texto}>
          <Selo tom={d.pias.situacao === 'ok' ? 'ok' : 'aviso'}>{d.pias.chip}</Selo>
          <BotaoDaLinha rotulo="Abrir" de="o cartaz e as pias" aoClicar={aoVerAsPias} />
          <BotaoDaLinha rotulo={pdf.baixando ? 'Montando…' : 'Imprimir'} de="cartaz de lavar as mãos" ocupado={pdf.baixando} aoClicar={() => void pdf.baixar(() => apiEquipe.cartaz(d.loja.id))} />
        </Linha>
      </ul>
    </Card>
  );
}

function APasta({ d }: { d: AbaDaEquipe }) {
  const pdf = useBaixarPdf('Não consegui montar a pasta agora. Tente de novo.');
  return (
    <Card className="min-w-0 space-y-3 p-4">
      <h2 id={PASTA} tabIndex={-1} className="break-words font-display text-base font-bold focus:outline-none">
        A pasta do fiscal
      </h2>
      <p className="break-words text-sm">Junta num arquivo só o que o fiscal costuma pedir. O que falta sai escrito na primeira página.</p>
      <ul className={LINHAS}>
        {d.pasta.map((p) => (
          <Linha key={p.parte} titulo={p.nome} detalhe={p.texto}>
            <Selo tom={p.ok ? 'ok' : 'aviso'}>{p.ok ? 'Completo' : 'Incompleto'}</Selo>
          </Linha>
        ))}
      </ul>
      <Button type="button" className="h-auto min-h-11 whitespace-normal" disabled={pdf.baixando} onClick={() => void pdf.baixar(() => apiEquipe.pasta(d.loja.id))}>
        {pdf.baixando ? 'Montando a pasta…' : 'Abrir a pasta'}
      </Button>
    </Card>
  );
}
