'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Pencil } from 'lucide-react';
import { valoresDepoisDeSalvar } from '@/lib/ajustes-depois-de-salvar';
import { api, getCategoria, getToken, podePerm } from '@/lib/api';
import { toast } from '@/lib/toast';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { Shell } from '@/components/app-shell/shell';
import { Ajustes, alterados, type GrupoDeAjustes, type Valor, type Valores } from '@/components/ui/ajustes';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Partes } from '@/components/ui/partes';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import {
  FiltroBusca, FiltroSelect, Filtros, ListaDados, Selo, Situacoes, TituloLista, Vazio, semAcento, texto2, type Situacao,
} from '@/components/ui/lista';
import { CODIGOS_DO_KDS, CODIGO_MAX, ROTULO_DO_CODIGO, codigosDoKds, errosDosCodigos, type CodigoDoKds, type CodigosDoKds } from '@/lib/codigos-do-kds';
import { destinosParaEscolher, foraDeUso } from '@/components/equipamentos/equipamento';
import { TelasDeKds } from '@/components/producao/telas-de-kds';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Parte = 'ajustes' | 'setores' | 'telas';
const PERIODOS_SENHA = [
  { v: 'diario', rotulo: 'Diário' },
  { v: 'semanal', rotulo: 'Semanal' },
  { v: 'nunca', rotulo: 'Sem reset' },
];
const CHAVES_DO_KDS = ['verdeAteMin', 'amareloAteMin', 'usaPreparo', 'usaEntregue'];
// Os códigos do teclado (mig 599) no meio dos outros ajustes: a chave leva o prefixo.
const chaveDoCodigo = (c: CodigoDoKds) => `codigo_${c}`;
const AJUDA_DO_CODIGO: Record<CodigoDoKds, string> = {
  dividir: 'Senhas pares à esquerda e ímpares à direita, para duas pessoas na mesma tela. De fábrica: 5555.',
  porItem: 'Troca entre um cartão por pedido e um cartão por item, somado.',
  somar: 'No cartão, itens iguais somados numa linha.',
  resumo: 'O painel ao lado com a soma do que falta produzir.',
  som: 'O som do pedido novo e dos avisos.',
  escuro: 'Troca entre o tema claro e o escuro.',
};
/** Quem configura como as telas do KDS abrem (e os códigos delas): o presidente, e o gerente com a permissão. */
const podeConfigurarTelas = () => {
  const cat = getCategoria();
  return cat === 'presidente' || (cat === 'gerente' && podePerm('kds_abertura'));
};
const tipoDe = (e: any) => (e.tipo === 'impressora' ? 'Impressora' : 'KDS');
const ID_SETORES = 'setores-titulo';

