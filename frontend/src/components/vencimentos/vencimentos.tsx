'use client';

import { useEffect, useRef, useState } from 'react';
import { FolderOpen, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SkeletonList } from '@/components/ui/skeleton';
import { Filtros, FiltroBusca, FiltroSelect, ListaDados, NomeComApoio, Selo, SituacoesContadas, TituloLista, Vazio, texto2, type Coluna } from '@/components/ui/lista';
import { Card } from '@/components/ui/card';
import { apiGoverno, type Dependencia } from '@/lib/api-governo';
import { apiVencimentos, type ListaDePapeis, type OpcoesDeVencimentos, type PapelDaLista, type PapelDetalhe } from '@/lib/api-vencimentos';
import { emQuanto } from '@/lib/ficha-do-papel';
import {
  EMPRESA_TODA,
  SITUACOES_DAS_CERTIDOES,
  TIPO_CERTIDAO,
  contagensJuntas,
  daSituacao,
  ehCertidao,
  juntar,
  nomeComLoja,
  oQueLer,
  primeiraVez,
  situacaoCabe,
  situacoesJuntas,
  type LinhaDeVencimentos,
  type SituacaoNaLista,
} from '@/lib/governo';
import type { OrigemDaLeitura } from '@/lib/guardar-papel';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { SELO_DA_SITUACAO, SITUACOES_COM_O_LEITOR, SITUACOES_DA_LISTA, dataCheia, diasEntre, idDoEndereco, quantoFalta } from './partes';
import { Faixa } from './pecas';
import { GavetaDoPapel } from './gaveta-do-papel';
import { GavetaGuardar, type Preenchido } from './gaveta-guardar';
import { GavetaPrecisa } from './gaveta-precisa';
import { MarcarQuemDepende, NaoDependeMais } from './governo/dialogos-da-certidao';
import { EnviarACertidao } from './governo/enviar-certidao';
import { GavetaDaCertidao } from './governo/gaveta-da-certidao';
import { Carregando, DeAntes, NaoAbriu, useLista } from './governo/leitura';
import { COLUNAS_DAS_CERTIDOES, comAsCertidoes } from './governo/lista-das-certidoes';
import { CertidoesQuePrecisa } from './governo/precisa';
import { QuadrosDasCertidoes } from './governo/quadros';
import { CaixaDoPresidente } from './leitor/caixa-do-presidente';
import { ConsumoDaLoja } from './leitor/consumo-da-loja';
import { GavetaDoLeitor } from './leitor/gaveta-do-leitor';

// VENCIMENTOS — a lista "Papéis e prazos" (fase V1; protótipo `mockups/regem-vencimentos.html`, aba "Vencimentos"; VD-1 a
// VD-9; mig 602). O modelo do Estoque: as situações com a quantidade (contadas no SERVIDOR, com a busca e os filtros)
// filtram, a busca, o tipo e a loja, e "Abrir" mostra o papel numa gaveta. A ordem é a do último dia seguro (o servidor).
// O que o gerente não pode ver (contrato, seguro, auto de infração, papel de sócio) nem chega aqui: a API não devolve (VD-2).
//
// Com o leitor de documentos ligado (LD2; protótipo `mockups/regem-leitor-de-documentos.html`, "Depois de guardado"; mig 617), a
// lista mostra a PRÓXIMA data de cada papel no lugar do vencimento e ganha duas situações, "Guardar um papel" começa pela foto, e
// entram a caixa do que a gerência mandou, o consumo da loja e os ajustes da leitura. Desligado, a tela é a de antes.
//
// Com as certidões ligadas (protótipo `mockups/regem-certidoes-e-caixas.html`; mig 621), elas entram nesta lista, no lugar do último dia
// seguro de cada uma, e o tipo "Certidão" mostra só elas. São duas leituras: a falha de uma não esconde a outra. O gerente vê só as que o
// presidente liberou para ele.

