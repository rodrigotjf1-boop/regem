'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { FileText, MessageCircle } from 'lucide-react';
import { api } from '@/lib/api';
import { apiCandidatos, type CandidatoNaLista, type PendenciaDaFicha } from '@/lib/api-candidatos';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { FiltroBusca, FiltroSelect, Filtros, ListaDados, NomeComApoio, Selo, Situacoes, TituloLista, Vazio, semAcento, type Situacao } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import {
  brl, DIA_ROTULO, MEIO_ROTULO, nomeDaFuncao, nomeDaOrigem, ORDEM_DAS_SITUACOES, parouNaTexto, QUER_NA_LINHA, quandoNaFicha, SITUACAO_ROTULO, TURNO_NA_LINHA,
} from '@/lib/vagas-ficha';
import { FichaCandidato } from './ficha-candidato';
import { GavetaDaConducao } from './gaveta-da-conducao';
import { IndicadoresDosCandidatos, type LeituraDaConducao } from './indicadores-dos-candidatos';
import { FaixaVagaAberta } from './faixa-vaga-aberta';
import { FaixaVagaClt } from './faixa-vaga-clt';
import { GavetaAvisarBanco } from './gaveta-avisar-banco';

// Pessoas › Candidatos › aba Candidatos (protótipo `mockups/regem-contratacao-intermitente.html`, aba "Pré-entrevista"): as
// fichas da loja em uso (presidente na rede: todas), com a situação "Em pré-entrevista" e as pendências de cada ficha — os
// chips saem prontos do SERVIDOR (`pendencias.ts`, a mesma regra da gaveta e do Mister — V74). CI-14: antes da decisão, nada
// de idade, nascimento, sexo, endereço nem distância; o transporte não é filtro (só informação, na ficha).
export type Candidato = CandidatoNaLista;

const TOM_DA_SITUACAO: Record<string, 'ok' | 'aviso' | 'critico' | 'info' | 'neutro'> = {
  pre_entrevista: 'neutro', novo: 'info', analise: 'neutro', entrevista: 'aviso', aprovado: 'ok', contratado: 'ok', banco: 'neutro', reprovado: 'critico',
};
/** O tom de cada pendência: a que trava (CI-17), as que pedem ação antes de convocar e as que são só para saber. */
export const TOM_DA_PENDENCIA: Record<PendenciaDaFicha['codigo'], 'critico' | 'aviso' | 'info'> = {
  menor_noite: 'critico', sem_volta_noite: 'aviso', sem_ctps: 'aviso', sem_conta: 'aviso', so_fixa: 'info', adaptacao: 'info',
};
const SITUACOES: Situacao<Candidato>[] = ORDEM_DAS_SITUACOES.map((s) => ({ rotulo: SITUACAO_ROTULO[s], filtro: (c: Candidato) => c.situacao === s }));

/** O dia (YYYY-MM-DD) de um instante no fuso da operação — nunca o dia em UTC (a ficha das 22h é do mesmo dia). */
export const diaNoFuso = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });

/** A vaga numa linha, na ficha do formulário (QR e link): tipo, escala e dias do horista. */
export function vagaDoCandidato(c: { tipoVaga: string | null; escala: string | null; dias: string[] | null }): string {
  const dias = c.dias ?? [];
  const esc = c.escala === 'tanto' ? '12x36 ou 5x2' : c.escala;
  if (c.tipoVaga === 'horista') return `Intermitente${dias.length ? ` · ${dias.map((d) => DIA_ROTULO[d]).join(', ')}` : ''}`;
  if (!c.tipoVaga) return '';
  return [c.tipoVaga === 'tanto' ? 'Fixa ou intermitente' : 'Fixa', esc, c.tipoVaga === 'tanto' && dias.length ? dias.map((d) => DIA_ROTULO[d]).join(', ') : '']
    .filter(Boolean)
    .join(' · ');
}
/** "1 condução + Uber · R$ 22,70/dia" — o que a pessoa informou (a condução dos aprovados, F5b). */
export function comoChega(c: { meios: string[] | null; conducoes: number | null; valorIda: number | null; valorVolta: number | null }): string {
  const meios = c.meios ?? [];
  const outros = meios.filter((m) => m !== 'publico').map((m) => (m === 'uber' ? 'Uber' : MEIO_ROTULO[m]));
  const cond = meios.includes('publico') && c.conducoes ? `${c.conducoes}${c.conducoes >= 4 ? '+' : ''} ${c.conducoes === 1 ? 'condução' : 'conduções'}` : '';
  const valor = c.valorIda !== null && c.valorVolta !== null ? `${brl(c.valorIda + c.valorVolta)}/dia` : '';
  return [[cond, ...outros].filter(Boolean).join(' + '), valor].filter(Boolean).join(' · ');
}

