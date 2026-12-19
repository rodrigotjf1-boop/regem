'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Eye } from 'lucide-react';
import { FiltroBusca, FiltroSelect, Filtros, ListaDados, NomeComApoio, Selo, Situacoes, TituloLista, Vazio, semAcento, texto2, type Coluna } from '@/components/ui/lista';
import { apiPontoOficial } from '@/lib/api-ponto-oficial';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { SELO_DA_PESSOA, SITUACOES_DAS_PESSOAS, quandoNaFrase, type FiltroDePessoa, type PessoasDoPonto, type SituacaoDoPonto } from '@/lib/ponto-oficial';
import { GavetaDaPessoa, type PessoaDaLista } from './gaveta-da-pessoa';
import { ErroDaLista, Esqueleto, Faixa, LinhaDaLeitura } from './ponto-do-dia';

// A PARTE "PESSOAS NA SECULLUM" (protótipo `mockups/regem-ponto-secullum.html`, aba "Pessoas"): cada colaborador do Regem
// casa com um funcionário da Secullum pelo CPF; o nome pode ser diferente nos dois. O CPF aparece sempre mascarado (PS-9) —
// o servidor já manda assim. Quem não casa não tem o ponto no Regem e continua batendo normalmente na Secullum. A lista no
// modelo do Estoque (tabela no largo, cartões no estreito, nunca barra para o lado — V45); só a leitura mais nova pinta (V64).

const filtrosDe = (x: PessoaDaLista): FiltroDePessoa[] => {
  if (x.tipo === 'secullum') return ['so_na_secullum'];
  return x.p.semPis ? [x.p.situacao, 'sem_pis'] : [x.p.situacao];
};