/** `soAContagem`: a situação escolhida é só das certidões, e dos papéis se pediu apenas quantos há em cada uma. */
type Estado = { tipo: 'carregando' } | { tipo: 'erro' } | { tipo: 'pronto'; dados: ListaDePapeis; soAContagem: boolean };

const LIMITE = 200;

const COLUNA_QUEM_CUIDA: Coluna<PapelDaLista> = { titulo: 'Quem cuida', celula: (r) => r.quemCuida ?? <span className={texto2}>—</span> };

const COLUNAS_DE_SEMPRE: Coluna<PapelDaLista>[] = [
  { titulo: 'Situação', celula: (r) => <Selo tom={SELO_DA_SITUACAO[r.situacao].tom}>{SELO_DA_SITUACAO[r.situacao].rotulo}</Selo> },
  {
    titulo: 'Último dia seguro',
    celula: (r) =>
      r.diaSeguro ? (
        <span className="block">
          <span className="font-mono">{dataCheia(r.diaSeguro)}</span>
          <span className={`block text-xs ${texto2}`}>{quantoFalta(r.diaSeguro, r.hoje)}</span>
        </span>
      ) : (
        <span className={`text-xs ${texto2}`}>Sem data</span>
      ),
  },
  {
    titulo: 'Vence',
    celula: (r) =>
      r.venceEm ? <span className="font-mono">{dataCheia(r.venceEm)}</span> : <span className={`text-xs ${texto2}`}>{r.situacao === 'faltando' ? '—' : 'Sem validade'}</span>,
  },
  COLUNA_QUEM_CUIDA,
];

/** O que dizer no lugar da próxima data: o auto resolvido, o papel que falta, a data que passou ou o papel sem data. */
function semProximaData(r: PapelDaLista): string {
  if (r.encerrado) return r.encerrado.frase;
  if (r.situacao === 'faltando') return '—';
  return r.venceEm ? `Venceu em ${dataCheia(r.venceEm)}` : 'Sem data';
}

const COLUNAS_COM_O_LEITOR: Coluna<PapelDaLista>[] = [
  {
    titulo: 'Situação',
    celula: (r) => (
      <span className="block">
        <Selo tom={SELO_DA_SITUACAO[r.situacao].tom}>{SELO_DA_SITUACAO[r.situacao].rotulo}</Selo>
        {r.suspeito && (
          <span className="mt-1 block">
            <Selo tom="critico">Suspeito</Selo>
          </span>
        )}
        {!!r.paraOAdvogado && (
          <span className="mt-1 block">
            <Selo tom="aviso" quebrar>
              {r.paraOAdvogado === 1 ? 'Uma cláusula para o advogado' : `${r.paraOAdvogado} cláusulas para o advogado`}
            </Selo>
          </span>
        )}
      </span>
    ),
  },
  {
    titulo: 'Próxima data',
    celula: (r) =>
      r.proximaData ? (
        <span className="block break-words">
          {r.proximaData.nome}
          <span className="block font-mono">{dataCheia(r.proximaData.dia)}</span>
        </span>
      ) : (
        <span className={`block break-words text-xs ${texto2}`}>{semProximaData(r)}</span>
      ),
  },
  {
    titulo: 'Último dia seguro',
    celula: (r) =>
      // A conta do mês que já passou não tem mais dia seguro: ela fica aqui pelo consumo.
      r.diaSeguro && !(r.situacao === 'em_dia' && r.diaSeguro < r.hoje) ? (
        <span className="block">
          <span className="font-mono">{dataCheia(r.diaSeguro)}</span>
          <span className={`block text-xs ${texto2}`}>{emQuanto(diasEntre(r.hoje, r.diaSeguro))}</span>
        </span>
      ) : (
        <span className={texto2}>—</span>
      ),
  },
  COLUNA_QUEM_CUIDA,
];

