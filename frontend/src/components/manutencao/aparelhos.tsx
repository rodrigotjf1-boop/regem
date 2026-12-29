'use client';

import { useState } from 'react';
import { FolderOpen, Wrench } from 'lucide-react';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { FiltroBusca, Filtros, FiltroSelect, ListaDados, NomeComApoio, Selo, semAcento, SituacoesContadas, texto2, TituloLista, type Coluna } from '@/components/ui/lista';
import { ContaNaLista, FaltaOsConsertos, temConta, useConsertos } from '@/components/manutencao-nuvem/conta-na-lista';
import { apiManutencao } from '@/lib/api-manutencao';
import { TOM_NA_TELA, type TelaDosAparelhos } from '@/lib/manutencao';
import { juntarOsAparelhos, type LinhaDoAparelho, type SituacaoNaNuvem, type TelaDosConsertos } from '@/lib/manutencao-nuvem';
import { NadaComEsteFiltro, type OQueAbre } from './agenda';
import { Carregando, Cartao, DE_NOVO_MS, nomeDaLinha, useEnvio, useTela } from './pecas';

// TAREFAS › MANUTENÇÃO › APARELHOS (protótipo `mockups/regem-manutencao-preventiva.html`, a aba "Aparelhos"): a lista com a garantia e a
// situação de cada um, a soma do ar-condicionado e os que saíram de uso. Os que a cozinha mede são os mesmos daqui: um cadastro só. Quanto cada
// um já custou, "Repete defeito" e a conta vêm da nuvem, e a lista não espera por eles.

interface Acoes {
  aoAbrir: (o: OQueAbre) => void;
  aoFotografar: () => void;
  aoMudar: () => void;
}

export function Aparelhos({ vez, ...acoes }: { vez: number } & Acoes) {
  const { l, carregar } = useTela(apiManutencao.aparelhos, vez, 'Não consegui carregar os aparelhos agora.', DE_NOVO_MS);
  const nuvem = useConsertos(vez);
  if (l.tipo === 'lendo') return <Carregando texto="Carregando os aparelhos…" />;
  if (l.tipo === 'erro')
    return (
      <Card className="p-4">
        <Falhou msg={l.msg} tentar={carregar} />
      </Card>
    );
  const d = l.v;
  return (
    <div className="space-y-5">
      {l.velha && (
        <Card className="p-4">
          <Falhou msg={`${l.velha} A lista é a da leitura de antes.`} tentar={carregar} />
        </Card>
      )}
      {d.primeiraVez ? (
        <EmptyState
          icon={<Wrench className="h-6 w-6" aria-hidden="true" />}
          title="Nenhum aparelho cadastrado ainda"
          description="Comece pelas geladeiras: uma foto da etiqueta de cada uma basta. Eu leio, e você confere."
          action={
            d.podeMudar ? (
              <Button type="button" className="h-auto min-h-11 whitespace-normal" onClick={acoes.aoFotografar}>
                Fotografar a primeira
              </Button>
            ) : (
              <p className="text-sm">Quem cadastra é o gerente da loja ou o presidente.</p>
            )
          }
        />
      ) : (
        <>
          {d.parados.map((x) => (
            <Faixa key={x.id} tom="critico" titulo={x.titulo}>
              {x.texto}
            </Faixa>
          ))}
          <FaltaOsConsertos c={nuvem} />
          <Lista d={d} nuvem={nuvem.d} aoAbrir={acoes.aoAbrir} aoFotografar={acoes.aoFotografar} />
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {temConta(nuvem.d) && <ContaNaLista d={nuvem.d} aoAbrir={acoes.aoAbrir} />}
            {d.soma.length > 0 && <SomaDoAr d={d} />}
            {d.foraDeUso.length > 0 && <ForaDeUso d={d} aoMudar={acoes.aoMudar} />}
          </div>
        </>
      )}
    </div>
  );
}

const quantoCustou: Coluna<LinhaDoAparelho> = { titulo: 'Consertos em 2 anos', classe: 'min-w-40', celula: (a) => a.consertos ?? 'Ainda não sei' };
const colunas = (comConsertos: boolean): Coluna<LinhaDoAparelho>[] => [
  { titulo: 'Aparelho', classe: 'min-w-56', celula: (a) => <NomeComApoio nome={a.nome} apoio={[a.marca, a.loja].filter(Boolean).join(' · ')} /> },
  { titulo: 'Garantia', classe: 'min-w-40', celula: (a) => a.garantia },
  ...(comConsertos ? [quantoCustou] : []),
  {
    titulo: 'Situação',
    classe: 'min-w-40',
    celula: (a) => (
      <>
        <Selo tom={TOM_NA_TELA[a.tom]}>{a.nomeDaSituacao}</Selo>
        {a.detalhe && <span className={`mt-0.5 block text-xs ${texto2}`}>{a.detalhe}</span>}
      </>
    ),
  },
];
const COR_DO_FILTRO: Partial<Record<SituacaoNaNuvem, 'aviso' | 'critico'>> = { parado: 'critico', defeito: 'aviso', garantia: 'aviso' };