// Configurações → Produção & KDS (mockup `mockups/regem-configuracoes.html`). Três partes:
//  • Ajustes do KDS — cores por tempo, etapas, reinício da senha, momento da impressão e os códigos do teclado (mig 599; só
//    quem configura as telas). Um só "Salvar alterações": cada grupo grava na sua rota, e só o que mudou.
//  • Destino por setor — para onde vai a produção de cada setor (lista; edição na gaveta).
//  • Telas de KDS (mig 547; pedido do dono, 02/12/2026) — como cada KDS cadastrado abre. Só o presidente e o gerente com a
//    permissão "Como cada KDS abre" (o servidor confere ao salvar; aqui só se esconde a parte).
export default function ProducaoConfigPage() {
  const router = useRouter();
  const [parte, setParte] = useState<Parte>('ajustes');
  // Lido depois da 1ª renderização (a sessão é do navegador — V35): o servidor não sabe quem está vendo.
  const [podeTelas, setPodeTelas] = useState(false);
  useEffect(() => setPodeTelas(podeConfigurarTelas()), []);
  const [setores, setSetores] = useState<any[] | null>(null);
  const [equipamentos, setEquipamentos] = useState<any[]>([]);
  const [destinosPorSetor, setDestinosPorSetor] = useState<Record<string, string[] | null>>({});
  const [erroEquipamentos, setErroEquipamentos] = useState('');
  const [salvos, setSalvos] = useState<Valores>({});
  const [valores, setValores] = useState<Valores>({});
  const irPara = useLevarOFoco();
  const [erroCarga, setErroCarga] = useState('');
  // Quais leituras de ajuste deram certo (cada grupo tem a sua rota, com a sua permissão).
  const [fontes, setFontes] = useState({ cores: false, senha: false, delivery: false, codigos: false });
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const [editando, setEditando] = useState<any | null>(null);
  const [busca, setBusca] = useState('');
  const [sit, setSit] = useState(-1);
  const [filtroTipo, setFiltroTipo] = useState('');

  const reload = useCallback(async () => {
    setErroCarga('');
    try {
      // Leitura de ajuste que falha NÃO vira valor padrão: um padrão na tela seria salvo por cima
      // do que está gravado. O grupo dela simplesmente não aparece (ver `fontes`).
      const naoVeio = Symbol('nao veio');
      const ler = (x: Promise<unknown>) => x.catch(() => naoVeio);
      // Os KDS e as impressoras têm rota e permissão próprias: se não vierem, a tela DIZ que não
      // vieram — não vira "nenhum equipamento cadastrado" nem "setor sem destino".
      let semEq = '';
      const [ss, eq, cor, sc, dc, cod] = await Promise.all([
        api.setores(),
        api.equipamentos().catch((e) => {
          semEq = e instanceof Error && e.message ? e.message : 'não carregou';
          return [];
        }),
        ler(api.kdsCores()),
        ler(api.senhaConfig()),
        ler(api.deliveryConfig()),
        podeConfigurarTelas() ? ler(api.kdsCodigos()) : naoVeio,
      ]);
      const r: Valores = {};
      if (cor !== naoVeio) {
        r.verdeAteMin = (cor as any)?.verdeAteMin ?? 5;
        r.amareloAteMin = (cor as any)?.amareloAteMin ?? 10;
        r.usaPreparo = (cor as any)?.usaPreparo ?? true;
        r.usaEntregue = (cor as any)?.usaEntregue ?? true;
      }
      if (sc !== naoVeio) r.periodo = (sc as any)?.periodo ?? 'diario';
      if (dc !== naoVeio) r.adiarProducaoAteKds = !!(dc as any)?.adiarProducaoAteKds;
      if (cod !== naoVeio) {
        const lidos = codigosDoKds((cod as any)?.codigos);
        for (const c of CODIGOS_DO_KDS) r[chaveDoCodigo(c)] = lidos[c];
      }
      setFontes({ cores: cor !== naoVeio, senha: sc !== naoVeio, delivery: dc !== naoVeio, codigos: cod !== naoVeio });
      setSalvos(r);
      setValores(r);
      setEquipamentos((eq as any[]).filter((e) => e.tipo === 'kds' || e.tipo === 'impressora'));
      setErroEquipamentos(semEq);
      const mapa: Record<string, string[] | null> = {};
      await Promise.all(
        (ss as any[]).map(async (s) => {
          // `null` = os destinos deste setor não carregaram (diferente de "não tem destino").
          const d: any = await api.destinosSetor(s.id).catch(() => null);
          mapa[s.id] = Array.isArray(d) ? d.map((x: any) => x.equipamentoId) : null;
        }),
      );
      setDestinosPorSetor(mapa);
      setSetores(ss as any[]);
    } catch (e) {
      setErroCarga(e instanceof Error ? e.message : 'Erro ao carregar');
    }
  }, []);

  useEffect(() => {
    if (!getToken()) {
      router.replace('/entrar');
      return;
    }
    void reload();
  }, [reload, router]);

  const verde = Number(valores.verdeAteMin);
  const amarelo = Number(valores.amareloAteMin);
  const faixasOk = Number.isFinite(verde) && Number.isFinite(amarelo) && verde >= 0 && verde < amarelo;
  // Os códigos como estão na tela e o que está errado em cada campo (o mesmo que o servidor recusa).
  const codigosNaTela = Object.fromEntries(CODIGOS_DO_KDS.map((c) => [c, String(valores[chaveDoCodigo(c)] ?? '')])) as CodigosDoKds;
  const errosCodigo = fontes.codigos ? errosDosCodigos(codigosNaTela) : {};
  const todosOsGrupos: (GrupoDeAjustes & { fonte: keyof typeof fontes })[] = [
    {
      fonte: 'cores',
      titulo: 'Cores do KDS por tempo',
      nota: 'Limiares em minutos desde a chegada do pedido: até verde, até amarelo, acima disso vermelho.',
      itens: [
        { id: 'verdeAteMin', rotulo: 'Verde até', tipo: 'numero', sufixo: 'min' },
        { id: 'amareloAteMin', rotulo: 'Amarelo até', tipo: 'numero', sufixo: 'min' },
      ],
      depois: (
        <div className="flex flex-wrap items-center gap-2" aria-label="Prévia das faixas de cor">
          <Selo tom="ok">0–{String(valores.verdeAteMin)} min</Selo>
          <Selo tom="aviso">{String(valores.verdeAteMin)}–{String(valores.amareloAteMin)} min</Selo>
          <Selo tom="critico">acima de {String(valores.amareloAteMin)} min</Selo>
          {!faixasOk && <span className="text-sm font-semibold" role="alert">O verde precisa terminar antes do amarelo.</span>}
        </div>
      ),
    },
    {
      fonte: 'cores',
      titulo: 'Etapas do pedido',
      nota: 'A etapa “pronto” é sempre usada.',
      itens: [
        { id: 'usaPreparo', rotulo: 'Usar “em preparo”', tipo: 'chave' },
        { id: 'usaEntregue', rotulo: 'Usar “entregue”', tipo: 'chave' },
      ],
    },
    {
      fonte: 'senha',
      titulo: 'Senha de atendimento',
      itens: [{ id: 'periodo', rotulo: 'Quando a numeração da senha reinicia', tipo: 'selecao', opcoes: PERIODOS_SENHA }],
    },
    {
      fonte: 'delivery',
      titulo: 'Impressão da produção',
      itens: [
        {
          id: 'adiarProducaoAteKds',
          rotulo: 'Imprimir a produção só ao avançar no KDS',
          ajuda: 'Por padrão a via de produção sai ao registrar o pedido. Ligado, ela sai apenas quando o pedido avança no KDS que imprime na etapa (ex.: só no despacho). Se nenhum KDS estiver com “imprimir ao avançar”, a via sai no registro mesmo (não perde o ticket).',
          tipo: 'chave',
        },
      ],
    },
    ...(podeTelas
      ? [
          {
            fonte: 'codigos' as const,
            titulo: 'Códigos do teclado',
            nota: 'Na tela do KDS, digite o código no teclado numérico e aperte Enter para ligar a configuração; digite de novo para desligar. Vale em todos os KDS da empresa, também nos que abrem como você configurou. De 4 a 6 números; vazio, o código fica desligado.',
            itens: CODIGOS_DO_KDS.map((c) => ({
              id: chaveDoCodigo(c),
              rotulo: ROTULO_DO_CODIGO[c],
              ajuda: AJUDA_DO_CODIGO[c],
              tipo: 'texto' as const,
              entrada: 'numeric' as const,
              maximo: CODIGO_MAX,
              opcional: true,
              placeholder: 'sem código',
              palavras: 'código do teclado numérico atalho',
            })),
          },
        ]
      : []),
  ];
  const grupos: GrupoDeAjustes[] = todosOsGrupos.filter((g) => fontes[g.fonte]);
  const semLeitura = todosOsGrupos.filter((g) => !fontes[g.fonte]).map((g) => g.titulo);

  async function salvarAjustes() {
    if (salvando) return;
    const chaves = alterados(grupos, valores, salvos);
    if (!chaves.length) return;
    if (chaves.some((k) => k === 'verdeAteMin' || k === 'amareloAteMin') && !faixasOk) {
      setErro('o verde precisa terminar antes do amarelo.');
      return;
    }
    setErro('');
    setSalvando(true);
    // Cada grupo tem a sua rota; grava só as que mudaram e guarda como salvo o que deu certo —
    // se uma falhar, só ela continua pendente.
    const feito: Valores = {};
    let doServidor: Valores = {};
    const falhas: string[] = [];
    const tentar = async (nome: string, chavesDoGrupo: string[], gravar: () => Promise<unknown>) => {
      if (!chaves.some((k) => chavesDoGrupo.includes(k))) return;
      try {
        await gravar();
        for (const k of chavesDoGrupo) feito[k] = valores[k];
      } catch (e) {
        falhas.push(`${nome} (${e instanceof Error ? e.message : 'erro'})`);
      }
    };
    await tentar('cores e etapas', CHAVES_DO_KDS, () =>
      api.setKdsCores({ verdeAteMin: verde, amareloAteMin: amarelo, usaPreparo: !!valores.usaPreparo, usaEntregue: !!valores.usaEntregue }));
    await tentar('reinício da senha', ['periodo'], () => api.setSenhaPeriodo(String(valores.periodo)));
    // Só o campo desta tela: a configuração do delivery tem dezenas de outros, de outra tela.
    await tentar('impressão da produção', ['adiarProducaoAteKds'], () => api.setDeliveryConfig({ adiarProducaoAteKds: !!valores.adiarProducaoAteKds }));
    // Só os códigos que mudaram; a resposta traz o conjunto que ficou (outra pessoa pode ter mudado outro código).
    await tentar('códigos do teclado', CODIGOS_DO_KDS.map(chaveDoCodigo), async () => {
      const mudados = CODIGOS_DO_KDS.filter((c) => chaves.includes(chaveDoCodigo(c)));
      const r = await api.salvarKdsCodigos(Object.fromEntries(mudados.map((c) => [c, codigosNaTela[c]])));
      const ficaram = codigosDoKds(r?.codigos);
      doServidor = Object.fromEntries(CODIGOS_DO_KDS.map((c) => [chaveDoCodigo(c), ficaram[c]]));
    });
    setSalvos((s) => ({ ...s, ...feito, ...doServidor }));
    // O que a pessoa mudou enquanto a gravação ia fica como ela deixou, por salvar.
    setValores((v) => valoresDepoisDeSalvar(valores, v, { ...v, ...doServidor }));
    setSalvando(false);
    if (falhas.length) {
      setErro(falhas.join('; '));
    } else {
      toast.success('Configuração do KDS salva.');
      irPara('kds-titulo', true); // a barra sai com o botão tocado; quem já está em outro ajuste continua nele
    }
  }

  if (erroCarga)
    return (
      <Shell eyebrow="Configurações" title="Produção & KDS">
        <Card className="flex flex-wrap items-center justify-center gap-3 p-8 text-center text-sm">
          <span role="alert">{erroCarga}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => void reload()}>Tentar de novo</Button>
        </Card>
      </Shell>
    );
  if (setores === null)
    return (
      <Shell eyebrow="Configurações" title="Produção & KDS">
        <SkeletonList rows={5} />
      </Shell>
    );

  // ── parte "Destino por setor" ──
  const nomeDe = (id: string) => equipamentos.find((e) => e.id === id);
  // Só os KDS e impressoras em uso contam como destino possível; o revogado fica fora do caminho.
  const emUso = destinosParaEscolher(equipamentos);
  const destinosDe = (s: any) => (destinosPorSetor[s.id] ?? []).map(nomeDe).filter(Boolean) as any[];
  /** Os destinos gravados do setor (`null` = não carregaram), sem depender da lista de equipamentos. */
  const idsDe = (s: any): string[] | null => (s.id in destinosPorSetor ? destinosPorSetor[s.id] : []);
  const SITUACOES: Situacao<any>[] = [
    { rotulo: 'Com destino', filtro: (s) => (idsDe(s)?.length ?? 0) > 0 },
    { rotulo: 'Sem destino', filtro: (s) => idsDe(s)?.length === 0, tom: 'aviso' },
  ];
  const b = semAcento(busca);
  const base = setores.filter((s) => (!b || semAcento(s.nome).includes(b)) && (!filtroTipo || destinosDe(s).some((e) => tipoDe(e) === filtroTipo)));
  const linhas = sit < 0 ? base : base.filter(SITUACOES[sit].filtro);
  const filtrando = !!(busca.trim() || filtroTipo || sit >= 0);
  const limpar = () => { setBusca(''); setFiltroTipo(''); setSit(-1); };
  const pendentes = alterados(grupos, valores, salvos).length;

  return (
    <Shell eyebrow="Configurações" title="Produção & KDS">
      <div className="space-y-4">
        <Partes
          rotulo="Partes de Produção & KDS"
          ativa={parte}
          aoEscolher={(p) => {
            // Trocar de parte com ajuste pendente perderia a barra de salvar de vista: avisa e fica.
            if (parte === 'ajustes' && p !== 'ajustes' && pendentes > 0) return toast.error('Salve ou descarte as alterações antes de trocar de parte.');
            setParte(p);
          }}
          partes={[
            { key: 'ajustes', label: 'Ajustes do KDS', conta: grupos.reduce((n, g) => n + g.itens.length, 0) },
            { key: 'setores', label: 'Destino por setor', conta: setores.length },
            ...(podeTelas ? [{ key: 'telas' as const, label: 'Telas de KDS' }] : []),
          ]}
        />

        {parte === 'telas' && podeTelas && <TelasDeKds />}

        {parte === 'ajustes' && (
          <Ajustes
            id="kds"
            titulo="Ajustes do KDS"
            grupos={grupos}
            valores={valores}
            salvos={salvos}
            // O código é só de números: o que não é número nem entra no campo.
            aoMudar={(k: string, v: Valor) => setValores((x) => ({ ...x, [k]: k.startsWith('codigo_') ? String(v).replace(/\D/g, '') : v }))}
            erros={Object.fromEntries(Object.entries(errosCodigo).map(([c, e]) => [chaveDoCodigo(c as CodigoDoKds), e]))}
            aoSalvar={() => void salvarAjustes()}
            aoDescartar={() => { setValores(salvos); setErro(''); document.getElementById('kds-titulo')?.focus(); }}
            salvando={salvando}
            erro={erro}
            antes={
              semLeitura.length > 0 && (
                <p className="rounded-md border-l-4 border-warn bg-warn/10 px-3 py-2 text-sm" role="status">
                  Não deu para carregar: <b>{semLeitura.join(', ')}</b>. Esses ajustes ficam de fora desta tela (seu perfil pode não ter acesso a eles).
                </p>
              )
            }
          />
        )}

        {parte === 'setores' && (
          <section className="space-y-3" aria-labelledby={ID_SETORES}>
            <TituloLista id={ID_SETORES} titulo="Destino padrão de cada setor" total={setores.length} mostrando={linhas.length} um="setor" varios="setores" />
            <p className={`max-w-3xl text-sm ${texto2}`}>
              Para onde vai a produção de cada setor: um <strong>KDS</strong> (tela) ou uma <strong>impressora</strong> (via automática,
              cadastrada pelo servidor edge). A venda continua com <strong>1 senha</strong>; os itens do setor aparecem no destino escolhido.
            </p>
            {erroEquipamentos ? (
              <p className="rounded-md border-l-4 border-warn bg-warn/10 px-3 py-2 text-sm" role="status">
                Não deu para carregar os KDS e as impressoras: <b>{erroEquipamentos}</b>. Sem eles a lista mostra só quantos destinos cada setor tem, e
                não dá para escolher destino (seu perfil pode não ter acesso aos equipamentos).
              </p>
            ) : (
              emUso.length === 0 && setores.length > 0 && (
                <p className="rounded-md border-l-4 border-warn bg-warn/10 px-3 py-2 text-sm">
                  Nenhum KDS/impressora em uso. Cadastre em Configurações → Equipamentos (as impressoras do sistema são registradas pelo servidor edge).
                </p>
              )
            )}
            <Situacoes base={base} opcoes={SITUACOES} valor={sit} aoMudar={setSit} />
            <Filtros>
              <FiltroBusca id="setores-busca" valor={busca} aoMudar={setBusca} placeholder="Nome do setor" />
              <FiltroSelect id="setores-tipo" rotulo="Tipo de destino" todos="KDS e impressora" opcoes={['KDS', 'Impressora']} valor={filtroTipo} aoMudar={setFiltroTipo} />
            </Filtros>
            {setores.length === 0 ? (
              <Vazio>Nenhum setor cadastrado.</Vazio>
            ) : linhas.length === 0 ? (
              <Vazio aoLimpar={limpar} />
            ) : (
              <ListaDados
                legenda="Destino padrão de cada setor"
                linhas={linhas}
                chave={(s) => s.id}
                nome={(s) => s.nome}
                colunas={[
                  { titulo: 'Setor', celula: (s) => <span className="font-bold">{s.nome}</span> },
                  {
                    titulo: 'Destinos',
                    celula: (s) => {
                      const ids = idsDe(s);
                      if (ids === null) return <Selo>não carregou</Selo>;
                      if (!ids.length) return <Selo tom="aviso">sem destino</Selo>;
                      // Sem a lista de equipamentos não há nomes: mostra a quantidade, que é o que se sabe.
                      if (erroEquipamentos) return <Selo>{ids.length === 1 ? '1 destino' : `${ids.length} destinos`}</Selo>;
                      return <span className="flex flex-wrap justify-end gap-1.5 xl:justify-start">{destinosDe(s).map((e) => (foraDeUso(e) ? <Selo key={e.id} tom="aviso">{e.nome} (fora de uso)</Selo> : <Selo key={e.id} tom="info">{e.nome}</Selo>))}</span>;
                    },
                  },
                  { titulo: 'Quantidade', celula: (s) => <span className="font-mono">{idsDe(s)?.length ?? '—'}</span> },
                ]}
                // Setor cujos destinos não carregaram não se edita: a gaveta abriria vazia e salvaria por cima.
                acoes={(s) => (emUso.length && idsDe(s) !== null ? [{ rotulo: 'Destinos', icone: Pencil, aoClicar: setEditando, tom: 'primaria' as const }] : [])}
              />
            )}
            {filtrando && linhas.length > 0 && (
              <p><Button type="button" variant="outline" size="sm" onClick={limpar}>Limpar filtros</Button></p>
            )}
          </section>
        )}
      </div>

      {editando && (
        <DestinosDoSetor
          setor={editando}
          equipamentos={equipamentos}
          marcados={destinosPorSetor[editando.id] ?? []}
          aoFechar={() => setEditando(null)}
          aoSalvar={(ids) => {
            setDestinosPorSetor((m) => ({ ...m, [editando.id]: ids }));
            setEditando(null);
          }}
        />
      )}
    </Shell>
  );
}