export function PapeisEPrazos({
  opcoes,
  erroOpcoes,
  carregarOpcoes,
  governo,
  vez,
  vezDosPapeis,
  aoAbrirNaFiscalizacao,
  escondida,
  aoAjustar,
}: {
  opcoes: OpcoesDeVencimentos | null;
  erroOpcoes: boolean;
  /** `calada`: a releitura depois de gravar. Se ela falhar, valem as opções que já estão na tela. */
  carregarOpcoes: (calada?: boolean) => void;
  /** As certidões, para quem o servidor disse que estão ligadas. Sem elas, a lista é só a dos papéis. */
  governo: { presidente: boolean } | null;
  /** Muda quando os ajustes das certidões mudam: a folga e o modo refazem a situação de cada uma. */
  vez: number;
  /** Muda quando um papel muda na parte "Fiscalização": a lista lê de novo. */
  vezDosPapeis: number;
  /** Só para o presidente, com a Fiscalização ligada: o auto de infração abre lá. */
  aoAbrirNaFiscalizacao?: (id: string) => void;
  /** Outra parte está na tela: esta não aparece, e guarda os filtros. */
  escondida: boolean;
  aoAjustar: (oQue: 'leitor' | 'governo') => void;
}) {
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [situacao, setSituacao] = useState<SituacaoNaLista | null>(null);
  const [busca, setBusca] = useState('');
  const [buscaAplicada, setBuscaAplicada] = useState('');
  const [categoria, setCategoria] = useState('');
  const [loja, setLoja] = useState('');
  const [recarga, setRecarga] = useState(0);
  const [aberto, setAberto] = useState<string | null>(null);
  const [guardar, setGuardar] = useState<{ editar?: PapelDetalhe; preenchido?: Preenchido } | null>(null);
  const [precisa, setPrecisa] = useState(false);
  // Só com o leitor de documentos ligado:
  const [lendo, setLendo] = useState<OrigemDaLeitura | null>(null);
  const [caixa, setCaixa] = useState(false);
  // Só com as certidões ligadas:
  const [certidao, setCertidao] = useState<{ id: string; noCaminho?: boolean } | null>(null);
  const [janela, setJanela] = useState<'enviar' | 'depende' | { tirar: Dependencia } | null>(null);
  const [vezDaqui, setVezDaqui] = useState(0);
  const [temLiberada, setTemLiberada] = useState(false);
  const lerLista = useRef(soAMaisNova()).current;
  const comOGoverno = !!governo;
  const pede = oQueLer({ situacao, categoria, loja }, comOGoverno);
  const { l: certidoes, carregar: lerCertidoes } = useLista(
    (f) => apiGoverno.certidoes(f),
    { busca: buscaAplicada, loja },
    vez + vezDaqui,
    comOGoverno && pede.certidoes,
  );

  // V2: o "Ver o papel" do Mister abre `/vencimentos?papel=<id>` com a gaveta do papel. Quem pode ver é a régua do servidor
  // (VD-2): o papel que a pessoa não vê volta 404 e a gaveta mostra a mensagem dele. A certidão é igual: `?certidao=<id>`.
  useEffect(() => {
    const id = idDoEndereco('papel');
    if (id) setAberto(id);
  }, []);
  useEffect(() => {
    const id = comOGoverno && idDoEndereco('certidao');
    if (id) setCertidao({ id });
  }, [comOGoverno]);
  // O gerente sem nenhuma liberada vê a tela de sempre: quem diz é a leitura sem os filtros, a primeira que se faz.
  useEffect(() => {
    if (certidoes.tipo === 'ok' && !certidoes.filtros.busca && !certidoes.filtros.loja) setTemLiberada(certidoes.v.total > 0);
  }, [certidoes]);

  // A busca espera a pessoa parar de digitar (uma leitura, não uma por letra).
  useEffect(() => {
    const t = setTimeout(() => setBuscaAplicada(busca.trim()), 300);
    return () => clearTimeout(t);
  }, [busca]);

  const { papeis: lePapeis, soAContagem, situacaoDoPapel } = pede;
  useEffect(() => {
    if (!lePapeis) return;
    setEstado((e) => (e.tipo === 'pronto' ? e : { tipo: 'carregando' }));
    lerLista(
      () =>
        apiVencimentos.listar({
          situacao: situacaoDoPapel,
          categoria: categoria || undefined,
          unidadeId: loja || undefined,
          busca: buscaAplicada || undefined,
          limite: soAContagem ? 1 : LIMITE,
        }),
      (dados) => setEstado({ tipo: 'pronto', dados, soAContagem }),
      () => setEstado({ tipo: 'erro' }),
    );
  }, [lerLista, lePapeis, soAContagem, situacaoDoPapel, categoria, loja, buscaAplicada, recarga, vezDosPapeis]);

  const leitor = opcoes?.leitor;
  // O aviso do papel que a gerência mandou traz o presidente direto à caixa dele: `/vencimentos?caixa=1`. Para o gerente, e com o leitor
  // desligado, a caixa não existe.
  const temCaixa = typeof leitor?.mandados === 'number';
  useEffect(() => {
    if (temCaixa && new URLSearchParams(window.location.search).get('caixa') === '1') setCaixa(true);
  }, [temCaixa]);

  const recarregar = () => {
    lerLista.invalidar();
    setRecarga((n) => n + 1);
    // Quantos papéis esperam na caixa vem nas opções.
    if (leitor) carregarOpcoes(true);
  };
  const relerCertidoes = () => setVezDaqui((n) => n + 1);
  const fecharERelerCertidoes = () => {
    setJanela(null);
    relerCertidoes();
  };
  const limpar = () => {
    setSituacao(null);
    setBusca('');
    setBuscaAplicada('');
    setCategoria('');
    setLoja('');
  };
  /** A situação e a "Empresa toda" que o tipo escolhido não tem saem junto. */
  const mudarOTipo = (tipo: string) => {
    setCategoria(tipo);
    if (situacao && !situacaoCabe(situacao, tipo)) setSituacao(null);
    if (loja === EMPRESA_TODA && tipo && tipo !== TIPO_CERTIDAO) setLoja('');
  };
  const lojaDosPapeis = loja === EMPRESA_TODA ? '' : loja;

  /** Com o leitor, o papel começa pela foto. O de saúde nunca passa por ela: só a data. */
  const guardarUm = (p?: Preenchido) => {
    const preenchido = p ?? (lojaDosPapeis ? { unidadeId: lojaDosPapeis } : undefined);
    const saude = opcoes?.tipos.find((t) => t.tipo === preenchido?.tipo)?.categoria === 'saude';
    if (leitor && !saude) setLendo({ de: 'novo', ...preenchido });
    else setGuardar({ preenchido });
  };
  const verNaLista = (id: string) => {
    setGuardar(null);
    setLendo(null);
    setAberto(id);
  };

  if (escondida) return null;

  const variasLojas = (opcoes?.lojas.length ?? 0) > 1;
  const gerente = opcoes?.nivel === 'gerente';
  const doPresidente = !!governo?.presidente;
  const comFiltro = !!(buscaAplicada || categoria || loja);
  const comCertidoes = doPresidente || temLiberada;
  const soCertidoes = categoria === TIPO_CERTIDAO;

  // Cada lado que os filtros pedem está pronto, vem vindo ou falhou. A situação que é só do outro lado não faz lista sozinha.
  const osPapeis = lePapeis && estado.tipo === 'pronto' ? estado : null;
  const asCertidoes = comCertidoes && pede.certidoes && certidoes.tipo === 'ok' ? certidoes.v : null;
  const doLadoQueVeio = !situacao || (osPapeis && asCertidoes) || situacaoCabe(situacao, osPapeis ? 'papel' : TIPO_CERTIDAO);
  const daParaListar = !!(osPapeis || asCertidoes) && !!doLadoQueVeio;
  const faltaUmLado = (lePapeis && !osPapeis) || (comCertidoes && pede.certidoes && !asCertidoes);
  const papeisNaTela = osPapeis && !osPapeis.soAContagem ? osPapeis.dados.itens : [];
  const totalDosPapeis = osPapeis && !osPapeis.soAContagem ? osPapeis.dados.total : 0;
  const certidoesNaTela = asCertidoes ? daSituacao(asCertidoes.itens, situacao) : [];
  const dasCertidoes = asCertidoes?.itens ?? [];

  const papeisVindo = lePapeis && estado.tipo === 'carregando' && (
    <div aria-busy="true">
      <p className="sr-only" role="status">Carregando os papéis…</p>
      <SkeletonList rows={4} />
    </div>
  );
  const papeisFalharam = lePapeis && estado.tipo === 'erro' && (
    <Card className="flex flex-wrap items-center gap-3 p-4 text-sm" role="alert">
      <span className="min-w-0 flex-1 basis-60">Não consegui abrir os vencimentos agora. Os avisos do último dia seguro continuam saindo.</span>
      <Button type="button" variant="outline" size="sm" onClick={recarregar}>
        Tentar de novo
      </Button>
    </Card>
  );
  // O gerente sem nenhuma liberada não espera por elas.
  const certidoesVindo =
    comCertidoes &&
    pede.certidoes &&
    certidoes.tipo === 'lendo' &&
    (soCertidoes ? (
      <Carregando oQue="Carregando as certidões…" />
    ) : (
      <p className={`text-sm ${texto2}`} role="status">
        Lendo as certidões…
      </p>
    ));
  const certidoesFalharam =
    comOGoverno &&
    pede.certidoes &&
    (certidoes.tipo === 'erro' ? (
      <NaoAbriu tentar={lerCertidoes}>Não consegui abrir as certidões agora. Os avisos do último dia seguro continuam saindo pelo Mister.</NaoAbriu>
    ) : certidoes.tipo === 'ok' && certidoes.velha ? (
      <DeAntes tentar={lerCertidoes} />
    ) : null);

  let corpo: React.ReactNode = null;
  if (daParaListar) {
    // Quem diz se a lista veio com o que foi lido é ela mesma: as duas situações a mais vêm na contagem.
    const comOLeitor = osPapeis?.dados.contagens.para_conferir !== undefined;
    const doPapel = comOLeitor ? SITUACOES_COM_O_LEITOR : SITUACOES_DA_LISTA;
    const situacoes = !osPapeis ? SITUACOES_DAS_CERTIDOES : asCertidoes ? situacoesJuntas(doPapel) : doPapel;
    const contagens = contagensJuntas(osPapeis?.dados.contagens ?? null, asCertidoes?.contagens ?? null);
    const linhas: LinhaDeVencimentos[] = osPapeis ? juntar(papeisNaTela, certidoesNaTela) : certidoesNaTela;
    const nada = osPapeis?.dados.contagens.todos === 0 && !comFiltro;
    const semPapeis = (
      <Card className="flex flex-col items-center gap-3 p-8 text-center text-sm">
        <p className="font-display text-base font-bold">Nenhum papel guardado ainda</p>
        <p className={texto2}>
          {comOLeitor && opcoes?.nivel === 'presidente'
            ? 'Comece pelo contrato do aluguel e pelo seguro: são os que mais custam quando a data passa.'
            : 'Comece pela lista do que uma loja precisa ter, ou guarde a foto de um papel.'}
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button type="button" onClick={() => setPrecisa(true)} disabled={!opcoes}>
            Ver o que esta loja precisa ter
          </Button>
          <Button type="button" variant="outline" onClick={() => guardarUm()} disabled={!opcoes}>
            Guardar um papel
          </Button>
        </div>
      </Card>
    );
    const lista = (
      <div className="space-y-3">
        <SituacoesContadas
          todas={{ rotulo: soCertidoes ? 'Todas' : 'Todos', n: contagens.todos }}
          opcoes={situacoes.map((s) => ({ rotulo: s.rotulo, n: contagens[s.id] ?? 0, tom: s.tom }))}
          valor={situacoes.findIndex((s) => s.id === situacao)}
          aoMudar={(i) => setSituacao(i < 0 ? null : situacoes[i].id)}
        />
        <Filtros>
          <FiltroBusca id="venc-busca" valor={busca} aoMudar={setBusca} placeholder={soCertidoes ? 'Buscar certidão, órgão ou loja' : 'Buscar papel, número ou órgão'} />
          <FiltroSelect
            id="venc-tipo"
            rotulo="Tipo"
            todos="Todos os tipos"
            opcoes={[...(opcoes?.categorias ?? []).map((c) => ({ v: c.id, rotulo: c.nome })), ...(comCertidoes ? [{ v: TIPO_CERTIDAO, rotulo: 'Certidão' }] : [])]}
            valor={categoria}
            aoMudar={mudarOTipo}
          />
          {variasLojas && (
            <FiltroSelect
              id="venc-loja"
              rotulo="Loja"
              todos={soCertidoes ? 'Empresa e lojas' : 'Todas as lojas'}
              opcoes={[
                ...(comCertidoes && pede.certidoes ? [{ v: EMPRESA_TODA, rotulo: 'Empresa toda' }] : []),
                ...(opcoes?.lojas ?? []).map((l) => ({ v: l.id, rotulo: l.nome })),
              ]}
              valor={loja}
              aoMudar={setLoja}
            />
          )}
        </Filtros>
        {linhas.length === 0 ? (
          <Vazio>
            <span className="flex flex-col items-center gap-2">
              <b className="text-foreground">{soCertidoes ? 'Nenhuma certidão nesta situação' : 'Nenhum papel nesta situação'}</b>
              {soCertidoes ? 'Mude a situação, a busca ou a loja.' : 'Mude a situação, a busca ou o tipo.'}
              <Button type="button" variant="outline" size="sm" onClick={limpar}>
                Limpar os filtros
              </Button>
            </span>
          </Vazio>
        ) : soCertidoes ? (
          <ListaDados
            legenda="Certidões"
            linhas={certidoesNaTela}
            chave={(c) => c.id}
            nome={nomeComLoja}
            colunas={COLUNAS_DAS_CERTIDOES}
            acoes={() => [{ rotulo: 'Abrir', icone: FolderOpen, aoClicar: (c) => setCertidao({ id: c.id }), tom: 'primaria' }]}
          />
        ) : (
          <ListaDados<LinhaDeVencimentos>
            legenda="Papéis e prazos"
            linhas={linhas}
            chave={(r) => r.id}
            nome={(r) => (ehCertidao(r) ? nomeComLoja(r) : `${r.nome} · ${r.loja}`)}
            colunas={comAsCertidoes([
              {
                titulo: 'Papel',
                celula: (r) => (
                  <NomeComApoio
                    nome={r.nome}
                    apoio={
                      [
                        r.categoria === 'saude' ? r.pessoa : null,
                        variasLojas ? r.loja : null,
                        r.orgao,
                        r.aditivos ? (r.aditivos === 1 ? '1 aditivo' : `${r.aditivos} aditivos`) : null,
                      ]
                        .filter(Boolean)
                        .join(' · ') || undefined
                    }
                  />
                ),
              },
              ...(comOLeitor ? COLUNAS_COM_O_LEITOR : COLUNAS_DE_SEMPRE),
            ])}
            acoes={() => [{ rotulo: 'Abrir', icone: FolderOpen, aoClicar: (r) => (ehCertidao(r) ? setCertidao({ id: r.id }) : setAberto(r.id)), tom: 'primaria' }]}
          />
        )}
        {totalDosPapeis > papeisNaTela.length && (
          <p className={`text-sm ${texto2}`}>
            {certidoesNaTela.length ? 'Mostrando as certidões e os' : 'Mostrando os'} {papeisNaTela.length} primeiros {certidoesNaTela.length ? 'dos' : 'de'} {totalDosPapeis}
            {certidoesNaTela.length ? ' papéis' : ''}, pelo último dia seguro. Use a busca ou os filtros para achar os outros.
          </p>
        )}
      </div>
    );
    corpo = (
      <>
        {nada && semPapeis}
        {(!nada || !!asCertidoes?.contagens.todos) && lista}
      </>
    );
  }

  const mostrando = papeisNaTela.length + certidoesNaTela.length;
  const total = soCertidoes ? (asCertidoes?.contagens.todos ?? 0) : totalDosPapeis + certidoesNaTela.length;

  return (
    <div className="space-y-4">
      {doPresidente && asCertidoes && (
        <QuadrosDasCertidoes
          l={asCertidoes}
          comecando={!comFiltro && primeiraVez(dasCertidoes)}
          aoAbrir={(id) => setCertidao({ id })}
          aoEnviar={() => setJanela('enviar')}
          aoVerOCaminho={(id) => setCertidao({ id, noCaminho: true })}
          aoMarcar={() => setJanela('depende')}
          aoTirar={(tirar) => setJanela({ tirar })}
        />
      )}
      <TituloLista
        id="venc-titulo"
        titulo={soCertidoes ? 'Certidões' : 'Papéis e prazos'}
        total={total}
        mostrando={mostrando}
        um={soCertidoes ? 'certidão' : 'papel'}
        varios={soCertidoes ? 'certidões' : 'papéis'}
        semLeitura={faltaUmLado}
      >
        {!soCertidoes && (
          <Button type="button" onClick={() => guardarUm()} disabled={!opcoes}>
            <Plus className="mr-1 h-4 w-4" aria-hidden="true" />
            Guardar um papel
          </Button>
        )}
        {doPresidente && (
          <Button type="button" variant={soCertidoes ? 'default' : 'outline'} onClick={() => setJanela('enviar')}>
            {soCertidoes && <Plus className="mr-1 h-4 w-4" aria-hidden="true" />}
            Enviar a certidão
          </Button>
        )}
        <Button type="button" variant="outline" onClick={() => setPrecisa(true)} disabled={!opcoes}>
          {doPresidente ? 'O que a empresa precisa ter' : 'O que esta loja precisa ter'}
        </Button>
        {(doPresidente || (leitor && !gerente)) && (
          <Button type="button" variant="outline" onClick={() => aoAjustar(leitor && !soCertidoes ? 'leitor' : 'governo')}>
            Ajustes
          </Button>
        )}
      </TituloLista>
      {erroOpcoes && (
        <Card className="flex flex-wrap items-center gap-3 p-3 text-sm" role="alert">
          <span className="min-w-0 flex-1 basis-60">Não consegui ler as lojas e os tipos de papel. Sem eles, não dá para guardar um papel agora.</span>
          <Button type="button" variant="outline" size="sm" onClick={() => carregarOpcoes()}>
            Tentar de novo
          </Button>
        </Card>
      )}
      {!!leitor?.mandados && (
        <Faixa tom="info" titulo={leitor.mandados === 1 ? 'A gerência mandou um papel para você' : `A gerência mandou ${leitor.mandados} papéis para você`}>
          <span className="block">Enquanto não estiver guardado, o Regem não conta o prazo.</span>
          <Button type="button" size="sm" className="mt-2" onClick={() => setCaixa(true)}>
            {leitor.mandados === 1 ? 'Ver o papel' : 'Ver os papéis'}
          </Button>
        </Faixa>
      )}
      {papeisVindo}
      {papeisFalharam}
      {certidoesVindo}
      {certidoesFalharam}
      {corpo}
      {gerente && (
        <p className={`text-sm ${texto2}`}>
          {leitor ? 'Contrato, seguro, auto de infração e convenção ficam com o presidente e o C&O.' : 'Contratos, seguros e papéis de sócio não aparecem para o gerente.'}
        </p>
      )}
      {comOGoverno && !doPresidente && temLiberada && (
        <p className={`text-sm ${texto2}`}>
          As certidões, as caixas do governo e o Diário da Justiça ficam com o presidente. As certidões desta lista foram liberadas para você.
        </p>
      )}
      {leitor && !soCertidoes && <ConsumoDaLoja unidadeId={lojaDosPapeis || null} variasLojas={variasLojas} recarga={recarga} aoVer={setAberto} />}

      {/* Abrir um papel não depende das opções: sem elas, a gaveta mostra tudo e só "Editar" e "Guardar" esperam. */}
      {aberto && (
        <GavetaDoPapel
          id={aberto}
          opcoes={opcoes}
          aoFechar={() => setAberto(null)}
          aoMudar={recarregar}
          aoAbrirOutro={(id) => setAberto(id)}
          aoEditar={(d) => {
            setAberto(null);
            setGuardar({ editar: d });
          }}
          aoGuardarAMarca={(p) => {
            setAberto(null);
            guardarUm(p);
          }}
          aoLer={(o) => {
            setAberto(null);
            setLendo(o);
          }}
          aoAbrirNaFiscalizacao={
            aoAbrirNaFiscalizacao &&
            ((id) => {
              setAberto(null);
              aoAbrirNaFiscalizacao(id);
            })
          }
        />
      )}
      {guardar && opcoes && (
        <GavetaGuardar
          opcoes={opcoes}
          editar={guardar.editar}
          preenchido={guardar.preenchido}
          comFiscalizacao={!!aoAbrirNaFiscalizacao}
          aoFechar={() => setGuardar(null)}
          aoGuardar={recarregar}
          aoVerNaLista={verNaLista}
        />
      )}
      {precisa && opcoes && (
        <GavetaPrecisa
          opcoes={opcoes}
          lojaInicial={lojaDosPapeis || undefined}
          certidoes={
            doPresidente ? (
              <CertidoesQuePrecisa
                aoMudar={relerCertidoes}
                aoAbrir={(id) => {
                  setPrecisa(false);
                  setCertidao({ id });
                }}
              />
            ) : undefined
          }
          aoFechar={() => setPrecisa(false)}
          aoMudar={recarregar}
          aoGuardar={(p) => {
            setPrecisa(false);
            guardarUm(p);
          }}
        />
      )}
      {certidao && governo && (
        <GavetaDaCertidao
          key={certidao.id}
          id={certidao.id}
          noCaminho={certidao.noCaminho}
          presidente={governo.presidente}
          lojas={opcoes?.lojas ?? []}
          aoFechar={() => setCertidao(null)}
          aoMudar={relerCertidoes}
          aoAbrirOutra={(id) => setCertidao({ id })}
        />
      )}
      {janela === 'enviar' && (
        <EnviarACertidao
          lojas={opcoes?.lojas ?? []}
          hoje={certidoes.tipo === 'ok' ? certidoes.v.hoje : hojeNaLoja()}
          aoFechar={() => setJanela(null)}
          aoReler={fecharERelerCertidoes}
          aoGuardar={(c) => {
            fecharERelerCertidoes();
            setCertidao({ id: c.id });
          }}
          aoAbrir={(id) => {
            setJanela(null);
            setCertidao({ id });
          }}
        />
      )}
      {janela === 'depende' && <MarcarQuemDepende aoFechar={() => setJanela(null)} aoMarcar={fecharERelerCertidoes} aoReler={fecharERelerCertidoes} />}
      {janela && typeof janela === 'object' && (
        <NaoDependeMais d={janela.tirar} aoFechar={() => setJanela(null)} aoTirar={fecharERelerCertidoes} aoReler={fecharERelerCertidoes} />
      )}
      {lendo && opcoes && leitor && (
        <GavetaDoLeitor
          opcoes={opcoes}
          leitor={leitor}
          origem={lendo}
          comFiscalizacao={!!aoAbrirNaFiscalizacao}
          aoFechar={() => setLendo(null)}
          aoMudar={recarregar}
          aoVer={verNaLista}
        />
      )}
      {caixa && (
        <CaixaDoPresidente
          variasLojas={variasLojas}
          aoFechar={() => setCaixa(false)}
          aoMudar={recarregar}
          aoLer={(mandado) => {
            setCaixa(false);
            setLendo({ de: 'mandado', mandado });
          }}
        />
      )}
    </div>
  );
}