/** A vaga da linha: "Atendimento (salão) · noite · quer o intermitente" ou "Auxiliar de cozinha · vaga CLT 5x2". */
export function vagaNaLinha(c: Candidato, nomes: Record<string, string>): string {
  const funcao = c.vagaClt?.funcao ?? c.funcaoNome ?? (c.funcoes?.[0] ? nomeDaFuncao(c.funcoes[0], nomes) : '');
  if (c.vagaClt) return [funcao, `vaga CLT ${c.vagaClt.escala}`].filter(Boolean).join(' · ');
  // A ficha da pré-entrevista tem o turno; a do formulário, o tipo e os dias.
  if (c.turno) return [funcao, TURNO_NA_LINHA[c.turno], c.tipoVaga ? QUER_NA_LINHA[c.tipoVaga] : ''].filter(Boolean).join(' · ');
  return [funcao, vagaDoCandidato(c)].filter(Boolean).join(' · ');
}
/** A chave do filtro "Vaga": a vaga CLT pelo id; as outras, pela função e pelo turno. */
const chaveDaVaga = (c: Candidato, nomes: Record<string, string>) => (c.vagaClt ? `clt:${c.vagaClt.id}` : `f:${vagaDoFiltro(c, nomes)}`);
function vagaDoFiltro(c: Candidato, nomes: Record<string, string>): string {
  const funcao = c.vagaClt?.funcao ?? c.funcaoNome ?? (c.funcoes?.[0] ? nomeDaFuncao(c.funcoes[0], nomes) : 'Sem função');
  if (c.vagaClt) return `${funcao} · CLT ${c.vagaClt.escala}`;
  return c.turno ? `${funcao} · ${TURNO_NA_LINHA[c.turno]}` : funcao;
}
/** "Pré-entrevista no WhatsApp · hoje, 10:42" (· a entrevista marcada). */
function deOndeVeio(c: Candidato, hoje: string): string {
  const veio = c.origem === 'pre_entrevista' ? 'Pré-entrevista no WhatsApp' : `Ficha da página de vagas${c.origem ? ` · ${nomeDaOrigem(c.origem, c.origemNome)}` : ''}`;
  const entrevista = c.entrevistaEm ? ` · entrevista na loja ${quandoNaFicha(c.entrevistaEm, hoje).replace(', ', ', às ')}` : '';
  return `${veio} · ${quandoNaFicha(c.preConcluidaEm ?? c.recebidoEm, hoje)}${entrevista}`;
}
/** A pré-entrevista em andamento: "Começou hoje, às 11:05 · parou na 1ª pergunta. O nome chega na resposta." */
export function andamentoDaPre(c: Pick<Candidato, 'nome' | 'preIniciadaEm' | 'recebidoEm' | 'parouNa'>, hoje: string): string {
  const quando = quandoNaFicha(c.preIniciadaEm ?? c.recebidoEm, hoje).replace(', ', ', às ');
  return `Começou ${quando} · ${parouNaTexto(c.parouNa)}.${c.nome ? '' : ' O nome chega na resposta.'}`;
}