function DestinosDoSetor({ setor, equipamentos, marcados, aoFechar, aoSalvar }: { setor: any; equipamentos: any[]; marcados: string[]; aoFechar: () => void; aoSalvar: (ids: string[]) => void }) {
  const formId = useId();
  const [ids, setIds] = useState<string[]>(marcados);
  const opcoes = destinosParaEscolher(equipamentos, marcados);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const trocar = (id: string) => setIds((a) => (a.includes(id) ? a.filter((x) => x !== id) : [...a, id]));

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (salvando) return;
    setErro('');
    setSalvando(true);
    try {
      await api.setDestinosSetor(setor.id, ids);
      toast.success('Direcionamento do setor salvo.');
      aoSalvar(ids);
    } catch (err) {
      setErro(err instanceof Error ? err.message : 'Erro ao salvar');
      setSalvando(false);
    }
  }

  return (
    <Gaveta
      titulo={`Destinos do setor ${setor.nome}`}
      aoFechar={aoFechar}
      voltarPara={ID_SETORES}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} disabled={salvando}>Cancelar</Button>
          <Button type="submit" form={formId} disabled={salvando}>{salvando ? 'Salvando…' : 'Salvar setor'}</Button>
        </>
      }
    >
      <form id={formId} onSubmit={salvar} className="space-y-3">
        <p className={`text-sm ${texto2}`} role="status">
          Marque os KDS e as impressoras que recebem a produção deste setor. {ids.length} de {opcoes.length} marcados.
        </p>
        <ul className="overflow-hidden rounded-md border border-border">
          {opcoes.map((e, i) => (
            <li key={e.id} className="border-b border-border last:border-b-0">
              <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-secondary/60">
                <input type="checkbox" className="h-5 w-5 flex-none accent-primary" checked={ids.includes(e.id)} onChange={() => trocar(e.id)} data-foco-inicial={i === 0 ? '' : undefined} />
                <span className="min-w-0 flex-1 font-semibold">{e.nome}</span>
                {foraDeUso(e) ? <Selo tom="aviso">fora de uso — desmarque</Selo> : <Selo tom="neutro">{tipoDe(e)}</Selo>}
              </label>
            </li>
          ))}
        </ul>
        {erro && <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm font-medium">{erro}</p>}
      </form>
    </Gaveta>
  );
}
