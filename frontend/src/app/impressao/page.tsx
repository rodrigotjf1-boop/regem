'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, getToken, getCategoria } from '@/lib/api';
import { toast } from '@/lib/toast';
import { depoisDaGravacao } from '@/lib/edicao-durante-gravacao';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { Shell } from '@/components/app-shell/shell';
import { Ajustes, alterados, type GrupoDeAjustes, type Valor, type Valores } from '@/components/ui/ajustes';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Partes } from '@/components/ui/partes';
import { SkeletonList } from '@/components/ui/skeleton';
import { texto2 } from '@/components/ui/lista';
import { ImpressorasLista } from '@/components/impressao/impressoras-lista';
import { type LigadosFora, PerfisCupom } from '@/components/impressao/perfis-cupom';
import { OndeCadaDocumento, regraDoValor, valorDaRegra } from '@/components/impressao/onde-cada-documento';
import {
  avisoDaPresenca, presencaDepoisDaFalha, presencaDepoisDaLeitura, PRESENCA_AINDA_NAO_LIDA, SUSPENSO_EM_IMPRESSORAS, type PresencaLida,
} from '@/components/equipamentos/equipamento';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Parte = 'impressoras' | 'onde' | 'perfis' | 'texto';
const DOCUMENTOS = ['balcao', 'delivery', 'retirada', 'entregador', 'cancelamento_delivery', 'caixa_delivery'] as const;
/** Uma leitura: o que veio, ou por que não veio. Leitura que falha NÃO vira lista vazia nem valor padrão. */
type Fonte<T> = { dado: T; erro?: undefined } | { dado?: undefined; erro: string };
const motivo = (e: unknown) => (e instanceof Error && e.message ? e.message : 'Não foi possível carregar.');

const GRUPOS_TEXTO: GrupoDeAjustes[] = [
  {
    titulo: 'Texto do cupom',
    nota: 'O único texto livre do cupom. O que mais aparece, a ordem e o tamanho de cada linha ficam nos perfis de cupom.',
    itens: [
      { id: 'cabecalho', rotulo: 'Cabeçalho', ajuda: 'Texto do topo do cupom (o nome da loja).', tipo: 'texto', placeholder: 'REGEM' },
      { id: 'rodape', rotulo: 'Rodapé (mensagem final)', ajuda: 'Impresso no fim do cupom.', tipo: 'texto', placeholder: 'Obrigado pela preferência!' },
    ],
  },
];