function Lista({ d, nuvem, aoAbrir, aoFotografar }: { d: TelaDosAparelhos; nuvem: TelaDosConsertos | null } & Pick<Acoes, 'aoAbrir' | 'aoFotografar'>) {
  const [situacao, setSituacao] = useState<SituacaoNaNuvem | null>(null);
  const [busca, setBusca] = useState('');
  const [loja, setLoja] = useState('');
  const procura = semAcento(busca);
  const daLoja = d.lojas.some((x) => x.id === loja) ? loja : '';
  const base = juntarOsAparelhos(d.aparelhos, nuvem).filter((a) => (!daLoja || a.lojaId === daLoja) && (!procura || semAcento(nomeDaLinha(a.nome, a.marca, a.loja)).includes(procura)));
  const quantos = (id: SituacaoNaNuvem) => base.filter((a) => a.situacao === id).length;
  const opcoes = (nuvem?.filtros ?? d.filtros).filter((f) => quantos(f.id) > 0 || f.id === situacao);
  const linhas = situacao ? base.filter((a) => a.situacao === situacao) : base;
  return (
    <section aria-labelledby="aparelhos-titulo" className="space-y-3">
      <TituloLista id="aparelhos-titulo" titulo="Aparelhos" total={d.aparelhos.length} mostrando={linhas.length} um="aparelho" varios="aparelhos">
        {d.podeMudar && (
          <Button type="button" onClick={aoFotografar}>
            ＋ Aparelho pela foto
          </Button>
        )}
      </TituloLista>
      <SituacoesContadas
        todas={{ rotulo: 'Todos', n: base.length }}
        opcoes={opcoes.map((f) => ({ rotulo: f.nome, n: quantos(f.id), tom: COR_DO_FILTRO[f.id] }))}
        valor={opcoes.findIndex((f) => f.id === situacao)}
        aoMudar={(i) => setSituacao(i < 0 ? null : opcoes[i].id)}
      />
      <Filtros>
        <FiltroBusca id="aparelhos-busca" valor={busca} aoMudar={setBusca} placeholder="Buscar aparelho ou marca" />
        {d.lojas.length > 1 && <FiltroSelect id="aparelhos-loja" rotulo="Loja" todos="Todas as lojas" opcoes={d.lojas.map((x) => ({ v: x.id, rotulo: x.nome }))} valor={daLoja} aoMudar={setLoja} />}
      </Filtros>
      {linhas.length > 0 ? (
        <ListaDados
          legenda="Os aparelhos das lojas"
          linhas={linhas}
          chave={(a) => a.id}
          nome={(a) => nomeDaLinha(a.nome, a.loja)}
          colunas={colunas(!!nuvem)}
          acoes={() => [{ rotulo: 'Abrir a ficha', icone: FolderOpen, aoClicar: (a) => aoAbrir({ que: 'aparelho', id: a.id, nome: a.nome }) }]}
        />
      ) : (
        <NadaComEsteFiltro titulo="Nenhum aparelho com esse filtro" />
      )}
    </section>
  );
}

function SomaDoAr({ d }: { d: TelaDosAparelhos }) {
  return (
    <Cartao titulo="A soma do ar-condicionado">
      <ul className="divide-y divide-border">
        {d.soma.map((x) => (
          <li key={x.lojaId} className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2 text-sm">
            <span className="min-w-0 flex-1 basis-60">
              <b className="block break-words">{x.titulo}</b>
              {x.aparelhos.map((a) => (
                <span key={a.id} className={`block break-words ${texto2}`}>
                  {a.nome}, <span className="whitespace-nowrap">{a.potencia}</span>
                </span>
              ))}
            </span>
            <Selo tom={TOM_NA_TELA[x.tom]}>{x.texto}</Selo>
          </li>
        ))}
      </ul>
      <p className={`break-words text-sm ${texto2}`}>{d.regraDaSoma}</p>
    </Cartao>
  );
}

function ForaDeUso({ d, aoMudar }: { d: TelaDosAparelhos; aoMudar: () => void }) {
  return (
    <Cartao titulo="Fora de uso">
      <ul className="divide-y divide-border">
        {d.foraDeUso.map((a) => (
          <Fora key={a.id} a={a} podeMudar={d.podeMudar} aoMudar={aoMudar} />
        ))}
      </ul>
      <p className={`break-words text-sm ${texto2}`}>As manutenções deles estão fora da agenda. O que foi anotado continua guardado.</p>
    </Cartao>
  );
}

function Fora({ a, podeMudar, aoMudar }: { a: TelaDosAparelhos['foraDeUso'][number]; podeMudar: boolean; aoMudar: () => void }) {
  // O botão some quando o aparelho volta: o foco vai ao título da lista, onde ele aparece de novo.
  const { enviando, erro, mandar } = useEnvio({ aoMudar, aoFechar: () => document.getElementById('aparelhos-titulo')?.focus() });
  return (
    <li className="space-y-2 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="min-w-0 flex-1 basis-60">
          <b className="block break-words">{a.nome}</b>
          {a.loja && <span className={`block break-words ${texto2}`}>{a.loja}</span>}
        </span>
        {podeMudar && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={enviando}
            aria-label={`Voltar a usar: ${nomeDaLinha(a.nome, a.loja)}`}
            onClick={() => void mandar(() => apiManutencao.mudarAparelho(a.id, { versao: a.versao, emUso: true }))}
          >
            {enviando ? 'Um instante…' : 'Voltar a usar'}
          </Button>
        )}
      </div>
      {erro && (
        <Faixa tom="critico" aoVivo>
          {erro}
        </Faixa>
      )}
    </li>
  );
}