export function PessoasNaSecullum({ situacao, hoje, versao }: { situacao: SituacaoDoPonto; hoje: string; versao: number }) {
  const [dados, setDados] = useState<PessoasDoPonto | null>(null);
  const [erro, setErro] = useState('');
  const [sit, setSit] = useState<FiltroDePessoa | null>(null);
  const [busca, setBusca] = useState('');
  const [loja, setLoja] = useState('');
  const [aberta, setAberta] = useState<PessoaDaLista | null>(null);
  const ler = useRef(soAMaisNova()).current;

  const carregar = useCallback(() => {
    setErro('');
    ler(() => apiPontoOficial.pessoas(), setDados, (e) => setErro(e instanceof Error ? e.message : 'Não consegui abrir a lista das pessoas agora.'));
  }, [ler]);
  useEffect(() => {
    carregar();
  }, [carregar, versao]);

  const nomeDaLoja = useMemo(() => new Map(situacao.lojas.map((l) => [l.unidadeId, l.nome])), [situacao.lojas]);
  const variasLojas = situacao.lojas.length > 1;
  const linhas: PessoaDaLista[] = dados
    ? [
        ...dados.noRegem.map((p) => ({ tipo: 'regem' as const, p, loja: nomeDaLoja.get(p.unidadeId) ?? null })),
        ...dados.soNaSecullum.map((p, i) => ({ tipo: 'secullum' as const, p, i })),
      ]
    : [];
  const daLoja = (x: PessoaDaLista) => (x.tipo === 'regem' ? x.p.unidadeId : null);
  const nomes = (x: PessoaDaLista) => semAcento(`${x.p.nome} ${x.tipo === 'regem' ? (x.p.naSecullum?.nome ?? '') : ''}`);
  const base = linhas.filter((x) => (!loja || daLoja(x) === loja) && (!busca.trim() || nomes(x).includes(semAcento(busca))));
  const comAlguem = SITUACOES_DAS_PESSOAS.filter((o) => o.chave === sit || base.some((x) => filtrosDe(x).includes(o.chave)));
  const indice = comAlguem.findIndex((o) => o.chave === sit);
  const visiveis = indice < 0 ? base : base.filter((x) => filtrosDe(x).includes(comAlguem[indice].chave));
  const casando = !!dados && !dados.listaLidaEm && situacao.estado === 'ligado';

  const colunas: Coluna<PessoaDaLista>[] = [
    {
      titulo: 'Pessoa',
      celula: (x) => (
        <NomeComApoio
          nome={x.p.nome}
          apoio={
            x.tipo === 'secullum'
              ? `Só na Secullum${x.p.empresaNome ? ` · ${x.p.empresaNome}` : ''}`
              : x.p.naSecullum
                ? `Na Secullum: ${x.p.naSecullum.nome}`
                : undefined
          }
        />
      ),
    },
    {
      titulo: 'CPF',
      celula: (x) =>
        x.p.cpf ? (
          <span className="whitespace-nowrap font-mono">{x.p.cpf}</span>
        ) : (
          <span className={texto2}>— sem CPF no cadastro</span>
        ),
    },
    ...(variasLojas ? ([{ titulo: 'Loja', celula: (x) => (x.tipo === 'regem' ? (x.loja ?? '—') : '—') }] as Coluna<PessoaDaLista>[]) : []),
    {
      titulo: 'Situação',
      celula: (x) => {
        const s = x.tipo === 'secullum' ? SELO_DA_PESSOA.so_na_secullum : SELO_DA_PESSOA[x.p.situacao];
        return (
          <span className="flex flex-wrap justify-end gap-1 xl:justify-start">
            <Selo tom={s.tom}>{s.texto}</Selo>
            {x.tipo === 'regem' && x.p.semPis && <Selo tom="aviso">Sem o PIS na Secullum</Selo>}
          </span>
        );
      },
    },
  ];

  return (
    <div className="space-y-4">
      <LinhaDaLeitura
        texto={dados?.listaLidaEm ? `Ponto oficial: Secullum · as pessoas conferidas ${quandoNaFrase(dados.listaLidaEm, hoje)}` : 'Ponto oficial: Secullum · as pessoas ainda não foram conferidas'}
        tom={dados?.listaLidaEm ? 'ok' : 'aviso'}
      />

      {!dados && !erro && (
        <div aria-busy="true">
          <p className="sr-only" role="status">
            Carregando as pessoas…
          </p>
          <Esqueleto linhas={4} />
        </div>
      )}
      {!dados && erro && <ErroDaLista texto={`Não consegui abrir a lista das pessoas agora. ${erro}`} aoTentar={carregar} />}
      {dados && erro && <ErroDaLista texto={`Não consegui atualizar agora (${erro}). A lista mostra a última leitura.`} aoTentar={carregar} />}

      {casando && (
        <>
          <Faixa tom="info" titulo="Casando as pessoas pelo CPF…" papel="status">
            <span>A Secullum acabou de ser ligada. A lista aparece sozinha em alguns minutos.</span>
          </Faixa>
          <Esqueleto linhas={4} />
        </>
      )}

      {dados && !casando && (
        <>
          <TituloLista id="ponto-oficial-pessoas" titulo="Pessoas na Secullum" total={linhas.length} mostrando={visiveis.length} um="pessoa" varios="pessoas" />
          {linhas.length === 0 ? (
            <Vazio>
              <span className="block">
                <b className="block text-foreground">A Secullum ainda não tem funcionários nas empresas ligadas</b>
                Cadastre as pessoas na Secullum; o Regem casa pelo CPF na próxima leitura.
              </span>
            </Vazio>
          ) : (
            <>
              <Situacoes
                base={base}
                opcoes={comAlguem.map((o) => ({ rotulo: o.rotulo, tom: o.tom, filtro: (x: PessoaDaLista) => filtrosDe(x).includes(o.chave) }))}
                valor={indice}
                aoMudar={(i) => setSit(i < 0 ? null : comAlguem[i].chave)}
              />
              <Filtros emLinha>
                <FiltroBusca id="ponto-oficial-pessoas-busca" valor={busca} aoMudar={setBusca} placeholder="Buscar pessoa" />
                {variasLojas && (
                  <FiltroSelect
                    id="ponto-oficial-pessoas-loja"
                    rotulo="Loja"
                    todos="Todas as lojas"
                    opcoes={situacao.lojas.map((l) => ({ v: l.unidadeId, rotulo: l.nome }))}
                    valor={loja}
                    aoMudar={setLoja}
                  />
                )}
              </Filtros>
              {visiveis.length ? (
                <ListaDados
                  legenda="Pessoas na Secullum"
                  linhas={visiveis}
                  chave={(x) => (x.tipo === 'regem' ? `r-${x.p.colaboradorId}` : `s-${x.i}`)}
                  nome={(x) => x.p.nome}
                  colunas={colunas}
                  acoes={() => [{ rotulo: 'Ver', icone: Eye, aoClicar: (x) => setAberta(x) }]}
                />
              ) : (
                <Vazio
                  aoLimpar={() => {
                    setSit(null);
                    setBusca('');
                    setLoja('');
                  }}
                />
              )}
            </>
          )}
        </>
      )}

      {aberta && <GavetaDaPessoa item={aberta} aoFechar={() => setAberta(null)} />}
    </div>
  );
}