// Configurações → Impressoras e cupons (mockup `mockups/regem-configuracoes.html`). Quatro partes:
//  • Impressoras — a lista, com ativar na linha, "Imprimir teste" e a edição na gaveta.
//  • Onde cada documento sai — as impressoras (e vias) de cada documento (mockup
//    `mockups/regem-impressao-onde-sai.html`; mig 327).
//  • Perfis de cupom — o que cada cupom imprime; edição na gaveta larga, um perfil por vez.
//  • Cabeçalho e rodapé — o texto livre do cupom.
// Cada parte lê a sua rota, com a sua permissão: a que falha mostra o motivo, sem derrubar as outras.
export default function ImpressaoPage() {
  const router = useRouter();
  const [parte, setParte] = useState<Parte>('impressoras');
  const [pode, setPode] = useState(false);
  const [impressoras, setImpressoras] = useState<Fonte<any[]> | null>(null);
  const [setores, setSetores] = useState<any[]>([]);
  const [presenca, setPresenca] = useState<PresencaLida>(PRESENCA_AINDA_NAO_LIDA);
  const [relendoPresenca, setRelendoPresenca] = useState(false);
  const [perfis, setPerfis] = useState<Fonte<{ perfis: any[]; campos: any[]; ligados: LigadosFora }> | null>(null);
  const [texto, setTexto] = useState<Fonte<true> | null>(null);
  const [salvos, setSalvos] = useState<Valores>({});
  const [valores, setValores] = useState<Valores>({});
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  // Onde cada documento sai: vem da mesma configuração que o texto do cupom.
  const [regrasSalvas, setRegrasSalvas] = useState<Valores>({});
  const [regras, setRegras] = useState<Valores>({});
  const [salvandoRegras, setSalvandoRegras] = useState(false);
  const [erroRegras, setErroRegras] = useState('');
  const [estacoes, setEstacoes] = useState<Map<string, string>>(new Map());

  const lerImpressoras = useCallback(async () => {
    try {
      setImpressoras({ dado: ((await api.impressoras()) as any[]) ?? [] });
    } catch (e) {
      setImpressoras({ erro: motivo(e) });
    }
  }, []);
  const lerPerfis = useCallback(async () => {
    try {
      const r: any = await api.cupomPerfis();
      setPerfis({ dado: { perfis: r?.perfis ?? [], campos: r?.campos ?? [], ligados: { pacote: r?.pacoteLigado === true, documento: r?.documentoLigado === true } } });
    } catch (e) {
      setPerfis({ erro: motivo(e) });
    }
  }, []);
  const lerTexto = useCallback(async () => {
    try {
      const c: any = await api.deliveryConfig();
      const r: Valores = { cabecalho: c?.cupomLayout?.cabecalho ?? '', rodape: c?.cupomLayout?.rodape ?? '' };
      setSalvos(r);
      setValores(r);
      const regrasLidas: Valores = Object.fromEntries(DOCUMENTOS.map((d) => [d, valorDaRegra(d, c?.impressaoRegras?.[d])]));
      setRegrasSalvas(regrasLidas);
      setRegras(regrasLidas);
      setTexto({ dado: true });
    } catch (e) {
      setTexto({ erro: motivo(e) });
    }
  }, []);
  // Loja com servidor local: a impressão é configurada nele (a nuvem recusa a edição). Lateral do EDGE-R1-76 (auditoria do edge
  // R1, 04/12/2026): a resposta traz as lojas com servidor, e a lista decide POR IMPRESSORA com a regra do servidor. Lateral F-L1
  // do EDGE-R3-12 (auditoria do Edge R3, 09/12/2026; V37): a leitura era `.then(set).catch(() => {})` — a 1ª falha deixava a
  // presença vazia ("nenhum servidor") e as impressoras da loja com servidor editáveis aqui, sem aviso. Agora a presença tem três
  // estados (como em Equipamentos), a falha fica marcada com a faixa e o "Tentar de novo" relê SÓ a presença, pela fila em que só
  // a leitura mais nova vale (V64).
  const lerPresencaUma = useRef(soAMaisNova()).current;
  const lerPresenca = useCallback(() => {
    setRelendoPresenca(true);
    return lerPresencaUma(
      () => api.edgeAtivo(),
      (r: any) => setPresenca((p) => presencaDepoisDaLeitura(p, r)),
      (e) => setPresenca((p) => presencaDepoisDaFalha(p, e)),
      () => setRelendoPresenca(false),
    );
  }, [lerPresencaUma]);

  useEffect(() => {
    if (!getToken()) {
      router.replace('/entrar');
      return;
    }
    // O servidor só aceita mudança de presidente e gerente (o suporte entra como eles).
    setPode(['presidente', 'gerente', 'suporte'].includes(getCategoria() ?? ''));
    void lerImpressoras();
    void lerPerfis();
    void lerTexto();
    // Os setores só dão nome à coluna "Setor": sem acesso a eles a lista continua de pé.
    api.setores().then((s) => setSetores((s as any[]) ?? [])).catch(() => setSetores([]));
    // O nome da estação de cada impressora USB ("Onde cada documento sai"): sem ele, "num PC com estação".
    api
      .equipamentos()
      .then((l) => setEstacoes(new Map(((l as any[]) ?? []).filter((e) => e.tipo === 'estacao_impressao').map((e) => [String(e.id), String(e.nome)]))))
      .catch(() => setEstacoes(new Map()));
    // A presença do servidor local por loja (o `lerPresenca` acima): sem ela, o que depende de onde a impressora se configura espera.
    void lerPresenca();
  }, [router, lerImpressoras, lerPerfis, lerTexto, lerPresenca]);

  async function salvarTexto() {
    const mudou = alterados(GRUPOS_TEXTO, valores, salvos);
    if (!mudou.length || salvando) return;
    setErro('');
    setSalvando(true);
    try {
      // Só as chaves que mudaram: o servidor mescla o texto do cupom e mantém o resto da configuração.
      await api.setDeliveryConfig({ cupomLayout: Object.fromEntries(mudou.map((k) => [k, String(valores[k] ?? '')])) });
      setSalvos(valores);
      toast.success('Cabeçalho e rodapé salvos.');
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Erro ao salvar');
    } finally {
      setSalvando(false);
    }
  }

  async function salvarRegras() {
    const mudou = DOCUMENTOS.filter((d) => regras[d] !== regrasSalvas[d]);
    if (!mudou.length || salvandoRegras) return;
    setErroRegras('');
    setSalvandoRegras(true);
    const naHora = regras;
    try {
      // Só os documentos que mudaram; `null` volta o documento a "sem regra". O servidor confere as impressoras.
      const c: any = await api.setDeliveryConfig({ impressaoRegras: Object.fromEntries(mudou.map((d) => [d, regraDoValor(regras[d])])) });
      const gravadas: Valores = Object.fromEntries(DOCUMENTOS.map((d) => [d, valorDaRegra(d, c?.impressaoRegras?.[d])]));
      setRegrasSalvas(gravadas);
      // O que a pessoa mudou enquanto a gravação ia (IMP-R3-10) fica como ela deixou — e segue "ainda não salvo".
      setRegras((agora) => depoisDaGravacao(DOCUMENTOS, naHora, agora, gravadas));
      toast.success('Onde cada documento sai: salvo.');
    } catch (e) {
      setErroRegras(e instanceof Error ? e.message : 'Erro ao salvar');
    } finally {
      setSalvandoRegras(false);
    }
  }

  // O aviso da presença (só na nuvem — no servidor da loja ela não conta — e só a quem muda as impressoras: para os outros a lista
  // já é só leitura), no padrão das faixas de Equipamentos.
  const avisoPresenca = NO_SERVIDOR_DA_LOJA || !pode ? null : avisoDaPresenca(presenca, SUSPENSO_EM_IMPRESSORAS);

  const falhou = (titulo: string, msg: string, tentar: () => void) => (
    <Card className="space-y-3 p-5 text-sm">
      <p className="font-display text-base font-bold">{titulo}</p>
      <p role="alert">{msg}</p>
      <Button type="button" variant="outline" size="sm" onClick={tentar}>Tentar de novo</Button>
    </Card>
  );

  return (
    <Shell eyebrow="Configurações" title="Impressoras e cupons">
      <div className="space-y-4">
        <Partes<Parte>
          rotulo="Partes de Impressoras e cupons"
          ativa={parte}
          aoEscolher={setParte}
          partes={[
            { key: 'impressoras', label: 'Impressoras', conta: impressoras?.dado?.length ?? null },
            { key: 'onde', label: 'Onde cada documento sai' },
            { key: 'perfis', label: 'Perfis de cupom', conta: perfis?.dado?.perfis.length ?? null },
            { key: 'texto', label: 'Cabeçalho e rodapé' },
          ]}
        />

        {parte === 'impressoras' &&
          (!impressoras ? (
            <SkeletonList rows={4} />
          ) : impressoras.erro !== undefined ? (
            falhou('Impressoras', impressoras.erro, () => { setImpressoras(null); void lerImpressoras(); })
          ) : (
            <ImpressorasLista
              impressoras={impressoras.dado}
              setores={setores}
              pode={pode}
              presenca={presenca}
              aviso={
                avisoPresenca && (
                  <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-sm">
                    <span className="min-w-0">{avisoPresenca}</span>
                    <Button type="button" variant="outline" size="sm" disabled={relendoPresenca} onClick={() => void lerPresenca()}>{relendoPresenca ? 'Tentando…' : 'Tentar de novo'}</Button>
                  </div>
                )
              }
              recarregar={lerImpressoras}
            />
          ))}

        {parte === 'onde' &&
          (!texto || !impressoras ? (
            <SkeletonList rows={3} />
          ) : texto.erro !== undefined ? (
            falhou('Onde cada documento sai', texto.erro, () => { setTexto(null); void lerTexto(); })
          ) : impressoras.erro !== undefined ? (
            falhou('Onde cada documento sai', impressoras.erro, () => { setImpressoras(null); void lerImpressoras(); })
          ) : (
            <OndeCadaDocumento
              impressoras={impressoras.dado}
              estacoes={estacoes}
              valores={regras}
              salvos={regrasSalvas}
              aoMudar={(k: string, v: Valor) => setRegras((x) => ({ ...x, [k]: v }))}
              aoSalvar={() => void salvarRegras()}
              aoDescartar={() => { setRegras(regrasSalvas); setErroRegras(''); }}
              salvando={salvandoRegras}
              erro={erroRegras}
              pode={pode}
            />
          ))}

        {parte === 'perfis' &&
          (!perfis ? (
            <SkeletonList rows={5} />
          ) : perfis.erro !== undefined ? (
            falhou('Perfis de cupom', perfis.erro, () => { setPerfis(null); void lerPerfis(); })
          ) : (
            <PerfisCupom perfis={perfis.dado.perfis} catalogo={perfis.dado.campos} ligados={perfis.dado.ligados} impressoras={impressoras?.dado ?? null} pode={pode} recarregar={lerPerfis} />
          ))}

        {parte === 'texto' &&
          (!texto ? (
            <SkeletonList rows={2} />
          ) : texto.erro !== undefined ? (
            falhou('Cabeçalho e rodapé do cupom', texto.erro, () => { setTexto(null); void lerTexto(); })
          ) : pode ? (
            <Ajustes
              id="texto"
              titulo="Cabeçalho e rodapé do cupom"
              grupos={GRUPOS_TEXTO}
              valores={valores}
              salvos={salvos}
              aoMudar={(k: string, v: Valor) => setValores((x) => ({ ...x, [k]: v }))}
              aoSalvar={() => void salvarTexto()}
              aoDescartar={() => { setValores(salvos); setErro(''); }}
              salvando={salvando}
              erro={erro}
            />
          ) : (
            <section className="space-y-3" aria-labelledby="texto-titulo">
              <h2 id="texto-titulo" tabIndex={-1} className="font-display text-lg font-bold outline-none">Cabeçalho e rodapé do cupom</h2>
              <Card className="p-4">
                <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-x-6">
                  <dt className={`font-bold ${texto2}`}>Cabeçalho</dt>
                  <dd className="break-words">{String(salvos.cabecalho || '—')}</dd>
                  <dt className={`font-bold ${texto2}`}>Rodapé (mensagem final)</dt>
                  <dd className="break-words">{String(salvos.rodape || '—')}</dd>
                </dl>
              </Card>
              <p className={`text-sm ${texto2}`}>Só o presidente e o gerente mudam o texto do cupom.</p>
            </section>
          ))}
      </div>
    </Shell>
  );
}