export function ListaCandidatos({ nomesDasFuncoes, aoVerAsVagas }: {
  nomesDasFuncoes: Record<string, string>;
  /** Com as vagas em ordem (mig 664), avisar o banco de talentos é na parte "Vagas abertas": aqui fica só o caminho. */
  aoVerAsVagas?: () => void;
}) {
  const [lista, setLista] = useState<Candidato[] | null>(null);
  const [erro, setErro] = useState(false);
  const [busca, setBusca] = useState('');
  const [sit, setSit] = useState(-1);
  const [vaga, setVaga] = useState('');
  const [aberta, setAberta] = useState<string | null>(null);
  const [conducao, setConducao] = useState<LeituraDaConducao>({ dados: null, erro: '' });
  const [vendoConducao, setVendoConducao] = useState(false);
  // F4b, parte 1: a gaveta de avisar o banco de talentos (a função escolhida na faixa) e a versão que relê a faixa.
  const [avisando, setAvisando] = useState<string | null | undefined>(undefined);
  const [versaoDoAviso, setVersaoDoAviso] = useState(0);
  // O "hoje" da loja sai depois de montar (V35: nada de relógio no primeiro desenho).
  const [hoje, setHoje] = useState('');
  // V64: a lista e a condução se leem de novo a cada mudança na ficha — só a resposta da leitura mais nova vale
  const lerLista = useRef(soAMaisNova()).current;
  const lerConducao = useRef(soAMaisNova()).current;

  const carregarConducao = useCallback(() => {
    setConducao((c) => ({ dados: c.dados, erro: '' }));
    void lerConducao(
      () => api.vagasConducao(),
      (dados) => setConducao({ dados, erro: '' }),
      (e) => setConducao({ dados: null, erro: e instanceof Error ? e.message : 'tente de novo.' }),
    );
  }, [lerConducao]);
  const carregar = useCallback(() => {
    setHoje(hojeNaLoja());
    carregarConducao();
    void lerLista(
      () => apiCandidatos.lista(),
      (l) => {
        setLista(l);
        setErro(false);
      },
      // a lista que já estava na tela fica, só para consulta, com o aviso (V37)
      () => setErro(true),
    );
  }, [carregarConducao, lerLista]);
  useEffect(() => {
    carregar();
  }, [carregar]);

  const b = semAcento(busca);
  const base = (lista ?? []).filter((c) => {
    if (b && !semAcento(`${c.nome ?? ''} ${c.telefone ?? ''} ${c.protocolo}`).includes(b)) return false;
    if (vaga && chaveDaVaga(c, nomesDasFuncoes) !== vaga) return false;
    return true;
  });
  const linhas = sit < 0 ? base : base.filter(SITUACOES[sit].filtro);
  const limpar = () => {
    setBusca('');
    setSit(-1);
    setVaga('');
  };
  const vagasDaLista = [...new Map((lista ?? []).map((c) => [chaveDaVaga(c, nomesDasFuncoes), vagaDoFiltro(c, nomesDasFuncoes)])).entries()]
    .map(([v, rotulo]) => ({ v, rotulo }))
    .sort((x, y) => x.rotulo.localeCompare(y.rotulo, 'pt-BR'));
  const variasLojas = (lista ?? []).some((x) => x.loja !== lista?.[0]?.loja);

  if (erro && !lista)
    return (
      <Vazio>
        <span>Não deu para ler as fichas agora. Nada se perdeu.</span>
        <Button type="button" variant="outline" size="sm" onClick={carregar}>
          Tentar de novo
        </Button>
      </Vazio>
    );
  if (!lista) return <SkeletonList />;

  return (
    <section className="space-y-3" aria-labelledby="candidatos-titulo">
      {erro && (
        <p role="status" className="flex flex-wrap items-center gap-2 rounded-md border-l-4 border-warn bg-warn/10 px-3 py-2 text-sm">
          Não deu para ler as fichas agora. Nada se perdeu: a lista abaixo é a da última leitura.
          <Button type="button" variant="outline" size="sm" onClick={carregar}>
            Tentar de novo
          </Button>
        </p>
      )}
      {lista.length > 0 && (
        <IndicadoresDosCandidatos lista={lista} conducao={conducao} aoVerConducao={() => setVendoConducao(true)} aoTentarConducao={carregarConducao} />
      )}
      {!aoVerAsVagas && <FaixaVagaAberta versao={versaoDoAviso} aoAvisar={(f) => setAvisando(f)} />}
      <FaixaVagaClt versao={versaoDoAviso} aoAvisar={aoVerAsVagas ?? ((f) => setAvisando(f))} />
      <TituloLista id="candidatos-titulo" titulo="Fichas recebidas" total={lista.length} mostrando={linhas.length} um="ficha" varios="fichas" />
      {lista.length === 0 ? (
        <Vazio>
          <span className="block">
            <b className="block text-foreground">Nenhuma ficha ainda</b>
            As fichas chegam pela pré-entrevista no WhatsApp, pelo QR Code e pelo link da página de vagas.
          </span>
        </Vazio>
      ) : (
        <>
          <Situacoes base={base} opcoes={SITUACOES} valor={sit} aoMudar={setSit} />
          <Filtros>
            <FiltroBusca id="candidatos-busca" valor={busca} aoMudar={setBusca} placeholder="Buscar por nome" />
            <FiltroSelect id="candidatos-vaga" rotulo="Vaga" todos="Todas as vagas" opcoes={vagasDaLista} valor={vaga} aoMudar={setVaga} />
          </Filtros>
          {base.length === 0 ? (
            <Vazio aoLimpar={limpar} />
          ) : linhas.length === 0 ? (
            <Vazio>
              <span className="block">
                <b className="block text-foreground">Nenhuma ficha nesta situação</b>
                Escolha outra situação ou &quot;Todas&quot;.
              </span>
            </Vazio>
          ) : (
            <ListaDados
              legenda="Fichas de candidatos"
              linhas={linhas}
              chave={(c) => c.id}
              nome={(c) => c.nome ?? `Contato ${c.contato ?? ''}`}
              colunas={[
                {
                  titulo: 'Candidato',
                  celula: (c) => (
                    <NomeComApoio
                      nome={c.nome ?? `Contato ${c.contato ?? ''}`}
                      apoio={
                        c.situacao === 'pre_entrevista' ? (
                          andamentoDaPre(c, hoje)
                        ) : (
                          <>
                            <span className="block text-sm text-foreground">
                              {vagaNaLinha(c, nomesDasFuncoes)}
                              {variasLojas && c.loja ? ` · ${c.loja}` : ''}
                            </span>
                            <span className="block">{deOndeVeio(c, hoje)}</span>
                          </>
                        )
                      }
                    />
                  ),
                },
                {
                  titulo: 'Situação',
                  celula: (c) => (
                    <div className="flex min-w-0 flex-wrap gap-1">
                      <Selo tom={TOM_DA_SITUACAO[c.situacao] ?? 'neutro'}>{SITUACAO_ROTULO[c.situacao] ?? c.situacao}</Selo>
                      {c.situacao === 'novo' && c.preCompleta && !c.pendencias.some((p) => p.codigo === 'menor_noite') && <Selo tom="ok">Pré-entrevista completa</Selo>}
                      {c.situacao !== 'pre_entrevista' &&
                        c.situacao !== 'contratado' &&
                        c.pendencias.map((p) => (
                          <Selo key={p.codigo} tom={TOM_DA_PENDENCIA[p.codigo]} quebrar>
                            {p.curto}
                          </Selo>
                        ))}
                      {c.pessoaPedida && <Selo tom="aviso">Pediu para falar com uma pessoa</Selo>}
                    </div>
                  ),
                },
              ]}
              acoes={(c) => [
                { rotulo: 'Abrir ficha', icone: FileText, aoClicar: (x: Candidato) => setAberta(x.id), tom: 'primaria' as const },
                // Sem o nome (a pré-entrevista no começo) o número não vem na lista: o WhatsApp fica na ficha.
                ...(c.telefone
                  ? [
                      {
                        rotulo: 'WhatsApp',
                        icone: MessageCircle,
                        aoClicar: (x: Candidato) => {
                          const janela = window.open(`https://wa.me/55${x.telefone}`, '_blank', 'noopener,noreferrer');
                          if (!janela) toast.error('Permita pop-ups para abrir o WhatsApp.');
                        },
                      },
                    ]
                  : []),
              ]}
            />
          )}
        </>
      )}
      {vendoConducao && conducao.dados && (
        <GavetaDaConducao dados={conducao.dados} nomesDasFuncoes={nomesDasFuncoes} aoFechar={() => setVendoConducao(false)} />
      )}
      {avisando !== undefined && (
        <GavetaAvisarBanco
          funcaoInicial={avisando}
          aoFechar={() => setAvisando(undefined)}
          aoMudar={() => {
            setVersaoDoAviso((v) => v + 1);
            carregar();
          }}
        />
      )}
      {aberta && (
        <FichaCandidato
          id={aberta}
          nomesDasFuncoes={nomesDasFuncoes}
          aoFechar={() => setAberta(null)}
          aoMudar={carregar}
          aoApagar={() => {
            setAberta(null);
            carregar();
          }}
        />
      )}
    </section>
  );
}
